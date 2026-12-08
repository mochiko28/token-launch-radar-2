import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { measureLayout } from './layout.mjs';
import { measureLegibility } from './legibility.mjs';
import { measureWraps } from './wraps.mjs';

const [output, destination, shot] = process.argv.slice(2);
if (!output || !destination) throw new Error('Usage: node tools/shoot.mjs BUILD SCREENSHOTS|--check-layout|--measure-wraps [SHOT]');
const measureOnly = destination === '--measure-wraps';
const checkLayout = destination === '--check-layout';
const chrome = process.env.CHROME || findChrome();
const firefox = process.env.FIREFOX || (existsSync('/usr/bin/firefox') ? '/usr/bin/firefox' : undefined);
if (!chrome && !firefox) throw new Error('Install Chromium or Firefox, or set CHROME or FIREFOX');
await import(pathToFileURL(resolve(output, 'data.js')));
const { captures: { board, detail, filtered }, snapshot } = globalThis.radarData;
const baseline = checkLayout ? JSON.parse(readFileSync(new URL('./wrap-baseline.json', import.meta.url), 'utf8')) : null;
const snapshotHash = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
const boardCaptureWidth = 1428; // Keep the 1440 px layout and leave out 12 px of the right margin.
const checkWraps = baseline?.snapshot === snapshotHash;
if (checkLayout && !checkWraps) console.log('Wrap baseline is for a different snapshot.');
const probe = measureOnly
  ? `({ viewport: [innerWidth, innerHeight], elements: (${measureWraps})() })`
  : `({ ...(${measureLayout})(), legibility: (${measureLegibility})(),
    ${checkWraps ? `elements: (${measureWraps})()` : ''} })`;
if (!detail) throw new Error('No watchlist protocol with a full farm plan');
const shots = [
  ['1-board', board ?? 'tab=board', 1440, 1440, 1, 'Board parity'],
  ['2-detail', detail, 960, 1200, 1.2, 'Closest priced peers'],
  ['3-filtered', filtered, 1024, 1280, 1.125, 'watchlist checklist'],
].filter(([name]) => !shot || name === shot);
if (!shots.length) throw new Error('Unknown shot: ' + shot);
const scratch = mkdtempSync(join(tmpdir(), 'radar-browser-'));
if (!checkLayout && !measureOnly) mkdirSync(destination, { recursive: true });

