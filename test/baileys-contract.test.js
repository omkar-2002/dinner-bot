// The bot leans on a pinned release candidate of Baileys (7.0.0-rc14) and on a few of its
// internals. If someone upgrades it, these fail first and say what to re-check, instead
// of votes silently going uncounted in the group.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as baileys from 'baileys';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const installed = JSON.parse(readFileSync('node_modules/baileys/package.json', 'utf8'));

test('B1 Baileys is pinned to an exact version, and that version is what is installed', () => {
  assert.match(pkg.dependencies.baileys, /^\d+\.\d+\.\d+(-[\w.]+)?$/, 'no ^ or ~: an automatic upgrade could break vote reading');
  assert.equal(installed.version, pkg.dependencies.baileys);
});

test('B2 everything the bot imports from Baileys still exists', () => {
  for (const name of [
    'default',
    'DisconnectReason',
    'useMultiFileAuthState',
    'normalizeMessageContent',
    'jidNormalizedUser',
    'proto',
    'decryptPollVote',
    'BufferJSON',
    'aesEncryptGCM',
    'hmacSign',
  ]) {
    assert.ok(baileys[name], `baileys no longer exports ${name}`);
  }
  assert.equal(typeof baileys.proto.WebMessageInfo.StubType.CIPHERTEXT, 'number', 'the "could not decrypt" marker');
  assert.ok(baileys.proto.Message.PollVoteMessage, 'poll vote message type');
  assert.equal(typeof baileys.DisconnectReason.loggedOut, 'number');
  assert.equal(typeof baileys.DisconnectReason.connectionReplaced, 'number');
});

test('B3 the Baileys behaviours the bot was written against are still in its source', () => {
  const recv = readFileSync('node_modules/baileys/lib/Socket/messages-recv.js', 'utf8');
  const sock = readFileSync('node_modules/baileys/lib/Socket/socket.js', 'utf8');
  const decode = readFileSync('node_modules/baileys/lib/Utils/decode-wa-message.js', 'utf8');
  // Offline backlog is delivered as 'append' (inbox.js accepts commands from it).
  assert.match(recv, /node\.attrs\.offline \? 'append' : 'notify'/);
  // The gate waits for this signal before letting the scheduler decide.
  assert.match(sock, /receivedPendingNotifications: true/);
  // A failed decrypt becomes a CIPHERTEXT stub (classifyIncoming relies on it).
  assert.match(decode, /messageStubType = proto\.WebMessageInfo\.StubType\.CIPHERTEXT/);
  // sendMessage uses the id we pass (dinner.js needs to know a poll's id even if the send throws).
  const send = readFileSync('node_modules/baileys/lib/Socket/messages-send.js', 'utf8');
  assert.match(send, /messageId: generateMessageIDV2\(sock\.user\?\.id\),\s*\.\.\.options/);
  assert.equal(typeof baileys.generateMessageIDV2, 'function');
  // Group messages carry the sender's other id here (one person, one voter).
  assert.match(decode, /participantAlt/);
});

test('B4 a poll secret survives being saved and loaded (BufferJSON)', () => {
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  const back = JSON.parse(JSON.stringify({ secret }, baileys.BufferJSON.replacer), baileys.BufferJSON.reviver);
  assert.ok(Buffer.isBuffer(back.secret) && back.secret.equals(secret));
});
