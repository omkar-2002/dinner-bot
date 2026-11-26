// Round-trips a vote through the same encryption WhatsApp clients use, to check
// that decryptVote finds the right creator/voter JID pair and maps hashes back.
// It proves our wiring, not which JID form a real phone picks; `npm run smoke` does that.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { aesEncryptGCM, hmacSign, proto } from 'baileys';
import { decryptVote, hashesToOptions, optionHash } from '../src/votes.js';

function encryptVote({ pollEncKey, pollMsgId, creator, voter, selected }) {
  const sign = Buffer.concat([
    Buffer.from(pollMsgId),
    Buffer.from(creator),
    Buffer.from(voter),
    Buffer.from('Poll Vote'),
    new Uint8Array([1]),
  ]);
  const key = hmacSign(sign, hmacSign(pollEncKey, new Uint8Array(32), 'sha256'), 'sha256');
  const plain = proto.Message.PollVoteMessage.encode({
    selectedOptions: selected.map((s) => createHash('sha256').update(s).digest()),
  }).finish();
  const iv = randomBytes(12);
  return { encPayload: aesEncryptGCM(plain, key, iv, Buffer.from(`${pollMsgId}\u0000${voter}`)), encIv: iv };
}

const options = ['Dal Tadka + Rice', 'Rajma Chawal', 'Aloo Gobi + Roti'];
const ctx = (secret) => ({
  pollId: '3EB0ABC123',
  pollEncKey: secret,
  creatorJids: ['919800000001:7@s.whatsapp.net', '111111111111111:7@lid'],
  voterJids: [undefined, '919800000002@s.whatsapp.net', '222222222222222@lid'],
});

test('decrypts a vote whose voter used the phone-number JID', () => {
  const secret = randomBytes(32);
  const vote = encryptVote({
    pollEncKey: secret,
    pollMsgId: '3EB0ABC123',
    creator: '919800000001@s.whatsapp.net',
    voter: '919800000002@s.whatsapp.net',
    selected: ['Rajma Chawal'],
  });
  const res = decryptVote(vote, ctx(secret));
  assert.ok(res);
  assert.deepEqual(hashesToOptions(res.selectedHashes, options), ['Rajma Chawal']);
});

test('decrypts a vote encrypted with LID JIDs on both sides', () => {
  const secret = randomBytes(32);
  const vote = encryptVote({
    pollEncKey: secret,
    pollMsgId: '3EB0ABC123',
    creator: '111111111111111@lid',
    voter: '222222222222222@lid',
    selected: ['Aloo Gobi + Roti'],
  });
  const res = decryptVote(vote, ctx(secret));
  assert.deepEqual(hashesToOptions(res.selectedHashes, options), ['Aloo Gobi + Roti']);
});

test('a removed vote decrypts to no options', () => {
  const secret = randomBytes(32);
  const vote = encryptVote({
    pollEncKey: secret,
    pollMsgId: '3EB0ABC123',
    creator: '919800000001@s.whatsapp.net',
    voter: '919800000002@s.whatsapp.net',
    selected: [],
  });
  assert.deepEqual(decryptVote(vote, ctx(secret)).selectedHashes, []);
});

test('wrong poll secret -> null, not a crash or a fake vote', () => {
  const vote = encryptVote({
    pollEncKey: randomBytes(32),
    pollMsgId: '3EB0ABC123',
    creator: '919800000001@s.whatsapp.net',
    voter: '919800000002@s.whatsapp.net',
    selected: ['Rajma Chawal'],
  });
  assert.equal(decryptVote(vote, ctx(randomBytes(32))), null);
});

test('option hashes match sha256 of the option text', () => {
  assert.equal(optionHash('abc'), createHash('sha256').update('abc').digest('hex'));
});
