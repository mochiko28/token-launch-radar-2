var RadarInputs=(()=>{
'use strict';
var DAY=86400000;
var {abs,exp,floor,log,max,min}=Math;
var M={
version:'radar-fit-10',ref_tvl:1e8,ratio_floor:0.02,ratio_cap:20,growth_floor:-30,growth_cap:50,score_ridge:1,family_prior:4,rank_ridge:5,rank_feature_ridge:64,
value_coverage:.8,cap_coverage:.5,rank_refits:40,farm_days:90,carry_rate:0.0423,target_cover:2,season_days:365,product_haircut:0.65};
var FAM_OF={},FAMILIES=[];
function useFamilies(families) {
FAMILIES=families;FAM_OF=Object.fromEntries(families.flatMap(([key,,cats])=>cats.map(c=>[c,key])));}
function family(p) {return FAM_OF[p.category]||'infra';}
function clamp(x,lo,hi) {return max(lo,min(hi,x));}
function valueRange(implied,[lo,hi]=[1,1]) {
 return {low:Math.round(implied*lo),high:Math.round(implied*hi)};
}
var sevenDayGrowth=p=>clamp(p.change_7d??0,M.growth_floor,M.growth_cap);
function hasToken(p) {return p.gecko_id!=null||p.symbol!=null||p.mcap_usd!=null;}
function snapshotTokenStatus(p) {
if(p.mcap_usd>0)return'trading';return hasToken(p)?'recorded':'pre-token';}
function tokenKey(p) {return p.gecko_id||p.symbol||p.slug;}
function bySlug(a,b) {return a.slug<b.slug?-1:a.slug>b.slug?1:0;}
function trackedDays(asOf,listed) {
if(!listed)return null;var d=floor((Date.parse(asOf+'T00:00:00Z')-Date.parse(listed+'T00:00:00Z'))/DAY);return isFinite(d)?max(0,d):null;}
var LIQUID=/^Liquid (Staking|Restaking)$/;
var VERSIONED=/\s([Vv]\d+(\.\d+)?|\d+\.\d+)$/;
var WRAPPED=/\b(wrapped|staked|staking)\b/i;
var EXCHANGE=/^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
function firstWord(n) {return n.toLowerCase().split(/[\s.-]+/)[0];}
function tokenWords(snap) {
 var w=Object.create(null);snap.protocols.forEach(p=>{if(hasToken(p)&&firstWord(p.name).length>=3)w[firstWord(p.name)]=p.name;});return w;}
function productOf(p,forBoard) {
if(p.category==='CEX')return'exchange';if(p.category==='Restaked BTC'||/bridge/i.test(p.category||'')||(!forBoard&&LIQUID.test(p.category)))return p.category.toLowerCase();
if(!forBoard&&VERSIONED.test(p.name))return'versioned pool';if(WRAPPED.test(p.name))return'wrapped or staked';if(EXCHANGE.test(p.name))return'exchange product';return null;}
function productFlag(p) {
if(LIQUID.test(p.category))return'liquid staking: check receipt and governance token status';
 var base=p.name.replace(VERSIONED,'');return base!==p.name?'version suffix: check for a shared token with '+base:'';}
function coverageLedger({protocols},{rows}) {
 const ranked=new Set(rows.map(r=>r.p));
 const watchRanked=rows.filter(r=>r.watch).length;
 const tokens=protocols.filter(hasToken).length;
 const rules=protocols.filter(p=>!ranked.has(p)&&!hasToken(p)).map(p=>productOf(p,true));
 const count=rule=>rules.filter(r=>r===rule).length,noTvl=count(null);
 return {total:protocols.length,ranked:ranked.size,watchRanked,outside:ranked.size-watchRanked,
	tokens,products:rules.length-noTvl,noTvl,cex:count('exchange'),
	bridge:rules.filter(r=>/bridge/.test(r)).length,wrapped:count('wrapped or staked'),
	restaked:count('restaked btc'),exchange:count('exchange product')};
}
function scoreInputs(p,age,families) {
return[1,log(p.tvl_usd/M.ref_tvl),log(1+age/365),log(1+sevenDayGrowth(p)/100)].concat(families.map(([key])=>family(p)===key?1:0));}
function solve(A,v,tolerance=0) {
 var n=v.length;for(var i=0;i<n;i++){if(abs(A[i][i])<=tolerance)continue;
for(var r=0;r<n;r++)if(r!==i){var t=A[r][i]/A[i][i];for(var j=0;j<n;j++)A[r][j]-=t*A[i][j];v[r]-=t*v[i];}}return v.map((x,i)=>abs(A[i][i])>tolerance?x/A[i][i]:0);}
function fitLogit(T,w0,steps=25,ridge=M.score_ridge) {
 var n=T[0].x.length,w=[],it,i,j,g,H;for(i=0;i<n;i++)w.push(w0?w0[i]:0);for(it=0;it<steps;it++){g=w.map((v,i)=>i?-ridge*v:0);H=w.map((v,i)=>w.map((u,j)=>i===j?(i&&ridge?ridge:1e-6):0));
T.forEach(q=>{var pr=sig(dot(w,q.x));for(i=0;i<n;i++){g[i]+=(q.y-pr)*q.x[i];for(j=0;j<n;j++)H[i][j]+=pr*(1-pr)*q.x[i]*q.x[j];}});
	const update=solve(H,g);update.forEach((x,i)=>{w[i]+=x;});if(update.every(x=>Math.abs(x)<1e-10))break;}return w;}
function sig(z) {return 1/(1+exp(-z));}
function dot(w,x) {return x.reduce((s,v,i)=>s+v*w[i],0);}
function fitTokenScore(snap,dropped) {
 var peers=snap.protocols.filter(p=>p.tvl_usd>0&&!productOf(p));var known=peers.map(p=>trackedDays(snap.as_of,p.listed_at)).filter(a=>a!=null).sort((a,b)=>a-b);
 var mid=known[known.length>>1]??365,fams=FAMILIES.slice(0,-1);var features=['intercept','scoreTvl','age','scoreGrowth',...fams.map(()=>'scoreFamily')];
 var active=features.map(term=>!dropped.includes(term)&&!dropped.includes('score'));
 var X=(p,a)=>scoreInputs(p,a,fams).map((x,i)=>active[i]?x:0);
 var ridge=M.score_ridge;var pts=peers.map(p=>{var a=trackedDays(snap.as_of,p.listed_at);return{x:X(p,a??mid),y:hasToken(p)?1:0};});
 var predict=w=>(p,a)=>active[0]?sig(dot(w,X(p,a))):1;
 var w=fitLogit(pts,null,25,ridge),F=predict(w);
 var boot=rnd=>predict(fitLogit(pts.map(()=>pts[floor(rnd()*pts.length)]),w,4,ridge));
return{boot,w,active,ridge,n:pts.length,with_token:pts.filter(q=>q.y).length,F};}
var api={M,useFamilies,family,clamp,valueRange,sevenDayGrowth,hasToken,snapshotTokenStatus,tokenKey,bySlug,trackedDays,LIQUID,firstWord,tokenWords,productOf,productFlag,scoreInputs,fitTokenScore,fitLogit,solve,sig,dot,coverageLedger};
return api;})();if(typeof module==='object')module.exports=RadarInputs;
