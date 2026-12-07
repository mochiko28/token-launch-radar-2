import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const [output, destination] = process.argv.slice(2);
if (!output || !destination) throw new Error('Usage: node tools/shoot.mjs BUILD SCREENSHOTS');
const chrome = process.env.CHROME || findChrome();
const firefox = process.env.FIREFOX;
if (!chrome && !firefox) throw new Error('Set CHROME or install the Playwright Chromium headless shell');
const shots = [
  ['1-board', 'tab=board', 1440, 1440, 1, 'full board = board.json'],
  ['2-detail', detailHash(), 768, 960, 1.5, 'Farm steps'],
  ['3-filtered', 'scope=below&verdict=farm&family=dex&sort=net&dir=desc', 768, 960, 1.5, 'full board = board.json']
];
const scratch = mkdtempSync(join(tmpdir(), 'radar-browser-'));
mkdirSync(destination, { recursive: true });

function findChrome() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const candidates = existsSync(cache) ? readdirSync(cache).sort().reverse().map(name =>
    join(cache, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell')) : [];
  return [...candidates, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
}

function detailHash() {
  const { rows } = JSON.parse(readFileSync(join(output, 'board.json'), 'utf8'));
  const eligible = rows.filter(row => row.on_watchlist && row.farm_steps.length === 8);
  const target = rows.length / 2;
  const isFarm = row => Number(row.farm.verdict === 'farm');
  const row = eligible.sort((a, b) => isFarm(b) - isFarm(a) || Math.abs(a.rank - target) - Math.abs(b.rank - target))[0];
  if (!row) throw new Error('No watchlist protocol with a full farm plan');
  return new URLSearchParams({ selected: row.slug }).toString();
}

function devtools(browser) {
  // Chrome's debugging pipe uses null-delimited CDP JSON on descriptors 3 and 4.
  const pending = new Map();
  let nextId = 0;
  let received = '';
  browser.stdio[4].setEncoding('utf8').on('data', chunk => {
    received += chunk;
    let end;
    while ((end = received.indexOf('\0')) >= 0) {
      const packet = JSON.parse(received.slice(0, end));
      received = received.slice(end + 1);
      const call = pending.get(packet.id);
      if (!call) continue;
      pending.delete(packet.id);
      clearTimeout(call.timeout);
      if (packet.error) call.reject(new Error(packet.error.message));
      else call.resolve(packet.result);
    }
  });
  function abort(error) {
    for (const call of pending.values()) {
      clearTimeout(call.timeout);
      call.reject(error);
    }
    pending.clear();
  }
  browser.on('error', abort);
  browser.on('exit', code => abort(new Error('Chromium exited (' + code + ')')));
  browser.stdio[3].on('error', abort);
  return (method, params = {}, sessionId) => new Promise((resolveCall, reject) => {
    const id = ++nextId;
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error('DevTools timed out on ' + method));
    }, 30000);
    pending.set(id, { resolve: resolveCall, reject, timeout });
    browser.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + '\0');
  });
}

function pageUrl(hash) {
  const url = pathToFileURL(resolve(output, 'dashboard', 'index.html'));
  url.hash = hash;
  return url.href;
}

async function budgeted(capture) {
  let lower = 35;
  let upper = 100;
  let closest;
  while (lower <= upper) {
    const quality = Math.ceil((lower + upper) / 2);
    const bytes = await capture(quality);
    if (!closest || Math.abs(bytes.length - 322000) < Math.abs(closest.length - 322000)) closest = bytes;
    if (bytes.length < 315000) lower = quality + 1;
    else if (bytes.length > 330000) upper = quality - 1;
    else return bytes;
  }
  if (!closest || closest.length < 300000 || closest.length > 350000) {
    throw new Error('Could not meet JPEG byte budget (' + closest?.length + ' B)');
  }
  return closest;
}

