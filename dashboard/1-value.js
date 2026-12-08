var RadarValue=(()=>{
'use strict';
var inputs=typeof module==='object'?require('./4-value-inputs.js'):RadarInputs;
var{M,family,hasRecord,bySlug,trackedDays,productFlag,valueRange}=inputs;
var{abs,exp,log,max,min,pow,round}=Math;
function classifyTokenRecord(p) {
 if (p.mcap_usd > 0) return 'priced-token-record';
 return hasRecord(p) ? 'token-record' : 'no-token-record';
}
function watchlistChecklist({protocols,watchlist},rows) {
 const ranks=new Map(rows.map(r=>[r.slug,r.rank]));
 const watch=new Set(watchlist);
return protocols.filter(({slug})=>watch.has(slug)).sort((a, b) => b.tvl_usd - a.tvl_usd || bySlug(a, b))
.map(({slug,name})=>({slug,name,rank:ranks.get(slug)}));
}
function radarAlerts(rows,getPlan,{farmWindow,tvlMove,watchOdds,watchShare}) {
 const groups={farm:[],watch:[],tvl:[],age:[]};
for(const row of rows){
	const{p:{change_7d:move},v:{age},watch}=row;
	const base=getPlan(row),{farm_odds:cutoff,launch_odds:odds}=base;
	const add=(rule,value,priority,plan=base)=>groups[rule].push({row,rule,value,priority,plan});
	const gap=odds-cutoff;
if(cutoff!=null&&abs(gap)<=farmWindow/100+Number.EPSILON)add('farm',gap,abs(gap));
if(watch){
 const scenario=getPlan(row, { watchOdds, watchShare });
	const{break_even_odds:cost,launch_odds:chance}=scenario;
if(cost!=null&&cost<chance)add('watch',cost,cost-chance,scenario);
}
if(Number.isFinite(move)&&move&&abs(move)>=tvlMove)add('tvl',move,-abs(move));
if(age!=null)add('age',age,age);
}
return Object.values(groups).flatMap(group=>group
.sort((a, b) => a.priority - b.priority || bySlug(a.row.p, b.row.p)).slice(0, 2));
}
function rankByValue(items) {
 items.sort((a, b) => b.v.implied - a.v.implied || bySlug(a.p, b.p));
 items.forEach((r,i)=>{r.rank=i+1;});
}
function impliedValue(p,fit,asOf,medianAge,haircut) {
 var fam=fit.families[family(p)];
 var growth=fit.growth(p);
 var drift=1+growth/100,tvl=p.tvl_usd*drift;
 var size=pow(tvl/M.ref_tvl,fit.slope);
 var fitted=tvl*fam.multiple*size;
 const age=trackedDays(asOf,p.listed_at);
 const ageUsed=age??medianAge;
 const score=fit.score.F(p,ageUsed);
 var rankScale=fit.rankScale(fam.key,p);
 if(fit.dropped.includes('haircut'))haircut=1;
 var raw=fitted*score*rankScale*haircut;
 var anchor=fit.tvlRidge?.(p,haircut);
 var implied=max(1,round(anchor==null?raw:blendValue(raw,anchor,fit.blendWeight)));

 var apr=fitted*M.drop_share/(tvl*(min(ageUsed,M.season_days)+M.farm_days))*365;
 return {slope:fit.slope,family:fam.key,growth,drift,growth_imputed:p.change_7d==null,fam_multiple:fam.multiple,size_mult:size,
	fitted:round(fitted),age,age_used:ageUsed,score,rankScale,raw,anchor,implied,haircut,
	...valueRange(implied,fit.valueBand),cap_high:round(fitted*fit.band_high),multiple:implied/p.tvl_usd,apr};
}
function blendValue(value,anchor,weight) {
return exp((1-weight)*log(value)+weight*log(anchor));
}
function modelCheck(snap,{calibrate,valueMetrics,tickerFolds,residualBand},medianAge,dropped,bands=true) {
 const{folds,foldOf}=tickerFolds(snap.protocols);
 const score=(outer,test=outer)=>{
	const protocols=snap.protocols.filter(p=>![outer,test].includes(foldOf(p)));
	const fit=calibrate({...snap,protocols},medianAge,dropped,false);
return folds[test].map(p=>({actual:p.mcap_usd,
implied:impliedValue(p,fit,snap.as_of,medianAge,productFlag(p)?M.product_haircut:1).implied}));
};
if(!bands)return valueMetrics(folds.flatMap((_,i)=>score(i)));
 const band=points=>residualBand(points.map(p=>log(p.actual/p.implied)));
 let hits=0;
 const tests=folds.flatMap((_,i)=>{
	const bounds=band(folds.flatMap((_,j)=>j===i?[]:score(i,j)));
return score(i).map(p=>{
 const{low,high}=valueRange(p.implied,bounds);
p.hit=low<=p.actual&&p.actual<=high;
hits+=p.hit;
return p;
});
});
return{...valueMetrics(tests,hits),total:snap.protocols.filter(hasRecord).length,band:band(tests),folds,tests};
}
function valueBacktest(pricedTokens, cutoff) {
 var peers = pricedTokens.filter(function (p) {
  return [p.actual, p.heldOut, p.tvl].every(function (n) { return n > 0 && Number.isFinite(n); });
 });
 if (peers.length <= cutoff) return null;
 function top(key) {
  return peers.sort(function (a, b) {
   return b[key] - a[key] || bySlug(a.p, b.p);
  }).slice(0, cutoff);
 }
 var actual = new Set(top('actual'));
 function hits(key) { return top(key).filter(actual.has, actual).length; }
 return { n: peers.length, modelHits: hits('heldOut'), tvlHits: hits('tvl') };
}
return{...inputs,classifyTokenRecord,watchlistChecklist,radarAlerts,modelCheck,impliedValue,blendValue,rankByValue,valueBacktest};
})();
if(typeof module==='object')module.exports=RadarValue;
