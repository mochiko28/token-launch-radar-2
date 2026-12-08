var RadarFarm=(()=>{
'use strict';
var {M,bySlug,impliedValue}=typeof module==='object'?require('./1-value.js'):RadarValue;
var {abs,floor,max,min,round,sqrt}=Math;
let tables;
function useFarm(t) {tables=t;}
function gas(chain) {return tables.gas[chain]??tables.gas_default;}
function text(key,fields) {return tables.plan_text[key].replace(/\{(\w+)\}/g,(_,field)=>fields[field]);}
function rowDecision(row, plan) {
 const {kind,caution,gap}=alertAction({row,plan});
 if(kind==='farm')return `Farm · ${dollars(plan.capital)} at ${+(100*plan.launch_odds).toFixed(2)}%`;
 const verb=!caution&&gap==null&&plan.net<0?'Skip':'Watch';
 const odds=thresholdOdds(plan.break_even_odds);
 const threshold=odds==='never'?'never at 100%':`${odds} to break even`;
 const cue=caution?'verify token status':`${dollars(plan.drop)} if rewarded`;
 return `${verb} · ${threshold} · ${cue}`;
}
function planWaterfall(drop,cost,minutes,hour,capital,days,launch_odds) {
 drop=cents(drop);cost=cents(cost);
 const labor=cents(minutes/60*hour),carry=cents(capital*M.carry_rate*days/365);
 const all_in=cents(cost+labor+carry),net_if_rewarded=cents(drop-all_in);
 const expected_reward = cents(launch_odds * drop), net = cents(expected_reward - all_in);
 const break_even_odds = drop > 0 ? all_in / drop : null;
 return {drop,launch_odds,expected_reward,cost,labor,carry,all_in,net_if_rewarded,net,break_even_odds,net_per_hour:cents(net/(minutes/60))};
} // Fixed capital
function portfolioPlan(rows,settings) {
 const {deposit=0,hour,chain,odds,scenarioOdds}=settings;
 const farm=[],watch=[];
 for(const row of rows) {
  const {p,v,plan:{autoCap}}=row;
  const run=(launch_odds,capital=min(deposit,autoCap))=>farmPlan(p,{...v,launch_odds},capital,hour,chain);
  const active=odds??v.launch_odds;
  const [decision]=rowDecision(row,run(active,deposit)).split(' ');
  if(decision==='Farm')farm.push([row,run(active)]);
  if(decision==='Watch'&&scenarioOdds!==active){
   const scenario=run(scenarioOdds);
   if(rowDecision(row,scenario).startsWith('Farm '))watch.push([row,scenario]);
  }
 }
 return {farm:totals(farm),watch:totals(watch)};
 function totals(positions) {
  const sum=field=>positions.reduce((n,[,plan])=>n+plan[field],0);
  const allIn=cents(sum('all_in'));
  return {slugs:positions.map(([r])=>r.p.slug),capital:cents(sum('capital')),allIn,
   hours:sum('minutes')/60,noDropLoss:allIn,
   modelNet:cents(positions.reduce((n,[r,p])=>n+cents(r.v.launch_odds*p.drop)-p.all_in,0))};
 }
}
function proRataReward(pool,eligibleDays,tvlDays) {
 return pool * eligibleDays / (tvlDays + eligibleDays);
}
function optimalCapital(cap,evaluate) {
 if(cap<=500)return evaluate(cap);
 let best=evaluate(500);
 for(let capital=2500;capital<cap;capital+=2500){
  const plan=evaluate(capital);
  if(plan.net > best.net)best=plan;
 }
 const end=evaluate(cap);
 return end.net > best.net ? end : best;
}
function farmSensitivity(p,v,hour,chain) {
 const { capital } = farmPlan(p, v, 0, hour, chain);
 return [.5, 1, 2].map(scale => [.25, .5, .75].map(launch_odds =>
  farmPlan(p, { ...v, launch_odds }, capital * scale, hour, chain)));
}
function compareProtocols(a,b) {
 const side=({parts:[base,tvl,growth,age,family,chains,haircut,neutral],implied,plan})=>({
  terms:{'Base & other':base+family+chains+haircut,TVL:tvl,'7d growth':growth,Age:age,'Token score':implied-neutral},
  implied,verdict:plan.verdict,odds:plan.break_even_odds,cost:plan.all_in,reward:plan.expected_reward,net:plan.net
 });
 const left=side(a),right=side(b);
 const gaps=Object.keys(left.terms).map(term=>[term,right.terms[term]-left.terms[term]]);
 const largest=gaps.reduce((best,gap)=>abs(gap[1])>abs(best[1])?gap:best);
 return {left,right,gaps,largest};
}
function farmPlan(p,v,dep,hour,on,share=M.drop_share) {
 var hr=hour??M.hour_usd,{target_cover:target,farm_days:days}=M,reviewMinutes=5;
 var {name,category,chains,tvl_usd:tvl}=p,{caution,launch_odds}=v;
 var main=chains[0],chain=main||'its main chain';
 chains.slice(0,3).forEach(c=>{if(gas(c)<gas(chain))chain=c;});
 if (on && chains.includes(on)) chain = on;
 var kind=category==='Prediction Market'?'predict':/^(Liquid )?Restaking$/.test(category)?'restake':v.family;
 const tvlDays=tvl*v.drift*(min(v.age_used,M.season_days)+days);
 const pool=v.apr*tvlDays/(365*M.drop_share);
 const autoCap = max(.01, floor(min(10_000_000, tvl))/100);
 const selected=dep>0&&Number.isFinite(dep)?position(max(.01,cents(dep))) : optimalCapital(autoCap, position);
 function position(capital) {
	const side=round(capital*100/5)/100,stake=cents(capital-side);
	const tranches=kind==='vault'?[[stake,0],[side,1]]:[[stake,kind==='rwa'?2:0]];
	const eligibleDays=tranches.reduce((a,[n,d])=>a+n*(days-d),0);
	const reward=proRataReward(pool,eligibleDays,tvlDays);
	const st=steps(capital,stake,side),{cost,min:minutes}=total(st,reviewMinutes);
  return {...planWaterfall(share*reward, cost, minutes, hr, capital, days, launch_odds),
	 st,minutes,capital,stake,side,tranches,eligibleDays,reward};
 }
 var {st,minutes,capital,stake,side,tranches,eligibleDays,reward,...waterfall}=selected;
 const[tag,risk]=tables.mechanisms[kind],[,,,checks,stressCase]=tables.act[kind];
 const mechanism=category==='Derivatives'?'PERP':/bridge/i.test(category)?'BRIDGE':tag;
 const preflight=checks+(mechanism==='PERP'?' and the market is perpetual':'');const day0='Day 0';const eligibility=planText(preflight,name,chain,stake,side);
 var{cost,all_in:all,drop,net,expected_reward}=waterfall;const claim=st.at(-1),trip=cost-claim.usd;claim.amount=`${dollars(drop)} est.`;var quote=cents(0.1*drop);
 const exit = {tvl:usd(tvl*.75), odds:thresholdOdds(waterfall.break_even_odds), cap:usd(v.cap_high)};
 st.at(-2).condition=text('unwind',{action:st.at(-2).condition,threshold:exit.tvl,tvl:usd(tvl)});
 claim.condition=text('claim',{fitted:usd(v.fitted),high:exit.cap,coverage:100*M.cap_coverage});
 var limit=quote<=cents(trip)?text('tripLimit',{fee:dollars(trip)}):text('quoteLimit',{fee:dollars(quote)});
st[0].condition=text('preflight',{checks:eligibility,limit});var verdict=farmVerdict(net,all,caution),ratio=expected_reward/all;
 var need=reward*launch_odds>0?target*all/(reward*launch_odds):null;var needed=need==null?'unavailable':`${(need*100).toFixed(1)}%`;
 var beforeTime=caution||verdict==='farm'?'':text('beforeTime',{net:dollars(net+waterfall.labor)});
 var next=text(verdict,{chain})+(caution?' '+tables.plan_text.caution:'');st.unshift(step('Review',`${dollars(capital)} plan`,'Pre-fund',0,reviewMinutes,text('decide',{
caution:caution?`${verdict.toUpperCase()} — ${caution}. `:'',odds:(launch_odds*100).toFixed(1),expected:dollars(expected_reward),net:dollars(net),drop:dollars(drop),all:dollars(all),beforeTime,target,need:needed,
share:share*100,halfShare:share*50,halfCover:(ratio/2).toFixed(2),doubleShare:share*200,doubleCover:(ratio*2).toFixed(2),next}),'Share cut'));var research=null,execution=st;if(verdict==='skip'){const steps=[st[0],
step('Research','$0 funded',day0,0,15,text('research',{checks:eligibility})),step('Check share',`${share*100}% model`,day0,0,15,text('allocation',{name})),
step('Set triggers',`${dollars(target*all)} expected`,day0,0,5,text('trigger',{target,capital:dollars(capital)})),
step('Revisit',`${dollars(capital)} plan`,'Day 30',0,10,text('revisit',{target,confirmation:caution?' and rewards are confirmed':'',fees:dollars(cost),time:mins(minutes)}))];
	const{cost:fees,min}=total(steps,0);research={cost:fees,min,all:fees+min/60*hr};st=steps;}var[stress,,base]=stressCase;var loss={capital,side,stake}[base||'stake']*stressRate(kind);
return{...waterfall,capital,autoCap,stake:capital,mechanism,risk,round_trip:trip,stress,stress_usd:loss,hour:hr,chain,gas:gas(chain),
unroundedDrop:share*reward,eligible:cents(tranches.reduce((a,t)=>a+t[0],0)),eligibleDays,tvlDays,tranches,steps:st,execution,minutes,days,
conditional_apr:waterfall.net_if_rewarded/capital*(365/days),need_share:need,verdict,research,exit,farm_odds:farmThreshold(drop,all,caution)};
 function steps(capital,stake,side) {
const[enter,follow,unwind]=tables.act[kind];const asset=/^(Bitcoin|Lightning)/.test(chain)?'BTC':'USDC';
	const tx=gas(chain),weeks=round(days/7),week='Weeks 1-'+weeks,start='Day 0';const w=tables.weekly[kind],rwa=v.family==='rwa';
	const fill=t=>planText(t,name,chain,stake,side);
var[entry,position,route,entryRule]=enter,[followUp,followAmount,followRule]=follow;
	var positionAmount=n=>`${dollars(n)} ${position.replace('USDC',asset)}`;
return[step('Preflight','$0 funded',start,0,15,'','Stop if checks fail'),step('Fund',`${dollars(capital)} ${asset}`,start,1+tx,15,text('fund',{chain,chainNote:tx<gas(main)?text('cheaper',{main}):''}),'Farm only'),
{...step(entry,positionAmount(stake),rwa?'Days 0-2':start,2*tx,rwa?30:10,fill(entryRule),route),deploy:stake},{...step(followUp,fill(followAmount),w?week:'Day 1',
w?weeks*(side*w[0]+w[1]*tx):kind==='restake'?0:2*tx,w?weeks*10:10,fill(followRule)),deploy:kind==='vault'?side:0},
step('Monitor','1 check/wk',week,weeks*tx,weeks*5,tables.plan_text.weekly),step('Exit',kind==='vault'?`${dollars(capital)} basis`:positionAmount(stake),'Day '+days,2*tx,15,
fill(unwind)),step('Claim','','If rewarded',2*tx,15,'')];}}
function farmVerdict(net,cost,caution) {
if(net<0)return'skip';return!caution&&net>=(M.target_cover-1)*cost?'farm':'marginal';}
function delayCost(plan, row, weeks) {
 const { days, tranches, tvlDays, eligibleDays, unroundedDrop, cost, minutes, hour, capital, launch_odds } = plan;
 const baseFraction = proRataReward(1, eligibleDays, tvlDays);
 const horizon = plan.verdict === 'farm' ? Math.ceil(days / 7) : 0;
 const candidates = Array.from({ length: horizon }, (_, i) => i + 1);
 const prices = weeks.concat(candidates).map(week => {
  const eligible = tranches.reduce((sum, [amount, offset]) => sum + amount * max(0, days - 7 * week - offset), 0);
  const drop = baseFraction ? unroundedDrop * (proRataReward(1, eligible, tvlDays) / baseFraction) : 0;
  // Carry uses the original duration.
  const { net, all_in } = planWaterfall(drop, cost, minutes, hour, capital, days, launch_odds);
  return { week, net, verdict: farmVerdict(net, all_in, row.v.caution) };
 });
 const flip = prices.slice(weeks.length).find(s => s.verdict !== 'farm');
 return { scenarios: prices.slice(0, weeks.length), flip: flip || null };
}
function farmThreshold(drop,cost,caution) {
 function qualifies(odds) {
return farmVerdict(cents(cents(odds*drop)-cost),cost,caution)==='farm';}if(!qualifies(1))return null;if(qualifies(0))return 0;let low=0,high=1;
for(let mid;(mid=(low+high)/2)>low&&mid<high;){if(qualifies(mid))high=mid;else low=mid;}return high;}
function alertAction({row,rule,plan}) {
if(rule==='tvl'||rule==='age')return{kind:'recheck'};const{verdict,net,launch_odds,break_even_odds,farm_odds}=plan;
if(verdict==='farm')return{kind:'farm'};if(row.v.caution)return{kind:'watch',caution:true};const cutoff=net<0?break_even_odds:farm_odds;
if(cutoff!=null&&cutoff<=1)return{kind:'watch',gap:cutoff-launch_odds};return{kind:'watch',cover:M.target_cover};}
function thresholdOdds(odds) {
 if(odds==null||odds>1)return'never';
 const percent=(100*odds).toFixed(2);
 return(+percent/100<odds?(+percent+.01).toFixed(2):percent)+'%';
}
function planText(template,name,chain,stake,side) {
 const asset=/^(Bitcoin|Lightning)/.test(chain)?'BTC':'USDC';const fields={S:dollars(stake),s:dollars(side),N:name,C:chain};return template.replace(/USDC/g,asset).replace(/\{([SsNC])\}/g,(_,key)=>fields[key]);}
function total(steps,min) {
 let cost=0;for(const step of steps){cost+=step.usd;min+=step.min;}return{cost,min};}
function stepText({action,amount,when,min,usd,condition}) {
return`${action} | ${amount} | ${when} · ${mins(min)} | ${dollars(usd)} fee | ${condition}`;}
function mins(minutes) {
 const hours=floor(minutes/60),rest=minutes%60;
 return hours?`${hours}h${rest?` ${rest}m`:''}`:`${rest}m`;
}
function step(action,amount,when,usd,min,condition,preview) {
return{action,amount,when,usd,min,condition,preview};}
function stressRate(kind) {
 var rate=tables.act[kind][4][1];if(kind==='dex')return 1-2*sqrt(1+rate)/(2+rate);return kind==='deriv'?rate*M.farm_days:rate;}
function usd(n) {
 const a=abs(n),sign=n<0?'-$':'$';if(a>=999_950_000)return sign+round(a/1e7)/100+'B';
if(a>=999_500)return sign+round(a/1e5)/10+'M';if(a>=1e4)return sign+round(a/1e3)+'K';return sign+(a>=100?round(a).toLocaleString('en-US'):a.toFixed(2));}
const cents=n=>+n.toFixed(2)||0;
const currency=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format;
const dollars=n=>currency(cents(n));
function allocateBudget(rows,budget,settings) {
 let unfunded=Number.isFinite(budget)?max(0,cents(budget)):0;const funded=[];let expectedNet=0,noDropLoss=0;if(!unfunded)return{funded,unfunded,expectedNet,noDropLoss};const{farm,watch}=portfolioPlan(rows,settings);
 const byYield = (a, b) => b.net / b.capital - a.net / a.capital;
for(const group of[farm,watch]){const ranked=rows.filter(row=>group.slugs.includes(row.p.slug)).map(row=>{
 const capital=min(settings.deposit||row.plan.autoCap,row.plan.autoCap);return{row,...price(row,capital)};}).sort(byYield);for(const position of ranked){
if(!unfunded)break;const{row,capital}=position;const plan=capital<=unfunded?position:price(row,unfunded);const odds=group===farm?settings.odds??row.v.launch_odds:settings.scenarioOdds;
if(plan.net<=0||farmVerdict(cents(cents(odds*plan.drop)-plan.all_in),plan.all_in,row.v.caution)!=='farm')continue;
funded.push({protocol:row.p.name,capital:plan.capital,expectedNet:plan.net,row});unfunded=cents(unfunded-plan.capital);
expectedNet+=plan.unroundedDrop*plan.launch_odds-plan.all_in;noDropLoss+=plan.all_in;}}return{funded,unfunded,expectedNet:cents(expectedNet),noDropLoss:cents(noDropLoss)};
 function price({p,v},capital) {
return farmPlan(p,v,capital,settings.hour,settings.chain);}}
function budgetSchedule(funded,settings) {
 const byDay=(a,b)=>(a.day??Infinity)-(b.day??Infinity);
 const actions=funded.flatMap(schedulePosition).sort(byDay);const weeks=Array.from(Map.groupBy(actions,a=>a.week),([week,entries])=>({week,cost:cents(entries.reduce((sum,a)=>sum+a.cost,0)),
hours:entries.reduce((sum,a)=>sum+a.minutes,0)/60}));return{actions,weeks};
 function schedulePosition(position) {
	const{protocol,capital,row:{p,v}}=position;const plan=farmPlan(p,v,capital,settings.hour,settings.chain);return plan.execution.flatMap(({action,amount,when,usd,min})=>{
 const recurring=/^Weeks 1-(\d+)$/.exec(when);const count=recurring?+recurring[1]:1;const costCents=round(cents(usd)*100);let checkpoint='';
if(action==='Review')checkpoint=`Fund at ≥${thresholdOdds(plan.farm_odds)} launch odds`;
if(action==='Monitor')checkpoint=`Exit review below ${plan.exit.odds} odds`;return Array.from({length:count},(_,i)=>{
	const day=recurring?Math.min(7*i+6,plan.days):when==='If rewarded'?null:+(when.match(/\d+/)?.[0]??0);const cost=(floor(costCents/count)+Number(i<costCents%count))/100;
return{protocol,slug:p.slug,action,amount,when,day,week:day==null?null:floor(day/7)+1,cost,minutes:min/count,checkpoint};});});}}
function budgetStress(funded,settings) {
 const prices=[-50,0,50],odds=[25,null,75];const base=funded.map(({capital,row:{p,v}})=>farmPlan(p,v,capital,settings.hour,settings.chain));
 const grid=odds.map(pct=>prices.map(price=>cents(base.reduce((sum,{unroundedDrop,launch_odds,all_in})=>{const factor=(pct==null?launch_odds:pct/100)*(1+price/100);return sum+(unroundedDrop*factor-all_in);},0))));
 const cost=cents(base.reduce((sum,plan)=>sum+plan.all_in,0));const gross=base.reduce((sum,plan)=>sum+plan.unroundedDrop,0);
 const breakEvenOdds=base.length&&gross>=cost?(cost?cost/gross:0):null;return{prices,odds,grid,breakEvenOdds};}
function valueInterval(row,settings) {
 const{error,plan}=settings,base=row.v.implied;if(error==null)return{low:null,base,high:null};const low=max(1,round(base/error)),high=round(base*error);
const[lowDecision,highDecision]=[low,high].map(value=>{const drop=cents(plan.unroundedDrop*(value/base));
	const net=cents(cents(plan.launch_odds*drop)-plan.all_in);return farmVerdict(net,plan.all_in,row.v.caution);});return{low,base,high,lowDecision,highDecision};}
function growthSensitivity(rows,settings) {
 const{fit,asOf,deposit,hour,chain,odds}=settings;return rows.filter(({p})=>Number.isFinite(p.change_7d)).map(row=>{
	const{p,v}=row;const flat={...p,change_7d:0};const launch_odds=odds??v.launch_odds;const zero={...impliedValue(flat,fit,asOf,v.age_used,v.haircut),launch_odds,caution:v.caution};
	const active=farmPlan(p,{...v,launch_odds},deposit,hour,chain);const plan=farmPlan(flat,zero,deposit,hour,chain);
	const decision=rowDecision(row,active),zeroDecision=rowDecision({...row,p:flat,v:zero,plan},plan);const[action]=decision.split(' · '),[zeroAction]=zeroDecision.split(' · ');
	const changed=action!==zeroAction;const delta=v.implied-zero.implied;return{row,zero:zero.implied,delta,percent:100*delta/zero.implied,
zeroDecision,changed,transition:changed?`${action} → ${zeroAction}`:''};}).sort((a,b)=>abs(b.delta)-abs(a.delta)||bySlug(a.row.p,b.row.p));}
function addDays(date,days) {
return new Date(Date.parse(date)+days*86400000).toISOString().slice(0,10);}
const escapeIcs = text => text.replace(/[\\,;]/g, '\\$&').replace(/\r\n?|\n/g, '\\n');
const weeklyRule = count => `RRULE:FREQ=WEEKLY;COUNT=${count}`;
function calendarEvents({execution,days},startDate,includePreflight) {
return execution.filter(({action})=>(includePreflight||action!=='Preflight')&&action!=='Claim').map(step=>{const{when}=step;const weeks=when.startsWith('Weeks ')?round(days/7):0;
	const day=weeks?days-(weeks-1)*7:when==='Pre-fund'?-1:parseInt(when.split(' ')[1],10);return{...step,date:addDays(startDate,day),weeks};});}
function foldIcsLine(line) {
 const encoder=new TextEncoder();let folded='',bytes=0;for(const character of line){const size=encoder.encode(character).length;if(bytes+size>75){folded+='\r\n ';bytes=1;}folded+=character;bytes+=size;}return folded;}
function planToIcs(plan,protocol,startDate) {
 const stamp=addDays(startDate,-1).replaceAll('-','')+'T000000Z';const uid=`${encodeURIComponent(protocol.slug)}-${startDate}`;
return['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Launch Radar//Farm Plan//EN',...calendarEvents(plan,startDate).flatMap(({action,date,weeks,amount,condition},i)=>[
'BEGIN:VEVENT',`UID:${uid}-${i}@launch-radar`,`DTSTAMP:${stamp}`,`DTSTART;VALUE=DATE:${date.replaceAll('-','')}`,
`SUMMARY:${escapeIcs(`${protocol.name} · ${action}`)}`,`DESCRIPTION:${escapeIcs(`${amount} · ${condition}`)}`,...(weeks?[weeklyRule(weeks)]:[]),'END:VEVENT']),'END:VCALENDAR',''].map(foldIcsLine).join('\r\n');}
function stepProgress(plan, doneIds, today) {
 const{startDate}=plan,done=new Set(doneIds);const dates=new Map(calendarEvents(plan,startDate,true).map(s=>[s.action,s.date]));
 const steps=plan.execution.map(({action:id,deploy=0})=>{const date=dates.get(id)??null;
return{id,date,deploy,status:done.has(id)?'done':date===today?'due':date&&date<today?'overdue':'upcoming'};
});const pending=steps.filter(s=>s.status!=='done');return{steps,done:steps.length-pending.length,next:pending[0]??null,
remaining:cents(pending.reduce((n,s)=>n+s.deploy,0)),overdue:pending.filter(s=>s.status==='overdue').length};}
function allocateCapital(rows,budget,opts) {
return(typeof module==='object'?require('../lib/capital.js'):radarData.split)(rows,budget,{farmPlan,cents,...opts});}
function exitTriggers(plan, row, snapshot) {
 const p = snapshot.protocols.find(p => p.slug === row.p.slug);
 const read = typeof module === 'object' ? require('../lib/exit-reading.js') : radarData.exitReading;
 return [['tvl', p?.tvl_usd], ['odds', row.v.launch_odds], ['cap', p?.mcap_usd]]
  .map(([name, current]) => read(name, plan.exit[name], current));
}
function portfolioExitWatch(plans, rows, snapshot) {
 const summarize = typeof module === 'object' ? require('../lib/portfolio-exits.js') : radarData.portfolioExits;
 return summarize(plans, rows, snapshot, exitTriggers, bySlug);
}
function portfolioSchedule(plans, asOf) {
 const weeks = [[], [], [], []];
 const start = addDays(asOf, 1);
 const ends = [7, 14, 21, 28].map(days => addDays(asOf, days));
 let firstExit = null;
 for (const slug of [...plans.keys()].sort()) {
  const plan = plans.get(slug);
  for (const { action, amount, date, weeks: repeats, min, usd } of calendarEvents(plan, plan.startDate || start, true)) {
   const count = repeats || 1;
   const fees = round(usd * 100);
   for (let i = 0; i < count; i++) {
    const day = addDays(date, i * 7);
    if (day < asOf) continue;
    if (action === 'Exit' && (!firstExit || day < firstExit)) firstExit = day;
    const week = ends.findIndex(end => day < end);
    if (week < 0) break;
    weeks[week].push({ slug, action, amount, date: day, min: min / count,
     usd: (floor(fees / count) + Number(i < fees % count)) / 100, capital: action === 'Fund' ? plan.capital : 0 });
   }
  }
 }
 const { cost, min: minutes } = total(weeks.flat(), 0);
 return { weeks, firstExit, cost: cents(cost), minutes };
}
function portfolioExposure(plans, rows) {
 const chains = new Map(), families = new Map();
 const positions = [];
 let total = 0;
 for (const { p, v } of rows) {
  const plan = plans.get(p.slug);
  if (!plan || !(plan.capital > 0)) continue;
  const capital = round(plan.capital * 100);
  const chain = plan.chain && plan.chain !== 'its main chain' ? plan.chain : 'Chain unreported';
  total += capital;
  chains.set(chain, (chains.get(chain) || 0) + capital);
  families.set(v.family, (families.get(v.family) || 0) + capital);
  positions.push({ slug: p.slug, name: p.name, capital });
 }
 const [chainShares, familyShares] = [chains, families].map(amounts =>
  Array.from(amounts, ([name, capital]) => ({ name, share: 100 * capital / total }))
   .sort((a, b) => b.share - a.share || (a.name < b.name ? -1 : 1)));
 const protocols = positions.sort((a, b) => b.capital - a.capital || bySlug(a, b))
  .map(({ slug, name, capital }) => ({ slug, name, share: 100 * capital / total }));
 const largest = protocols[0] || null;
 const cap = 50;
 return { capital: total / 100, chains: chainShares, families: familyShares, protocols,
  largest, cap, concentrated: Boolean(largest && largest.share > cap) };
}
function fundedWork(plans,net) {
 var minutes = 0, feeCents = 0;
 plans.forEach(function (plan) {
  minutes += plan.minutes;
  feeCents += round(plan.cost * 100);
 });
 return { minutes: minutes, fees: feeCents / 100, netPerHour: minutes ? cents(net * 60 / minutes) : null };
}
return {useFarm,farmPlan,stressRate,stepText,usd,mins,cents,dollars,farmSensitivity,alertAction,rowDecision,thresholdOdds,
 portfolioPlan,allocateBudget,budgetSchedule,budgetStress,valueInterval,growthSensitivity,compareProtocols,addDays,calendarEvents,
 planToIcs,stepProgress,allocateCapital,exitTriggers,portfolioExitWatch,portfolioSchedule,portfolioExposure,fundedWork,delayCost};
})();if(typeof module==='object')module.exports=RadarFarm;
