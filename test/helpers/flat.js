// A fake flat on a fake WhatsApp, wired exactly like src/bot.js: real inbox, real
// handlers, real dinner routine, real vote encryption. Only the socket is fake.
// Messages are built in the shapes Baileys 7.0.0-rc14 emits (checked against its source):
//   - a group message: key { remoteJid: group, id, participant, participantAlt }, messageTimestamp (s)
//   - a failed decrypt: same key, messageStubType CIPHERTEXT, no message; WhatsApp then
//     re-sends the real message under the SAME id
//   - messages delivered while the bot was offline arrive with type 'append', live ones 'notify'

import { randomBytes, createHash } from 'node:crypto';
import { aesEncryptGCM, hmacSign, proto } from 'baileys';
import { createDinner } from '../../src/dinner.js';
import { createInbox } from '../../src/inbox.js';
import { createHandlers } from '../../src/handlers.js';
import { localNow } from '../../src/schedule.js';

export const GROUP = '120363000000000001@g.us';
export const COOK = '919800000099@s.whatsapp.net';
export const BOT = { id: '919800000000:7@s.whatsapp.net', lid: '100000000000000:7@lid' };
/** Made-up people. `lid` is the private id WhatsApp may use instead of the phone number. */
export const PEOPLE = {
  Arjun: { pn: '919800000001@s.whatsapp.net', lid: '200000000000001@lid' },
  Isha: { pn: '919800000002@s.whatsapp.net', lid: '200000000000002@lid' },
  Omar: { pn: '919800000003@s.whatsapp.net', lid: '200000000000003@lid' },
  Guest: { pn: '919800000055@s.whatsapp.net', lid: '200000000000055@lid' },
};
export const MEMBERS = { 919800000001: 'Arjun', 919800000002: 'Isha', 919800000003: 'Omar' };

export const DISHES = [
  { name: '🍗 Chicken Biryani', group: 'chicken' },
  { name: '🍗 Chicken Masala + Dal Rice', group: 'chicken' },
  { name: '🥚 Egg Curry + Roti', group: 'egg' },
  { name: '🍜 Hakka Noodles', group: 'chinese' },
  { name: '🍛 Chole Chawal', group: 'dal-rice' },
  { name: '🍲 Dal Tadka + Jeera Rice', group: 'dal-rice' },
  { name: '🥔 Aloo Gobi + Roti', group: 'sabzi' },
  { name: '🥗 Mix Veg + Roti', group: 'sabzi' },
  { name: '🧈 Paneer Butter Masala + Roti', group: 'paneer' },
  { name: '🍚 Veg Pulao', group: 'one-pot' },
  { name: '🫓 Aloo Paratha', group: 'special' },
  { name: '🍞 Pav Bhaji', group: 'special' },
];

export const baseConfig = () => ({
  timeZone: 'Asia/Kolkata',
  schedule: { pollAt: '18:00', decideAt: '18:45', lateLimitMinutes: 30 },
  cookAddress: 'Flat 101, Test Building',
  members: { ...MEMBERS },
  recommend: { optionsPerPoll: 3, noRepeatDays: 3 },
  dishes: DISHES.map((d) => ({ ...d })),
});

/** The same encryption a WhatsApp phone applies to a poll vote. */
function encryptVote({ secret, pollId, creator, voter, selected }) {
  const sign = Buffer.concat([
    Buffer.from(pollId),
    Buffer.from(creator),
    Buffer.from(voter),
    Buffer.from('Poll Vote'),
    new Uint8Array([1]),
  ]);
  const key = hmacSign(sign, hmacSign(secret, new Uint8Array(32), 'sha256'), 'sha256');
  const plain = proto.Message.PollVoteMessage.encode({
    selectedOptions: selected.map((s) => createHash('sha256').update(s).digest()),
  }).finish();
  const iv = randomBytes(12);
  return { encPayload: aesEncryptGCM(plain, key, iv, Buffer.from(`${pollId}\u0000${voter}`)), encIv: iv };
}

const bare = (jid) => jid.replace(/:\d+@/, '@');

