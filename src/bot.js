// Entry point.
//   node src/bot.js                 run the bot
//   node src/bot.js --list-groups   print your WhatsApp groups and their ids, then exit
//   node src/bot.js --smoke         post a test poll to the group and print votes live (no state change)
// Env: CONFIG (default ./config.json), PAIR_NUMBER (link by code instead of QR, e.g. <bot number with country code>),
//      LOG_FORMAT=json (one JSON object per log line, for log collectors)

import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { connectWhatsApp } from './whatsapp.js';
import { createDinner } from './dinner.js';
import { createHandlers } from './handlers.js';
import { loadState, saveState } from './state.js';
import { localNow } from './schedule.js';
import { validateConfig } from './config.js';

const args = new Set(process.argv.slice(2));
const text = (a) => a.map((x) => (x instanceof Error ? x.stack : typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
const log =
  process.env.LOG_FORMAT === 'json'
    ? (...a) => console.log(JSON.stringify({ time: new Date().toISOString(), msg: text(a) }))
    : (...a) => console.log(new Date().toISOString(), ...a);
const notify = (title, body) =>
  execFile('osascript', ['-e', `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`], () => {});

/** Stop cleanly (exit 0, so launchd doesn't restart-loop) and say why on screen. */
function fatal(message) {
  log(message);
  notify('Dinner bot stopped', message);
  setTimeout(() => process.exit(0), 500);
}

const configPath = process.env.CONFIG || 'config.json';
let config;
try {
  config = JSON.parse(readFileSync(configPath, 'utf8'));
} catch (err) {
  fatal(`config.json is broken (${err.message}). Fix it, then restart the bot.`);
  await new Promise(() => {});
}

const checked = validateConfig(config);
for (const w of checked.warnings) log(`config note: ${w}`);
if (checked.errors.length) {
  fatal(`config.json needs fixing:\n- ${checked.errors.join('\n- ')}`);
  await new Promise(() => {});
}

// Only one copy may use the WhatsApp login at a time (the service, a smoke test, etc.).
// The lock and the health file live next to the state file, so each flat has its own.
const statePath = config.statePath || 'data/state.json';
const dataDir = dirname(statePath);
const lockPath = join(dataDir, 'bot.pid');
const healthPath = join(dataDir, 'health.json');
mkdirSync(dataDir, { recursive: true });
/** Is `pid` a running dinner bot (not just any process that reused the number)? */
function isBotProcess(pid) {
  try {
    const cmd = execFileSync('ps', ['-p', String(pid), '-o', 'command='], { encoding: 'utf8' });
    return cmd.includes('src/bot.js');
  } catch {
    return false;
  }
}
function takeLock() {
  try {
    writeFileSync(lockPath, String(process.pid), { flag: 'wx' }); // atomic: fails if it exists
    return true;
  } catch {
    const pid = Number(readFileSync(lockPath, 'utf8'));
    if (pid !== process.pid && isBotProcess(pid)) return false;
    rmSync(lockPath, { force: true }); // stale lock from a crash or power cut
    try {
      writeFileSync(lockPath, String(process.pid), { flag: 'wx' });
      return true;
    } catch {
      return false;
    }
  }
}
if (!takeLock()) {
  const msg = 'Another copy of the dinner bot is already running, so this one did not start.';
  console.log(`${msg}\nTo stop the service: launchctl bootout gui/$(id -u)/com.flat.dinnerbot`);
  notify('Dinner bot', msg);
  setTimeout(() => process.exit(0), 500);
  await new Promise(() => {});
}
const releaseLock = () => {
  try {
    if (Number(readFileSync(lockPath, 'utf8')) === process.pid) rmSync(lockPath);
  } catch {
    // already gone
  }
};
process.on('exit', releaseLock);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(0));

const state = loadState(statePath, log);
const save = () => saveState(statePath, state);

let groupJid = config.groupJid || null;
const cookJid = config.cookNumber ? `${String(config.cookNumber).replace(/\D/g, '')}@s.whatsapp.net` : null;
let smokePoll = null;

const dinner = createDinner({
  config,
  state,
  save,
  groupJid: () => groupJid,
  cookJid,
  chat: {
    sendPoll: (...a) => chat.sendPoll(...a),
    sendText: (...a) => chat.sendText(...a),
  },
  log,
});

const handlers = createHandlers({
  dinner,
  config,
  sendText: (...a) => chat.sendText(...a),
  getGroupJid: () => groupJid,
  notify,
});

const chat = await connectWhatsApp({
  authDir: config.authDir || 'auth',
  pairNumber: process.env.PAIR_NUMBER,
  log,
  getGroupJid: () => groupJid,
  findPoll: (id) => (smokePoll && smokePoll.id === id ? smokePoll : dinner.findPoll(id)),
  async onVote(pollId, voter, options, pushName, meta) {
    if (smokePoll && pollId === smokePoll.id) {
      log(`🧪 smoke vote decrypted: ${voter} (${pushName ?? '?'}) -> ${options.join(', ') || '(removed)'}`);
      return;
    }
    await handlers.onVote(pollId, voter, options, pushName, meta);
  },
  onUnreadable: (...a) => handlers.onUnreadable(...a),
  onReadable: (...a) => handlers.onReadable(...a),
  onText: (...a) => handlers.onText(...a),
  async onReady(sock) {
    if (args.has('--list-groups')) {
      const groups = await sock.groupFetchAllParticipating();
      for (const g of Object.values(groups)) console.log(`${g.id}  ${g.subject}`);
      process.exit(0);
    }
    if (!groupJid && config.groupName) {
      const groups = Object.values(await sock.groupFetchAllParticipating());
      const g = groups.find((x) => x.subject?.trim().toLowerCase() === config.groupName.trim().toLowerCase());
      if (!g) {
        fatal(`No WhatsApp group named "${config.groupName}". Check groupName / groupJid in config.json.`);
        return;
      }
      groupJid = g.id;
      log(`using group "${g.subject}" (${g.id})`);
    }
    if (!groupJid) {
      fatal('Set groupName or groupJid in config.json first.');
      return;
    }
    if (cookJid && !args.has('--smoke')) {
      // A lookup only, nothing is sent: is the cook's number on WhatsApp at all?
      try {
        const [hit] = await sock.onWhatsApp(cookJid.split('@')[0]);
        log(hit?.exists ? 'cook number is on WhatsApp ✓' : '⚠️ cook number is NOT on WhatsApp; cook messages will fail');
      } catch (err) {
        log(`could not check the cook number: ${err.message}`);
      }
    }
    if (args.has('--smoke') && !smokePoll) {
      const options = ['Test A', 'Test B', 'Test C'];
      const secret = randomBytes(32);
      const sent = await chat.sendPoll(groupJid, '🧪 Bot test: please vote (result is ignored)', options, secret);
      smokePoll = { ...sent, options, secret };
      log('🧪 smoke poll posted. Vote from each phone; every vote should print below. Ctrl+C to stop.');
    }
  },
});

if (!args.has('--smoke') && !args.has('--list-groups')) {
  log(`dinner bot running: poll ${config.schedule.pollAt}, decide ${config.schedule.decideAt} (${config.timeZone})`);
  let busy = false; // a slow send must not overlap the next tick
  let lastError = null;
  /** A heartbeat for `npm run health` (and any monitor): is it alive, connected, and did today happen? */
  const heartbeat = (ready) => {
    const { date } = localNow(config.timeZone);
    const entry = state.history.find((h) => h.date === date);
    try {
      writeFileSync(
        healthPath,
        JSON.stringify({
          at: new Date().toISOString(),
          pid: process.pid,
          connected: ready,
          today: date,
          pollPosted: !!state.polls[date]?.id,
          off: !!state.skipped?.[date], // !nodinner: no poll or result is expected
          decided: !!entry,
          announced: entry ? entry.announced !== false : false,
          cookPending: !!(entry?.cookText && entry.cookSent === false),
          lastError,
        }),
      );
    } catch {
      // the disk being full must not stop dinner
    }
  };
  setInterval(async () => {
    const ready = chat.isReady(); // asked on every tick, even a busy one: it tracks sleep/wake
    heartbeat(ready);
    if (busy || !ready || !groupJid) return;
    busy = true;
    try {
      await dinner.tick(localNow(config.timeZone));
    } catch (err) {
      lastError = { at: new Date().toISOString(), message: String(err?.message ?? err) };
      log('tick failed:', err);
    } finally {
      busy = false;
    }
  }, 30_000);
}
