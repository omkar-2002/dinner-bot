// "Don't trust green tests." For each important fix, this puts the old bug back into a
// throwaway copy of the code and checks that the test suite goes red, and that the test
// written for that bug is among the failures. Touches nothing in this folder.
//   npm run mutation

import { cpSync, mkdtempSync, readFileSync, writeFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const MUTATIONS = [
  [
    'a loss is counted when one of several ticked dishes won',
    'src/facts.js',
    'if (result.dish && !mineAll.includes(result.dish)) {',
    'if (result.dish && mine !== result.dish) {',
    'S2 ',
  ],
  ['the poll allows only one pick', 'src/whatsapp.js', 'selectableCount: 0,', 'selectableCount: 1,', 'V1 '],
  [
    'Skip ticked with a dish still votes for the dish',
    'src/dinner.js',
    '      if (optionNames.includes(poll.skipOption)) optionNames = [poll.skipOption];\n',
    '',
    'V3 ',
  ],
  [
    'a dish someone ticked is rested anyway',
    'src/recommend.js',
    'return CHOSEN.has(day?.reason) && !!day.dish && !(day.counts?.[d.name] > 0);',
    'return CHOSEN.has(day?.reason) && !!day.dish;',
    'R7 ',
  ],
  [
    'the cook cooks for a flatmate who is away',
    'src/dinner.js',
    'const eaters = () => (Object.keys(members()).length ? voters().length : expectedVoters());',
    'const eaters = () => expectedVoters();',
    'N1 ',
  ],
  [
    "a noVote member's dish is counted",
    'src/dinner.js',
    'const muted = noVote().has(digitsOf(voterId)) && optionNames.some((o) => o !== poll.skipOption);',
    'const muted = false;',
    'N1 ',
  ],
  [
    'the reminder tags a noVote member',
    'src/dinner.js',
    'const missing = voters().filter((d) => !voted.has(d) && !unread.has(d));',
    'const missing = Object.keys(members()).filter((d) => !voted.has(d) && !unread.has(d));',
    'N2 ',
  ],
  [
    'a noVote member can still pick the dish with a command',
    'src/dinner.js',
    "['!tonight', '!shuffle', '!change', '!want', '!nodinner'].includes(cmd)",
    'false',
    'N3 ',
  ],
  [
    "yesterday's options come straight back",
    'src/recommend.js',
    'const fresh = scored.filter((c) => c.seen > noRepeatDays && c.restLeft <= 0);',
    'const fresh = scored.filter((c) => c.since > noRepeatDays && c.restLeft <= 0);',
    'R1 ',
  ],
  [
    'a turned-down dish does not rest',
    'src/recommend.js',
    'const fresh = scored.filter((c) => c.seen > noRepeatDays && c.restLeft <= 0);',
    'const fresh = scored.filter((c) => c.seen > noRepeatDays);',
    'R2 ',
  ],
  [
    'turned down twice rests no longer than once',
    'src/recommend.js',
    'const rest = passedOver.length >= 2 ? REST_DAYS_TWICE : REST_DAYS;',
    'const rest = REST_DAYS;',
    'R3 ',
  ],
  [
    'a night nobody voted on counts as turning dishes down',
    'src/recommend.js',
    'return CHOSEN.has(day?.reason) && !!day.dish && !(day.counts?.[d.name] > 0);',
    'return !!day && !(day.counts?.[d.name] > 0);',
    'R4 ',
  ],
  [
    'the health check cries wolf on a day off',
    'src/health.js',
    'if (health.today === clock.date && age < 120 && !quiet) {',
    'if (health.today === clock.date && age < 120) {',
    'H4 ',
  ],
  ['off dates are ignored', 'src/dinner.js', ' || !!offDateUntil(config.schedule, date);', ';', 'O5 '],
  ['the health check cries wolf on an off date', 'src/health.js', ' || !!offDateUntil(config.schedule, clock.date);', ';', 'H4 '],
  ['a poll goes out on a day off', 'src/dinner.js', '      if (isOffDay(clock.date)) return null;\n', '', 'O1 '],
  [
    'a command switches dinner on during a day off',
    'src/dinner.js',
    "if (isOffDay(date) && ['!skip', '!unskip', '!nodinner', '!shuffle', '!tonight', '!change'].includes(cmd)) {",
    'if (false) {',
    'O2 ',
  ],
  [
    'a misspelt day off is accepted and silently ignored',
    'src/config.js',
    'if (!Array.isArray(off) || off.some((d) => !days.includes(String(d).toLowerCase().slice(0, 3))))',
    'if (!Array.isArray(off))',
    'O4 ',
  ],
  [
    '!tonight guesses between two dishes that match',
    'src/dinner.js',
    '        if (found.length > 1) return text.tonightWhich(found.map((d) => d.name)); // never guess what gets cooked\n',
    '',
    'T4 ',
  ],
  [
    'a dish set with !tonight is voted over at the deadline',
    'src/dinner.js',
    '        state.history.push(entry);\n        if (poll) poll.decided = true;\n        trySave();\n        log(`[${date}] set by command',
    '        trySave();\n        log(`[${date}] set by command',
    'T1 ',
  ],
  [
    '!tonight cooks for people who said they are not eating',
    'src/dinner.js',
    'const eating = Math.max(1, eaters() - counted(out).length);\n        delete',
    'const eating = eaters();\n        delete',
    'T2 ',
  ],
  [
    'the cook is not told when !tonight replaces an announced dish',
    'src/dinner.js',
    '            done.cookSent = false;\n          }\n          if (done.dish) done.changedFrom',
    '          }\n          if (done.dish) done.changedFrom',
    'T3 ',
  ],
  [
    'a shuffle offers dishes that were already offered today',
    'src/dinner.js',
    'const tried = new Set(state.shuffles[date]?.tried ?? []);',
    'const tried = new Set();',
    'F1 ',
  ],
  [
    'a shuffle forgets who said they are not eating',
    'src/dinner.js',
    '    for (const voter of out) fresh.votes[voter] = [fresh.skipOption];\n',
    '',
    'F3 ',
  ],
  ['the menu can be shuffled all evening', 'src/dinner.js', 'if (used.n >= MAX_SHUFFLES) return', 'if (false) return', 'F4 '],
  ['a shuffle minutes before the deadline', 'src/dinner.js', 'if (left < MIN_POLL_MINUTES) return text.shuffleTooLate;', '', 'F6 '],
  [
    'a shuffle whose poll could not be sent uses up a turn',
    'src/dinner.js',
    "      restore(); // a shuffle that didn't happen doesn't use up a turn\n",
    '',
    'F7 ',
  ],
  [
    'nobody is reminded after a late shuffle',
    'src/dinner.js',
    '(poll.lateStart && !poll.shuffled)) return;',
    '(poll.lateStart)) return;',
    'F9 ',
  ],
  ['the reminder nags again on every tick', 'src/dinner.js', '    poll.reminded = true;\n', '', 'R1 '],
  [
    'the reminder tags someone whose message was unreadable',
    'src/dinner.js',
    'filter((d) => !voted.has(d) && !unread.has(d));',
    'filter((d) => !voted.has(d));',
    'R5 ',
  ],
  [
    'the reminder guesses who is missing when a voter cannot be matched',
    'src/dinner.js',
    "    if (Object.keys(poll.votes).some((v) => v.endsWith('@lid') && !(digitsOf(v) in members()))) return;\n",
    '',
    'R6 ',
  ],
  [
    'the reminder always says the configured minutes, even when less is left',
    'src/dinner.js',
    'text.reminder(missing, left, clock.date',
    'text.reminder(missing, before, clock.date',
    'R7 ',
  ],
  [
    'the reminder fires on a poll that went out late',
    'src/dinner.js',
    '(poll.lateStart && !poll.shuffled)) return;',
    '(false)) return;',
    'R8 ',
  ],
  [
    'the real bot sends the reminder without tagging anyone',
    'src/whatsapp.js',
    'await sock.sendMessage(jid, tagged);',
    'await sock.sendMessage(jid, { text: tagged.text });',
    'R14 ',
  ],
  [
    'a tag uses the phone number in a group that uses private ids',
    'src/mentions.js',
    'if (!p || p.id === jid) return jid;',
    'return jid;',
    'R13 ',
  ],
  [
    'votes on a poll whose send "failed" are thrown away',
    'src/dinner.js',
    '    for (const [date, tries] of Object.entries(state.attempts)) {',
    '    for (const [date, tries] of []) {',
    'W26 ',
  ],
  [
    'votes on the first of two polls are thrown away',
    'src/dinner.js',
    'if (others.length) poll.also = others.map((a) => ({ id: a.id, secret: a.secret }));',
    '',
    'W27 ',
  ],
  [
    'the retry after a failed send offers different dishes',
    'src/dinner.js',
    '    let picked = prior[0];',
    '    let picked = null;',
    'W27b ',
  ],
  [
    'a vote on an old "failed" poll reopens a day that is over',
    'src/dinner.js',
    'if (!hit || state.polls[date] || state.history.some((h) => h.date === date)) continue;',
    'if (!hit || state.polls[date]) continue;',
    'W29 ',
  ],
  [
    'an unreadable change of vote is passed over in silence',
    'src/dinner.js',
    'const unreadableAfter = [...unreadable].filter((d) => voted.has(d))',
    'const unreadableAfter = [].filter((d) => voted.has(d))',
    'W30 ',
  ],
  ['the real bot sends polls under an id it does not know', 'src/whatsapp.js', 'id ? { messageId: id } : {});', '{});', 'W24 '],
  [
    'first-night bug: a failed-decrypt stub is remembered as "seen"',
    'src/inbox.js',
    "CIPHERTEXT) return 'unreadable';",
    "CIPHERTEXT) { seen.add(msg.key.id); return 'unreadable'; }",
    'W1 ',
  ],
  ['an older vote may overwrite a newer one', 'src/dinner.js', 'sentAtMs < poll.voteAt[voterId]', 'false', 'W3 '],
  [
    'commands delivered from the offline backlog are dropped',
    'src/inbox.js',
    "(type === 'notify' || type === 'append')",
    "type === 'notify'",
    'W6 ',
  ],
  [
    'a LID and a phone number are two people',
    'src/dinner.js',
    '    if (pn) {\n      for (const lid of',
    '    if (false) {\n      for (const lid of',
    'W12 ',
  ],
  [
    "a guest's vote hides the real non-voter",
    'src/dinner.js',
    "v.endsWith('@lid') && !(digitsOf(v) in members())).length",
    '!(digitsOf(v) in members())).length',
    'W15 ',
  ],
  [
    'an unreadable message is never cleared when its re-send is readable',
    'src/inbox.js',
    'if (unread.has(msg.key.id)) {',
    'if (false) {',
    'W20 ',
  ],
  [
    '"nobody voted" teasing even when a message was unreadable',
    'src/messages.js',
    "unreadable.length ? 'noReadableVotes' : 'nobodyVoted'",
    "'nobodyVoted'",
    'W22 ',
  ],
  [
    'a night nobody was told about is recorded as eaten',
    'src/dinner.js',
    "        dish: null,\n        reason: state.skipped?.[date] ? 'no-dinner' : 'unannounced',",
    "        dish: result.dish,\n        reason: state.skipped?.[date] ? 'no-dinner' : 'unannounced',",
    'E1 ',
  ],
  [
    'a result is announced hours after the deadline',
    'src/dinner.js',
    'closing the day quietly`);\n      silent = true;',
    'closing the day quietly`);',
    'E5 ',
  ],
  [
    'the cook is messaged late at night when dinner is switched back on',
    'src/dinner.js',
    'cookText: cookJid && !tooLateForCook ? cookBody : null,',
    'cookText: cookJid && !late ? cookBody : null,',
    'E2 ',
  ],
  ['non-voters are teased when the poll itself was late', 'src/dinner.js', 'latePoll: !!poll?.lateStart,', 'latePoll: false,', 'E7 '],
  [
    '!change can land on a disabled or not-today dish',
    'src/dinner.js',
    'config.dishes.filter((d) => allowedToday(d, date, settings) && !tried.has(d.name))',
    'config.dishes.filter((d) => !tried.has(d.name))',
    'E10 ',
  ],
  [
    'a half-sent poll placeholder blocks the poll after a restart',
    'src/dinner.js',
    'for (const [d, p] of Object.entries(state.polls)) if (!p.id) delete state.polls[d];',
    '',
    'E16 ',
  ],
  ['a state file of the wrong shape is accepted', 'src/state.js', 'if (problem) throw new Error(problem);', '', 'E19 '],
  ['the scheduler runs before the offline backlog is in', 'src/gate.js', 'return now >= readyAt;', 'return true;', 'G1 '],
  ['streak jokes nag every day', 'src/facts.js', 'const notable = (n) => MILESTONES.has(n);', 'const notable = (n) => n >= 3;', 'S1 '],
  [
    'someone who never votes counts as "outvoted"',
    'src/smart.js',
    "if (winner && p && p !== 'SKIP' && age <= FAIR_WINDOW)",
    "if (winner && p !== 'SKIP' && age <= FAIR_WINDOW)",
    'S6 ',
  ],
  ['the smart recommender ignores what people like', 'src/smart.js', 'W.appeal * parts.appeal +', '0 * parts.appeal +', 'S15 '],
  [
    'a winner is credited to the wrong people',
    'src/dinner.js',
    '      .filter(([, picks]) => picks.includes(dish))\n      .map(([v]) => nameOf(digitsOf(v)));',
    '      .map(([v]) => nameOf(digitsOf(v)));',
    'M1 ',
  ],
  [
    'the real bot forgets to connect a handler the tests use',
    'src/whatsapp.js',
    '    onUnreadable,\n    onReadable,\n    log,',
    '    onUnreadable,\n    log,',
    'W24 ',
  ],
  ['the cook gets the wrong headcount', 'src/dinner.js', 'Math.max(1, eaters() - counted(skippers).length)', 'eaters()', 'M1 '],
];

const work = mkdtempSync(join(tmpdir(), 'dinner-mutation-'));
for (const dir of ['src', 'test', 'scripts']) cpSync(dir, join(work, dir), { recursive: true });
for (const f of ['package.json', 'config.example.json']) cpSync(f, join(work, f));
symlinkSync(join(process.cwd(), 'node_modules'), join(work, 'node_modules'));

const run = () => spawnSync('sh', ['-c', 'node --test test/*.test.js'], { cwd: work, encoding: 'utf8' });
const failed = (out) => [...out.matchAll(/^not ok \d+ - (.*)$/gm)].map((m) => m[1]);

const clean = run();
if (clean.status !== 0) {
  console.log('The suite is not green to begin with; fix that first.');
  process.exit(1);
}
let bad = 0;
for (const [what, file, find, replace, expect] of MUTATIONS) {
  const path = join(work, file);
  const original = readFileSync(path, 'utf8');
  if (original.split(find).length !== 2) {
    console.log(`✗ ${what}\n    could not apply: the code it targets has changed (${file})`);
    bad++;
    continue;
  }
  writeFileSync(path, original.replace(find, replace));
  const fails = failed(run().stdout);
  writeFileSync(path, original);
  const caught = fails.some((name) => name.startsWith(expect));
  if (!caught) bad++;
  console.log(
    `${caught ? '✓' : '✗'} ${what}\n    ${fails.length} test(s) fail${caught ? `, including ${expect.trim()}` : `; expected ${expect.trim()} among them: ${fails.map((f) => f.split(' ')[0]).join(', ') || 'none'}`}`,
  );
}
rmSync(work, { recursive: true, force: true });
console.log(bad ? `\n${bad} bug(s) put back without the expected test failing.` : `\nAll ${MUTATIONS.length} bugs put back were caught.`);
process.exit(bad ? 1 : 0);
