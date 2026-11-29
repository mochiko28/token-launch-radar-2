import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier, PLAIN_NAME } from "../vendor/makefun-board.ts";
import api from "../dashboard/model.js";

const KIB = 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const url = /https?:\/\//i;
const remoteImport = /\b(?:(?:import|require)\s*\(\s*|(?:from|import)\s*)["'`]https?:\/\//i;

export function boardChecks(board, { protocols, watchlist }, bytes) {
  const rows = board?.rows ?? board;
  if (!Array.isArray(rows)) return [{ name: "board_file", pass: false }];
  const known = new Set(protocols.map(row => row.slug));
  const slugs = new Set(rows.map(row => row?.slug));
  const value = row => row?.implied_value_usd;
  const results = {
    board_file: bytes <= 8 * KIB * KIB && rows.length >= 100 && rows.length <= 4000
      && slugs.size === rows.length && rows.every(row => {
        const { slug, name, rank, implied_value_usd: amount, farm_steps: steps } = row ?? {};
        return known.has(slug) && /^\S{1,128}$/u.test(slug) && typeof name === "string" && name.trim()
          && Number.isInteger(rank) && rank > 0 && Number.isInteger(amount) && amount > 0 && amount <= 1e14
          && Array.isArray(steps);
      }),
    sorted_by_value: new Set(rows.map(value)).size > 1 && rows.toSorted((a, b) => a?.rank - b?.rank)
      .every((row, i, sorted) => row?.rank === i + 1 && (!i || value(row) <= value(sorted[i - 1]))),
    coverage: watchlist.every(slug => slugs.has(slug)),
    farm_steps: rows.every(row => {
      const steps = row?.farm_steps;
      return Array.isArray(steps) && steps.length >= 3 && steps.length <= 12
        && steps.every(step => typeof step === "string" && /^.{20,600}$/s.test(step.trim()) && /\$\d.*\d+ min/u.test(step));
    })
  };
  return Object.entries(results).map(([name, pass]) => ({ name, pass: Boolean(pass) }));
}

function filesUnder(root, dir = root) {
  const files = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    const label = relative(root, file);
    if (entry.isDirectory() && !entry.name.startsWith(".")) files.push(...filesUnder(root, file));
    else if (entry.isFile() && PLAIN_NAME.test(entry.name)) files.push(file);
    else throw new Error(`${label} is not a permitted file or directory`);
  }
  return files;
}

function namesNetworkAddress(file, source) {
  if (/\.css$/i.test(file)) return url.test(source.replace(/\/\*[\s\S]*?\*\//g, ""));
  if (/\.[cm]?js$/i.test(file)) return remoteImport.test(source);
  const html = source.replace(/<!--[\s\S]*?-->/g, "");
  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (url.test(match[1].replace(/\/\*[\s\S]*?\*\//g, ""))) return true;
  }
  for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    if (remoteImport.test(match[1])) return true;
  }
  const markup = html.replace(/(<(?:style|script)\b[^>]*>)[\s\S]*?(<\/(?:style|script)\s*>)/gi, "$1$2");
  for (const match of markup.matchAll(/<[A-Za-z](?:[^>"']|"[^"]*"|'[^']*')*>/g)) {
    for (const attr of match[0].matchAll(/\s[^\s"'<>/=]+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)) {
      if (url.test(attr[1] ?? attr[2] ?? attr[3])) return true;
    }
  }
  return false;
}

function checkDashboard(root) {
  const folder = join(root, "dashboard");
  if (!lstatSync(folder).isDirectory()) throw new Error("dashboard/ must be a directory");
  const files = filesUnder(folder);
  if (!files.includes(join(folder, "index.html")) || !files.some(f => f.endsWith(".css")) || !files.some(f => f.endsWith(".js"))) {
    throw new Error("dashboard/ requires index.html, a CSS file and a JavaScript file");
  }
  const bytes = files.reduce((sum, file) => sum + lstatSync(file).size, 0);
  if (files.length > 400 || bytes > 4 * KIB * KIB) {
    throw new Error("dashboard/ exceeds the file count or byte limit");
  }
  if (bytes > 64_000) {
    throw new Error("dashboard/ exceeds the 64,000-byte source budget");
  }
  for (const file of files.filter(f => /\.(?:html?|css|[cm]?js)$/i.test(f))) {
    if (namesNetworkAddress(file, decoder.decode(readFileSync(file)))) {
      throw new Error(`${relative(folder, file)} names a network address`);
    }
  }
}

function imageDimensions(bytes) {
  if (bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") {
    if (bytes.length < 45 || bytes.readUInt32BE(8) !== 13 || bytes.toString("ascii", 12, 16) !== "IHDR") return;
    const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
    let hasData = false;
    for (let pos = 33; pos + 12 <= bytes.length;) {
      const size = bytes.readUInt32BE(pos);
      const type = bytes.toString("ascii", pos + 4, pos + 8);
      pos += size + 12;
      if (type === "IDAT" && size > 0) hasData = true;
      if (type === "IEND" && size === 0 && pos === bytes.length && hasData) return [width, height];
    }
  }
  if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return;
  let dimensions;
  for (let pos = 2; pos + 4 <= bytes.length;) {
    if (bytes[pos++] !== 0xff) return;
    while (bytes[pos] === 0xff) pos++;
    const marker = bytes[pos++];
    if (pos + 2 > bytes.length) return;
    const size = bytes.readUInt16BE(pos);
    if (size < 2 || pos + size > bytes.length - 2) return;
    if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker) && size >= 8) {
      dimensions = [bytes.readUInt16BE(pos + 5), bytes.readUInt16BE(pos + 3)];
    }
    if (marker === 0xda) return dimensions;
    pos += size;
  }
}

function checkScreenshots(root) {
  const folder = join(root, "screenshots");
  if (!lstatSync(folder).isDirectory()) throw new Error("screenshots/ must be a directory");
  const files = readdirSync(folder, { withFileTypes: true }).filter(entry => !entry.name.startsWith("."));
  if (files.length < 3 || files.length > 4) throw new Error("screenshots/ must contain three or four images");
  for (const entry of files) {
    const file = join(folder, entry.name);
    if (!entry.isFile() || !PLAIN_NAME.test(entry.name) || lstatSync(file).size > 512 * KIB) {
      throw new Error(`${entry.name} exceeds a name, type or byte limit`);
    }
    const size = imageDimensions(readFileSync(file));
    if (!size || Math.min(...size) < 800 || Math.max(...size) > 1440) {
      throw new Error(`${entry.name} must be a whole PNG or JPEG sized within 800–1440 pixels per side`);
    }
  }
}

function checked(name, run) {
  try {
    run();
    return { name, pass: true };
  } catch (error) {
    return { name, pass: false, detail: error.message };
  }
}

export function assetChecks(output) {
  return [
    checked("dashboard_files", () => checkDashboard(output)),
    checked("screenshots", () => checkScreenshots(output))
  ];
}

function validate(output, snapshot) {
  let fileChecks;
  let actualBoard;
  try {
    const bytes = readFileSync(join(output, "board.json"));
    actualBoard = JSON.parse(decoder.decode(bytes));
    fileChecks = boardChecks(actualBoard, snapshot, bytes.length);
  } catch (error) {
    fileChecks = [{ name: "board_file", pass: false, detail: error.message }];
  }
  const dossierCheck = checked("dossier_matches", () => {
    const actual = readFileSync(join(output, "dossier.json"));
    const rebuilt = Buffer.from(buildDossier(output, { text_max_bytes: 65536 }));
    if (actual.length > 1.5 * KIB * KIB || !actual.equals(rebuilt)) throw new Error("wrong bytes or exceeds 1.5 MiB");
  });
  return { actualBoard, fileChecks, checks: [...assetChecks(output), ...fileChecks, dossierCheck] };
}

function replayChecks(model) {
  const { value, rows, odds, recs } = model;
  const { tests, candidates, headline, form } = value;
  const outer = Object.values(tests).flat();
  const eq = (actual, expected) => JSON.stringify(actual) === JSON.stringify(expected);
  const plans = rows.map(row => row.plan);
  const samples = plans.filter(plan => {
    const { pStar, q, drop } = plan.trial ?? plan;
    return pStar !== null && q > 0 && drop > 0;
  });
  const require = (pass, message) => { if (!pass) throw new Error(message); };
  const rescore = (fold, form, weight, key) => {
    const fit = api.fitOdds(fold.screen, odds.fit.dropped, false, odds.fit.exponential);
    const inputs = fold.inputs.map(([peer, , issuer]) => [peer, api.oddsAt(fit, peer), issuer]);
    const replay = { inputs, rows: inputs.map(() => ({})) };
    api.rescore(replay, api.fitCap(fold.train, form), weight, key);
    return replay.rows.every((row, i) => Number.isFinite(row[key]) && row[key] === fold.rows[i][key]);
  };
  return [
    checked("outer_candidate_replay", () => {
      require(form === (api.pickForm(candidates) ?? "current")
        && eq(candidates, api.scoresFor(tests, Object.keys(candidates))), "reference scores differ");
    }),
    checked("training_only_headline", () => {
      require(eq(headline, api.confirmed(tests)), "headline differs from paired baseline");
      for (const [scheme, folds] of Object.entries(tests)) for (const fold of folds) {
        const { choice, train, inputs, eligible } = fold;
        const { current, direct, pooled, flat } = choice.scores;
        const mix = api.bestMix(choice.scores, "pooled");
        const selected = api.pickForm({ current, direct, pooled, flat, shrink: choice.scores[mix] }) ?? "current";
        const isTraining = p => inputs.every(([held]) => p.slug !== held.slug
          && (scheme === "walk" ? p.date !== null && p.date < held.date : p.family !== held.family));
        require(train.every(isTraining) && eligible.every(isTraining)
          && choice.form === selected && choice.weight === api.mixFor(selected, mix)
          && rescore(fold, selected, choice.weight, "confirmed"),
        "outer fold selection, training rows or baseline differ");
      }
    }),
    checked("held_out_odds_replay", () => {
      const splits = api.oddsSplits(recs.filter(api.screened));
      function replay(folds, dropped = [], baseline = false, exponential = false) {
        const predictions = folds.flatMap(([train, test]) => {
          const fit = api.fitOdds(train, dropped, baseline, exponential);
          if (baseline) require(eq(fit.features, ["tvl"]), "TVL baseline uses another feature");
          return test.map(peer => [peer.recorded, api.oddsAt(fit, peer)]);
        });
        const positives = predictions.filter(([recorded]) => recorded);
        const negatives = predictions.filter(([recorded]) => !recorded);
        const comparisons = positives.length * negatives.length;
        const wins = positives.reduce((total, [, high]) => total + negatives.reduce((score, [, low]) =>
          score + (high > low ? 1 : high === low ? .5 : 0), 0), 0);
        const n = predictions.length;
        return { auc: comparisons ? wins / comparisons : null,
          brier: n ? predictions.reduce((sum, [actual, predicted]) => sum + (actual - predicted) ** 2, 0) / n : null,
          n };
      }
      for (const [split, folds] of Object.entries(splits)) {
        const selected = replay(folds, odds.fit.dropped, false, odds.fit.exponential);
        const { miss, ...validation } = odds.validation[split];
        require(eq(validation, { ...selected, tvl: replay(folds, [], true).auc }), `${split}: odds metrics differ`);
      }
      let dropped = [], exponential = false, includedHeadline;
      const lower = (a, b) => a != null && b != null && a < b;
      for (const [term, label] of Object.entries(api.oddsTerms)) {
        const { with: included, without, decision } = odds.comparisons[term];
        const omitted = term === "age" ? dropped : [...dropped, term];
        const constant = exponential || term === "age";
        includedHeadline ??= api.testValue(model.calibration, recs, dropped, exponential).headline;
        const omittedHeadline = api.testValue(model.calibration, recs, omitted, constant).headline;
        const oddsPasses = [], missPasses = [];
        for (const split of ["walk", "family"]) {
          const a = replay(splits[split], dropped, false, exponential);
          const b = replay(splits[split], omitted, false, constant);
          const withMiss = includedHeadline[split].miss, withoutMiss = omittedHeadline[split].miss;
          require(eq(included[split], { ...a, miss: withMiss }) && eq(without[split], { ...b, miss: withoutMiss }),
            `${label}: ${split} ablation metrics differ`);
          oddsPasses.push(lower(b.auc, a.auc) || lower(a.brier, b.brier));
          missPasses.push(lower(withMiss, withoutMiss));
        }
        const reasons = [];
        if (oddsPasses.every(Boolean)) reasons.push("passes odds date+family");
        if (missPasses.every(Boolean)) reasons.push("lowers value miss date+family");
        require(decision === (reasons.length ? `kept · ${reasons.join(" · ")}` : "dropped"),
          `${label}: decision differs`);
        if (!reasons.length) {
          dropped = omitted;
          exponential = constant;
          includedHeadline = omittedHeadline;
        }
      }
      require(eq(odds.fit.dropped, dropped) && odds.fit.exponential === exponential
        && eq(headline, includedHeadline), "Shipped terms or value headline differ");
    }),
    checked("shipped_band_replay", () => {
      for (const fold of outer) {
        const train = new Set(fold.train);
        const { form, weight } = fold.choice;
        require(fold.inner.every(f => f.train.every(p => train.has(p)) && f.inputs.every(([p]) => train.has(p)))
          && fold.inner.every(f => rescore(f, form, weight, "shipped"))
          && eq(fold.bounds, api.bandsFor(fold.inner)), "band residuals or training boundaries differ");
      }
    }),
    checked("watch_conditional_entry", () => {
      require(plans.filter(p => p.verdict === "SKIP").every(p =>
        p.steps.slice(2).every(([label, body]) => label === "Sale assumption"
          ? body.startsWith("If eligible, sell at the assumed circulating cap.")
          : /^If (entry trigger is met|position )/.test(body))),
        "Watch checklist enables entry before the trigger");
    }),
    checked("hands_on_total_replay", () => {
      const { weeklyMins } = api.rules;
      const quotes = plans.flatMap(p => [p.trial ?? p, ...Object.values(p.stress).filter(s => s.capital)]);
      require(quotes.every(p => p.mins === p.prepMins + p.exitMins + p.checkMins
        && p.checkMins === Math.floor(p.horizon / 7) * weeklyMins), "hands-on total differs from checklist time");
    }),
    checked("capital_cost_replay", () => {
      const { riskFreeRate, year, stressCost } = api.rules;
      for (const { family, plan } of rows) {
        const { capital, horizon } = plan.trial ?? plan;
        const quote = { ...plan.quote, lockup: horizon + 20, delay: 5 };
        const priced = api.priceFarm(plan, capital, { horizon, quote, cost: stressCost });
        const netRate = ["Vault", "Lending", "Staking", "RWA"].includes(family) ? 0.01 : 0.04;
        require(Math.abs(riskFreeRate - plan.baseYield - netRate) < 1e-8, `${family}: unexpected net capital rate`);
        const carry = capital * netRate * (horizon + 25) / year * stressCost;
        require(Math.abs(priced.carry - carry) < 1e-8, "Net capital cost differs for delayed exit under stress");
      }
    }),
    checked("watch_trigger_replay", () => {
      for (const plan of plans.filter(p => p.verdict === "SKIP")) {
        const { apr, rule } = plan.trigger;
        const { capital, horizon, net } = plan.trial;
        const cashReward = capital * horizon / api.rules.year * apr / 100;
        require(plan.steps[1][1].includes(rule) && rule.includes(api.aprLabel(apr))
          && net < 0 && Math.abs(api.priceFarm(plan, capital, { horizon }).net + cashReward) < 1e-8
          && api.aprCeil(apr) >= apr, "Watch trigger differs from break-even APR");
      }
    }),
    checked("break_even_replay", () => {
      require(samples.length >= 3, "too few plans with break-even samples");
      for (const i of [0, Math.floor(samples.length / 2), -1]) {
        const plan = samples.at(i), p = plan.trial ?? plan;
        const [{ odds: q, drop }] = api.targets(p, plan.quote).targets;
        const share = drop !== null && p.drop ? drop / p.drop : null;
        require([{ q }, { share }].every(s => Math.abs(api.priceFarm(plan, p.capital, { horizon: p.horizon, ...s }).net) <= .01),
          "break-even outcome differs from quoted inputs");
      }
    })
  ];
}

function report(output, input) {
  const snapshot = JSON.parse(decoder.decode(readFileSync(input)));
  const { actualBoard, fileChecks, checks } = validate(output, snapshot);
  for (const { name, pass, detail } of checks) console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  if (checks.some(check => !check.pass)) {
    process.exitCode = 1;
    return;
  }

  const model = api.buildModel(snapshot);
  const actualRows = Array.isArray(actualBoard) ? actualBoard : actualBoard.rows;
  const self = [...fileChecks, ...api.selfChecks(model, snapshot, api.digest(actualRows))];
  const passed = self.filter(check => check.pass).length;
  console.log(`${passed}/${self.length} model self-checks pass (including board digest)`);
  const { traded, recorded, setAside, ranked, watchCovered, watchTotal, total } = model.counts;
  const valueFit = model.calibration.length;
  const oddsFit = model.recs.filter(p => !p.product).length;
  console.log(`${traded} traded with cap + ${recorded} token recorded without cap + ${setAside} set aside + ${ranked} pre-token ranked = ${total} | watchlist ${watchCovered}/${watchTotal}`);
  const replay = replayChecks(model);
  for (const { name, pass, detail } of replay) console.log(`${pass ? "PASS" : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
  const { fit, headline, tests, ranges, candidates } = model.value;
  const curve = fit.coefs.map(coefficient => coefficient.toFixed(6)).join(", ");
  console.log(`Log market-cap fit (${valueFit} tokens, TVL divided by $100M): ${curve}`);
  const show = miss => miss == null ? "unavailable" : `${miss.toFixed(3)}x`;
  console.table(Object.entries(candidates).map(([key, { walk, family, pooled }]) => ({
    form: api.forms[key] ?? "Flat ratio", walk: show(walk), family: show(family), pooled: show(pooled)
  })));
  console.log(`Ranked equation factors: TVL × growth × ${fit.age ? "age" : "odds factor"}`);
  console.log("Form and weight chosen inside each training fold");
  for (const [key, label] of [["walk", "Walk-forward"], ["family", "Leave-one-family-out"]]) {
    const { miss, flat, n } = headline[key];
    const outcome = miss !== null && miss >= flat ? " · Flat ratio ties or wins." : "";
    console.log(`${label} median miss ${show(miss)} vs ${show(flat)} flat (n=${n} across ${tests[key].length} folds)${outcome}`);
  }
  const metrics = (included, without) => ["auc", "brier", "miss"].map(metric =>
    [included, without].map(result => metric === "miss" ? show(result.miss) : result[metric]?.toFixed(5) ?? "—")
      .join(" → ")).join(" · ");
  console.log("Term ablations · AUC / Brier / median miss · with → without");
  console.table(Object.entries(model.odds.comparisons).map(([term, { with: included, without, decision }]) => ({
    term: api.oddsTerms[term], date: metrics(included.walk, without.walk),
    family: metrics(included.family, without.family), decision
  })));
  for (const band of [80, 50]) {
    const coverage = ranges.coverage[band];
    console.log(`${band === 80 ? "Wide" : "Middle"} band held-out coverage`);
    console.table(Object.keys(coverage.family).map(family => ({
      group: family, ...Object.fromEntries(Object.entries(coverage).map(([scheme, groups]) => {
        const { hits, n } = groups[family] ?? {};
        return [scheme, n ? `${(100 * hits / n).toFixed(0)}% (${hits}/${n})` : "unavailable"];
      }))
    })));
  }
  const oddsMetric = value => value?.toFixed(3) ?? "unavailable";
  for (const [key, label] of [["loo", "Leave-one-out"], ["walk", "Walk-forward"], ["family", "Leave-one-family-out"]]) {
    const { auc, tvl, brier, n } = model.odds.validation[key];
    console.log(`${label} token-screen AUC ${oddsMetric(auc)}, TVL AUC ${oddsMetric(tvl)}, Brier ${oddsMetric(brier)} (n=${n} of ${oddsFit})`);
  }
  console.log(model.assumptions.timing);
  console.log(api.actionCounts(model.verdicts));
  for (const [scenario, { all, farm }] of Object.entries(model.stress)) {
    console.log(`${scenario}, all rows (base FARM): ${Object.entries(all).map(([verdict, count]) => `${verdict} ${count} (${farm[verdict]})`).join(" | ")}`);
  }
  console.table(model.rows.slice(0, 10).map(p => ({
    name: p.name, value_usd: p.score, token_odds: p.tokenOdds.toFixed(4), verdict: p.plan.verdict
  })));
  if (passed !== self.length || replay.some(check => !check.pass)) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [, , output = process.env.MAKEFUN_OUTPUT_DIR || "/output", input = "/input/snapshot.json"] = process.argv;
  report(output, input);
}
