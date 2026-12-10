(function () {
 'use strict';
 const R = window.RadarModel, S = window.SNAPSHOT, app = document.getElementById('app');
 if (!R || !S || !window.TABLES || !window.FIT) { app.innerHTML = '<p class="empty">Run main.ts to generate dashboard data.</p>'; return; }

 R.use(window.TABLES);
 const radar = R.build(S, window.FIT), fit = radar.fit, M = radar.model, rows = radar.rows, usd = R.usd;
 const FAM = Object.fromEntries(R.FAMILIES);
 const bySlug = Object.create(null); rows.forEach(r => { bySlug[r.p.slug] = r; });
 const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
 const pct = (x, d) => (x == null ? 'n/a' : (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(x).toFixed(d == null ? 1 : d) + '%');
 const mult = (x) => '×' + (x >= 10 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toFixed(3));
 const days = (d) => (d == null ? '?' : d >= 365 ? (d / 365).toFixed(1) + 'y' : d + 'd');
 const famChip = (f) => `<span class="fam f-${f}"><i></i>${esc(FAM[f])}</span>`;
 const verdictTag = (v) => `<span class="verdict v-${v}">${v}</span>`;
 const maxImplied = rows[0].v.implied;

 const CLEAR = { q: '', fam: '', chain: '', scope: 'all', verdict: '', dep: '' };
 const DEF = { view: 'board', q: '', fam: '', chain: '', scope: 'all', verdict: '', sort: 'rank', dir: 'asc', p: '', vs: '', dep: '', bud: '25000', hr: '25' };
 const HOURS = 8;
 function readHash() {
  const st = Object.assign({}, DEF);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  location.hash.slice(1).split('&').forEach((kv) => {
   const i = kv.indexOf('='), k = kv.slice(0, i);
   if (i > 0 && own(DEF, k)) try { st[k] = decodeURIComponent(kv.slice(i + 1)); } catch (e) { /* keep the default */ }
  });
  const ok = { view: 'board model aside trading', scope: 'all watch early outside stable', verdict: ' farm marginal skip', dir: 'asc desc', dep: ' 1000 5000 10000 25000 100000 250000', hr: '0 10 25 50 100', bud: '10000 25000 50000 100000 250000 1000000' };
  Object.keys(ok).forEach((k) => { if (!ok[k].split(' ').includes(st[k])) st[k] = DEF[k]; });
  if (!own(KEYS, st.sort)) st.sort = 'rank';
  return st;
 }
 function link(patch) {
  const st = Object.assign(readHash(), 'p' in patch ? { vs: '' } : {}, patch), parts = [];
  Object.keys(DEF).forEach((k) => { if (st[k] !== DEF[k]) parts.push(k + '=' + encodeURIComponent(st[k])); });
  return '#' + parts.join('&');
 }
 function go(patch) { location.hash = link(patch); }

 const KEYS = {
  rank: (r) => r.rank, name: (r) => r.p.name.toLowerCase(), tvl: (r) => r.p.tvl_usd, g: (r) => r.p.change_7d,
  age: (r) => r.v.age_used, value: (r) => r.v.implied, odds: (r) => r.v.time_factor, apr: (r) => r.v.apr, plan: (r) => r.plan.drop / r.plan.all_in
 };
 function filtered(st) {
  const q = st.q.trim().toLowerCase(), fams = st.fam ? st.fam.split(',') : [];
  const out = rows.filter((r) =>
   (!q || (r.p.name + ' ' + r.p.slug + ' ' + (r.p.category || '') + ' ' + r.p.chains.join(' ')).toLowerCase().includes(q)) &&
   (!fams.length || fams.includes(r.v.family)) &&
   (!st.chain || r.p.chains.includes(st.chain)) &&
   (st.scope === 'all' || (st.scope === 'watch' ? r.watch : st.scope === 'outside' ? !r.watch : st.scope === 'stable' ? r.stable : r.below)) &&
   (!st.verdict || r.plan.verdict === st.verdict));
  const key = KEYS[st.sort], sign = st.dir === 'desc' ? -1 : 1;
  return out.sort((a, b) => { const x = key(a), y = key(b); if (x == null || y == null) return (x == null) - (y == null) || a.rank - b.rank; return (x < y ? -1 : x > y ? 1 : 0) * sign || a.rank - b.rank; });
 }

 // FIELDS feed the CSV (raw) and the side-by-side view (formatted; dir marks the better side).
 const cash = x => '$' + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
 const sg = x => (x < 0 ? '−' : '+') + cash(x), p2 = x => (x * 100).toFixed(2) + '%';
 const breakEven = pl => pl.break_even ? R.capitalUsd(pl.break_even) : 'none ≤$1M';
 const FIELDS = [['Rank', (r) => r.rank, -1], ['Protocol', (r) => r.p.name], ['Family', (r) => fit.families[r.v.family].label], ['TVL', (r) => Math.round(r.p.tvl_usd), 0, usd],
  ['7-day change %', (r) => r.p.change_7d, 0, pct], ['Days tracked', (r) => r.v.age_used], ['Value if launched', (r) => Math.round(r.v.fitted), 1, usd],
  ['Token-record score', (r) => +r.v.time_factor.toFixed(3), 1, (x) => pc(x)], ['Implied value', (r) => Math.round(r.v.implied), 1, usd], ['50% band', (r) => usd(r.v.low) + '–' + usd(r.v.high)], ['Drop APR', (r) => +r.v.apr.toFixed(4), 1, p2], ['Verdict', (r) => r.plan.verdict], ['Capital', (r) => r.plan.stake, -1, usd],
  ['Gas & fees', (r) => +r.plan.cost.toFixed(2), -1, usd], ['Hours', (r) => +(r.plan.minutes / 60).toFixed(1), -1], ['Modeled drop', (r) => +r.plan.drop.toFixed(2), 1, usd],
  ['Net if it launches', (r) => +r.plan.net.toFixed(2), 1, sg], ['Verdict at 3x gas', (r) => r.plan.fees[1][3]], ['Stress loss', (r) => +r.plan.stress_usd.toFixed(2), -1, usd],
  ['Break-even capital', r => r.plan.break_even || '', -1, x => x ? usd(x) : 'over $1M'],
  ['Capital for ×2', r => r.plan.pay_cap || '', -1, x => x ? usd(x) : 'over $1M']];
 const csv = (shown) => 'data:text/csv;charset=utf-8,' + encodeURIComponent([FIELDS.map((f) => f[0])].concat(shown.map((r) => FIELDS.map((f) => { const x = f[1](r); return typeof x === 'string' ? '"' + x.replace(/"/g, '""') + '"' : x; }))).join('\n'));
 function compare(a, b) {
  return `<a class="back" href="${link({ vs: '' })}">← Back to ${esc(a.p.name)}</a><section class="intro"><h1>${esc(a.p.name)} vs ${esc(b.p.name)}</h1><p>Same model, deposit and hour; the better of each pair in bold.</p></section>
  <div class="tablewrap">${tbl('board cmp', ['', '#' + esc(a.p.name), '#' + esc(b.p.name)], FIELDS.slice(2).map(([l, f, d, F]) => { const x = f(a), y = f(b), w = d && x !== y && x !== '' && y !== '' ? (x - y) * d > 0 : null; F = F || String; return [l, w === true ? `<b>${F(x)}</b>` : F(x), w === false ? `<b>${F(y)}</b>` : F(y)]; }))}</div>`;
 }
 const rOf = (v) => 1.8 + 6.5 * Math.sqrt(v / maxImplied);
 function chart(shown, H) {
  const W = 470, L = 40, B = 26, T = 10, RR = 10;
  const on = new Set(shown.map((r) => r.p.slug));
  const xmax = Math.sqrt(2400), ylo = Math.log10(0.001), yhi = Math.log10(2);
  const X = (d) => L + (W - L - RR) * Math.sqrt(Math.min(d, 2400)) / xmax;
  const Y = (a) => T + (H - T - B) * (1 - (Math.log10(Math.min(2, Math.max(0.001, a))) - ylo) / (yhi - ylo));
  let g = '';
  [[30, '1m'], [180, '6m'], [365, '1y'], [730, '2y'], [1095, '3y'], [1825, '5y']].forEach(([d, l]) => { g += `<line class="grid" x1="${X(d)}" x2="${X(d)}" y1="${T}" y2="${H - B}"/><text class="ax" x="${X(d)}" y="${H - 8}" text-anchor="middle">${l}</text>`; });
  [[0.001, '0.1%'], [0.01, '1%'], [0.1, '10%'], [1, '100%']].forEach(([a, l]) => { g += `<line class="grid" x1="${L}" x2="${W - RR}" y1="${Y(a)}" y2="${Y(a)}"/><text class="ax" x="${L - 6}" y="${Y(a) + 3}" text-anchor="end">${l}</text>`; });
  let dots = '';
  rows.slice().reverse().forEach((r) => {
   const rad = rOf(r.v.implied);
   dots += `<a href="${link({ p: r.p.slug })}"><circle class="dot f-${r.v.family}${on.has(r.p.slug) ? '' : ' off'}" cx="${X(r.v.age_used).toFixed(1)}" cy="${Y(r.v.apr).toFixed(1)}" r="${rad.toFixed(1)}"><title>${esc(r.p.name)} ${usd(r.v.implied)}</title></circle></a>`;
  });
  const pick = [];
  [(a, b) => b.v.implied - a.v.implied, (a, b) => b.v.apr - a.v.apr].forEach((cmp) => {
   shown.slice().sort(cmp).slice(0, 3).forEach((r) => { if (!pick.includes(r)) pick.push(r); });
  });
  const boxes = [];
  let labels = '';
  pick.forEach((r) => {
   const cx = X(r.v.age_used), cy = Y(r.v.apr), w = r.p.name.length * 5.6 + 6, h = 12;
   const tries = [[cx + 8, cy - 6], [cx - 8 - w, cy - 6], [cx - w / 2, cy - 20], [cx - w / 2, cy + 8]];
   const spot = tries.find(([x, y]) => x > L && x + w < W && y > 0 && y + h < H - B &&
    boxes.every((b) => x + w < b[0] || b[0] + b[2] < x || y + h < b[1] || b[1] + b[3] < y));
   if (!spot) return;
   boxes.push([spot[0], spot[1], w, h]);
   labels += `<text class="lab" x="${(spot[0] + 3).toFixed(1)}" y="${(spot[1] + 9).toFixed(1)}">${esc(r.p.name)}</text>`;
  });
  g += `<text class="ax" x="${W - RR}" y="${H - 18}" text-anchor="end">days without a token →</text><text class="ax" x="${L + 4}" y="${T + 8}">airdrop APR if it launches ↑</text>`;
  [[1e6, '$1M'], [3e7, '$30M']].forEach(([v, l], i) => { g += `<circle class="dot f-infra" cx="${W - 120 + i * 50}" cy="${T + 12}" r="${rOf(v).toFixed(1)}"/><text class="ax" x="${W - 112 + i * 50}" y="${T + 15}">${l}</text>`; });
  return `<svg viewBox="0 0 ${W} ${H}" class="radar">${g}
   ${dots}${labels}</svg>`;
 }

 function head(st) {
  const n = (v) => (v === 'board' ? rows.length : v === 'model' ? CHECKS.length : v === 'aside' ? radar.products.length : fit.n);
  document.getElementById('tabs').innerHTML = [['board', 'Pre-token board'], ['model', 'Model & checks'], ['aside', 'Set aside'], ['trading', 'Trading tokens']]
   .map(([v, l]) => `<a href="${link({ view: v, p: '' })}" class="${st.view === v && !st.p ? 'on' : ''}">${l} <b>${n(v)}</b></a>`).join('');
  document.getElementById('meta').innerHTML = `<span>Snapshot <b>${esc(S.as_of)}</b></span><span>model <b>${esc(M.version)}</b></span>`;
 }

 const O = fit.odds, pc = (x) => (x * 100).toFixed(0) + '%';
 function formula() {
  const T = fit.tests, x = (v) => '×' + v.toFixed(2);
  const used = { flat: 'baseline', spot: 'replaced', size: 'fitted', family: fit.k == null ? 'dropped' : 'k=' + fit.k, growth: 'not used', age: 'via score' };
  return `<div class="card model">
   <h2>Value model <span>fitted on this snapshot's ${fit.n} trading tokens</span></h2>
   <p class="eq">value = T × ${mult(fit.base)} × (T ÷ $100M)<sup>${fit.slope.toFixed(2)}</sup> × s</p>
   <table class="mini tests"><thead><tr><th>Term · held-out median miss</th><th class="num">Leave-one-out</th><th class="num">Walk-fwd</th><th class="num">Family out</th><th class="num">Use</th></tr></thead><tbody>
   ${T.terms.map((t) => `<tr class="${t.ok ? 'pick' : ''}"><td>${t.label}</td><td class="num">${x(t.loo)}</td><td class="num">${x(t.wf)}</td><td class="num">${x(t.lofo)}</td><td class="num">${used[t.key]}</td></tr>`).join('')}</tbody></table>
   <p class="note">${heldOut}. The 50% band uses the middle half of leave-one-out cap misses. Walk-forward trains on the ${T.wf_train} earliest listings and tests ${T.wf_n} since ${T.wf_from}.</p>
   <p class="note">T carries TVL one week at its 7-day change (${M.growth_floor}…+${M.growth_cap}%). Score s estimates token presence today. AUC (leave-one-out, walk-forward, family-out) is ${O.auc_loo.toFixed(2)}, ${O.auc_wf.toFixed(2)}, ${O.auc_fam.toFixed(2)}.</p>
   <p class="note">Median cap miss by TVL: ${fit.bands.map(b => `<b>${usd(b.lo)}–${b.hi < 1e15 ? usd(b.hi) : '∞'} ×${b.miss.toFixed(1)}</b> (${b.n})`).join(' · ')}.</p></div>`;
 }

 // Self-checks, computed on every load.
 const bRows = R.boardRows(radar), dig = R.digest(bRows), B = window.BOARD || {};
 const [flatT, spotT, sizeT] = fit.tests.terms;
 const A = radar.account, nAll = Object.values(A).reduce((total, n) => total + n, 0);
 const accounting = `${nAll}/${S.protocols.length} accounted for · ${A.watch} watchlist ranked + ${A.outside} other ranked + ${A.siblings} trading siblings excluded + ${A.products} other set aside + ${A.trading} trading + ${A.recorded} token without cap`;
 const heldOut = `Held out · AUC ${O.auc_loo.toFixed(2)} (n=${O.n}) · median cap miss ×${fit.median_error.toFixed(2)} (n=${fit.n}) · ${fit.band_audit.misses}/${fit.band_audit.n} newer caps outside the 50% band`;
 const CHECKS = [
  [nAll === S.protocols.length && A.watch + A.outside === rows.length && A.siblings + A.products === radar.products.length, accounting],
  [S.watchlist.every((s) => bySlug[s]), `watchlist ${S.watchlist.filter((s) => bySlug[s]).length}/${S.watchlist.length} covered`],
  [rows.every((r, i) => r.rank === i + 1 && (!i || r.v.implied <= rows[i - 1].v.implied)), `ranks 1–${rows.length}, value never rising`],
  [rows.every((r) => r.p.gecko_id == null && r.p.symbol == null && r.p.mcap_usd == null), `${rows.length}/${rows.length} ranked rows record no token`],
  [bRows.every((b) => b.farm_steps.length >= 3 && b.farm_steps.length <= 12 && b.farm_steps.every((t) => / Cost: .+ Time: /.test(t))), `${bRows.length}/${bRows.length} plans, every step costed and timed`],
  [B.digest === dig && B.rows === rows.length, `screen = board.json at Auto deposit, digest ${dig}`],
  [O.auc_loo > 0.5 && O.auc_wf > 0.5 && O.auc_fam > 0.5 && O.brier.loo < O.brier.loo_base && O.brier.wf < O.brier.wf_base && O.brier.fam < O.brier.fam_base, `score beats base rate held out 3 ways: AUC ${O.auc_loo.toFixed(2)}/${O.auc_wf.toFixed(2)}/${O.auc_fam.toFixed(2)}`],
  [rows.slice(0, 10).every((r) => r.boot >= 0.8), `ranks 1–${rows.findIndex((r) => r.boot < 1)} top 20 in all 40 refits (fails if a top 10 drops in >20%)`],
  [O.gap < 0.2, `score within ${Math.round(O.gap * 100)} pts of every age cohort`],
  [spotT.ok && sizeT.ok, `value miss ×${flatT.loo.toFixed(2)} flat → ×${sizeT.loo.toFixed(2)} fitted, held out 3 ways`]
 ];

 function board(st) {
  const shown = filtered(st), fams = st.fam ? st.fam.split(',') : [];

  const farmN = rows.filter((r) => r.plan.verdict === 'farm').length;
  const mid = (f) => rows.map(f).sort((a, b) => a - b)[rows.length >> 1];
  const chains = {}; rows.forEach((r) => r.p.chains.forEach((c) => { chains[c] = (chains[c] || 0) + 1; }));
  const famCount = {}; rows.forEach((r) => { famCount[r.v.family] = (famCount[r.v.family] || 0) + 1; });
  const th = (k, l, cls) => {
   const on = st.sort === k, dir = on && st.dir === 'asc' ? 'desc' : on ? 'asc' : (k === 'rank' || k === 'name' ? 'asc' : 'desc');
   return `<th class="${cls || ''}${on ? ' sorted' : ''}"><a href="${link({ sort: k, dir: dir })}">${l}${on ? (st.dir === 'asc' ? ' ▲' : ' ▼') : ''}</a></th>`;
  };
  const seg = (key, opts) => `<div class="seg">${opts.map(([v, l]) => `<a href="${link({ [key]: v })}" class="${st[key] === v ? 'on' : ''}">${l}</a>`).join('')}</div>`;
  const famLinks = R.FAMILIES.map((f) => {
   const on = fams.includes(f[0]), next = on ? fams.filter((x) => x !== f[0]) : fams.concat(f[0]);
   return `<a href="${link({ fam: next.join(',') })}" class="chip f-${f[0]}${on ? ' on' : ''}"><i></i>${esc(f[1])} <b>${famCount[f[0]] || 0}</b></a>`;
  }).join('');
 // Basket: positive-net plans, best net per dollar, within budget and HOURS.
  let cap = 0, hrs = 0;
  const pick = shown.filter(r => r.plan.net > 0).sort(farmOrder)
   .filter((r) => cap + r.plan.stake <= +st.bud && hrs + r.plan.minutes / 60 <= HOURS && (cap += r.plan.stake, hrs += r.plan.minutes / 60));
  const active = st.q || st.fam || st.chain || st.scope !== 'all' || st.verdict || st.dep;
  const topFarm = shown.filter(r => r.plan.verdict === 'farm').sort(farmOrder)[0];
  const body = shown.map((r) => {
   const pl = r.plan;
   const w = Math.max(1.5, 100 * Math.sqrt(r.v.implied / maxImplied));
   return `<tr data-slug="${esc(r.p.slug)}" tabindex="0">
    <td class="rank">${r.rank}<small>${r.rlo}–${r.rhi}</small></td>
    <td class="proto"><a href="${link({ p: r.p.slug })}">${esc(r.p.name)}</a>${r.watch ? '<span class="wl" title="On the snapshot watchlist">WL</span>' : ''}<small>${esc(r.p.category || 'Uncategorised')} · ${esc(r.p.chains.slice(0, 2).join(', '))}${r.p.chains.length > 2 ? ' +' + (r.p.chains.length - 2) : ''}</small></td>
    <td>${famChip(r.v.family)}</td>
    <td class="num">${usd(r.p.tvl_usd)}</td>
    <td class="num ${r.p.change_7d >= 0.05 ? 'up' : r.p.change_7d <= -0.05 ? 'down' : ''}">${pct(r.p.change_7d)}</td>
    <td class="num${r.v.age == null ? ' est' : ''}" title="${r.v.age == null ? 'No listing date: the median age is used' : 'Listed ' + esc(r.p.listed_at)}">${r.v.age == null ? '~' : ''}${days(r.v.age_used)}</td>
    <td class="val"><span class="bar"><i style="width:${w.toFixed(1)}%"></i></span><b>${usd(r.v.implied)}</b><small>${usd(r.v.low)}–${usd(r.v.high)}</small></td>
    <td class="num">${pc(r.v.time_factor)}</td>
    <td class="num apr">${(r.v.apr * 100).toFixed(1)}%</td>
    <td class="plan">${verdictTag(pl.verdict)} <span class="pmult">pays ${mult(pl.drop / pl.all_in)}</span><small>${usd(pl.stake)} on ${esc(pl.chain)} · ${cash(pl.all_in)} all-in</small><small>Break-even ${breakEven(pl)} · Stress −${usd(pl.stress_usd)}</small></td></tr>`;
  }).join('');
  const ctl = `<div class="ctl">    <section class="filters">
   <label class="search"><input id="q" type="search" value="${esc(st.q)}" placeholder="Search name, category or chain" autocomplete="off" aria-label="Search"></label>
   <div class="field"><span>Scope</span>${seg('scope', [['all', 'All'], ['watch', 'Watchlist'], ['outside', 'Outside it'], ['early', 'Below $50M'], ['stable', 'Top 20, all variants']])}</div>
   <div class="field"><span>Plan</span>${seg('verdict', [['', 'Any'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip']])}</div>
   <label class="field"><span>Deposit</span><select id="dep">${['', 1000, 5000, 10000, 25000, 100000, 250000].map((d) => `<option value="${d}"${String(d) === st.dep ? ' selected' : ''}>${d ? usd(d) : 'Auto: least that pays'}</option>`).join('')}</select></label>
   <label class="field"><span>Your hour</span><select id="hr">${[0, 10, 25, 50, 100].map((h) => `<option value="${h}"${String(h) === st.hr ? ' selected' : ''}>$${h}/h</option>`).join('')}</select></label>
   <label class="field"><span>Chain</span><select id="chain"><option value="">All chains</option>${Object.keys(chains).sort((a, b) => chains[b] - chains[a] || (a < b ? -1 : 1)).map((c) => `<option${c === st.chain ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
   <div class="count">Top 20 at $${st.hr}/h: <b>${farmAt(+st.hr, st.dep)}</b> farm (${farmAt(0, st.dep)} at $0/h, ${farmAt(25, st.dep)} at $25/h) · farm verdicts holding at 3× gas: <b>${shown.filter((r) => r.plan.fees[1][3] === 'farm').length}</b>/${shown.filter((r) => r.plan.verdict === 'farm').length} · <b>${shown.length}</b> of ${rows.length} shown · <a download="launch-radar.csv" href="${csv(shown)}">CSV</a>${active ? ` · <a href="${link(CLEAR)}">clear filters</a>` : ''}</div>
  </section>
  <section class="filters basket"><label class="field"><span>Budget</span><select id="bud">${[10000, 25000, 50000, 100000, 250000, 1000000].map((d) => `<option value="${d}"${String(d) === st.bud ? ' selected' : ''}>${usd(d)}</option>`).join('')}</select></label>
   <span>Basket, best net per dollar of the ${shown.length} shown, within ${usd(+st.bud)} and ${HOURS} h: ${pick.map((r) => `<a href="${link({ p: r.p.slug })}">${esc(r.p.name)}</a> ${usd(r.plan.stake)}`).join(' · ') || 'none pays'} → <b>${usd(cap)}</b>, ${hrs.toFixed(1)} h, net if they launch <b class="up">+${usd(pick.reduce((s, r) => s + r.plan.net, 0))}</b></span></section>
  <section class="filters"><div class="chips" role="group" aria-label="Family">${famLinks}</div></section></div>`;
  return `<section class="strip">
   <div><b>${A.watch}/${S.watchlist.length}</b><span>watchlist covered</span></div>
   <div><b>${rows.length}</b><span>pre-token ranked, ${rows.filter((r) => r.below).length} under $50M</span></div>
   <div><b>${radar.products.length} · ${fit.n}</b><span>set aside · trading (fit)</span></div>
   <div><b>×${sizeT.loo.toFixed(1)} · ×${sizeT.wf.toFixed(1)}</b><span>cap miss · LOO / walk-fwd</span></div>
   <div><b>${O.auc_loo.toFixed(2)} · ${O.auc_wf.toFixed(2)}</b><span>score AUC: LOO · walk-fwd</span></div>
   <div><b>${farmN}</b><span>pay ×${M.target_cover} their costs</span></div>
   <div><b>${usd(mid((r) => r.plan.stake))} · ${R.mins(mid((r) => r.plan.minutes))}</b><span>median deposit · hands-on</span></div>
  </section>
  <section class="hero slim">
   <div class="lead">
    <h1>${rows.length} pre-token protocols, ranked by token value × token-record score</h1>
    <p class="eq">value = T × ${mult(fit.base)} × (T ÷ $100M)<sup>${fit.slope.toFixed(2)}</sup> × s</p>
    <div class="checkline ${CHECKS.every(c => c[0]) ? 'ok' : 'bad'}">
     <p>${accounting}</p><p>${heldOut}</p>
     <p><a href="${link({ view: 'model' })}"><b>${CHECKS.filter(c => c[0]).length}/${CHECKS.length} self-checks</b> · digest ${dig} →</a></p>
    </div>${ctl}
   </div>
   <div class="card chartcard"><h2>Radar <span>days without a token × airdrop yield</span></h2>${chart(shown, 300)}</div>
  </section>
  ${topFarm ? farmCard(topFarm) : ''}
  <div class="tablewrap"><table class="board ladder">
   <thead><tr>${th('rank', 'Rank')}${th('name', 'Protocol')}<th>Family</th>${th('tvl', 'TVL', 'num')}${th('g', '7d', 'num')}${th('age', 'Tracked', 'num')}${th('value', 'Implied value · 50% band', 'val')}${th('odds', 'Score', 'num')}${th('apr', 'Drop APR', 'num')}${th('plan', 'Farm plan · if it launches', 'plan')}</tr></thead>
   <tbody>${body || '<tr><td colspan="10" class="empty">No protocol matches these filters.</td></tr>'}</tbody></table></div>`;
 }

 const farmOrder = (a, b) => b.plan.net / b.plan.stake - a.plan.net / a.plan.stake;
 function planSteps(plan) {
  return `<div class="steph"><span></span><span>When · what to do</span><span>Cost</span><span>Time</span></div>
   <ol class="steps">${plan.steps.map(s => `<li><p><em>${esc(s.when)}</em> ${esc(s.act)}.</p><span class="cost">${cash(s.usd)}</span><span class="time">${s.min} min</span></li>`).join('')}</ol>`;
 }
 function farmCard(r) {
  const pl = r.plan;
  return `<section class="card farm-card"><h2>Top farm · <a href="${link({ p: r.p.slug })}">${esc(r.p.name)}</a><span>${R.capitalUsd(pl.stake)} on ${esc(pl.chain)} · best net per dollar if rewarded</span></h2>
   ${planSteps(pl)}
   <p class="farm-total">Total cost <b>${cash(pl.all_in)}</b> incl. time · Total time <b>${R.mins(pl.minutes)}</b> · Net if rewarded <b>${sg(pl.net)}</b> · Break-even deposit <b>${breakEven(pl)}</b></p></section>`;
 }
 function valueTrace(r, fam) {
  const { p, v } = r, { base, momentum, ageFactor, haircut, scored } = v.trace;
  const spot = `${usd(p.tvl_usd)} TVL × ${fam.multiple.toFixed(4)} × (TVL ÷ $100M)<sup>${fit.slope.toFixed(2)}</sup>`;
  const steps = [
   ['Base from TVL', spot, base],
   ['Growth factor', `×${momentum.toFixed(4)} · ${v.growth_imputed ? '0% assumed' : pct(v.growth, 2) + ' carried 7 days'}`, base * momentum],
   ['No-token age factor', `×${ageFactor.toFixed(4)} · ${v.age_used} days${v.age == null ? ' (imputed)' : ''} vs median ${O.mid}d`, base * momentum * ageFactor],
   ['Token-record haircut', `×${haircut.toFixed(4)} · fitted score at median age`, scored],
   ['Implied value', 'Rounded to whole dollars, minimum $1', v.implied]
  ];
  return `<table class="receipt">${steps.map(([name, input, amount], i) => `<tr class="${i === 4 ? 'total' : ''}"><td>${name}<small>${input}</small></td><td class="num">$${Math.round(amount).toLocaleString('en-US')}</td></tr>`).join('')}</table>`;
 }
 function detail(st) {
  const r = bySlug[st.p];
  if (!r) return `<p class="empty">No ranked protocol is called ${esc(st.p)}. <a href="${link({ p: '' })}">Back to the board</a></p>`;
  const p = r.p, v = r.v, pl = r.plan, fam = fit.families[v.family];
  const distance = l => Math.abs(Math.log(l.tvl / p.tvl_usd));
  const peers = radar.live.slice().sort((a, b) => (b.family === v.family) - (a.family === v.family) || distance(a) - distance(b)).slice(0, 3);
  const caps = [v.low, v.high, ...peers.map(x => x.actual)];
  const lo = Math.log(Math.min(...caps) / 1.5), hi = Math.log(Math.max(...caps) * 1.5);
  const pos = x => (100 * (Math.log(x) - lo) / (hi - lo)).toFixed(2) + '%';
  const sizing = pl.capped ? `auto cap · ×${M.target_cover} cover needs more than ${pc(M.drop_share)} depositor share` : `least that covers costs ×${M.target_cover} at ${pc(M.drop_share)} depositor share`;
  return `<a class="back" href="${link({ p: '' })}">← Back to the board</a><label class="field vs"><span>Compare with</span><select id="vs"><option value="">another protocol…</option>${rows.filter((x) => x !== r).map((x) => `<option value="${x.p.slug}">#${x.rank} ${esc(x.p.name)}</option>`).join('')}</select></label>
  <section class="dhead">
   <div class="rankbig"><small>Rank</small><b>${r.rank}</b><small>of ${rows.length}</small></div>
   <div><h1>${esc(p.name)}</h1>
    <p class="tags">${famChip(v.family)}<span class="tag">${esc(p.category || 'Uncategorised')}</span><span class="tag pre">No token on record</span>${r.watch ? '<span class="tag wlt">On the watchlist</span>' : '<span class="tag">Outside the watchlist</span>'}</p>
    <p class="sub">${esc(p.chains.join(' · '))}${p.listed_at ? ` — tracked since ${esc(p.listed_at)}` : ' — no listing date on record'}</p></div>
   <div class="dval"><small>Implied token value</small><b>${usd(v.implied)}</b><small>50% band ${usd(v.low)} – ${usd(v.high)} · ${mult(v.multiple)} TVL</small><small>Rank ${r.rlo}–${r.rhi} in 80% of 40 bootstrap refits; top 20 in ${pc(r.boot)}</small><small>Rank #${r.rank}; ${Object.keys(r.alt).map((k) => `#${r.alt[k]} ${k}`).join(' · ')}</small></div>
  </section>
  <div class="dgrid">
   <div class="col">
    <section class="card"><h2>How the value is built <span>model.js value()</span></h2>
     ${valueTrace(r, fam)}
     <div class="scale">
      <span class="band" style="left:${pos(v.low)};width:calc(${pos(v.high)} - ${pos(v.low)})"></span>
      ${peers.map((x) => `<span class="peer" style="left:${pos(x.actual)}" title="${esc(x.p.name)} ${usd(x.actual)}"></span>`).join('')}
      <span class="mid" style="left:${pos(v.implied)}"></span>
     </div>
     <p class="note">Shaded: 50% band from held-out cap misses. Gray ticks: peer caps.</p>
    </section>
    <section class="card"><h2>Nearest trading peers <span>family first, then TVL</span></h2>
     ${tbl('mini', ['Protocol', '#TVL', '#Market cap', '#Cap ÷ TVL'], peers.map(x => [esc(x.p.name), usd(x.tvl), usd(x.actual), mult(x.actual / x.tvl)]))}</section>
    <section class="card risk"><h2>What can move this rank</h2>
     <p class="note">Rank ${r.rlo}–${r.rhi} across refits. ${r.ageRange ? `Median listing age imputed. Observed age quartiles give ranks ${r.ageRange.map(x => x.rank).join(' and ')}.` : `Token-record score ${pc(v.time_factor)} measures current token presence among similar peers.`}</p>
    </section>
   </div>
   <section class="card planc"><h2>Farm plan <span>${pl.days} days on ${esc(pl.chain)}</span></h2>
    <div class="pkpis">
     <div><small>Capital</small><b>${R.capitalUsd(pl.stake)}</b></div>
     <div><small>Gas &amp; fees</small><b>${usd(pl.cost)}</b></div>
     <div><small>Hands-on</small><b>${R.mins(pl.minutes)}</b></div>
     <div><small>Expected drop</small><b>${usd(pl.drop)}</b></div>
     <div><small>If it launches</small>${verdictTag(pl.verdict)}</div>
    </div>
    <p class="sizing"><b>Suggested deposit ${R.capitalUsd(pl.suggested)}</b> · ${sizing}<br>Break-even deposit ${breakEven(pl)} at ${pc(M.drop_share)} share.</p>
    ${planSteps(pl)}
    <div class="math">
     <p><b>Drop APR ${p2(v.apr)}</b> if launched: ${usd(v.fitted)} × ${pc(M.drop_share)} ÷ (${usd(v.tvl_next)} TVL × ${Math.min(v.age_used, M.season_days) + M.farm_days} days) × 365.</p>
     <p><b>Net if rewarded ${sg(pl.net)}</b>: ${cash(pl.drop)} on ${pl.tranches.map(([amount, day]) => `${R.capitalUsd(amount)} × ${pl.days - day}d`).join(' + ')} less ${cash(pl.all_in)} all-in at $${pl.hour}/h.</p>
     <p><b>Stress −${cash(pl.stress_usd)}</b>: ${esc(pl.stress)}.</p>
     <p><b>Gas sensitivity</b> ${pl.fees.map(([m, fee, net, verdict]) => `${m}×: ${cash(fee)} fees, ${sg(net)} net (${verdict})`).join(' · ')}.</p>
     <p><b>Carry</b> ${cash(pl.carry)} over ${pl.days} days at ${pc(M.carry_rate)}. Net after carry ${sg(pl.net - pl.carry)}.</p>
     ${pl.verdict === 'skip' ? '<p>Capital, stress and net model deployment. The research steps spend $0.</p>' : ''}
    </div>
   </section>
  </div>`;
 }

 const tbl = (cls, heads, rows) => `<table class="${cls}"><thead><tr>${heads.map((h) => `<th${h[0] === '#' ? ' class="num"' : ''}>${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map((c) => `<tr>${c.map((v, i) => `<td${heads[i][0] === '#' ? ' class="num"' : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
 const nm = (n, sub) => `<b>${esc(n)}</b><small>${esc(sub)}</small>`;
 function model() {
  return `<section class="hero slim">${formula()}<div class="card checks"><h2>Self-checks <span>run in this page on load</span></h2><ul>${CHECKS.map(([ok, t]) => `<li class="${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✗'} ${t}</li>`).join('')}</ul></div></section>`;
 }
 function aside() {
  return `<section class="intro"><h1>${radar.products.length} protocols set aside</h1>
   <p>${A.siblings} match a trading protocol by name or slug. Other exclusions include wrapped, bridged, staked and exchange products, versioned pools and name matches to tokens without a cap.</p></section>
   <div class="tablewrap">${tbl('board', ['Product', 'Why set aside', '#TVL', '#7d'], radar.products.map((x) => [nm(x.p.name, x.p.chains.slice(0, 3).join(', ')), `<span class="tag">${esc(x.kind)}</span>`, usd(x.p.tvl_usd), pct(x.p.change_7d)]))}</div>`;
 }

 function trading() {
  return `<section class="intro"><h1>${fit.n} tokens that trade: the model's calibration set</h1>
   <p>Kept off the board: their market prices them. calibrate() pools TVL per token, leaves out exchanges and products, and fits ln(mcap ÷ TVL) on ln(TVL): value grows as TVL<sup>${fit.elasticity.toFixed(2)}</sup>. ${A.recorded} more record a token with no market cap.</p></section>
   <div class="tablewrap">${tbl('board', ['Protocol', '#TVL', '#Market cap', '#÷ TVL', '#Fit without it', '#÷ market'], radar.live.map((l) => [nm(l.p.name, (l.p.symbol || '') + ' · ' + (l.p.category || '')), usd(l.tvl) + (l.members > 1 ? ` <small>${l.members} parts</small>` : ''), usd(l.actual), mult(l.actual / l.tvl), usd(l.loo), `<span class="${l.loo / l.actual > 2 || l.loo / l.actual < 0.5 ? 'down' : 'up'}">${mult(l.loo / l.actual)}</span>`]))}</div>`;
 }

 let planDep = '|25';
 const top20 = rows.slice(0, 20), farmAt = (h, dep) => top20.filter((r) => R.farmPlan(r.p, r.v, +dep, h).verdict === 'farm').length;
 function render() {
  const st = readHash();
  head(st);
  app.className = st.p ? 'detail' : st.view;
  if (st.dep + '|' + st.hr !== planDep) { planDep = st.dep + '|' + st.hr; rows.forEach((r) => { r.plan = R.farmPlan(r.p, r.v, +st.dep, +st.hr); }); }
  app.innerHTML = st.p ? (bySlug[st.p] && bySlug[st.vs] ? compare(bySlug[st.p], bySlug[st.vs]) : detail(st)) : st.view === 'model' ? model() : st.view === 'aside' ? aside() : st.view === 'trading' ? trading() : board(st);
  document.getElementById('foot').innerHTML = `Source: ${esc(S.source)}. Floor $${(S.floor_usd / 1e6).toFixed(0)}M. Implied value = the radar's own value if launched × its token-record score; never make.fun's claim. A protocol may hold a token DefiLlama does not record.`;
  if (st.p) window.scrollTo(0, 0);
 }
 app.addEventListener('input', (e) => {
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
 window.addEventListener('hashchange', render);
 render();
})();
