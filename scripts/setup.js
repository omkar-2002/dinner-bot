// Asks a few questions and writes config.json. Touches nothing else and never connects
// to WhatsApp.   npm run setup

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { validateConfig } from '../src/config.js';

const digits = (s) => String(s ?? '').replace(/\D/g, '');

/**
 * The example config with the answers filled in. Pure: no files, no prompts.
 * answers: { timeZone, groupName, members: [{ number, name }], pollAt, decideAt,
 *            cookNumber, cookAddress, cookLanguage, cookSalutation }
 */
export function buildConfig(example, answers) {
  const config = structuredClone(example);
  config.timeZone = answers.timeZone || example.timeZone;
  config.groupName = answers.groupName || example.groupName;
  config.groupJid = '';
  config.schedule = {
    ...example.schedule,
    pollAt: answers.pollAt || example.schedule.pollAt,
    decideAt: answers.decideAt || example.schedule.decideAt,
  };
  config.members = Object.fromEntries(
    (answers.members ?? []).filter((m) => digits(m.number)).map((m) => [digits(m.number), String(m.name ?? '').trim()]),
  );
  config.cookNumber = digits(answers.cookNumber);
  config.cookAddress = answers.cookAddress ?? '';
  config.cook = { ...(example.cook ?? {}), language: answers.cookLanguage || 'hinglish', salutation: answers.cookSalutation || 'bhaiya' };
  return config;
}

async function main() {
  const target = process.env.CONFIG || 'config.json';
  const rl = createInterface({ input: process.stdin });
  const lines = rl[Symbol.asyncIterator](); // works typed or piped; a closed input answers "" to the rest
  const ask = async (q, fallback = '') => {
    process.stdout.write(fallback ? `${q} [${fallback}]: ` : `${q}: `);
    const { value } = await lines.next();
    return String(value ?? '').trim() || fallback;
  };
  try {
    if (existsSync(target) && !/^y/i.test(await ask(`${target} already exists. Replace it? (y/N)`, 'N'))) {
      console.log('Left it alone.');
      return;
    }
    const example = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'));
    console.log('\nPhone numbers: digits with the country code, e.g. 919812345678. Nothing is sent anywhere.\n');
    const answers = {
      timeZone: await ask('Your time zone', Intl.DateTimeFormat().resolvedOptions().timeZone || example.timeZone),
      groupName: await ask("Your flat's WhatsApp group, exactly as it is named"),
      members: [],
    };
    for (;;) {
      const number = await ask(`Flatmate ${answers.members.length + 1}'s number (Enter when done)`);
      if (!number) break;
      answers.members.push({ number, name: await ask('  Their first name') });
    }
    answers.pollAt = await ask('Post the poll at (24-hour)', example.schedule.pollAt);
    answers.decideAt = await ask('Announce the result at (when the cook needs to know)', example.schedule.decideAt);
    answers.cookNumber = await ask("The cook's number (Enter to message the cook yourselves)");
    if (answers.cookNumber) {
      answers.cookAddress = await ask('Address line for the cook', example.cookAddress);
      answers.cookLanguage = await ask('Language for the cook: hinglish, hindi or english', 'hinglish');
      answers.cookSalutation = await ask('How to address the cook (bhaiya, didi, aunty…)', 'bhaiya');
    }
    const config = buildConfig(example, answers);
    const { errors, warnings } = validateConfig(config);
    writeFileSync(target, JSON.stringify(config, null, 2) + '\n');
    console.log(`\nWrote ${target}. The dish list is the example one: edit "dishes" to match what your cook makes.`);
    for (const w of warnings) console.log(`Note: ${w}`);
    for (const e of errors) console.log(`Fix: ${e}`);
    console.log(
      errors.length
        ? '\nFix the lines above in the file, then run: npm run check'
        : '\nNext: npm run preview   (prints every message; sends nothing)',
    );
  } finally {
    rl.close();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) await main();
