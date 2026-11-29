import { cpSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDossier } from "./vendor/makefun-board.ts";
import routeOverrides from "./farm-routes.js";
import modelApi from "./dashboard/model.js";
import { assetChecks, boardChecks } from "./tools/check-board.mjs";

function options(args: string[]) {
  let input = "/input/snapshot.json";
  let output = process.env.MAKEFUN_OUTPUT_DIR || "/output";
  for (let i = 0; i < args.length; i += 2) {
    const [key, value] = args.slice(i, i + 2);
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${key}`);
    if (key === "--input") input = value;
    else if (key === "--output") output = value;
    else throw new Error(`Unknown option ${key}`);
  }
  return { input, output };
}

function run() {
  const { input, output } = options(process.argv.slice(2));
  const inputFile = statSync(input).isDirectory() ? join(input, "snapshot.json") : input;
  const snapshot = readSnapshot(inputFile);
  const model = modelApi.buildModel(snapshot);
  const boardText = JSON.stringify(model.board, null, 2) + "\n";
  const exported = JSON.parse(boardText);
  const boardDigest = modelApi.digest(exported.rows);
  const boardBytes = Buffer.byteLength(boardText);
  const fileChecks = boardChecks(exported, snapshot, boardBytes);
  requirePass(fileChecks, "Board gate");
  requirePass(modelApi.selfChecks(model, snapshot, boardDigest), "Model checks");
  mkdirSync(output, { recursive: true });
  for (const dir of ["dashboard", "screenshots"]) {
    cpSync(join(import.meta.dirname, dir), join(output, dir), { recursive: true });
  }
  compactDashboard(join(output, "dashboard"));
  requirePass(assetChecks(output), "Asset gate");
  const dossier = buildDossier(output, { text_max_bytes: 65536 });
  if (dossier.byteLength > 1.5 * 1024 * 1024) throw new Error("Dossier exceeds the gate's 1.5 MiB limit.");
  const dossierText = JSON.parse(new TextDecoder().decode(dossier)).text;
  if (/^\[Cut at 65536 bytes:/m.test(dossierText)) throw new Error("Dashboard source exceeds the dossier text budget.");
  const data = JSON.stringify({ snapshot, boardDigest, boardBytes, routeOverrides });
  writeFileSync(join(output, "board.json"), boardText);
  writeFileSync(join(output, "data.js"), `globalThis.LaunchRadarData = ${data};\n`);
  writeFileSync(join(output, "dossier.json"), dossier);
  console.log(`Wrote ${model.counts.ranked} ranked rows with board digest ${boardDigest}.`);
}

function compactDashboard(dir: string) {
  const write = (file: string, format: (source: string) => string) => {
    const path = join(dir, file);
    writeFileSync(path, format(readFileSync(path, "utf8")));
  };
  write("model.js", source => source
    .replace('typeof module==="object"?require("../farm-routes.js"):', "")
    // The CLI replays calibration with intermediates that the dashboard never reads.
    .replace(/^\s*fold\.choice=\{form,weight,scores\}$/m, "")
    .replace("return{train,eligible:pool,screen,", "return{train,eligible:pool,")
    .replace("features,baseline,exponential,dropped},inputs", "features,baseline,exponential},inputs")
    .replace(/^\s*if\(untie\) comparisons\[term\]\.beta=next\.fit\.coefs\[2\]$/m, "")
    .replace(",n:rows.length}", "}")
    .replace(")/n:null,n}", ")/n:null}")
    .replace("{apr,review,rule:", "{review,rule:")
    .replace(",steps,exits,tx,stress}", ",steps,tx,stress}")
    .replace(/^if\(typeof module==="object"\) module\.exports=[\s\S]*$/m, ""));
  // These model identifiers are private to the generated browser scripts.
  const browserNames: Record<string, string> = {
    rangeCoverage: "$rc", depositorShare: "$ds",
    firstAction: "$fa", riskFreeRate: "$rf", fundWait: "$bm",
    claimCost: "$cc", baseYield: "$by", exitMins: "$em", checkMins: "$cm",
    prepMins: "$pm", actionTerms: "$at", grossCap: "$gc", rivalTvl: "$rt",
    displayOdds: "$do", breakEvenOdds: "$bo",
    displayNet: "$dn", displayCost: "$dc", perHour: "$ph",
    watchApr: "$wa", costParts: "$cp", cheapestTest: "$ct",
    hourlyUsd: "$hu", watchNext: "$wn", planLine: "$pl", targets: "$tg",
    oddsPlacebo: "$op", launchCap: "$lc", detailRange: "$dr",
    valueAge: "$va", rankCount: "$rn", familyKey: "$fk", exitTvlShare: "$es",
    rawSize: "$rs", stressIds: "$si", claimMins: "$cj",
    farmRatio: "$fr", reviewLine: "$rl", compactUsd: "$cu", stepFee: "$sf",
    weeklyMins: "$wm", baseYieldFor: "$bf",
    rangeSummary: "$ry", bySlug: "$bs", tvlBrier: "$tb", netTitle: "$nt",
    planSmall: "$ps", oddsTitle: "$ht", testNames: "$tn", excludedCap: "$ec",
    hashParts: "$hp", topFarm: "$tf", chainQuotes: "$cq", tokenGroups: "$tk",
    oddsTerms: "$om", testFolds: "$ts", netUsd: "$nu", oddsIndex: "$oi",
    checkDays: "$cd", refTvl: "$tv", chooseForm: "$fo", verifyCost: "$vc",
    compareURL: "$cl", isFarm: "$if", liquidFlag: "$lf", rowFailure: "$ff",
    reviewDate: "$rd", chanceAt: "$ca", verifyMinutes: "$vm", plansOf: "$po",
    maxCost: "$mc", formKeys: "$fs", testUsd: "$tu", tvlShare: "$vs",
    entryMin: "$ei", readURL: "$ru", nameRule: "$nr",
    allFolds: "$af", byFamily: "$fy", tokenKey: "$ky", cashApr: "$ap",
    rowLink: "$lk", bandClass: "$bc", watchCovered: "$wc",
    oddsShape: "$os", termGroup: "$gr", valueInputs: "$vi",
    tiedGrowth: "$ut", growthSlope: "$gs", comparisons: "$tc",
    nextCache: "$nc", placeboLabel: "$pb",
    oddsPairs: "$ob", oddsControl: "$oc", oddsOnly: "$oo", oddsPass: "$ov",
    betterBrier: "$bb", termNames: "$tm", claimTime: "$ctm",
    brierDelta: "$bd", aucDelta: "$ac", breakEven: "$be", poolShare: "$psh",
    watchText: "$wt", missTitle: "$mt", laneLinks: "$ll", firstFarm: "$fi",
    scoresFor: "$sfm", innerMiss: "$im", byGrade: "$bg", factRow: "$fw",
    ageDays: "$ad", tokenOdds: "$to", verdicts: "$vd", rankBy: "$rb",
    sizeResults: "$sz", planRow: "$pr", termNote: "$te",
    dateOddsNote: "$od", byText: "$bt", oddsAge: "$da", exponential: "$ex",
    issuerFactor: "$ir", issuerLabel: "$il", baseMins: "$mb", fundCost: "$fc",
    txPerStep: "$tp", capForms: "$cfm", capBase: "$cb", response: "$rp",
    ageMul: "$am", screened: "$sr", watchN: "$wN", bestMix: "$bx",
    pickForm: "$pk", confirmed: "$cn", bandFor: "$bf2", coverageFor: "$cv",
    tokenLine: "$tl", detailCheck: "$dck", rowCheck: "$rk", entryCost: "$enc",
    monitorCost: "$moc", probeCost: "$pbc", exitCost: "$exc", claimTx: "$ctx",
    byLane: "$bl", valueTerms: "$vts", oddsChoices: "$ocs", oddsWarmup: "$ow",
    capWarmup: "$cw", capFor: "$cpf", isLiquid: "$liq", valueMoves: "$vms",
    missOf: "$mo", hashOk: "$ho", boardRows: "$br", boardChecks: "$bck",
    selfLine: "$sl", byReason: "$brs", aprLabel: "$al",
    aprCeil: "$ae", byTest: "$bt2", laneOf: "$lo2", stressRows: "$str",
    exitCut: "$xc", txGas: "$xg", gasLabel: "$gsl",
    matrix: "$mx", offsets: "$ofs", noToken: "$no", tokenNet: "$tnet",
    quoteNumbers: "$qn", quotePct: "$qp", readMoney: "$rm", metricDelta: "$md",
    oddsSplits: "$osp", countBy: "$cby", bandsFor: "$bdf", stressNet: "$snt",
    firstWord: "$fw1", oddsAt: "$oa",
    farmFloor: "$ff1", fallbackAge: "$fa1", stressShare: "$ss", testMinutes: "$tm1",
    categoryGap: "$cg", slugSet: "$ss1", tallyOf: "$tof",
    handsOn: "$hon", familyOf: "$fyo", hasToken: "$htk", moneyFmt: "$mf",
    flagsFor: "$ffo", logAge: "$la", probeGas: "$pg", costLine: "$col",
    aprBasis: "$ab", stressCost: "$sco", oddsGrowth: "$og", watchTotal: "$wto",
    drawTokens: "$dto", oddsRidge: "$ori", routeMins: "$rmi", peerCount: "$pec",
    familyGap: "$fg", hasCap: "$hca", usesAge: "$ua", rowsOf: "$ro",
    mixFor: "$mif", fitFold: "$ffi", ownGrowth: "$owg", aucTest: "$act",
    oddsFor: "$ofo", betterAuc: "$bac", byNet: "$bn", ticketFor: "$tif",
    edgePlans: "$epl", capFit: "$cft", allPass: "$ap1", bandNames: "$bdn",
    briefRole: "$bfr", optName: "$opn", nextDir: "$ndi", bandTable: "$bta",
    idPrefix: "$idp", missPass: "$mip", routeFor: "$rfo",
    timeLine: "$til", venueFor: "$vfo", rankPage: "$rpa",
    scoreEq: "$seq", oddsTvl: "$otv", peersOf: "$peo", noFee: "$nf",
    slugOf: "$slo", medAge: "$mag", covPct: "$cvp", logMin: "$lm",
    logSpan: "$ls", rankRow: "$rkr",
    picked: "$pd", placebo: "$p0", config: "$k0",
    hazard: "$hz", features: "$fts", headline: "$hdl", validation: "$vdn",
    candidates: "$cds", variants: "$vrs", weights: "$wts", horizons: "$hrs",
    tolerance: "$tol", baseline: "$bsl", prep: "$pp", cache: "$cch",
    coefs: "$cs", scored: "$scd",
    trial: "$t0", chances: "$c0", prices: "$p1", errors: "$e0",
    columns: "$c1", stages: "$s0", splits: "$s1", payoff: "$p2",
    stamp: "$s2", folds: "$f0", included: "$i0",
    excluded: "$e1", brier: "$b0",
  };
  const browserIdentifiers = new RegExp(`\\b(${Object.keys(browserNames).join("|")})\\b`, "g");
  // Share frequent member names without renaming browser APIs or functions.
  const members = "length map every filter includes textContent toFixed reduce flatMap slice replace join toLocaleString sort querySelector getBoundingClientRect split nextElementSibling innerHTML toLowerCase".split(" ");
  const memberKeys = Object.fromEntries(members.map((name, i) => [name, "$" + i.toString(36)]));
  const browserMembers = new RegExp(`(\\??)\\.(${members.join("|")})\\b`, "g");
  // Top-level function declarations end at an unindented brace.
  // Keep other statement boundaries and the unindented template data intact.
  for (const file of ["app.js", "model.js"]) write(file, source => source
    .replace(browserIdentifiers, name => browserNames[name])
    .replace(browserMembers, (_, optional, name) => (optional ? "?." : "") + `[${memberKeys[name]}]`)
    .replace(/^\t*\/\/[^\n]*\n/gm, "")
    .replace(/(^function [^\n]+\{\n[\s\S]*?^})\n/gm, "$1")
    .replace(/(?<=[>}])\n(?=<|\$\{)/g, "")
    .replace(/(?<=[({[;]|=>)\n\t+|\n\t*(?=[\]})])/g, "")
    .replace(/(?<=,)\n\t+/g, "")
    .replace(/(?<=[?:])\n\t+|\n\t+(?=&&|\|\||\.(?:map|sort|filter)\()/g, "")
    .replace(/^\t+|\n(?=\n)/gm, "")
    .replace(/\b(const|let|return) (?=[{\[(`"!])/g, "$1")
    .replace(/\) (?=(?:return|throw|break)\b|[\w$]+[.\[(=])/g, ")").trimEnd());
  write("model.js", source => source.replace('"use strict";', '"use strict";const '+
    members.map(name => `${memberKeys[name]}="${name}"`).join(",")+";"));
  write("style.css", source => source
    .replace(/^\s*\/\*[^\n]*\*\/\n/gm, "")
    .replace(/(?<=[{};])\n\t*(?=\S)|\n(?=})/g, "").trimEnd());
  write("index.html", source => source.replace(/(?<=>)\n(?=<)/g, "").trimEnd());
}

