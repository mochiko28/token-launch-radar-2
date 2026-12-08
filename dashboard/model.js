var RadarModel=(()=>{
'use strict';
var value=typeof module==='object'?require('./1-value.js'):RadarValue;
var farm=typeof module==='object'?require('./2-farm.js'):RadarFarm;
var odds=typeof module==='object'?require('./1-launch.js'):RadarLaunch;
var {modelCheck,fitTokenScore,M,useFamilies,family,clamp,sevenDayGrowth,trackedDays,impliedValue,solve,dot,
hasToken,tokenKey,bySlug,rankByValue,productOf,productFlag,tokenWords,firstWord,LIQUID,valueRange,blendValue}=value;
var {useFarm,farmPlan,stressRate,stepText,usd,mins,cents,dollars}=farm;
var {abs,ceil,exp,floor,imul,log,max,min,round}=Math;
var FAMILIES=[],asc=(a,b)=>a-b;
function use(t) {
FAMILIES=t.families;useFamilies(FAMILIES);useFarm(t);M.hour_usd=t.hour_usd;M.drop_share=t.drop_share;}
function byDate({p:a},{p:b}) {
return a.listed_at<b.listed_at?-1:a.listed_at>b.listed_at?1:bySlug(a,b);}
const pricedPeer=p=>p.mcap_usd>0&&p.tvl_usd>0&&!productOf(p);
function calibrateBase(snap,medianAge,dropped,diagnostics) {
 var growth=dropped.includes('drift')?()=>0:sevenDayGrowth;var slope=!dropped.includes('slope');var eligible=snap.protocols.filter(pricedPeer);
 var pts=Array.from(Map.groupBy(eligible,tokenKey).values(),peers=>{var p=peers.reduce((a,b)=>b.tvl_usd>a.tvl_usd?b:a);
	var tvl=peers.reduce((s,q)=>s+q.tvl_usd,0),mcap=max(...peers.map(q=>q.mcap_usd));var tc=tvl*(1+growth(p)/100);
return{p,tvl,tc,mcap,members:peers.length,f:family(p),x:log(tc/M.ref_tvl),y:log(clamp(mcap/tc,M.ratio_floor,M.ratio_cap)),
sx:log(tvl/M.ref_tvl),sy:log(clamp(mcap/tvl,M.ratio_floor,M.ratio_cap))};});var k=!dropped.includes('capFamily')&&useFamilyMultiples(pts,slope)?M.family_prior:Infinity;
 var full=fitCurve(pts,k,slope);var sorted=diagnostics?pts.map((q,i)=>{q.fit=round(predict(full,q));
	q.loo=predict(fitCurve(pts.filter((_,j)=>j!==i),k,slope),q);return log(q.mcap/q.loo);}).sort(asc):[0];var tail=(1-M.cap_coverage)/2;var score=fitTokenScore(snap,dropped);
return{dropped,growth,k,slope:full.b,elasticity:1+full.b,base:exp(full.all),families:full.fams,n:pts.length,points:pts,score,
rankScale:fitRankScale(pts,full,score.F,snap.as_of,medianAge,dropped),band_low:exp(quantile(sorted,tail)),band_high:exp(quantile(sorted,1-tail))};}
function ridgeWeights(rows,y,penalty) {
 const columns=penalty.map((_,i)=>rows.map(row=>row[i]));const gram=columns.map((x,i)=>columns.map((z,j)=>dot(x,z)+(i===j?penalty[i]:0)));return solve(gram,columns.map(x=>dot(x,y)));}
function fitTvlRidge(points,asOf,medianAge) {
 const features=(p,tvl=p.tvl_usd)=>[1,log(tvl/M.ref_tvl),...FAMILIES.map(([f])=>Number(family(p)===f)),
3*Math.log1p(sevenDayGrowth(p)/100),Number(p.chains.length>1),log(1+(trackedDays(asOf,p.listed_at)??medianAge)/365)];
 const rows=points.map(q=>features(q.p,q.tvl));const y=points.map(q=>clamp(log(q.mcap/(.25*q.tvl)),-3,3));const penalties=[0,points.length,...FAMILIES.map(()=>20),40,40,40];
 const w=ridgeWeights(rows,y,penalties);return(p,haircut)=>.25*p.tvl_usd*exp(dot(w,features(p)))*haircut;}
function calibrate(snap,medianAge=365,dropped=[],diagnostics=true,chronological=false) {
 const fit=calibrateBase(snap,medianAge,dropped,diagnostics);fit.blendWeight=0;if(dropped.includes('tvlBlend'))return fit;const{protocols,as_of}=snap;
 const splits=chronological?datedFolds(protocols):groupedTrainingFolds(protocols);
 const inner=splits.flatMap(([test,train])=>{if(!train.some(pricedPeer))return[];const base=calibrateBase({...snap,protocols:train},medianAge,dropped,false);
	const ridge=fitTvlRidge(base.points,as_of,medianAge);return test.filter(p=>p.tvl_usd>0).map(p=>{const haircut=productFlag(p)&&!dropped.includes('haircut')?M.product_haircut:1;
return{actual:p.mcap_usd,base:impliedValue(p,base,as_of,medianAge,haircut).raw,anchor:ridge(p,haircut)};
});});let best=Infinity;for(let i=0;inner.length&&i<=8;i++){const weight=i/8;const loss=median(inner.map(({actual,base,anchor})=>
abs(log(max(1,round(blendValue(base,anchor,weight)))/actual))));if(loss<best){best=loss;fit.blendWeight=weight;}}if(fit.blendWeight)fit.tvlRidge=fitTvlRidge(fit.points,as_of,medianAge);return fit;}
function tickerFolds(protocols) {
 const key=p=>(p.symbol||tokenKey(p)).toLowerCase();
 const groups=new Map([...new Set(protocols.filter(hasToken).map(key))].map((ticker,i)=>[ticker,i%5]));
 const foldOf=p=>hasToken(p)?groups.get(key(p)):-1;
 const folds=Array.from({length:5},(_,i)=>protocols.filter(p=>foldOf(p)===i&&p.mcap_usd>0));return{folds,foldOf};}
function rankedProtocols(protocols,watch) {
return protocols.filter(p=>!hasToken(p)&&p.tvl_usd>0&&(watch.has(p.slug)||!productOf(p,true)));}
function groupedTrainingFolds(protocols) {
 const{folds,foldOf}=tickerFolds(protocols);return folds.map((test,i)=>[test,protocols.filter(p=>foldOf(p)!==i)]);}
function useFamilyMultiples(pts,slope) {
 var dated=pts.filter(q=>q.p.listed_at).sort(byDate);var cut=floor(dated.length*0.6);
 function score(k) {
	const fit=train=>fitCurve(train,k,slope);
	const error=(f,q)=>abs(log(q.mcap/q.tc)-(f.fams[q.f].ln+f.b*q.x));
  var med = a => exp(quantile(a.sort(asc), 0.5));
	const earlier=fit(dated.slice(0,cut));return[med(pts.map(q=>error(fit(pts.filter(o=>o!==q)),q))),
med(dated.slice(cut).map(q=>error(earlier,q))),med(pts.map(q=>error(fit(pts.filter(o=>o.f!==q.f)),q)))];}const pooled=score(Infinity);return score(M.family_prior).every((miss,i)=>miss<pooled[i]);}
function digest(rows) {
 var h=2166136261;var s=JSON.stringify(rows);for(var i=0;i<s.length;i++)h=imul(h^s.charCodeAt(i),16777619)>>>0;return h.toString(16).padStart(8,'0');}
function quantile(a,t) {var i=(a.length-1)*t,lo=floor(i);return a[lo]+(a[min(lo+1,a.length-1)]-a[lo])*(i-lo);}
function median(values) { return quantile(values.sort(asc), .5); }
function familySummary(rows) {
 const groups=Map.groupBy(rows,({v})=>v.family);
return [...groups.keys()].sort().map(family=>{
 const group=groups.get(family);
 const top=group.reduce((best,row)=>
row.v.implied>best.v.implied||(row.v.implied===best.v.implied&&bySlug(row.p,best.p)<0)?row:best);
return{
family,count:group.length,farmCount:group.filter(({plan})=>plan.verdict==='farm').length,
medianValue:median(group.map(({v})=>v.implied)),top:{slug:top.p.slug,name:top.p.name}};});}
function predict(f,q) {return q.tc*exp(f.fams[q.f].ln+f.b*q.x);}
function fitRankScale(pts,curve,score,asOf,medianAge,dropped) {
if(dropped.includes('rank'))return()=>1;const keys=dropped.includes('rankFamily')?[]:FAMILIES.map(([key])=>key);
 const multichain=!dropped.includes('multichain'),trend=!dropped.includes('rankGrowth');
 const features=(key,p)=>[1,...keys.map(k=>Number(k===key)),
Number(multichain&&p?.chains.length>1),trend?3*Math.log1p(clamp(p?.change_7d??0,-25,40)/100):0];
 const inputs=pts.map(q=>features(q.f,q.p));const penalty=[0,...keys.map(()=>M.rank_ridge),M.rank_feature_ridge,M.rank_feature_ridge];
 const y=pts.map(q=>log(q.mcap/(predict(curve,q)*score(q.p,trackedDays(asOf,q.p.listed_at)??medianAge))));
 const weights=ridgeWeights(inputs,y,penalty);return(key,p)=>exp(dot(weights,features(key,p)));}
function fitCurve(pts,k,slope) {
 var groups=Map.groupBy(pts,q=>q.f);var sxy=0,sxx=0;for(var a of k===Infinity?[pts]:groups.values()){var mx=a.reduce((s,q)=>s+q.x,0)/a.length;var my=a.reduce((s,q)=>s+q.y,0)/a.length;
a.forEach(q=>{sxy+=(q.x-mx)*(q.y-my);sxx+=(q.x-mx)**2;});}var b=slope?clamp(sxx>0?sxy/sxx:0,-0.9,0.2):0;
 var all=0;pts.forEach(q=>{all+=q.y-b*q.x;});all/=pts.length;var fams={};FAMILIES.forEach(([key,label])=>{var a=groups.get(key)||[];
	var s=a.reduce((sum,q)=>sum+(q.y-b*q.x),0);var ln=k===Infinity?all:(s+k*all)/(a.length+k);fams[key]={key,label,multiple:exp(ln),ln};});return{b,all,fams};}
function medianMiss(tests) {
return tests.length?median(tests.map(({actual,implied})=>max(implied/actual,actual/implied))):null;}
function valueMetrics(tests,hits=0) {
 const ranks=a=>a.map(x=>a.reduce((r,y)=>r+Math.sign(x-y),0));
 const x=ranks(tests.map(p=>p.implied)),y=ranks(tests.map(p=>p.actual));const n=tests.length,scale=Math.sqrt(dot(x,x)*dot(y,y));
return{n,miss:medianMiss(tests),inside:n?hits/n:null,rho:scale?dot(x,y)/scale:null};}
function residualBand(errors) {
if(!errors.length)return[1,1];const center=median(errors);const distances=errors.map(e=>abs(e-center)).sort(asc),n=distances.length;
 const radius=distances[min(n,ceil((n+1)*M.value_coverage))-1];return[exp(center-radius),exp(center+radius)];}
function checkPredictions(windows,predictValue=p=>max(1,round(.25*p.tvl_usd))) {
 const tests=[];let hits=0,start,end;for(const[test,earlier]of windows){if(!earlier.length)continue;
	const band=residualBand(earlier.map(p=>log(p.mcap_usd/predictValue(p))));for(const p of test){const implied=predictValue(p),{low,high}=valueRange(implied,band);
 const{mcap_usd:actual,listed_at:date}=p;
hits+=low<=actual&&actual<=high;tests.push({actual,implied});
if(date&&(!start||date<start))start=date;
if(date&&(!end||date>end))end=date;}}return{...valueMetrics(tests,hits),start,end};}
const tokenIds=p=>[tokenKey(p),p.symbol?.toLowerCase()].filter(Boolean);
function datedFolds(protocols) {
 const dated=protocols.filter(p=>p.listed_at);const priced=dated.filter(p=>p.mcap_usd>0&&p.tvl_usd>0);
 const dates=priced.map(p=>p.listed_at).sort();const cuts=[.25,.5,2/3,5/6].map(q=>dates[floor(q*dates.length)]);return cuts.flatMap((start,i)=>{const end=cuts[i+1];
	const test=priced.filter(p=>start<=p.listed_at&&(!end||p.listed_at<end));const ids=new Set(test.flatMap(tokenIds));
	const train=dated.filter(p=>p.listed_at<start&&!tokenIds(p).some(key=>ids.has(key)));return test.length&&train.some(pricedPeer)?[[test,train]]:[];});}
function walkForwardCheck(snap,dropped) {
 const score=(test,protocols)=>{
	const fit=calibrate({...snap,protocols},365,dropped,false,true);return test.map(p=>({...p,implied:impliedValue(p,fit,snap.as_of,365,productFlag(p)?M.product_haircut:1).implied}));
};const folds=datedFolds(snap.protocols);const points=folds.map(([test,train])=>score(test,train));const windows=points.slice(1).map((test,i)=>{const ids=new Set(test.flatMap(tokenIds));
	const independent=p=>!tokenIds(p).some(key=>ids.has(key));
	const prior=folds.slice(0,i+1).flatMap(([held,train],j)=>{const earlier=train.filter(independent);
return earlier.length===train.length?points[j].filter(independent):earlier.some(pricedPeer)?score(held.filter(independent),earlier):[];});return[test,prior];});
return{...checkPredictions(windows,p=>p.implied),baseline:checkPredictions(windows)};}
const valueTerms=[
['slope','Cap TVL slope'],['drift','Cap 7d TVL drift'],['capFamily','Cap family shrinkage'],
['score','Token-record score'],['scoreTvl','Score TVL'],['age','Score tracked age'],['scoreGrowth','Score 7d growth'],['scoreFamily','Score family'],
['rank','Rank calibration'],['rankFamily','Rank family'],['multichain','Rank multichain'],['rankGrowth','Rank 7d growth'],['haircut','Product haircut'],['tvlBlend','TVL ridge blend']];
function termCheck(snap,medianAge) {
 const measure=(dropped,bands)=>({
grouped:modelCheck(snap,{calibrate,valueMetrics,tickerFolds,residualBand},medianAge,dropped,bands),forward:walkForwardCheck(snap,dropped)});const after=measure([],true);
 const terms=valueTerms.map(([id,label])=>{const without=measure([id],false);const deltas=['grouped','forward'].map(split=>['miss','rho'].map(metric=>{
 const a=without[split][metric],b=after[split][metric];return a==null||b==null?null:a-b;}));return{id,label,deltas};});return{terms,after};}
function calibrationPoints(pricedTokens) {
return pricedTokens.map(({p,actual,heldOut,inSample})=>{const outOfFold=heldOut>0&&Number.isFinite(heldOut);
return{slug:p.slug,name:p.name,actual,implied:outOfFold?heldOut:inSample,basis:outOfFold?'grouped five-fold out-of-fold':'in-sample'};});}
function build(snap) {
 var asOf=snap.as_of;
 var watch=new Set(snap.watchlist);var words=tokenWords(snap);var pre=rankedProtocols(snap.protocols,watch);
 const ages=pre.filter(p=>watch.has(p.slug)||!productOf(p))
.map(({listed_at})=>trackedDays(asOf,listed_at)).filter(age=>age!=null).sort(asc);
 var medianAge=ages.length?ages[ages.length>>1]:365;var audit=termCheck(snap,medianAge),fit=calibrate(snap,medianAge);
 var{points,blendWeight}=fit;
 const launch=odds.launchOddsModel(snap,FAMILIES);var{folds,tests,...valueCheck}=audit.after.grouped;var heldOut=new Map(folds.flat().map((p,i)=>[p,tests[i]?.implied]));
 valueCheck.baseline=checkPredictions(folds.map(fold=>[fold,folds.filter(other=>other!==fold).flat()]));valueCheck.walkForward=audit.after.forward;fit.valueBand=valueCheck.band;var rows=pre.map(p=>{
	var flag=productFlag(p),wordMatch=words[firstWord(p.name)],v=impliedValue(p,fit,asOf,medianAge,flag?M.product_haircut:1);v.launch_odds=launch.predict(p);
if(wordMatch)v.caution=`Shares first name word with ${wordMatch}, check token status`;
else if(flag)v.caution=LIQUID.test(p.category)?'Liquid staking: check token status':flag;
else if(/[Vv]\d+(?:\.\d+)?$/.test(p.name))v.caution='Version suffix: check for a shared token';return{p,v,plan:farmPlan(p,v),watch:watch.has(p.slug),below:p.tvl_usd<snap.floor_usd,wordMatch,flag,draws:[]};
});rankByValue(rows);var seed=7,rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647;};for(var d=0;d<M.rank_refits;d++){
	var bs=points.map(()=>points[floor(rnd()*points.length)]),bf=fitCurve(bs,fit.k,true),Fb=fit.score.boot(rnd);
	var scale=fitRankScale(bs,bf,Fb,asOf,medianAge,[]),ridge=blendWeight&&fitTvlRidge(bs,asOf,medianAge);
rows.map(r=>{var{p,v:{family:f,drift,age_used,haircut}}=r,tc=p.tvl_usd*drift;const base=predict(bf,{f,tc,x:log(tc/M.ref_tvl)})*Fb(p,age_used)*scale(f,p)*haircut;
return{r,s:ridge?blendValue(base,ridge(p,haircut),blendWeight):base};}).sort((a,b)=>b.s-a.s||bySlug(a.r.p,b.r.p)).forEach((o,i)=>{o.r.draws.push(i+1);});}
rows.forEach(r=>{var d=r.draws.sort(asc);r.rlo=d[4];r.rhi=d[35];delete r.draws;});
 var priced=points.map(({p,tvl,members,f:fam,fit:fitted,loo,mcap})=>({p,tvl,members,family:fam,fit:fitted,loo:round(loo),actual:mcap,
heldOut:heldOut.get(p),inSample:impliedValue(p,fit,asOf,medianAge,1).implied}))
.sort((a,b)=>b.actual-a.actual||bySlug(a.p,b.p));return{model:M,fit,rows,priced,families:FAMILIES,valueCheck,termCheck:audit,launch};}
function boardRows(radar) {
 var boardRow=typeof module==='object'?require('../lib/board-row.js'):radarData.boardRow;
return radar.rows.map(row=>boardRow(row,stepText,cents));}
function boardScope(row, scope) {
 return{all:true,watch:row.watch,outside:!row.watch,below:row.below,top:row.rank<=20}[scope];}
function band(v,peers=[]) {
 const tick=(tag,n)=>`<${tag} style="left:${min(100,100*n/(v.high||1))}%"></${tag}>`;
return`<span class=band aria-hidden=true>${tick('i',v.low)}${tick('b',v.implied)}${peers.map(cap=>tick('em',cap)).join('')}</span>`;}
function filterSummary(rows,planFor) {
 let farms=0,cost=0,expected=0;for(const row of rows){const{verdict,all_in,net}=planFor(row);farms+=verdict==='farm';cost+=all_in;expected+=net;}
 const value=rows.length?usd(median(rows.map(r=>r.v.implied))):'—';return[[rows.length,'matched'],[value,'median rank value'],[farms,'FARM'],
[dollars(cost),'all-in cost'],[dollars(expected),'expected net']].map(([n,label])=>`<span><b>${n}</b> ${label}</span>`).join(' ');}
function closestPeers(priced,{p,v}) {
	const distance=t=>Math.abs(Math.log(t.tvl/p.tvl_usd));
return[...priced].sort((a,b)=>(a.family!==v.family)-(b.family!==v.family)||distance(a)-distance(b)).slice(0,4);}
function valueBreakdown(row,opts) {
	const{p,v}=row,{fit,asOf}=opts;const reference={...p,tvl_usd:M.ref_tvl,change_7d:0,listed_at:asOf,category:'',chains:p.chains.slice(0,1)};
	const variants=[reference];for(const key of['tvl_usd','change_7d','listed_at','category','chains']){variants.push({...variants.at(-1),[key]:p[key]});}variants.push(p);
	const stages=variants.map(q=>impliedValue(q,fit,asOf,v.age_used,q===p?v.haircut:1).implied);const parts=stages.map((amount,i)=>i?amount-stages[i-1]:amount);
	const total=parts.reduce((sum,amount)=>sum+amount,0);return{parts,total};}
function valueDrivers(row, model) {
 const{parts,total}=valueBreakdown(row,model);
 let positive=null,negative=null;
for (const [index,amount] of parts.entries()){
if (amount>(positive?positive.amount:0)) positive={index,amount};
if (amount<(negative?negative.amount:0)) negative={index,amount};}
return{parts,total,positive,negative};}
function radarSignals(rows, snapshotDate) {
 const asOf=Date.parse(snapshotDate);
 let recent=0,up=0,down=0;
for (const row of rows){
 const p=row.p;
 const days=(asOf-Date.parse(p.listed_at))/86400000;
if (days>=0&&days<=30) recent++;
if (Number.isFinite(p.change_7d)){
if (p.change_7d>=25) up++;
if (p.change_7d<=-25) down++;}}
return{recent,up,down};}
function farmTally(plans) {
 const counts={farm:0,marginal:0,skip:0};
for (const plan of plans) counts[plan.verdict]++;
return counts;}
function valueMix(rows) {
 var groups=Object.create(null),total=0;
rows.forEach(function (row){
 var family=row.v.family;
 var group=groups[family]||(groups[family]={family:family,count:0,value:0});
group.count++;
group.value+=row.v.implied;
total+=row.v.implied;});
 var ranked=Object.keys(groups).map(function (family){return groups[family];});
ranked.sort(function (a,b){return b.value-a.value||(a.family>b.family)-(a.family<b.family);});
return{total:total,groups:ranked};}
function rankStability(rows, cutoff) {
 var hold=0,challengers=0;
rows.forEach(function (row){
if (row.rank<=cutoff&&row.rhi<=cutoff) hold++;
if (row.rank>cutoff&&row.rlo<=cutoff) challengers++;});
return{hold:hold,challengers:challengers};}
function factorAblation(rows, cutoff, refTvl, weight) {
 if(rows.length<=cutoff)return [];
return ['TVL','7d drift','Family','TVL power','Token score','Calibration','Haircut'].map((factor,i)=>{
  const neutral=i?1:refTvl;
  const ranked=rows.map(({p,v,rank})=>{
   const terms=[p.tvl_usd,v.drift,v.fam_multiple,v.size_mult,v.score,v.rankScale,v.haircut];
   let{anchor}=v;
if(anchor!=null&&(!i||i===6))anchor*=neutral/terms[i];
terms[i]=neutral;
   const raw=terms.reduce((a,b)=>a*b);
   const implied=max(1,round(anchor==null?raw:blendValue(raw,anchor,weight)));
return{p,oldRank:rank,v:{implied}};});
rankByValue(ranked);
return [factor,ranked.slice(0,cutoff).filter(r=>r.oldRank<=cutoff).length];});}
function capWins(priced) {
 var n=0,wins=0;
 for (var {actual,heldOut,tvl} of priced) {
  if (![actual,heldOut,tvl].every(x=>Number.isFinite(x)&&x>0)) continue;
  var baseline=tvl/4;
  n++;
  if (max(actual/heldOut,heldOut/actual)<max(actual/baseline,baseline/actual)) wins++;
 }
 return {n,wins};
}
return{closestPeers,use,digest,farmPlan,stressRate,calibrate,build,boardRows,boardScope,filterSummary,band,usd,mins,cents,dollars,quantile,median,valueMetrics,tickerFolds,residualBand,farmSensitivity:farm.farmSensitivity,calibrationPoints,familySummary,valueBreakdown,valueDrivers,radarSignals,farmTally,valueMix,rankStability,factorAblation,capWins};})();if(typeof module==='object')module.exports=RadarModel;
