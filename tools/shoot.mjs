import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as crypto from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { measureLayout as layoutInPage } from './layout.mjs';
import { measureLegibility } from './legibility.mjs';
import { measureWraps as wrapsInPage } from './wraps.mjs';

const [output, destination, shot] = process.argv.slice(2);
const mode = new Map([
  ['--measure-wraps', 'wraps'],
  ['--check-layout', 'layout'],
  ['--check-capture', 'projected']
]).get(destination) || 'capture';
if (!(output && destination)) {
  const modes = ['SCREENSHOTS', '--check-layout', '--check-capture', '--measure-wraps'];
  throw new Error(`Usage: node tools/shoot.mjs BUILD ${modes.join('|')} [SHOT]`);
}
const chrome = process.env.CHROME || findChrome();
const firefox = process.env.FIREFOX || ['/usr/bin/firefox'].find(fs.existsSync);
if (!(chrome || firefox)) throw new Error('Install Chromium or Firefox, or set CHROME or FIREFOX');
await import(pathToFileURL(resolve(output, 'data.js')));
const { captures: { board, detail, filtered }, snapshot } = globalThis.radarData;
const whenLayout = mode === 'layout' && JSON.parse(fs.readFileSync(new URL('wrap-baseline.json', import.meta.url), 'utf8'));
const snapshotDigest = crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
const checkWraps = Boolean(whenLayout && whenLayout.snapshot === snapshotDigest);
const styled = mode === 'capture' || mode === 'projected';
if (whenLayout && !checkWraps) console.log('Wrap baseline is for a different snapshot.');
const fields = mode === 'wraps'
  ? ['viewport: [innerWidth, innerHeight]']
  : [`...(${layoutInPage})()`, `legibility: (${measureLegibility})()`];
if (mode === 'wraps' || checkWraps) fields.push(`elements: (${wrapsInPage})()`);
const pageProbe = `({ ${fields.join(', ')} })`;
if (!detail) throw new Error('No watchlist protocol with a full farm plan');
const shots = [
  ['1-board', board ?? 'tab=board', 1440, 1440, 1, 'Board parity'],
  ['2-detail', detail, ...(styled ? [800, 1000, 1.44] : [960, 1200, 1.2]), 'Closest priced peers'],
  ['3-filtered', filtered, ...(styled ? [800, 1000, 1.44] : [1024, 1280, 1.125]), 'watchlist checklist'],
].filter(([name]) => !shot || name === shot);
if (!shots.length) throw new Error('Unknown shot: ' + shot);
const scratch = fs.mkdtempSync(join(tmpdir(), 'radar-browser-'));
if (mode === 'capture') fs.mkdirSync(destination, { recursive: true });

