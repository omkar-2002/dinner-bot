// Turns raw Baileys events into votes and commands. No socket in here: everything it
// needs from WhatsApp comes in through `deps`, so tests can feed it the exact message
// shapes WhatsApp produces (failed-decrypt stubs, re-sends, offline backlog, LID ids).

import { normalizeMessageContent, jidNormalizedUser, proto } from 'baileys';
import { decryptVote, hashesToOptions } from './votes.js';

const PN_SUFFIX = '@s.whatsapp.net';
/** Everything voters could pick: the dishes plus the Skip option. */
const choicesOf = (poll) => [...poll.options, poll.skipOption].filter(Boolean);

/** Numbers from WhatsApp may be plain numbers, strings or protobuf Longs. */
export function toNum(v) {
  if (v == null) return null;
  if (typeof v === 'object') {
    if (typeof v.toNumber === 'function') return v.toNumber();
    if ('low' in v) return (v.high >>> 0) * 4294967296 + (v.low >>> 0);
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
/** When the sender's phone says the message was written, in ms. */
const sentAtMsOf = (msg, content) =>
  toNum(content?.pollUpdateMessage?.senderTimestampMs) || (toNum(msg.messageTimestamp) ?? 0) * 1000 || Date.now();
/** Every id the message key gives for its sender (phone-number JID and/or LID). */
const idsOf = (key) =>
  [key.participantAlt, key.participant, key.remoteJidAlt, key.remoteJid]
    .filter((j) => j && (j.endsWith(PN_SUFFIX) || j.endsWith('@lid')))
    .map((j) => jidNormalizedUser(j));

/**
 * 'unreadable' | 'duplicate' | 'empty' | 'new'.
 * A message that couldn't be decrypted is re-sent by WhatsApp under the SAME id once
 * keys are sorted out, so it is never marked as seen; only real content is.
 */
export function classifyIncoming(msg, seen) {
  if (msg.messageStubType === proto.WebMessageInfo.StubType.CIPHERTEXT) return 'unreadable';
  if (!normalizeMessageContent(msg.message)) return 'empty';
  if (seen.has(msg.key.id)) return 'duplicate';
  seen.add(msg.key.id);
  if (seen.size > 2000) seen.delete(seen.values().next().value);
  return 'new';
}

/**
 * One stable id per person: their phone-number JID. WhatsApp sometimes only gives a
 * private "@lid" id; Baileys keeps a LID -> phone map, so translate when we can.
 * Without this, one person could be counted twice (once per id) or as a non-voter.
 * resolveLid(lid) -> phone JID or null (may be async, may throw).
 */
export async function voterIdOf(key, resolveLid) {
  const candidates = [key.participantAlt, key.participant, key.remoteJidAlt, key.remoteJid].filter(Boolean);
  const pn = candidates.find((j) => j.endsWith(PN_SUFFIX));
  if (pn) return jidNormalizedUser(pn);
  const lid = candidates.find((j) => j.endsWith('@lid'));
  if (lid) {
    try {
      const mapped = await resolveLid?.(lid);
      if (mapped) return jidNormalizedUser(mapped);
    } catch {
      // fall through to the LID itself
    }
  }
  return jidNormalizedUser(candidates[0]);
}

/**
 * deps: {
 *   getGroupJid(): string|null,     // only messages from this chat are handled
 *   getSelf(): { id, lid },         // the bot's own JIDs (poll creator, for vote decryption)
 *   resolveLid(lid) -> phone JID|null,
 *   findPoll(id) -> {options, skipOption, secret} | null,
 *   onVote(pollId, voterId, optionNames, pushName, { sentAtMs, aliases }),
 *   onText(text, senderId, sentAt: Date, pushName, { aliases }),
 *   onUnreadable(senderId, msgId),  // a message from them couldn't be decrypted
 *   onReadable(senderId, msgId),    // ...and that same message has now come through
 *   log
 * }
 * Returns { onUpsert({messages, type}), onUpdate(updates) } for 'messages.upsert' / 'messages.update'.
 * Both return a promise that settles when everything in the batch has been handled.
 */
export function createInbox(deps) {
  const { getGroupJid, getSelf, resolveLid, findPoll, onVote, onText, onUnreadable, onReadable, log = console.log } = deps;
  const seen = new Set(); // message ids already handled
  const unread = new Map(); // message id -> sender, for failed decrypts still waiting for a re-send

  async function handleVote(msg, content) {
    const pollKey = content.pollUpdateMessage.pollCreationMessageKey;
    const poll = findPoll(pollKey?.id);
    if (!poll) return;
    // A vote from the bot's own account (e.g. tapped in WhatsApp Business) isn't a roommate.
    if (msg.key.fromMe) {
      log('ignoring a vote cast from the bot account itself');
      return;
    }
    const me = getSelf() ?? {};
    const voterJids = [msg.key.participantAlt, msg.key.participant, msg.key.remoteJidAlt, msg.key.remoteJid];
    const res = decryptVote(content.pollUpdateMessage.vote, {
      pollId: pollKey.id,
      pollEncKey: poll.secret,
      creatorJids: [me.id, me.lid],
      voterJids,
    });
    if (!res) {
      log(`⚠️  could not decrypt a vote on poll ${pollKey.id} (key ${JSON.stringify(msg.key)})`);
      return;
    }
    await onVote(pollKey.id, await voterIdOf(msg.key, resolveLid), hashesToOptions(res.selectedHashes, choicesOf(poll)), msg.pushName, {
      sentAtMs: sentAtMsOf(msg, content),
      aliases: idsOf(msg.key),
    });
  }

  async function handleOne(msg, type) {
    const kind = classifyIncoming(msg, seen);
    if (kind !== 'new') log(`incoming ${msg.key.id} skipped: ${kind}`);
    if (kind === 'unreadable') {
      if (!msg.key.fromMe) {
        try {
          const who = await voterIdOf(msg.key, resolveLid);
          unread.set(msg.key.id, who);
          if (unread.size > 500) unread.delete(unread.keys().next().value);
          await onUnreadable?.(who, msg.key.id);
        } catch {
          // a warning that couldn't be recorded is not worth crashing over
        }
      }
      return;
    }
    if (kind !== 'new') return;
    const content = normalizeMessageContent(msg.message);
    if (unread.has(msg.key.id)) {
      // The re-send of a message we couldn't read earlier: whatever it was, it's readable now.
      try {
        await onReadable?.(unread.get(msg.key.id), msg.key.id);
      } catch {
        // not worth crashing over
      }
      unread.delete(msg.key.id);
    }
    if (content.pollUpdateMessage) {
      try {
        await handleVote(msg, content);
      } catch (err) {
        log('vote handling failed:', err);
      }
      return;
    }
    const body = content.conversation || content.extendedTextMessage?.text;
    // Live ('notify') and backlog ('append', sent while the bot was offline) both count:
    // a !skip typed during a Wi-Fi drop is still a !skip. Stale ones are dropped by the handler.
    if (body && !msg.key.fromMe && (type === 'notify' || type === 'append')) {
      try {
        const sentAt = new Date(sentAtMsOf(msg, null));
        await onText(body, await voterIdOf(msg.key, resolveLid), sentAt, msg.pushName, { aliases: idsOf(msg.key) });
      } catch (err) {
        log('command handling failed:', err);
      }
    }
  }

  return {
    async onUpsert({ messages, type }) {
      const groupJid = getGroupJid();
      const jobs = [];
      for (const msg of messages) {
        if (!groupJid || msg.key.remoteJid !== groupJid) continue;
        jobs.push(handleOne(msg, type));
      }
      await Promise.all(jobs);
    },

    // Older/newer Baileys builds decrypt votes themselves and emit them here.
    async onUpdate(updates) {
      const jobs = [];
      for (const { key, update } of updates) {
        if (!update.pollUpdates) continue;
        const poll = findPoll(key.id);
        if (!poll) continue;
        for (const pu of update.pollUpdates) {
          if (pu.pollUpdateMessageKey?.fromMe) continue; // the bot's own account isn't a voter
          const hashes = (pu.vote?.selectedOptions || []).map((b) => Buffer.from(b).toString('hex'));
          jobs.push(
            voterIdOf(pu.pollUpdateMessageKey, resolveLid)
              .then((voter) =>
                onVote(key.id, voter, hashesToOptions(hashes, choicesOf(poll)), undefined, {
                  sentAtMs: toNum(pu.senderTimestampMs) ?? undefined,
                  aliases: idsOf(pu.pollUpdateMessageKey ?? {}),
                }),
              )
              .catch((err) => log('vote handling failed:', err)),
          );
        }
      }
      await Promise.all(jobs);
    },
  };
}