async function captureChrome() {
  const browser = spawn(chrome, [
    '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu',
    '--no-first-run', '--disable-background-networking', '--remote-debugging-pipe',
    '--user-data-dir=' + scratch
  ], { stdio: ['ignore', 'ignore', 'inherit', 'pipe', 'pipe'] });
  const send = devtools(browser);
  try {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);
    for (const [name, hash, width, height, deviceScaleFactor, marker] of shots) {
      await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
      const url = pageUrl(hash);
      const navigation = await page('Page.navigate', { url });
      if (navigation.errorText) throw new Error(navigation.errorText);
      const expression = `location.href === ${JSON.stringify(url)} &&
        document.documentElement.dataset.ready === 'true' &&
        document.querySelector('#view').innerText.toLowerCase().includes(${JSON.stringify(marker.toLowerCase())})`;
      let ready = false;
      for (let attempt = 0; attempt < 120 && !ready; attempt++) {
        const { result } = await page('Runtime.evaluate', { expression });
        ready = result.value;
        if (!ready) await delay(250);
      }
      if (!ready) throw new Error('View did not render: ' + name);
      await page('Runtime.evaluate', {
        expression: 'document.fonts.ready.then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))',
        awaitPromise: true
      });
      save(name, await budgeted(async quality => {
        const { data } = await page('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true });
        return Buffer.from(data, 'base64');
      }));
    }
  } finally {
    browser.kill();
  }
}

function save(name, bytes) {
  writeFileSync(join(destination, name + '.jpg'), bytes);
}

async function run(binary, args, options = {}) {
  const child = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'], ...options });
  let errors = '';
  child.stderr.on('data', chunk => { errors += chunk; });
  return new Promise((done, fail) => {
    const timeout = setTimeout(() => child.kill('SIGKILL'), 45000);
    child.on('error', fail);
    child.on('close', (code, signal) => {
      clearTimeout(timeout);
      if (code !== 0) fail(new Error(binary + ' (' + (signal || code) + '): ' + errors.trim()));
      else done();
    });
  });
}

// An explicit fallback supports local rendering when Chromium is unavailable.
async function captureFirefox() {
  const env = { ...process.env, XDG_CACHE_HOME: scratch, XDG_CONFIG_HOME: scratch };
  for (const [name, hash, width, height, scale] of shots) {
    const profile = join(scratch, name);
    const png = join(scratch, name + '.png');
    const ppm = join(scratch, name + '.ppm');
    const jpg = join(scratch, name + '.jpg');
    const pixelsWide = width * scale, pixelsHigh = height * scale;
    mkdirSync(profile);
    writeFileSync(join(profile, 'user.js'), `user_pref("toolkit.shutdown.fastShutdownStage", 1);
user_pref("layout.css.devPixelsPerPx", "${scale}");\n`);
    let url = pageUrl(hash);
    if (scale !== 1) {
      // Firefox's CLI captures at one pixel per outer CSS pixel. Paint the DPR-sized
      // frame in the outer viewport while the dashboard lays out at its own CSS width.
      const frame = join(scratch, name + '.html');
      const src = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      writeFileSync(frame, `<!doctype html><meta charset=utf-8>
<style>body{margin:0;overflow:hidden}iframe{border:0;display:block;width:${width}px;height:${height}px;transform:scale(${scale});transform-origin:top left}</style>
<iframe title="Launch Radar" src="${src}"></iframe>`);
      url = pathToFileURL(frame).href;
    }
    const browser = spawn(firefox, ['--headless', '--no-remote', '--profile', profile,
      '--window-size', pixelsWide + ',' + pixelsHigh, '--screenshot', png, url],
      { env, detached: true, stdio: 'ignore' });
    let failure;
    browser.on('error', error => { failure = error; });
    try {
      const end = Buffer.from('0000000049454e44ae426082', 'hex');
      let complete = false;
      for (let attempt = 0; attempt < 150 && !complete; attempt++) {
        if (failure) throw failure;
        if (existsSync(png)) complete = readFileSync(png).subarray(-12).equals(end);
        if (!complete) await delay(200);
      }
      if (!complete) throw new Error('Firefox did not finish capturing ' + name);
    } finally {
      if (browser.pid) {
        try { process.kill(-browser.pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
    }
    const pixels = readFileSync(png);
    if (pixels.readUInt32BE(16) !== pixelsWide || pixels.readUInt32BE(20) !== pixelsHigh) {
      throw new Error('Unexpected Firefox capture dimensions for ' + name);
    }
    await run('ffmpeg', ['-v', 'error', '-threads', '1', '-i', png, '-frames:v', '1', '-y', ppm]);
    save(name, await budgeted(async quality => {
      await run('cjpeg', ['-quality', String(quality), '-sample', '1x1', '-optimize', '-outfile', jpg, ppm]);
      return readFileSync(jpg);
    }));
  }
}

try {
  await (chrome ? captureChrome() : captureFirefox());
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