function findChrome() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const candidates = existsSync(cache) ? readdirSync(cache).sort().reverse().map(name =>
    join(cache, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell')) : [];
  return [...candidates, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(existsSync);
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

function pageUrl(hash, root = output) {
  const url = pathToFileURL(resolve(root, 'dashboard', 'index.html'));
  url.hash = hash;
  return url.href;
}

function reportLayout(name, width, height, { elements, ...layout }) {
  if (layout.viewport[0] !== width || layout.viewport[1] !== height) {
    throw new Error('Unexpected CSS viewport for ' + name);
  }
  if (measureOnly) {
    console.log(JSON.stringify({ shot: name, ...layout, elements }));
    return;
  }
  if (checkWraps) layout.wraps = checkLineCounts(name, elements);
  console.log(JSON.stringify({ shot: name, ...layout }));
  const fontSizes = Object.keys(layout.fonts).map(parseFloat);
  const grid = layout.sensitivity;
  const { alertStrip: strip, movers, portfolio, schedule, stress, comparison, calibration } = layout;
  const sharedView = layout.sharedView;
  const userRules = layout.userRules;
  if (layout.overflows.length || layout.legibility.overlaps.length || layout.legibility.tightCells.length ||
      !fontSizes.length || Math.min(...fontSizes) < 13 ||
      !sharedView.copy || (name !== '2-detail' && !sharedView.besideExport) ||
      (name === '1-board' && (layout.boardRows < 15 || layout.boardDecisions !== layout.boardRows || layout.boardControls !== 4 ||
        (board && (layout.pins?.chip !== 'Pinned 3' || layout.pins.starred !== 3)) ||
        (checkWraps && (!strip?.total || strip.visible !== strip.total || strip.lines !== 1 ||
          !movers?.visible || movers.total !== 4 || movers.singleLines !== 7)))) ||
      (name === '2-detail' && (layout.farmSteps !== 8 || layout.farmProgress?.boxes !== 8 ||
        layout.farmProgress.checked !== 2 || !layout.farmProgress.statusAboveTable || !layout.farmProgress.exitWatch || !layout.farmProgress.delayCost ||
        !layout.calendar || !grid || grid.top < grid.stepsBottom ||
        grid.bottom > height || grid.rows !== 3 || layout.detailAlerts !== 1 || layout.valueBreakdownLines !== 2 ||
        !comparison?.visible || comparison.rows !== 12 || comparison.singleLineCells !== 36 ||
        !comparison.notes || !comparison.driver || !comparison.verdict || !calibration?.visible ||
        calibration.top < grid.bottom || calibration.captionLines !== 1 || calibration.minLabelSize < 13)) ||
      (name === '3-filtered' && (!sharedView.fragment || !userRules?.input || userRules.results !== 2 || userRules.errors !== 1 ||
        (checkWraps && userRules.highlighted < 1) || layout.checklist < 40 || layout.radarControls !== 4 || layout.radarNoteLines !== 1 ||
        layout.actNow !== 1 || (checkWraps && !layout.alerts.total) || layout.alerts.visible !== layout.alerts.total ||
        layout.alerts.singleLineActions !== layout.alerts.total || !portfolio || portfolio.top < portfolio.alertsBottom ||
        portfolio.bottom > height || portfolio.cells !== 18 || portfolio.singleLineCells !== 18 ||
        !portfolio.exitWatch || !portfolio.nextWeeks || !portfolio.exposure || portfolio.exports !== 1 || portfolio.budgetInputs !== 1 || portfolio.budgetTotals !== 1 ||
        !schedule || schedule.top < schedule.budgetBottom || schedule.bottom > height || schedule.exports !== 1 ||
        !stress || stress.top < schedule.budgetBottom || stress.bottom > schedule.top ||
        stress.cells !== 9 || stress.singleLineCells !== 9 || stress.headings !== 7 || stress.checkpoint !== 1 ||
        (checkWraps && (portfolio.pageHeight > height || userRules.boardBottom > height || layout.boardRows < 1 ||
          schedule.lines < 13 || schedule.singleLines !== schedule.lines))))) process.exitCode = 1;
}

function checkLineCounts(name, elements) {
  const expected = baseline.shots[name];
  const regressions = [];
  for (const [key, [lines, orphans]] of Object.entries(expected)) {
    const actual = elements[key];
    if (!actual || actual.lines.length > lines || actual.orphans.length > orphans) {
      regressions.push({ element: key, expected: { lines, orphans }, actual: actual ?? null });
    }
  }
  for (const [key, actual] of Object.entries(elements)) {
    if (key.endsWith(':decision') && actual.lines.length !== 1) {
      regressions.push({ element: key, expected: { lines: 1, orphans: 0 }, actual });
    }
  }

  const gaps = Array.from({ length: 4 }, (_, i) => {
    const distances = [];
    for (let row = 0; elements[`preview:${row}:1`]; row++) {
      const left = elements[`preview:${row}:${i + 1}`];
      const right = elements[`preview:${row}:${i + 2}`];
      distances.push(right.left - left.right);
    }
    return distances.length ? Math.round(Math.min(...distances) * 100) / 100 : null;
  });
  if (regressions.length || gaps.some(gap => gap !== null && gap < 12)) process.exitCode = 1;
  return { checked: Object.keys(expected).length, regressions, ...(gaps.some(gap => gap !== null) && { previewGaps: gaps }) };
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
      if (name === '3-filtered') await page('Page.navigate', { url: 'about:blank' });
      const navigation = await page('Page.navigate', { url });
      if (navigation.errorText) throw new Error(navigation.errorText);
      const expression = `location.href === ${JSON.stringify(url)} &&
        document.documentElement.dataset.ready === 'true' &&
        document.getElementById('view').innerText.toLowerCase().includes(${JSON.stringify(marker.toLowerCase())})`;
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
      if (checkLayout || measureOnly) {
        const { result, exceptionDetails } = await page('Runtime.evaluate', {
          expression: probe, returnByValue: true
        });
        if (exceptionDetails) throw new Error(result.description || exceptionDetails.text);
        reportLayout(name, width, height, result.value);
        continue;
      }
      save(name, await budgeted(async quality => {
        const clip = name === '1-board' ? { x: 0, y: 0, width: boardCaptureWidth, height, scale: 1 } : undefined;
        const { data } = await page('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true, clip });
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

function frameUrl(name, url, width, height, scale) {
  // Lay out at the target CSS size, then scale the frame for the screenshot.
  const frame = join(scratch, name + '.html');
  const src = url.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  writeFileSync(frame, `<!doctype html><meta charset=utf-8>
<style>body{margin:0;overflow:hidden}iframe{border:0;display:block;width:${width}px;height:${height}px;transform:scale(${scale});transform-origin:top left}</style>
<iframe title="Launch Radar" src="${src}"></iframe>`);
  return pathToFileURL(frame).href;
}

function firefoxEnv(profile) {
  return {
    MOZ_CRASHREPORTER_DISABLE: '1', ...process.env, XDG_CACHE_HOME: scratch, XDG_CONFIG_HOME: scratch,
    XRE_PROFILE_PATH: profile, XRE_PROFILE_LOCAL_PATH: profile
  };
}

async function checkFirefox() {
  const build = join(scratch, 'build');
  mkdirSync(build);
  cpSync(resolve(output, 'dashboard'), join(build, 'dashboard'), { recursive: true });
  cpSync(resolve(output, 'data.js'), join(build, 'data.js'));
  const sharedCss = resolve(output, 'base.css');
  if (existsSync(sharedCss)) cpSync(sharedCss, join(build, 'base.css'));
  const index = join(build, 'dashboard', 'index.html');
  const html = readFileSync(index, 'utf8');
  for (const [name, hash, width, height, scale, marker] of shots) {
    // Use a file-only probe so headless Firefox needs no debugging server.
    writeFileSync(index, html + `<script>
      window.addEventListener('load', async function measureCapture() {
        try {
          const fontLoads = document.fonts.ready;
          await fontLoads;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          if (document.documentElement.dataset.ready !== 'true' ||
              !document.querySelector('#view').innerText.toLowerCase().includes(${JSON.stringify(marker.toLowerCase())})) {
            throw new Error('View did not render');
          }
          dump('RADAR_LAYOUT ' + JSON.stringify(${probe}) + '\\n');
        } catch (error) {
          dump('RADAR_LAYOUT ' + JSON.stringify({ error: String(error) }) + '\\n');
        }
      });
    </script>`);
    const profile = join(scratch, name);
    mkdirSync(profile);
    const prefs = [
      'user_pref("browser.dom.window.dump.enabled", true);',
      'user_pref("layout.css.devPixelsPerPx", "1");', ''
    ];
    writeFileSync(join(profile, 'user.js'), prefs.join('\n'));
    const url = frameUrl(name, pageUrl(hash, build), width, height, scale);
    const browser = spawn(firefox, ['--headless', '--no-remote', '--profile', profile,
      '--window-size', width * scale + ',' + height * scale, url], {
      env: firefoxEnv(profile), detached: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    const layout = await new Promise((resolveLayout, rejectLayout) => {
      let probeOutput = '';
      let stderr = '';
      let payload;
      const stop = () => {
        if (!browser.pid) return;
        try { process.kill(-browser.pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') rejectLayout(error); }
      };
      const timer = setTimeout(stop, 30000);
      browser.stdout.setEncoding('utf8').on('data', chunk => {
        if (payload) return;
        probeOutput += chunk;
        payload = probeOutput.match(/^RADAR_LAYOUT (.+)\n/m)?.[1];
        if (payload) stop();
      });
      browser.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
      browser.on('error', rejectLayout);
      browser.on('close', () => {
        clearTimeout(timer); // The child exited before another probe is needed.
        if (!payload) {
          rejectLayout(new Error('Firefox layout probe failed for ' + name + ': ' + stderr.trim()));
          return;
        }
        try { resolveLayout(JSON.parse(payload)); }
        catch (error) { rejectLayout(error); }
      });
    });
    if (layout.error) throw new Error(name + ': ' + layout.error);
    reportLayout(name, width, height, layout);
  }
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

// Firefox supports local rendering when Chromium is unavailable.
async function captureFirefox() {
  for (const [name, hash, width, height, scale] of shots) {
    const profile = join(scratch, name);
    const png = join(scratch, name + '.png');
    const ppm = join(scratch, name + '.ppm');
    const jpg = join(scratch, name + '.jpg');
    const pixelsWide = width * scale, pixelsHigh = height * scale;
    mkdirSync(profile);
    writeFileSync(join(profile, 'user.js'),
      'user_pref("toolkit.shutdown.fastShutdownStage", 1);\n' +
      'user_pref("layout.css.devPixelsPerPx", "1");\n');
    let url = pageUrl(hash);
    if (scale !== 1) {
      url = frameUrl(name, url, width, height, scale);
    }
    const browser = spawn(firefox, ['--headless', '--no-remote', '--profile', profile,
      '--window-size', pixelsWide + ',' + pixelsHigh, '--screenshot', png, url],
      { env: firefoxEnv(profile), detached: true, stdio: 'ignore' });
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
    const crop = name === '1-board' ? ['-vf', `crop=${boardCaptureWidth}:${pixelsHigh}:0:0`] : [];
    await run('ffmpeg', ['-v', 'error', '-threads', '1', '-i', png, ...crop, '-frames:v', '1', '-y', ppm]);
    save(name, await budgeted(async quality => {
      await run('cjpeg', ['-quality', String(quality), '-sample', '1x1', '-optimize', '-outfile', jpg, ppm]);
      return readFileSync(jpg);
    }));
  }
}

try {
  await (chrome ? captureChrome() : (checkLayout || measureOnly) ? checkFirefox() : captureFirefox());
} finally {
  rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
