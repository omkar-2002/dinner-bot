// Every message the bot sends is assembled here; the wording pools live in lines.js.

import { POOLS, pick, cycle, fill, joinNames, countWords } from './lines.js';
export { to12h };

function to12h(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${suffix}`;
}

export function pollTitle({ fallback }, schedule) {
  return `🍽️ Dinner tonight? Vote by ${to12h(schedule.decideAt)}.\nNo votes = ${fallback}\nCloses early once everyone votes.`;
}

/** The tease for whoever picked Skip ("Arjun has a date today it seems 😏"). */
export function dateLine(skipNames = [], skipCount = 0, date = '2000-01-01') {
  if (!skipCount) return '';
  if (skipNames.length === skipCount) {
    return skipCount === 1
      ? fill(pick(POOLS.dateOne, date, 'dateOne'), { name: skipNames[0] })
      : fill(pick(POOLS.dateMany, date, 'dateMany'), { names: joinNames(skipNames) });
  }
  return skipCount === 1 ? pick(POOLS.dateSomeone, date, 'dateSomeone') : fill(pick(POOLS.dateCount, date, 'dateCount'), { n: skipCount });
}

/** Who's out, without the jokes (wording.teaseSkips: false). */
function plainOut(skipNames = [], skipCount = 0) {
  if (!skipCount) return '';
  return skipNames.length === skipCount ? `Not eating tonight: ${joinNames(skipNames)}.` : `Not eating tonight: ${skipCount}.`;
}

/**
 * The single result message for the group. Wording varies by date; facts never do:
 * the dish, who picked it, who didn't vote, why a tie went the way it did, the grocery
 * check, and who skipped are always in it.
 * ctx: { date, names, missing, early, fallbackWon, skipNames, skipCount, extras: history lines }
 */
export function resultText(
  { dish, reason, tied, tieBy },
  {
    date = '2000-01-01',
    names = [],
    missing = [],
    early = false,
    fallbackWon = false,
    skipNames = [],
    skipCount = 0,
    missingCount = missing.length,
    extras = [],
    late = false,
    lateAt = '',
    unreadable = [],
    unreadableAfter = [], // voted, then sent something unreadable (maybe a change of vote)
    twoPolls = false, // a send glitch put two polls in the group and both got votes
    latePoll = false, // the poll went out late: no teasing of non-voters
    memberCount = 3,
    cookNotTold = false, // dinner was switched back on too late to message the cook
    owedName = null, // tieBy 'fair': whose pick the tie went to
    tease = true, // false: say who's out plainly, no "date" jokes
  } = {},
) {
  const counts = countWords(memberCount);
  const line = (slot, vars = {}) => fill(pick(POOLS[slot], date, slot), { ...counts, ...vars });
  const vars = {
    dish,
    who: names.length ? ` (${joinNames(names)})` : '',
    tied: (tied ?? []).join(' vs '), // dish names contain "/" and "+" themselves
    why:
      tieBy === 'fair'
        ? line(owedName ? 'whyFair' : 'whyFairAnon', { owed: owedName })
        : line(tieBy === 'coin' ? 'whyCoin' : fallbackWon || tieBy === 'fallback' ? 'whyDefault' : 'whyOverdue'),
  };

  if (reason === 'all-skipped') return [line('allSkipped'), tease ? line('allSkippedTease') : ''].filter(Boolean).join('\n');
  if (reason === 'changed') return `Tonight: *${dish}*`;

  let head;
  if (reason === 'vote') head = line(early ? 'everyoneVoted' : 'timeUp', vars);
  else if (reason === 'tie') head = line(early ? 'tie' : 'timeUpTie', vars);
  // "Nobody voted" lines tease all of you; not fair if someone's message was unreadable.
  else if (reason === 'no-votes') head = line(skipCount ? 'noDishVotes' : unreadable.length ? 'noReadableVotes' : 'nobodyVoted', vars);
  else if (reason === 'skipped-poll') head = line('missedPoll', vars);
  else if (reason === 'back-on') head = `👍 Dinner's back on. Too late for a poll, so it's the default: *${dish}*`;
  else head = `Tonight: *${dish}*`;

  // "Nobody voted" already says everyone missed it; otherwise name who didn't vote.
  const someoneVoted = reason !== 'no-votes' || skipCount > 0 || unreadable.length > 0;
  const missingWho = missing.length ? joinNames(missing) : `${missingCount} ${missingCount === 1 ? 'person' : 'people'}`;
  const plural = (missing.length || missingCount) > 1;
  const missingLine =
    !early && missingCount && someoneVoted && !['skipped-poll', 'back-on'].includes(reason)
      ? line(latePoll ? 'missingLatePoll' : 'missing', {
          missing: missingWho,
          was: plural ? 'were' : 'was',
          votewas: plural ? 'votes were' : 'vote was',
        })
      : '';
  const lateLine = late ? `😬 Sorry, I was offline at ${to12h(lateAt || '19:00')}, so this is late. Someone please tell the cook.` : '';
  const extra = extras.length ? pick(extras, date, 'extra') : '';
  const cookLine = cookNotTold ? "🌙 It's late, so I haven't messaged the cook. Someone please tell them." : '';
  // Their message arrived but WhatsApp wouldn't let me read it: not their fault.
  const unreadableLine = unreadable.length
    ? `⚠️ Couldn't read a message from ${joinNames(unreadable)} (WhatsApp glitch). If that was a vote, I missed it, sorry! Shout if tonight's pick should change.`
    : '';

  const afterLine = unreadableAfter.length
    ? `⚠️ Couldn't read a later message from ${joinNames(unreadableAfter)} (WhatsApp glitch). If that was a change of vote, I've counted the earlier one. Shout if tonight's pick should change.`
    : '';
  const twoPollsLine = twoPolls ? '🔁 WhatsApp hiccup: the poll went out twice. Votes on either one were counted.' : '';

  const outLine = tease ? dateLine(skipNames, skipCount, date) : plainOut(skipNames, skipCount);
  return [head, missingLine, unreadableLine, afterLine, twoPollsLine, line('grocery'), outLine, extra, lateLine, cookLine]
    .filter(Boolean)
    .join('\n');
}

