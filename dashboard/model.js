"use strict";
const {entries:pairs,fromEntries:object,groupBy,hasOwn,keys,values:vals}=Object,finite=Number.isFinite,
	parse=(n,table,defaults=[])=>object(table.trim().split("\n").map(line=>{
	const [k,...xs]=line.split("|")
	return[k,Array.from({length:Math.max(n,xs.length)},(_,i)=>i<n?+(xs[i]||defaults[i]):xs[i])]
})),
	// Chain | gas USD | funding USD | funding wait minutes | native asset
	chainQuotes=parse(3,`
Ethereum|4.5|9|25|ETH
Bitcoin|3|9|60|BTC
Solana|.08|1.8|8|SOL
Base|.16|.8|8|ETH
Arbitrum|.23|1.2|10|ETH
Optimism|.19|1|10|ETH
Binance|.18|1.2|9
Polygon|.12|.9|9
Avalanche|.3
Monad|.15|1.2||MON
Ink|.17|1.1|10|ETH
Plasma|.14|1.3|14
Hyperliquid L1|.23|1.6|15|HYPE
Sui|.12|1.6||SUI
Aptos|.12
Stellar|.08|1.8
Flare|.16|1.9|15|FLR
Algorand|.09|2||ALGO
Ripple|.12|2.1|14
Tron|1.2|3.5|16
Linea|.24|1.3|15|ETH
Mantle|.22||14
Sonic|.15
Scroll|.25||15|ETH
xDai|.13|1.4
Berachain|.24||15
TON|.25|2|15|TON
Near|.18|2|15|NEAR
Starknet|.26||18|STRK
Celo|.13
zkSync Era|.24||16|ETH
Unichain|.18|1.3
World Chain|.21
Ronin|.21|1.7|15
Sei|.18|1.8|15
Cardano|.32|2.5|20
Plume Mainnet|.24|1.7|16
Arc|.2|1.7|15
Pharos|.25|2|18
CORE|.27|2.3|18|CORE
Bittensor|.32|2.7|18
BSquared|.35|3|22|BTC
Noble|.25|2|15
Mezo|.34|2.6|17|BTC
Qubic||||QU
Stacks||||STX
XDC||||XDC
Bifrost Network||||BNC
Mixin||||XIN
XION||||XION
ZIGChain||||ZIG`,[NaN,1.5,12]),
	fallback=[1.5,5,30],
	rules={
		clip:[-30,30],haircut:.65,year:365,refTvl:1e8,fallbackAge:365,
		oddsRidge:1,capWarmup:25,oddsWarmup:60,
		hourlyUsd:20,depositorShare:.05,tvlShare:.2,
		tickets:[1000,2500,5000,10000,25000,50000],farmRatio:2,
		stressCost:2,stressShare:.5,stressNet:25,checkDays:7,weeklyMins:2,routeMins:6,verifyMinutes:8,
		exitTvlShare:.75,exitMins:10,exitQ:.1,
		horizons:[30,90,180,365],riskFreeRate:.04,testUsd:80,testMinutes:6,
		claimMins:8,claimTx:2,
		peerCount:3,categoryGap:1,familyGap:.45
	},
	{hourlyUsd,refTvl,haircut,year,claimTx,claimMins,riskFreeRate,depositorShare,farmRatio,tickets,tvlShare,exitTvlShare,weeklyMins,testUsd,horizons,checkDays}=rules,
	{routePlays,carryYieldCategories,rehearsals}=typeof module==="object"?require("../farm-routes.js"):LaunchRadarData.routeOverrides,
	baseYield=.03,baseYieldFor=category=>carryYieldCategories.includes(category)?baseYield:0,
	// Family | setup tx | slippage bps | entry minutes | entry | instructions | checks | categories
	methods=parse(3,`
Lending|3|4|9|supply|to deepest stablecoin market. If borrowing, <30% LTV|utilization, LTV|Lending|Uncollateralized Lending|Collateral Markets|Collateral Management
Vault|3|12|12|enter|if eligible|exits|Yield|Farm|Indexes|Options Vault|CeDeFi
LP|4|30|14|pair|in deepest pool. Stay in range|depth, range|Dexs
Perps|4|25|14|post|as margin. 1 unlevered min-size round trip/wk if needed|fills, margin|Derivatives|Synthetics|Options|Interest Rate Derivatives
Staking|3|12|11|stake|in eligible pool|slashing, unbonding|Liquid Staking|Staking Pool|Token Locker|Governance Incentives
RWA|3|25|16|subscribe with|in eligible product with open redemptions|NAV, redemption dates|RWA
Stablecoin|4|18|13|supply|to deepest reserve|peg, liquidity|Algo-Stables|Dual-Token Stablecoin|Stablecoin Issuer|Reserve Currency
Network|3|15|13|deposit|and verify settlement|return liquidity|Chain|Payments|Decentralized BTC|Anchor BTC|Cross Chain Bridge
Insurance|3|25|14|supply|to underwriting pool|claims, exit queue|Insurance
Other|3|20|13|deposit|in the rewards product|eligible balance`),
	plays=parse(0,routePlays),
	{abs,ceil,exp,expm1,floor,log,log1p,max,min,round,sqrt}=Math,
	dict=(ks,read)=>object(ks.map(k=>[k,read(k)])),unique=items=>[...new Set(items)],
	same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),
	DAY=86_400_000,
	familyOf=new Map(pairs(methods).flatMap(([family,cols])=>cols.slice(6).map(cat=>[cat,family])))
