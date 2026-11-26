// What the bot does with each incoming vote, command and unreadable message.
// Shared by bot.js and the tests, so the tests exercise the real wiring.

import { localNow } from './schedule.js';

const STALE_COMMAND_MS = 5 * 60 * 1000;

/**
 * deps: { dinner, config, sendText(jid, body), getGroupJid(), notify(title, body), now(): Date }
 * Returns the callbacks createInbox expects.
 */
export function createHandlers({ dinner, config, sendText, getGroupJid, notify = () => {}, now = () => new Date() }) {
  const clock = (at = now()) => localNow(config.timeZone, at);
  return {
    async onVote(pollId, voter, options, pushName, meta = {}) {
      if (pushName) dinner.learnName(voter, pushName);
      await dinner.recordVote(pollId, voter, options, clock(), meta);
    },
    onReadable(sender, msgId) {
      dinner.clearUnreadable(sender, msgId);
    },
    onUnreadable(sender, msgId) {
      const who = dinner.markUnreadable(sender, clock(), msgId);
      if (who) notify('Dinner bot', `Couldn't read a message from ${who}. If it keeps happening, remove & re-add the bot in the group.`);
    },
    async onText(body, sender, sentAt, pushName, meta = {}) {
      // A command from an earlier day (delivered late, after being offline) is history, not an
      // instruction: acting on it or replying to it now would only confuse. A few minutes of
      // slack keeps a !skip typed at 11:59 pm working.
      const ageMs = now().getTime() - sentAt.getTime();
      if (clock(sentAt).date !== clock().date && ageMs > STALE_COMMAND_MS) return;
      if (pushName) dinner.learnName(sender, pushName);
      if (!body.trim().startsWith('!')) return;
      // Use when the message was sent, so a !skip typed at 11:59 pm counts for that day.
      const reply = await dinner.handleCommand(body, clock(sentAt), sender, { ...meta, sentAtMs: sentAt.getTime() });
      if (reply) await sendText(getGroupJid(), reply);
    },
  };
}
