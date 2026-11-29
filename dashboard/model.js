"use strict";
const {entries,fromEntries:object,groupBy,hasOwn,keys,values}=Object,{isFinite:finite,isInteger}=Number
const parseTable=(n,table,defaults=[])=>object(table.trim().split("\n").map(line=>{
	const [k,...xs]=line.split("|")
	return[k,n<0?xs[0]:xs.map((v,i)=>i<n?+(v||defaults[i]):v)]
})),
	chainQuotes=parseTable(3,`
Ethereum|4.5|9|25
Bitcoin|3|9|60
Solana|.08|1.8|8
Base|.16|.8|8
Arbitrum|.23|1.2|10
Optimism|.19|1|10
Binance|.18|1.2|9
Polygon|.12|.9|9
Avalanche|.3||
Monad|.15|1.2|
Ink|.17|1.1|10
Plasma|.14|1.3|14
Hyperliquid L1|.23|1.6|15
Sui|.12|1.6|
Aptos|.12||
Stellar|.08|1.8|
Flare|.16|1.9|15
Algorand|.09|2|
Ripple|.12|2.1|14
Tron|1.2|3.5|16
Linea|.24|1.3|15
Mantle|.22||14
Sonic|.15||
Scroll|.25||15
xDai|.13|1.4|
Berachain|.24||15
TON|.25|2|15
Near|.18|2|15
Starknet|.26||18
Celo|.13||
zkSync Era|.24||16
Unichain|.18|1.3|
World Chain|.21||
Ronin|.21|1.7|15
Sei|.18|1.8|15
Cardano|.32|2.5|20
Plume Mainnet|.24|1.7|16
Arc|.2|1.7|15
Pharos|.25|2|18
CORE|.27|2.3|18
Bittensor|.32|2.7|18
BSquared|.35|3|22
Noble|.25|2|15
Mezo|.34|2.6|17`,[0,1.5,12]),
	fallback=[1.5,5,30],ethChains=["Ethereum","Base","Arbitrum","Optimism","Linea","Ink","Scroll","zkSync Era"],
	assets=parseTable(-1,`
Algorand|ALGO
Bitcoin|BTC
BSquared|BTC
CORE|CORE
Flare|FLR
Hyperliquid L1|HYPE
Mezo|BTC
Monad|MON
Near|NEAR
Qubic|QU
Solana|SOL
Stacks|STX
Starknet|STRK
Sui|SUI
TON|TON
XDC|XDC
Bifrost Network|BNC
Mixin|XIN
XION|XION
ZIGChain|ZIG`),
	A={
		clip:[-30,30],haircut:.65,year:365,refTvl:1e8,fallbackAge:365,
		oddsRidge:1,capWarmup:25,oddsWarmup:60,
		hourlyUsd:20,depositorShare:.05,tvlShare:.2,
		tickets:[1000,2500,5000,10000,25000,50000],farmRatio:2,
		stressCost:2,stressShare:.5,weeklyMins:2,routeMins:6,verifyMinutes:8,
		exitTvlShare:.75,exitMins:10,exitQ:.1,reviewIn:14,
		horizons:[30,90,180,365],riskFreeRate:.04,testUsd:80,testMinutes:6,
		claimMins:8,claimTx:2,
		peerCount:3,categoryGap:1,familyGap:.45
	}
const methods=parseTable(3,`
Lending|3|4|9|supply|to deepest stablecoin market. Borrow <30% LTV if needed|utilization, LTV|Lending|Uncollateralized Lending|Collateral Markets|Collateral Management
Vault|3|12|12|deposit|in liquid yield vault. Hold shares|share price, exits|Yield|Farm|Indexes|Options Vault|CeDeFi
LP|4|30|14|pair|in deepest pool. Stay in range|depth, range|Dexs
Perps|4|25|14|post|as margin. If needed, 1 unlevered min-size round trip/wk|fills, margin|Derivatives|Synthetics|Options|Interest Rate Derivatives
Staking|3|12|11|stake|in pool. Hold receipt|slashing, unbonding|Liquid Staking|Staking Pool|Token Locker|Governance Incentives
RWA|3|25|16|subscribe with|in KYC fund with open redemptions|NAV, redemption dates|RWA
Stablecoin|4|18|13|supply|to deepest reserve|peg, liquidity|Algo-Stables|Dual-Token Stablecoin|Stablecoin Issuer|Reserve Currency
Network|3|15|13|deposit|and verify settlement|return liquidity|Chain|Payments|Decentralized BTC|Anchor BTC|Cross Chain Bridge
Insurance|3|25|14|supply|to underwriting pool|claims, exit queue|Insurance
Other|3|20|13|deposit|in the rewards product|eligible balance`),
	plays=parseTable(0,`
CDP|post|as collateral. Mint <30% LTV|peg, LTV|Stablecoin
CDP Manager|post|in managed vault. Mint <30% LTV|debt ceiling, LTV|Stablecoin
Prediction Market|post|as collateral. If needed, 2 min-size trades|fills, resolution|Perps
Liquid Restaking|restake|and hold liquid receipt|slashing, redemptions|Staking
Restaking|restake|with operator. Hold receipt|delegation, unbonding|Staking
Liquidity Manager|pair|in managed range vault. Hold LP shares|range, rebalances|LP
Yield Aggregator|deposit|in auto-compounding vault. Hold shares|harvests, share price|Vault
Risk Curators|supply|to liquid-market curator vault. Hold shares|caps, idle liquidity|Vault
Onchain Capital Allocator|deposit|in an allocator vault. Hold shares|allocations, idle liquidity|Vault
Basis Trading|deposit|in hedged vault. Hold shares|funding, hedge drift|Vault
Leveraged Farming|deposit|in farm at 1× if supported|debt, liquidation buffer|Vault
Stablecoin Wrapper|wrap|and hold receipt|peg, unwrap liquidity|Stablecoin
Bridge|bridge|via eligible lane. Verify receipt|return liquidity
OTC Marketplace|fund with|for eligible min-size order|settlement
Crypto Card Issuer|load|if card top-ups qualify|redemption
Privacy|deposit|in eligible privacy pool|withdrawal access`),
	{abs,ceil,exp,floor,log,max,min,round,sqrt}=Math