function readSnapshot(file: string) {
  const snapshot = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(file)));
  if (!snapshot || !Number.isFinite(Date.parse(snapshot.as_of)) || !Array.isArray(snapshot.protocols) || !Array.isArray(snapshot.watchlist)) {
    throw new Error("Snapshot must contain as_of, protocols and watchlist.");
  }
  const slugs = new Set<string>();
  for (const p of snapshot.protocols) {
    if (!p || typeof p.slug !== "string" || !/^\S{1,128}$/u.test(p.slug) || typeof p.name !== "string" || !p.name.trim()
      || !Number.isFinite(p.tvl_usd) || p.tvl_usd <= 0 || !Array.isArray(p.chains) || !p.chains.length
      || p.chains.some((chain: unknown) => typeof chain !== "string" || !chain.trim())
      || (p.change_7d != null && !Number.isFinite(p.change_7d))
      || (p.mcap_usd != null && !Number.isFinite(p.mcap_usd))) {
      throw new Error(`Invalid protocol record: ${p?.slug ?? "(missing slug)"}.`);
    }
    if (slugs.has(p.slug)) throw new Error(`Duplicate protocol slug: ${p.slug}.`);
    slugs.add(p.slug);
  }
  if (new Set(snapshot.watchlist).size !== snapshot.watchlist.length || snapshot.watchlist.some((slug: string) => !slugs.has(slug))) {
    throw new Error("Watchlist slugs must be known and unique.");
  }
  return snapshot;
}

function requirePass(checks: { name: string; pass: boolean; detail?: string }[], context: string) {
  const failures = checks.filter(check => !check.pass).map(check => check.detail ? `${check.name} (${check.detail})` : check.name);
  if (failures.length) throw new Error(`${context} failed: ${failures.join(", ")}`);
}

try {
  run();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
