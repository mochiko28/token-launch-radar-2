import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import api from "../dashboard/model.js";
import { boardChecks } from "./check-board.mjs";

const width = 1440;
const height = 980;
const boardHeight = 1200;
const filteredHeight = 1260;
const detailHeight = 1440;
const minimum = 300_000;
const maximum = 320_000;
const targetSize = 305_000;

async function freePort() {
  const server = createServer();
  await new Promise((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  const { port } = server.address();
  await new Promise(ready => server.close(ready));
  return port;
}

async function connect(port, browser) {
  const url = `ws://127.0.0.1:${port}/session`;
  for (let attempt = 0; attempt < 80 && browser.exitCode === null; attempt++) {
    try {
      return await new Promise((ready, reject) => {
        const socket = new WebSocket(url);
        socket.addEventListener("open", () => ready(socket), { once: true });
        socket.addEventListener("error", () => reject(new Error("Firefox socket not ready")), { once: true });
      });
    } catch {
      await delay(125);
    }
  }
  throw new Error("Firefox did not open the WebDriver BiDi socket.");
}

function bidi(socket) {
  let sequence = 0;
  const pending = new Map();
  const errors = [];
  socket.addEventListener("message", event => {
    const message = JSON.parse(event.data);
    if (message.method === "log.entryAdded") {
      const entry = message.params;
      if (entry.level === "error" || entry.type === "javascript") errors.push(entry.text);
      return;
    }
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timer);
    if (message.type === "error") request.reject(new Error(`${request.method}: ${message.error} · ${message.message}`));
    else request.ready(message.result);
  });
  return {
    errors,
    call(method, params) {
      return new Promise((ready, reject) => {
        const id = ++sequence;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Timed out during ${method}`));
        }, 20_000);
        pending.set(id, { ready, reject, timer, method });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

function jpegSize(bytes) {
  if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) {
    throw new Error("Capture is not a whole JPEG.");
  }
  for (let offset = 2; offset + 8 < bytes.length;) {
    const marker = bytes.readUInt16BE(offset);
    if (marker === 0xffc0 || marker === 0xffc2) {
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    offset += 2 + bytes.readUInt16BE(offset + 2);
  }
  throw new Error("Could not find JPEG dimensions.");
}

const fits = bytes => bytes.length >= minimum && bytes.length < maximum;
const sizeMiss = bytes => Math.abs(bytes.length - targetSize);
const displaySigns = text => text.replace(/(^|[\s$(,])-(?=\$?\d)/g, "$1−");
const displayUnits = text => text.replace(/(?<=\d) (?=(?:d|min)\b)/g, "\u00a0");
const displayStep = text => displaySigns(text).replaceAll(/ p10\)(?= two weeks)/g, ", bottom 10% cutoff)")
  .replaceAll(" + carry ", " + capital cost ");
const readCash = text => Number(text.replace(/[$,]/g, "").replace("−", "-"));
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format;

function provesValue(line, score, displayed, row, compact, growthSlope) {
  const [product, result] = line.split(" ≈ ");
  const capLabel = ` (= ${money(row.launchCap)} TVL-scaled cap)`;
  if (!compact && !product.includes(capLabel)) return false;
  const [base, size, ...factors] = product.replace(capLabel, "").split(" × ");
  const [, tvl, reference, exponent] = /^\((.+)M\/(.+)M\)\^(.+)$/.exec(size) ?? [];
  const coefficients = [Number(base.slice(1, -1)), Number(tvl), Number(exponent)];
  const [expectedBase, expectedTvl, expectedExponent, ...expectedFactors] = row.equation;
  const rounded = number => Number(number.toPrecision(compact ? 5 : 10));
  if (Number(reference) !== 100 || result !== displayed || factors.length !== expectedFactors.length
    || [expectedBase, expectedTvl].some((n, i) => coefficients[i] !== rounded(n))
    || coefficients[2] !== rounded(expectedExponent)) return false;
  const initial = coefficients[0] * 1e6 * (coefficients[1] / Number(reference)) ** coefficients[2];
  let tvlCap;
  const total = factors.reduce((value, factor, i) => {
    const [label, expected] = expectedFactors[i];
    if (label === "growth") {
      const [, prefix, sign, input, slope, multiplier, clipped] =
        /^(1-wk TVL projection|Growth) \[\(1([−+])([\d.e+-]+)%\)\^([\d.e+-]+) = ([\d.e+-]+)\]( \(clipped\))?$/.exec(factor) ?? [];
      const growth = Number(input) * (sign === "−" ? -1 : 1);
      tvlCap = value * Number(multiplier);
      return prefix === (growthSlope == null ? "1-wk TVL projection" : "Growth")
        && growth === rounded(row.growth)
        && Number(slope) === rounded(growthSlope ?? expectedExponent)
        && Boolean(clipped) === (row.growth !== (row.change_7d ?? 0))
        && Number(multiplier) === rounded(expected)
        && Math.abs((1 + growth / 100) ** Number(slope) - Number(multiplier)) < (compact ? .0001 : 1e-8)
        ? tvlCap : NaN;
    }
    const next = factor === `${label} ${rounded(expected)}` ? value * rounded(expected) : NaN;
    if (label === "age") tvlCap = next;
    return next;
  }, initial);
  return (compact || Math.abs(tvlCap - readCash(money(row.launchCap))) < .02)
    && Math.abs(Math.max(1, total) - score) <= (compact ? .5 + score / 3000 : .51);
}

async function captureJpeg(call, context, work) {
  const capture = async format => {
    const { data } = await call("browsingContext.captureScreenshot", { context, origin: "viewport", format });
    return Buffer.from(data, "base64");
  };
  const candidates = [];
  let best;
  try {
    let low = 1;
    let high = 1000;
    while (low <= high) {
      const quality = Math.ceil((low + high) / 2);
      const bytes = await capture({ type: "image/jpeg", quality: quality / 1000 });
      if (bytes.readUInt16BE(0) !== 0xffd8) break;
      if (fits(bytes) && (!best || sizeMiss(bytes) < sizeMiss(best.bytes))) {
        best = { bytes, encoder: `BiDi quality ${quality / 1000}` };
      }
      candidates.push(`BiDi ${quality}: ${bytes.length}`);
      if (bytes.length < targetSize) low = quality + 1;
      else high = quality - 1;
    }
  } catch (error) {
    candidates.push(error.message);
  }

  if (best) return best;
  const png = join(work, "bidi.png");
  writeFileSync(png, await capture({ type: "image/png" }));
  return encodeJpeg(png, work, candidates);
}

function encodeJpeg(png, work, candidates = []) {
  const jpeg = join(work, "candidate.jpg");
  let best;
  const consider = (bytes, encoder) => {
    if (fits(bytes) && (!best || sizeMiss(bytes) < sizeMiss(best.bytes))) best = { bytes, encoder };
    return best && sizeMiss(best.bytes) <= 3000;
  };
  for (const mode of [[], ["-optimize"]]) {
    let low = 1;
    let high = 100;
    while (low <= high) {
      const quality = Math.ceil((low + high) / 2);
      const result = spawnSync("/usr/bin/cjpeg", [
        "-quality", String(quality), "-sample", "1x1", ...mode, png
      ], { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 });
      if (result.error?.code === "ENOENT") break;
      if (result.status !== 0) throw new Error(String(result.error || result.stderr));
      const bytes = result.stdout;
      const encoder = `cjpeg quality ${quality}${mode.length ? " optimized" : ""}`;
      if (consider(bytes, encoder)) return best;
      candidates.push(`${encoder}: ${bytes.length}`);
      if (bytes.length < targetSize) low = quality + 1;
      else high = quality - 1;
    }
  }
  for (const [format, huffman] of [
    ["yuvj444p", "optimal"], ["yuvj444p", "default"], ["yuvj422p", "default"], ["yuvj420p", "default"]
  ]) {
    for (const quality of [1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 7, 10]) {
      const ffmpeg = spawnSync("/usr/bin/ffmpeg", [
        "-hide_banner", "-loglevel", "error", "-y", "-i", png, "-frames:v", "1",
        "-c:v", "mjpeg", "-pix_fmt", format, "-huffman", huffman, "-qmin", "1",
        "-q:v", String(quality), "-update", "1", jpeg
      ], { timeout: 10_000 });
      if (ffmpeg.status !== 0) throw new Error(String(ffmpeg.error || ffmpeg.stderr));
      const bytes = readFileSync(jpeg);
      if (consider(bytes, `ffmpeg -q:v ${quality} ${format} (${huffman} Huffman)`)) return best;
      candidates.push(`${format}/${huffman} q${quality}: ${bytes.length}`);
      if (bytes.length < minimum) break;
    }
  }
  if (best) return best;
  throw new Error(`No JPEG met the byte budget. ${candidates.join(", ")}`);
}

function readPage() {
  const read = (selector, root = document) => root?.querySelector(selector)?.textContent.trim();
  const section = title => [...document.querySelectorAll("section > h2")]
    .find(heading => heading.textContent === title)?.parentElement;
  const peers = section("Nearest traded peers");
  const stress = section("Same ticket · defaults");
  const candidates = section("Outer-fold scores");
  const bands = section("Held-out range coverage");
  const boardNet = cell => cell.closest("tr").querySelector(".Watch")
    ? cell.firstElementChild.lastElementChild.textContent.split(" net at ")[0].slice(2) : read("b", cell);
  const picked = () => [...document.querySelectorAll("#compare input")];
  const selection = hash => new URLSearchParams(hash.split("?")[1]).getAll("compare").join();
  let comparePass;
  if (location.hash === "#board") {
    const inputs = [...document.querySelectorAll("#results input[name=compare]")];
    inputs.slice(0, 4).forEach(input => input.click());
    const slugs = inputs.slice(0, 3).map(input => input.closest("tr").dataset.slug);
    comparePass = read("#compare-size") === "Compare 3/3" && picked().map(input => input.value).join() === slugs.join()
      && selection(location.hash) === slugs.join()
      && selection(document.querySelector("#sort-net").hash) === slugs.join()
      && selection(inputs[0].closest("tr").querySelector(".protocol").hash) === slugs.join()
      && inputs[3].disabled && !inputs[3].checked;
    const comparedNets = [...document.querySelectorAll("#compare tr:nth-child(4) td")];
    comparePass &&= comparedNets.length === 3 && comparedNets.every((cell, i) => {
      const boardCell = inputs[i].closest("tr").lastElementChild;
      const net = boardNet(boardCell);
      return boardCell.closest("tr").querySelector(".Watch")
        ? cell.innerText.startsWith("Watch · needs ") && cell.innerText.split("\n").at(-1).startsWith(`${net} at `)
        : cell.innerText === net;
    });
    const search = document.querySelector("#search");
    const searchFor = value => {
      search.value = value;
      search.dispatchEvent(new Event("input", { bubbles: true }));
    };
    searchFor("__no_protocol__");
    comparePass &&= picked().length === 3 && selection(location.hash) === slugs.join()
      && selection(document.querySelector("#tags a").hash) === slugs.join() && !document.querySelector("#results input");
    searchFor("");
    picked().at(-1).click();
    comparePass &&= read("#compare-size") === "Compare 2/3"
      && selection(location.hash) === slugs.slice(0, 2).join()
      && [...document.querySelectorAll("#results input")].slice(2, 4).every(input => !input.checked && !input.disabled);
    document.querySelectorAll("#results input:checked").forEach(input => input.click());
    comparePass &&= read("#compare-size") === "Compare 0/3" && !picked().length && location.hash === "#board";
  }
  const rows = [...document.querySelectorAll("#results tr[data-slug]")];
  const tableScroll = document.querySelector("#results .ranks")?.parentElement;
  const tableBottom = tableScroll?.getBoundingClientRect().bottom;
  const tableOverflow = tableScroll && tableScroll.scrollWidth - tableScroll.clientWidth;
  const panel = tableScroll?.closest(".panel")?.getBoundingClientRect();
  const rankHeadersFit = [...document.querySelectorAll(".ranks thead th")].every(cell => {
    const range = document.createRange();
    range.selectNodeContents(cell);
    const lines = [...range.getClientRects()];
    return new Set(lines.map(line => line.top)).size === 1
      && lines.every(line => line.left >= panel.left && line.right <= panel.right);
  });
  const incompleteNames = [...document.querySelectorAll(".board .protocol")].flatMap(name => {
    const range = document.createRange();
    range.selectNodeContents(name);
    const lines = [...range.getClientRects()];
    const cell = name.closest("th, .plans div");
    const bounds = cell.getBoundingClientRect();
    const ranked = cell.matches(".ranks th");
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(cell);
    const twoLineHeight = 2 * parseFloat(lineHeight) + parseFloat(paddingTop) + parseFloat(paddingBottom);
    return name.title === name.textContent && lines.length
      && (!ranked || bounds.height <= twoLineHeight + 0.1)
      && getComputedStyle(name).textOverflow !== "ellipsis"
      && lines.every(line => line.left >= bounds.left && line.right <= bounds.right)
      ? [] : [name.textContent];
  });
  const planHeading = document.querySelector(".plans h2");
  const headingText = document.createRange();
  if (planHeading) headingText.selectNode(planHeading.firstChild);
  const planHeadingFits = planHeading && headingText.getClientRects().length === 1
    && headingText.getBoundingClientRect().right <= planHeading.getBoundingClientRect().right;
  const splitPlanFigures = [...document.querySelectorAll(".plans div span")].flatMap(figure => {
    const range = document.createRange();
    range.selectNodeContents(figure);
    const [line, ...wrapped] = range.getClientRects();
    const card = figure.closest("div").getBoundingClientRect();
    return line && !wrapped.length && line.left >= card.left && line.right <= card.right ? [] : [figure.textContent];
  });
  const rangesInline = rows.every(row => {
    const value = row.cells[2].querySelector("b")?.getBoundingClientRect();
    const range = row.cells[2].querySelector(".range")?.getBoundingClientRect();
    return value && range && range.width >= 42 && range.left >= value.right
      && range.top >= value.top && range.bottom <= value.bottom;
  });
  const sameLine = (a, b) => a.top < b.bottom && a.bottom > b.top;
  const nameLayout = rows.map(row => {
    const cell = row.cells[1];
    const name = cell.querySelector(".protocol");
    const diamond = cell.querySelector(".watch");
    const category = row.nextElementSibling.querySelector(".category");
    const range = document.createRange();
    range.selectNodeContents(name);
    const [nameLine, secondLine] = range.getClientRects();
    range.selectNodeContents(category);
    const categoryLine = range.getBoundingClientRect();
    return {
      categoryAligned: Math.abs(categoryLine.left - nameLine.left) < 1 && categoryLine.right <= cell.getBoundingClientRect().right,
      slug: row.dataset.slug,
      diamondJoined: diamond ? sameLine(nameLine, diamond.getBoundingClientRect()) : null,
      watchlistTitle: diamond?.title,
      nameSingleLine: !secondLine,
      category: category.textContent,
    };
  });
  const splitUnits = [...document.querySelectorAll(".board .plans small, .ranks tr[data-slug] td:last-child small, #compare td, body:has(.board) .intro p")]
    .flatMap(line => [...line.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).flatMap(node =>
      [...node.data.matchAll(/\d+[ \u00a0](?:d|min)\b/g)].flatMap(match => {
        const range = document.createRange();
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        return match[0].includes("\u00a0") && range.getClientRects().length === 1 ? [] : [match[0]];
      })));
  const equationOverflow = rows.flatMap(row => {
    const subRow = row.nextElementSibling, line = subRow?.querySelector(".equation");
    if (!line || subRow.matches("[data-slug]")) return [{ slug: row.dataset.slug, missing: true }];
    const box = line.getBoundingClientRect(), bounds = row.getBoundingClientRect(), end = subRow.getBoundingClientRect();
    const { position, fontSize } = getComputedStyle(line);
    const span = [...subRow.cells].reduce((total, cell) => total + cell.colSpan, 0);
    return position === "static" && span === row.cells.length && line.closest("td").colSpan > 1
      && box.top >= bounds.bottom && box.bottom <= end.bottom && box.left >= bounds.left && box.right <= bounds.right
      && line.scrollWidth <= line.clientWidth && box.height <= parseFloat(getComputedStyle(line).lineHeight) + 0.1
      && parseFloat(fontSize) >= 11.25
      ? [] : [{ slug: row.dataset.slug, position, span, gap: box.top - bounds.bottom, right: bounds.right - box.right,
        bottom: end.bottom - box.bottom, overflow: line.scrollWidth - line.clientWidth, fontSize }];
  }).slice(0, 3);
  const completeRows = rows.filter(row => {
    const box = row.getBoundingClientRect();
    return box.top >= 0 && row.nextElementSibling.getBoundingClientRect().bottom <= Math.min(tableBottom, innerHeight) + .1;
  }).length;
  const watchlist = new Set(globalThis.LaunchRadarData.snapshot.watchlist);
  const visible = target => {
    const node = typeof target === "string" ? document.querySelector(target) : target;
    const box = node?.getBoundingClientRect();
    return Boolean(box && box.height && box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth);
  };
  const form = document.querySelector("#quote");
  const graph = document.querySelector(".age");
  const tokenDetailBreak = document.querySelector(".intro p br");
  let tokenDetail;
  if (tokenDetailBreak) {
    tokenDetail = document.createRange();
    tokenDetail.selectNodeContents(tokenDetailBreak.parentElement);
    tokenDetail.setStartAfter(tokenDetailBreak);
  }
  const kpis = document.querySelector(".kpis");
  const coverageSelector = ".valuation .band + small, .kpi .evidence + p, .inset .misses + p";
  const decision = () => [...document.querySelectorAll(".decision p")].map(p => p.textContent.trim());
  const quoteLead = prefix => [...document.querySelectorAll("#math > p:has(~ .decision)")]
    .find(node => node.textContent.startsWith(prefix))?.textContent.trim();
  const halfOdds = () => read(".half-q");
  let quotePass, defaultHalfOdds;
  const quotes = [];
  if (form) {
    defaultHalfOdds = halfOdds();
    const inputs = [...form.querySelectorAll("input")];
    const horizon = form.elements.horizon;
    const quoteState = () => ({
      horizon: Number(horizon.value),
      overrides: Object.fromEntries(inputs.filter(input => input.validity.valid && input.value)
        .map(input => [input.name, input.valueAsNumber])),
      decision: decision(),
      checkPass: document.querySelector("#checks").dataset.pass,
      headline: read(".intro p b"),
      editedAction: quoteLead("Edited inputs"),
      watchTerms: document.querySelector(".decision > div")?.innerText,
      conditional: quoteLead("Conditional ticket"),
      pay: read(".pay"),
      gas: read(".decision + p"),
      reward: read("p:has(+ .half-q)"),
      halfChance: halfOdds(),
      age: {
        title: read(".age h3"), caption: read(".age figcaption"),
        axis: read(".plot + div"),
        ticks: [...graph.querySelectorAll(".ticks small")].map(tick => tick.textContent),
        current: read(".age b"), threshold: graph.querySelector("b").nextSibling.textContent.trim(),
        height: graph.querySelector("svg").getBoundingClientRect().height, visible: visible(".age"),
        dot: ["cx", "cy"].map(key => graph.querySelector("circle")?.getAttribute(key)).join(","),
        curve: graph.querySelector("polyline")?.getAttribute("points"),
        grid: graph.querySelector(".grid")?.getAttribute("d"),
        line: graph.querySelector("path:not(.grid)")?.getAttribute("d")
      },
      context: [document.querySelector(".steps").closest("section").textContent, stress?.textContent.trim()]
    });
    const initial = quoteState();
    quotes.push(initial);
    const defaulted = () => inputs.every(input => input.nextElementSibling.textContent === "Default");
    const fieldsValid = inputs.map(input => input.name).join() === "entryGas,exitGas,slippage,delay,lockup";
    quotePass = fieldsValid && defaulted()
      && horizon?.value === "0" && [...horizon.options].map(option => option.value).join() === "0,30,90,180,365"
      && visible("#quote select");
    if (quotePass) {
      const update = control => control.dispatchEvent(new Event("input", { bubbles: true }));
      const select = h => { horizon.value = h; update(horizon); };
      for (const option of [...horizon.options].slice(1)) {
        select(option.value);
        quotes.push(quoteState());
      }
      const values = [10000, 7, 1, 12, 45];
      select(30);
      inputs.forEach((input, i) => {
        input.value = values[i];
        update(input);
        quotes.push(quoteState());
        quotePass &&= input.nextElementSibling.textContent === "Quoted";
      });
      inputs.forEach(input => { input.value = ""; });
      select(0);
      const restored = () => JSON.stringify(quoteState()) === JSON.stringify(initial) && defaulted();
      quotePass &&= restored();
      inputs[0].value = "-1";
      update(inputs[0]);
      quotePass &&= restored();
      inputs[0].value = "";
    }
  }
  const stepItems = [...document.querySelectorAll(".steps li")];
  const labels = stepItems.map(li => li.querySelector("h3").textContent);
  const steps = stepItems.map(li => li.querySelector("p").textContent.replace(li.querySelector("p span")?.textContent ?? "", "") + " " + li.querySelector("small").textContent);
  const venue = read(".steps li:first-child p span");
  const venueHref = stepItems[labels.indexOf("Verify")]?.querySelector("a")?.getAttribute("href");
  const chips = [...document.querySelectorAll(".integrity .chip")];
  const railCards = [...document.querySelectorAll(".plans div")].map(card =>
    [...card.querySelectorAll("small")].map(line => line.textContent));
  const integrity = chips.map(chip => chip.textContent);
  const integrityLines = new Set(chips.map(chip => chip.offsetTop)).size;
  const integrityPass = chips.length === 3 && visible(".integrity") && integrityLines === 1
    && chips.every(chip => chip.dataset.pass === "true" && chip.textContent.startsWith("✓ "));
  const tokenLinks = [...document.querySelectorAll("#lanes a")].map(a => [a.textContent, a.getAttribute("href")]);
  const laneHeadings = [...document.querySelectorAll("#results .inset")].map(node =>
    [...node.children].map(child => child.textContent));
  const tokenTable = () => [...document.querySelectorAll("#results tbody tr")].map(tr => [...tr.cells].map(cell => cell.textContent));
  let tokenRows, tokenSearch;
  if (location.hash.startsWith("#tokens")) {
    tokenRows = tokenTable();
    if (location.hash === "#tokens/ranked") {
      const search = document.querySelector("#search");
      search.value = "uPsHiFt";
      search.dispatchEvent(new Event("input", { bubbles: true }));
      tokenSearch = [location.hash, read("#shown"), tokenTable().map(row => row[0])];
      search.value = "";
      search.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  return {
    loadMs: performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd,
    checks: read("#checks"), checksPass: document.querySelector("#checks")?.dataset.pass,
    integrity, integrityPass, integrityLines, title: read("h1"), count: read("#shown"), first: read("tbody tr th a"),
    boardHeadline: read(".intro p")?.replaceAll("\u00a0", " "),
    headlineSingleLine: visible(".intro p") && (() => {
      const line = document.querySelector(".intro p");
      return line.getBoundingClientRect().height <= parseFloat(getComputedStyle(line).lineHeight);
    })(),
    tokenLinks, laneHeadings, snapshotHeading: read(".kpi h2"), tokenRows, tokenSearch,
    projection: read(".age figcaption b"), projectionVisible: visible(".age figcaption b"),
    tokenDetail: tokenDetail?.toString().trim(), tokenDetailVisible: visible(tokenDetail),
    routeChains: [...document.querySelectorAll("[name=chain] option")].map(option => option.value),
    activeFilters: [...document.querySelectorAll("#tags .chip")].map(node => node.textContent),
    reset: document.querySelector("#tags a")?.getAttribute("href"),
    rankLabel: read("#sort-rank"),
    jargon: (`${document.querySelector("#view").textContent}\n${read("#assumptions .drawer")}`
      .match(/\bp\*|\bx\d+(?:\.\d+)?\s+q\b|\bq\s*(?:=|\(|≥|\d)|½\s*q\b|F walk-forward|\bp10\b|circ\. cap|gecko_id|\bcarry\b|Board F\/M\/S/giu) ?? []),
    summary: read(".intro p b"), route: document.querySelector(".intro p:has(b) b")?.nextSibling.textContent.trim().slice(2), defaultHalfOdds,
    header: read(".intro p:has(br)"),
    decision: decision(), decisionVisible: visible(".decision"),
    coverage: read(coverageSelector), coverageVisible: visible(coverageSelector),
    valueRange: read(".band"), middleRange: document.querySelector(".band")?.title,
    edgePlans: read(".range-net"),
    farmFloor: read(".range-net + .range-net"),
    ageVisible: Boolean(graph), familyCoverage: read(".band+small+small"),
    pay: read(".pay"), payVisible: visible(".pay"),
    farms: read(".plans"), farmsVisible: visible(".plans"), farmBounds: document.querySelector(".plans")?.getBoundingClientRect().toJSON(),
    farmHeading: read(".plans h2"),
    farmCaption: read(".plan-caption"),
    farmLinks: [...document.querySelectorAll(".plans a")].map(a => a.getAttribute("href")),
    farmRanks: railCards.map(([line]) => line.split(" · ")[0]),
    farmActions: railCards.map(([line]) => line.split(" · ").slice(1).join(" · ")),
    farmTimes: railCards.map(([, time]) => time),
    farmCosts: railCards.map(([,, cost]) => cost),
    farmNets: [...document.querySelectorAll(".plans .pos")].map(line => line.textContent),
    labels, steps, venue, venueHref,
    fees: stepItems.map(li => li.querySelector("small").textContent),
    gas: document.querySelector(".decision + p")?.innerText.replace("\n", " · "), gasVisible: visible(".decision + p"),
    probe: read(".probe"), probeVisible: visible(".probe"),
    peerRows: [...peers?.querySelectorAll("tr") ?? []].map(tr => [...tr.cells].map(cell => cell.textContent)),
    planVisible: visible(".steps"),
    quoteVisible: visible(form?.closest("section")), quotePass, quotes,
    equation: read(".valuation .equation"), equationVisible: visible(".valuation .equation"), amount: read(".amount"),
    moves: read(".moves"), biggestMove: read(".moves b"), movesVisible: visible(".moves"),
    sources: [...document.querySelectorAll(".sources p")].map(node => node.textContent.trim()),
    sourcesVisible: visible(".sources"),
    peersVisible: visible(peers), peersBounds: peers?.getBoundingClientRect().toJSON(),
    heldOut: read(".misses"),
    termCaptions: [...document.querySelectorAll(".terms")].map(table => table.previousElementSibling.textContent),
    termTables: [...document.querySelectorAll(".terms")].map(table =>
      [...table.rows].map(row => [...row.cells].map(cell => cell.textContent))),
    termsFit: [...document.querySelectorAll(".terms tr")].every(row => {
      const tops = [...row.cells].flatMap(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell.firstElementChild ?? cell);
        return [...range.getClientRects()].map(rect => rect.top);
      });
      return new Set(tops).size === 1 && visible(row) &&
        row.getBoundingClientRect().right <= row.closest(".kpi").getBoundingClientRect().right &&
        [...row.cells].slice(2).every(cell => getComputedStyle(cell).textAlign === "right");
    }),
    dateVerdict: document.querySelector(".odds + p")?.innerText.trim(),
    oddsLead: read(".odds + p b"),
    searchPlaceholder: document.querySelector("#search")?.placeholder,
    chainNote: read(".filters > small"),
    oddsCard: document.querySelector(".kpi:nth-child(3)")?.innerText.trim(),
    oddsHeading: read("#sort-odds"),
    oddsTooltip: document.querySelector("#sort-odds")?.closest("th").title,
    oddsRows: [...document.querySelectorAll(".odds tr")].map(row => [...row.cells].map(cell => cell.textContent)),
    looLabel: document.querySelector(".odds abbr")?.title,
    oddsVisible: [...document.querySelectorAll(".odds :is(th,td)")].every(cell =>
      visible(cell) && cell.getBoundingClientRect().right <= cell.closest("section").getBoundingClientRect().right),
    oddsSingleLine: [...document.querySelectorAll(".odds tbody :is(th,td)")].every(cell => {
      const range = document.createRange();
      range.selectNodeContents(cell);
      return new Set([...range.getClientRects()].map(rect => rect.top)).size === 1;
    }),
    kpiHeight: kpis?.getBoundingClientRect().height,
    kpiBounds: kpis?.getBoundingClientRect().toJSON(),
    snapshotLanesSingleLine: [...document.querySelectorAll(".kpi #lanes a")].every(node =>
      node.getBoundingClientRect().height <= parseFloat(getComputedStyle(node).lineHeight)),
    firstActionsSingleLine: [".kpi:last-child h2", ".kpi:last-child b"].every(selector => {
      const node = document.querySelector(selector);
      if (!node) return false;
      const range = document.createRange();
      range.selectNodeContents(node);
      return range.getClientRects().length === 1;
    }),
    candidateHeading: read("h2", candidates),
    candidateRows: [...candidates?.querySelectorAll("tbody tr") ?? []]
      .map(tr => [...tr.cells].map(cell => cell.textContent.trim())),
    bandRows: [...bands?.querySelectorAll("tr") ?? []]
      .map(tr => [...tr.cells].map(cell => cell.textContent.trim())),
    comparePass, compareVisible: visible("#compare"), compareSlugs: picked().map(input => input.value),
    compareRows: [...document.querySelectorAll("#compare tbody tr")]
      .map(tr => [...tr.cells].map(cell => cell.textContent.trim())),
    assumptions: read("#assumptions .drawer ul"),
    assumptionTables: [...document.querySelectorAll("#assumptions table")].map(table => table.textContent),
    coverCounts: read(".kpi:last-child b"),
    coverHeading: read(".kpi:last-child h2"),
    watchlistAndStress: document.querySelector(".kpi:last-child p")?.innerText.split("\n"),
    ageCoverage: read(".kpi:first-child small"), ageCoverageVisible: visible(".kpi:first-child small"),
    expectedNetSort: document.querySelector("#sort-net")?.parentElement.ariaSort,
    gridKey: document.querySelector(".board .bar h2 + small")?.innerText, gridKeyVisible: visible(".board .bar h2 + small"),
    stressRows: [...stress?.querySelectorAll("tbody tr") ?? []].map(tr =>
      [...tr.cells].map(cell => cell.textContent.trim())),
    rowCheck: chips[0]?.textContent,
    rowPass: chips[0]?.dataset.pass,
    firstRowText: [...rows[0]?.cells ?? []].map(cell => cell.innerText.trim()),
    watchTicketOverflows: rows.filter(row => row.querySelector(".Watch")).flatMap(row => {
      const cell = row.lastElementChild;
      const { right } = cell.getBoundingClientRect();
      const net = cell.querySelector("b").getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(cell.firstElementChild);
      const lines = [...range.getClientRects()];
      const limit = Math.min(right, panel.right - 6);
      const share = cell.lastElementChild.getBoundingClientRect();
      return lines.every(line => sameLine(line, net) && line.right <= limit) && share.right <= limit ? [] :
        [[row.dataset.slug, Math.ceil(Math.max(...lines.map(line => line.right - limit)))]];
    }),
    rows: rows.map(row => {
      const value = row.cells[2];
      return [row.dataset.slug, Number(row.cells[0].textContent), value.querySelector("b").textContent,
        row.nextElementSibling.querySelector(".equation").textContent, row.querySelector(".badge").textContent, watchlist.has(row.dataset.slug),
        boardNet(row.lastElementChild), row.lastElementChild.innerText,
        read("[title='Issuer flag: lower value, no Farm']", row), row.cells[6].textContent,
        row.lastElementChild.querySelector("b").getAttribute("title")];
    }),
    clippedRow: rows.some(row => {
      const bottom = Math.min(tableBottom, innerHeight);
      return row.getBoundingClientRect().top < bottom - .1 && row.nextElementSibling.getBoundingClientRect().bottom > bottom + .1;
    }),
    completeRows, incompleteNames, planHeadingFits, splitPlanFigures, tableBottom, tableOverflow, rankHeadersFit,
    ninthRowBottom: rows[8]?.nextElementSibling.getBoundingClientRect().bottom,
    fourteenthRowBottom: rows[13]?.nextElementSibling.getBoundingClientRect().bottom,
    rangesInline, nameLayout, splitUnits, equationOverflow, width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
    scrollbar: innerWidth - document.documentElement.clientWidth
  };
}

function startFirefox(work, args, prefs = "") {
  const profile = mkdtempSync(join(work, "profile-"));
  if (prefs) writeFileSync(join(profile, "user.js"), prefs);
  const child = spawn("/usr/bin/firefox", ["--headless", "--no-remote", "--profile", profile, ...args], {
    env: {
      ...process.env, MOZ_CRASHREPORTER_DISABLE: "1",
      XDG_CONFIG_HOME: join(work, "config"), XDG_DATA_HOME: join(work, "data"),
      XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || "/work/.tmp/cache"
    }, stdio: ["ignore", "pipe", "pipe"], detached: true
  });
  const output = { stdout: "", stderr: "" };
  child.stdout.setEncoding("utf8").on("data", chunk => { output.stdout += chunk; });
  child.stderr.setEncoding("utf8").on("data", chunk => { output.stderr = (output.stderr + chunk).slice(-4000); });
  child.on("error", error => { output.stderr += error.message; });
  const stopped = new Promise(ready => {
    child.once("exit", ready);
    child.once("error", ready);
  });
  function signal(name) {
    try {
      if (child.pid) process.kill(-child.pid, name);
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
  async function stop() {
    signal("SIGTERM");
    const timeout = setTimeout(() => signal("SIGKILL"), 1_000);
    await stopped;
    clearTimeout(timeout);
    signal("SIGKILL");
    child.stdout.destroy();
    child.stderr.destroy();
  }
  return { child, output, stop };
}

async function shootBidi(url, work, port, pages, verify) {
  const browser = startFirefox(work, ["--remote-debugging-port", String(port)]);
  let socket;
  try {
    socket = await connect(port, browser.child);
    const { call, errors } = bidi(socket);
    await call("session.new", { capabilities: {} });
    await call("session.subscribe", { events: ["log.entryAdded"] });
    const { context } = await call("browsingContext.create", { type: "tab" });
    async function evaluate(expression) {
      const answer = await call("script.evaluate", { expression, target: { context }, awaitPromise: true });
      if (answer.type === "exception") throw new Error(answer.exceptionDetails.text);
      return JSON.parse(answer.result.value);
    }
    const images = [];
    for (const { name, hash, probeOnly, viewWidth = width, viewHeight = height } of pages) {
      await call("browsingContext.setViewport", { context, viewport: { width: viewWidth, height: viewHeight }, devicePixelRatio: 1 });
      await call("browsingContext.navigate", { context, url: url + hash, wait: "complete" });
      if (name === "3-filtered.jpg" || name === "filtered-1200") await call("browsingContext.reload", { context, wait: "complete" });
      const info = await evaluate(`(async () => {
        document.documentElement.style.scrollbarWidth = "none";
        await document.fonts.ready;
        await new Promise(ready => requestAnimationFrame(() => requestAnimationFrame(ready)));
        return JSON.stringify((${readPage})());
      })()`);
      if (errors.length) throw new Error(errors.join("\n"));
      verify(name, info);
      if (!probeOnly) images.push({ name, info, ...await captureJpeg(call, context, work) });
    }
    await call("session.end", {});
    if (errors.length) throw new Error(errors.join("\n"));
    return images;
  } catch (error) {
    if (!socket && browser.output.stderr) console.error(browser.output.stderr.trim());
    throw error;
  } finally {
    socket?.close();
    await browser.stop();
  }
}

function installProbe() {
  const report = (type, value) => dump(`RADAR ${type} ${JSON.stringify(value)}\n`);
  window.addEventListener("error", event => report("error", event.message || event.target?.src || event.target?.href), true);
  window.addEventListener("unhandledrejection", event => report("error", String(event.reason)));
  const error = console.error.bind(console);
  console.error = (...args) => {
    report("error", args.map(String).join(" "));
    error(...args);
  };
  window.addEventListener("load", async () => {
    await document.fonts.ready;
    report("info", readPage());
  });
}

async function shootCli(output, work, pages, verify) {
  const dashboard = join(work, "dashboard");
  cpSync(join(output, "dashboard"), dashboard, { recursive: true });
  cpSync(join(output, "data.js"), join(work, "data.js"));
  const page = join(dashboard, "index.html");
  const html = readFileSync(page, "utf8").replace("<head>", '<head>\n<style>html{scrollbar-width:none}</style>\n<script src="capture-probe.js"></script>');
  writeFileSync(page, html);
  writeFileSync(join(dashboard, "capture-probe.js"), `${readPage}\n(${installProbe})();\n`);
  const url = pathToFileURL(page).href;
  const capture = async ({ name, hash, probeOnly, viewWidth = width, viewHeight = height }) => {
    const png = join(work, name + ".png");
    const browser = startFirefox(work, ["--window-size", `${viewWidth},${viewHeight}`, "--screenshot", png, url + hash],
      'user_pref("browser.dom.window.dump.enabled", true);\n');
    try {
      for (let attempt = 0; attempt < 150; attempt++) {
        if (/^RADAR error /m.test(browser.output.stdout)) break;
        if (/^RADAR info .*\n/m.test(browser.output.stdout) && existsSync(png)) break;
        if (browser.child.exitCode != null) break;
        await delay(100);
      }
      const log = browser.output.stdout;
      const errors = [...log.matchAll(/^RADAR error (.*)$/gm)].map(match => JSON.parse(match[1]));
      if (errors.length) throw new Error(errors.join("\n"));
      const result = /^RADAR info (.*)$/m.exec(log);
      if (!result || !existsSync(png)) throw new Error(`Firefox did not return diagnostics and a PNG for ${name}.\n${browser.output.stderr}`);
      const info = JSON.parse(result[1]);
      return { name, info, png, probeOnly };
    } finally {
      await browser.stop();
    }
  };
  const images = [];
  const batchSize = 4;
  for (let i = 0; i < pages.length; i += batchSize) {
    const captures = await Promise.allSettled(pages.slice(i, i + batchSize).map(capture));
    for (const capture of captures) {
      if (capture.status === "rejected") throw capture.reason;
      const { name, info, png, probeOnly } = capture.value;
      verify(name, info);
      if (!probeOnly) images.push({ name, info, ...encodeJpeg(png, work) });
    }
  }
  return images;
}

async function shoot(output, destination) {
  const boardBytes = readFileSync(join(output, "board.json"));
  const exported = JSON.parse(boardBytes), board = exported.rows;
  const boardBySlug = new Map(board.map(row => [row.slug, row]));
  const url = pathToFileURL(join(output, "dashboard", "index.html")).href;
  const data = readFileSync(join(output, "data.js"), "utf8").trim();
  const { snapshot, boardDigest, boardBytes: payloadBytes } = JSON.parse(data.slice("globalThis.LaunchRadarData = ".length, -1));
  const verified = boardChecks(exported, snapshot, boardBytes.length);
  if (payloadBytes !== boardBytes.length) throw new Error("Offline payload byte count differs from board.json.");
  if (api.digest(board) !== boardDigest) {
    throw new Error("Offline payload digest differs from board.json.");
  }
  const model = api.buildModel(snapshot);
  const { value, odds, rows, recs, counts, verdicts, assumptions } = model;
  const farms = rows.filter(row => row.plan.verdict === "FARM");
  const cents = value => Math.round(value * 100);
  const displayTotal = p => [p.gas, p.funding, p.slip, p.labor, p.carry].map(cents).reduce((a, b) => a + b);
  const displayCost = p => displayTotal(p) / 100;
  const planNet = p => p.q * (p.drop - p.claimCost) - displayCost(p);
  const planOdds = p => p.drop > p.claimCost ? displayCost(p) / (p.drop - p.claimCost) : null;
  const bestFarm = farms.reduce((best, row) => planNet(row.plan) > planNet(best.plan) ? row : best);

  const minTvl = 1e7;
  const filteredRows = farms.filter(row => row.tvl_usd >= minTvl);
  const compared = filteredRows.slice(0, 2);
  const filteredComparison = new URLSearchParams(compared.map(row => ["compare", row.slug]));
  const filteredHash = `#board?verdict=FARM&tvl=${minTvl}&${filteredComparison}`;
  const shots = [
    { name: "1-board.jpg", hash: "#board", viewHeight: boardHeight },
    { name: "2-detail.jpg", hash: `#detail/${encodeURIComponent(bestFarm.slug)}`, viewHeight: detailHeight },
    { name: "upshift", hash: "#detail/upshift", viewHeight: detailHeight, probeOnly: true },
    { name: "3-filtered.jpg", hash: filteredHash, viewHeight: filteredHeight }
  ];
  const pages = [...shots,
    { ...shots[0], name: "board-1200", viewWidth: 1200, probeOnly: true },
    { ...shots[0], name: "board-1439", viewWidth: 1439, probeOnly: true },
    { ...shots[3], name: "filtered-1200", viewWidth: 1200, probeOnly: true },
    ...rows.filter(row => row.category === "Indexes").slice(0, 1).map(({ slug }) => ({
      name: "index-detail", hash: `#detail/${encodeURIComponent(slug)}`, viewHeight: detailHeight, probeOnly: true
    })),
    { name: "mezzanine", hash: "#detail/mezzanine", viewHeight: detailHeight, probeOnly: true },
    { name: "alphagrowth", hash: "#detail/alphagrowth", viewHeight: detailHeight, probeOnly: true },
    { name: "liquid-collective", hash: "#detail/liquid-collective", viewHeight: detailHeight, probeOnly: true },
    { name: "calibration", hash: "#calibration", probeOnly: true },
    { name: "ethereum", hash: "#board?chain=Ethereum", viewHeight: boardHeight, probeOnly: true },
    { name: "net-desc", hash: "#board?sort=net", viewHeight: boardHeight, probeOnly: true },
    { name: "net-asc", hash: "#board?sort=net&dir=asc", viewHeight: boardHeight, probeOnly: true },
    { name: "watchlist-skip", hash: "#board?scope=watchlist&verdict=SKIP", viewHeight: boardHeight, probeOnly: true },
    { name: "empty-board", hash: "#board?q=__no_protocol__", viewHeight: boardHeight, probeOnly: true },
    { name: "compare-validation", hash: "#board?compare=unknown-slug&compare=august-digital&compare=august-digital&compare=nuva&compare=gauntlet&compare=veda", viewHeight: boardHeight, probeOnly: true },
    ...["", "ranked", "traded", "recorded", "setAside"].map(group => ({
      name: "tokens-" + group, hash: "#tokens" + (group ? "/" + group : ""), probeOnly: true
    }))
  ];
  const checks = [...verified, ...api.selfChecks(model, snapshot, boardDigest)];
  const checkCount = `${checks.filter(check => check.pass).length}/${checks.length}`;
  const exportedWatchlist = snapshot.watchlist.filter(slug => boardBySlug.has(slug)).length;
  const knownAges = rows.filter(row => row.ageDays != null).length;
  const actionNames = { SKIP: "Watch", MARGINAL: "Test", FARM: "Farm" };
  const actionBySlug = new Map(board.map(({ slug, farm_steps }) => [slug, farm_steps[0].split(" · ")[0]]));
  const upshift = rows.find(row => row.slug === "upshift");
  const { exits: rawExits, trial: { gas }, chain, tx } = upshift.plan;
  const exits = rawExits.map(displayStep);
  const modelBySlug = new Map(rows.map(row => [row.slug, row]));
  const { checkDays, weeklyMins: watchCheckMins } = api.rules;
  const watchDate = new Date(snapshot.as_of);
  watchDate.setUTCDate(watchDate.getUTCDate() + checkDays);
  const watchDay = watchDate.toISOString().slice(0, 10);
  const review = `${watchDay} (snapshot + ${checkDays} d, weekly)`;
  const waiting = `$0.00 · 0 min to wait. Review ${review}.`;
  for (const { slug, chains, category, plan } of rows) {
    const { name } = plan.chain;
    const steps = boardBySlug.get(slug).farm_steps;
    const chainCount = new Set(chains).size;
    const route = chainCount > 1 ? `cheapest of ${chainCount} listed` : "only listed chain";
    const exit = category === "Indexes" ? "sell or redeem the index token" : "exit";
    if (!chains.includes(name) || !steps[0].includes(`Plan route: ${name} (${route})`)
      || !steps.some(step => step.includes(name === "Ethereum" ? "withdraw from exchange to Ethereum." : `bridge from Ethereum to ${name}.`)) || !steps.some(step => step.includes(`position opens on ${name}, ${exit}`))
      || JSON.stringify(steps) !== JSON.stringify(plan.steps.map(([label, body, terms]) => [body, label === "Verify" && plan.site, terms].filter(Boolean).join(" ")))
      || steps[0].endsWith(waiting) !== !!plan.trigger) {
      throw new Error(`${slug}: checklist differs from priced chain ${name}.`);
    }
  }
  const compact = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD",
    notation: "compact", maximumFractionDigits: 2 }).format;
  const { horizon: bestHorizon, capital: bestCapital } = bestFarm.plan;
  const bestNet = planNet(bestFarm.plan);
  const boardHeadline = `${board.length} pre-token protocols ranked by implied value · ${farms.length} Farm plans`
    + ` · largest net +$${Math.round(bestNet).toLocaleString("en-US")} over ${bestHorizon} d on ${compact(bestCapital)}`;
  const signedMoney = value => {
    const rounded = Number(value.toFixed(2));
    return (rounded > 0 ? "+" : "") + displaySigns(money(rounded));
  };
  const yearlyNet = p => displaySigns((planNet(p) * api.rules.year * 100 / (p.capital * p.horizon)).toFixed(2)) + "%/yr";
  const hourlyNet = p => `${signedMoney(planNet(p) / p.mins * 60)} net/h hands-on`;
  const totalTime = p => `${p.mins - api.rules.claimMins} min at $${api.rules.hourlyUsd}/h (${p.prepMins} setup + ${p.exitMins} exit + ${p.checkMins} checking) · ${api.rules.claimMins} min paid in claim & sell`;
  const partCost = value => money(cents(value) / 100);
  const totalCost = p => `${money(displayCost(p))} total (gas ${partCost(p.gas)} + funding ${partCost(p.funding)} + slippage ${partCost(p.slip)} + time ${partCost(p.labor)} + capital cost ${partCost(p.carry)})`;
  const cashBasis = `${100 * api.rules.riskFreeRate}% cash`;
  const yieldNote = `${Math.max(...rows.map(row => row.plan.baseYield)) * 100}% assumed base yield`;
  const carryBasis = `${cashBasis} − ${yieldNote}`;
  const actionLine = p => api.firstAction(p) + (p.trial ? "" : ` · Expected net ${signedMoney(planNet(p))} · ${yearlyNet(p)} over ${cashBasis} (${p.baseYield ? yieldNote : "0% assumed yield"})`);
  const aprBasis = trial => {
    const contribution = trial.q * (trial.drop - trial.claimCost);
    return contribution === 0 ? "cash APR alone" : `after token EV ${signedMoney(contribution)}`;
  };
  const watchTerms = (p, format = compact) => {
    const { capital, horizon } = p.trial, net = planNet(p.trial);
    const apr = Math.ceil((-net / (capital * horizon / api.rules.year) * 100) * 10) / 10;
    return [`Watch · needs ${apr.toFixed(1)}% APR`, aprBasis(p.trial), `${signedMoney(net)} at ${format(capital)}, ${horizon} d`];
  };
  const watchMinimum = p => watchTerms(p)[0].replace("Watch · needs ", "");
  const cheapestTest = plan => api.rules.tickets.slice(0, -1).flatMap(capital =>
    api.rules.horizons.map(horizon => api.priceFarm(plan, capital, { horizon })))
    .reduce((cheapest, ticket) => ticket.cost < cheapest.cost ? ticket : cheapest);
  const watchNext = p => `Check ≥${watchMinimum(p)} · $0.00 · ${watchCheckMins} min · review ${review}`;
  const detailSteps = (slug, plan) => boardBySlug.get(slug).farm_steps.map((step, i) => {
    if (i) return displayStep(step);
    const active = plan.mins - api.rules.claimMins;
    const summary = `${money(displayCost(plan))} · ${active} min hands-on up front + ${partCost(plan.claimCost)} · ${api.rules.claimMins} min claim & sell from reward`;
    return displayStep(plan.trigger ? step.replace(waiting, watchNext(plan)) : step.replace(
      `${totalCost(plan)} · ${plan.mins} min hands-on (${plan.prepMins} setup + ${plan.exitMins} exit + ${plan.checkMins} checking + ${api.rules.claimMins} claim & sell)`,
      summary));
  });
  const actionCounts = api.actionCounts(verdicts);
  const chance = (value, digits = 1) => `${(100 * value).toFixed(digits)}%`;
  const quoteChance = (plan, value = plan.q) => chance(value,
    Math.min(20, Math.max(2, Math.ceil(Math.log10(2 * Math.abs(plan.drop - plan.claimCost))) - 2)));
  const threshold = (plan, value, top = 1) => value == null || value > 1
    ? "Ticket cannot break even" : `Break-even ${value > top ? "↑ " : ""}${quoteChance(plan, value)}`;
  const needed = (value, plan) => value == null || value > 1 ? `unreachable at ${quoteChance(plan)}`
    : `needs ${quoteChance(plan, value)} vs ${quoteChance(plan)}`;
  const gasLine = `${tx} tx × ${money(chain.gas)} on ${chain.name} = ${money(gas)}`;
  const oddsMetric = (key, metric) => odds.validation[key][metric]?.toFixed(3) ?? "—";
  const oddsLabels = { loo: "LOO", walk: "Date", family: "Family" };
  const dateOdds = odds.validation.walk;
  const delta = (a, b) => Number.isFinite(a) && Number.isFinite(b)
    ? (a < b ? "−" : "+") + Math.abs(a - b).toFixed(3) : "—";
  const metricDelta = (key, a, b) => delta(Number(oddsMetric(key, a)), Number(oddsMetric(key, b)));
  const aucDelta = `AUC ${metricDelta("walk", "auc", "tvl")}`;
  const brierDelta = `Brier ${metricDelta("walk", "brier", "tvlBrier")}`;
  const brierWins = Number.isFinite(dateOdds.brier) && Number.isFinite(dateOdds.tvlBrier)
    && dateOdds.brier < dateOdds.tvlBrier;
  const oddsLead = brierWins ? `${brierDelta} (better)` : undefined;
  const dateVerdict = `Date vs TVL: ${(oddsLead ? [oddsLead, aucDelta] : [aucDelta, brierDelta]).join("\n")}`;
  const oddsRows = [["Split", "AUC", "TVL AUC", "AUC Δ", "Brier", "TVL Brier"],
    ...Object.entries(oddsLabels).map(([key, label]) =>
      [label, oddsMetric(key, "auc"), oddsMetric(key, "tvl"),
        metricDelta(key, "auc", "tvl"), oddsMetric(key, "brier"), oddsMetric(key, "tvlBrier")])];
  const oddsTitle = horizon => `${horizon} d launch odds`;
  const mult = miss => miss == null ? "—" : `${miss.toFixed(3)}×`;
  const { headline, ranges, candidates } = value;
  const growthSlope = value.fit.omit.tiedGrowth ? value.fit.coefs[2] : null;
  const showsValue = (line, score, displayed, row, abbreviated = false) => provesValue(line, score, displayed, row, abbreviated, growthSlope);
  const countsByFamily = Object.groupBy(model.calibration, p => p.family);
  const bandPcts = [80, 50];
  const coverageFor = offset => Object.fromEntries(Object.entries(value.tests).map(([scheme, folds]) => {
    const tallies = { Pooled: { n: 0, hits: 0 } };
    for (const { inner, rows, bounds } of folds) {
      if (!inner.length) continue;
      for (const { family, confirmed } of rows) {
        const key = countsByFamily[family]?.length >= 8 ? family : "Other";
        const band = bounds[family] ?? bounds.Pooled;
        const hit = band[offset] <= confirmed && confirmed <= band[offset + 1];
        for (const bucket of [tallies.Pooled, tallies[key] ??= { n: 0, hits: 0 }]) {
          bucket.hits += Number(hit);
          bucket.n++;
        }
      }
    }
    return [scheme, tallies];
  }));
  const [foldCoverage, middleCoverage] = [coverageFor(0), coverageFor(2)];
  const conditional = (row, horizon, day = row.ageDays ?? odds.fit.age) => {
    const { beta, features, exponential } = odds.fit;
    const covariates = { tvl: row.rawSize, growth: Math.log1p(row.growth / 100), age: 0 };
    const scale = Math.exp(features.reduce((sum, key, i) => sum + beta[i + 1] * covariates[key], beta[0]));
    const shape = exponential ? 1 : beta.at(-1);
    const hazard = age => scale * (age / api.rules.year) ** shape;
    return -Math.expm1(-(hazard(day + horizon) - hazard(day)));
  };
  const ageText = row => `${Math.round(row.ageDays ?? odds.fit.age).toLocaleString("en-US")} d${row.ageDays == null ? " (median)" : ""}`;
  const projection = row => `90 d launch odds if tokenless · ${chance(conditional(row, 90))}`;
  const chartValidation = `Recorded token status · held-out date AUC ${oddsMetric("walk", "auc")} · Brier ${oddsMetric("walk", "brier")}`;
  const verifyAgeGraph = (graph, row, plan) => {
    const { horizon, q } = plan, pStar = planOdds(plan);
    const age = row.ageDays ?? odds.fit.age;
    const end = Math.max(1000, Math.ceil(age / 80) * 100);
    const days = [...new Set([...Array.from({ length: 41 }, (_, i) => 1 + (end - 1) * (i / 40) ** 2), age])]
      .sort((a, b) => a - b);
    const probabilities = days.map(day => conditional(row, horizon, day));
    const top = Math.min(100, 5 * Math.ceil(22 * Math.max(.005, ...probabilities)));
    const ticks = Array.from({ length: top / 5 + 1 }, (_, i) => top - i * 5);
    const x = day => (2 + 296 * (day - 1) / (end - 1)).toFixed(2);
    const y = chance => (92 - 8400 * chance / top).toFixed(2);
    const dot = `${x(age)},${y(q)}`;
    const curve = days.map((day, i) => `${x(day)},${y(probabilities[i])}`).join(" ");
    return graph.visible && graph.height >= 100
      && graph.title === oddsTitle(horizon)
      && graph.axis === `1 dTokenless age${end.toLocaleString("en-US")} d`
      && graph.caption === projection(row) + `Tokened by age ${chance(row.tokenOdds)}` + chartValidation + assumptions.timing
      && graph.current === `${ageText(row)} · next ${oddsTitle(horizon)} ${quoteChance(plan)}`
      && graph.ticks.join() === ticks.map(p => `${p}%`).join()
      && graph.grid === ticks.map(p => `M2 ${y(p / 100)}H298`).join("")
      && graph.threshold === threshold(plan, pStar, top / 100)
      && graph.dot === dot && graph.curve === curve && curve.split(" ").includes(dot)
      && graph.line === (pStar != null && pStar <= top / 100 ? `M2 ${y(pStar)}H298` : undefined);
  };
  const scheme = { walk: "Walk-forward", family: "Leave-one-family-out" };
  const coveragePct = ({ hits, n } = {}) => n ? `${(100 * hits / n).toFixed(0)}%` : "—";
  const bandLabel = split => {
    const rates = [...new Set(Object.values(split).map(({ Pooled }) => coveragePct(Pooled)))]
      .filter(rate => rate !== "—").map(parseFloat).sort((a, b) => a - b);
    return rates.length ? `held-out ${rates.join("–")}%` : "—";
  };
  const [date, familyTest] = [foldCoverage.walk.Pooled, foldCoverage.family.Pooled];
  const narrow = [date, familyTest].some(({ n, hits }) => n && hits / n < .7);
  const coverage = `Range held ${coveragePct(date)} (n ${date.n}) date · ${coveragePct(familyTest)} (n ${familyTest.n}) family · nominal 80%`
    + (narrow ? " · ranges run narrow" : "");
  const bandRows = [
    ["Family", "Wide date", "Wide family", "Mid date", "Mid family"],
    ...Object.keys(foldCoverage.family).map(family => [family, ...[foldCoverage, middleCoverage].flatMap(band =>
      ["walk", "family"].map(scheme => {
        const bucket = band[scheme][family];
        return bucket?.n ? `${coveragePct(bucket)} (${bucket.hits}/${bucket.n})` : "—";
      })
    )])
  ];
  const comparisons = ["walk", "family", "pooled"];
  const candidateRows = Object.entries(api.forms).map(([key, label]) => [
    label, ...comparisons.map(test => mult(candidates[key][test]))
  ]);
  const termLines = Object.entries(api.termNames).map(([term, label]) => {
    const { with: included, without, decision, control, brier, reason } = odds.comparisons[term];
    const deltas = brier ? brier.map(pair => delta(...pair)) :
      ["walk", "family"].map(split => `${delta(included[split].miss, without[split].miss)}×`);
    let role = control ? `control · ${decision === "dropped" ? "out" : decision}` : decision;
    if (decision === "required input") {
      const [date, family] = ["walk", "family"].map(split => {
        const a = included[split].miss, b = without[split].miss;
        if (!Number.isFinite(a) || !Number.isFinite(b)) return "n/a";
        return a < b ? "helps" : a > b ? "costs" : "ties";
      });
      role = `brief input · ${date === "helps" && family === "helps" ? "helps both" : `${family} family, ${date} date`}`;
    }
    return [label, role + (reason ? ` · ${reason}` : ""), ...deltas];
  });
  const termHead = ["Term", "Role", "Date Δ", "Family Δ"];
  const termTables = [[termHead, ...termLines.slice(0, 7)], [termHead, ...termLines.slice(7)]];
  const work = mkdtempSync("/work/.tmp/rw-firefox-");
  try {
    let port;
    try {
      port = await freePort();
    } catch (error) {
      if (!["EPERM", "EACCES"].includes(error.code)) throw error;
      console.log("Loopback TCP unavailable. Using Firefox headless PNG capture with page diagnostics.");
    }
    const rowProof = "board.json written by model.js buildModel · page reruns it";
    const lanes = {
      ranked: ["Pre-token · ranked", "Tokenless, incl. watchlist exceptions."],
      traded: ["Token trades · market cap", "Positive market cap."],
      recorded: ["Token recorded · no cap", "CoinGecko ID or symbol, no cap."],
      setAside: ["Set aside · products/exchanges", "Tokenless, off watchlist."]
    };
    const reasonNames = {
      cap: "Positive market cap", id: "Token ID or symbol recorded", product: "Wrapped, staked or bridged product",
      exchange: "CEX category", pre: "Pre-token", watch: "Watchlist exception"
    };
    const verify = (name, info) => {
      const check = /^(\d+)\/(\d+) self-checks pass(?: · .+)?$/.exec(info.checks);
      if (!check || `${check[1]}/${check[2]}` !== checkCount || check[1] !== check[2] || info.checksPass !== "true") {
        throw new Error(`${name}: ${info.checks}`);
      }
      if (info.jargon.length) throw new Error(`${name}: jargon rendered: ${info.jargon.join(", ")}`);
      const boardLayout = ["1-board.jpg", "3-filtered.jpg", "board-1200", "board-1439", "filtered-1200"].includes(name);
      if (info.searchPlaceholder !== undefined && info.searchPlaceholder !== "Name or slug") {
        throw new Error(`${name}: the search placeholder must describe name and slug matching.`);
      }
      if (boardLayout) {
        if (info.boardHeadline !== boardHeadline || !info.headlineSingleLine) {
          throw new Error(`${name}: board headline differs or wraps (${info.boardHeadline}).`);
        }
        const { top, bottom } = info.kpiBounds ?? {};
        if (!(top >= info.tableBottom && bottom <= info.height)) {
          throw new Error(`${name}: KPI cards span ${top}–${bottom}px, table ends at ${info.tableBottom}px, viewport ends at ${info.height}px.`);
        }
      }
      if (["1-board.jpg", "3-filtered.jpg", "watchlist-skip"].includes(name)) {
        if (!info.integrityPass || info.integrity[1] !== `✓ ${exportedWatchlist}/${snapshot.watchlist.length} watchlist rows exported`
          || info.integrity[2] !== `✓ ${checkCount} self-checks pass`) {
          throw new Error(`${name}: integrity strip failed: ${info.integrity.join(" · ")}`);
        }
        const baseCap = compact(Number(Math.exp(value.fit.coefs[0]).toPrecision(3)));
        const capLegend = `${baseCap} = fitted cap at ${compact(api.rules.refTvl)} TVL before growth & odds factor · ${api.forms[value.form]}`;
        if (!info.gridKeyVisible || info.gridKey !== `Amber bar: range · Tick: estimate · ◆ Watchlist · ⚑ Issuer flag · ${capLegend}`) {
          throw new Error(`${name}: the grid key is missing or out of view.`);
        }
      }
      if (name === "1-board.jpg" || name.startsWith("tokens-")) {
        const links = Object.entries(lanes).map(([group, [label]]) => [`${counts[group]} ${label}`, `#tokens/${group}`]);
        if (name.startsWith("tokens-")) links.unshift([`All ${counts.total}`, "#tokens"]);
        if (JSON.stringify(info.tokenLinks) !== JSON.stringify(links)
          || (name === "1-board.jpg" && info.snapshotHeading !== `Snapshot ${counts.total}`)) {
          throw new Error(`${name}: lane links or Snapshot heading differ.`);
        }
      }
      if (name.startsWith("tokens-")) {
        const group = name.slice(7);
        const groups = group ? [group] : Object.keys(lanes);
        const field = value => String(value ?? "—") || "—";
        const expected = groups.flatMap(key => recs.filter(row => row.status === key).map(p =>
          [p.name, reasonNames[p.reason], ...[p.mcap_usd, p.gecko_id, p.symbol, p.category, p.nameRule].map(field)]));
        if (JSON.stringify(info.tokenRows) !== JSON.stringify(expected)
          || JSON.stringify(info.laneHeadings) !== JSON.stringify(groups.map(key => lanes[key]))
          || info.count !== `${expected.length}/${expected.length} shown`
          || (group === "ranked" && JSON.stringify(info.tokenSearch) !== JSON.stringify(
            ["#tokens/ranked?q=uPsHiFt", `1/${counts.ranked} shown`, ["Upshift"]]))) {
          throw new Error(`${name}: token evidence, filter or search differs from the snapshot.`);
        }
        console.log(`Token screen ${group || "all"} · ${info.count} · evidence and search pass`);
      }
      if (name === "empty-board" && (info.rowCheck !== "No rows to verify" || info.rowPass !== "null" || info.rows.length)) {
        throw new Error("Empty results show an export match.");
      }
      const page = pages.find(page => page.name === name);
      if (page.hash.startsWith("#detail/")) {
        const p = modelBySlug.get(decodeURIComponent(page.hash.slice(8)));
        const reason = p.reason === "watch" ? `watchlist exception for ${p.nameRule || p.category}`
          : `no CoinGecko ID, symbol or positive cap`;
        if (!info.projectionVisible
          || info.projection !== projection(p)) {
          throw new Error(`${name}: 90-day conditional projection differs or clips.`);
        }
        if (info.tokenDetail !== `Token screen · ${lanes[p.status][0]} · ${reason}`) {
          throw new Error(`${name}: detail token lane or reason differs.`);
        }
      }
      if (info.ageVisible !== page.hash.startsWith("#detail/") || (!info.ageVisible && (info.familyCoverage || info.projection))) {
        throw new Error(`${name}: age chart and family coverage belong only on the detail page.`);
      }
      if (info.width !== (page.viewWidth ?? width) || info.height !== (page.viewHeight ?? height) || info.dpr !== 1) {
        throw new Error(`Unexpected Firefox viewport ${info.width}×${info.height} at DPR ${info.dpr}.`);
      }
      if (info.scrollbar) throw new Error(`${name}: page scrollbar occupies ${info.scrollbar}px`);
      const slugs = new Set(info.rows.map(([slug]) => slug));
      const netOrder = name === "net-asc" ? 1 : name === "net-desc" ? -1 : 0;
      const displayedNet = ([,,,,,, net]) => Number(net.replace(/[$,]/g, "").replace("−", "-"));
      if (slugs.size !== info.rows.length || info.rows.some(([slug, rank, value, equation, verdict, , net, ticket, flag, age, watchTitle], i) => {
        const row = boardBySlug.get(slug), modelRow = modelBySlug.get(slug), { plan } = modelRow;
        const first = api.firstAction(plan);
        const checklist = plan.trial ? watchTerms(plan, capital => `$${capital.toLocaleString("en-US")}`).join(" · ")
          : `${first} · expected net ${net}`;
        const terms = plan.trial ? (() => {
          const test = cheapestTest(plan), { capital, horizon, mins } = test;
          return `Probe ${compact(capital)}, ${horizon} d, ${mins} min, ${money(displayCost(test))} cost · needs ${watchMinimum(plan)} · ${signedMoney(planNet(plan.trial))} net at ${compact(plan.trial.capital)}/${plan.trial.horizon} d · ${(100 * plan.trial.capital / (plan.rivalTvl + plan.trial.capital)).toFixed(3)}% share`;
        })() : `${compact(plan.capital)} ${net} · ${yearlyNet(plan)}\n${plan.horizon} d · ${plan.chain.name} · ${hourlyNet(plan)}`;
        const previous = info.rows[i - 1];
        const order = previous && netOrder * (displayedNet(info.rows[i]) - displayedNet(previous));
        const days = Math.round(modelRow.ageDays ?? odds.fit.age).toLocaleString("en-US");
        return age !== days + (modelRow.ageDays == null ? " med." : "") || row?.rank !== rank || value !== compact(row.implied_value_usd)
          || !showsValue(equation, row.implied_value_usd, value, modelRow, true) || actionBySlug.get(slug) !== verdict
          || (flag ?? "") !== (modelRow.flags.length ? "⚑" : "")
          || watchTitle !== (plan.trial ? checklist : null)
          || net !== signedMoney(planNet(plan.trial ?? plan)) || (plan.trial ? ticket.replace(/\s*\n\s*/g, " ") : ticket) !== displayUnits(terms)
          || !row.farm_steps[0].startsWith(`${checklist}.`)
          || (previous && (order < 0 || (!order && previous[1] >= rank)));
      })) {
        throw new Error(`${name}: page order, values or equation differ from board.json`);
      }
      if (info.rows.length && (info.rowPass !== "true" || info.rowCheck !== `✓ ${rowProof} · ${info.rows.length}/${info.rows.length} match · #${boardDigest}`)) {
        throw new Error(`${name}: ${info.rowCheck}`);
      }
      if (info.rows.length) {
        if (!info.rangesInline) throw new Error(`${name}: implied-value range is narrower than 42px or moved off the figure's line`);
        if (info.equationOverflow.length) throw new Error(`${name}: board equation layout ${JSON.stringify(info.equationOverflow)}`);
        console.log(`${name} · ${info.rowCheck} · equations and first actions pass`);
      }
      if (info.incompleteNames.length) {
        throw new Error(`${name}: clipped protocol names, oversized name rows or missing titles: ${info.incompleteNames.join(", ")}`);
      }
      const badNames = info.nameLayout.filter(({ slug, diamondJoined, watchlistTitle, nameSingleLine, category, categoryAligned }) => {
        const row = modelBySlug.get(slug);
        return diamondJoined !== (row.watchlist ? true : null) || watchlistTitle !== (row.watchlist ? "Watchlist" : undefined)
          || !nameSingleLine || !categoryAligned || category !== (row.category || row.family);
      });
      if (badNames.length) throw new Error(`${name}: protocol name, watchlist diamond or category ${JSON.stringify(badNames)}`);
      if (info.watchTicketOverflows.length) throw new Error(`${name}: Watch ticket overflows ${JSON.stringify(info.watchTicketOverflows.slice(0, 5))}.`);
      if (info.splitUnits.length) throw new Error(`${name}: wrapped units (${info.splitUnits.join(", ")})`);
      if (info.splitPlanFigures.length) throw new Error(`${name}: wrapped or clipped plan figures (${info.splitPlanFigures.join(", ")})`);
      if (info.farmHeading && !info.planHeadingFits) throw new Error(`${name}: the plans heading must fit on one line.`);
      if (boardLayout && (info.tableOverflow || !info.rankHeadersFit)) {
        throw new Error(`${name}: rankings overflow by ${info.tableOverflow}px or have wrapped headers.`);
      }
      if (["1-board.jpg", "calibration"].includes(name) && (
        !Object.entries(scheme).every(([key, label]) => {
          const { miss, flat } = headline[key];
          const outcome = miss !== null && miss >= flat ? "Flat ties or wins." : "";
          return info.heldOut?.includes(`${label}${mult(miss)} / ${mult(flat)}${outcome}`);
        })
        || (name === "calibration" && (!info.coverageVisible || info.coverage !== coverage)))) {
        throw new Error(`${name}: calibration summary is incomplete.`);
      }
      if (boardLayout && (!info.termsFit || JSON.stringify(info.termTables) !== JSON.stringify(termTables)
          || info.termCaptions.join("|") !== "Value error ×. With term minus without. Negative helps. Flat = TVL only.|Brier score. With term minus without. Negative helps.")) {
        throw new Error(`${name}: paired held-out terms are missing, misaligned, clipped or wrapped: ${JSON.stringify(info.termTables)}`);
      }
      if (["1-board.jpg", "board-1200", "board-1439"].includes(name)) {
        if (info.rows.length !== board.length || info.completeRows !== 14 || info.clippedRow) {
          throw new Error(`The full board did not render with 14 complete rows in view (${info.completeRows}; row 14 ends at ${info.fourteenthRowBottom}px, table at ${info.tableBottom}px, viewport at ${info.height}px).`);
        }
        if (info.chainNote !== undefined) throw new Error("Unexpected chain-route note on the board.");
        if (!info.snapshotLanesSingleLine) throw new Error("The Snapshot lane labels must each fit on one line.");
        if (info.oddsHeading !== "Tokened by age" || info.oddsTooltip !== "Odds of a recorded token by this age") {
          throw new Error("Missing odds by age heading or tooltip.");
        }
        if (!(info.loadMs > 0)) throw new Error("Missing DOM ready timing.");
        if (info.loadMs >= 3000) console.log(`DOM ready in ${Math.round(info.loadMs)} ms, above the 3000 ms target.`);
      }
      if (boardLayout) {
        if (!info.oddsVisible || !info.oddsSingleLine || info.looLabel !== "Leave-one-out" || !info.oddsCard?.toLowerCase().startsWith("token odds")
          || info.dateVerdict !== dateVerdict || info.oddsLead !== oddsLead
          || JSON.stringify(info.oddsRows) !== JSON.stringify(oddsRows)) {
          throw new Error(`${name}: odds card differs, wraps a cell, or clips the Brier column.`);
        }
      }
      const { stressNet } = api.rules;
      const stressCount = key => farms.filter(({ plan }) =>
        plan.stress[key].verdict === "FARM" && plan.stress[key].net >= stressNet).length;
      const watchlistAndStress = [`Watchlist: ${snapshot.watchlist.length} given · min TVL ${compact(snapshot.floor_usd)}`,
        `Still Farm · net ≥ $${stressNet}`,
        `2× cost ${stressCount("doubleCost")}/${farms.length} · Reward share halved ${stressCount("halfShare")}/${farms.length}`];
      if (["1-board.jpg", "3-filtered.jpg"].includes(name) &&
        (!info.firstActionsSingleLine || info.kpiHeight > 206 || info.watchlistAndStress.join() !== watchlistAndStress.join())) {
        throw new Error(`${name}: the KPI row is ${info.kpiHeight}px high, first actions fit on one line: ${info.firstActionsSingleLine}.`);
      }
      if (boardLayout && (!info.ageCoverageVisible || info.ageCoverage !== `Known tokenless ages: ${knownAges}/${rows.length}`)) {
        throw new Error(`${name}: listing-age coverage is missing or clipped.`);
      }
      if (page.viewWidth) console.log(`${name}: ${info.completeRows} complete rows with full names`);
      if (name === "1-board.jpg" && !info.comparePass) throw new Error("Compare limit, route updates, filtering or removal failed.");
      if (name === "compare-validation" && info.compareSlugs.join() !== "august-digital,nuva,gauntlet") {
        throw new Error("Compare route did not ignore unknown and duplicate slugs or enforce the selection limit.");
      }
      if (netOrder) {
        if (info.rows.length !== board.length || info.expectedNetSort !== (netOrder > 0 ? "ascending" : "descending")) {
          throw new Error(`${name}: missing sorted results or sort direction.`);
        }
        console.log(`${name} · displayed cents, including Watch trials, sort correctly`);
      }
      if (info.farms) {
        const visibleRows = info.rows.map(([slug]) => modelBySlug.get(slug));
        const firstFarm = rows.find(row => row.plan.verdict === "FARM");
        const caption = firstFarm?.rank > 1 && visibleRows.includes(rows[0])
          ? `Farms start at rank ${firstFarm.rank}.`
          : undefined;
        const scopedCounts = api.actionCounts(Object.fromEntries(Object.keys(actionNames).map(key =>
          [key, visibleRows.filter(({ plan }) => plan.verdict === key).length])));
        const best = visibleRows.filter(row => row.plan.capital)
          .sort((a, b) => planNet(b.plan) - planNet(a.plan)).slice(0, 5);
        if ((!page.viewWidth && !info.farmsVisible) || info.farmHeading !== `Top net plans ↓ ${scopedCounts}`
          || info.farmCaption !== caption || info.coverCounts !== actionCounts || info.coverHeading !== `First actions · all ${board.length}`
          || info.farmLinks.length !== best.length || new Set(info.farmLinks).size !== best.length
          || info.farmRanks.join() !== best.map(({ rank }) => `Rank #${rank}`).join()
          || info.farmActions.join() !== best.map(({ plan }) => displayUnits(api.firstAction(plan))).join()
          || info.farmLinks.some((href, i) => href.split("?")[0] !== `#detail/${encodeURIComponent(best[i].slug)}`)
          || info.farmNets.join() !== best.map(({ plan }) => `${signedMoney(planNet(plan))} net · ${yearlyNet(plan)}`).join()
          || info.farmTimes.join() !== best.map(({ plan }) => displayUnits(`${plan.mins} min hands-on · ${hourlyNet(plan)}`)).join()
          || info.farmCosts.join() !== best.map(({ plan }) => displayUnits(`${money(displayCost(plan))} cost · via ${plan.chain.name}`)).join()
          || (!best.length && !info.farms.includes("No funded plans."))) {
          throw new Error(`${name}: the break-even panel differs from the visible rows. ${JSON.stringify({
            visible: info.farmsVisible, bounds: info.farmBounds, links: info.farmLinks, expected: best.map(row => row.slug),
            actions: info.farmActions, nets: info.farmNets
          })}`);
        }
      }
      if (page.hash.startsWith("#detail/")) {
        const slug = decodeURIComponent(page.hash.slice(8));
        const row = modelBySlug.get(slug);
        const { name: protocol, plan, score, flags, family } = row;
        const site = [row.website, row.url].find(value => /^https?:\/\/\S+$/i.test(value))
          ?? (snapshot.source?.startsWith("DefiLlama ")
            ? `https://defillama.com/protocol/${encodeURIComponent(slug)}` : undefined);
        const venue = `Entry asset is ${plan.asset}`;
        const rate = Math.round(100 * (api.rules.riskFreeRate - plan.baseYield));
        const hourly = api.rules.hourlyUsd;
        if (!info.decisionVisible || !info.quotePass || info.quotes.length !== 10 || info.route !== plan.route
          || info.summary !== actionLine(plan)
          || !info.checks.endsWith(" · Rank, value, range and checklist match board.json · Ticket math passes")
          || info.venue !== venue || info.venueHref !== site
          || JSON.stringify(info.steps) !== JSON.stringify(detailSteps(slug, plan))) {
          throw new Error(`${name}: Decision mismatch or out of view (${info.decision.join(" | ")}).`);
        }
        if (!plan.trigger) {
          const sumFees = (labels, pattern, number) => labels.reduce((sum, label) => {
            const matches = info.fees[info.labels.indexOf(label)].match(pattern);
            return sum + matches.reduce((lineSum, match) => lineSum + number(match), 0);
          }, 0);
          const active = ["Verify", "Rehearse", "Entry", "Monitor", "Exit"];
          const reward = ["Claim", "Sell"];
          const dollars = /[−-]?\$[\d,.]+/g;
          const minutes = /\d+(?= min)/g;
          const centAmount = text => cents(readCash(text));
          if (sumFees([...active, "Fund"], dollars, centAmount) !== displayTotal(plan)
            || sumFees(reward, dollars, centAmount) !== cents(plan.claimCost)
            || sumFees(active, minutes, Number) !== plan.mins - api.rules.claimMins
            || sumFees(reward, minutes, Number) !== api.rules.claimMins) {
            throw new Error(`${name}: checklist costs or hands-on times do not add up.`);
          }
        }
        if (plan.trigger) {
          const probe = cheapestTest(plan);
          const expectedProbe = `Cheapest probe: ${compact(probe.capital)}, ${probe.horizon} d, ${probe.mins} min, ${totalCost(probe)}`;
          if (!info.probeVisible || info.probe !== expectedProbe) throw new Error(`${name}: cheapest probe differs from the ticket ladder.`);
          const [minimum, basis] = watchTerms(plan);
          if (!info.steps[1].includes(`≥ ${minimum.replace("Watch · needs ", "")}`)
            || !info.steps[1].includes(`(${basis})`) || !info.steps[0].endsWith(watchNext(plan))) {
            throw new Error(`${name}: checklist threshold or review date differs from the board.`);
          }
        }
        if (!plan.trigger && info.probe) throw new Error(`${name}: unexpected Watch probe.`);
        const peers = [["Protocol", "TVL", "Cap", "Cap/TVL"], ...row.peers.map(p =>
          [p.name, compact(p.tvl_usd), compact(p.mcap_usd), (p.mcap_usd / p.tvl_usd).toFixed(3) + "×"])];
        if (JSON.stringify(info.peerRows) !== JSON.stringify(peers)) throw new Error(`${name}: traded-peer ratios differ.`);
        const dollars = amount => `$${Math.round(amount).toLocaleString("en-US")}`;
        const capSummary = info.sources.find(line => line.includes(" cap × "));
        const [, shownFactor] = / cap × ([\d.]+) odds factor/.exec(capSummary ?? "") ?? [];
        const [, shownOdds] = / × \(1 − ([\d.]+)%/.exec(info.sources[1] ?? "") ?? [];
        const digits = text => text.split(".")[1]?.length ?? 0;
        const least = (text, exact, fits) => text != null && exact.toFixed(digits(text)) === text && fits(Number(text))
          && Array.from({ length: digits(text) }, (_, i) => i).every(i => !fits(Number(exact.toFixed(i))));
        const impliesValue = factor => Math.max(1, Math.round(readCash(money(row.launchCap)) * factor * row.issuer)) === score;
        const impliesFactor = percent => (1 - value.weight * (1 - percent / 100)).toFixed(digits(shownFactor)) === shownFactor;
        const farmGate = `Farm gate (${flags.join(" · ") || "no flags"})`;
        const checklistPrices = info.steps.slice(plan.trigger ? 2 : 1, -2).flatMap(step => {
          const terms = step.match(/\$[\d,]+\.\d{2} · \d+ min.*$/)?.[0] ?? "";
          return [...terms.matchAll(/\$([\d,]+)\.(\d{2})/g)].map(([, dollars, pennies]) =>
            Number(dollars.replaceAll(",", "")) * 100 + Number(pennies));
        });
        const funding = info.steps[info.labels.indexOf("Fund")];
        const claimTime = api.rules.claimMins / 2;
        const claim = cents(plan.chain.gas * api.rules.claimTx / 2 + hourly * claimTime / 60);
        const sale = cents((plan.trial ?? plan).claimCost) - claim;
        if (!info.steps.at(-2).endsWith(`${money(claim / 100)} · ${claimTime} min`)
          || !info.steps.at(-1).endsWith(`${money(sale / 100)} · ${claimTime} min`)
          || checklistPrices.reduce((a, b) => a + b, 0) !== displayTotal(plan.trial ?? plan)
          || !funding?.endsWith(`${money(plan.chain.funding)} · ${plan.chain.fundWait} min wait`)) {
          throw new Error(`${name}: checklist costs or funding time differ from the quote.`);
        }
        const listingAge = row.ageDays == null ? "Median age" : `${Math.round(row.ageDays).toLocaleString("en-US")} tokenless d`;
        const statusBasis = `${api.forms[value.form]} · ${listingAge}`;
        const oddsAge = `${Math.round(row.ageDays ?? odds.fit.age).toLocaleString("en-US")} d${row.ageDays == null ? " (median)" : ""}`;
        if (!showsValue(info.equation, score, info.amount, row) || !info.sourcesVisible || !info.equationVisible
          || !info.header.includes(`${oddsAge} tokenless`)
          || info.sources[0] !== statusBasis
          || !least(shownFactor, row.valueAge, impliesValue)
          || !least(shownOdds, row.tokenOdds * 100, impliesFactor)
          || info.sources[1] !== `Odds factor = 1 − ${value.weight} × (1 − ${shownOdds}% tokened by age ${oddsAge}).`
          || capSummary !== `${money(row.launchCap)} cap × ${shownFactor} odds factor${row.issuer === 1 ? "" : ` × ${row.issuer} issuer factor`} ≈ ${dollars(score)} implied value`
          || ![farmGate, "7-day growth", "Calibration →"].every(label => info.sources.some(line => line.includes(label)))) {
          throw new Error(`${name}: value equation or held-out evidence is incomplete.`);
        }
        const [, tvl, slope, ...terms] = row.equation;
        const moves = [["TVL", (tvl * 1e6 / api.rules.refTvl) ** slope], ...terms]
          .sort(([, a], [, b]) => Math.abs(b - 1) - Math.abs(a - 1))
          .map(([label, factor]) => {
            const percent = Math.round((factor - 1) * 100);
            return label === "TVL" ? `TVL ×${Number(factor.toPrecision(3))}` :
              `${label} ${percent < 0 ? "−" : percent > 0 ? "+" : ""}${Math.abs(percent)}%`;
          });
        if (!info.movesVisible || info.moves !== `Moves the value vs 1×: ${moves.join(" · ")}`
          || info.biggestMove !== moves[0]) throw new Error(`${name}: incorrect value moves against neutral.`);
        const key = foldCoverage.family[family] ? family : "Other";
        const { hits, n } = foldCoverage.family[key] ?? { hits: 0, n: 0 };
        if (info.familyCoverage !== `${key}: ${hits}/${n} wide family hits`) {
          throw new Error(`${name}: family coverage differs from the held-out family rows.`);
        }
        const [wide, middle] = bandPcts.map(p => boardBySlug.get(slug).implied_value_ranges_usd[p].map(compact).join("–"));
        if (info.valueRange !== `80% range (${bandLabel(foldCoverage)}) ${wide}`
          || info.middleRange !== `50% range (${bandLabel(middleCoverage)}) ${middle}`
          || !info.coverageVisible || info.coverage !== coverage) {
          throw new Error(`${name}: valuation ranges differ from board.json.`);
        }
        if (plan.capital) {
          const extremes = row.ranges[80].map(value => api.priceFarm(plan, plan.capital, { share: value / row.score }));
          const flips = extremes.flatMap(({ verdict }, i) => verdict === plan.verdict ? [] :
            [`flips to ${actionNames[verdict]} at ${i ? "high" : "low"} end`]);
          const expected = `Range-end net ${extremes.map(plan => signedMoney(planNet(plan))).join(" / ")} · `
            + (flips.join(" · ") || "same action at both ends");
          if (info.edgePlans !== expected) throw new Error(`${name}: the valuation range verdict differs from the plan.`);
          if (plan.verdict === "FARM" && extremes[0].verdict === "SKIP") {
            const slippage = plan.quote.slippage / 100;
            const requiredDrop = (2 * displayCost(plan) / plan.q + plan.claimCost - plan.drop * slippage) / (1 - slippage);
            const floor = Math.ceil(score * requiredDrop / plan.drop);
            const meetsFloor = value => planOdds(api.priceFarm(plan, plan.capital, { share: value / score })) * 2 <= plan.q;
            if (info.farmFloor !== `Stays Farm while implied value ≥ ${compact(floor)}`
              || !meetsFloor(floor) || meetsFloor(floor - 1)) {
              throw new Error(`${name}: Farm value floor differs from the break-even quote.`);
            }
          } else if (info.farmFloor) throw new Error(`${name}: unexpected Farm value floor.`);
        }
        const stresses = plan.capital ? Object.values(plan.stress).map((stress, i) =>
          [["2× cost", "Reward share halved"][i], actionNames[stress.verdict], signedMoney(planNet(stress))]) : [];
        if (JSON.stringify(info.stressRows) !== JSON.stringify(stresses)) {
          throw new Error(`${name}: stress rows differ from the snapshot plan.`);
        }
        for (const state of info.quotes) {
          const quote = { ...plan.quote, ...state.overrides };
          const action = api.chooseFarm(plan, quote, state.horizon);
          const result = action.trial ?? action;
          const edited = state.horizon || Object.keys(state.overrides).length;
          const { q, verdict, gas, hold, horizon, capital, drop, claimCost } = result;
          const cost = displayCost(result), pStar = planOdds(result);
          const { chain, tx } = plan;
          const [, poolShare] = / × ([\d.]+)% pool share/.exec(state.reward ?? "") ?? [];
          const reproducesDrop = share => Math.abs(api.rules.depositorShare * readCash(money(plan.grossCap)) * share / 100 - readCash(money(drop))) <= .5;
          const reward = `Reward = ${100 * api.rules.depositorShare}% × ${money(plan.grossCap)} TVL-scaled cap${plan.flagged ? " after issuer factor" : ""} before odds factor × ${poolShare}% pool share (${money(capital)} / (${money(plan.rivalTvl)} rivals + ${money(capital)}), rivals = ${100 * api.rules.tvlShare}% of TVL) ≈ ${money(drop)} · claim & sell ${money(claimCost)}`;
          const half = api.priceFarm(plan, capital, { quote, horizon, q: q / 2 });
          const quotedGas = quote.entryGas !== plan.quote.entryGas || quote.exitGas !== plan.quote.exitGas;
          const gasLabel = quotedGas ? "Quoted gas" : `${tx} tx × ${money(chain.gas)}`;
          const expected = [
            `${oddsTitle(horizon)} ${quoteChance(result)} · Token outcome ${signedMoney(drop - claimCost - cost)}`,
            `No-token outcome ${signedMoney(-cost)}`,
            totalCost(result),
            `${totalTime(result)} · net capital cost at ${rate}%/yr${plan.baseYield ? ` (${carryBasis})` : ""} for ${hold} d`,
            `${threshold(result, pStar)} · ${actionNames[verdict]}`,
            `${action.trial ? "Net before extra cash reward" : "Expected net"} ${signedMoney(planNet(result))} = launch odds × token outcome + (1 − odds) × no-token outcome.`
          ];
          if (!verifyAgeGraph(state.age, row, result)) {
            throw new Error(`${name}: age chart differs from its ${horizon}-day Decision readout: ${JSON.stringify(state.age)}`);
          }
          if (state.checkPass !== "true" || state.decision.join("\n") !== expected.join("\n")
            || state.headline !== actionLine(plan)
            || state.editedAction !== (edited ? `Edited inputs · ${actionLine(action)}` : undefined)
            || state.watchTerms !== (action.trial ? watchTerms(action).join("\n") : undefined)
            || state.conditional !== (action.trial
              ? `Conditional ticket · ${plan.ticketFor(capital)} · ${horizon} d`
              : undefined)
            || !state.pay.includes(`What would make it pay · ${chain.name} · ${horizon} d`)
            || !state.pay.includes(`Test ${needed(pStar, result)}`)
            || !state.pay.includes(`Farm ${needed(pStar == null ? null : 2 * pStar, result)}`)
            || !state.pay.includes(`all-in cost ≤ ${q * (drop - claimCost) < 0 ? "unreachable" : money(q * (drop - claimCost))}`)
            || state.gas !== `${gasLabel} on ${chain.name} = ${money(gas)}`
            || state.reward !== reward || !least(poolShare, 100 * (capital / (plan.rivalTvl + capital)), reproducesDrop)
            || state.halfChance !== `Stress · ${oddsTitle(horizon)} halved to ${quoteChance(half)} · ${signedMoney(planNet(half))} · ${actionNames[half.verdict]}`
            || state.context.join() !== info.quotes[0].context.join()
            || state.context.filter(Boolean).some(text => !text.includes(" · defaults"))) {
            const { age, context, ...readouts } = state;
            throw new Error(`${name}: inconsistent quote at ${horizon} d. ${JSON.stringify({
              readouts, expected, action: actionLine(action), watch: action.trial && watchTerms(action),
              gasLabel, half, ticket: plan.ticketFor(capital), snapshotContext: context.join() === info.quotes[0].context.join()
            })}`);
          }
          const [launch, token] = state.decision[0].match(/[\d.]+%|[+−]?\$[\d,.]+/g);
          const [noToken] = state.decision[1].match(/[+−]?\$[\d,.]+/);
          const [shownNet] = state.decision[5].match(/[+−]?\$[\d,.]+/);
          const [breakEven] = state.decision[4].match(/[\d.]+%/) ?? [];
          const [share, cap, pool, stake, rivals, repeatedStake, rivalPercent, dropShown] = state.reward.match(/[\d.]+%|\$[\d,.]+/g);
          const odds = parseFloat(launch) / 100, tokenNet = readCash(token), noTokenNet = readCash(noToken);
          const recomputedNet = odds * tokenNet + (1 - odds) * noTokenNet;
          const breakEvenNet = parseFloat(breakEven) / 100 * (tokenNet - noTokenNet) + noTokenNet;
          const recomputedDrop = parseFloat(share) / 100 * readCash(cap) * parseFloat(pool) / 100;
          if (stake !== repeatedStake || money(row.tvl_usd * (parseFloat(rivalPercent) / 100)) !== rivals
            || !least(pool.slice(0, -1), 100 * readCash(stake) / (readCash(rivals) + readCash(stake)), reproducesDrop)
            || Math.abs(recomputedNet - readCash(shownNet)) > .5 || (breakEven && Math.abs(breakEvenNet) > .5)
            || Math.abs(recomputedDrop - readCash(dropShown)) > .5) {
            throw new Error(`${name}: displayed quote arithmetic does not reproduce at ${horizon} d.`);
          }
        }
        console.log(`${protocol} · ${info.checks}\n${info.summary}\n${plan.trigger ? info.steps[1] : `${info.steps[0]} · ${info.venue}`}\n${info.decision.join("\n")}`);
      }
      if (name === "calibration") {
        if (JSON.stringify(info.candidateRows) !== JSON.stringify(candidateRows)
          || info.candidateHeading !== "Outer-fold scores") {
          throw new Error("Reference candidate rows differ from the outer tests.");
        }
        if (JSON.stringify(ranges.coverage[50]) !== JSON.stringify(middleCoverage)
          || JSON.stringify(ranges.coverage[80]) !== JSON.stringify(foldCoverage)) {
          throw new Error("Model range coverage differs from the held-out residuals.");
        }
        if (JSON.stringify(info.bandRows) !== JSON.stringify(bandRows)) throw new Error("Range coverage differs from the outer tests.");
        const { notes } = assumptions;
        if (!notes.every(note => info.assumptions?.includes(note))) throw new Error("Missing farm or issuer rules in Assumptions.");
        if (info.assumptionTables.length) {
          throw new Error("Assumptions unexpectedly include a quote table.");
        }
        console.log(info.candidateHeading);
        for (const row of info.candidateRows) console.log(`  ${row.join(" | ")}`);
        console.log("Held-out range coverage:");
        for (const row of info.bandRows) console.log(`  ${row.join(" | ")}`);
      }
      if (name === "upshift" && (info.steps.length < 3
        || !info.tokenDetailVisible
        || info.labels.join() !== "First action,Entry trigger,Verify,Fund,Rehearse,Entry,Monitor,Exit,Claim,Sell"
        || !info.quotes[0]?.age.caption.includes("no launch dates")
        || !info.steps.every(step => /\d+ min/.test(step) && /\$\d/.test(step))
        || !info.steps.some(step => step.includes(upshift.name) && step.includes("KYC, caps and withdrawals"))
        || !info.steps.some(step => step.includes(`${upshift.category}, bottom 10% cutoff`))
        || !info.steps.some(step => step.includes("allocator vault. Hold shares"))
        || !info.gasVisible || info.gas !== gasLine
        || !exits.every(exit => info.steps[info.labels.indexOf("Exit")].includes(exit))
        || JSON.stringify(info.steps) !== JSON.stringify(detailSteps("upshift", upshift.plan))
        || !info.planVisible || !info.quoteVisible || !info.quotePass || !info.peersVisible
        || !info.steps[1].startsWith(`Enter only if ${upshift.plan.trigger.rule}.`)
        || !info.steps[info.labels.indexOf("Rehearse")].includes("deposit and withdraw $80 USDC")
        || !info.steps[info.labels.indexOf("Entry")].startsWith("If entry trigger is met and rehearsal passes")
        || !info.payVisible || !info.pay?.includes(`What would make it pay · ${chain.name} ·`))) {
        const { quotes, ...detail } = info;
        throw new Error(`Upshift detail checks failed: ${JSON.stringify(detail)}`);
      }
      if (name === "3-filtered.jpg" || name === "filtered-1200") {
        const [values, actions, verdicts, nets, plans] = info.compareRows;
        if (!info.compareVisible || info.compareSlugs.join() !== compared.map(row => row.slug).join()
          || info.compareRows.length !== 5 || compared.some(({ rank, plan }, i) => {
            const score = board[rank - 1].implied_value_usd, formatted = `$${score.toLocaleString("en-US")}`, col = i + 1;
            return values[col] !== formatted || actions[col] !== displayUnits(api.firstAction(plan))
              || verdicts[col] !== actionNames[plan.verdict] || nets[col] !== signedMoney(planNet(plan))
              || plans[col] !== displayUnits(`${plan.mins} min hands-on · ${money(displayCost(plan))}`);
          })) throw new Error("The side-by-side comparison differs from the ranked rows.");
        console.log("Compare selection limit, filtering, removal and displayed values pass.");
        if (info.completeRows !== 9 || info.clippedRow || filteredRows.length >= board.length || info.rows.length !== filteredRows.length
          || filteredRows.some(row => !slugs.has(row.slug)) || !info.rankLabel.startsWith(`Rank (of ${board.length})`)
          || info.activeFilters.join() !== `Action: Farm,Min TVL: ${compact(minTvl)}+`
          || info.reset !== `#board?${filteredComparison}`) {
          throw new Error(`${name}: ${info.completeRows} complete filtered rows in view, row 9 ends at ${info.ninthRowBottom}px, table at ${info.tableBottom}px.`);
        }
      }
      if (name === "watchlist-skip" && (!info.rows.length || info.rows.some(row => row[4] !== "Watch" || !row[5]))) {
        throw new Error("The Watch-only rail check did not use the selected watchlist rows.");
      }
      if (name === "ethereum") {
        const expected = rows.filter(row => row.plan.chain.name === "Ethereum");
        const choices = ["", ...new Set(rows.map(row => row.plan.chain.name))].sort();
        if (info.rows.length !== expected.length || expected.some(row => !slugs.has(row.slug))
          || info.routeChains.join() !== choices.join() || info.activeFilters.join() !== "Route chain: Ethereum") {
          throw new Error("The route-chain choices or Ethereum results differ from the priced routes.");
        }
        console.log(info.farmHeading);
      }
    };
    const images = port ? await shootBidi(url, work, port, pages, verify) : await shootCli(output, work, pages, verify);
    mkdirSync(destination, { recursive: true });
    for (const { name, info, bytes, encoder } of images) {
      const dimensions = jpegSize(bytes);
      if (dimensions[0] !== width || dimensions[1] !== info.height) throw new Error("Unexpected screenshot dimensions.");
      writeFileSync(join(destination, name), bytes);
      const content = [info.title, info.count, info.rowCheck, info.first, info.farmHeading, info.summary, info.route, info.defaultHalfOdds, ...info.activeFilters].filter(Boolean).join(" · ");
      console.log(`${name} · ${dimensions.join("×")} · ${bytes.length} bytes · ${encoder} · ${info.checks}\n  ${content}`);
      if (name === "1-board.jpg") for (const row of info.termTables.flat()) console.log(row.join(" | "));
      if (name === "1-board.jpg") console.log(`  ${info.oddsCard}\n  ${info.farmCaption}\n  ${info.completeRows} complete rows in view · DOM ready in ${info.loadMs} ms\n  ${info.firstRowText.join(" | ")}\n  ${info.rows[0][3]}`);
      if (name === "2-detail.jpg") console.log(`  ${info.steps.at(-1)}\n  ${info.farmFloor}\n  ${info.moves}`);
      if (name === "3-filtered.jpg") console.log(`  ${info.completeRows} complete rows in view`);
      if (name === "upshift") console.log(`  ${info.tokenDetail}\n  ${info.equation}\n  ${info.gas}\n  ${exits.join("\n  ")}`);
      if (info.valueRange) console.log(`  ${[info.valueRange, info.familyCoverage, info.edgePlans].filter(Boolean).join(" · ")}
  ${info.quotes[0].age.title} · ${info.quotes[0].age.current} · ${info.quotes[0].age.height}px`);
      if (info.integrity.length) console.log(`  ${info.integrityLines} integrity line · ${info.integrity.join(" · ")}`);
    }
    console.log("Firefox reported no console errors or uncaught exceptions.");
    console.log("Calibration, value equations, board-matched checklist, age chart and family coverage, live quote edits and reset, and filtered rail pass.");
  } finally {
    spawnSync("find", [work, "-mindepth", "1", "-delete"]);
    rmdirSync(work);
  }
}

const [output, destination] = process.argv.slice(2);
if (!output) throw new Error("Usage: node tools/shoot.mjs <build dir> [screenshot dir]");
await shoot(resolve(output), destination ? resolve(destination) : join(resolve(output), "screenshots"));