const record=(ks,read)=>object(ks.map(k=>[k,read(k)])),unique=items=>[...new Set(items)],
	same=(a,b)=>JSON.stringify(a)===JSON.stringify(b),
	DAY=86_400_000,
	familyOf=new Map(entries(methods).flatMap(([family,cols])=>cols.slice(6).map(cat=>[cat,family])))
for(const [cat,[,,,family]] of entries(plays)) if(family) familyOf.set(cat,family)
const products=["Bridge","Canonical Bridge","Cross Chain Bridge","Restaked BTC"],
	liquid=["Liquid Staking","Liquid Restaking"],
	version=/\s+(?:v\s*\d+(?:\.\d+)*|\d+\.\d+(?:\.\d+)*)$/i,
	exchange=/^(?:Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/i,
	idPrefix=/^(wrapped|bridged|staked|restaked|savings)-/i
const slugOf=p=>p?.slug,slugSet=rs=>new Set(rs.map(slugOf)),asc=(a,b)=>a-b,byText=(a,b)=>(a>b)-(a<b),bySlug=(a,b)=>byText(a.slug,b.slug),
	rankBy=k=>(a,b)=>b[k]-a[k]||bySlug(a,b),
	limit=(value,low,high)=>min(high,max(low,value)),
	count=(rs,test)=>rs.filter(test).length,
	byGrade=(rs,get=grade)=>record(grades,v=>count(rs,p=>get(p)===v)),
	word1=name=>name.toLowerCase().match(/[\p{L}\p{N}]+/u)?.[0]
const hasCap=p=>p.mcap_usd>0,hasToken=p=>hasCap(p)||!!(p.gecko_id||p.symbol),
	score=(cap,age,issuer)=>max(1,round(cap*age*issuer)),
	moneyFmt=opts=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD",...opts}).format,usd=moneyFmt(),
	integer=n=>round(n).toLocaleString("en-US"),whole=n=>"$"+integer(n)
const pct=(n,d=2)=>(n*100).toFixed(d)+"%",
	chance=n=>pct(n,1),breakEven=(n,top=1)=>n==null||n>1?"No launch chance breaks even at this ticket":
		`Break-even ${n>top?"↑ ":""}${chance(n)}`,
	needs=(n,q)=>(n==null||n>1?"unreachable at ":`needs ${chance(n)} vs `)+chance(q),
	wage=min=>min*A.hourlyUsd/60,
	weeks=days=>floor(days/7),
	checks=checks=>entries(checks).map(([name,pass])=>({name,pass:!!pass}))
function quant(ns,q=.5){
	if(!ns.length) return null
	const xs=ns.toSorted(asc),i=(xs.length-1)*q,w=i%1
	return xs[floor(i)]*(1-w)+xs[ceil(i)]*w
}
const issuers=rs=>new Set(rs.filter(hasToken).map(p=>p.firstWord)),
	flagsFor=(p,words)=>[words.has(p.firstWord)&&"Recorded issuer match",
		liquid.includes(p.category)&&"Liquid staking/restaking",version.test(p.name)&&"Versioned name"].filter(Boolean)
const growthFor=p=>limit(p.change_7d??0,...A.clip),grownSize=(tvl,growth)=>log(tvl*(1+growth/100)/A.refTvl),
	issuer=p=>p.flags.length?A.haircut:1
function prepare(snap){
	const rs=snap.protocols.map(p=>({...p,firstWord:word1(p.name)})),
		asOf=Date.parse(snap.as_of),words=issuers(rs)
	return rs.map(p=>{
		const {category:cat,name,tvl_usd:tvl,gecko_id:id}=p,
			family=familyOf.get(cat)||"Other",
			isLiquid=liquid.includes(cat),
			stamp=Date.parse(p.listed_at),
			date=finite(stamp)?stamp:null,
			ageDays=date===null?null:max(1,floor((asOf-date)/DAY)),
			growth=growthFor(p),
			receipt=name.match(/\b(?:wrapped|bridged|staked)\b/i)?.[0]||(!isLiquid&&name.match(/\bstaking\b/i)?.[0]),
			venue=name.match(exchange)?.[0],wrapper=products.includes(cat)||!!receipt,
			product=wrapper||cat==="CEX"||!!venue,
			recorded=hasToken(p),
			watchlist=snap.watchlist.includes(p.slug),
			flags=recorded?[]:flagsFor(p,words),
			reason=hasCap(p)?"cap":recorded?"id":product&&!watchlist?(wrapper?"product":"exchange"):product?"watch":"pre",
			status=statusOf(reason),
			nameRule=[venue,receipt,...flags.filter(f=>f!=="Liquid staking/restaking")].filter(Boolean).join(" · ")
		return{...p,family,date,ageDays,growth,flags,
			product,excludedCap:product||isLiquid||idPrefix.test(id),watchlist,recorded,status,reason,nameRule,
			size:grownSize(tvl,growth),rawSize:log(tvl/A.refTvl)}
	})
}
const screened=p=>!p.product,tokenKey=({gecko_id:id,symbol:s,slug})=>id?"gecko:"+id:s?"symbol:"+s:slug,
	capPeers=traded=>values(groupBy(traded.filter(p=>!p.excludedCap).sort(rankBy("tvl_usd")),tokenKey))
		.map(([p])=>({...p,response:log(p.mcap_usd)})).sort(bySlug)
const medAge=rs=>quant(rs.map(p=>p.ageDays).filter(finite))??A.fallbackAge,
	logAge=(p,med)=>log((p.ageDays??med)/A.year)
function solve(matrix,target){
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
	const zeros=zero(pen.length)
	return{target:zeros,matrix:pen.map((v,i)=>zeros.with(i,v))}
}
function accum({matrix,target},x,resid,w=1){
	for(let i=0;i<x.length;i++){
		const xi=x[i],row=matrix[i]
		target[i]+=xi*resid
		if(xi!==0) for(let j=0;j<x.length;j++) row[j]+=xi*x[j]*w
	}
}

function fitCap(pts,form,omit){
	const age=omit!=="age"&&(form==="direct"||form==="pooled")?medAge(pts):0,
		families=age&&form==="pooled"?unique(pts.map(p=>p.family)):[],
		shrink=sqrt(pts.length),fit={age,families,omit},
		eq=normal([1e-8,1e-8+shrink,...(age?[shrink,...families.map(()=>4*shrink)]:[])])
	for(const p of pts) accum(eq,capX(fit,p),p.response)
	return{...fit,coefs:solve(eq.matrix,eq.target)}
}
function capX({age,families,omit},p){
	const x=[1,omit==="tvl"?log(1+p.growth/100):omit==="growth"?p.rawSize:p.size]
	if(age){
		const a=logAge(p,age)
		x.push(a,...families.map(f=>p.family===f?a:0))
	}
	return x
}
const capFor=(fit,p)=>exp(dot(capX(fit,p),fit.coefs)),
	leaveOut=(pts,group)=>[...Map.groupBy(pts,group).values()]
	.map(test=>[pts.filter(p=>!test.includes(p)),test]).filter(([train])=>train.length)
function folds(pts,walk,warm=A.capWarmup){
	if(!walk) return leaveOut(pts,p=>p)
	const dated=pts.filter(p=>p.date!==null).sort((a,b)=>a.date-b.date||bySlug(a,b)),
		groups=Map.groupBy(dated,p=>p.date),splits=[]
	let i=0
	for(const test of groups.values()){
		if(i>=warm) splits.push([dated.slice(0,i),test])
		i+=test.length
	}
	return splits
}

const medMiss=es=>es.length?exp(quant(es.map(abs))):null,
	shipped=r=>r.shipped,bandPct=80,bandPcts=[bandPct,50],levels=[.1,.9,.25,.75],familyKey=p=>p.family,byFamily=rs=>groupBy(rs,familyKey),
	bandKind=(groups,f)=>groups[f]?.length>=8?f:"Other",
	bandFor=(bounds,f)=>bounds[f]??bounds.Pooled
function fitBands(rows){
	const groups=byFamily(rows),kind=f=>bandKind(groups,f),kinds=groupBy(rows,r=>kind(r.family)),
		errors=rows.map(shipped),pooled=levels.map(q=>quant(errors,q)??0),
		local=record(keys(kinds),k=>{
			const es=kinds[k].map(shipped),n=es.length
			return levels.map((q,i)=>(n*quant(es,q)+8*pooled[i])/(n+8))
		})
	return{...record(keys(groups),f=>local[kind(f)]),Pooled:pooled}
}
function coverageFor(folds,groups,i){
	const pooled={n:0,hits:0},result={Pooled:pooled}
	for(const {inner,rows,bounds} of folds) if(inner.length) for(const {family,shipped} of rows){
		const band=bandFor(bounds,family),kind=bandKind(groups,family)
		for(const s of [pooled,result[kind]??={n:0,hits:0}]){
			s.n++
			s.hits+=band[i]<=shipped&&shipped<=band[i+1]
		}
	}
	return result
}
const forms={current:"Full token-likeness",direct:"Age power on cap",pooled:"Family-pooled age power",shrink:"Shrunk token-likeness"},
	outerTerms={tvl:"TVL",growth:"7d growth",age:"Age",issuer:"Issuer"},
	outerTests={walk:"Walk-forward",family:"Leave-one-family-out"},
	schemes=keys(outerTests),terms=keys(outerTerms).slice(0,-1),
	byTest=read=>record(schemes,read),
	weights=[.125,.25,.5,.75,1],
	mixFor=(form,w)=>form==="current"?1:form==="shrink"?w:0,
	ageMul=(s,w)=>1-w*(1-s),
	errFor=(fit,p,s,h,w)=>p.response-log(score(capFor(fit,p),ageMul(s,w),h))
function training(test,recs,k){
	const held=new Set(test.map(tokenKey)),{date,family}=test[0]
	return recs.filter(p=>!held.has(tokenKey(p))&&
		(k==="walk"?p.date!==null&&p.date<date:p.family!==family))
}
function capFolds(pts,recs,cache,warm){
	return byTest(k=>(k==="walk"?folds(pts,true,warm):leaveOut(pts,familyKey)).map(([train,test])=>{
		const pool=training(test,recs,k),ratio=quant(train.map(p=>p.mcap_usd/p.tvl_usd)),
			screen=pool.filter(screened),key=screen.map(slugOf).join("\n"),
			odds=cache.get(key)??record(["full","tvl","age"],t=>fitOdds(screen,t)),words=issuers(pool)
		cache.set(key,odds)
		return{train,eligible:pool,odds,
			inputs:test.map(p=>[p,oddsFor(odds.full,p),flagsFor(p,words).length?A.haircut:1]),
			rows:test.map(p=>({family:p.family,flat:p.response-log(p.tvl_usd*ratio)}))}
	}))
}
const capForms=keys(forms).slice(0,-1)
function scoreRows({inputs,rows,odds},fit,w,key){
	const screen=odds[fit.omit]
	inputs.forEach(([p,s,h],i)=>rows[i][key]=errFor(fit,p,screen?oddsFor(screen,p):s,key==="issuer"?1:h,w))
}
function scoreFold(fold,kinds,omit){
	const {train}=fold,base=fitCap(train,"current",omit)
	for(const k of kinds){
		const fit=k==="direct"||k==="pooled"?fitCap(train,k,omit):base
		scoreRows(fold,fit,k==="current"?1:+k||0,k)
	}
}
const foldRows=fs=>fs.flatMap(f=>f.rows),allFolds=tests=>values(tests).flat(),
	missOf=(rows,kind)=>medMiss(rows.map(row=>row[kind])),
	misses=(rows,form)=>({miss:missOf(rows,form),flat:missOf(rows,"flat"),n:rows.length}),
	scoresFor=(tests,kinds)=>{
		const errors=byTest(k=>foldRows(tests[k])),pooled=values(errors).flat()
		return record(kinds,f=>({...byTest(k=>missOf(errors[k],f)),pooled:missOf(pooled,f)}))
	},
	chooseForm=({flat,...scores})=>keys(scores).filter(f=>schemes.every(k=>scores[f]?.[k]!=null&&scores[f][k]<flat[k]))
		.sort((a,b)=>scores[a].pooled-scores[b].pooled)[0]
function innerScores(folds,omit){
	const kinds=[...capForms,...weights]
	for(const fold of allFolds(folds)) scoreFold(fold,kinds,omit)
	return scoresFor(folds,["flat",...kinds])
}
const bestMix=(scores,k)=>scores[weights[0]]?.[k]==null?.5:
	weights.reduce((a,b)=>scores[b][k]<scores[a][k]?b:a)
function confirm(fold,scores,omit){
	const w=bestMix(scores,"pooled"),{current,direct,pooled,flat}=scores,
		form=chooseForm({current,direct,pooled,flat,shrink:scores[w]})??"current",
		fit=fitCap(fold.train,form,omit),weight=mixFor(form,w)
	if(omit) (fold.drop??={})[omit]=fit
	else{
		fold.confirmed=[fit,weight]
		scoreRows(fold,fit,weight,"issuer")
	}
	scoreRows(fold,fit,weight,omit??"confirmed")
}
const issuerTest=tests=>foldRows(allFolds(tests)).some(r=>r.issuer!==r.confirmed)?confirmed(tests,"issuer"):null
function valueTest(pts,recs){
	const cache=new Map,foldsFor=(pts,recs,warm)=>capFolds(pts,recs,cache,warm),tests=foldsFor(pts,recs)
	for(const [k,folds] of entries(tests)) for(const fold of folds){
		const inner=foldsFor(fold.train,fold.eligible,12),scores=innerScores(inner),w=bestMix(scores,k)
		fold.inner=inner.family
		scoreFold(fold,[...capForms,w])
		for(const row of fold.rows) row.shrink=row[w]
		confirm(fold,scores)
		for(const omit of terms) confirm(fold,innerScores(inner,omit),omit)
	}
	const candidates=scoresFor(tests,[...keys(forms),"flat"]),
		winner=chooseForm(candidates),form=winner??"current",
		inner=foldsFor(pts,recs,12),
		weight=form==="shrink"?bestMix(innerScores(inner),"pooled"):mixFor(form,0),
		fit=fitCap(pts,form),summary=k=>confirmed(tests,k),headline=summary(),
		ablation={...record(terms,summary),issuer:issuerTest(tests)},groups=byFamily(pts),
		ship=f=>scoreRows(f,f.bandFit=fitCap(f.train,form),weight,"shipped")
	for(const f of allFolds(tests)){
		[f,...f.inner].forEach(ship)
		f.bounds=fitBands(foldRows(f.inner))
	}
	const {family}=inner
	family.forEach(ship)
	return{tests,candidates,form,winner,weight,fit,headline,ablation,ranges:{
		bounds:fitBands(foldRows(family)),
		coverage:record(bandPcts,p=>byTest(k=>coverageFor(tests[k],groups,2*bandPcts.indexOf(p))))}}
}
const confirmed=(tests,term="confirmed")=>byTest(k=>misses(foldRows(tests[k]),term)),
	sigmoid=x=>1/(1+exp(-limit(x,-35,35))),
	oddsX=({age,omit},p)=>omit==="tvl"?[1,logAge(p,age)]:omit==="age"?[1,p.rawSize]:[1,p.rawSize,logAge(p,age)]
function fitOdds(pts,omit){
	const fit={age:omit==="age"?0:medAge(pts),omit},
		inputs=pts.map(p=>oddsX(fit,p)),
		pen=[1e-6,A.oddsRidge]
	if(omit!=="tvl"&&omit!=="age") pen.push(A.oddsRidge)
	let beta=zero(pen.length)
	for(let i=0;i<20;i++){
		const eq=normal(pen)
		eq.target=beta.map((c,j)=>-c*pen[j])
		for(let j=0;j<pts.length;j++){
			const x=inputs[j],p=sigmoid(dot(x,beta))
			accum(eq,x,pts[j].recorded-p,p*(1-p))
		}
		const delta=solve(eq.matrix,eq.target)
		beta=beta.map((c,j)=>c+delta[j])
		if(max(...delta.map(abs))<1e-8) break
	}
	return{...fit,beta}
}

const oddsFor=(fit,p)=>sigmoid(dot(oddsX(fit,p),fit.beta))
function launch(fit,p,h,d=p.ageDays??fit.age){
	const at=ageDays=>oddsFor(fit,{...p,ageDays}),s=at(d)
	return max(0,(at(d+h)-s)/(1-s))
}
function series(fit,p,h){
	const age=p.ageDays??fit.age,end=max(1000,ceil(age/80)*100),
		days=unique([...Array.from({length:41},(_,i)=>1+(end-1)*(i/40)**2),age]).sort(asc)
	return{age,end,points:days.map(d=>[d,launch(fit,p,h,d)])}
}
const refM=A.refTvl/1e6,scoreEq=([base,tvl,slope,...xs])=>max(1,round(xs.reduce((v,[,n])=>v*n,base*1e6*(tvl/refM)**slope)))
function equationFor(fit,p){
	const [offset,slope]=fit.coefs,parts=[
		["growth",exp((p.size-p.rawSize)*slope)],
		fit.age?["age",exp(dot(capX(fit,p).slice(2),fit.coefs.slice(2)))]:["status",p.valueAge],
		["issuer",p.haircut]]
	const base=+(exp(offset)/1e6).toPrecision(9),power=+slope.toPrecision(9),tvl=p.tvl_usd/1e6
	for(let digits=4;;digits++){
		const print=n=>+n.toPrecision(digits),eq=[base,print(tvl),power,...parts.map(([lbl,n])=>[lbl,print(n)])]
		if(scoreEq(eq)===p.score||digits===17) return eq
	}
}
function oddsTest(splits){
	const scored=splits.flatMap(([train,test])=>{
		const fit=fitOdds(train)
		return test.map(p=>[p.recorded,oddsFor(fit,p)])
	}),{true:pos=[],false:neg=[]}=groupBy(scored,r=>r[0])
	let wins=0
	for(const [,p] of pos) for(const [,n] of neg) wins+=p>n?1:p===n?.5:0
	const pairs=pos.length*neg.length
	return{auc:pairs?wins/pairs:null,n:scored.length}
}
function peersOf({rawSize,category,family},pts){
	const gap=p=>abs(p.rawSize-rawSize)+(p.category===category?0:p.family===family?A.familyGap:A.categoryGap)
	return pts.toSorted((a,b)=>gap(a)-gap(b)||bySlug(a,b)).slice(0,A.peerCount)
}
const routeFor=(chains,tx)=>chains.map(name=>{
	const [gas,bridge,bridgeMins]=hasOwn(chainQuotes,name)?chainQuotes[name]:fallback
	return{name,gas,bridge,bridgeMins,total:bridge+gas*(tx+A.claimTx)}
}).sort((a,b)=>a.total-b.total||a.bridgeMins-b.bridgeMins||byText(a.name,b.name))[0]
function priceFarm(fp,cap,{horizon:h=fp.horizon,quote=fp.quote,cost=1,share=1,
	q=fp.chances[h],apr=0}={}){
	const {entryGas,exitGas,slippage:slipPct,delay,lockup}=quote,
		{prepMins,exitMins}=fp,
		checkMins=weeks(h)*A.weeklyMins,mins=prepMins+exitMins+checkMins,
		hold=max(h,lockup)+delay,
		{bridge,gas:txGas}=fp.chain,
		gas=(fp.probeGas+entryGas+exitGas)*cost,
		funding=bridge*cost,slip=(cap+A.testUsd)*slipPct/100*cost,
		labor=wage(mins)*cost,
		carry=cap*(A.riskFreeRate*hold/A.year)*cost,
		loss=gas+funding+slip+labor+carry,
		reward=cap*h/A.year*apr/100,
		drop=fp.grossCap*(cap/(fp.rivalTvl+cap))*A.depositorShare*share,
		claimCost=(txGas*A.claimTx+wage(A.claimMins)+drop*slipPct/100)*cost,
		payoff=drop-claimCost,
		pStar=payoff>0?(loss-reward)/payoff:null,
		multiple=(q*payoff+reward)/loss,
		verdict=multiple<1?"SKIP":multiple>=A.farmRatio&&!fp.flagged?"FARM":"MARGINAL",
		net=q*payoff-loss+reward
	return{capital:cap,horizon:h,q,cost:loss,gas,funding,slip,labor,carry,hold,drop,claimCost,pStar,
		prepMins,exitMins,checkMins,mins,noToken:reward-loss,tokenNet:payoff-loss+reward,net,verdict}
}
function chooseFarm(fp,quote=fp.quote,h=0){
	const byNet=(a,b)=>b.net>a.net?b:a,hs=h?[h]:A.horizons,ladder=A.tickets.map(cap=>hs.map(horizon=>priceFarm(fp,cap,{quote,horizon}))),
		farm=ladder.map(r=>r.filter(isFarm)).find(r=>r.length)
	if(farm) return farm.reduce(byNet)
	const trials=ladder.slice(0,-1),test=trials.map(r=>r.reduce(byNet)).find(p=>p.net>=0)
	return test?{...test,verdict:"MARGINAL"}:
		{capital:0,net:0,cost:0,verdict:"SKIP",trial:trials.flat().reduce((a,b)=>cashApr(b)<cashApr(a)?b:a)}
}
const stages={SKIP:"Watch",MARGINAL:"Test",FARM:"Farm"},
	firstAction=({verdict,capital,horizon})=>stages[verdict]+(capital?` · ${whole(capital)} · ${horizon} d`:""),
	actionCounts=counts=>keys(stages).map(v=>counts[v]+" "+stages[v]).join(" / ")
function targetsFor({q,pStar,cost,drop,claimCost},{slippage}){
	slippage/=100
	const fixed=claimCost-drop*slippage,maxCost=q*(drop-claimCost)
	return{maxCost:maxCost<0?null:maxCost,targets:[1,A.farmRatio].map(m=>{
		const odds=pStar===null?null:m*pStar,
			reward=q&&slippage<1?(m*cost/q+fixed)/(1-slippage):null
		return{odds,drop:reward,share:reward!==null&&drop?reward/drop:null}
	})}
}
const timeFee=(m,fees=0)=>`${usd(wage(m)+fees)} · ${m} min`,
	farmTime=({mins,prepMins,exitMins,checkMins})=>
		`${mins} min hands-on (${prepMins} setup + ${exitMins} exit + ${checkMins} checking)`,
	farmCost=({cost,gas,funding,slip,labor,carry})=>
		`${usd(cost)} total (gas ${usd(gas)} + funding ${usd(funding)} + slippage ${usd(slip)} + time ${usd(labor)} + capital cost ${usd(carry)})`,
	farmNet=n=>(n<0?"−":n>0?"+":"")+usd(abs(n)),
	cashApr=({capital,horizon,net})=>-net/(capital*horizon/A.year)*100,
	aprCeil=apr=>ceil(apr*10)/10,aprLabel=apr=>aprCeil(apr).toFixed(1)+"% APR",
	aprBasis=({q,drop,claimCost})=>q&&drop!==claimCost?`after token EV ${farmNet(q*(drop-claimCost))}`:"cash APR alone",
	watchLines=(p,format=whole)=>[`Watch · needs ${aprLabel(cashApr(p))}`,aprBasis(p),`${farmNet(p.net)} at ${format(p.capital)}, ${p.horizon} d`],
	actionTerms=p=>p.trial?watchLines(p.trial).join(" · "):
		`${firstAction(p)} · expected net ${farmNet(p.net)}`
function farmPlan(p,review,curve,exitGrowth){
	const {name:protocol,category:cat,family,website,url,tvl_usd:tvl}=p,[actions,bps,entryMin,...cols]=methods[family],
		[verb,entry,monitor]=cat?.endsWith("Bridge")?plays.Bridge:hasOwn(plays,cat)?plays[cat]:cols,
		tx=2*actions,chains=unique(p.chains),chain=routeFor(chains,tx),{name,gas,bridge,bridgeMins}=chain,
		native=assets[name],asset={
			Staking:native||(ethChains.includes(name)?"ETH":name+" native asset"),
			Network:/BTC$/.test(cat)?"BTC":native,LP:"USDC/USDT"
		}[family]||"USDC",
		ticket=cap=>family==="LP"?`${whole(cap/2)} USDC + ${whole(cap/2)} USDT`:`${whole(cap)} ${asset}`,
		{verifyMinutes:verify,testUsd,exitMins,claimMins,weeklyMins}=A,
		prep=A.routeMins+A.testMinutes,slippage=bps/100,
		quote={entryGas:gas*(actions-1),exitGas:gas,slippage,delay:0,lockup:0},
		fp={chain,quote,probeGas:gas*actions,chances:record(A.horizons,h=>launch(curve,p,h)),
			rivalTvl:tvl*A.tvlShare,grossCap:p.launchCap*p.haircut,
			prepMins:verify+prep+entryMin,exitMins,flagged:!!p.flags.length},
		result=chooseFarm(fp),price=priced(result),
		{capital:cap,horizon:h}=price,apr=result.trial?cashApr(price):null,
		trigger=apr===null?null:{apr,rule:`the venue quotes ≥ ${aprLabel(apr)} in cash rewards on ${ticket(cap)} for ${h} d (${aprBasis(price)})`},
		route=`Plan route: ${name} (cheapest priced of ${chains.length} listed)`,
		gate=trigger?"If entry trigger is met":"If eligible",
		exits=[
			`TVL < ${whole(tvl*A.exitTvlShare)} (${pct(A.exitTvlShare,0)} of snapshot TVL)`,
			`claim eligibility confirmed and tokens claimable, or day ${h}`],
		probeFees=bridge+fp.probeGas+testUsd*slippage/100,
		weekly=timeFee(weeklyMins)+"/check",site=website||url
	if(exitGrowth!=null) exits.push(`7d TVL growth < ${exitGrowth.toFixed(2)}% (${cat}, bottom 10% cutoff) two weeks running`)
	const steps=[
		["First action",`${actionTerms(result)}. ${route}.`,
			trigger?`${usd(0)} · 0 min to wait. Review ${review}.`:`${farmCost(price)} · ${farmTime(price)}`],
		["Verify",`${trigger?gate+", confirm":"Confirm"} ${protocol} venue, reward rules, assets, KYC, caps and withdrawals. Wait if unverified or ineligible.${site?" "+site:""}`,timeFee(verify)],
		["Rehearse",`${gate} and venue is verified, fund ${name}, put in ${ticket(testUsd)} and withdraw it. Stop on failure or delay.`,
			`${timeFee(prep,probeFees)} + ${2*bridgeMins} min funding wait`],
		["Entry",`${gate} and rehearsal passes on ${name}, ${verb} ${ticket(cap)} ${entry}.`,
			timeFee(entryMin,quote.entryGas+cap*slippage/100)],
		["Monitor",`If position opens, log points, TVL, ${monitor} weekly.`,weekly],
		["Exit",`If position opens on ${name}, exit on ${exits.join(", or ")}.`,timeFee(exitMins,gas)],
		["Sale assumption",`If position qualifies, the model assumes sale at ~${whole(p.launchCap)} implied circulating cap${p.haircut===1?"":" before issuer adjustment"}.`,
			timeFee(claimMins,price.claimCost-wage(claimMins))]
	]
	if(trigger) steps.splice(1,0,["Entry trigger",
		`Enter only if ${trigger.rule}.`,timeFee(0)])
	const stress=record(stressKeys,k=>trigger?result:priceFarm(fp,cap,{horizon:h,...stressCases[k]}))
	return{...fp,...result,trigger,route,ticketFor:ticket,steps,exits,tx,stress}
}
const grade=p=>p.verdict,isFarm=p=>grade(p)==="FARM",grades=["FARM","MARGINAL","SKIP"],
	stressCases={doubleCost:{cost:A.stressCost},halfShare:{share:A.stressShare}},stressKeys=keys(stressCases),
	plansOf=rs=>rs.map(p=>p.plan),priced=p=>p.trial??p
const boardRows=rs=>rs.map(({slug,name,rank,score,launchCap,tokenOdds,valueAge,haircut,ranges,plan:fp})=>({slug,name,rank,
	implied_value_usd:score,launch_value_usd:launchCap,token_odds:tokenOdds,
	token_likeness_factor:valueAge,issuer_factor:haircut,implied_value_ranges_usd:ranges,
	farm_steps:fp.steps.map(([,body,terms])=>body+" "+terms)})),
	exportManifest=rows=>rows.map(({rank,slug,implied_value_usd,farm_steps})=>
	[rank,slug,implied_value_usd,keys(stages).find(v=>stages[v]===farm_steps[0].split(" · ")[0])])
const jsonBytes=o=>new TextEncoder().encode(JSON.stringify(o))
function digest(rs){
	let hash=2166136261
	for(const byte of jsonBytes(rs)) hash=Math.imul(hash^byte,16777619)
	return(hash>>>0).toString(16).padStart(8,"0")
}
function boardChecks(board,{protocols,watchlist},bytes){
	const rs=board?.rows??board
	if(!Array.isArray(rs)) return[{name:"board_file",pass:false}]
	const known=slugSet(protocols),slugs=slugSet(rs),n=rs.length
	return checks({
		board_file:(bytes??jsonBytes(board).length)<=8*1024*1024
			&&n>=100&&n<=4000&&slugs.size===n&&rs.every(p=>{
			const {slug,name,rank,implied_value_usd:v,farm_steps:steps}=p??{}
			return known.has(slug)&&/^\S{1,128}$/u.test(slug)&&typeof name==="string"&&name.trim()
				&&isInteger(rank)&&rank>0&&isInteger(v)&&v>0&&v<=1e14&&Array.isArray(steps)
		}),
		sorted_by_value:unique(rs.map(p=>p?.implied_value_usd)).length>1&&inOrder(rs.toSorted((a,b)=>a?.rank-b?.rank)),
		coverage:watchlist.every(slug=>slugs.has(slug)),
		farm_steps:rs.every(p=>validSteps(p?.farm_steps))
	})
}
const inOrder=rs=>rs.every((p,i)=>p?.rank===i+1&&(!i||p.implied_value_usd<=rs[i-1]?.implied_value_usd)),
	validSteps=steps=>Array.isArray(steps)&&steps.length>=3&&steps.length<=12
		&&steps.every(s=>typeof s==="string"&&/^.{20,600}$/s.test(s.trim())&&/\$\d.*\d+ min/u.test(s))
function selfChecks({rows:rs,board,counts,recs,verdicts,stress,calibration:caps,value,odds:{fit:curve}},snap,hash){
	const {rows}=board,{protocols}=snap,
		{headline,tests,fit,form,weight,candidates:scores,ablation,ranges:{coverage}}=value,
		outer=allFolds(tests),
		plans=plansOf(rs),prices=plans.map(priced),
		watch=plans.filter(p=>p.verdict==="SKIP"),
		samples=prices.filter(p=>p.pStar!==null&&p.q>0&&p.drop>0),close=(a,b)=>abs(a-b)<1e-8
	return[...boardChecks(board,snap),...checks({
		"calibration caps":caps.every(p=>hasCap(p)&&!p.excludedCap),
		"token screen":counts.total===protocols.length&&counts.ranked===rs.length
			&&statuses.reduce((n,k)=>n+counts[k],0)===counts.total
			&&recs.length===counts.total&&slugSet(recs).size===recs.length
			&&recs.every((p,i)=>p.slug===protocols[i].slug&&statusOf(p.reason)===p.status)
			&&statuses.every(k=>count(recs,p=>p.status===k)===counts[k]),
		"deployed value factors":rs.length===rows.length&&rs.every((p,i)=>{
			const cap=capFor(fit,{...p,size:grownSize(p.tvl_usd,growthFor(p))}),
				{slug,rank,launch_value_usd,token_likeness_factor:a,token_odds:s,issuer_factor:h,implied_value_usd:v}=rows[i]
			return slug===p.slug&&rank===i+1&&launch_value_usd===cap&&a===ageMul(s,weight)
				&&v===score(cap,a,h)&&p.plan.grossCap===cap*h
		}),
		"displayed value equation":rs.every(p=>scoreEq(p.equation)===p.score),
		"token score bounds":rs.every(p=>p.tokenOdds>0&&p.tokenOdds<1),
		"outer candidate replay":form===(chooseForm(scores)??"current")&&same(scores,scoresFor(tests,keys(scores))),
		"training-only headline":same(headline,confirmed(tests))
			&&foldRows(outer).every(r=>finite(r.confirmed)),
		"training-only shipped band residuals":outer.every(f=>{
			const {inner,bounds}=f,train=new Set(f.train),trained=p=>train.has(p)
			return inner.every(g=>g.train.every(trained)&&g.inputs.every(([p])=>trained(p)))
				&&[f,...inner].every(({inputs,rows,bandFit})=>inputs.every(([p,s,h],i)=>
					rows[i].shipped===errFor(bandFit,p,s,h,weight)))
				&&same(bounds,fitBands(foldRows(inner)))
		}),
		"held-out range coverage":bandPcts.every((p,i)=>schemes.every(k=>
			same(coverage[p][k],coverageFor(tests[k],byFamily(caps),2*i)))),
		"flagged plans":rs.every(p=>p.haircut===issuer(p)
			&&(!p.flags.length||!isFarm(p.plan))),
		"launch chance":plans.every(p=>values(p.chances).every((q,i,curve)=>q>=(curve[i-1]??0)&&q<=1)),
		"age chart horizon":rs.every((p,i)=>{
			const {horizon:h,q}=prices[i],{age,points}=series(curve,p,h)
			return points.some(([d,s])=>d===age&&s===q)
		}),
		"farm outcomes":plans.every((fp,i)=>{
			const {horizon:h,q,capital:cap,noToken,tokenNet,pStar,gas,funding,slip,labor,carry,drop,claimCost,mins}=prices[i],
				loss=gas+funding+slip+labor+carry,payoff=drop-claimCost
			return q===fp.chances[h]
				&&close(gas,fp.tx*fp.chain.gas)
				&&close(carry,cap*A.riskFreeRate*h/A.year)
				&&close(labor,wage(mins))
				&&close(noToken,-loss)&&close(tokenNet,payoff-loss)
				&&(payoff<=0?pStar===null:close(pStar,loss/payoff))
		}),
		"one first action":plans.every((p,i)=>{
			const next=chooseFarm(p)
			return ["verdict","capital","horizon","net"].every(k=>p[k]===next[k])
				&&rows[i].farm_steps[0].startsWith(actionTerms(p)+".")
		}),
		"action counts":same(verdicts,byGrade(plans))&&values(verdicts).reduce((a,b)=>a+b,0)===rs.length,
		"Watch conditional entry":watch.every(p=>
			p.steps.slice(2).every(([,body])=>/^If (entry trigger is met|position )/.test(body))),
		"Watch trigger replay":watch.every(p=>{
			const {apr,rule}=p.trigger,{capital,horizon,net:base}=p.trial,net=priceFarm(p,capital,{horizon,apr}).net
			return p.steps[1][1].includes(rule)&&rule.includes(aprLabel(apr))&&base<0&&close(net,0)&&aprCeil(apr)>=apr
		}),
		"hands-on total":[...prices,...plans.flatMap(p=>values(p.stress).filter(s=>s.capital))].every(p=>
			p.mins===p.prepMins+p.exitMins+p.checkMins&&p.checkMins===weeks(p.horizon)*A.weeklyMins),
		"expected net identity":prices.every(({q,tokenNet,noToken,net})=>close(net,q*tokenNet+(1-q)*noToken)),
		"Break-even":samples.length>=3&&[0,floor(samples.length/2),-1].every(i=>{
			const p=samples.at(i),fp=plans[prices.indexOf(p)],[{odds:q,share}]=targetsFor(p,fp.quote).targets
			return[{q},{share}].every(s=>abs(priceFarm(fp,p.capital,{horizon:p.horizon,...s}).net)<=.01)
		}),
		"stress counts":entries(stress).every(([k,{all,farm}])=>keys(all).every(v=>{
			const matches=plans.filter(p=>p.stress[k].verdict===v)
			return all[v]===matches.length&&farm[v]===count(matches,isFarm)
		})),
		"drop-one folds and counts":terms.every(t=>same(ablation[t],confirmed(tests,t))
			&&schemes.every(k=>ablation[t][k].n===headline[k].n
				&&foldRows(tests[k]).every(r=>finite(r[t])))
			&&outer.every(f=>{
				const {odds,drop,inputs:[[p]]}=f,cap=drop[t],screen=odds[t]??odds.full,
					q={...p,...(t==="age"?{ageDays:1}:t==="tvl"?{rawSize:2,size:3}:{growth:20,size:3})}
				return cap.omit===t&&same(capX(cap,p),capX(cap,q))&&same(oddsX(screen,p),oddsX(screen,q))
			})),
		"drop-one issuer replay":same(ablation.issuer,issuerTest(tests))&&outer.every(f=>{
			const [fit,w]=f.confirmed
			return f.inputs.every(([p,s,h],i)=>f.rows[i].confirmed===errFor(fit,p,s,h,w)
				&&f.rows[i].issuer===errFor(fit,p,s,1,w))
		}),
		"board digest":digest(boardRows(rs))===hash
	})]
}
function buildModel(snap){
	const recs=prepare(snap),groups=groupBy(recs,p=>p.status),pts=capPeers(groups.traded??[]),
		cats=Map.groupBy(recs,p=>p.category),
		review=new Date(Date.parse(snap.as_of)+A.reviewIn*DAY).toISOString().slice(0,10)
	if(pts.length<3) throw new Error("Need 3 screened caps.")
	const value=valueTest(pts,recs),{fit,weight,ranges:{bounds}}=value,
		oddsPts=recs.filter(screened),
		curve=fitOdds(oddsPts),
		odds={fit:curve,validation:record(["loo","walk"],k=>oddsTest(folds(oddsPts,k==="walk",A.oddsWarmup)))}
	const rs=(groups.ranked??[]).map(p=>{
		const launchCap=capFor(fit,p),tokenOdds=oddsFor(curve,p),valueAge=ageMul(tokenOdds,weight),haircut=issuer(p),
			row={...p,launchCap,tokenOdds,valueAge,haircut,peers:peersOf(p,pts),score:score(launchCap,valueAge,haircut)}
		row.equation=equationFor(fit,row)
		const cat=p.category,growth=cat?quant(cats.get(cat).map(r=>r.change_7d).filter(finite),A.exitQ):null
		return{...row,plan:farmPlan(row,review,curve,growth)}
	}).sort(rankBy("score")).map((p,i)=>({...p,rank:i+1}))
	for(const p of rs){
		const {plan:fp,score}=p,[lo,hi,midLo,midHi]=bandFor(bounds,p.family).map(q=>score*exp(q)),band=[lo,hi]
		p.ranges={[bandPct]:band,50:[midLo,midHi]}
		p.edgePlans=fp.capital?band.map(v=>priceFarm(fp,fp.capital,{share:v/score})):[]
	}
	const counts={...record(statuses,k=>groups[k]?.length??0),total:recs.length,watchCovered:count(rs,p=>p.watchlist),
		watchTotal:snap.watchlist.length,valueFit:pts.length,oddsFit:oddsPts.length},
		plans=plansOf(rs),verdicts=byGrade(plans),farms=plans.filter(isFarm),
		stress=record(stressKeys,k=>{
			const get=p=>grade(p.stress[k])
			return{all:byGrade(plans,get),farm:byGrade(farms,get)}
		})
	return{rows:rs,recs,board:{rows:boardRows(rs)},counts,verdicts,stress,
		value,odds,calibration:pts,assumptions:settings}
}
const statusOf=k=>reasons[k]?.[0],reasons={cap:["traded","Positive market cap"],id:["recorded","Token ID or symbol recorded"],
		product:["setAside","Wrapped, staked or bridged product"],exchange:["setAside","Exchange category or name"],
		pre:["ranked","Pre-token"],watch:["ranked","Watchlist exception"]},
	statuses=unique(values(reasons).map(([status])=>status)),
	timing="Launch chance = rise in token-likeness from day d to d + horizon over (1 − token-likeness at d), TVL fixed; the snapshot has no launch dates.",
	settings={parameters:A,timing,
	notes:[`Test cap ${whole(A.tickets.at(-2))}. Farm requires ${A.farmRatio}× cost in expected proceeds and no flags.`,
		`Depositors get ${pct(A.depositorShare,0)} of rewards. ${pct(A.tvlShare,0)} of TVL competes.`,
		"Issuer haircut is fixed. Excludes yield, taxes and price moves."]}
if(typeof module==="object") module.exports={buildModel,boardChecks,selfChecks,boardRows,digest,exportManifest,
	priceFarm,chooseFarm,firstAction,actionCounts,forms,outerTerms}
