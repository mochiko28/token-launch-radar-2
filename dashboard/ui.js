(function () {
 'use strict';
 const R = window.RadarModel, A = window.RadarAllocator, S = window.SNAPSHOT, app = document.getElementById('app');
 if (!R || !A || !S || !window.TABLES || !window.BOARD) { app.innerHTML = '<p class="empty">No data: run main.ts to write data.js beside the page.</p>'; return; }

 R.use(window.TABLES);
 const radar = R.build(S), fit = radar.fit, M = radar.model, rows = radar.rows;
 const FAM = Object.fromEntries(R.FAMILIES);
 const bySlug = Object.assign(Object.create(null), Object.fromEntries(rows.map(r => [r.p.slug, r])));
 const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

 const { format, usd, money } = R;
 const pct = (x, d = 1) => format(x, 'change', d);
 const pc = (x, d = 0) => format(x * 100, 'percent', d);
 const haircutLabel = x => x == null ? '—' : '−' + pc(x, 1);
 const mult = x => format(x, 'multiple', x >= 10 ? 1 : 2);
 const sg = x => format(x, 'net', 2);
 const hours = min => format(min / 60, 'hours', min % 60 ? 2 : 0);
 const economicsLabels = ['Net if rewarded', 'Break-even', 'Stress loss'];
 const economicsHelp = ['Modeled reward after fees and time', 'Reward needed to cover fees and time', 'Fees and time with no reward'];
 function farmEconomics(plan) {
  const cost = plan.all_in;
  return [sg(plan.net), money(cost), money(-cost)];
 }
 const days = d => d >= 365 ? format(d / 365, 'number', 1) + 'y' : format(d) + 'd';
 const famChip = (f) => `<span class="fam f-${f}"><i></i>${esc(FAM[f])}</span>`;
 const verdictTag = (v) => `<span class="verdict v-${v}">${v}</span>`;
 const maxImplied = rows[0].v.implied;

 const CLEAR = { q: '', fam: '', chain: '', scope: 'all', verdict: '', dep: '' };
 const DEF = { view: 'board', q: '', fam: '', chain: '', scope: 'all', verdict: '', sort: 'rank', dir: 'asc', p: '', vs: '', dep: '', hr: String(M.hour_usd), ticket: '' };
 function readHash() {
  const st = Object.assign({}, DEF);
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  location.hash.slice(1).split('&').forEach((kv) => {
   const i = kv.indexOf('='), k = kv.slice(0, i);
   if (i > 0 && own(DEF, k)) try { st[k] = decodeURIComponent(kv.slice(i + 1)); } catch (e) { /* keep the default */ }
  });
  const ok = { view: 'board model aside trading', scope: 'all watch early outside stable', verdict: ' farm marginal skip', dir: 'asc desc', dep: ' 1000 5000 10000 25000 100000 250000', hr: '0 10 25 50 100' };
  Object.keys(ok).forEach((k) => { if (!ok[k].split(' ').includes(st[k])) st[k] = DEF[k]; });
  if (!own(KEYS, st.sort)) st.sort = 'rank';
  return st;
 }
 function link(patch) {
  const st = Object.assign(readHash(), 'p' in patch ? { vs: '', ticket: '' } : {}, patch), parts = [];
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
 const FIELDS = [['Rank', (r) => r.rank, -1], ['Protocol', (r) => r.p.name], ['Family', (r) => fit.families[r.v.family].label], ['TVL', (r) => Math.round(r.p.tvl_usd), 0, usd],
  ['7-day change %', (r) => r.p.change_7d, 0, pct], ['Days tracked', (r) => r.v.age_used], ['Value if launched', (r) => Math.round(r.v.fitted), 1, usd],
  ['Token-record score', (r) => +r.v.time_factor.toFixed(3), 1, (x) => pc(x)], ['Implied value', (r) => Math.round(r.v.implied), 1, usd], ['50% band', (r) => usd(r.v.low) + '–' + usd(r.v.high)], ['Drop APR', (r) => +r.v.apr.toFixed(4), 1, (x) => pc(x, 2)], ['Verdict', (r) => r.plan.verdict], ['Capital', (r) => r.plan.stake, -1, usd],
  ['Gas & fees', (r) => +r.plan.cost.toFixed(2), -1, usd], ['Hours', (r) => +(r.plan.minutes / 60).toFixed(1), -1, x => format(x, 'hours', 1)], ['Modeled drop', (r) => +r.plan.drop.toFixed(2), 1, usd],
  ['Net if rewarded', (r) => +r.plan.net.toFixed(2), 1, sg], ['Verdict at 3x gas', (r) => r.plan.fees[1][3]], ['Position stress', (r) => +r.plan.stress_usd.toFixed(2), -1, usd],
  ['Capital for x2', (r) => r.plan.pay_cap || '', -1, (x) => (x ? usd(x) : 'none to $1M')]];
 const csv = (shown) => 'data:text/csv;charset=utf-8,' + encodeURIComponent([FIELDS.map((f) => f[0])].concat(shown.map((r) => FIELDS.map((f) => { const x = f[1](r); return typeof x === 'string' ? '"' + x.replace(/"/g, '""') + '"' : x; }))).join('\n'));
 function compare(a, b, ticket) {
  a = { ...a, plan: ticketPlan(a, ticket) };
  b = { ...b, plan: ticketPlan(b, ticket) };
  return `<a class="back" href="${link({ vs: '' })}">← Back to ${esc(a.p.name)}</a><section class="intro"><h1>${esc(a.p.name)} vs ${esc(b.p.name)}</h1><p>Same model, deposit and hourly rate. Better figures appear in bold.</p></section>
  <div class="tablewrap">${tbl('board cmp', ['', '#' + esc(a.p.name), '#' + esc(b.p.name)], FIELDS.slice(2).map(([l, f, d, F]) => { const x = f(a), y = f(b), w = d && x !== y && x !== '' && y !== '' ? (x - y) * d > 0 : null; F = F || (value => typeof value === 'number' ? format(value) : esc(value)); return [l, w === true ? `<b>${F(x)}</b>` : F(x), w === false ? `<b>${F(y)}</b>` : F(y)]; }))}</div>`;
 }
 const rOf = (v) => 1.8 + 6.5 * Math.sqrt(v / maxImplied);
 function chart() {
  const width = 470, height = 280, left = 39, bottom = height - 25;
  const x = age => left + (width - left - 12) * Math.sqrt(Math.min(age, 2400) / 2400);
  const y = apr => 14 + (bottom - 14) * (1 - (Math.log10(Math.min(2, Math.max(.001, apr))) + 3) / Math.log10(2000));
  const vertical = [30, 180, 365, 730, 1095, 1825].map(d => `<line class="grid" x1="${x(d)}" x2="${x(d)}" y1="14" y2="${bottom}"/><text class="ax" x="${x(d)}" y="${height - 8}" text-anchor="middle">${days(d)}</text>`);
  const horizontal = [.001, .01, .1, 1].map(a => `<line class="grid" x1="${left}" x2="${width - 12}" y1="${y(a)}" y2="${y(a)}"/><text class="ax" x="${left - 5}" y="${y(a) + 3}" text-anchor="end">${pc(a, a < .01 ? 1 : 0)}</text>`);
  const dots = rows.slice().reverse().map(r => `<a href="${link({ p: r.p.slug })}"><circle class="dot f-${r.v.family}" cx="${x(r.v.age_used)}" cy="${y(r.v.apr)}" r="${rOf(r.v.implied)}"><title>${esc(r.p.name)} ${usd(r.v.implied)}</title></circle></a>`);
  return `<svg viewBox="0 0 ${width} ${height}" class="radar" aria-label="Drop APR if launched by time tracked">${vertical.join('')}${horizontal.join('')}${dots.join('')}</svg>`;
 }

 function head(st) {
  const tabs = [['board', 'Pre-token board', rows.length], ['model', 'Value model'], ['aside', 'Set aside', radar.products.length], ['trading', 'Trading tokens', fit.n]];
  document.getElementById('tabs').innerHTML = tabs.map(([v, label, count]) =>
   `<a href="${link({ view: v, p: '' })}" class="${st.view === v && !st.p ? 'on' : ''}">${label}${count ? ` <b>${format(count)}</b>` : ''}</a>`).join('');
  document.getElementById('meta').innerHTML = `<span>Snapshot <b>${esc(S.as_of)}</b></span>`;
 }

 const watchCov = S.watchlist.filter(slug => bySlug[slug]).length;
 const accounted = rows.length + radar.products.length + radar.trading_count + radar.listed_only;
 const featuredFarms = R.bestFarms(rows).map(r => ({ ...r }));
 const allocationState = {
  capital: String(Math.round(featuredFarms.reduce((sum, r) => sum + r.plan.stake, 0))),
  rate: String(M.hour_usd)
 };
 const farms = featuredFarms.map(({ p, v, rank }) => ({
  rank, slug: p.slug, name: p.name, probability: v.time_factor
 }));
 const quotes = new Map();
 function quote(farm, budget) {
  const key = farm.slug + ':' + budget;
  if (!quotes.has(key)) {
   const { p, v } = bySlug[farm.slug];
   quotes.set(key, R.farmQuote(p, v, budget));
  }
  return quotes.get(key);
 }

 function allocationPicks() {
  return A.allocate(farms, Number(allocationState.capital), Number(allocationState.rate), quote);
 }
 function pickLink(pick) {
  return link({ p: pick.slug, ticket: [pick.capital, allocationState.rate].join(',') });
 }
 function ticketPlan(row, ticket) {
  const [capital, rate] = ticket.split(',').map(Number);
  return Number.isSafeInteger(capital) && capital > 0 && capital <= A.LOT * A.MAX_TICKET && Number.isFinite(rate) && rate >= 0
   ? R.farmPlan(row.p, row.v, capital, rate) : row.plan;
 }
 function allocationResult(picks) {
  const capital = Number(allocationState.capital);
  if (!picks.length) return `<p class="allocation-empty">Keep ${money(capital)} unallocated. No positive net EV at this rate and budget.</p>`;
  const used = picks.reduce((sum, pick) => sum + pick.capital + pick.cost, 0);
  const ev = picks.reduce((sum, pick) => sum + pick.ev, 0);
  return `${tbl('allocation-table', ['Farm', '#Capital', '#Fees', '#Time', '#Net EV'], picks.map(pick => [
   `<a href="${pickLink(pick)}">${esc(pick.name)}</a>`, money(pick.capital), money(pick.cost),
   format(pick.hours, 'hours', pick.hours % 1 ? 1 : 0), `<b class="up">${sg(pick.ev)}</b>`
  ]))}<p class="allocation-total"><b>${sg(ev)} net EV</b> · ${money(Math.round((capital - used) * 100) / 100)} unallocated</p>`;
 }
 function allocation(picks) {
  return `<section class="allocation" aria-labelledby="allocation-heading">
   <div class="allocation-head"><h2 id="allocation-heading">Capital allocator</h2>
    <label>Capital $ <input id="capital" type="number" min="0" step="any" value="${esc(allocationState.capital)}"></label>
    <label>Time $/h <input id="rate" type="number" min="0" step="any" value="${esc(allocationState.rate)}"></label>
   </div>
   <div id="allocation-result" aria-live="polite">${allocationResult(picks)}</div>
   <details class="allocation-method"><summary>EV assumptions</summary><p>Net EV = score × modeled drop − fees − time cost. Splits your budget across the featured farms in ${money(A.LOT)} increments up to ${money(A.LOT * A.MAX_TICKET)} per ticket, including fees.</p></details>
  </section>`;
 }

 const farmLink = p => link({ p: p.slug, dep: DEF.dep, hr: DEF.hr });
 const pays = plan => `pays ${mult(plan.drop / plan.all_in)} of costs`;

 function bestFarms() {
  return `<section class="best-farms" aria-labelledby="best-heading">
   <header><h2 id="best-heading">Best farms now</h2><small>Net if rewarded</small></header>
   ${featuredFarms.map(({ p, plan }) => `<a href="${farmLink(p)}">
    <span><b>${esc(p.name)}</b><strong class="num up">${sg(plan.net)}</strong></span>
    <small>${money(plan.stake)} capital · ${hours(plan.minutes)} · ${pays(plan)}</small></a>`).join('') || '<p>No plans meet the farm criteria.</p>'}
  </section>`;
 }

 function spotlight(farm) {
  if (!farm) return '';
  const { p, v, rank, plan: pl } = farm;
  return `<section class="spotlight" aria-labelledby="spotlight-heading">
   <div class="spot-summary"><p class="eyebrow">Best farm now</p>
    <h2 id="spotlight-heading"><a href="${farmLink(p)}">${esc(p.name)}</a></h2>
    <p class="spot-value"><b>${sg(pl.net)}</b> net if rewarded</p>
    <p class="spot-terms">${usd(v.implied)} implied value · #${format(rank)}</p>
    <div class="drivers"><span>TVL <b>${usd(p.tvl_usd)}</b></span><span>7d <b class="${p.change_7d < 0 ? 'down' : 'up'}">${pct(p.change_7d)}</b></span><span>Tracked <b>${days(v.age_used)}</b></span></div>
    <p class="spot-terms">${money(pl.stake)} capital on ${esc(pl.chain)}<br>${hours(pl.minutes)} · ${pays(pl)}</p>
   </div>
   <ol class="spot-steps">${pl.steps.map(s => `<li>
    <div><b>${esc(s.when)}</b><span class="num">${money(s.usd)} · ${hours(s.min)}</span></div>
    <p>${esc(s.summary || s.act)}</p></li>`).join('')}</ol>
  </section>`;
 }

 function valueEquation(r) {
  const ref = usd(M.ref_tvl), exponent = format(1 + fit.slope, 'number', 6);
  const peer = format(r.v.fam_multiple, 'number', 6);
  const tvl = money(r.v.tvl_next);
  const score = pc(r.v.time_factor, 3);
  return `Implied value = ${ref} × ${peer} × (${tvl} ÷ ${ref})<sup>${exponent}</sup> × ${score}`;
 }

 function heading() {
  return `<section class="boardhead">
   <h1>Pre-token launch radar</h1>
   <div class="strip">
    <div><b>${format(rows.length)}</b><span>ranked</span></div>
    <div><b>${format(watchCov)}/${format(S.watchlist.length)}</b><span>watchlist</span></div>
    <div><b>${format(accounted)}/${format(S.protocols.length)}</b><span>accounted</span></div>
   </div></section>`;
 }

 function board(st) {
  const shown = filtered(st), fams = st.fam ? st.fam.split(',') : [], picks = allocationPicks();
  const active = st.q || st.fam || st.chain || st.scope !== 'all' || st.verdict || st.dep;
  const chains = new Set(rows.flatMap(r => r.p.chains));
  function sortLink(key, label) {
   const on = st.sort === key;
   const dir = on ? (st.dir === 'asc' ? 'desc' : 'asc') : (['rank', 'name'].includes(key) ? 'asc' : 'desc');
   return `<a href="${link({ sort: key, dir })}">${label}${on ? (st.dir === 'asc' ? ' ↑' : ' ↓') : ''}</a>`;
  }
  function th(key, label, cls = '') {
   const on = st.sort === key || (key === 'tvl' && st.sort === 'g');
   const sortLabel = sortLink(key, label);
   const heading = key === 'plan' ? `<div class="plan-figures">${sortLabel}${economicsLabels.map((label, i) =>
    `<span title="${economicsHelp[i]}">${label}</span>`).join('')}</div>` : key === 'tvl'
     ? `${sortLabel}<small>${sortLink('g', '7d')}</small>` : sortLabel;
   return `<th scope="col" class="${cls}${on ? ' sorted' : ''}"${on ? ` aria-sort="${st.dir === 'asc' ? 'ascending' : 'descending'}"` : ''}>${heading}</th>`;
  }
  const select = (key, label, opts) => `<label class="field"><span>${label}</span><select id="${key}">${opts.map(([v, text]) =>
   `<option value="${esc(v)}"${st[key] === String(v) ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
  const famLinks = R.FAMILIES.map(([key, label]) => {
   const on = fams.includes(key), next = on ? fams.filter(x => x !== key) : [...fams, key];
   const brief = { vault: 'Vaults', lend: 'Lending', stable: 'Stables', stake: 'Staking', infra: 'Infrastructure' };
   return `<a href="${link({ fam: next.join(',') })}" class="chip f-${key}${on ? ' on' : ''}"><i></i>${esc(brief[key] || label)}</a>`;
  }).join('');
  const filters = `<section class="ctl" aria-label="Board filters">
   <div class="filters"><input id="q" type="search" value="${esc(st.q)}" placeholder="Search protocols" autocomplete="off" aria-label="Search protocols">
    ${select('scope', 'Scope', [['all', 'All'], ['watch', 'Watchlist'], ['outside', 'Outside watchlist'], ['early', 'Below ' + usd(S.floor_usd)], ['stable', 'Stable top 20']])}
    ${select('verdict', 'Plan', [['', 'Any'], ['farm', 'Farm'], ['marginal', 'Marginal'], ['skip', 'Skip']])}
    ${select('dep', 'Deposit', [['', 'Auto'], ...[1000, 5000, 10000, 25000, 100000, 250000].map(d => [d, usd(d)])])}
    ${select('hr', 'Plan time', [0, 10, 25, 50, 100].map(h => [h, money(h) + '/h']))}
    ${select('chain', 'Chain', [['', 'All chains'], ...[...chains].sort().map(c => [c, c])])}
   </div>
   <div class="chips" role="group" aria-label="Family">${famLinks}</div>
   <div class="count"><b>${format(shown.length)}</b> shown · ${format(shown.filter(r => r.plan.verdict === 'farm').length)} pay ${format(M.target_cover, 'multiple')} costs if rewarded
   <span><a download="launch-radar.csv" href="${csv(shown)}">Export CSV</a>${active ? ` · <a href="${link(CLEAR)}">Clear filters</a>` : ''}</span></div>
  </section>`;
  const body = shown.map(r => {
   const { p, v, plan, haircut90 } = r;
   const figures = farmEconomics(plan);
   const terms = `${money(plan.stake)} on ${plan.chain} · ${money(plan.drop)} drop`;
   return `<tr data-slug="${esc(p.slug)}">
    <td class="num rank">${format(r.rank)}</td>
    <td class="proto"><a href="${link({ p: p.slug })}">${esc(p.name)}</a>${r.watch ? '<span class="wl" title="Watchlist">WL</span>' : ''}
     <small class="protocol-meta"><span>${esc(p.category || 'Uncategorised')}</span> <span>${esc(p.chains[0] || 'Chain unreported')}${p.chains.length > 1 ? ' +' + format(p.chains.length - 1) : ''}</span></small></td>
    <td class="family-col">${famChip(v.family)}</td>
    <td class="num wide">${usd(p.tvl_usd)}<small class="${p.change_7d >= 0.05 ? 'up' : p.change_7d <= -0.05 ? 'down' : ''}">${pct(p.change_7d)}</small></td>
    <td class="num wide">${v.age == null ? '~' : ''}${days(v.age_used)}</td>
    <td class="num val"><b>${usd(v.implied)}</b><small>${usd(v.low)}–${usd(v.high)}</small></td>
    <td class="num wide">${pc(v.time_factor)}</td>
    <td class="num apr wide">${pc(v.apr, 1)}</td>
    <td class="num haircut">${haircut90 == null ? '—' : `<span class="haircut-bar" style="--loss:${haircut90 * 100}%" aria-hidden="true"></span> ${haircutLabel(haircut90)}`}</td>
    <td class="num plan" title="${esc(terms)}"><div class="plan-figures">
     <span>${verdictTag(plan.verdict)} <b>${mult(plan.drop / plan.all_in)}</b></span>
     ${figures.map((value, i) => `<b class="${i ? '' : plan.net < 0 ? 'down' : 'up'}"><span class="sr-only">${economicsLabels[i]} </span>${value}</b>`).join('')}
     </div><small class="kill-test">${esc(plan.kill.replace(/ or above (.+) in fees\.$/, ' or fees >$1'))}</small></td></tr>`;
  }).join('');
  return `${heading()}${active ? '' : `<div id="featured">${spotlight(featuredFarms[0])}${bestFarms()}</div>`}
   <div class="workspace${active ? ' is-filtered' : ''}">${filters}${allocation(picks)}</div>
   <div class="tablewrap"><table class="board ranking">
    <thead><tr>${th('rank', 'Rank', 'num')}${th('name', 'Protocol')}<th scope="col" class="family-col">Family</th>${th('tvl', 'TVL', 'num wide')}${th('age', 'Tracked', 'num wide')}
    ${th('value', 'Implied value', 'num val')}${th('odds', 'Score', 'num wide')}${th('apr', 'Drop APR', 'num wide')}<th scope="col" class="num haircut" title="Estimated price haircut from dilution after 90 days">90d haircut</th>${th('plan', 'Plan', 'num plan')}</tr></thead>
    <tbody>${body || '<tr><td colspan="10" class="empty">No protocol matches these filters.</td></tr>'}</tbody></table></div>`;
 }

 function detail(st) {
  const r = bySlug[st.p];
  if (!r) return `<p class="empty">No ranked protocol matches. <a href="${link({ p: '' })}">Back to the board</a></p>`;
  const { p, v, haircut90 } = r, fam = fit.families[v.family];
  const pl = ticketPlan(r, st.ticket);
  const figures = farmEconomics(pl);
  const peers = radar.live.filter(l => l.family === v.family)
   .sort((a, b) => Math.abs(Math.log(a.tvl / p.tvl_usd)) - Math.abs(Math.log(b.tvl / p.tvl_usd))).slice(0, 6);
  const rowsForValue = [
   ['Snapshot TVL', usd(p.tvl_usd)],
   ['7-day growth used', pct(v.growth, 2)],
   ['TVL carried forward', usd(v.tvl_next)],
   ['Peer multiple at $100M', mult(v.fam_multiple)],
   ['Size adjustment', mult(v.size_mult)],
   ['Value if launched', usd(v.fitted)],
   ['Token-record score', pc(v.time_factor)],
   ['Implied value', usd(v.implied)]
  ];
  return `<div class="detail-nav"><a class="back" href="${link({ p: '' })}">← Back to the board</a>
   <label class="field"><span>Compare with</span><select id="vs"><option value="">Choose a protocol</option>${rows.filter(x => x !== r).map(x =>
    `<option value="${esc(x.p.slug)}">#${format(x.rank)} ${esc(x.p.name)}</option>`).join('')}</select></label></div>
   <section class="dhead">
    <div><small class="detail-rank">Value rank <b>${format(r.rank)}</b> / ${format(rows.length)}</small><h1>${esc(p.name)}</h1>
     <div class="tags">${famChip(v.family)}${p.category && p.category !== fam.label ? ` <span class="tag">${esc(p.category)}</span>` : ''}
      <span class="tag pre">No token on record</span>${r.watch ? '<span class="tag wlt">On the watchlist</span>' : ''}</div>
     <p class="sub">${esc(p.chains.join(' · '))} · ${usd(p.tvl_usd)} TVL · ${pct(p.change_7d)} 7d · ${days(v.age_used)} tracked</p>
     <p class="sub">${valueEquation(r)}</p></div>
    <div class="dval"><small>Implied token value</small><b>${usd(v.implied)}</b><small>50% band ${usd(v.low)}–${usd(v.high)}</small>
     <small class="detail-haircut">90-day dilution haircut <strong>${haircutLabel(haircut90)}</strong></small></div>
   </section>
   <div class="dgrid">
    <section class="card planc"><h2>Farm plan <span>${format(pl.days)} days on ${esc(pl.chain)} · time at ${money(pl.hour)}/h</span></h2>
     <div class="pkpis">
      <div><small>Capital</small><b>${money(pl.stake)}</b></div><div><small>Gas &amp; fees</small><b>${money(pl.cost)}</b></div>
      <div><small>Hands-on</small><b>${hours(pl.minutes)}</b></div><div><small>Drop if launched</small><b>${usd(pl.drop)}</b></div>
      <div><small>Plan verdict</small>${verdictTag(pl.verdict)}</div>
     </div>
     <div class="pkpis outcome">${economicsLabels.map((label, i) => `<div title="${economicsHelp[i]}"><small>${label}</small><b>${figures[i]}</b></div>`).join('')}</div>
     <p class="stop-rule"><b>Kill test</b> ${esc(pl.kill)}</p>
     <div class="steph"><span>When</span><span>Action</span><span>Cost</span><span>Time</span></div>
     <ol class="steps">${pl.steps.map(s => `<li><b>${esc(s.when)}</b><p>${esc(s.summary || s.act)}</p>
      <span class="num cost">${money(s.usd)}</span><span class="num">${hours(s.min)}</span></li>`).join('')}</ol>
     <details class="full-plan"><summary>Full instructions</summary><ol>${pl.steps.map(s => `<li>${esc(s.act)}</li>`).join('')}</ol></details>
    </section>
    <div class="col">
     <section class="card"><h2>How the value is built</h2>
      ${tbl('receipt', ['Driver', '#Value'], rowsForValue)}
      ${v.age == null ? `<p class="note">Uses the median listing age of ${format(v.age_used)} days.</p>` : ''}
     </section>
     <section class="card"><h2>Nearest trading peers <span>${esc(fam.label)}</span></h2>
      ${tbl('mini', ['Protocol', '#TVL', '#Market cap', '#÷ TVL'], peers.map(x => [esc(x.p.name), usd(x.tvl), usd(x.actual), mult(x.actual / x.tvl)]))}
     </section>
     <section class="card"><h2>Farm economics</h2>
      ${tbl('receipt', ['Scenario', '#Value'], [
       ['Drop APR', pc(v.apr, 2)], ['Net APR if rewarded', pc(pl.net_apr, 2)], ['Net at 3× gas', sg(pl.fees[1][2])],
       ['Capital carry', money(pl.carry)], ['Position stress', money(pl.stress_usd)]
      ])}
      <p class="note">Position stress models ${esc(pl.stress)}.</p>
     </section>
    </div>
   </div>`;
 }

 const tbl = (cls, heads, rows) => `<table class="${cls}"><thead><tr>${heads.map((h) => `<th${h[0] === '#' ? ' class="num"' : ''}>${h.replace('#', '')}</th>`).join('')}</tr></thead><tbody>${rows.map((c) => `<tr>${c.map((v, i) => `<td${heads[i][0] === '#' ? ' class="num"' : ''}>${v}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
 const nm = (n, sub) => `<b>${esc(n)}</b><small>${esc(sub)}</small>`;
 function model() {
  return `<section class="intro"><h1>Value model</h1><p>Implied value = value if launched × token-record score.</p></section>
   <div class="dgrid"><section class="card"><h2>From snapshot to valuation</h2>
    <p>A size curve fitted on ${format(fit.n)} trading tokens values TVL projected one week forward at the reported 7-day change.</p>
    <p>The score compares TVL, growth and time tracked with peers. Missing ages use the median.</p>
    <p>Plans model a ${pc(M.drop_share)} depositor share over ${format(M.farm_days)} days on the cheapest main chain.</p>
    <p>Auto capital uses the first ${money(500)} increment that pays ${format(M.target_cover, 'multiple')} of costs, up to ${usd(M.farm_search_max)}. If none qualifies, it shows the economics at ${usd(M.farm_ticket_max)}.</p>
    <p>Cover picks fit within ${usd(M.farm_ticket_max)} each. The modeled drop must fit within principal plus side capital, and the score-weighted drop must cover cash fees.</p>
    ${tbl('receipt', ['Snapshot coverage', '#Protocols'], [
     ['Watchlist ranked', format(watchCov)], ['Outside watchlist ranked', format(rows.length - watchCov)],
     ['Products set aside', format(radar.products.length)], ['Records a trading token', format(radar.trading_count)],
     ['Token recorded without market cap', format(radar.listed_only)]
    ])}
   </section><section class="card chartcard"><h2>Radar <span>Dot size shows implied value</span></h2>${chart()}</section></div>`;
 }
 function aside() {
  return `<section class="intro"><h1>${format(radar.products.length)} products set aside</h1>
   <p>Bridges, exchanges and wrapped, staked or restaked products.</p></section>
   <div class="tablewrap">${tbl('board', ['Product', 'Why set aside', '#TVL', '#7d'], radar.products.map((x) => [nm(x.p.name, x.p.chains.slice(0, 3).join(', ')), `<span class="tag">${esc(x.kind)}</span>`, usd(x.p.tvl_usd), pct(x.p.change_7d)]))}</div>`;
 }

 function trading() {
  return `<section class="intro"><h1>${format(fit.n)} trading tokens</h1>
   <p>Each trading token pools the protocol records behind its TVL.</p></section>
   <div class="tablewrap">${tbl('board', ['Protocol', '#TVL', '#Market cap', '#÷ TVL', '#Modeled value', '#÷ market'], radar.live.map((l) => [nm(l.p.name, (l.p.symbol || '') + ' · ' + (l.p.category || '')), usd(l.tvl) + (l.members > 1 ? ` <small>${l.members} parts</small>` : ''), usd(l.actual), mult(l.actual / l.tvl), usd(l.fit), `<span class="${l.fit / l.actual > 2 || l.fit / l.actual < 0.5 ? 'down' : 'up'}">${mult(l.fit / l.actual)}</span>`]))}</div>`;
 }

 let planDep = DEF.dep + '|' + DEF.hr;
 function render() {
  const st = readHash();
  head(st);
  app.className = st.p ? 'detail' : st.view;
  if (st.dep + '|' + st.hr !== planDep) { planDep = st.dep + '|' + st.hr; rows.forEach((r) => { r.plan = R.farmPlan(r.p, r.v, +st.dep, +st.hr); }); }
  app.innerHTML = st.p ? (bySlug[st.p] && bySlug[st.vs] ? compare(bySlug[st.p], bySlug[st.vs], st.ticket) : detail(st)) : st.view === 'model' ? model() : st.view === 'aside' ? aside() : st.view === 'trading' ? trading() : board(st);
  document.getElementById('foot').textContent = `Source: ${S.source} · TVL floor ${usd(S.floor_usd)}`;
  if (st.p) window.scrollTo(0, 0);
 }
 app.addEventListener('input', (e) => {
  if (['capital', 'rate'].includes(e.target.id)) {
   const input = e.target;
   if (input.value && Number(input.value) >= 0) {
    allocationState[input.id] = input.value;
    document.getElementById('allocation-result').innerHTML = allocationResult(allocationPicks());
   }
   return;
  }
  if (e.target.id !== 'q') return;
  const val = e.target.value;
  history.replaceState(null, '', link({ q: val })); render();
  const q = document.getElementById('q'); q.focus(); q.setSelectionRange(val.length, val.length);
 });
 app.addEventListener('change', (e) => { if (['chain', 'dep', 'scope', 'verdict', 'hr', 'vs'].includes(e.target.id)) go({ [e.target.id]: e.target.value }); });
 app.addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-slug]');
  if (tr && !e.target.closest('a')) go({ p: tr.dataset.slug });
 });
 document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && readHash().p) go({ p: '' }); });
 window.addEventListener('hashchange', render);
 render();
})();