// --- Messages to the cook. config.cook = { language: 'hinglish' | 'hindi' | 'english', salutation } ---

/** "Chicken Biryani" without the emoji in front: cleaner for the cook. */
const plainDish = (dish) => dish.replace(/^[^\p{L}\p{N}]+/u, '').trim();
const addressLine = (address) => (address ? `\n📍 ${address}` : '');

// {hi} = how you address the cook, {dish}, {people}
const COOK = {
  hinglish: {
    salutation: 'bhaiya',
    dish: [
      'Namaste {hi} 🙏 Aaj dinner mein *{dish}* banana hai, {people}.',
      '{Hi}, aaj raat ke khane mein *{dish}* bana dijiye, {people} 🙏',
      'Hello {hi} 🙏 Aaj dinner: *{dish}*, {people}. Dhanyavaad!',
    ],
    none: 'Namaste {hi} 🙏 Aaj dinner nahi banana hai, sab bahar hain. Dhanyavaad!',
    change: '{Hi}, plan change hai 🙏 Aaj *{dish}* bana dijiye, {people}. Sorry for the change!',
    people: (n) => (n === 1 ? 'sirf 1 bande ke liye' : `${n} logon ke liye`),
  },
  hindi: {
    salutation: 'भैया',
    dish: [
      'नमस्ते {hi} 🙏 आज रात के खाने में *{dish}* बनाना है, {people}।',
      '{Hi}, आज रात के खाने में *{dish}* बना दीजिए, {people} 🙏',
      'नमस्ते {hi} 🙏 आज का डिनर: *{dish}*, {people}। धन्यवाद!',
    ],
    none: 'नमस्ते {hi} 🙏 आज डिनर नहीं बनाना है, सब बाहर हैं। धन्यवाद!',
    change: '{Hi}, प्लान बदल गया है 🙏 आज *{dish}* बना दीजिए, {people}। बदलाव के लिए माफ़ कीजिए!',
    people: (n) => (n === 1 ? 'सिर्फ़ 1 व्यक्ति के लिए' : `${n} लोगों के लिए`),
  },
  english: {
    salutation: 'there',
    dish: [
      "Hello {hi} 🙏 Tonight's dinner is *{dish}*, {people}.",
      'Hi {hi}, please make *{dish}* tonight, {people} 🙏',
      'Hello {hi} 🙏 Dinner today: *{dish}*, {people}. Thank you!',
    ],
    none: 'Hello {hi} 🙏 No dinner needed tonight, everyone is out. Thank you!',
    change: 'Hi {hi}, change of plan 🙏 Please make *{dish}* tonight, {people}. Sorry for the change!',
    people: (n) => (n === 1 ? 'for just 1 person' : `for ${n} people`),
  },
};
function cookVoice(cook = {}) {
  const lang = COOK[cook?.language] ?? COOK.hinglish;
  const hi = cook?.salutation || lang.salutation;
  return { lang, vars: { hi, Hi: hi[0].toUpperCase() + hi.slice(1) } };
}

