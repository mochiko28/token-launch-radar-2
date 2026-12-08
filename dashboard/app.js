(() => {
'use strict';
const data=radarData,model=RadarModel,page=data.page;
const view=document.querySelector('#view');
const {dollars,median,mins}=model;
const { esc, capital, small, markup, populate, badge, radarLabels, sortRows, boardHeaders } = page;
model.use(data.tables);
const {snapshot,board:{rows:shipped},evidence,defaults,filters}=data,
	radar=model.build(snapshot);
const ledger=RadarValue.coverageLedger(snapshot,radar);
const {fit,rows,priced,families,model:config,valueCheck}=radar,
	{report,heldOut,plots,details,bands}=evidence;
const table=page.table.bind(null,evidence.tableLayout);
const bySlug=new Map(rows.map(r=>[r.p.slug,r])),
	familyLabels=Object.fromEntries(families),watch=snapshot.watchlist.length;
const board=model.boardRows(radar),digest=model.digest(board);
const checklist=RadarValue.watchlistChecklist(snapshot,shipped);
const covered=checklist.filter(r=>r.rank!=null).length;
const {mismatches,parity}=page.boardParity(board,shipped);
const {total,ranked,watchRanked,tokens,products,noTvl}=ledger;
const accountingOK=total===ranked+tokens+products+noTvl&&
	ranked===shipped.length&&watchRanked===covered&&
	evidence.fitted===priced.reduce((n,t)=>n+t.members,0);
const values=shipped.map(r=>r.implied_value_usd);
function inside(n,lo,hi) {return lo<=n&&n<=hi;}
const {diagnostics,holdoutOK,holdoutParity}=page.holdoutMetrics(heldOut,bands,median);
const checks=[
	[holdoutOK],
	[accountingOK&&inside(board.length,100,4000),ranked+'/'+shipped.length],
	[digest===data.digest&&digest===model.digest(shipped),digest],
	[covered===watch,covered+'/'+watch],
	[shipped.every((row,i)=>row.rank===i+1)],
	[values.every(v=>Number.isInteger(v)&&v>0)],
	[values.every((v,i)=>!i||v<=values[i-1])],
	[new Set(shipped.map(r=>r.slug)).size===shipped.length&&shipped.every(r=>bySlug.has(r.slug))],
	[rows.every(({p})=>!RadarValue.hasToken(p))],
	[shipped.every(({farm_steps:steps})=>
		inside(steps.length,3,12)&&steps.every(s=>inside(s.trim().length,20,600)))],
	[!mismatches.length&&data.version===config.version]
];
const passed=checks.filter(([ok])=>ok).length,checkCount=`${passed}/${checks.length}`;
const {checkLine,walkLine}=page.valueEvidence(evidence,valueCheck);
const {launch}=radar;
const scenario='scenario (no dated history in snapshot)';
const launchLabel=launch.fitted?'fitted':snapshot.history?.length?'scenario (fit unavailable)':scenario;
const launchLine=page.launchEvidence(launch,evidence);
const status=ok=>ok?badge('PASS','farm'):badge('FAIL','skip');
const signedUsd=page.signedUsd.bind(null,dollars);
let state,settings,alerts,radarSettings,highlightsOpen;
const disclosures=new Set();
const wideBoard=window.matchMedia?.('(min-width: 1360px)');
const cache=new Map();
const validComparison=({selected,compare})=>Boolean(selected&&compare!==selected);
function viewToHash(state) {
 const params=Object.entries(state).filter(([key,value])=>
	value!=null&&(key!=='compare'||!value||validComparison(state))&&
	page.validViewField(state,key,value,viewDefaults.rules,bySlug));
 return'#'+(new URLSearchParams(params).toString()||'tab=board');
}
function hashToView(hash,defaults) {
 const state={...defaults.state},invalid=new Set(),seen=new Set();
 for(const pair of hash.replace(/^#/,'').split('&').filter(Boolean)) {
	const[[key,value]]=new URLSearchParams('&'+pair);
	let decoded=true;
	try {decodeURIComponent(pair);} catch {decoded=false;}
	if(decoded&&!seen.has(key)&&(key==='done'||defaults.rules.get(key)?.(value)))state[key]=value;
	else {
	 invalid.add(key);
	 if(Object.hasOwn(defaults.state,key))state[key]=defaults.state[key];
	 else delete state[key];
	}
	seen.add(key);
 }
 if(state.compare&&!validComparison(state)) {
	invalid.add('compare');
	delete state.compare;
 }
 if(state.rule&&!page.ruleIn(state.rules,state.rule)) {
	invalid.add('rule');
	delete state.rule;
 }
 page.checkDone(state,bySlug,invalid);
 return {state,invalid:[...invalid]};
}
function parseRule(text) {
 if (typeof text !== 'string' || /[\x00-\x1f\x7f]/.test(text)) return null;
 const match = /^(odds|7d|value|verdict|family)\s*([<>=])\s*(.+)$/i.exec(text.trim());
 if (!match) return null;
 const [, rawField, op, raw] = match;
 const field = rawField.toLowerCase();
 if (field === 'verdict' || field === 'family') {
	const valid = field === 'verdict' ? /^(farm|marginal|skip)$/i : /^[a-z][a-z &-]*$/i;
	return op === '=' && valid.test(raw) ? { field, op, value: raw.toLowerCase() } : null;
 }
 const number = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))([kmb]?)$/i.exec(raw);
 if (!number || (number[2] && field !== 'value')) return null;
 const value = +number[1] * ({ k: 1e3, m: 1e6, b: 1e9 }[number[2].toLowerCase()] ?? 1);
 return Number.isFinite(value) ? { field, op, value } : null;
}
function evaluateRules(rows,rules) {
 return rules.map(({ field, op, value }) => rows.filter(row => {
	const actual = row[field];
	if (field === 'family') return actual === value || row.familyLabel === value;
	if (actual == null) return false;
	return op === '<' ? actual < value : op === '>' ? actual > value : actual === value;
 }));
}
const url=changes=>viewToHash(page.changedView(defaults,{...state,...changes}));
const select=(key,label=data.filterLabels[key],options=filters[key])=>
 page.selectField(evidence.fieldLayout,key,label,options,state[key]);
const oddsInput=value=>launch.fitted?'':populate(evidence.oddsInput,{value});
function planFor(row,{deposit=settings.deposit,share=config.drop_share,odds=settings.odds}={}) {
	const {p,v}=row,{hour}=settings,{chain}=state;
	const launch_odds=odds??v.launch_odds;
	if(!deposit&&hour===config.hour_usd&&!chain&&share===config.drop_share&&launch_odds===v.launch_odds)return row.plan;
	const key=JSON.stringify([p.slug,deposit,hour,chain,share,launch_odds]);
	if(!cache.has(key))cache.set(key,model.farmPlan(p,{...v,launch_odds},deposit,hour,chain,share));
	return cache.get(key);
}
function alertPlan(row,{watchOdds,watchShare}={}) {
	return planFor(row,{
		odds:watchOdds==null?undefined:watchOdds/100,
		share:watchShare==null?undefined:watchShare/100
	});
}
const net=r=>planFor(r).net;
const setupWhatIf=row=>page.bindWhatIf(view,planFor(row).stake,config.drop_share,
 report.whatIfResult,(deposit,share)=>farmFigures(planFor(row,{deposit,share})));
const farmFigures=page.farmFigures.bind(null,model,fit,report.dropBand);
const sorters = {
	rank:r=>r.rank,name:r=>r.p.name,family:r=>familyLabels[r.v.family],
	tvl:r=>r.p.tvl_usd,growth:r=>r.p.change_7d,age:r=>r.v.age,
	value:r=>r.v.implied,
	score:r=>r.v.score,apr:r=>r.v.apr,net,
	breakEven:r=>page.reachableOdds(planFor(r).break_even_odds)
};
const link=(text,changes,active=false)=>
	`<a href="${esc(url(changes))}"${active?' aria-current=true':''}>${text}</a>`;
const protocol=(r,text=esc(r.p.name),section='')=>link(text,{tab:'board',selected:r.p.slug,compare:'',section});
const planSteps=page.planSteps.bind(null,evidence.stepLayout,config,model);
const planCost=plan=>`${plan.research?'If run':'All-in'} ${dollars(plan.all_in)} · ${mins(plan.minutes)}`;
const planHeader=plan=>populate(evidence.stepLayout.header,{cost:planCost(plan),days:plan.days,net:signedUsd(plan.net)});
const disclosure=page.disclosure.bind(null,evidence.optionsLayout,disclosures);
function boardView() {
	const {q='',scope,chain,verdict,sort,dir,family}=state;
	const rules=page.alertRules(rows,state,parseRule,evaluateRules,planFor,familyLabels,url);
	const scoped=model.boardScope(rows,state,details,planFor);
	const filtered=scoped.filter(r=>(!family||r.v.family===family)&&(!rules.active||rules.active.has(r)));
	const unfiltered=scope==='all'&&verdict==='any'&&!family&&!chain&&!q.trim()&&!state.rule;
	const showRules=!unfiltered||!!state.rules;
	const summary=unfiltered?'':populate(evidence.summaryLayout,{summary:model.filterSummary(filtered,planFor)});
	const get=sorters[sort];
	sortRows(filtered,get,dir);
	const pins=new Set(page.pinIds(state.pins));
	const shown=pinnedFirst(state.pinnedOnly?filtered.filter(r=>pins.has(r.p.slug)):filtered,pins);
	const isFarm=r=>planFor(r).verdict==='farm';
	const farms=filtered.filter(isFarm)
		.sort((a,b)=>net(b)-net(a)||a.rank-b.rank);
	const kpiFarms=rows.filter(r=>(!chain||r.p.chains.includes(chain))&&isFarm(r)).map(r=>planFor(r));
	const typicalFarm=kpiFarms.length&&`Median ${capital(median(kpiFarms.map(p=>p.stake)))} capital<br>${mins(median(kpiFarms.map(p=>p.minutes)))} hands-on`;
	const basket=page.farmBasket(farms,+state.budget,planFor,protocol,model);
	const {frame,dots:marks}=plots.radar;
	const dots=[...filtered].sort((a,b)=>a.rank-b.rank).map(({p})=>marks[p.slug]);
	const insights=populate(evidence.insightsLayout,{...basket,chart:frame+markup(dots,p=>p.mark)+radarLabels(dots)+'</svg>'});
	const body=markup(shown,r=>{
		const plan=planFor(r);
		return populate(details[r.p.slug].boardRow,{
			ruleMatch:rules.matched.has(r)?' data-rule-match':'',
			protocol:protocol(r),pin:page.pinButton(r,pins),verdict:badge(plan.verdict),net:signedUsd(plan.net),
			risk:esc(plan.risk),trip:planCost(plan),breakEvenOdds:page.thresholdOdds(plan.break_even_odds),
			planCapital:dollars(plan.capital),
			decision:esc(RadarFarm.rowDecision(r,plan)).replace(/^\w+/,'<b>$&</b>')
		});
	});
	const parityDetail=mismatches.length?populate(evidence.mismatchLayout,{
		count:mismatches.length,items:markup(mismatches,row=>`<li>${esc(row)}</li>`)
	}):'';
	const first=rows[0];
	const featured=farms[0],plan=featured&&planFor(featured);
	const controls=keys=>markup(keys,key=>select(key));
	const scenarioPercent=radarSettings.watchOdds??75;
	const movers=RadarFarm.growthSensitivity(filtered,{fit,asOf:snapshot.as_of,...settings,chain});
	return populate(evidence.boardLayout,{
		split:unfiltered?page.capitalSplit(rows,state,planFor,pins,alerts):'',
		worked:unfiltered?`<p><b>${protocol(first,'#1 '+esc(first.p.name))}</b> · ${evidence.worked}</p>`:'',
		covered,watch,parity,typicalFarm:small(typicalFarm),farmCount:kpiFarms.length,
		holdout:page.valueMetrics(valueCheck,' / '),forward:page.valueMetrics(valueCheck.walkForward,' / '),launchLabel,
		oddsBasis:launch.fitted?'fitted':`${settings.odds===undefined?50:+state.odds}% scenario`,
		status:status(passed===checks.length),checksLink:link(checkCount+' checks',{tab:'model',section:'checks'}),
		digest,holdoutCheck:`${status(holdoutOK)} ${holdoutParity}`,parityDetail,checkLine,walkLine,launchLine,...ledger,search:esc(q),
		equality:mismatches.length?'≠':'=',
		noTvl:noTvl?` + ${noTvl} without positive TVL`:'',
		filters:controls(['scope','verdict','family']),moreFilters:disclosure('filters','More filters',controls(['chain','budget','sort','dir'])+(showRules?'':rules.panel)),
		alertRules:showRules?rules.panel:'',
		assumptions:page.planAssumptions(evidence.assumptionsLayout,filtered.map(r=>planFor(r)),settings,
			disclosures.has('assumptions')?' open':'',select('deposit')+oddsInput(100*(settings.odds??.5)),model),
		auditLinks:link('Model fit &amp; holdout checks',{tab:'model'})+' '+link(evidence.auditLink,{tab:'audit'}),
		csv:page.csvLink(data,model,planFor,shown,radarSettings,RadarFarm.rowDecision,movers,pins),open:wideBoard?.matches||highlightsOpen?' open':'',
		pinCount:pins.size,pinsOnly:!!state.pinnedOnly,
		copyButton:page.copyButton,fragment:showRules?page.fragmentCaption():'',
		featured:plan?populate(evidence.featuredLayout,{
			name:protocol(featured),header:planHeader(plan),capital:capital(plan.stake),chain:esc(plan.chain),
			fees:dollars(plan.cost),steps:planSteps(plan,plan.steps,4),insights,
			more:plan.steps.length>4?protocol(featured,`+${plan.steps.length-4} more steps`,'steps'):''
		}):insights,
		summary,headers:boardHeaders(data.columns,sort,dir,link),
		movers:unfiltered?page.biggestMovers(movers,protocol,fit.score.w[3]):'',
		alertStrip:unfiltered?page.alertStrip(alerts,protocol,radarSettings,config.drop_share*100,dollars):'',
		alerts:unfiltered?'':page.alertPanel(alerts,protocol,radarSettings,dollars)+
			page.portfolioBlock(rows,{...settings,chain},scenarioPercent,dollars,config.target_cover,+state.capitalBudget),
		checklist:unfiltered?'':populate(evidence.checklistLayout,{
			covered,watch,items:markup(checklist,({slug,name,rank})=>populate(evidence.checklistItem,{
				slug:esc(slug),name:esc(name),rank:rank?'<span>✓</span>#'+rank:'—',
				verdict:rank?planFor(bySlug.get(slug)).verdict.toUpperCase():'Unranked'
			}))
		}),
		body:body||`<tr><td colspan=${data.columns.length}>No matches.`
	});
}
function modelView() {
 return page.modelView(evidence,bySlug.get(evidence.farmTrap?.slug),planFor,protocol,{
	status,checks,checkCount,checkLine,walkLine,launchLine,holdoutOK,holdoutParity,
	diagnostics,table,termCheck:radar.termCheck,valueCheck
 });
}
const compareParts = row => details[row.p.slug].compareParts;
const compareInput = r => ({parts: compareParts(r), implied: r.v.implied, plan: planFor(r)});
const compareWith = (a, b) => RadarFarm.compareProtocols(compareInput(a), compareInput(b));
const detail=r=>page.detail(r,{
 evidence,model,config,planFor,planHeader,planSteps,farmFigures,oddsInput,compareWith,
 checkLine,launchLabel,priced,valueCheck,other:bySlug.get(state.compare),table,link,select,alerts,radarSettings,asOf:snapshot.as_of,
 done:state.done
});
const tabs=page.views(evidence,table,slug=>protocol(bySlug.get(slug)),boardView,modelView);
const viewDefaults=page.viewDefaults(defaults,tabs,filters,bySlug);
page.bindAlertRules(view,viewDefaults.rules,parseRule,url);
document.querySelector('#stamp').innerHTML=page.pageStamp(snapshot,config.version);
function render() {
	const parsed=hashToView(location.hash,viewDefaults);
	state=parsed.state;
	page.restoreView(state,viewDefaults.rules,bySlug);
	settings=page.planSettings(state,config.hour_usd,launch.fitted);
	cache.clear();
	if(state.tab==='board') {
		radarSettings=page.radarParameters(state,config.drop_share*100);
		alerts=RadarValue.radarAlerts(rows,alertPlan,radarSettings)
			.map(alert=>({...alert,action:RadarFarm.alertAction(alert)}));
	}
	page.renderPage({labels:evidence.tabs,state,invalid:parsed.invalid,views:tabs,view,link,
		getSelected:slug=>bySlug.get(slug),detail,setupWhatIf});
}
page.bindNavigation(view,{
 url,render,wideBoard,disclosures,state:()=>state,open:()=>highlightsOpen,
 setOpen:open=>{highlightsOpen=open;}
});
view.addEventListener('click',({target})=>{
 if(target.id==='plan-calendar') {
	const row=bySlug.get(state.selected);
	page.downloadCalendar(planFor(row),row.p,snapshot.as_of);
 }
});
page.bindPortfolio(view,rows,()=>({...settings,chain:state.chain,
 scenarioOdds:(radarSettings.watchOdds??75)/100}),dollars,value=>{
 state.capitalBudget=value;
 return url({});
});
render();
})();
