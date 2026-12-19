// WhatsApp connection via Baileys (unofficial, links like WhatsApp Web).
// Exposes a small `chat` object plus callbacks for votes and text messages.

import makeWASocket, { DisconnectReason, useMultiFileAuthState, proto, generateMessageIDV2, fetchLatestWaWebVersion } from 'baileys';
import { tagsForGroup } from './mentions.js';
import pino from 'pino';
import qrcode from 'qrcode-terminal';
import { createInbox } from './inbox.js';
import { createGate } from './gate.js';
export { classifyIncoming, voterIdOf } from './inbox.js';
import { readFileSync, rmSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';

/** The poll as Baileys sends it. selectableCount 0: tick as many dishes as you'd be happy with. */
export const pollContent = (title, options, secret) => ({
  poll: { name: title, values: options, selectableCount: 0, messageSecret: secret },
});

/** A macOS notification, so a silent failure is noticed on the laptop. */
function notifyMac(title, body) {
  const q = (t) => JSON.stringify(String(t));
  execFile('osascript', ['-e', `display notification ${q(body)} with title ${q(title)} sound name "Basso"`], () => {});
}

/**
 * opts: {
 *   authDir, pairNumber?,          // pairNumber: link by 8-digit code instead of QR
 *   getGroupJid(): string|null,    // only messages from this chat are handled
 *   findPoll(id) -> {options, secret, message} | null,
 *   onVote(pollId, voterId, optionNames, pushName, meta),
 *   onText(text, senderId, sentAt: Date, pushName, meta),
 *   onUnreadable(senderId, msgId),  // a message from them couldn't be decrypted
 *   onReadable(senderId, msgId),    // ...and its re-send has now come through
 *   onReady(sock),
 *   log
 * }
 */
export async function connectWhatsApp(opts) {
  const { authDir, pairNumber, getGroupJid, findPoll, onVote, onText, onUnreadable, onReadable, onReady, log = console.log } = opts;
  // A link attempt that was never completed leaves creds WhatsApp rejects as
  // "logged out". Nothing is linked yet, so start clean.
  const credsFile = join(authDir, 'creds.json');
  if (existsSync(credsFile) && !JSON.parse(readFileSync(credsFile, 'utf8')).registered) {
    log('clearing an unfinished link attempt');
    rmSync(authDir, { recursive: true, force: true });
  }
  const { state: auth, saveCreds } = await useMultiFileAuthState(authDir);
  let sock = null;
  const gate = createGate(); // open + offline backlog delivered + not just woken from sleep
  let pairRequested = false;

  const chat = {
    /** Safe to run the scheduler? Call on every timer tick (it also notices the laptop waking). */
    isReady: () => gate.ready(Date.now()),
    /** An id for the next poll, chosen before sending so a send that throws is still traceable. */
    newPollId: () => generateMessageIDV2(sock?.user?.id),
    async sendPoll(jid, title, options, secret, id) {
      const sent = await sock.sendMessage(jid, pollContent(title, options, secret), id ? { messageId: id } : {});
      return { id: sent.key.id, message: sent.message };
    },
    /** mentions: phone-number ids of people to tag; the text carries "@<their number>" for each. */
    async sendText(jid, body, { mentions = [] } = {}) {
      if (!mentions.length) {
        await sock.sendMessage(jid, { text: body });
        return;
      }
      let tagged = { text: body, mentions };
      try {
        tagged = tagsForGroup((await sock.groupMetadata(jid)).participants, body, mentions);
      } catch (err) {
        log(`could not look up the group's members for tagging (sending anyway): ${err.message}`);
      }
      await sock.sendMessage(jid, tagged);
    },
    sock: () => sock,
  };

  const inbox = createInbox({
    getGroupJid,
    getSelf: () => ({ id: sock?.user?.id, lid: sock?.user?.lid }),
    resolveLid: (lid) => sock?.signalRepository?.lidMapping?.getPNForLID(lid),
    findPoll,
    onVote,
    onText,
    onUnreadable,
    onReadable,
    log,
  });

  // WhatsApp turns away clients that announce an old WhatsApp Web version (the connection
  // closes with 405, forever). The version built into Baileys goes stale within weeks, so ask
  // for the current one before every connection attempt. If that lookup fails, keep the last
  // one that was found, or Baileys' own.
  let version = null;
  async function currentVersion() {
    try {
      const found = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(8000) });
      if (found?.isLatest && Array.isArray(found.version)) {
        if (String(found.version) !== String(version)) log(`using WhatsApp Web version ${found.version.join('.')}`);
        version = found.version;
      }
    } catch (err) {
      log(`could not look up the current WhatsApp Web version (${err.message}); using ${version ? 'the last one found' : "Baileys' own"}`);
    }
    return version;
  }

  async function start() {
    const waVersion = await currentVersion();
    sock = makeWASocket({
      auth,
      ...(waVersion ? { version: waVersion } : {}),
      logger: pino({ level: 'warn' }),
      markOnlineOnConnect: false, // don't show the account as "online" all day
      syncFullHistory: false,
      // WhatsApp asks for the original message when a phone needs it re-sent.
      getMessage: async (key) => {
        const poll = findPoll(key.id);
        return poll?.message ? proto.Message.fromObject(poll.message) : undefined;
      },
    });

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', async (u) => {
      if (u.qr) {
        if (pairNumber && !pairRequested) {
          pairRequested = true;
          const code = await sock.requestPairingCode(pairNumber.replace(/\D/g, ''));
          log(`\nLink code: ${code}\nOn the bot phone: WhatsApp → Linked devices → Link a device → Link with phone number instead.\n`);
        } else if (!pairNumber) {
          log('\nScan this with the bot phone: WhatsApp → Linked devices → Link a device\n');
          qrcode.generate(u.qr, { small: true });
        }
      }
      if (u.receivedPendingNotifications) gate.onBacklogDone(Date.now());
      if (u.connection === 'open') {
        gate.onOpen(Date.now());
        log(`connected as ${sock.user?.id}`);
        await onReady?.(sock);
      }
      if (u.connection === 'close') {
        gate.onClose();
        pairRequested = false; // a fresh socket needs a fresh link code
        const code = u.lastDisconnect?.error?.output?.statusCode;
        if (code === DisconnectReason.connectionReplaced) {
          // Another copy of the bot (or a test run) took over this login. Two copies would
          // keep kicking each other off and could both post polls, so this one stops.
          log('Another session took over this WhatsApp login; stopping this copy.');
          notifyMac('Dinner bot stopped', 'Another copy took over the WhatsApp login.');
          setTimeout(() => process.exit(0), 1500);
          return;
        }
        if (code === DisconnectReason.loggedOut) {
          log(`Logged out by WhatsApp. Delete the "${authDir}" folder and link again.`);
          notifyMac('Dinner bot was logged out of WhatsApp', 'No polls until it is linked again. Open Claude / the README.');
          // Exit cleanly so launchd doesn't restart it in a loop (it only restarts crashes).
          setTimeout(() => process.exit(0), 1500);
          return;
        }
        log(`connection closed (${code ?? 'unknown'}), reconnecting in 5 s`);
        setTimeout(start, 5000);
      }
    });

    sock.ev.on('messages.upsert', (batch) => inbox.onUpsert(batch));
    sock.ev.on('messages.update', (updates) => inbox.onUpdate(updates));
  }

  start();
  return chat;
}
