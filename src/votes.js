// Poll vote decryption. Baileys 7.0.0-rc14 ships decryptPollVote but no longer
// calls it (the code is commented out in process-message.js), so we do it here.
//
// A vote is AES-GCM encrypted with a key derived from the poll's messageSecret,
// the poll id, the poll creator's JID and the voter's JID. WhatsApp is moving
// accounts from phone-number JIDs to "LID" JIDs, and which form the voter's
// phone used is not knowable in advance. GCM authenticates, so trying each
// candidate pair is safe: a wrong pair throws, the right one decrypts.

import { createHash } from 'node:crypto';
import { decryptPollVote, jidNormalizedUser } from 'baileys';

export const optionHash = (name) => createHash('sha256').update(Buffer.from(name)).digest('hex');

const uniq = (xs) => [...new Set(xs.filter(Boolean).map((j) => jidNormalizedUser(j)))];

/**
 * @param vote   content.pollUpdateMessage.vote ({ encPayload, encIv })
 * @param ctx    { pollId, pollEncKey, creatorJids: string[], voterJids: string[] }
 * @returns { selectedHashes: string[], creatorJid, voterJid } or null if nothing decrypts.
 */
export function decryptVote(vote, { pollId, pollEncKey, creatorJids, voterJids }) {
  for (const creator of uniq(creatorJids)) {
    for (const voter of uniq(voterJids)) {
      try {
        const msg = decryptPollVote(vote, {
          pollEncKey,
          pollCreatorJid: creator,
          pollMsgId: pollId,
          voterJid: voter,
        });
        const selectedHashes = (msg.selectedOptions || []).map((b) => Buffer.from(b).toString('hex'));
        return { selectedHashes, creatorJid: creator, voterJid: voter };
      } catch {
        // wrong JID pair, try the next one
      }
    }
  }
  return null;
}

/** Maps decrypted option hashes back to the option names we posted. */
export function hashesToOptions(hashes, options) {
  const byHash = Object.fromEntries(options.map((o) => [optionHash(o), o]));
  return hashes.map((h) => byHash[h]).filter(Boolean);
}