function findChrome() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  const candidates = fs.existsSync(cache) ? fs.readdirSync(cache).sort().reverse().map(name =>
    join(cache, name, 'chrome-headless-shell-linux64', 'chrome-headless-shell')) : [];
  return [...candidates, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'].find(fs.existsSync);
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

function dashboardUrl(fragment, directory = output) {
  const address = pathToFileURL(resolve(directory, 'dashboard/index.html'));
  address.hash = fragment;
  return address.href;
}

function arrangeCapture(name) {
  function fold(content, label) {
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label;
    details.append(summary);
    content.replaceWith(details);
    details.append(content);
  }

  if (name === '1-board') {
    const intro = document.querySelector('.cover-intro');
    const split = intro.querySelector('#capital-split');
    const movers = intro.querySelector('#biggest-movers');
    if (split && movers) movers.before(split);
    intro.after(intro.querySelector('.board-proof'));
    const status = intro.querySelector('.board-heading > small');
    status.textContent = 'No record ≠ no token (snapshot inference)';
    const example = intro.querySelector('#board-summary > p');
    if (example) {
      for (const node of example.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) {
          node.textContent = node.textContent.replace(' snapshot TVL', ' TVL')
            .replace(' change used', ' used').replace(/^ implied$/, '');
        }
      }
    }

    if (movers) {
      movers.querySelector('small').textContent = '7d growth vs. 0% · implied value change';
      for (const row of movers.querySelectorAll('li')) {
        const link = row.querySelector('a');
        const numbers = document.createElement('span');
        const change = row.querySelector('span[title]');
        numbers.textContent = link.nextSibling.textContent.replace(' 7d ', '');
        numbers.append(change, ...row.querySelectorAll('b'));
        row.replaceChildren(link, numbers);
      }
    }
    const validation = document.querySelector('#validation-strip');
    if (validation) {
      const [, miss, , coverage] = validation.children;
      miss.firstChild.textContent = 'Token cap miss ';
      coverage.lastChild.textContent = ' accounted';
    }
    for (const note of document.querySelectorAll('.featured .cap-holdouts > *')) {
      const figures = note.lastChild;
      figures.textContent = figures.textContent.replace(/ \(n=\d+\) · (?:1× is ideal|lower wins|higher wins)$/, '');
    }
    for (const row of document.querySelectorAll('.board tr[data-row]')) {
      const rank = row.firstElementChild;
      const pin = rank.querySelector('.pin');
      if (pin) rank.prepend(pin);
      const plan = row.lastElementChild;
      const cost = plan.querySelector('small:first-of-type');
      const summary = document.createElement('div');
      summary.className = 'capture-plan-cost';
      cost.textContent = cost.textContent.replace(/^(If run|All-in) /, '');
      cost.before(summary);
      summary.append(cost, ' · ', plan.querySelector('.risk'));
    }
    const netHeading = document.querySelector('.board th:last-child a');
    netHeading.firstChild.textContent = 'Expected net';
    netHeading.querySelector('small').textContent = 'All-in cost · time · risk';
    const rankHeading = document.querySelector('.board th:first-child');
    const bandHeading = document.querySelector('.board th:nth-child(7)');
    const rankCoverage = rankHeading.title.match(/\d+%/)?.[0];
    const valueCoverage = document.querySelector('.board td.value')?.title.match(/^\d+%/)?.[0];
    for (const [heading, label, coverage] of [[rankHeading, 'refits', rankCoverage], [bandHeading, 'band', valueCoverage]]) {
      if (!coverage) continue;
      const qualifier = document.createElement('small');
      qualifier.textContent = `${coverage} ${label}`;
      heading.querySelector('a').append(qualifier);
    }
  } else if (name === '2-detail') {
    for (const item of document.querySelectorAll('#rank-audit > div:last-child > span')) {
      const label = document.createElement('small');
      label.textContent = item.firstChild.textContent.trim();
      item.firstChild.replaceWith(label);
    }
    const steps = document.querySelector('#steps');
    const waterfall = document.querySelector('.net-waterfall').closest('section');
    waterfall.after(steps.querySelector('#exit-watch'), steps.querySelector('#delay-cost'));
    const summary = document.createElement('section');
    summary.id = 'capture-waterfall';
    summary.className = 'panel';
    summary.append(waterfall.querySelector('h3').cloneNode(true));
    const metrics = document.createElement('dl');
    for (const row of waterfall.querySelectorAll('tr:is(:nth-child(3), :nth-child(n+7))')) {
      const item = document.createElement('div');
      const label = document.createElement('dt');
      const value = document.createElement('dd');
      label.textContent = row.cells[0].textContent;
      value.textContent = row.cells[1].textContent;
      item.append(label, value);
      metrics.append(item);
    }
    summary.append(metrics);
    steps.before(summary);
    const header = steps.querySelector('.steps thead tr');
    header.cells[1].textContent = 'Action / fee';
    header.cells[2].textContent = 'Amount / timing';
    header.deleteCell(4);
    header.deleteCell(3);
    for (const row of steps.querySelectorAll('.steps tbody tr')) {
      const [, action, amount, timing, fee] = row.cells;
      for (const [cell, source] of [[action, fee], [amount, timing]]) {
        const secondary = document.createElement('span');
        secondary.className = 'capture-step-meta';
        secondary.append(...source.childNodes);
        cell.append(secondary);
        source.remove();
      }
      const condition = row.lastElementChild;
      const parts = condition.textContent.split(/(\$[\d,.]+[KMB]?|\b\d+(?:\.\d+)?[%×]|\b\d+–\d+ days?)/u);
      condition.replaceChildren(...parts.map((text, index) => {
        if (index % 2 === 0) return text;
        const value = document.createElement('strong');
        value.textContent = text;
        return value;
      }));
    }
  } else if (name === '3-filtered') {
    const audit = document.querySelector('#filter-audit > div');
    const comparison = document.querySelector('#cap-comparison');
    if (comparison) audit.insertBefore(comparison, audit.lastElementChild);
    for (const link of document.querySelectorAll('.rule-results a')) {
      const matches = document.createElement('span');
      matches.textContent = link.lastChild.textContent.replace(/^ · /, '');
      link.lastChild.replaceWith(matches);
    }
    const checklist = document.querySelector('.checklist');
    const heading = checklist.querySelector('h2');
    fold(checklist.querySelector('ul'), heading.textContent);
    heading.remove();
    document.querySelector('#radar-alerts').after(checklist);
    const portfolio = document.querySelector('#portfolio');
    portfolio.querySelector('header').after(portfolio.querySelector('#budget-result > small'));
    const backtest = portfolio.querySelector('#value-backtest');
    if (backtest) portfolio.querySelector(':scope > small').after(backtest);
    const actions = portfolio.querySelector('#funded-actions');
    if (actions) {
      (backtest || portfolio.querySelector(':scope > small')).after(actions);
      const radar = document.querySelector('.alerts');
      radar.before(portfolio);
      for (const action of radar.querySelectorAll('.next-action')) {
        action.textContent = action.textContent.split(' · ', 1)[0];
        action.classList.add('capture-chip');
        action.dataset.action = action.textContent.toLowerCase();
        action.parentElement.querySelector(':scope > a').after(action);
      }
    }
  }
}