/** The cook's daily message. eating = how many flatmates are eating at home tonight. */
export function cookText(dish, eating, address, date = '2000-01-01', cook = {}) {
  const { lang, vars } = cookVoice(cook);
  return fill(pick(lang.dish, date, 'cook'), { ...vars, dish: plainDish(dish), people: lang.people(eating) }) + addressLine(address);
}
export function cookNoDinner(address, cook = {}) {
  const { lang, vars } = cookVoice(cook);
  return fill(lang.none, vars) + addressLine(address);
}
export function cookChange(dish, eating, address, cook = {}) {
  const { lang, vars } = cookVoice(cook);
  return fill(lang.change, { ...vars, dish: plainDish(dish), people: lang.people(eating) }) + addressLine(address);
}

const CHANGED_FIRST = [
  '🔄 Change of plan: *{dish}* instead. Hope the kitchen has this one 🤞',
  '🔄 Plan B: *{dish}*. Fingers crossed 🤞',
  '🔄 Switching to *{dish}*. Quick grocery check again please 🛒',
];
const CHANGED_AGAIN = [
  '🔄 Plan {letter}: *{dish}*. Someone check properly this time 😅',
  "🔄 Okay, *{dish}* then. We're running out of letters 😅",
];
/** Reply to !change. n = how many times today (1 = first). cookTold: did the bot message the cook? */
export function changed(dish, date, n = 1, cookTold = false) {
  const letter = String.fromCharCode(65 + Math.min(n, 25)); // B, C, D...
  const pool = n <= 1 ? CHANGED_FIRST : CHANGED_AGAIN;
  const head = fill(pick(pool, date, `changed${n}`), { dish, letter });
  return cookTold ? head : `${head}\nI haven't told the cook, please message them.`;
}
export const changeTooSoon = (at) => `Nothing to change yet. Dinner gets decided at ${at}.`;
export const changeBusy = "Still sending tonight's result, try !change again in a minute.";
export const changeLimit = "That's 3 changes already. Sort it out with the cook directly 😅";

export const skipAck = (who) => (who ? `👍 Noted, ${who}'s out tonight.` : "👍 Noted, you're out tonight.");
export const unskipMe = (who) => (who ? `👍 ${who}'s back in for dinner.` : "👍 You're back in for dinner.");
export const unskipAck = '👍 Dinner poll back on.';
/**
 * The nudge before the deadline. `missing`: phone digits of members who haven't voted; each
 * is written as "@<digits>", which WhatsApp shows as that person's name when they are tagged.
 */
export function reminder(missing, minutesLeft, date, tease = true) {
  const tags = missing.map((d) => `@${d}`).join(' ');
  const mins = `${minutesLeft} minute${minutesLeft === 1 ? '' : 's'}`;
  const line = tease ? cycle(POOLS.remind, date, 'remind') : POOLS.remindPlain[0];
  return fill(line, { tags, mins });
}

export const noVoteCmd = (who) =>
  `${who ? `${who}, your` : 'Your'} vote is paused for now (you're counted as away), so tonight's dish is up to the others.`;
