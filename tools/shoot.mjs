// Capture the built page offline. Keep all three images inside the dossier's byte budget.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [override, output, destination, input] = process.argv.slice(2);
const cache = join(homedir(), '.cache/ms-playwright');
const chrome = override || (existsSync(cache) && readdirSync(cache).sort().reverse()
 .map(name => join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell')).find(existsSync));
const firefox = process.env.FIREFOX || '/usr/bin/firefox';
const require = createRequire(import.meta.url);
const R = require('../dashboard/model.js');
const A = require('../dashboard/allocator.js');
R.use(require('../lib/tables.json'));
const snapshot = input.endsWith('.json') ? input : join(input, 'snapshot.json');
const { rows } = R.build(JSON.parse(readFileSync(snapshot, 'utf8')));
const farms = rows.map(({ p, v, rank }) => ({ ...p, v, rank, probability: v.time_factor }));
const [detail] = A.allocate(farms, A.DEFAULT_CAPITAL, A.DEFAULT_RATE, (farm, budget) => R.farmQuote(farm, farm.v, budget));
const detailHash = new URLSearchParams({ p: detail?.slug ?? rows[0].p.slug });
if (detail) detailHash.set('ticket', [detail.capital, A.DEFAULT_RATE].join(','));
const shots = [
 { name: '1-board', hash: '', width: 1440, height: 1440, scale: 1 },
 { name: '2-detail', hash: detailHash.toString(), width: 800, height: 1000, scale: 1.44 },
 { name: '3-filtered', hash: 'scope=early&dep=10000&verdict=farm&sort=plan&dir=desc', width: 800, height: 1000, scale: 1.44 }
];
const scratch = mkdtempSync(join(tmpdir(), 'forkA-capture-'));
const fontConfig = join(scratch, 'fonts.conf');
writeFileSync(fontConfig, `<fontconfig><dir>/usr/share/fonts</dir><cachedir>${scratch}/fonts</cachedir>
 <alias><family>serif</family><prefer><family>FreeSerif</family></prefer></alias>
 <alias><family>sans-serif</family><prefer><family>Adwaita Sans</family></prefer></alias>
 <alias><family>monospace</family><prefer><family>Adwaita Mono</family></prefer></alias></fontconfig>`);
const screenshotEnv = { ...process.env, FONTCONFIG_FILE: process.env.FONTCONFIG_FILE || fontConfig };

function pageUrl(hash) {
 const url = pathToFileURL(resolve(output, 'dashboard/index.html'));
 url.hash = hash;
 return url.href;
}

function budgeted(capture) {
 let lo = 30, hi = 100, best;
 while (lo <= hi) {
  const quality = (lo + hi) >> 1, bytes = capture(quality);
  if (bytes.length > 350000) hi = quality - 1;
  else {
   if (bytes.length >= 300000) best = bytes;
   lo = quality + 1;
  }
 }
 if (!best) throw new Error('No JPEG quality fits the 300–350 KB budget');
 return best;
}

function run(binary, args) {
 const result = spawnSync(binary, args, { maxBuffer: 4 * 1024 * 1024, timeout: 15000 });
 if (result.status !== 0) throw result.error || new Error(result.stderr.toString());
 return result.stdout;
}

async function firefoxCapture(shot) {
 const { name, hash, width, height, scale } = shot;
 const png = join(scratch, name + '.png');
 const profile = mkdtempSync(join(scratch, 'profile-'));
 writeFileSync(join(profile, 'user.js'), [
  'user_pref("toolkit.shutdown.fastShutdownStage", 1);',
  'user_pref("layout.css.devPixelsPerPx", "1");',
  'user_pref("network.captive-portal-service.enabled", false);',
  'user_pref("network.connectivity-service.enabled", false);',
  'user_pref("app.update.enabled", false);'
 ].join('\n'));
 let url = pageUrl(hash);
 if (scale !== 1) {
  const frame = join(scratch, name + '.html');
  writeFileSync(frame, `<!doctype html><meta charset=utf-8><style>
   body{margin:0;overflow:hidden;background:#f6f3ec}
   iframe{display:block;border:0;width:${width}px;height:${height}px;transform:scale(${scale});transform-origin:top left}
   </style><iframe title="Launch Radar" src="${url.replaceAll('&', '&amp;')}"></iframe>`);
  url = pathToFileURL(frame).href;
 }
 const w = Math.round(width * scale), h = Math.round(height * scale);
 const proc = spawn(firefox, ['--headless', '--no-remote', '--profile', profile, '--window-size', `${w},${h}`, '--screenshot', png, url], {
  env: { ...screenshotEnv, MOZ_CRASHREPORTER_DISABLE: '1', XDG_CACHE_HOME: scratch, XDG_CONFIG_HOME: scratch,
   XRE_PROFILE_PATH: profile, XRE_PROFILE_LOCAL_PATH: profile }, detached: true, stdio: 'ignore'
 });
 let failure, pixels, aborted = false;
 proc.on('error', error => { failure = error; });
 proc.on('exit', code => { if (code !== 0) aborted = true; });
 try {
  for (let i = 0; i < 150; i++) {
   if (failure) throw failure;
   if (existsSync(png)) {
    const bytes = readFileSync(png);
    if (bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) {
     pixels = bytes;
     break;
    }
   }
   if (aborted) break;
   await delay(150);
  }
 } finally {
  if (proc.pid) {
   try { process.kill(-proc.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
 }
 if (!pixels || pixels.readUInt32BE(16) !== w || pixels.readUInt32BE(20) !== h) throw new Error('Incomplete Firefox capture: ' + name);
 return png;
}

async function chromiumCapture(shot) {
 const png = join(scratch, shot.name + '.png');
 const profile = mkdtempSync(join(scratch, 'profile-'));
 const { width, height, scale } = shot;
 const proc = spawn(chrome, ['--headless', '--no-sandbox', '--disable-background-networking', '--hide-scrollbars',
  '--allow-file-access-from-files', `--window-size=${width},${height}`, `--force-device-scale-factor=${scale}`,
  `--user-data-dir=${profile}`, `--screenshot=${png}`, pageUrl(shot.hash)], { stdio: 'ignore', env: screenshotEnv });
 await new Promise((ok, fail) => {
  const timer = setTimeout(() => proc.kill(), 20000);
  proc.once('error', fail);
  proc.once('close', code => { clearTimeout(timer); if (code === 0 && existsSync(png)) ok(); else fail(new Error('Chromium capture failed: ' + shot.name)); });
 });
 return png;
}

try {
 const captured = [];
 for (const shot of shots) {
  const png = await (chrome ? chromiumCapture(shot) : firefoxCapture(shot));
  const ppm = join(scratch, shot.name + '.ppm');
  run('ffmpeg', ['-v', 'error', '-threads', '1', '-i', png, '-frames:v', '1', ppm]);
  const bytes = budgeted(quality => run('cjpeg', ['-quality', String(quality), '-sample', '1x1', '-optimize', ppm]));
  captured.push([shot.name + '.jpg', bytes]);
 }
 for (const [file, bytes] of captured) {
  writeFileSync(join(destination, file), bytes);
  console.log(file, bytes.length, 'bytes');
 }
} finally {
 rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
