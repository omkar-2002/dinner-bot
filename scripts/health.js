// Is the bot alive? Reads the heartbeat file the bot writes every 30 seconds.
// Connects to nothing and sends nothing. Exit code 0 = healthy, 1 = not.
//   npm run health
// Use it from cron / launchd / a monitor: non-zero exit means someone should look.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { judge } from '../src/health.js';

let config;
try {
  config = JSON.parse(readFileSync(process.env.CONFIG || 'config.json', 'utf8'));
} catch (err) {
  console.log(`✗ cannot read config.json: ${err.message}`);
  process.exit(1);
}
const path = join(dirname(config.statePath || 'data/state.json'), 'health.json');

{
  let health;
  try {
    health = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    console.log(`✗ no heartbeat file at ${path}: the bot has not run from this folder`);
    process.exit(1);
  }
  const problems = judge(health, config);
  if (problems.length) {
    for (const p of problems) console.log(`✗ ${p}`);
    process.exit(1);
  }
  console.log(`✓ running (pid ${health.pid}), connected, last heartbeat ${health.at}`);
}
