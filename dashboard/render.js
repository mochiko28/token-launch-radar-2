(function () {
'use strict';
const R = window.RadarModel, S = window.SNAPSHOT, app = document.getElementById('app');
if (!R || !S || !window.TABLES || !window.calibrate) { app.textContent = 'Run main.ts to build the dashboard.'; return; }

R.use(window.TABLES);
const radar = R.build(S, window.calibrate(S)), fit = radar.fit, M = radar.model, rows = radar.rows;
const { usd, mins, capitalUsd } = R;
const FAM = Object.fromEntries(R.FAMILIES), bySlug = Object.create(null);
for (const r of rows) bySlug[r.p.slug] = r;
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const pct = (x, d = 1) => x == null ? 'n/a' : (x > 0 ? '+' : '') + x.toFixed(d).replace('-', '−') + '%';
const pc = (x, places = 0) => (x * 100).toFixed(places) + '%';
const band = v => usd(v.low) + '–' + usd(v.high);
const mult = x => '×' + x.toFixed(x >= 10 ? 1 : x >= 1 ? 2 : 3);
const days = d => d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd';
const famChip = f => `<span class="fam f-${f}"><i></i>${esc(FAM[f])}</span>`;
const anchor = (patch, label) => `<a href="${link(patch)}">${label}</a>`;
const protocol = r => anchor({ p: r.p.slug }, esc(r.p.name));
const verdictTag = (v) => `<span class="verdict v-${v}">${v}</span>`;
const amount = x => `<b>${x}</b>`;
const note = x => `<p class="note">${x}</p>`;
const heading = (title, sub) => `<h2>${title}<span>${sub}</span></h2>`;
const maxImplied = rows[0].v.implied;

const scopes = { all: 'All', watch: 'Watchlist', outside: 'Outside it', early: 'Below $50M', stable: 'Stable top 20' };
const verdicts = { '': 'Any', farm: 'Farm', marginal: 'Marginal', skip: 'Skip' };
const scenarios = ['Bear', 'Base', 'Bull'];
const deposits = ['', 1000, 5000, 10000, 25000, 100000, 250000];
const hours = [0, 10, 25, 50, 100], budgets = [10000, 25000, 50000, 100000, 250000, 1000000];
const CLEAR = { q: '', fam: '', chain: '', scope: 'all', verdict: '', dep: '' };
const DEF = { ...CLEAR, view: 'board', sort: 'rank', dir: 'asc', p: '', vs: '', bud: '25000', hr: String(M.hour_usd) };
const allowed = { view: ['board', 'model', 'aside', 'trading'], scope: Object.keys(scopes),
 verdict: Object.keys(verdicts), dir: ['asc', 'desc'], dep: deposits, hr: hours, bud: budgets };
const HOURS = 8;
function readHash() {
 const st = { ...DEF };
 for (const [k, v] of new URLSearchParams(location.hash.slice(1)))
  if (Object.hasOwn(DEF, k) && (!allowed[k] || allowed[k].some(x => String(x) === v))) st[k] = v;
 if (!Object.hasOwn(KEYS, st.sort)) st.sort = 'rank';
 return st;
}
let state;
function link(patch) {
 const st = { ...state, ...('p' in patch ? { vs: '' } : {}), ...patch };
 const params = new URLSearchParams();
 for (const k in DEF) if (st[k] !== DEF[k]) params.set(k, st[k]);
 return '#' + params;
}
function go(patch) { location.hash = link(patch); }
const field = (label, html, tag = 'label') => `<${tag} class="field"><span>${label}</span>${html}</${tag}>`;
const select = (key, label, opts, format) => field(label, `<select id="${key}">${opts.map(v =>
 `<option value="${esc(v)}"${String(v) === state[key] ? ' selected' : ''}>${esc(format(v))}</option>`).join('')}</select>`);
const deposit = () => select('dep', 'Deposit', deposits, d => d ? usd(d) : 'Auto: least that pays');

const KEYS = {
 rank: r => r.rank, name: r => r.p.name.toLowerCase(), tvl: r => r.p.tvl_usd, g: r => r.p.change_7d,
 age: r => r.v.age_used, value: r => r.v.implied, odds: r => r.v.time_factor, apr: r => r.v.apr, plan: r => r.plan.drop / r.plan.all_in
};
function filtered(st) {
 const q = st.q.trim().toLowerCase(), fams = st.fam.split(',');
 const shown = rows.filter(r =>
  (!q || (r.p.name + ' ' + r.p.slug + ' ' + (r.p.category || '') + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)) &&
  (!st.fam || fams.includes(r.v.family)) &&
  (!st.chain || r.p.chains.includes(st.chain)) &&
  ({ all: true, watch: r.watch, outside: !r.watch, stable: r.stable, early: r.below })[st.scope] &&
  (!st.verdict || r.plan.verdict === st.verdict));
 const key = KEYS[st.sort], sign = st.dir === 'desc' ? -1 : 1;
 return shown.sort((a, b) => { const x = key(a), y = key(b); if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank; return (x < y ? -1 : x > y ? 1 : 0) * sign || a.rank - b.rank; });
}

const cash = x => '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sg = x => (x < 0 ? '−' : '+') + cash(x), p2 = x => pc(x, 2);
const breakEven = ({ break_even: cap }) => cap ? capitalUsd(cap) : 'none ≤$1M';
const capital = x => x ? usd(x) : 'over $1M';
const FIELDS = [
 ['Rank', r => r.rank], ['Protocol', r => r.p.name], ['Family', r => FAM[r.v.family]],
 ['TVL', r => r.p.tvl_usd, 0, usd], ['7-day change %', r => r.p.change_7d, 0, pct],
 ['Days tracked', r => r.v.age_used], ['Value if launched', r => r.v.fitted, 1, usd],
 ['Token-record score', r => +r.v.time_factor.toFixed(3), 1, pc],
 ['Implied value', r => r.v.implied, 1, usd], ['50% band', r => band(r.v)],
 ['Drop APR', r => +r.v.apr.toFixed(4), 1, p2], ['Verdict', r => r.plan.verdict],
 ['Capital', r => r.plan.stake, -1, usd], ['Gas & fees', r => +r.plan.cost.toFixed(2), -1, usd],
 ['Hours', r => +(r.plan.minutes / 60).toFixed(1), -1], ['Modeled drop', r => +r.plan.drop.toFixed(2), 1, usd],
 ['Net if it launches', r => +r.plan.net.toFixed(2), 1, sg], ['Verdict at 3x gas', r => r.plan.fees[1][3]],
 ['Stress loss', r => +r.plan.stress_usd.toFixed(2), -1, usd],
 ['Break-even capital', r => r.plan.break_even || '', -1, capital],
 ['Capital for ×2', r => r.plan.pay_cap || '', -1, capital]
];
function csv(shown) {
 const header = FIELDS.map(([label]) => label);
 const lines = shown.map(r => FIELDS.map(([, f]) => {
  const x = f(r);
  return typeof x === 'string' ? '"' + x.replaceAll('"', '""') + '"' : x;
 }).join(','));
 return 'data:text/csv;charset=utf-8,' + encodeURIComponent([header, ...lines].join('\n'));
}
function compare(a, b) {
 const fields = FIELDS.slice(2).map(([label, f, dir, fmt = String]) => {
  const x = f(a), y = f(b), delta = x === '' || y === '' ? 0 : (x - y) * dir;
  return [label, delta > 0 ? `<b>${fmt(x)}</b>` : fmt(x), delta < 0 ? `<b>${fmt(y)}</b>` : fmt(y)];
 });
 return `<a class="back" href="${link({ vs: '' })}">← ${esc(a.p.name)}</a>
  <div class="tablewrap">${tbl('board cmp', ['Field', '#' + esc(a.p.name), '#' + esc(b.p.name)], fields)}</div>`;
}
function chart(shown) {
 const W = 470, H = 300, L = 40, B = 274, T = 10, R = 460;
 const on = new Set(shown);
 const X = d => L + (R - L) * Math.sqrt(Math.min(d, 2400) / 2400);
 const Y = a => T + (B - T) * Math.log(2 / Math.min(2, Math.max(0.001, a))) / Math.log(2000);
 const line = (x, y, x2, y2) => `<line class="grid" x1="${x}" y1="${y}" x2="${x2}" y2="${y2}"/>`;
 const text = (x, y, label, align = 'start', cls = 'ax') =>
  `<text class="${cls}" x="${x}" y="${y}" text-anchor="${align}">${label}</text>`;
 const dot = (x, y, v, cls, title = '') =>
  `<circle class="dot f-${cls}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.8 + 6.5 * Math.sqrt(v / maxImplied)).toFixed(1)}">${title}</circle>`;
 let g = '';
 for (const [d, l] of [[30, '1m'], [180, '6m'], [365, '1y'], [730, '2y'], [1095, '3y'], [1825, '5y']])
  g += line(X(d), T, X(d), B) + text(X(d), 292, l, 'middle');
 for (const a of [0.001, 0.01, 0.1, 1])
  g += line(L, Y(a), R, Y(a)) + text(L - 6, Y(a) + 3, a * 100 + '%', 'end');
 g += text(R, 282, 'days without a token →', 'end') + text(44, 18, 'airdrop APR if it launches ↑');
 for (const [x, v] of [[350, 1e6], [400, 3e7]]) g += dot(x, 22, v, 'infra') + text(x + 8, 25, usd(v).replace('.0M', 'M'));
 for (const r of rows.slice().reverse())
  g += anchor({ p: r.p.slug }, dot(X(r.v.age_used), Y(r.v.apr), r.v.implied,
   r.v.family + (on.has(r) ? '' : ' off'), `<title>${esc(r.p.name)} ${usd(r.v.implied)}</title>`));
 const boxes = [], top = key => shown.slice().sort((a, b) => b.v[key] - a.v[key]).slice(0, 3);
 for (const { p, v } of new Set([...top('implied'), ...top('apr')])) {
  const x = X(v.age_used), y = Y(v.apr), w = p.name.length * 5.6 + 6;
  const pos = [[x + 8, y - 6], [x - 8 - w, y - 6], [x - w / 2, y - 20], [x - w / 2, y + 8]]
   .find(([a, b]) => a > L && a + w < W && b > 0 && b + 12 < B &&
    boxes.every(([c, d, z]) => a + w < c || c + z < a || b + 12 < d || d + 12 < b));
  if (!pos) continue;
  boxes.push([...pos, w]);
  g += text(pos[0] + 3, pos[1] + 9, esc(p.name), 'start', 'lab');
 }
 return `<svg viewBox="0 0 ${W} ${H}" class="radar">${g}</svg>`;
}

function head(st) {
 document.getElementById('tabs').innerHTML = [
  ['board', 'Pre-token board', rows.length], ['model', 'Model & checks', CHECKS.length],
  ['aside', 'Set aside', radar.products.length], ['trading', 'Trading tokens', fit.n]
 ].map(([v, l, n]) => `<a href="${link({ view: v, p: '' })}" class="${st.view === v && !st.p ? 'on' : ''}">${l} <b>${n}</b></a>`).join('');
 document.getElementById('meta').innerHTML = `<span>Snapshot <b>${esc(S.as_of)}</b></span><span>model <b>${esc(M.version)}</b></span>`;
}

const O = fit.odds;
const exponent = fit.elasticity.toFixed(4);
const equation = `<p class="eq">value = TVL × ${fit.base.toFixed(4)} × (TVL ÷ $100M)<sup>${fit.slope.toFixed(4)}</sup> × (1 + g)<sup>${exponent}</sup> × s · g = clipped 7d growth</p>`;
function formula() {
 const x = v => '×' + v.toFixed(2);
 const uses = ['Baseline', 'Comparison', `Fitted · ${exponent}`, fit.familyFit ? 'Fitted' : 'Comparison', 'Via score s'];
 const bounds = [M.growth_floor, M.growth_cap].map(g => x((1 + g / 100) ** fit.elasticity)).join('–');
 return `<div class="card model">${heading('Value model', `fit on ${fit.n} trading tokens`)}
  ${equation}
  ${tbl('mini', ['Term · held-out median miss', '#One token out', '#Newer listings', '#Family out', '#Use'],
   fit.terms.map((t, i) => [t.label, x(t.loo), x(t.wf), x(t.lofo), uses[i]]))}
  ${note(`Growth g clips to ${M.growth_floor}…+${M.growth_cap}% (cap factor ${bounds}). Score s uses age and growth (logit coefficient ${O.w[3].toFixed(4)}).`)}
  ${note(`${heldOut}. Fit on ${fit.wf_train} older listings, tested on ${fit.wf_n} from ${fit.wf_from}. Bands use the middle half of held-out misses.`)}
  ${note(`Cap miss by TVL: ${fit.bands.map(b => `${usd(b.lo)}–${b.hi < 1e15 ? usd(b.hi) : '∞'} ${x(b.miss)} (${b.n})`).join(' · ')}.`)}</div>`;
}

const bRows = R.boardRows(radar), B = window.BOARD || [];
const matches = bRows.filter((r, i) => R.digest(r) === B[i]).length;
const fitCheck = `Fit check · fitted in this page · ${matches}/${B.length} rows match board.json`;
const [flatT, spotT, growthT] = fit.terms;
const A = radar.account, nAll = Object.values(A).reduce((total, n) => total + n, 0);
const accounting = `${nAll}/${S.protocols.length} accounted for · ${A.watch} watchlist + ${A.outside} other ranked + ${A.siblings} trading siblings + ${A.products} other aside + ${A.trading} trading + ${A.recorded} without cap`;
const { misses, n: bandN } = fit.band_audit;
const heldOut = `Each protocol left out in turn · score ranks token records higher in ${pc(O.auc_loo)} of pairs (n=${O.n}) · cap miss ×${fit.median_error.toFixed(2)} (n=${fit.n}) · ${misses}/${bandN} newer caps outside the 50% band`;
const pairWins = [O.auc_loo, O.auc_wf, O.auc_fam];
const CHECKS = [
 [nAll === S.protocols.length && A.watch + A.outside === rows.length && A.siblings + A.products === radar.products.length, accounting],
 [A.watch === S.watchlist.length, `watchlist ${A.watch}/${S.watchlist.length} covered`],
 [rows.every((r, i) => r.rank === i + 1 && (!i || r.v.implied <= rows[i - 1].v.implied)), `ranks 1–${rows.length}, value never rising`],
 [rows.every((r) => !R.hasToken(r.p)), `${rows.length}/${rows.length} ranked rows record no token`],
 [bRows.every((b) => b.farm_steps.length >= 3 && b.farm_steps.length <= 12 && b.farm_steps.every((t) => / Cost: .+ Time: /.test(t))), `${bRows.length}/${bRows.length} plans, every step costed and timed`],
 [matches === rows.length && matches === B.length, fitCheck],
 [pairWins.every(x => x > 0.5) && ['loo', 'wf', 'fam'].every(k => O.brier[k] < O.brier[k + '_base']), `score beats the overall rate in 3 tests · ${pairWins.map(x => pc(x)).join(' / ')} of pairs ranked correctly`],
 [rows.slice(0, 10).every(r => r.boot >= 0.8), `${rows.filter(r => r.boot === 1).length} protocols top 20 in all 40 refits`],
 [O.gap < 0.2, `score within ${Math.round(O.gap * 100)} pts of every age cohort`],
 [spotT.ok && growthT.ok, `value miss ×${flatT.loo.toFixed(2)} flat → ×${growthT.loo.toFixed(2)} fitted, one token left out at a time`]
];

function board(st) {
 const shown = filtered(st), fams = st.fam ? st.fam.split(',') : [];

 const counts = { farm: 0, marginal: 0, skip: 0 };
 shown.forEach(r => counts[r.plan.verdict]++);
 const stressCount = shown.filter(r => r.plan.verdict === 'farm' && r.plan.fees[1][3] === 'farm').length;
 const rates = [0, M.hour_usd].filter(h => h !== +st.hr).map(h =>
  `${shown.filter(r => R.farmPlan(r.p, r.v, +st.dep, h).verdict === 'farm').length} farm at $${h}/h`);
 const mid = f => shown.map(f).sort((a, b) => a - b)[shown.length >> 1];
 const tally = values => values.reduce((m, x) => (m[x] = (m[x] ?? 0) + 1, m), Object.create(null));
 const chains = tally(rows.flatMap(r => r.p.chains)), famCount = tally(rows.map(r => r.v.family));
 const th = (l, k, cls = '') => {
  if (!k) return `<th>${l}</th>`;
  const on = st.sort === k, dir = on ? (st.dir === 'asc' ? 'desc' : 'asc') : ['rank', 'name'].includes(k) ? 'asc' : 'desc';
  return `<th class="${cls}${on ? ' sorted' : ''}">${anchor({ sort: k, dir }, l + (on ? (st.dir === 'asc' ? ' ▲' : ' ▼') : ''))}</th>`;
 };
 const seg = (key, label, opts) => field(label, `<div class="seg">${Object.entries(opts).map(([v, l]) =>
  `<a href="${link({ [key]: v })}" class="${st[key] === v ? 'on' : ''}">${l}</a>`).join('')}</div>`, 'div');
 const famLinks = R.FAMILIES.map((f) => {
  const on = fams.includes(f[0]), next = on ? fams.filter((x) => x !== f[0]) : fams.concat(f[0]);
  return `<a href="${link({ fam: next.join(',') })}" class="chip f-${f[0]}${on ? ' on' : ''}"><i></i>${esc(f[1])} <b>${famCount[f[0]] || 0}</b></a>`;
 }).join('');
 let cap = 0, hrs = 0;
 const pick = shown.filter(r => r.plan.net > 0).sort(farmOrder)
  .filter((r) => cap + r.plan.stake <= +st.bud && hrs + r.plan.minutes / 60 <= HOURS && (cap += r.plan.stake, hrs += r.plan.minutes / 60));
 const active = Object.keys(CLEAR).some(k => st[k] !== CLEAR[k]);
 const topFarm = shown.filter(r => r.plan.verdict === 'farm').sort(farmOrder)[0];
 const body = shown.map(r => {
  const { p, v, plan: pl } = r;
  const [bear, base, bull] = r.cohort.scenarios.map(s => usd(s.fdv));
  const w = Math.max(1.5, 100 * Math.sqrt(v.implied / maxImplied)).toFixed(1);
  return `<tr data-slug="${esc(p.slug)}" tabindex="0">
   <td class="rank">${r.rank}<small>${r.rlo}–${r.rhi}</small></td>
   <td class="proto">${protocol(r)}${r.watch ? '<span class="wl" title="Watchlist">WL</span>' : ''}<small>${esc(p.category || 'Other')} · ${esc(p.chains.slice(0, 2).join(', '))}${p.chains.length > 2 ? ' +' + (p.chains.length - 2) : ''}</small></td>
   <td>${famChip(v.family)}</td><td class="num">${usd(p.tvl_usd)}</td>
   <td class="num ${p.change_7d >= 0.05 ? 'up' : p.change_7d <= -0.05 ? 'down' : ''}">${pct(p.change_7d)}</td>
   <td class="num${v.age == null ? ' est' : ''}" title="${esc(p.listed_at || 'Median age used')}">${v.age == null ? '~' : ''}${days(v.age_used)}</td>
   <td class="val"><span class="bar"><i style="width:${w}%"></i></span><b>${usd(v.implied)}</b> <small>${band(v)}</small></td>
   <td class="num peerfdv"><b>${base}</b><small>${bear}–${bull}</small></td>
   <td class="num">${pc(v.time_factor)}</td>
   <td class="num apr">${(v.apr * 100).toFixed(1)}%</td>
   <td class="plan">${verdictTag(pl.verdict)} <span class="pmult">pays ${mult(pl.drop / pl.all_in)}</span><small>${usd(pl.stake)} on ${esc(pl.chain)} · ${cash(pl.all_in)} all-in</small><small>Break-even ${breakEven(pl)} · Stress −${usd(pl.stress_usd)}</small></td></tr>`;
 }).join('');
 const ctl = `<div class="ctl"><section class="filters">
  <label class="search"><input id="q" type="search" value="${esc(st.q)}" placeholder="Search protocols" aria-label="Search protocols"></label>
  ${seg('scope', 'Scope', scopes)}${seg('verdict', 'Plan', verdicts)}
  ${deposit()}
  ${select('hr', 'Your hour', hours, h => '$' + h + '/h')}
  ${select('chain', 'Chain', ['', ...Object.keys(chains).sort((a, b) => chains[b] - chains[a] || a.localeCompare(b))], c => c || 'All chains')}
  <div class="count">$${st.hr}/h · ${Object.entries(counts).map(([v, n]) => `<b>${n}</b> ${v}`).join(' · ')}
   · <b>${stressCount}/${counts.farm}</b> farm hold at 3× gas · ${rates.join(' · ')}
   · <b>${shown.length}</b>/${rows.length} rows · <a download="launch-radar.csv" href="${csv(shown)}">CSV</a>${active ? ' · ' + anchor(CLEAR, 'clear filters') : ''}</div>
 </section>
 <section class="filters basket">${select('bud', 'Budget', budgets, usd)}
  <span>Basket · best net/$ within ${usd(+st.bud)} and ${HOURS} h: ${pick.map(r => protocol(r) + ' ' + usd(r.plan.stake)).join(' · ') || 'none pays'} → <b>${usd(cap)}</b>, ${hrs.toFixed(1)} h, net if rewarded <b class="up">+${usd(pick.reduce((s, r) => s + r.plan.net, 0))}</b></span></section>
 <section class="filters"><div class="chips">${famLinks}</div></section></div>`;
 const stats = [
  [`${A.watch}/${S.watchlist.length}`, 'watchlist covered'],
  [rows.length, `pre-token ranked, ${rows.filter(r => r.below).length} under $50M`],
  [`${radar.products.length} · ${fit.n}`, 'set aside · trading (fit)'],
  [`×${growthT.loo.toFixed(1)} · ×${growthT.wf.toFixed(1)}`, 'cap miss · one out / newer'],
  [`${pc(O.auc_loo)} · ${pc(O.auc_wf)}`, 'pairs right · one out / newer'],
  [counts.farm, `shown pay ×${M.target_cover} at $${st.hr}/h`],
  [shown.length ? `${usd(mid(r => r.plan.stake))} · ${mins(mid(r => r.plan.minutes))}` : '—', 'median deposit · hands-on']
 ];
 const columns = [
  ['Rank', 'rank'], ['Protocol', 'name'], ['Family'], ['TVL', 'tvl', 'num'], ['7d', 'g', 'num'],
  ['Tracked', 'age', 'num'], ['Implied value · 50% band', 'value', 'val'],
  ['Peer FDV<small>base · bear–bull</small>'],
  ['Score', 'odds', 'num'], ['Drop APR', 'apr', 'num'], ['Farm plan · if it launches', 'plan', 'plan']
 ];
 return `<section class="strip">${stats.map(([v, l]) => `<div><b>${v}</b><span>${l}</span></div>`).join('')}</section>
 <section class="hero">
  <div class="lead">
   <h1>${rows.length} pre-token protocols · token value × token-record score</h1>
   ${equation}
   <div class="checkline ${CHECKS.every(c => c[0]) ? 'ok' : 'bad'}">
    <p>${accounting}</p><p>${heldOut}</p>
    <p>${anchor({ view: 'model' }, `<b>${CHECKS.filter(c => c[0]).length}/${CHECKS.length} self-checks</b> · ${fitCheck} →`)}</p>
   </div>${ctl}
  </div>
  <div class="card chartcard">${heading('Radar', 'tracked age × drop APR')}${chart(shown)}</div>
 </section>
 ${topFarm ? farmCard(topFarm) : ''}
 <div class="tablewrap"><table class="board">
  <thead><tr>${columns.map(c => th(...c)).join('')}</tr></thead>
  <tbody>${body || `<tr><td colspan="${columns.length}" class="empty">No matching protocols.</td></tr>`}</tbody></table></div>`;
}

const farmOrder = (a, b) => b.plan.net / b.plan.stake - a.plan.net / a.plan.stake;
function planSteps(plan) {
 return `<div class="steph"><span></span><span>When · what to do</span><span>Cost</span><span>Time</span></div>
  <ol class="steps">${plan.steps.map(s => `<li><p><em>${esc(s.when)}</em> ${esc(s.act)}.</p><span class="cost">${cash(s.usd)}</span><span class="time">${s.min} min</span></li>`).join('')}</ol>`;
}
function farmCard(r) {
 const pl = r.plan;
 return `<section class="card farm-card"><h2>Top farm · ${protocol(r)}<span>${capitalUsd(pl.stake)} on ${esc(pl.chain)} · best net per dollar</span></h2>
  ${planSteps(pl)}
  <p class="farm-total">Total cost <b>${cash(pl.all_in)}</b> incl. time · Total time <b>${mins(pl.minutes)}</b> · Net if rewarded <b>${sg(pl.net)}</b> · Break-even deposit <b>${breakEven(pl)}</b></p></section>`;
}
function valueTrace(r, fam) {
 const { p, v } = r, { base, momentum, ageFactor, haircut, scored } = v.trace;
 const spot = `${usd(p.tvl_usd)} TVL × ${fam.multiple.toFixed(4)} × (TVL ÷ $100M)<sup>${fit.slope.toFixed(2)}</sup>`;
 const steps = [
  ['Base from TVL', spot, base],
  ['Seven-day growth', `×${momentum.toFixed(4)} · (1 + ${v.growth_imputed ? '0% imputed' : pct(v.growth, 2)})<sup>${exponent}</sup>`, base * momentum],
  ['No-token age factor', `×${ageFactor.toFixed(4)} · ${v.age_used} days${v.age == null ? ' (imputed)' : ''} vs median ${O.mid}d`, base * momentum * ageFactor],
  ['Token-record haircut', `×${haircut.toFixed(4)} · fitted score at median age`, scored],
  ['Implied value', 'Whole dollars, min $1', v.implied]
 ];
 return `<table class="receipt">${steps.map(([name, input, amount]) =>
  `<tr><td>${name}<small>${input}</small></td><td class="num">${capitalUsd(Math.round(amount))}</td></tr>`).join('')}</table>`;
}
const kpis = items => `<div class="pkpis">${items.map(([label, value]) =>
 `<div><small>${label}</small>${value}</div>`).join('')}</div>`;
function stressReadout(r, index, float) {
 const scenario = r.cohort.scenarios[index], { fdv, plan } = R.peerStress(r, scenario, float);
 return kpis([
  ['Implied FDV', `<b>${usd(fdv)}</b>`], ['Airdrop', `<b>${cash(plan.drop)}</b>`],
  ['Farm net', `<b>${sg(plan.net)}</b>`], ['Verdict', verdictTag(plan.verdict)]
 ]) + note(`${mult(scenario.ratio)} TVL · ${capitalUsd(plan.stake)} deposit · $${plan.hour}/h`);
}
function peerWorkbench(r) {
 const { peers, scenarios: cases, hasFloat } = r.cohort;
 const base = cases[1], float = base.float * 100;
 return `<div class="dgrid workbench"><section class="card">${heading('Trading peers', 'family first, then closest TVL on a log scale')}
  ${tbl('mini', ['Protocol', '#TVL', '#Market cap', '#FDV / TVL', '#Float'], peers.map(x => [esc(x.p.name),
   `${usd(x.tvl)} <small>${x.tge ? 'at TGE' : 'current'}</small>`, usd(x.p.mcap_usd), mult(x.ratio) + (x.estimated ? '*' : ''),
   x.float === null ? '—' : pc(x.float) + (x.observed === null ? ' <small>family median</small>' : '')]))}
  <p class="peer-median">Median <b>${mult(base.ratio)} TVL</b> · Peer FDV <b>${usd(base.fdv)}</b> · Model value <b>${usd(r.v.implied)}</b></p>
  ${note(`* FDV = market cap ÷ float. ${hasFloat ? 'Use family median if known.' : 'No observed float.'} Fallback ${pc(M.peer_float)}.`)}</section>
  <section class="card">${heading('Stress the launch', 'peer quartiles · 25th / 50th / 75th')}
   <div class="filters">${deposit()}<fieldset class="cases" aria-label="FDV scenario">${scenarios.map((label, i) =>
    `<label><input type="radio" name="peer-case" value="${i}"${i === 1 ? ' checked' : ''}>${label} <small>${mult(cases[i].ratio)}</small></label>`).join('')}</fieldset></div>
   <label class="float">Float <output id="peer-float-label">${pc(base.float, 1)}</output> <input type="range" min="0" max="100" step="any" value="${float}" id="peer-float"></label>
   <div id="peer-readout">${stressReadout(r, 1, base.float)}</div>
   ${note(`Drop pool = ${pc(M.drop_share)} of circulating value (FDV × float), split by deposit and time.`)}
  </section></div>`;
}
function detail(st) {
 const r = bySlug[st.p];
 if (!r) return anchor({ p: '' }, 'Back to the board (no match)');
 const { p, v, plan: pl } = r, fam = fit.families[v.family];
 const peers = r.cohort.peers.map(x => x.p);
 const caps = [v.low, v.high, ...peers.map(x => x.mcap_usd)];
 const lo = Math.log(Math.min(...caps) / 1.5), hi = Math.log(Math.max(...caps) * 1.5);
 const pos = x => (100 * (Math.log(x) - lo) / (hi - lo)).toFixed(2);
 const sizing = pl.capped ? 'auto cap' : `minimum for ×${M.target_cover} cover`;
 return `<a class="back" href="${link({ p: '' })}">← Back to the board</a><label class="field vs"><span>Compare with</span><select id="vs"><option value="">another protocol…</option>${rows.filter((x) => x !== r).map((x) => `<option value="${x.p.slug}">#${x.rank} ${esc(x.p.name)}</option>`).join('')}</select></label>
 <section class="dhead">
  <div class="rankbig"><small>Rank</small><b>${r.rank}</b><small>of ${rows.length}</small></div>
  <div><h1>${esc(p.name)}</h1>
   <p class="tags">${famChip(v.family)}<span class="tag">${esc(p.category || 'Other')}</span><span class="tag pre">No token on record</span>${r.watch ? '<span class="tag wlt">On the watchlist</span>' : '<span class="tag">Outside the watchlist</span>'}</p>
   <p class="sub">${esc(p.chains.join(' · '))} · ${p.listed_at ? 'Tracked since ' + esc(p.listed_at) : 'Untracked date'}</p></div>
  <div class="dval"><small>Implied token value</small><b>${usd(v.implied)}</b><small>50% band ${band(v)} · ${mult(v.multiple)} TVL</small><small>80% rank band ${r.rlo}–${r.rhi} · top 20 in ${pc(r.boot)} of 40 refits</small><small>Rank #${r.rank}; ${Object.keys(r.alt).map((k) => `#${r.alt[k]} ${k}`).join(' · ')}</small></div>
 </section>
 ${peerWorkbench(r)}
 <div class="dgrid">
  <div class="col">
   <section class="card">${heading('How the value is built', 'value()')}
    ${valueTrace(r, fam)}
    <div class="scale">
     <span class="band" style="left:${pos(v.low)}%;right:${100 - pos(v.high)}%"></span>
     ${peers.map(x => `<span class="peer" style="left:${pos(x.mcap_usd)}%" title="${esc(x.name)} ${usd(x.mcap_usd)}"></span>`).join('')}
     <span class="mid" style="left:${pos(v.implied)}%"></span>
    </div>
    ${note('50% band · gray ticks show peer caps.')}
   </section>
   <section class="card risk"><h2>Rank sensitivity</h2>
    ${note(r.ageRanks ? `Age quartiles give ranks ${r.ageRanks.join(' and ')}.` : `Token-record score ${pc(v.time_factor)} estimates token presence today.`)}
   </section>
  </div>
  <section class="card planc">${heading('Farm plan', `${pl.days} days on ${esc(pl.chain)}`)}
   ${kpis([['Capital', `<b>${capitalUsd(pl.stake)}</b>`], ['Gas &amp; fees', `<b>${usd(pl.cost)}</b>`], ['Hands-on', `<b>${mins(pl.minutes)}</b>`],
    ['Expected drop', `<b>${usd(pl.drop)}</b>`], ['If it launches', verdictTag(pl.verdict)]])}
   <p class="sizing"><b>Suggested deposit ${capitalUsd(pl.suggested)}</b> · ${sizing}<br>Break-even deposit ${breakEven(pl)} at ${pc(M.drop_share)} share.</p>
   ${planSteps(pl)}
   <div class="math">
    <p><b>Drop APR ${p2(v.apr)}</b> if launched: ${usd(v.fitted)} × ${pc(M.drop_share)} ÷ (${usd(v.tvl_next)} TVL × ${Math.min(v.age_used, M.season_days) + M.farm_days} days) × 365.</p>
    <p><b>Net if rewarded ${sg(pl.net)}</b>: ${cash(pl.drop)} on ${pl.tranches.map(([amount, day]) => `${capitalUsd(amount)} × ${pl.days - day}d`).join(' + ')} less ${cash(pl.all_in)} all-in at $${pl.hour}/h.</p>
    <p><b>Stress −${cash(pl.stress_usd)}</b>: ${esc(pl.stress)}.</p>
    <p><b>Gas scenarios</b> ${pl.fees.map(([m, fee, net, verdict]) => `${m}×: ${cash(fee)} fees, ${sg(net)} net (${verdict})`).join(' · ')}.</p>
    <p><b>Carry</b> ${cash(pl.carry)} at ${pc(M.carry_rate)} · net after carry ${sg(pl.net - pl.carry)}.</p>
    ${pl.verdict === 'skip' ? '<p>Deployment figures shown. Research costs $0.</p>' : ''}
   </div>
  </section>
 </div>`;
}

function tbl(cls, heads, rows) {
 const row = (cells, tag) => `<tr>${cells.map((v, i) =>
  `<${tag}${heads[i].startsWith('#') ? ' class="num"' : ''}>${v}</${tag}>`).join('')}</tr>`;
 return `<table class="${cls}"><thead>${row(heads.map(h => h.replace(/^#/, '')), 'th')}</thead>
  <tbody>${rows.map(c => row(c, 'td')).join('')}</tbody></table>`;
}
const nm = (n, sub) => amount(esc(n)) + `<small>${esc(sub)}</small>`;
function model() {
 return `<section class="hero">${formula()}<div class="card checks"><h2>Self-checks</h2><ul>${CHECKS.map(([ok, t]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${t}</li>`).join('')}</ul></div></section>`;
}
function aside() {
 return `<section class="intro"><h1>${radar.products.length} set aside</h1>
  <p>${A.siblings} share trading name or slug roots. Others match product or token rules.</p></section>
  <div class="tablewrap">${tbl('board', ['Product', 'Why set aside', '#TVL', '#7d'], radar.products.map((x) => [nm(x.p.name, x.p.chains.slice(0, 3).join(', ')), `<span class="tag">${esc(x.kind)}</span>`, usd(x.p.tvl_usd), pct(x.p.change_7d)]))}</div>`;
}

function trading() {
 return `<section class="intro"><h1>${fit.n} trading tokens used in the fit</h1>
  <p>calibrate() pools TVL per trading token. Cap scales as TVL<sup>${exponent}</sup>. ${A.recorded} more record tokens without caps.</p></section>
  <div class="tablewrap">${tbl('board', ['Protocol', '#TVL', '#Market cap', '#÷ TVL', '#Fit without it', '#÷ market'], radar.live.map((l) => [nm(l.p.name, (l.p.symbol || '') + ' · ' + (l.p.category || '')), usd(l.tvl) + (l.members > 1 ? ` <small>${l.members} parts</small>` : ''), usd(l.actual), mult(l.actual / l.tvl), usd(l.loo), `<span class="${l.loo / l.actual > 2 || l.loo / l.actual < 0.5 ? 'down' : 'up'}">${mult(l.loo / l.actual)}</span>`]))}</div>`;
}

let planDep = '|' + M.hour_usd;
function render() {
 const st = state = readHash();
 head(st);
 app.className = st.p ? 'detail' : st.view;
 const planKey = st.dep + '|' + st.hr;
 if (planKey !== planDep) {
  planDep = planKey;
  for (const r of rows) r.plan = R.farmPlan(r.p, r.v, +st.dep, +st.hr);
 }
 const view = st.p ? (bySlug[st.p] && bySlug[st.vs] ? () => compare(bySlug[st.p], bySlug[st.vs]) : detail) : { board, model, aside, trading }[st.view];
 app.innerHTML = view(st);
 if (st.p) scrollTo(0, 0);
}
app.addEventListener('input', (e) => {
 const picked = e.target.name === 'peer-case';
 if (picked || e.target.id === 'peer-float') {
  const r = bySlug[state.p], index = +app.querySelector('[name=peer-case]:checked').value;
  const slider = document.getElementById('peer-float');
  if (picked) slider.value = r.cohort.scenarios[index].float * 100;
  const float = +slider.value / 100;
  document.getElementById('peer-float-label').value = pc(float, 1);
  document.getElementById('peer-readout').innerHTML = stressReadout(r, index, float);
  return;
 }
 if (e.target.id !== 'q') return;
 const val = e.target.value;
 history.replaceState(null, '', link({ q: val })); render();
 const q = document.getElementById('q'); q.focus(); q.setSelectionRange(val.length, val.length);
});
app.addEventListener('change', (e) => { if (['chain', 'dep', 'bud', 'hr', 'vs'].includes(e.target.id)) go({ [e.target.id]: e.target.value }); });
['click', 'keydown'].forEach((ev) => app.addEventListener(ev, (e) => {
 const tr = e.target.closest('tr[data-slug]');
 if (tr && !e.target.closest('a') && (ev === 'click' || e.key === 'Enter')) go({ p: tr.dataset.slug });
}));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && readHash().p) go({ p: '' }); });
document.getElementById('foot').innerHTML = `Source: ${esc(S.source)}. Watchlist floor $${(S.floor_usd / 1e6).toFixed(0)}M. Values are estimates. DefiLlama may omit tokens.`;
window.addEventListener('hashchange', render);
render();
})();
