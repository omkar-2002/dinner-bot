// The bot's voice: many ways to say each thing, so the group doesn't read the
// same sentence every night. Picks are seeded by date (restarts don't reshuffle)
// and never reuse yesterday's line for the same slot.

const hash = (s) => {
  let h = 2166136261;
  for (const ch of s) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
};
const dayNumber = (d) => Math.round(Date.parse(d + 'T00:00:00Z') / 86400000);

/** A shuffled order of 0..len-1, fixed by the seed. */
function shuffled(len, seed) {
  const order = Array.from({ length: len }, (_, i) => i);
  let h = hash(seed);
  for (let i = len - 1; i > 0; i--) {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h = (h ^ (h >>> 16)) >>> 0;
    const j = h % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Deterministic per (date, slot), so a restart doesn't reshuffle. Each slot works through
 * its whole pool in a shuffled order before any line comes back, and the order is
 * reshuffled each round: a line is never used two days running and repeats as rarely
 * as the pool allows.
 */
export function pick(pool, date, slot) {
  const len = pool.length;
  if (len === 1) return pool[0];
  const n = dayNumber(date) + (hash(slot) % len); // slots don't all start a new round on the same day
  if (len === 2) return pool[n % 2];
  const round = Math.floor(n / len);
  const order = shuffled(len, `${slot}|${round}`);
  // Don't open a round with the line that closed the previous one.
  if (order[0] === shuffled(len, `${slot}|${round - 1}`)[len - 1]) [order[0], order[1]] = [order[1], order[0]];
  return pool[order[n - round * len]];
}

/**
 * Like pick, for a slot where a repeat should be as far away as possible: the pool is
 * walked in one fixed shuffled order, so a line comes back only after every other line
 * has been used (30 lines = once every 30 days).
 */
export function cycle(pool, date, slot) {
  return pool[shuffled(pool.length, slot)[dayNumber(date) % pool.length]];
}

const NUMBER_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];
const cap = (s) => s[0].toUpperCase() + s.slice(1);
/** Wording that depends on how many people live in the flat. */
export function countWords(n) {
  const word = NUMBER_WORDS[n] ?? String(n);
  return {
    n,
    all: n === 2 ? 'both' : `all ${word}`, // "both of you" / "all three of you"
    All: n === 2 ? 'Both' : `All ${word}`,
    N: cap(word), // "Three dates on one night?"
  };
}

export const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
export const joinNames = (ns) => (ns.length <= 1 ? (ns[0] ?? '') : `${ns.slice(0, -1).join(', ')} & ${ns.at(-1)}`);
export const ordinal = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

export const POOLS = {
  // {dish} {who} = " (Arjun & Omar)" or "". {all} = "all three" / "both", {All}, {N} = "Three", {n} = 3
  everyoneVoted: [
    '✅ Everyone voted! Tonight: *{dish}*{who}',
    '🗳️ Full turnout, {all} of you. *{dish}* it is{who}',
    '🎉 Democracy works! Tonight: *{dish}*{who}',
    '📣 The people have spoken: *{dish}*{who}',
    '✅ Done before the deadline, proud of you. *{dish}* tonight{who}',
    '🍽️ Verdict: *{dish}*{who}. No appeals.',
    '✅ All votes counted, no recount needed. *{dish}*{who}',
    '🏁 Everyone showed up for once. *{dish}* wins{who}',
  ],
  timeUp: [
    "⏰ Time's up! Tonight: *{dish}*{who}",
    '⌛ Polls closed. *{dish}* wins{who}',
    "🔔 That's time. Tonight: *{dish}*{who}",
    '⏰ Clock ran out, decision locked: *{dish}*{who}',
    '🗳️ Counting done. *{dish}* takes it{who}',
    '⏰ Deadline hit. *{dish}* tonight{who}',
  ],
  // {missing} {was}
  // The nudge before the deadline. {tags} = "@number @number" (shown as names), {mins} = "5 minutes".
  // Every line must be true whether one person is tagged or all of them, and must not claim
  // anything the bot can't know (that others voted, that someone is online, what will win).
  remind: [
    '⏰ {tags} {mins} left. Vote, or eat what the others pick and smile about it.',
    '{tags} bro, the poll closes in {mins}. No vote, no complaining about dinner. Those are the rules.',
    '🚨 {tags} last call! {mins}, then the order goes out with or without you.',
    '{tags} one tap. That is all I ask. {mins} left.',
    '{tags} the poll is feeling ignored. You have {mins} to fix that.',
    '🍽️ {tags} dinner gets decided in {mins}. Speak now or chew quietly.',
    '{tags} vote in the next {mins} or forever hold your plate.',
    '⏳ {tags} tick tock, {mins}. Even "Skip" is a vote, yaar.',
    '{tags} {mins} until somebody else chooses your dinner for you.',
    '📢 {tags} paging you to the poll. {mins} left, the counter closes sharp.',
    '{tags} bhai, vote kar de. Sirf {mins} bache hain.',
    '🙏 {tags} one vote, {mins}. The cook is waiting and so am I.',
    '{tags} no vote in {mins} = no say in dinner. Choose your fate.',
    '⚠️ {tags} final warning from the management: {mins} to vote.',
    '{tags} the poll closes in {mins}. I am taking attendance 📝',
    '🕵️ {tags} missing from the poll. Reward for showing up: a dinner you actually like. {mins} left.',
    '{tags} democracy needs you for exactly one tap. {mins}.',
    '🔔 {tags} ding ding. {mins} to vote, then the kitchen takes over.',
    '{tags} still thinking? The menu is not going to change. {mins} left.',
    '😤 {tags} do not make me come over there. Vote. {mins}.',
    '{tags} planning to be hungry later? Then vote now. {mins} on the clock.',
    '🥄 {tags} {mins} left. Vote now, or take what you get like a guest at a wedding.',
    '{tags} quick, {mins} left. Your future self at the dinner table will thank you.',
    '🎯 {tags} one job. One tap. {mins}.',
    '{tags} bro, if you do not vote in {mins}, you lose the right to say "yeh kya banaya hai".',
    '⏰ {tags} {mins}. Not voting is also a choice. A bad one.',
    '{tags} the poll is about to close and it has not heard from you. {mins}.',
    '🫵 {tags} yes, you. {mins} to vote.',
    '{tags} it takes two seconds and you have {mins}. The maths is on your side.',
    '🍛 {tags} dinner waits for no one. Well, it waits {mins}.',
  ],
  remindPlain: ['⏰ {tags} the dinner poll closes in {mins}.'],
  missing: [
    'No vote from {missing}.',
    '{missing} ghosted the poll 👻',
    '{missing}: zero votes, full plate. Classic.',
    'Attendance: {missing} absent.',
    '{missing} {was} too busy to tap one button.',
    "{missing} didn't vote, so no complaints about the food 😌",
  ],
  // the poll went out late, so not voting is not their fault: no teasing
  missingLatePoll: [
    'No vote from {missing}, but the poll went out late today, so that one is on me.',
    "{missing} didn't vote. To be fair, the poll was late today (my bad).",
  ],
  // {tied} {dish} {why}
  tie: [
    '🤝 Tie between {tied}. I picked *{dish}* ({why})',
    '⚖️ {tied}, dead even. Tiebreaker says *{dish}* ({why})',
    "🤝 Deadlock! {tied}. I'm stepping in: *{dish}* ({why})",
    "🎲 Couldn't split {tied}, so *{dish}* it is ({why})",
    '⚖️ Split vote ({tied}). As the neutral party, I choose *{dish}* ({why})',
  ],
  timeUpTie: [
    "⏰ Time's up, and it's a tie: {tied}. I picked *{dish}* ({why})",
    '⌛ Polls closed on a tie ({tied}). Going with *{dish}* ({why})',
    '⏰ Tied at the bell: {tied}. *{dish}* wins the tiebreak ({why})',
  ],
  whyDefault: ["today's default", 'it was the default anyway', 'the default gets the casting vote'],
  whyOverdue: ["haven't had it in a while", "it's been the longest", 'it was overdue'],
  // tieBreak "fair": the tie goes to whoever's picks have been losing lately. {owed}
  whyFair: ["{owed}'s picks have been losing lately", '{owed} was due a win', "{owed} has been outvoted lately, so it's their turn"],
  whyFairAnon: ['it goes to whoever has been outvoted lately', 'someone was due a win'],
  whyCoin: ['coin flip 🪙', 'I flipped a coin 🪙', 'pure luck 🎲'],
  nobodyVoted: [
    '😴 Nobody voted. Tonight: *{dish}* (default)',
    '🦗 Zero votes. Default it is: *{dish}*',
    '😴 Silent treatment from {all} of you. *{dish}* (default)',
    "📭 Empty ballot box. You're getting *{dish}*",
    '🤷 No votes means no complaints. *{dish}* tonight',
    '😴 I asked, you ignored. *{dish}* (default)',
  ],
  // someone's message couldn't be read, so "you all ignored me" would be unfair
  noReadableVotes: [
    '🤷 No votes I could read. Tonight: *{dish}* (default)',
    "📭 No readable votes tonight, so it's the default: *{dish}*",
    '🍽️ Nothing I could count came in. Default it is: *{dish}*',
  ],
  noDishVotes: [
    '😴 No dish votes. Tonight: *{dish}* (default)',
    '🍽️ Nobody picked a dish, so the default wins: *{dish}*',
    '🤷 Skips only, no dish votes. *{dish}* (default)',
  ],
  missedPoll: [
    "⏰ I missed today's poll (my bad). Tonight: *{dish}* (default)",
    '😬 Overslept, no poll today. Default: *{dish}*',
    "⏰ Poll didn't go out today, so it's the default: *{dish}*",
  ],
  allSkipped: [
    "🙅 Everyone's skipping tonight. No dinner, cook gets a day off 🎉",
    '🏚️ Flat is empty tonight. No dinner needed.',
    "🙅 {All} of you skipped. Kitchen's closed 🔒",
    "🎉 Nobody's eating at home. Cook's night off!",
  ],
  allSkippedTease: [
    'All of you have dates today it seems 😏',
    '{N} dates on one night? Respect 😏',
    'Whole flat out at once. Suspicious 🤨',
  ],
  grocery: [
    "🛒 Whoever's home, please check we have the groceries for this.",
    '🛒 Someone at home: check the kitchen has everything for this.',
    "🧅 Whoever's home, quick grocery check please.",
    '🛒 Home squad: do we have the stuff? Check before the cook starts.',
    "🥬 Whoever's around, check the fridge before it's too late.",
    "🛒 If you're home, peek in the kitchen. Missing something? Shout now.",
  ],
  // {name}
  dateOne: [
    '{name} has a date today it seems 😏',
    '{name} skipped. Date night? 😏',
    '{name} is eating out. With whom, we wonder 👀',
    "{name} has 'plans' tonight 😏",
    '{name} is too fancy for home food tonight 💅',
    '{name} is out tonight. Say hi to them for us 😏',
    "Not counting {name}. Apparently there's a date 😏",
    '{name} chose love over dal 💘',
  ],
  // {names}
  dateMany: [
    '{names} have dates today it seems 😏',
    '{names} both out tonight. Double date? 👀',
    "{names} skipping together. Something's going on 🤨",
    "{names} have 'plans'. Sure. 😏",
  ],
  dateSomeone: ['Someone has a date today it seems 😏', 'Someone skipped. Date night? 😏'],
  dateCount: ['{n} people have dates today it seems 😏', '{n} people skipping tonight. Suspicious 🤨'],

  // History-based extras (one at most per message), filled in by facts.js
  unanimous: ['Unanimous! Mark the calendar 📅', '{n} out of {n}. This never happens.', 'Total agreement. Who are you people?'],
  repeatWinner: [
    "{dish} for the {nth} time in two weeks. Cook's starting a fan club.",
    '{dish} again? {nth} time in two weeks. No judgement. Some judgement.',
  ],
  comeback: ['{dish} is back after {n} days 👋', "First {dish} in {n} days. It's been missed."],
  defaultStreak: [
    "That's {n} default dinners in a row. You just want me to decide, huh? 🤖",
    '{n} days of nobody voting. I could get used to this power.',
  ],
  missingStreak: ["{name} hasn't voted in {n} days. Blink twice if you need help.", '{name}: {n} days without voting. Are you okay?'],
  losingStreak: ["{name}'s pick lost {n} times in a row 💀", '{name} is 0 for {n}. Tough week.'],
  skipStreak: ["{name}'s {nth} date this week. We'd like to meet them.", "{name}: {nth} skip this week. It's serious then 💍"],
  groupStreak: ['{name} has voted {group} {n} days running. Get help.', '{name} and {group}: {n} days straight. Name a more loyal duo.'],
};

const GROUP_LABELS = {
  chicken: 'chicken 🐔',
  egg: 'eggs 🥚',
  chinese: 'Chinese 🥢',
  'dal-rice': 'dal-chawal',
  sabzi: 'sabzi',
  paneer: 'paneer 🧀',
  'one-pot': 'one-pot',
  special: 'specials',
};
export const groupLabel = (g) => GROUP_LABELS[g] ?? g;

/** Total number of distinct lines (for the curious). */
export const lineCount = () => Object.values(POOLS).reduce((n, p) => n + p.length, 0);