/** IST wall-clock time -> a real Date. */
export const ist = (date, hhmm) => new Date(`${date}T${hhmm}:00+05:30`);
export const addDays = (date, n) => new Date(Date.parse(date + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

export function makeFlat({
  config = baseConfig(),
  state = { history: [], polls: {}, skipped: {}, names: {}, preSkips: {} },
  cook = true,
  save = () => {},
} = {}) {
  const sent = []; // everything the bot sent, in order
  const logs = [];
  const notes = []; // laptop notifications
  let now = ist('2026-12-01', '09:00');
  let pollSeq = 0;
  let msgSeq = 0;
  const lidMap = new Map(); // what Baileys' LID -> phone store knows
  // How many upcoming sends should throw. pollButDelivered: it throws (a timeout), yet the
  // poll did reach the group.
  const failSend = { poll: 0, text: 0, pollButDelivered: 0 };

  const chat = {
    newPollId: () => `3EB0POLL${String(++pollSeq).padStart(4, '0')}`,
    async sendPoll(jid, title, options, _secret, id = chat.newPollId()) {
      if (failSend.poll > 0) {
        failSend.poll--;
        throw new Error('send timed out');
      }
      sent.push({ to: jid, kind: 'poll', title, options, id, at: now });
      if (failSend.pollButDelivered > 0) {
        failSend.pollButDelivered--;
        throw new Error('send timed out');
      }
      return { id, message: { pollCreationMessage: { name: title, options: options.map((o) => ({ optionName: o })) } } };
    },
    async sendText(jid, body, opts = {}) {
      if (failSend.text > 0) {
        failSend.text--;
        throw new Error('send timed out');
      }
      sent.push({ to: jid, kind: 'text', body, at: now, mentions: opts.mentions ?? [] });
    },
  };

  const log = (...a) => logs.push(a.map(String).join(' '));
  const dinner = createDinner({ config, state, save, chat, groupJid: () => GROUP, cookJid: cook ? COOK : null, log, pollRetryMs: 0 });
  const handlers = createHandlers({
    dinner,
    config,
    sendText: (...a) => chat.sendText(...a),
    getGroupJid: () => GROUP,
    notify: (title, body) => notes.push(body),
    now: () => now,
  });
  const inbox = createInbox({
    getGroupJid: () => GROUP,
    getSelf: () => BOT,
    resolveLid: async (lid) => lidMap.get(lid) ?? null,
    findPoll: (id) => dinner.findPoll(id),
    log,
    ...handlers,
  });

  const today = () => localNow(config.timeZone, now).date;
  const poll = (date = today()) => state.polls[date];

  /**
   * Builds a group message key the way a phone sends it.
   * ids: 'both' (LID + phone number, the usual case), 'pn' (phone only), 'lid' (LID only).
   */
  function keyFor(who, { ids = 'both', id, fromMe = false } = {}) {
    const p = PEOPLE[who];
    const key = { remoteJid: GROUP, fromMe, id: id ?? `3A${String(++msgSeq).padStart(8, '0')}` };
    if (fromMe) return { ...key, participant: BOT.lid, participantAlt: bare(BOT.id) };
    if (ids === 'pn') key.participant = p.pn;
    else if (ids === 'lid') key.participant = p.lid;
    else Object.assign(key, { participant: p.lid, participantAlt: p.pn });
    return key;
  }

  const wa = {
    /** A poll vote. option: a dish name, the skip option, a list of them (several ticked), or null to take the vote back. */
    vote(who, option, { ids = 'both', id, at = now, pollId = poll()?.id, fromMe = false, encryptedWith } = {}) {
      const p = PEOPLE[who];
      const key = keyFor(who, { ids, id, fromMe });
      // The voter's phone encrypts with whichever of its ids it likes; default: the one in key.participant.
      const voterJid = fromMe ? bare(BOT.id) : (encryptedWith ?? (ids === 'pn' ? p.pn : p.lid));
      // Every poll that is in the group has a secret, including one whose send "failed".
      const everyPoll = [
        ...Object.values(state.polls),
        ...Object.values(state.polls).flatMap((x) => x.also ?? []),
        ...Object.values(state.attempts ?? {}).flat(),
      ];
      const source = everyPoll.find((x) => x.id === pollId);
      return {
        key,
        messageTimestamp: Math.floor(at.getTime() / 1000),
        pushName: fromMe ? 'Dinner Bot' : `${who} Kumar`,
        message: {
          messageContextInfo: {},
          pollUpdateMessage: {
            pollCreationMessageKey: { remoteJid: GROUP, fromMe: true, id: pollId },
            vote: encryptVote({
              secret: source?.secret ?? randomBytes(32),
              pollId,
              creator: bare(BOT.id),
              voter: voterJid,
              selected: option ? [].concat(option) : [],
            }),
            senderTimestampMs: at.getTime(),
          },
        },
      };
    },
    text(who, body, { ids = 'both', id, at = now, fromMe = false } = {}) {
      return {
        key: keyFor(who, { ids, id, fromMe }),
        messageTimestamp: Math.floor(at.getTime() / 1000),
        pushName: `${who} Kumar`,
        message: { conversation: body },
      };
    },
    /** What Baileys emits when it can't decrypt `msg`: same key, no content. */
    stub(msg) {
      return {
        key: msg.key,
        messageTimestamp: msg.messageTimestamp,
        pushName: msg.pushName,
        messageStubType: proto.WebMessageInfo.StubType.CIPHERTEXT,
        messageStubParameters: ['Bad MAC'],
      };
    },
  };

  const flat = {
    config,
    state,
    chat,
    dinner,
    inbox,
    sent,
    logs,
    notes,
    wa,
    lidMap,
    failSend,
    poll,
    today,
    /** Move the wall clock (no tick). */
    setNow(date, hhmm) {
      now = ist(date, hhmm);
    },
    now: () => now,
    /** Move the clock and run one scheduler tick, like the 30 s timer firing. */
    async tick(date, hhmm) {
      now = ist(date, hhmm);
      return dinner.tick(localNow(config.timeZone, now));
    },
    /** Deliver messages live ('notify') or as offline backlog ('append'). */
    deliver: (messages, type = 'notify') => inbox.onUpsert({ messages: [].concat(messages), type }),
    /** Shorthand: `who` taps an option at the current time. */
    async votes(who, option, opts) {
      await flat.deliver(wa.vote(who, typeof option === 'function' ? option(poll()) : option, opts));
    },
    async says(who, body, opts) {
      await flat.deliver(wa.text(who, body, opts));
    },
    groupTexts: () => sent.filter((m) => m.to === GROUP && m.kind === 'text').map((m) => m.body),
    cookTexts: () => sent.filter((m) => m.to === COOK).map((m) => m.body),
    polls: () => sent.filter((m) => m.kind === 'poll'),
    entry: (date = today()) => state.history.find((h) => h.date === date),
  };
  return flat;
}

/** Option pickers. */
export const opt = (i) => (p) => p.options[i];
export const skip = (p) => p.skipOption;
export const fallback = (p) => p.fallback;
export const notFallback =
  (i = 0) =>
  (p) =>
    p.options.filter((o) => o !== p.fallback)[i];