for(const [cat,[,,,family]] of pairs(plays)) if(family) familyOf.set(cat,family)
const products=["Bridge","Canonical Bridge","Cross Chain Bridge","Restaked BTC"],
	liquid=["Liquid Staking","Liquid Restaking"],
	version=/\s+(?:v\s*\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i,
	idPrefix=/^(wrapped|bridged|staked|restaked|savings)-/i,
	sum=nums=>nums.reduce((sum,n)=>sum+n,0),slugOf=p=>p?.slug,slugSet=rs=>new Set(rs.map(slugOf)),asc=(a,b)=>a-b,byText=(a,b)=>(a>b)-(a<b),bySlug=(a,b)=>byText(a.slug,b.slug),
	rankBy=k=>(a,b)=>b[k]-a[k]||bySlug(a,b),
	limit=(value,low,high)=>min(high,max(low,value)),lower=(a,b)=>finite(a)&&finite(b)&&a<b,
	count=(rs,test)=>rs.filter(test).length,
	byGrade=rs=>countBy(rs,grades,"verdict"),
	firstWord=({name})=>name.toLowerCase().match(/[\p{L}\p{N}]+/u)?.[0],
	hasCap=p=>p.mcap_usd>0,hasToken=p=>hasCap(p)||!!(p.gecko_id||p.symbol),
	score=(cap,age=1,issuer=1)=>max(1,round(cap*age*issuer)),
	moneyFmt=opts=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",...opts}).format,usd=moneyFmt(),
	short=moneyFmt({notation:"compact",maximumFractionDigits:2}),
	integer=n=>round(n).toLocaleString("en-US"),whole=n=>"$"+integer(n),
	pct=(n,d=2)=>(n*100).toFixed(d)+"%",
	wage=mins=>mins*hourlyUsd/60,
	reviewDate=asOf=>new Date(Date.parse(asOf)+checkDays*DAY).toISOString().slice(0,10),
	checks=checks=>pairs(checks).map(([name,pass])=>({name,pass:!!pass}))
function quant(ns,q=.5){
	if(!ns.length) return null
	const xs=ns.toSorted(asc),i=(xs.length-1)*q,w=i%1
	return xs[floor(i)]*(1-w)+xs[ceil(i)]*w
}
const issuerFactor=flags=>flags.length?haircut:1,issuerLabel="issuer factor",
	liquidFlag="Liquid staking/restaking",issuers=rs=>new Set(rs.filter(hasToken).map(firstWord)),
	flagsFor=(p,words)=>[words.has(firstWord(p))&&"Recorded issuer match",
		liquid.includes(p.category)&&liquidFlag,version.test(p.name)&&"Versioned name"].filter(Boolean),
	valueInputs=({tvl_usd:tvl,change_7d:change})=>{
		const growth=limit(change??0,...rules.clip)
		return{growth,rawSize:log(tvl/refTvl),size:log(tvl*(1+growth/100)/refTvl)}
	}
function prepare({protocols,as_of,watchlist:list}){
	const asOf=Date.parse(as_of),words=issuers(protocols)
	return protocols.map(p=>{
		const {category:cat,name,gecko_id:id}=p,
			family=familyOf.get(cat)||"Other",
			isLiquid=liquid.includes(cat),
			stamp=Date.parse(p.listed_at),
			date=finite(stamp)?stamp:null,
			ageDays=date===null?null:max(1,floor((asOf-date)/DAY)),
			receipt=name.match(/\b(?:wrapped|bridged|staked)\b/i)?.[0]||(!isLiquid&&name.match(/\bstaking\b/i)?.[0]),
			excluded=products.includes(cat)||receipt?"product":cat==="CEX"?"exchange":null,
			recorded=hasToken(p),
			watchlist=list.includes(p.slug),
			flags=recorded?[]:flagsFor(p,words),
			reason=hasCap(p)?"cap":recorded?"id":!excluded?"pre":watchlist?"watch":excluded,
			status=reasons[reason][0],
			nameRule=[receipt,...flags.filter(f=>f!==liquidFlag)].filter(Boolean).join(" · ")
		return{...p,...valueInputs(p),family,date,ageDays,flags,
			product:!!excluded,excludedCap:!!excluded||isLiquid||idPrefix.test(id),watchlist,recorded,status,reason,nameRule,
			placebo:hash32(p.slug)/0xffffffff*2-1}
	})
}
const screened=p=>!p.product,tokenKey=({gecko_id:id,symbol,slug})=>id?"gecko:"+id:symbol?"symbol:"+symbol:slug,
	peers=traded=>vals(groupBy(traded.filter(p=>!p.excludedCap).sort(rankBy("tvl_usd")),tokenKey))
		.map(([p])=>({...p,response:log(p.mcap_usd)})).sort(bySlug),
	medAge=rs=>quant(rs.map(p=>p.ageDays).filter(finite))??rules.fallbackAge,
	logAge=d=>log(d/year)
function solve({matrix,target}){
	const rs=matrix.map((r,i)=>[...r,target[i]]),n=rs.length
	for(let c=0;c<n;c++){
		let pivot=c
		for(let r=c+1;r<n;r++) if(abs(rs[r][c])>abs(rs[pivot][c])) pivot=r;
		[rs[c],rs[pivot]]=[rs[pivot],rs[c]]
		const scale=rs[c][c]
		for(let j=c;j<=n;j++) rs[c][j]/=scale
		for(let r=0;r<n;r++) if(r!==c){
			const factor=rs[r][c]
			for(let j=c;j<=n;j++) rs[r][j]-=factor*rs[c][j]
		}
	}
	return rs.map(r=>r[n])
}
const dot=(row,coef)=>row.reduce((sum,x,i)=>sum+x*coef[i],0),
	zero=n=>Array(n).fill(0),
	normal=pen=>{
	const target=zero(pen.length)
	return{target,matrix:pen.map((v,i)=>target.with(i,v))}
}
function accum({matrix,target},x,resid,w=1){
	for(let i=0;i<x.length;i++){
		const xi=x[i],row=matrix[i]
		target[i]+=xi*resid
		if(xi!==0) for(let j=0;j<x.length;j++) row[j]+=xi*x[j]*w
	}
}
const usesAge=form=>form==="direct"||form==="pooled"
function fitCap(pts,form,omit={}){
	const age=usesAge(form)?medAge(pts):0,
		families=age&&form==="pooled"?unique(pts.map(familyKey)):[],
		shrink=sqrt(pts.length),fit={age,families,omit},
		eq=normal([1e-8,...(omit.slope?[]:[1e-8+shrink]),...(omit.tiedGrowth?[shrink]:[]),
			...(age?[shrink,...families.map(()=>4*shrink)]:[]),
			...(omit.placebo?[shrink]:[])])
	for(const p of pts){
		const x=capX(fit,p)
		accum(eq,x,p.response-(omit.slope?x.splice(1,1)[0]:0))
	}
	const coefs=solve(eq)
	if(omit.slope) coefs.splice(1,0,1)
	return{...fit,coefs}
}
function capX({age,families,omit},p){
	// Projected log TVL equals raw log TVL plus log(1 + clipped growth).
	const x=[1,omit.growth||omit.tiedGrowth?p.rawSize:omit.tvl?p.size-p.rawSize:p.size]
	if(omit.tiedGrowth) x.push(p.size-p.rawSize)
	if(age){
		const a=logAge(p.ageDays??age)
		x.push(a,...families.map(f=>p.family===f?a:0))
	}
	if(omit.placebo) x.push(p.placebo)
	return x
}
const capFor=(fit,p)=>exp(dot(capX(fit,p),fit.coefs))
function folds(pts,walk,warm,group=p=>p){
	if(!walk) return Array.from(Map.groupBy(pts,group).values(),test=>[pts.filter(p=>!test.includes(p)),test])
		.filter(([train])=>train.length)
	const dated=pts.filter(p=>p.date!==null).sort((a,b)=>a.date-b.date||bySlug(a,b)),splits=[]
	let i=0
	for(const test of Map.groupBy(dated,p=>p.date).values()){
		if(i>=warm) splits.push([dated.slice(0,i),test])
		i+=test.length
	}
	return splits
}

const wide=80,bands=[wide,50],levels=[.1,.9,.25,.75],familyKey=p=>p.family,laneOf=p=>p.status,
	covPct=({n,hits})=>n?pct(hits/n,0):"—",
	rangeSummary=split=>"Range held "+pairs(split).map(([k,{Pooled:b}])=>`${covPct(b)} (n ${b.n}) ${k==="walk"?"date":k}`).join(" · ")+
		` · nominal ${wide}%`+(vals(split).some(({Pooled:{hits,n}})=>100*hits<(wide-10)*n)?" · ranges run narrow":""),
	byFamily=rs=>groupBy(rs,familyKey),
	bandClass=(groups,f)=>groups[f]?.length>=8?f:"Other",
	bandFor=(bounds,f)=>bounds[f]??bounds.Pooled
function bandsFor(folds){
	const rows=rowsOf(folds),groups=byFamily(rows),kind=f=>bandClass(groups,f),kinds=groupBy(rows,r=>kind(r.family)),
		errors=rows.map(r=>r.shipped),pooled=levels.map(q=>quant(errors,q)??0),
		local=dict(keys(kinds),k=>{
			const es=kinds[k].map(r=>r.shipped),n=es.length
			return levels.map((q,i)=>(n*quant(es,q)+8*pooled[i])/(n+8))
		})
	return{...dict(keys(groups),f=>local[kind(f)]),Pooled:pooled}
}
function coverageFor(folds,groups,i){
	const result={Pooled:{n:0,hits:0}}
	for(const {inner,rows,bounds} of folds) if(inner.length) for(const {family,confirmed} of rows){
		const band=bandFor(bounds,family),kind=bandClass(groups,family)
		for(const stats of [result.Pooled,result[kind]??={n:0,hits:0}]){
			stats.n++
			stats.hits+=band[i]<=confirmed&&confirmed<=band[i+1]
		}
	}
	return result
}
const forms={current:"Full token odds",direct:"Age power on cap",pooled:"Family-pooled age power",shrink:"Shrunk token odds"},
	testNames={walk:"Walk-forward",family:"Leave-one-family-out"},
	modes=keys(testNames),terms=["tvl","growth","placebo","age"],
	byTest=read=>dict(modes,read),
	rangeCoverage=(tests,groups)=>dict(bands,p=>byTest(k=>coverageFor(tests[k],groups,p===wide?0:2))),
	weights=[.125,.25,.5,.75,1],
	mixFor=(form,w)=>form==="current"?1:form==="shrink"?w:0,
	ageMul=(s,w)=>1-w*(1-s),
	formKeys=keys(forms).concat("flat"),capForms=formKeys.slice(0,-2),variants=[...capForms,...weights]
function rescore({inputs,rows},cap,weight,key){
	inputs.forEach(([p,odds,issuer],i)=>{
		rows[i][key]=p.response-log(score(capFor(cap,p),ageMul(odds,weight),issuer))
	})
}
function fitFold(fold,kinds,omit){
	const {train}=fold,base=fitCap(train,null,omit)
	for(const k of kinds) rescore(fold,usesAge(k)?fitCap(train,k,omit):base,k==="current"?1:+k||0,k)
}
const rowsOf=fs=>fs.flatMap(f=>f.rows),allFolds=tests=>vals(tests).flat(),
	missOf=(rows,k)=>rows.length?exp(quant(rows.map(r=>abs(r[k])))):null,
	scoresFor=(tests,kinds)=>{
		const errors=byTest(k=>rowsOf(tests[k]))
		errors.pooled=allFolds(errors)
		return dict(kinds,f=>dict(keys(errors),k=>missOf(errors[k],f)))
	},
	pickForm=({flat,...scores})=>keys(scores).filter(f=>modes.every(k=>lower(scores[f]?.[k],flat[k])))
		.sort((a,b)=>scores[a].pooled-scores[b].pooled)[0]
function innerMiss(folds,omit){
	for(const fold of allFolds(folds)) fitFold(fold,variants,omit)
	return scoresFor(folds,["flat",...variants])
}
const bestMix=(scores,k)=>scores[weights[0]]?.[k]==null?.5:
	weights.reduce((a,b)=>scores[b][k]<scores[a][k]?b:a),
	chooseForm=(scores,omit)=>omit.age?"neutral":
		pickForm(omit.shrink?{...scores,shrink:null}:scores)??"current"
function testValue(pts,all,config,cache=new Map){
	const {omit}=config,tests=testFolds(pts,all,rules.capWarmup),
		ship=(folds,form,weight)=>folds.forEach(f=>rescore(f,fitCap(f.train,form,omit),weight,"shipped"))
	function testFolds(pts,all,warm=12){
		return byTest(k=>folds(pts,k==="walk",warm,familyKey).map(([train,test])=>{
			const held=new Set(test.map(tokenKey)),{date,family}=test[0],
				pool=all.filter(p=>!held.has(tokenKey(p))&&(k==="walk"?p.date!==null&&p.date<date:p.family!==family)),
				ratio=quant(train.map(p=>p.mcap_usd/p.tvl_usd)),
				screen=pool.filter(screened),key=screen.map(slugOf).join("\n"),
				odds=cache.get(key)??fitOdds(screen,config),words=issuers(pool)
			cache.set(key,odds)
			return{train,eligible:pool,screen,
				inputs:test.map(p=>[p,oddsAt(odds,p),issuerFactor(flagsFor(p,words))]),
				rows:test.map(p=>({family:p.family,flat:p.response-log(p.tvl_usd*ratio)}))}
		}))
	}
	for(const k of modes) for(const fold of tests[k]){
		const inner=testFolds(fold.train,fold.eligible),scores=innerMiss(inner,omit),
			w=bestMix(scores,k),mix=bestMix(scores,"pooled"),
			form=chooseForm(dict(formKeys,f=>scores[f==="shrink"?mix:f]),omit),
			weight=mixFor(form,mix)
		fold.inner=inner.family
		fold.choice={form,weight,scores}
		ship(fold.inner,form,weight)
		fold.bounds=bandsFor(fold.inner)
		fitFold(fold,new Set([...capForms,w,mix,"neutral"]),omit)
		for(const row of fold.rows){
			row.shrink=row[w]
			row.confirmed=row[form==="shrink"?mix:form]
		}
	}
	const fits=scoresFor(tests,formKeys),
		form=chooseForm(fits,omit),inner=testFolds(pts,all),
		weight=form==="shrink"?bestMix(innerMiss(inner,omit),"pooled"):mixFor(form,0),
		fit=fitCap(pts,form,omit)
	ship(inner.family,form,weight)
	const coverage=rangeCoverage(tests,byFamily(pts))
	return{tests,candidates:fits,form,weight,fit,headline:confirmed(tests),ranges:{
		bounds:bandsFor(inner.family),coverage,summary:rangeSummary(coverage[wide])}}
}
const confirmed=tests=>byTest(k=>{
	const rows=rowsOf(tests[k])
	return{miss:missOf(rows,"confirmed"),flat:missOf(rows,"flat"),n:rows.length}
}),
	sigmoid=x=>1/(1+exp(-limit(x,-35,35))),
	chanceAt=hazard=>-expm1(-hazard),
	oddsX=({age,features},p,d=p.ageDays??age)=>[1,
		...[p.rawSize,log1p(p.growth/100),p.placebo,logAge(d)]
			.filter((_,i)=>features.includes(terms[i]))]
function fitOdds(pts,{dropped=[],baseline=false,exponential=false,omit}){
	const features=baseline?["tvl"]:terms.filter(k=>!dropped.includes(k)&&(k==="placebo"?omit?.oddsPlacebo:!exponential||k!=="age")),
		fit={age:medAge(pts),features,baseline,exponential,dropped},inputs=pts.map(p=>[oddsX(fit,p),exponential?logAge(p.ageDays??fit.age):0,p.recorded]),
		pen=[1e-6,...features.map(()=>rules.oddsRidge)],
		shape=pen.length-1
	let beta=zero(pen.length)
	for(let i=0;i<(baseline?20:100);i++){
		const eq=normal(pen)
		eq.target=beta.map((c,j)=>-c*pen[j])
		for(const [x,offset,y] of inputs){
			const linear=dot(x,beta)+offset
			if(baseline){
				const p=sigmoid(linear)
				accum(eq,x,y-p,p*(1-p))
				continue
			}
			const hazard=exp(linear)
			if(!y){
				accum(eq,x,-hazard,hazard)
				continue
			}
			if(hazard>40) continue
			const p=chanceAt(hazard),slope=hazard*exp(-hazard)/p
			accum(eq,x,slope,slope*(hazard/p-1))
		}
		let delta=solve(eq)
		// Re-solve the free coefficients when the step hits the shape bound.
		if(features.includes("age")&&beta[shape]+delta[shape]<0){
			eq.target[shape]=-beta[shape]
			eq.matrix[shape]=zero(pen.length).with(shape,1)
			delta=solve(eq)
		}
		if(max(...delta.map(abs))<1e-8) break
		// Dampen large steps on the log-hazard scale.
		const scale=baseline?1:max(1,...inputs.map(([x])=>abs(dot(x,delta))))
		beta=beta.map((c,j)=>c+delta[j]/scale)
	}
	return{...fit,beta}
}
// Cumulative hazard grows linearly with age under the exponential baseline.
const oddsIndex=(fit,p,d=p.ageDays??fit.age)=>dot(oddsX(fit,p,d),fit.beta)+(fit.exponential?logAge(d):0),
	oddsAt=(fit,p)=>fit.baseline?sigmoid(oddsIndex(fit,p)):chanceAt(exp(oddsIndex(fit,p))),
	oddsShape=fit=>fit.exponential?1:fit.beta.at(-1),
	launch=(fit,p,h,d=p.ageDays??fit.age)=>chanceAt(exp(oddsIndex(fit,p,d))*expm1(oddsShape(fit)*log1p(h/d)))
function series(fit,p,h){
	const age=p.ageDays??fit.age,end=max(1000,ceil(age/80)*100),
		days=unique([age,...Array.from({length:41},(_,i)=>1+(end-1)*(i/40)**2)]).sort(asc)
	return{age,end,points:days.map(d=>[d,launch(fit,p,h,d)])}
}
const refM=refTvl/1e6,
	capBase=({coefs:[base]})=>exp(base)
function equationFor(fit,p){
	const {coefs:[,slope,ownGrowth],omit}=fit,start=omit.tiedGrowth?3:2
	return [capBase(fit)/1e6,p.tvl_usd/1e6,slope,
		["growth",exp((p.size-p.rawSize)*(omit.tiedGrowth?ownGrowth:slope))],
		fit.age?["age",exp(dot(capX(fit,p).slice(start),fit.coefs.slice(start)))]:["odds factor",p.valueAge],
		...(p.issuer===1?[]:[[issuerLabel,p.issuer]])]
}
function aucTest(splits,config){
	const scored=splits.flatMap(([train,test])=>{
		const fit=fitOdds(train,config)
		return test.map(p=>[p.recorded,oddsAt(fit,p)])
	}),{true:pos=[],false:neg=[]}=groupBy(scored,r=>r[0])
	let wins=0
	for(const [,high] of pos) for(const [,low] of neg) wins+=high>low?1:high===low?.5:0
	const n=scored.length,pairs=pos.length*neg.length
	return{auc:pairs?wins/pairs:null,brier:n?sum(scored.map(([y,p])=>(p-y)**2))/n:null,n}
}
const oddsSplits=pts=>({loo:folds(pts),walk:folds(pts,true,rules.oddsWarmup),family:folds(pts,false,0,familyKey)}),
	placeboLabel="Placebo (random)",
	termNames={tvl:"TVL",growth:"7-day growth",age:"Tokenless days",slope:"TVL slope",shrink:"Shrink weight",
		tiedGrowth:"Growth slope (own vs TVL-tied)",
		placebo:placeboLabel,shape:"Weibull shape",oddsGrowth:"Odds growth",oddsTvl:"Odds TVL",
		oddsPlacebo:placeboLabel},
	required=["tvl","growth","age"],oddsTerms={oddsGrowth:"growth",oddsTvl:"tvl"},
	// The term names list value terms first, then odds terms.
	valueTerms=keys(termNames).slice(0,7),oddsChoices=keys(termNames).slice(7)
function testOdds(pts,all){
	const screen=all.filter(screened),splits=oddsSplits(screen),comparisons={},
		oddsFor=(config,k)=>aucTest(splits[k],config)
	let config={dropped:[],exponential:false,omit:{}},cache=new Map,value=testValue(pts,all,config,cache)
	for(const term of ["shape",...keys(oddsTerms),"slope","shrink",...required,"tiedGrowth","placebo","oddsPlacebo"]){
		const shape=term==="shape",feature=oddsTerms[term],oddsControl=term==="oddsPlacebo",
			control=term==="placebo"||oddsControl,oddsOnly=feature||oddsControl,
			untie=term==="tiedGrowth",
			drop=feature??(["tvl","growth"].includes(term)?term:null),
			trial={dropped:drop?unique([...config.dropped,drop]):config.dropped,
				exponential:shape||config.exponential,omit:shape||feature?config.omit:{...config.omit,[term]:true}},
			nextCache=shape||drop||oddsControl?new Map:cache,next=testValue(pts,all,trial,nextCache),
			[included,without]=(control||untie?[next,value]:[value,next]).map(v=>v.headline),
			missPass=modes.every(k=>lower(included[k].miss,without[k].miss)),
			oddsPairs=(shape||oddsOnly)&&modes.map(k=>(control?[trial,config]:[config,trial]).map(c=>oddsFor(c,k))),
			oddsPass=oddsPairs&&oddsPairs.every(([a,b])=>{
				const auc=lower(b.auc,a.auc),brier=lower(a.brier,b.brier)
				return shape?auc||brier:auc&&brier
			}),
			keep=oddsOnly?oddsPass:missPass||oddsPass,
			decision=required.includes(term)?"required input":keep?"kept":"dropped",
			brier=oddsPairs&&oddsPairs.map(pair=>pair.map(p=>p.brier)),
			betterBrier=brier&&brier.every(([a,b])=>lower(a,b))
		let reason=""
		if(shape&&keep&&!betterBrier)
			reason=oddsPairs.every(([a,b])=>lower(b.auc,a.auc))?"AUC":oddsPass?"AUC/Brier":"value miss"
		if(oddsOnly&&(keep||betterBrier)) reason="AUC"
		comparisons[term]={with:included,without,decision,control,brier,reason}
		if(untie) comparisons[term].beta=next.fit.coefs[2]
		if(!control&&decision===(untie?"kept":"dropped")) [config,cache,value]=[trial,nextCache,next]
	}
	const validation=dict(keys(splits),k=>{
		const {auc:tvl,brier:tvlBrier}=oddsFor({baseline:true},k)
		return{...oddsFor(config,k),tvl,tvlBrier}
	})
	return{value,fit:fitOdds(screen,config),validation,comparisons}
}
function peersOf({rawSize,category,family},pts){
	const gap=p=>abs(p.rawSize-rawSize)+(p.category===category?0:p.family===family?rules.familyGap:rules.categoryGap)
	return pts.toSorted((a,b)=>gap(a)-gap(b)||bySlug(a,b)).slice(0,rules.peerCount)
}
const routeFor=(chains,tx)=>chains.map(name=>{
	const quote=chainQuotes[name],[gas,funding,fundWait]=finite(quote?.[0])?quote:fallback
	return{name,gas,funding,fundWait,total:funding+gas*(tx+claimTx)}
}).sort((a,b)=>a.total-b.total||a.fundWait-b.fundWait||byText(a.name,b.name))[0],
	poolShare=(fp,cap)=>cap/(fp.rivalTvl+cap)
function priceFarm(fp,cap,{horizon:h=fp.horizon,quote=fp.quote,cost=1,share=1,q=fp.chances[h]}={}){
	const {entryGas,exitGas,slippage,delay,lockup}=quote,
		{prepMins,exitMins,chain:{funding,gas:txGas}}=fp,
		checkMins=floor(h/checkDays)*weeklyMins,baseMins=prepMins+exitMins+checkMins,
		hold=max(h,lockup)+delay,
		costs={
			gas:(fp.probeGas+entryGas+exitGas)*cost,
			funding:funding*cost,
			slip:(cap+testUsd)*slippage/100*cost,
			labor:wage(baseMins)*cost,
			carry:cap*((riskFreeRate-fp.baseYield)*hold/year)*cost
		},
		loss=sum(vals(costs)),
		drop=fp.grossCap*poolShare(fp,cap)*depositorShare*share,
		// Claim and sell labor is incurred only if a token launches.
		claimCost=(txGas*claimTx+wage(claimMins)+drop*slippage/100)*cost,
		payoff=drop-claimCost,
		multiple=q*payoff/loss,
		verdict=multiple<1?"SKIP":multiple>=farmRatio&&!fp.flagged?"FARM":"MARGINAL",
		net=q*payoff-loss
	return{capital:cap,horizon:h,q,cost:loss,...costs,hold,drop,claimCost,
		prepMins,exitMins,checkMins,mins:baseMins+claimMins,noToken:-loss,tokenNet:payoff-loss,net,verdict}
}
function chooseFarm(fp,quote=fp.quote,h=0){
	const best=rows=>rows.reduce((a,b)=>b.net>a.net?b:a),ladder=tickets.map(cap=>(h?[h]:horizons).map(horizon=>priceFarm(fp,cap,{quote,horizon}))),
		farm=ladder.map(r=>r.filter(isFarm)).find(r=>r.length)
	if(farm) return best(farm)
	const trials=ladder.slice(0,-1),test=trials.map(best).find(p=>p.net>=0),quotes=trials.flat()
	return test?{...test,verdict:"MARGINAL"}:
		{capital:0,net:0,cost:0,verdict:"SKIP",trial:quotes.reduce((a,b)=>cashApr(b)<cashApr(a)?b:a),
			cheapestTest:quotes.reduce((a,b)=>b.cost<a.cost?b:a)}
}
const stages={SKIP:"Watch",MARGINAL:"Test",FARM:"Farm"},
	firstAction=({verdict,capital,horizon})=>stages[verdict]+(capital?` · ${whole(capital)} · ${horizon} d`:""),
	tallyOf=counts=>pairs(stages).map(([v,label])=>counts[v]+" "+label).join(" / ")
function targets(p,{slippage},cost=p.cost){
	const {q,drop,claimCost:claim}=p,reward=payoff(p),pStar=breakEvenOdds(cost,reward)
	slippage/=100
	const maxCost=q*reward
	return{maxCost:maxCost<0?null:maxCost,targets:[1,farmRatio].map(m=>({
		odds:pStar===null?null:m*pStar,
		drop:q&&slippage<1?(m*cost/q+(claim-drop*slippage))/(1-slippage):null
	}))}
}
const payoff=p=>p.drop-p.claimCost,
	cents=n=>round(n*100),cash=n=>usd(n/100),
	costParts=({gas,funding,slip,labor,carry})=>[gas,funding,slip,labor,carry].map(cents),
	displayCost=p=>sum(costParts(p))/100,
	netEV=p=>p.q*payoff(p)-displayCost(p),
	breakEvenOdds=(cost,payoff)=>payoff>0?cost/payoff:null,
	displayOdds=p=>breakEvenOdds(displayCost(p),payoff(p)),
	// Keep the effect of rounding the odds below a quarter dollar.
	quotePct=(p,q=p.q)=>pct(q,min(20,max(2,ceil(Math.log10(2*abs(payoff(p))))-2))),
	breakEven=(p,top=1,n=displayOdds(p))=>n==null||n>1?"Ticket cannot break even":
		`Break-even ${n>top?"↑ ":""}${quotePct(p,n)}`,
	needs=(n,p)=>(n==null||n>1?"unreachable at ":`needs ${quotePct(p,n)} vs `)+quotePct(p),
	stepFee=(mins,amount)=>`${cash(amount)} · ${mins} min`,noFee=stepFee(0,0),
	handsOn=p=>p.mins+" min hands-on",
	workSplit=p=>`${p.prepMins} setup + ${p.exitMins} exit + ${p.checkMins} checking`,
	costLine=p=>{
		const parts=costParts(p),[gas,funding,slip,labor,carry]=parts.map(cash)
		return `${cash(sum(parts))} total (gas ${gas} + funding ${funding} + slippage ${slip} + time ${labor} + capital cost ${carry})`
	},
	sign=n=>n<0?"−":"+",
	netUsd=n=>(n?sign(n):"")+usd(abs(n)),
	readMoney=s=>+s.replace(/[$,]/g,"").replace("−","-"),
	net=p=>netUsd(netEV(p)),
	quoteMath=(p,cost=displayCost(p))=>[quotePct(p),netUsd(payoff(p)-cost),netUsd(-cost),net(p)],
	cashApr=(p,net=p.net)=>-net/(p.capital*p.horizon/year)*100,
	aprCeil=apr=>ceil(apr*10)/10,aprLabel=apr=>aprCeil(apr).toFixed(1)+"% APR",
	watchApr=p=>aprLabel(cashApr(p,netEV(p))),
	aprBasis=p=>p.q&&payoff(p)?`after token EV ${netUsd(p.q*payoff(p))}`:"cash APR alone",
	watchText=(p,format=whole)=>[`Watch · needs ${watchApr(p)}`,aprBasis(p),`${net(p)} at ${format(p.capital)}, ${p.horizon} d`],
	actionTerms=p=>p.trial?watchText(p.trial).join(" · "):
		`${firstAction(p)} · expected net ${net(p)}`,
	watchNext=({trigger,trial})=>trigger?
	`Check ≥${watchApr(trial)} · ${usd(0)} · ${weeklyMins} min · review ${reviewLine(trigger.review)}`:"",
	reviewLine=date=>`${date} (snapshot + ${checkDays} d, weekly)`,
	venueFor=(p,source)=>[p.website,p.url].find(url=>/^https?:\/\/\S+$/i.test(url))||
		(source?.startsWith("DefiLlama ")?
			"https://defillama.com/protocol/"+encodeURIComponent(p.slug):"")
function farmPlan(p,review,curve,exitCut){
	const {name:protocol,category:cat,family,tvl_usd:tvl}=p,[actions,bps,entryMin,...cols]=methods[family],
		[verb,entry,monitor]=cat?.endsWith("Bridge")?plays.Bridge:hasOwn(plays,cat)?plays[cat]:cols,
		tx=2*actions,chains=unique(p.chains),chain=routeFor(chains,tx),{name,gas,funding,fundWait}=chain,
		native=chainQuotes[name]?.[3],asset={
			Staking:native||name+" native asset",
			Network:/BTC$/.test(cat)?"BTC":native==="ETH"?null:native,LP:"USDC/USDT"
		}[family]||"USDC",
		ticket=cap=>family==="LP"?`${whole(cap/2)} USDC + ${whole(cap/2)} USDT`:`${whole(cap)} ${asset}`,
		{verifyMinutes:verify,exitMins}=rules,
		prep=rules.routeMins+rules.testMinutes,slippage=bps/100,
		quote={entryGas:gas*(actions-1),exitGas:gas,slippage,delay:0,lockup:0},
		fp={chain,quote,baseYield:baseYieldFor(cat),probeGas:gas*actions,chances:dict(horizons,h=>launch(curve,p,h)),
			rivalTvl:tvl*tvlShare,grossCap:p.launchCap*p.issuer,
			prepMins:verify+prep+entryMin,exitMins,flagged:!!p.flags.length},
		result=chooseFarm(fp),price=priced(result),
		{capital:cap,horizon:h}=price,apr=result.trial?cashApr(price):null,
		trigger=apr===null?null:{apr,review,rule:`venue quotes ≥ ${watchApr(price)} extra cash on ${ticket(cap)} for ${h} d (${aprBasis(price)})`},
		route=`Plan route: ${name} (${chains.length>1?`cheapest of ${chains.length} listed`:"only listed chain"})`,
		gate=trigger?"If entry trigger is met":"If eligible",opens="If position opens",
		exits=[
			`TVL < ${whole(tvl*exitTvlShare)} (${pct(exitTvlShare,0)} of snapshot TVL)`,
			`eligible and tokens claimable, or day ${h}`],
		fundCost=cents(funding),probeCost=cents(wage(prep)+fp.probeGas+testUsd*slippage/100),
		claimTime=claimMins/2,txPerStep=claimTx/2,claim=cents(wage(claimTime)+gas*txPerStep),
		entryCost=cents(wage(entryMin)+quote.entryGas+cap*slippage/100),
		verifyCost=cents(wage(verify)),exitCost=cents(wage(exitMins)+gas),
		// Assign any display rounding remainder to the monitoring total.
		monitorCost=sum(costParts(price))-cents(price.carry)-verifyCost-fundCost-probeCost-entryCost-exitCost
	if(exitCut!=null) exits.push(`7d TVL growth < ${exitCut.toFixed(2)}% (${cat}, bottom 10% cutoff) two weeks running`)
	const steps=[
		["First action",`${actionTerms(result)}. ${route}.`,
			trigger?`${noFee} to wait. Review ${reviewLine(review)}.`:`${costLine(price)} · ${handsOn(price)} (${workSplit(price)} + ${claimMins} claim & sell)`],
		["Verify",`${trigger?gate+", confirm":"Confirm"} ${protocol} venue, rewards, assets, KYC, caps and withdrawals. Wait if unverified or ineligible.`,stepFee(verify,verifyCost)],
		["Fund",`${gate} and venue verified, ${name==="Ethereum"?"withdraw from exchange to Ethereum":`bridge from Ethereum to ${name}`}.`,stepFee(fundWait,fundCost)+" wait"],
		["Rehearse",`Once funded, ${hasOwn(rehearsals,cat)?rehearsals[cat]:rehearsals.default} ${ticket(testUsd)}. Stop on failure or delay.`,stepFee(prep,probeCost)],
		["Entry",`${gate} and rehearsal passes on ${name}, ${verb} ${ticket(cap)} ${entry}.`,
			`${stepFee(entryMin,entryCost)} + capital cost ${cash(cents(price.carry))} over ${price.hold} d`],
		["Monitor",`${opens}, log points, TVL, ${monitor} weekly.`,stepFee(price.checkMins,monitorCost)],
		["Exit",`${opens} on ${name}, ${cat==="Indexes"?"sell or redeem the index token":"exit"} on ${exits.join(", or ")}.`,stepFee(exitMins,exitCost)],
		["Claim",`If eligible, claim incentive tokens on ${name} (${txPerStep} tx).`,stepFee(claimTime,claim)],
		["Sell",`If claimed, sell rewards in the deepest pool on ${name} (${txPerStep} tx, ${pct(slippage/100)} slippage at assumed cap).`,stepFee(claimTime,cents(price.claimCost)-claim)]
	]
	if(trigger) steps.splice(1,0,["Entry trigger",`Enter only if ${trigger.rule}.`,noFee])
	const stress=dict(stressIds,k=>trigger?result:priceFarm(fp,cap,{horizon:h,...stresses[k]}))
	return{...fp,...result,trigger,route,asset,site:p.site,ticketFor:ticket,steps,exits,tx,stress}
}
const isFarm=p=>p.verdict==="FARM",grades=keys(stages).reverse(),
	stresses={doubleCost:{cost:rules.stressCost},halfShare:{share:rules.stressShare}},stressIds=keys(stresses),
	plansOf=rs=>rs.map(p=>p.plan),priced=p=>p.trial??p,
	boardRows=rs=>rs.map(({slug,name,rank,score,launchCap,tokenOdds,valueAge,issuer,ranges,plan:fp})=>({slug,name,rank,
	implied_value_usd:score,launch_value_usd:launchCap,token_odds:tokenOdds,
	token_likeness_factor:valueAge,issuer_factor:issuer,implied_value_ranges_usd:ranges,
	farm_steps:fp.steps.map(([label,body,terms])=>[body,label==="Verify"&&fp.site,terms].filter(Boolean).join(" "))}))
function hash32(text){
	let hash=2166136261
	for(const byte of new TextEncoder().encode(text)) hash=Math.imul(hash^byte,16777619)
	return hash>>>0
}
const digest=rs=>hash32(JSON.stringify(rs)).toString(16).padStart(8,"0")
function boardChecks(board,{protocols,watchlist},bytes){
	const rows=board?.rows??board
	if(!Array.isArray(rows)) return checks({board_file:false})
	const known=slugSet(protocols),slugs=slugSet(rows),n=rows.length,amount=row=>row?.implied_value_usd
	return checks({
		board_file:bytes<=8*1024*1024&&n>=100&&n<=4000&&slugs.size===n
			&&rows.every(row=>{
				const {slug,name,rank,farm_steps}=row??{},value=amount(row)
				return known.has(slug)&&/^\S{1,128}$/u.test(slug)&&typeof name==="string"&&name.trim()
					&&[rank,value].every(Number.isInteger)&&rank>0&&value>0&&value<=1e14&&Array.isArray(farm_steps)
			}),
		sorted_by_value:new Set(rows.map(amount)).size>1&&rows.toSorted((a,b)=>a?.rank-b?.rank)
			.every((row,i,sorted)=>row?.rank===i+1&&(!i||amount(row)<=amount(sorted[i-1]))),
		coverage:watchlist.every(slug=>slugs.has(slug)),
		farm_steps:rows.every(row=>{
			const steps=row?.farm_steps
			return Array.isArray(steps)&&steps.length>=3&&steps.length<=12
				&&steps.every(step=>typeof step==="string"&&/^.{20,600}$/s.test(step.trim())&&/\$\d.*\d+ min/u.test(step))
		})
	})
}
function selfChecks({rows:rs,board,counts,recs:all,verdicts,stress,calibration:caps,value,odds:{fit:curve}},snap,hash){
	const {rows}=board,{total,ranked,byReason}=counts,{fit,weight,ranges,tests}=value,
		plans=plansOf(rs),prices=plans.map(priced),replay=rangeCoverage(tests,byFamily(caps))
	return checks({
		"calibration caps":caps.every(p=>hasCap(p)&&!p.excludedCap),
		"token screen":slugSet(all).size===total&&ranked===rs.length
			&&all.length===snap.protocols.length
			&&all.every((p,i)=>p.slug===snap.protocols[i].slug&&reasons[p.reason]?.[0]===p.status)
			&&statuses.every(k=>count(all,p=>p.status===k)===counts[k]),
		"snapshot counts replay":same(byReason,countBy(all,keys(reasons),"reason")),
		"value factors":rs.every((p,i)=>{
			const cap=capFor(fit,{...p,...valueInputs(p)}),odds=oddsAt(curve,p),factor=ageMul(odds,weight)
			return p.rank===i+1&&p.launchCap===cap&&p.tokenOdds===odds&&p.valueAge===factor
				&&p.issuer===issuerFactor(p.flags)&&rows[i].issuer_factor===p.issuer
				&&p.score===score(cap,factor,p.issuer)&&p.plan.grossCap===cap*p.issuer
		}),
		"value equation":rs.every(({equation:[base,tvl,slope,...terms],score:value})=>
			score(terms.reduce((v,[,n])=>v*n,base*1e6*(tvl/refM)**slope))===value),
		"token odds bounds":oddsShape(curve)>=0&&rs.every(p=>p.tokenOdds>=0&&p.tokenOdds<=1),
		"range coverage replay":same(ranges.coverage,replay),
		"range summary replay":ranges.summary===rangeSummary(replay[wide]),
		"flagged plans":plans.every(p=>!p.flagged||!isFarm(p)),
		"launch odds replay and bounds":rs.every(p=>vals(p.plan.chances).every((q,i,qs)=>
			q===launch(curve,p,horizons[i])&&q>=(qs[i-1]??0)&&q<=1)),
		"age chart replay":rs.every(p=>{
			const {horizon,q}=priced(p.plan),{age,points}=series(curve,p,horizon)
			return points.some(([d,s])=>d===age&&s===q)
		}),
		"farm outcomes replay":rs.every(({category,plan},i)=>{
			const {capital,horizon}=prices[i],quote=priceFarm(plan,capital,{horizon})
			return plan.baseYield===baseYieldFor(category)&&pairs(quote).every(([k,v])=>k==="verdict"||v===prices[i][k])
		}),
		"actions and reviews":plans.every((p,i)=>{
			const next=chooseFarm(p),review=p.trigger?.review
			return ["verdict","capital","horizon","net"].every(k=>p[k]===next[k])
				&&rows[i].farm_steps[0].startsWith(actionTerms(p)+".")
				&&(next.trial?review===reviewDate(snap.as_of)&&p.steps[0][2].includes(reviewLine(review)):!review)
		}),
		"action counts replay":same(verdicts,byGrade(plans)),
		"displayed expected net":prices.every(p=>{
			const [odds,...outcomes]=quoteMath(p),[token,noToken,expected]=outcomes.map(readMoney),
				q=parseFloat(odds)/100
			return abs(q*token+(1-q)*noToken-expected)<=.5
		}),
		"stress counts replay":same(stress,stressCounts(plans)),
		"board digest":digest(rows)===hash
	})
}
const stressCounts=plans=>dict(stressIds,k=>count(plans,p=>isFarm(p)&&isFarm(p.stress[k])&&p.stress[k].net>=rules.stressNet))
function buildModel(snap){
	const all=prepare(snap),groups=groupBy(all,laneOf),pts=peers(groups.traded??[]),
		cats=Map.groupBy(all,p=>p.category),
		review=reviewDate(snap.as_of)
	if(pts.length<3) throw new Error("Need 3 caps.")
	const {value,...odds}=testOdds(pts,all),curve=odds.fit,{fit,weight,ranges:{bounds}}=value,
		rs=(groups.ranked??[]).map(p=>{
			const launchCap=capFor(fit,p),tokenOdds=oddsAt(curve,p),valueAge=ageMul(tokenOdds,weight),
				issuer=issuerFactor(p.flags),row={...p,site:venueFor(p,snap.source),launchCap,tokenOdds,valueAge,issuer,
					peers:peersOf(p,pts),score:score(launchCap,valueAge,issuer)},
				growth=quant((cats.get(p.category)||[]).map(r=>r.change_7d).filter(finite),rules.exitQ)
			row.equation=equationFor(fit,row)
			row.plan=farmPlan(row,review,curve,p.category?growth:null)
			return row
		}).sort(rankBy("score"))
	for(const [i,p] of rs.entries()){
		p.rank=i+1
		const {plan,score}=p,[lo,hi,...middle]=bandFor(bounds,p.family).map(q=>score*exp(q)),band=[lo,hi]
		p.ranges={[wide]:band,50:middle}
		p.edgePlans=plan.capital?band.map(v=>priceFarm(plan,plan.capital,{share:v/score})):[]
	}
	const counts={...countBy(all,statuses,"status"),total:all.length,watchCovered:count(rs,p=>p.watchlist),
		watchTotal:snap.watchlist.length,byReason:countBy(all,keys(reasons),"reason")},plans=plansOf(rs)
	return{rows:rs,recs:all,board:{rows:boardRows(rs)},counts,verdicts:byGrade(plans),stress:stressCounts(plans),
		value,odds,calibration:pts,assumptions}
}
const reasons={cap:["traded","Positive market cap"],id:["recorded","Token ID or symbol recorded"],
		product:["setAside","Wrapped, staked or bridged product"],exchange:["setAside","CEX category"],
		pre:["ranked","Pre-token"],watch:["ranked","Watchlist exception"]},
	statuses=unique(vals(reasons).map(r=>r[0])),
	countBy=(rs,ks,field)=>dict(ks,k=>count(rs,p=>p[field]===k)),
	timing="Fixed TVL/growth, no launch dates.",
	cashBasis=pct(riskFreeRate,0)+" cash",yieldNote=pct(baseYield,0)+" assumed base yield",
	carryBasis=cashBasis+" − "+yieldNote,
	assumptions={timing,notes:[`Farm ≥ ${farmRatio}× cost, no flags. Test net ≥ $0 up to ${whole(tickets.at(-2))}. Otherwise Watch.`,
		`${pct(riskFreeRate-baseYield,0)}/yr (${carryBasis}) for ${carryYieldCategories.join(", ")}. ${pct(riskFreeRate,0)}/yr otherwise (${pct(baseYieldFor(),0)} yield). Watch APR is extra.`,
		`Depositors ${pct(depositorShare,0)} · rival TVL ${pct(tvlShare,0)}.`,
		`Issuer flag ⚑ cuts value and farm reward by ${pct(1-haircut,0)} (×${haircut}).`,
		"Excludes tax and price moves."]}
if(typeof module==="object") module.exports={buildModel,selfChecks,boardChecks,boardRows,digest,rules,
	priceFarm,chooseFarm,firstAction,actionCounts:tallyOf,forms,
	fitCap,rescore,capX,oddsX,oddsAt,oddsSplits,
	fitOdds:(pts,dropped,baseline,exponential,control)=>fitOdds(pts,{dropped,baseline,exponential,omit:{oddsPlacebo:control}}),
	testValue:(pts,all,dropped,exponential,omit={},cache)=>testValue(pts,all,{dropped,exponential,omit},cache),
	termNames,oddsTerms,screened,bestMix,mixFor,pickForm,scoresFor,confirmed,bandsFor,aprLabel,aprCeil,targets}