function stageDashboard() {
  const staging = join(scratch, 'build');
  fs.mkdirSync(staging);
  for (const file of ['dashboard', 'data.js', 'base.css']) {
    fs.cpSync(resolve(output, file), join(staging, file), { recursive: file === 'dashboard' });
  }
  const index = join(staging, 'dashboard/index.html');
  const original = fs.readFileSync(index, 'utf8');
  const css = styled ? fs.readFileSync(new URL('capture.css', import.meta.url), 'utf8') : '';
  return (name, hash, script = '') => {
    const page = styled ? original.replace('<html lang=en>', `<html lang=en data-capture="${name}">`) : original;
    const layout = styled ? `<style>\n${css}</style><script>
      addEventListener('load', () => {
        (${arrangeCapture})(${JSON.stringify(name)});
        document.documentElement.dataset.captureReady = 'true';
      }, { once: true });
    </script>` : '';
    fs.writeFileSync(index, page + layout + script);
    return dashboardUrl(hash, staging);
  };
}

function reportLayout(capture, measurement) {
  const [name, , width, height] = capture;
  const { elements, ...layout } = measurement;
  const [actualWidth, actualHeight] = layout.viewport;
  if (actualWidth !== width || actualHeight !== height) throw new Error(`Unexpected CSS viewport for ${name}`);
  const report = { shot: name, ...layout };
  if (mode === 'wraps') return console.log(JSON.stringify(Object.assign(report, { elements })));

  if (checkWraps) report.wraps = compareLineCounts(whenLayout.captures[name], elements);
  console.log(JSON.stringify(report));
  const fontSizes = Object.keys(layout.fonts).map(size => Number.parseFloat(size));
  const grid = layout.sensitivity;
  const { alertStrip: strip, movers, portfolio, schedule, stress, comparison, calibration } = layout;
  const sharedView = layout.sharedView;
  const validation = layout.validationStrip;
  const userRules = layout.userRules;
  if (mode === 'projected') {
    const fits = Object.values(layout.captureRegions).every(({ visible, font, minimum }) => visible && font >= minimum);
    const coverage = {
      '1-board': layout.boardRows === 15 && layout.coverRanks.every((rank, i) => rank === i + 1) &&
        layout.coverPlans === layout.boardRows && layout.coverCosts === layout.boardRows &&
        strip?.total === strip?.visible && validation?.visible && validation.items === validation.singleLineItems &&
        movers?.visible && movers.singleLines >= movers.total + 2 && layout.coverHoldouts === 3 &&
        layout.featuredTable?.visible && layout.coverSteps === 8 && layout.coverStepCells === 5 * layout.coverSteps,
      '2-detail': layout.farmSteps === 8 && layout.farmProgress?.boxes === 8 && layout.farmProgress.checked === 2 &&
        layout.farmProgress.statusAboveTable && layout.auditStrip?.visible && layout.farmConditions === layout.farmSteps,
      '3-filtered': layout.boardRows >= 1 && userRules?.input === 1 && userRules.results === 2 &&
        userRules.errors === 1 && layout.alerts.total === layout.alerts.visible &&
        layout.alerts.total === layout.alerts.singleLineActions && layout.auditStrip?.visible &&
        layout.radarStatus.lines.length === 4 * layout.boardRows &&
        layout.radarStatus.singleLineCells === 4 * layout.radarStatus.lines.length &&
        layout.fundedActions.total > 0 && layout.fundedActions.visible === layout.fundedActions.total
    };
    if (!fits || !coverage[name] || layout.overflows.length || layout.legibility.overlaps.length || layout.legibility.tightCells.length) {
      process.exitCode = 1;
    }
    return;
  }
  const hasLayoutFailure = layout.overflows.length || layout.legibility.overlaps.length || layout.legibility.tightCells.length ||
      !fontSizes.length || Math.min(...fontSizes) < 13 ||
      !sharedView.copy || (name !== '2-detail' && !sharedView.besideExport) ||
      (name === '1-board' && (layout.boardRows < 15 || layout.boardDecisions !== layout.boardRows || layout.boardControls !== 4 ||
        (board && (layout.pins?.chip !== 'Pinned 3' || layout.pins.starred !== 3)) ||
        (checkWraps && (!validation?.visible || validation.height > 40 || validation.items !== 5 ||
          validation.singleLineItems !== 5 || !layout.featuredTable?.visible ||
          !strip?.total || strip.visible !== strip.total || strip.lines !== 1 ||
          !movers?.visible || movers.total !== 4 || movers.singleLines !== 7)))) ||
      (name === '2-detail' && (layout.farmSteps !== 8 || layout.farmProgress?.boxes !== 8 ||
        layout.farmProgress.checked !== 2 || !layout.farmProgress.statusAboveTable || !layout.farmProgress.exitWatch || !layout.farmProgress.delayCost ||
        !layout.calendar || !grid || grid.top < grid.stepsBottom ||
        grid.bottom > height || grid.rows !== 3 || layout.detailAlerts !== 1 || layout.valueBreakdownLines !== 2 ||
        (checkWraps && (!layout.auditStrip?.visible || layout.auditStrip.lines !== 2)) ||
        !comparison?.visible || comparison.rows !== 12 || comparison.singleLineCells !== 36 ||
        !comparison.notes || !comparison.driver || !comparison.verdict || !calibration?.visible ||
        calibration.top < grid.bottom || calibration.captionLines !== 1 || calibration.minLabelSize < 13)) ||
      (name === '3-filtered' && (!sharedView.fragment || !userRules?.input || userRules.results !== 2 || userRules.errors !== 1 ||
        (checkWraps && (userRules.highlighted < 1 || !layout.auditStrip?.visible || layout.auditStrip.lines !== 1)) ||
        layout.checklist < 40 || layout.radarControls !== 4 || layout.radarNoteLines !== 1 ||
        layout.actNow !== 1 || (checkWraps && !layout.alerts.total) || layout.alerts.visible !== layout.alerts.total ||
        layout.alerts.singleLineActions !== layout.alerts.total || !portfolio || portfolio.top < portfolio.alertsBottom ||
        portfolio.bottom > height || portfolio.cells !== 18 || portfolio.singleLineCells !== 18 ||
        !portfolio.exitWatch || !portfolio.nextWeeks || !portfolio.valueBacktest || !portfolio.exposure || portfolio.exports !== 1 || portfolio.budgetInputs !== 1 || portfolio.budgetTotals !== 1 ||
        !schedule || schedule.top < schedule.budgetBottom || schedule.bottom > height || schedule.exports !== 1 ||
        !stress || stress.top < schedule.budgetBottom || stress.bottom > schedule.top ||
        stress.cells !== 9 || stress.singleLineCells !== 9 || stress.headings !== 7 || stress.checkpoint !== 1 ||
        (checkWraps && (portfolio.pageHeight > height || userRules.boardBottom > height || layout.boardRows < 1 ||
          schedule.lines < 13 || schedule.singleLines !== schedule.lines))));
  if (hasLayoutFailure) process.exitCode = 1;
} // The layout report remains available even on validation failure.
function compareLineCounts(limits, elements) {
  function failure(key, lines, orphans) {
    return { element: key, expected: { lines, orphans }, actual: elements[key] || null };
  }
  const regressions = limits
    .filter(([key, lines, orphans]) => {
      const entry = elements[key];
      return !entry || entry.lines.length > lines || entry.orphans.length > orphans;
    })
    .map(([key, lines, orphans]) => failure(key, lines, orphans));
  Object.keys(elements).filter(key => key.endsWith(':decision') && elements[key].lines.length !== 1)
    .forEach(key => regressions.push(failure(key, 1, 0)));
  const lowest = [Infinity, Infinity, Infinity, Infinity];
  let previewRows = 0;
  while (elements[`preview:${previewRows}:1`]) {
    for (let column = 1; column <= lowest.length; column++) {
      const from = elements[`preview:${previewRows}:${column}`];
      const to = elements[`preview:${previewRows}:${column + 1}`];
      lowest[column - 1] = Math.min(lowest[column - 1], to.left - from.right);
    }
    previewRows++;
  }
  const report = { checked: limits.length, regressions };
  if (previewRows > 0) report.previewGaps = lowest.map(distance => Math.round(100 * distance) / 100);
  if (regressions.length > 0 || report.previewGaps?.some(distance => distance < 12)) process.exitCode = 1;
  return report;
} // Keep the minimum intercolumn gap across all preview rows.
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
  const preparePage = styled ? stageDashboard() : null;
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
    for (const capture of shots) {
      const [name, hash, width, height, deviceScaleFactor, marker] = capture;
      await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
      const url = preparePage ? preparePage(name, hash) : dashboardUrl(hash);
      if (preparePage || name === '3-filtered') await page('Page.navigate', { url: 'about:blank' });
      const navigation = await page('Page.navigate', { url });
      if (navigation.errorText) throw new Error(navigation.errorText);
      const expression = `location.href === ${JSON.stringify(url)} &&
        document.documentElement.dataset.ready === 'true' &&
        (!${styled} || document.documentElement.dataset.captureReady === 'true') &&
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
      if (mode !== 'capture') {
        const evaluated = await page('Runtime.evaluate', { expression: pageProbe, returnByValue: true });
        const failure = evaluated.exceptionDetails;
        if (failure) throw new Error(evaluated.result.description || failure.text);
        reportLayout(capture, evaluated.result.value);
        continue; // Probe runs do not capture a JPEG.
      } // The capture path uses the same ready page.
      const captureJpeg = async quality => {
        const screenshot = await page('Page.captureScreenshot', { format: 'jpeg', quality, fromSurface: true });
        return Buffer.from(screenshot.data, 'base64');
      };
      save(name, await budgeted(captureJpeg));
    }
  } finally {
    browser.kill();
  }
}

function save(name, bytes) {
  fs.writeFileSync(join(destination, name + '.jpg'), bytes);
} // Release the browser even if navigation or encoding fails.
function frameUrl(name, address, width, height, scale) {
  const wrapper = join(scratch, `${name}.html`);
  const safeAddress = address.replace(/[&"]/g, char => char === '&' ? '&amp;' : '&quot;');
  const size = `width:${width}px;height:${height}px`;
  const frameContents = [
    '<!doctype html><meta charset=utf-8>',
    `<style>body{margin:0;overflow:hidden}iframe{border:0;display:block;${size};transform:scale(${scale});transform-origin:top left}</style>`,
    `<iframe title="Launch Radar" src="${safeAddress}"></iframe>`
  ];
  fs.writeFileSync(wrapper, frameContents.join('\n'));
  return pathToFileURL(wrapper).href;
} // The wrapper decouples CSS viewport dimensions from image dimensions.
function launchFirefox(profile, dimensions, options, address, stdio) {
  const env = Object.assign({ MOZ_CRASHREPORTER_DISABLE: '1' }, process.env, {
    XDG_CACHE_HOME: scratch,
    XDG_CONFIG_HOME: scratch,
    XRE_PROFILE_PATH: profile,
    XRE_PROFILE_LOCAL_PATH: profile
  }); // Use the same isolated environment for probes and captures.
  const args = ['--headless', '--no-remote', '--profile', profile, '--window-size', dimensions.join(',')];
  return spawn(firefox, args.concat(options, address), { env, detached: true, stdio });
} // Profile paths are isolated for parallel runs.
function stopFirefox(child) {
  if (!child.pid) return;
  try { // Killing the group stops the browser and its children.
    const groupId = -child.pid;
    process.kill(groupId, 'SIGKILL');
  } catch (cause) {
    if (cause.code !== 'ESRCH') throw cause;
  }
} // The process group includes Firefox content children.
function probeInFirefox(child, name) {
  return new Promise((resolveProbe, rejectProbe) => {
    let stdout = '', stderr = '', line;
    function stop() {
      try { // A timed-out probe may already have exited.
        stopFirefox(child);
      } catch (cause) {
        rejectProbe(cause);
      }
    } // Terminate on a complete report or after the probe timeout.
    const timeout = setTimeout(stop, 30000);
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (line) return;
      stdout = stdout.concat(chunk);
      const match = /^RADAR_LAYOUT (.+)\n/m.exec(stdout);
      if (match === null) return;
      line = match[1];
      stop();
    }); // A report may arrive across more than one stdout chunk.
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
    child.once('error', rejectProbe);
    child.once('close', () => {
      clearTimeout(timeout);
      if (!line) return rejectProbe(new Error(`Firefox layout probe failed for ${name}: ${stderr.trim()}`));
      resolveProbe(line);
    }); // Wait for the child to close before staging the next shot.
  }).then(JSON.parse);
} // Decode after the browser releases its profile.
async function measureFirefox() {
  const preparePage = stageDashboard();
  for (const capture of shots) {
    const [name, hash, width, height, scale, marker] = capture;
    // Firefox writes the probe to stdout without opening a debugging port.
    const script = `<script>
      const waitForPaint = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const sendReport = result => dump('RADAR_LAYOUT ' + JSON.stringify(result) + '\\n');
      addEventListener('load', async function reportCapture() {
        try { // Wait for text geometry to settle before reading it.
          await document.fonts.ready.then(waitForPaint);
          const rendered = document.getElementById('view').innerText.toLowerCase();
          const ready = document.documentElement.dataset.ready === 'true';
          const styledReady = !${styled} || document.documentElement.dataset.captureReady === 'true';
          if (!ready || !styledReady || !rendered.includes(${JSON.stringify(marker.toLowerCase())})) throw new Error('View did not render: ' + location.hash);
          sendReport(${pageProbe});
        } catch (cause) {
          sendReport({ error: String(cause) });
        }
      }, { once: true });
    </script>`; // The probe reports measurements to the parent process.
    const profile = join(scratch, name);
    fs.mkdirSync(profile, { recursive: true });
    const preferences = [
      'user_pref("browser.dom.window.dump.enabled", true);',
      'user_pref("layout.css.devPixelsPerPx", "1");', ''
    ];
    fs.writeFileSync(join(profile, 'user.js'), preferences.join('\n'));
    const address = frameUrl(name, preparePage(name, hash, script), width, height, scale);
    const child = launchFirefox(profile, [Math.round(width * scale), Math.round(height * scale)], [], address, ['ignore', 'pipe', 'pipe']);
    const result = await probeInFirefox(child, name);
    if (result.error) throw new Error(`${name}: ${result.error}`);
    reportLayout(capture, result);
  } // Use a distinct profile for each viewport.
} // Measure copied output so the dashboard build stays intact.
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

// Firefox renders a PNG, then uses the same JPEG size search as Chromium.
async function captureFirefox() {
  const preparePage = stageDashboard();
  for (const [name, hash, width, height, scale] of shots) {
    const profile = join(scratch, name);
    const png = join(scratch, name + '.png');
    const ppm = join(scratch, name + '.ppm');
    const jpg = join(scratch, name + '.jpg');
    const pixelsWide = Math.round(width * scale), pixelsHigh = Math.round(height * scale);
    fs.mkdirSync(profile);
    fs.writeFileSync(join(profile, 'user.js'),
      'user_pref("toolkit.shutdown.fastShutdownStage", 1);\n' +
      'user_pref("layout.css.devPixelsPerPx", "1");\n');
    const page = preparePage(name, hash);
    const address = scale === 1 ? page : frameUrl(name, page, width, height, scale);
    const browser = launchFirefox(profile, [pixelsWide, pixelsHigh], ['--screenshot', png], address, 'ignore');
    let failure;
    browser.on('error', error => { failure = error; });
    try {
      const end = Buffer.from('0000000049454e44ae426082', 'hex');
      let complete = false;
      for (let attempt = 0; attempt < 150 && !complete; attempt++) {
        if (failure) throw failure;
        if (fs.existsSync(png)) complete = fs.readFileSync(png).subarray(-12).equals(end);
        if (!complete) await delay(200);
      }
      if (!complete) throw new Error('Firefox did not finish capturing ' + name);
    } finally {
      stopFirefox(browser);
    }
    const pixels = fs.readFileSync(png);
    if (pixels.readUInt32BE(16) !== pixelsWide || pixels.readUInt32BE(20) !== pixelsHigh) {
      throw new Error('Unexpected Firefox capture dimensions for ' + name);
    }
    await run('ffmpeg', ['-v', 'error', '-threads', '1', '-i', png, '-frames:v', '1', '-y', ppm]);
    save(name, await budgeted(async quality => {
      await run('cjpeg', ['-quality', String(quality), '-sample', '1x1', '-optimize', '-outfile', jpg, ppm]);
      return fs.readFileSync(jpg);
    }));
  }
}

try {
  const execute = chrome ? captureChrome : (mode === 'capture' ? captureFirefox : measureFirefox);
  await execute();
} finally {
  fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 3 });
}
