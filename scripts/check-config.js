// Checks config.json without starting the bot or touching WhatsApp.
//   npm run check
import { readFileSync } from 'node:fs';
import { validateConfig } from '../src/config.js';

const path = process.env.CONFIG || 'config.json';
let config;
try {
  config = JSON.parse(readFileSync(path, 'utf8'));
} catch (err) {
  console.log(`✗ ${path} is not valid JSON: ${err.message}`);
  process.exit(1);
}
const { errors, warnings } = validateConfig(config);
for (const w of warnings) console.log(`· note: ${w}`);
for (const e of errors) console.log(`✗ ${e}`);
if (errors.length) process.exit(1);
console.log(
  `✓ ${path} looks good: ${config.dishes.length} dishes, ${Object.keys(config.members ?? {}).length} members, poll ${config.schedule.pollAt}, result ${config.schedule.decideAt} (${config.timeZone})`,
);
