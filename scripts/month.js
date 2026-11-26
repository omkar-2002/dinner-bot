// A month in the flat, with everything that goes wrong on real WhatsApp thrown in at
// random: unreadable votes, re-sends, duplicates, changed minds, LID-only ids, the laptop
// asleep, !skip / !nodinner / !change. Sends NOTHING: it runs on the fake in test/helpers.
//   npm run month              30 days, seed 1, prints every message the group and cook would get
//   npm run month -- 60 7      60 days, seed 7
// test/month.test.js runs many seeds and checks every message against what really happened.

import { makeFlat, addDays, PEOPLE, baseConfig } from '../test/helpers/flat.js';
import { fileURLToPath } from 'node:url';

const WHO = ['Arjun', 'Isha', 'Omar'];
const HABITS = {
  Arjun: { votes: 0.85, skips: 0.1, likes: 'chicken' },
  Isha: { votes: 0.55, skips: 0.08, likes: 'paneer' },
  Omar: { votes: 0.75, skips: 0.06, likes: 'dal-rice' },
};

export async function simulateMonth({ seed = 1, days = 30, start = '2026-12-01', config = baseConfig(), calm = false } = {}) {
  let s = seed * 2654435761;
  const rand = () => (s = (Math.imul(s ^ (s >>> 15), 2246822507) ^ Math.imul(s ^ (s >>> 13), 3266489909)) >>> 0) / 4294967296;
  const chance = (p) => !calm && rand() < p;
  const flat = makeFlat({ config });
  for (const w of WHO) flat.lidMap.set(PEOPLE[w].lid, PEOPLE[w].pn);
  const out = [];

  for (let i = 0; i < days; i++) {
    const date = addDays(start, i);
    const from = flat.sent.length;
    const truth = { date, picks: {}, unreadable: new Set(), events: [], noDinner: false };
    const note = (e) => truth.events.push(e);

    // Before the poll
    for (const w of WHO) {
      if (chance(0.04)) {
        flat.setNow(date, '11:00');
        await flat.says(w, '!skip');
        truth.picks[w] = 'SKIP';
        note(`${w} !skip in the morning`);
      }
    }
    if (chance(0.03)) {
      flat.setNow(date, '12:00');
      await flat.says('Omar', '!nodinner');
      truth.noDinner = true;
      note('!nodinner at noon');
    }

    // The poll: on time, late (bot was restarted), or missed
    const pollMood = rand();
    const pollTime = chance(0.05) && pollMood < 0.6 ? '18:25' : '18:00';
    if (pollTime !== '18:00') note('bot started late: poll at 18:25');
    await flat.tick(date, pollTime);
    const poll = flat.poll(date);

    if (poll?.id && !flat.entry(date)) {
      const groupOf = (name) => config.dishes.find((d) => d.name === name)?.group;
      for (const w of WHO) {
        if (flat.entry(date)) break; // closed early
        const h = HABITS[w];
        const r = rand();
        if (truth.picks[w] === 'SKIP' && r > 0.2) continue; // stays out
        if (r > h.votes + h.skips) continue; // didn't vote
        const liked = poll.options.find((o) => groupOf(o) === h.likes);
        let choice = r < h.skips ? poll.skipOption : liked && rand() < 0.7 ? liked : poll.options[Math.floor(rand() * poll.options.length)];
        flat.setNow(date, pollTime === '18:00' ? '18:10' : '18:30');
        const ids = chance(0.1) ? 'lid' : chance(0.1) ? 'pn' : 'both';
        const vote = flat.wa.vote(w, choice, { ids });
        const record = () => (truth.picks[w] = choice === poll.skipOption ? 'SKIP' : choice);
        if (chance(0.04)) {
          await flat.deliver(flat.wa.stub(vote)); // never re-sent
          truth.unreadable.add(w);
          note(`${w}'s vote was unreadable and never re-sent`);
          continue;
        }
        if (chance(0.08)) {
          await flat.deliver(flat.wa.stub(vote));
          note(`${w}'s vote failed to decrypt, then was re-sent`);
        }
        await flat.deliver(vote);
        record();
        if (chance(0.1)) await flat.deliver(vote, 'append'); // duplicate
        if (!flat.entry(date) && chance(0.12)) {
          flat.setNow(date, pollTime === '18:00' ? '18:20' : '18:35');
          if (chance(0.3)) {
            await flat.votes(w, null);
            delete truth.picks[w];
            note(`${w} took the vote back`);
          } else {
            choice = poll.options[Math.floor(rand() * poll.options.length)];
            await flat.votes(w, choice);
            record();
            note(`${w} changed to ${choice}`);
          }
        }
      }
    }

    // The deadline: on time, a bit late, or the laptop slept all night
    const wake = chance(0.04) ? '19:05' : chance(0.03) ? '19:40' : chance(0.02) ? null : '18:45';
    if (wake !== '18:45') note(wake ? `laptop asleep at the deadline, woke at ${wake}` : 'laptop asleep until next morning');
    if (wake) await flat.tick(date, wake);
    truth.early =
      flat.sent.slice(from).some((m) => m.kind === 'text' && m.to !== undefined && flat.entry(date)) && wake === '18:45' && false;

    // After the result
    const entry = flat.entry(date);
    truth.dishBeforeChange = entry?.dish ?? null;
    if (entry?.dish && entry.announced && chance(0.07)) {
      flat.setNow(date, wake === '18:45' ? '18:55' : '19:50');
      await flat.says('Arjun', '!change');
      note('Arjun: !change (groceries missing)');
    }

    out.push({
      date,
      truth,
      poll,
      entry: flat.entry(date),
      messages: flat.sent.slice(from).map((m) => ({ ...m, to: m.to.endsWith('@g.us') ? 'group' : 'cook' })),
    });
  }
  return { days: out, flat };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [days = 30, seed = 1] = process.argv.slice(2).map(Number);
  const run = await simulateMonth({ seed, days });
  const indent = (t) =>
    t
      .split('\n')
      .map((l) => `      │ ${l}`)
      .join('\n');
  for (const day of run.days) {
    console.log(`\n📅 ${day.date}${day.truth.events.length ? `   [${day.truth.events.join('; ')}]` : ''}`);
    for (const m of day.messages) {
      if (m.kind === 'poll') console.log(`   📊 poll: ${m.options.join(' | ')}   (default: ${day.poll?.fallback})`);
      else console.log(`   ${m.to === 'cook' ? '👨‍🍳 cook' : '💬 group'}\n${indent(m.body)}`);
    }
    if (!day.messages.length) console.log('   (nothing sent)');
  }
}