export const dayOff = (weekday) => `${WEEKDAY_NAMES[weekday] ?? weekday} is a day off: no poll, and the cook isn't messaged.`;
export const offUntil = (date) => {
  const d = new Date(`${date}T12:00:00Z`);
  const label = `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })}`;
  return `No dinner till ${label}: no poll, and the cook isn't messaged.`;
};
export const noDinnerAck = '👍 No dinner tonight for anyone. (!unskip to undo)';
// --- !why and !want ---
const whyOne = (dish, w, nameOf, isDefault) => {
  const name = (id) => nameOf(id) ?? 'someone';
  let reason;
  if (!w) reason = isDefault ? "the one you've gone longest without" : "a pick from what you haven't had lately";
  else if (w.role === 'fresh') reason = w.since == null ? "you haven't had it since I started counting" : `not had in ${w.since} days`;
  else if (w.role === 'want') reason = `${name(w.who)} asked for it`;
  else if (w.role === 'fair')
    reason = w.likes
      ? `${name(w.who)} has been outvoted lately and tends to like this`
      : `one for ${name(w.who)}, who has been outvoted lately`;
  else if (w.fans?.length) reason = `${joinNames(w.fans.map(name))} usually ${w.fans.length === 1 ? 'goes' : 'go'} for this kind of thing`;
  else reason = 'the best all-round pick for tonight';
  return `• *${dish}*: ${reason}${w?.note ? ` · ${w.note}` : ''}${isDefault ? ' (the default if nobody votes)' : ''}`;
};
export const whyReply = (poll, nameOf) =>
  ['🤔 Why these?', ...poll.options.map((o) => whyOne(o, poll.why?.[o], nameOf, o === poll.fallback))].join('\n');
export const whyNoPoll = 'No poll yet today, so nothing to explain.';
export const wantHow = 'Say what you want, e.g. "!want paneer".';
export const wantUnknown = (what) => `Couldn't find "${what}" on the dish list.`;
export const wantAck = (who, dish, smart) =>
  smart
    ? `👍 Noted${who ? `, ${who}` : ''}. *${dish}* goes into the next poll it's allowed in.`
    : `👍 Noted${who ? `, ${who}` : ''}: *${dish}*. (Requests only shape the poll with "strategy": "smart" in config.)`;

// --- !tonight ---
export const tonightHow = 'Say which dish, e.g. "!tonight pav bhaji".';
export const tonightWhich = (names) => `Which one? ${names.map((n) => `*${n}*`).join(' / ')}. Say a bit more of the name.`;
export const tonightAlready = (dish) => `*${dish}* is already tonight's dish.`;
export const tonightSet = (dish, who, { changed = false, cookTold = false } = {}) =>
  `✅ ${changed ? 'Changed. Tonight' : 'Tonight'}: *${dish}*${who ? ` (${who}'s call)` : ''}.${changed ? '' : ' No vote needed.'}${cookTold ? '' : "\nI haven't told the cook, please message them."}`;

// --- !shuffle ---
export const shuffled = (skipsKept, last) =>
  `🔀 New poll is up 👆 Votes on the old one don't count, so vote again.${skipsKept ? ' Skips still stand.' : ''}${last ? ' That was the last shuffle for tonight.' : ''}`;
export const shufflePlanned = "🔀 Shuffled. Tonight's poll will have a different set of dishes.";
export const shuffleLimit = (max) => `That's ${max} shuffles already tonight. Pick from what's there 😅`;
export const shuffleTooLate = 'Too close to the deadline to shuffle now.';
export const shuffleDecided = (dish) => `Tonight is already decided: *${dish}*. Groceries missing? Use !change.`;
export const shuffleOff = "Dinner's off tonight (!nodinner). Send !unskip first.";
export const shuffleBusy = "Still sending tonight's poll, try !shuffle again in a few minutes.";
export const shuffleNone = 'Not enough other dishes on the list today to shuffle.';
export const shuffleFailed = "Couldn't post a new poll, so the current one stands. If a second poll shows up anyway, ignore it.";
export const shuffleRaced = 'Everyone had already voted, so that result stands. Please ignore the new poll.';

export const stillOff = 'Dinner is still off for the whole flat tonight though (!nodinner). Send !unskip again to switch it back on.';
export const help =
  "🍽️ !skip = I'm not eating tonight · !unskip = undo · !nodinner = nobody's eating · !change = groceries missing, pick the next dish · !tonight pav bhaji = we've agreed, make this · !shuffle = different options today · !want paneer = put it in the next poll · !why = why these options";
export const noDishes = (weekday) =>
  `🤷 No dinner poll today: nothing on the dish list is allowed on a ${WEEKDAY_NAMES[weekday] ?? weekday}. Dinner's on you tonight; someone please fix the dish list.`;
const WEEKDAY_NAMES = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
export const tooLate = (dish, cookTold) =>
  dish == null
    ? cookTold
      ? "Dinner's already off tonight, and the cook has been told. Call them if plans changed."
      : "Dinner's already off tonight."
    : cookTold
      ? `Already told the cook *${dish}*. Please message them yourself.`
      : `Already decided: *${dish}*. Please tell the cook directly.`;
