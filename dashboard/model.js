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
	familyOf=new Map(entries(methods).flatMap(([$_family,cols])=>cols.slice(6).map(cat=>[cat,$_family])))
for(const [cat,[,,,$_family]] of entries(plays)) if($_family) familyOf.set(cat,$_family)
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
			$_family=familyOf.get(cat)||"Other",
			isLiquid=liquid.includes(cat),
			stamp=Date.parse(p.listed_at),
			date=finite(stamp)?stamp:null,
			ageDays=date===null?null:max(1,floor((asOf-date)/DAY)),
			growth=growthFor(p),
			receipt=name.match(/\b(?:wrapped|bridged|staked)\b/i)?.[0]||(!isLiquid&&name.match(/\bstaking\b/i)?.[0]),
			venue=name.match(exchange)?.[0],wrapper=products.includes(cat)||!!receipt,
			product=wrapper||cat==="CEX"||!!venue,
			recorded=hasToken(p),
			$_watchlist=snap.watchlist.includes(p.slug),
			$_flags=recorded?[]:flagsFor(p,words),
			reason=hasCap(p)?"cap":recorded?"id":product&&!$_watchlist?(wrapper?"product":"exchange"):product?"watch":"pre",
			status=reasons[reason][0],
			nameRule=[venue,receipt,...$_flags.filter(f=>f!=="Liquid staking/restaking")].filter(Boolean).join(" · ")
		return{...p,family:$_family,date,ageDays,growth,flags:$_flags,
			product,excludedCap:product||isLiquid||idPrefix.test(id),watchlist:$_watchlist,recorded,status,reason,nameRule,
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

function fitCap(pts,$_form,omit){
	const age=omit!=="age"&&($_form==="direct"||$_form==="pooled")?medAge(pts):0,
		families=age&&$_form==="pooled"?unique(pts.map(p=>p.family)):[],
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
		$_groups=Map.groupBy(dated,p=>p.date),splits=[]
	let i=0
	for(const test of $_groups.values()){
		if(i>=warm) splits.push([dated.slice(0,i),test])
		i+=test.length
	}
	return splits
}

const wideBand=80,bandPcts=[wideBand,50],levels=[.1,.9,.25,.75],familyKey=p=>p.family,laneOf=p=>p.status,
	shipped=r=>r.shipped,
	byFamily=rs=>groupBy(rs,familyKey),
	bandKind=($_groups,f)=>$_groups[f]?.length>=8?f:"Other",
	bandFor=(bounds,f)=>bounds[f]??bounds.Pooled
function fitBands(rows){
	const $_groups=byFamily(rows),kind=f=>bandKind($_groups,f),kinds=groupBy(rows,r=>kind(r.family)),
		errors=rows.map(shipped),pooled=levels.map(q=>quant(errors,q)??0),
		local=record(keys(kinds),k=>{
			const es=kinds[k].map(shipped),n=es.length
			return levels.map((q,i)=>(n*quant(es,q)+8*pooled[i])/(n+8))
		})
	return{...record(keys($_groups),f=>local[kind(f)]),Pooled:pooled}
}
function coverageFor(folds,$_groups,i){
	const pooled={n:0,hits:0},result={Pooled:pooled}
	for(const {inner,rows,bounds} of folds) if(inner.length) for(const {family:$_family,shipped} of rows){
		const band=bandFor(bounds,$_family),kind=bandKind($_groups,$_family)
		for(const s of [pooled,result[kind]??={n:0,hits:0}]){
			s.n++
			s.hits+=band[i]<=shipped&&shipped<=band[i+1]
		}
	}
	return result
}
const forms={current:"Full token-likeness",direct:"Age power on cap",pooled:"Family-pooled age power",shrink:"Shrunk token-likeness"},
	outerTerms={tvl:"TVL",growth:"7d growth",age:"Age",issuer:"Issuer"},
	$_outerTests={walk:"Walk-forward",family:"Leave-one-family-out"},
	$_schemes=keys($_outerTests),terms=keys(outerTerms).slice(0,-1),
	byTest=read=>record($_schemes,read),
	weights=[.125,.25,.5,.75,1],
	mixFor=($_form,w)=>$_form==="current"?1:$_form==="shrink"?w:0,
	ageMul=(s,w)=>1-w*(1-s),
	errFor=(fit,p,s,h,w)=>p.response-log(score(capFor(fit,p),ageMul(s,w),h))
function training(test,$_recs,k){
	const held=new Set(test.map(tokenKey)),{date,family:$_family}=test[0]
	return $_recs.filter(p=>!held.has(tokenKey(p))&&
		(k==="walk"?p.date!==null&&p.date<date:p.family!==$_family))
}
function capFolds(pts,$_recs,cache,warm){
	return byTest(k=>(k==="walk"?folds(pts,true,warm):leaveOut(pts,familyKey)).map(([train,test])=>{
		const pool=training(test,$_recs,k),ratio=quant(train.map(p=>p.mcap_usd/p.tvl_usd)),
			screen=pool.filter(screened),key=screen.map(slugOf).join("\n"),
			odds=cache.get(key)??record(["full","tvl","age"],t=>fitOdds(screen,t)),words=issuers(pool)
		cache.set(key,odds)
		return{train,eligible:pool,odds,
			inputs:test.map(p=>[p,oddsFor(odds.full,p),flagsFor(p,words).length?A.haircut:1]),
			rows:test.map(p=>({family:p.family,flat:p.response-log(p.tvl_usd*ratio)}))}
	}))
}
const capForms=keys(forms).slice(0,-1)
function scoreRows({inputs:$_inputs,rows,odds},fit,w,key){
	const screen=odds[fit.omit]
	$_inputs.forEach(([p,s,h],i)=>rows[i][key]=errFor(fit,p,screen?oddsFor(screen,p):s,key==="issuer"?1:h,w))
}
function scoreFold($_fold,kinds,omit){
	const {train}=$_fold,base=fitCap(train,"current",omit)
	for(const k of kinds){
		const fit=k==="direct"||k==="pooled"?fitCap(train,k,omit):base
		scoreRows($_fold,fit,k==="current"?1:+k||0,k)
	}
}
const foldRows=fs=>fs.flatMap(f=>f.rows),allFolds=$_tests=>values($_tests).flat(),
	missOf=(rs,k)=>rs.length?exp(quant(rs.map(r=>abs(r[k])))):null,
	scoresFor=($_tests,kinds)=>{
		const errors=byTest(k=>foldRows($_tests[k])),pooled=values(errors).flat()
		return record(kinds,f=>({...byTest(k=>missOf(errors[k],f)),pooled:missOf(pooled,f)}))
	},
	chooseForm=({flat,...$_scores})=>keys($_scores).filter(f=>$_schemes.every(k=>$_scores[f]?.[k]!=null&&$_scores[f][k]<flat[k]))
		.sort((a,b)=>$_scores[a].pooled-$_scores[b].pooled)[0]
function innerScores(folds,omit){
	const kinds=[...capForms,...weights]
	for(const $_fold of allFolds(folds)) scoreFold($_fold,kinds,omit)
	return scoresFor(folds,["flat",...kinds])
}
const bestMix=($_scores,k)=>$_scores[weights[0]]?.[k]==null?.5:
	weights.reduce((a,b)=>$_scores[b][k]<$_scores[a][k]?b:a)
function confirm($_fold,$_scores,omit){
	const w=bestMix($_scores,"pooled"),{current,direct,pooled,flat}=$_scores,
		$_form=chooseForm({current,direct,pooled,flat,shrink:$_scores[w]})??"current",
		fit=fitCap($_fold.train,$_form,omit),$_weight=mixFor($_form,w)
	if(omit) ($_fold.drop??={})[omit]=fit
	else{
		$_fold.confirmed=[fit,$_weight]
		scoreRows($_fold,fit,$_weight,"issuer")
	}
	scoreRows($_fold,fit,$_weight,omit??"confirmed")
}
const issuerTest=$_tests=>foldRows(allFolds($_tests)).some(r=>r.issuer!==r.confirmed)?confirmed($_tests,"issuer"):null
function valueTest(pts,$_recs){
	const cache=new Map,foldsFor=(pts,$_recs,warm)=>capFolds(pts,$_recs,cache,warm),$_tests=foldsFor(pts,$_recs)
	for(const [k,folds] of entries($_tests)) for(const $_fold of folds){
		const inner=foldsFor($_fold.train,$_fold.eligible,12),$_scores=innerScores(inner),w=bestMix($_scores,k)
		$_fold.inner=inner.family
		scoreFold($_fold,[...capForms,w])
		for(const row of $_fold.rows) row.shrink=row[w]
		confirm($_fold,$_scores)
		for(const omit of terms) confirm($_fold,innerScores(inner,omit),omit)
	}
	const $_candidates=scoresFor($_tests,[...keys(forms),"flat"]),
		$_winner=chooseForm($_candidates),$_form=$_winner??"current",
		inner=foldsFor(pts,$_recs,12),
		$_weight=$_form==="shrink"?bestMix(innerScores(inner),"pooled"):mixFor($_form,0),
		fit=fitCap(pts,$_form),summary=k=>confirmed($_tests,k),$_headline=summary(),
		$_ablation={...record(terms,summary),issuer:issuerTest($_tests)},$_groups=byFamily(pts),
		ship=f=>scoreRows(f,f.bandFit=fitCap(f.train,$_form),$_weight,"shipped")
	for(const f of allFolds($_tests)){
		[f,...f.inner].forEach(ship)
		f.bounds=fitBands(foldRows(f.inner))
	}
	const {family:$_family}=inner
	$_family.forEach(ship)
	return{tests:$_tests,candidates:$_candidates,form:$_form,winner:$_winner,weight:$_weight,fit,headline:$_headline,ablation:$_ablation,ranges:{
		bounds:fitBands(foldRows($_family)),
		coverage:record(bandPcts,p=>byTest(k=>coverageFor($_tests[k],$_groups,2*bandPcts.indexOf(p))))}}
}
const confirmed=($_tests,$_term="confirmed")=>byTest(k=>{
	const rs=foldRows($_tests[k])
	return{miss:missOf(rs,$_term),flat:missOf(rs,"flat"),n:rs.length}
}),
	sigmoid=x=>1/(1+exp(-limit(x,-35,35))),
	oddsX=({age,omit},p)=>omit==="tvl"?[1,logAge(p,age)]:omit==="age"?[1,p.rawSize]:[1,p.rawSize,logAge(p,age)]
function fitOdds(pts,omit){
	const fit={age:omit==="age"?0:medAge(pts),omit},
		$_inputs=pts.map(p=>oddsX(fit,p)),
		pen=[1e-6,A.oddsRidge]
	if(omit!=="tvl"&&omit!=="age") pen.push(A.oddsRidge)
	let beta=zero(pen.length)
	for(let i=0;i<20;i++){
		const eq=normal(pen)
		eq.target=beta.map((c,j)=>-c*pen[j])
		for(let j=0;j<pts.length;j++){
			const x=$_inputs[j],p=sigmoid(dot(x,beta))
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
function peersOf({rawSize:$_rawSize,category,family:$_family},pts){
	const gap=p=>abs(p.rawSize-$_rawSize)+(p.category===category?0:p.family===$_family?A.familyGap:A.categoryGap)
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
		$_checkMins=weeks(h)*A.weeklyMins,mins=prepMins+exitMins+$_checkMins,
		hold=max(h,lockup)+delay,
		{bridge,gas:txGas}=fp.chain,
		gas=(fp.probeGas+entryGas+exitGas)*cost,
		$_funding=bridge*cost,slip=(cap+A.testUsd)*slipPct/100*cost,
		labor=wage(mins)*cost,
		carry=cap*(A.riskFreeRate*hold/A.year)*cost,
		loss=gas+$_funding+slip+labor+carry,
		$_reward=cap*h/A.year*apr/100,
		drop=fp.grossCap*(cap/(fp.rivalTvl+cap))*A.depositorShare*share,
		$_claimCost=(txGas*A.claimTx+wage(A.claimMins)+drop*slipPct/100)*cost,
		$_payoff=drop-$_claimCost,
		$_pStar=$_payoff>0?(loss-$_reward)/$_payoff:null,
		multiple=(q*$_payoff+$_reward)/loss,
		$_verdict=multiple<1?"SKIP":multiple>=A.farmRatio&&!fp.flagged?"FARM":"MARGINAL",
		net=q*$_payoff-loss+$_reward
	return{capital:cap,horizon:h,q,cost:loss,gas,funding:$_funding,slip,labor,carry,hold,drop,claimCost:$_claimCost,pStar:$_pStar,
		prepMins,exitMins,checkMins:$_checkMins,mins,noToken:$_reward-loss,tokenNet:$_payoff-loss+$_reward,net,verdict:$_verdict}
}
function chooseFarm(fp,quote=fp.quote,h=0){
	const byNet=(a,b)=>b.net>a.net?b:a,hs=h?[h]:A.horizons,ladder=A.tickets.map(cap=>hs.map(horizon=>priceFarm(fp,cap,{quote,horizon}))),
		farm=ladder.map(r=>r.filter(isFarm)).find(r=>r.length)
	if(farm) return farm.reduce(byNet)
	const trials=ladder.slice(0,-1),test=trials.map(r=>r.reduce(byNet)).find(p=>p.net>=0)
	return test?{...test,verdict:"MARGINAL"}:
		{capital:0,net:0,cost:0,verdict:"SKIP",trial:trials.flat().reduce((a,b)=>cashApr(b)<cashApr(a)?b:a)}
}
const $_stages={SKIP:"Watch",MARGINAL:"Test",FARM:"Farm"},stageKeys=keys($_stages),
	firstAction=({verdict:$_verdict,capital:$_capital,horizon})=>$_stages[$_verdict]+($_capital?` · ${whole($_capital)} · ${horizon} d`:""),
	actionCounts=counts=>stageKeys.map(v=>counts[v]+" "+$_stages[v]).join(" / ")
function targetsFor({q,pStar:$_pStar,cost,drop,claimCost:$_claimCost},{slippage:$_slippage}){
	$_slippage/=100
	const fixed=$_claimCost-drop*$_slippage,maxCost=q*(drop-$_claimCost)
	return{maxCost:maxCost<0?null:maxCost,targets:[1,A.farmRatio].map(m=>{
		const odds=$_pStar===null?null:m*$_pStar,
			$_reward=q&&$_slippage<1?(m*cost/q+fixed)/(1-$_slippage):null
		return{odds,drop:$_reward,share:$_reward!==null&&drop?$_reward/drop:null}
	})}
}
const timeFee=(m,fees=0)=>`${usd(wage(m)+fees)} · ${m} min`,
	handsOn=p=>p.mins+" min hands-on",
	farmTime=p=>`${handsOn(p)} (${p.prepMins} setup + ${p.exitMins} exit + ${p.checkMins} checking)`,
	farmCost=({cost,gas,funding:$_funding,slip,labor,carry})=>
		`${usd(cost)} total (gas ${usd(gas)} + funding ${usd($_funding)} + slippage ${usd(slip)} + time ${usd(labor)} + capital cost ${usd(carry)})`,
	farmNet=n=>(n<0?"−":n>0?"+":"")+usd(abs(n)),
	cashApr=({capital:$_capital,horizon,net})=>-net/($_capital*horizon/A.year)*100,
	aprCeil=apr=>ceil(apr*10)/10,aprLabel=apr=>aprCeil(apr).toFixed(1)+"% APR",
	aprBasis=({q,drop,claimCost:$_claimCost})=>q&&drop!==$_claimCost?`after token EV ${farmNet(q*(drop-$_claimCost))}`:"cash APR alone",
	watchLines=(p,format=whole)=>[`Watch · needs ${aprLabel(cashApr(p))}`,aprBasis(p),`${farmNet(p.net)} at ${format(p.capital)}, ${p.horizon} d`],
	actionTerms=p=>p.trial?watchLines(p.trial).join(" · "):
		`${firstAction(p)} · expected net ${farmNet(p.net)}`
function farmPlan(p,review,curve,exitGrowth){
	const {name:protocol,category:cat,family:$_family,website,url,tvl_usd:tvl}=p,[$_actions,bps,entryMin,...cols]=methods[$_family],
		[verb,entry,monitor]=cat?.endsWith("Bridge")?plays.Bridge:hasOwn(plays,cat)?plays[cat]:cols,
		tx=2*$_actions,chains=unique(p.chains),chain=routeFor(chains,tx),{name,gas,bridge,bridgeMins}=chain,
		native=assets[name],asset={
			Staking:native||(ethChains.includes(name)?"ETH":name+" native asset"),
			Network:/BTC$/.test(cat)?"BTC":native,LP:"USDC/USDT"
		}[$_family]||"USDC",
		ticket=cap=>$_family==="LP"?`${whole(cap/2)} USDC + ${whole(cap/2)} USDT`:`${whole(cap)} ${asset}`,
		{verifyMinutes:verify,testUsd:$_testUsd,exitMins,claimMins,weeklyMins}=A,
		prep=A.routeMins+A.testMinutes,$_slippage=bps/100,
		quote={entryGas:gas*($_actions-1),exitGas:gas,slippage:$_slippage,delay:0,lockup:0},
		fp={chain,quote,probeGas:gas*$_actions,chances:record(A.horizons,h=>launch(curve,p,h)),
			rivalTvl:tvl*A.tvlShare,grossCap:p.launchCap*p.haircut,
			prepMins:verify+prep+entryMin,exitMins,flagged:!!p.flags.length},
		result=chooseFarm(fp),price=priced(result),
		{capital:cap,horizon:h}=price,apr=result.trial?cashApr(price):null,
		trigger=apr===null?null:{apr,rule:`the venue quotes ≥ ${aprLabel(apr)} in cash rewards on ${ticket(cap)} for ${h} d (${aprBasis(price)})`},
		$_route=`Plan route: ${name} (cheapest priced of ${chains.length} listed)`,
		gate=trigger?"If entry trigger is met":"If eligible",
		exits=[
			`TVL < ${whole(tvl*A.exitTvlShare)} (${pct(A.exitTvlShare,0)} of snapshot TVL)`,
			`claim eligibility confirmed and tokens claimable, or day ${h}`],
		probeFees=bridge+fp.probeGas+$_testUsd*$_slippage/100,
		weekly=timeFee(weeklyMins)+"/check",site=website||url
	if(exitGrowth!=null) exits.push(`7d TVL growth < ${exitGrowth.toFixed(2)}% (${cat}, bottom 10% cutoff) two weeks running`)
	const steps=[
		["First action",`${actionTerms(result)}. ${$_route}.`,
			trigger?`${timeFee(0)} to wait. Review ${review}.`:`${farmCost(price)} · ${farmTime(price)}`],
		["Verify",`${trigger?gate+", confirm":"Confirm"} ${protocol} venue, reward rules, assets, KYC, caps and withdrawals. Wait if unverified or ineligible.${site?" "+site:""}`,timeFee(verify)],
		["Rehearse",`${gate} and venue is verified, fund ${name}, put in ${ticket($_testUsd)} and withdraw it. Stop on failure or delay.`,
			`${timeFee(prep,probeFees)} + ${2*bridgeMins} min funding wait`],
		["Entry",`${gate} and rehearsal passes on ${name}, ${verb} ${ticket(cap)} ${entry}.`,
			timeFee(entryMin,quote.entryGas+cap*$_slippage/100)],
		["Monitor",`If position opens, log points, TVL, ${monitor} weekly.`,weekly],
		["Exit",`If position opens on ${name}, exit on ${exits.join(", or ")}.`,timeFee(exitMins,gas)],
		["Sale assumption",`If position qualifies, the model assumes sale at ~${whole(p.launchCap)} implied circulating cap${p.haircut===1?"":" before issuer adjustment"}.`,
			timeFee(claimMins,price.claimCost-wage(claimMins))]
	]
	if(trigger) steps.splice(1,0,["Entry trigger",
		`Enter only if ${trigger.rule}.`,timeFee(0)])
	const stress=record($_stressKeys,k=>trigger?result:priceFarm(fp,cap,{horizon:h,...stresses[k]}))
	return{...fp,...result,trigger,route:$_route,ticketFor:ticket,steps,exits,tx,stress}
}
const grade=p=>p.verdict,isFarm=p=>grade(p)==="FARM",grades=["FARM","MARGINAL","SKIP"],
	stresses={doubleCost:{cost:A.stressCost},halfShare:{share:A.stressShare}},$_stressKeys=keys(stresses),
	plansOf=rs=>rs.map(p=>p.plan),priced=p=>p.trial??p
const boardRows=rs=>rs.map(({slug,name,rank,score,launchCap,tokenOdds:$_tokenOdds,valueAge,haircut,ranges:$_ranges,plan:fp})=>({slug,name,rank,
	implied_value_usd:score,launch_value_usd:launchCap,token_odds:$_tokenOdds,
	token_likeness_factor:valueAge,issuer_factor:haircut,implied_value_ranges_usd:$_ranges,
	farm_steps:fp.steps.map(([,body,terms])=>body+" "+terms)})),
	exportManifest=rows=>rows.map(({rank,slug,implied_value_usd,farm_steps})=>
	[rank,slug,implied_value_usd,stageKeys.find(v=>$_stages[v]===farm_steps[0].split(" · ")[0])])
const jsonBytes=o=>new TextEncoder().encode(JSON.stringify(o))
function digest(rs){
	let hash=2166136261
	for(const byte of jsonBytes(rs)) hash=Math.imul(hash^byte,16777619)
	return(hash>>>0).toString(16).padStart(8,"0")
}
function boardChecks(board,{protocols:$_protocols,watchlist:$_watchlist},bytes){
	const rs=board?.rows??board
	if(!Array.isArray(rs)) return[{name:"board_file",pass:false}]
	const known=slugSet($_protocols),slugs=slugSet(rs),n=rs.length
	return checks({
		board_file:(bytes??jsonBytes(board).length)<=8*1024*1024
			&&n>=100&&n<=4000&&slugs.size===n&&rs.every(p=>{
			const {slug,name,rank,implied_value_usd:v,farm_steps:steps}=p??{}
			return known.has(slug)&&/^\S{1,128}$/u.test(slug)&&typeof name==="string"&&name.trim()
				&&isInteger(rank)&&rank>0&&isInteger(v)&&v>0&&v<=1e14&&Array.isArray(steps)
		}),
		sorted_by_value:unique(rs.map(p=>p?.implied_value_usd)).length>1&&inOrder(rs.toSorted((a,b)=>a?.rank-b?.rank)),
		coverage:$_watchlist.every(slug=>slugs.has(slug)),
		farm_steps:rs.every(p=>validSteps(p?.farm_steps))
	})
}
const inOrder=rs=>rs.every((p,i)=>p?.rank===i+1&&(!i||p.implied_value_usd<=rs[i-1]?.implied_value_usd)),
	validSteps=steps=>Array.isArray(steps)&&steps.length>=3&&steps.length<=12
		&&steps.every(s=>typeof s==="string"&&/^.{20,600}$/s.test(s.trim())&&/\$\d.*\d+ min/u.test(s))
function selfChecks({rows:rs,board,counts,recs:$_recs,verdicts,stress,calibration:caps,value,odds:{fit:curve}},snap,hash){
	const {rows}=board,{protocols:$_protocols}=snap,{total,ranked}=counts,
		{headline:$_headline,tests:$_tests,fit,form:$_form,weight:$_weight,candidates:$_scores,ablation:$_ablation,ranges:{coverage:$_coverage}}=value,
		outer=allFolds($_tests),
		plans=plansOf(rs),$_prices=plans.map(priced),
		watch=plans.filter(p=>p.verdict==="SKIP"),
		$_samples=$_prices.filter(p=>p.pStar!==null&&p.q>0&&p.drop>0),close=(a,b)=>abs(a-b)<1e-8
	return[...boardChecks(board,snap),...checks({
		"calibration caps":caps.every(p=>hasCap(p)&&!p.excludedCap),
		"token screen":total===$_protocols.length&&ranked===rs.length
			&&statuses.reduce((n,k)=>n+counts[k],0)===total
			&&$_recs.length===total&&slugSet($_recs).size===$_recs.length
			&&$_recs.every((p,i)=>p.slug===$_protocols[i].slug&&reasons[p.reason]?.[0]===p.status)
			&&statuses.every(k=>count($_recs,p=>p.status===k)===counts[k]),
		"deployed value factors":rs.length===rows.length&&rs.every((p,i)=>{
			const cap=capFor(fit,{...p,size:grownSize(p.tvl_usd,growthFor(p))}),
				{slug,rank,launch_value_usd,token_likeness_factor:a,token_odds:s,issuer_factor:h,implied_value_usd:v}=rows[i]
			return slug===p.slug&&rank===i+1&&launch_value_usd===cap&&a===ageMul(s,$_weight)
				&&v===score(cap,a,h)&&p.plan.grossCap===cap*h
		}),
		"displayed value equation":rs.every(p=>scoreEq(p.equation)===p.score),
		"token score bounds":rs.every(p=>p.tokenOdds>0&&p.tokenOdds<1),
		"outer candidate replay":$_form===(chooseForm($_scores)??"current")&&same($_scores,scoresFor($_tests,keys($_scores))),
		"training-only headline":same($_headline,confirmed($_tests))
			&&foldRows(outer).every(r=>finite(r.confirmed)),
		"training-only shipped band residuals":outer.every(f=>{
			const {inner,bounds}=f,train=new Set(f.train),trained=p=>train.has(p)
			return inner.every(g=>g.train.every(trained)&&g.inputs.every(([p])=>trained(p)))
				&&[f,...inner].every(({inputs:$_inputs,rows,bandFit})=>$_inputs.every(([p,s,h],i)=>
					rows[i].shipped===errFor(bandFit,p,s,h,$_weight)))
				&&same(bounds,fitBands(foldRows(inner)))
		}),
		"held-out range coverage":bandPcts.every((p,i)=>$_schemes.every(k=>
			same($_coverage[p][k],coverageFor($_tests[k],byFamily(caps),2*i)))),
		"flagged plans":rs.every(p=>p.haircut===issuer(p)
			&&(!p.flags.length||!isFarm(p.plan))),
		"launch chance":plans.every(p=>values(p.chances).every((q,i,curve)=>q>=(curve[i-1]??0)&&q<=1)),
		"age chart horizon":rs.every((p,i)=>{
			const {horizon:h,q}=$_prices[i],{age,points}=series(curve,p,h)
			return points.some(([d,s])=>d===age&&s===q)
		}),
		"farm outcomes":plans.every((fp,i)=>{
			const {horizon:h,q,capital:cap,noToken:$_noToken,tokenNet:$_tokenNet,pStar:$_pStar,gas,funding:$_funding,slip,labor,carry,drop,claimCost:$_claimCost,mins}=$_prices[i],
				loss=gas+$_funding+slip+labor+carry,$_payoff=drop-$_claimCost
			return q===fp.chances[h]
				&&close(gas,fp.tx*fp.chain.gas)
				&&close(carry,cap*A.riskFreeRate*h/A.year)
				&&close(labor,wage(mins))
				&&close($_noToken,-loss)&&close($_tokenNet,$_payoff-loss)
				&&($_payoff<=0?$_pStar===null:close($_pStar,loss/$_payoff))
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
			const {apr,rule}=p.trigger,{capital:$_capital,horizon,net:base}=p.trial,net=priceFarm(p,$_capital,{horizon,apr}).net
			return p.steps[1][1].includes(rule)&&rule.includes(aprLabel(apr))&&base<0&&close(net,0)&&aprCeil(apr)>=apr
		}),
		"hands-on total":[...$_prices,...plans.flatMap(p=>values(p.stress).filter(s=>s.capital))].every(p=>
			p.mins===p.prepMins+p.exitMins+p.checkMins&&p.checkMins===weeks(p.horizon)*A.weeklyMins),
		"expected net identity":$_prices.every(({q,tokenNet:$_tokenNet,noToken:$_noToken,net})=>close(net,q*$_tokenNet+(1-q)*$_noToken)),
		"Break-even":$_samples.length>=3&&[0,floor($_samples.length/2),-1].every(i=>{
			const p=$_samples.at(i),fp=plans[$_prices.indexOf(p)],[{odds:q,share}]=targetsFor(p,fp.quote).targets
			return[{q},{share}].every(s=>abs(priceFarm(fp,p.capital,{horizon:p.horizon,...s}).net)<=.01)
		}),
		"stress counts":entries(stress).every(([k,{all,farm}])=>keys(all).every(v=>{
			const matches=plans.filter(p=>p.stress[k].verdict===v)
			return all[v]===matches.length&&farm[v]===count(matches,isFarm)
		})),
		"drop-one folds and counts":terms.every(t=>same($_ablation[t],confirmed($_tests,t))
			&&$_schemes.every(k=>$_ablation[t][k].n===$_headline[k].n
				&&foldRows($_tests[k]).every(r=>finite(r[t])))
			&&outer.every(f=>{
				const {odds,drop,inputs:[[p]]}=f,cap=drop[t],screen=odds[t]??odds.full,
					q={...p,...(t==="age"?{ageDays:1}:t==="tvl"?{rawSize:2,size:3}:{growth:20,size:3})}
				return cap.omit===t&&same(capX(cap,p),capX(cap,q))&&same(oddsX(screen,p),oddsX(screen,q))
			})),
		"drop-one issuer replay":same($_ablation.issuer,issuerTest($_tests))&&outer.every(f=>{
			const [fit,w]=f.confirmed
			return f.inputs.every(([p,s,h],i)=>f.rows[i].confirmed===errFor(fit,p,s,h,w)
				&&f.rows[i].issuer===errFor(fit,p,s,1,w))
		}),
		"board digest":digest(boardRows(rs))===hash
	})]
}
function buildModel(snap){
	const $_recs=prepare(snap),$_groups=groupBy($_recs,laneOf),pts=capPeers($_groups.traded??[]),
		cats=Map.groupBy($_recs,p=>p.category),
		review=new Date(Date.parse(snap.as_of)+A.reviewIn*DAY).toISOString().slice(0,10)
	if(pts.length<3) throw new Error("Need 3 screened caps.")
	const value=valueTest(pts,$_recs),{fit,weight:$_weight,ranges:{bounds}}=value,
		oddsPts=$_recs.filter(screened),
		curve=fitOdds(oddsPts),
		odds={fit:curve,validation:record(["loo","walk"],k=>oddsTest(folds(oddsPts,k==="walk",A.oddsWarmup)))}
	const rs=($_groups.ranked??[]).map(p=>{
		const launchCap=capFor(fit,p),$_tokenOdds=oddsFor(curve,p),valueAge=ageMul($_tokenOdds,$_weight),haircut=issuer(p),
			row={...p,launchCap,tokenOdds:$_tokenOdds,valueAge,haircut,peers:peersOf(p,pts),score:score(launchCap,valueAge,haircut)}
		row.equation=equationFor(fit,row)
		const cat=p.category,growth=cat?quant(cats.get(cat).map(r=>r.change_7d).filter(finite),A.exitQ):null
		return{...row,plan:farmPlan(row,review,curve,growth)}
	}).sort(rankBy("score")).map((p,i)=>({...p,rank:i+1}))
	for(const p of rs){
		const {plan:fp,score}=p,[lo,hi,midLo,midHi]=bandFor(bounds,p.family).map(q=>score*exp(q)),band=[lo,hi]
		p.ranges={[wideBand]:band,50:[midLo,midHi]}
		p.edgePlans=fp.capital?band.map(v=>priceFarm(fp,fp.capital,{share:v/score})):[]
	}
	const counts={...record(statuses,k=>$_groups[k]?.length??0),total:$_recs.length,watchCovered:count(rs,p=>p.watchlist),
		watchTotal:snap.watchlist.length,valueFit:pts.length,oddsFit:oddsPts.length},
		plans=plansOf(rs),verdicts=byGrade(plans),farms=plans.filter(isFarm),
		stress=record($_stressKeys,k=>{
			const get=p=>p.stress[k].verdict
			return{all:byGrade(plans,get),farm:byGrade(farms,get)}
		})
	return{rows:rs,recs:$_recs,board:{rows:boardRows(rs)},counts,verdicts,stress,
		value,odds,calibration:pts,assumptions:settings}
}
const reasons={cap:["traded","Positive market cap"],id:["recorded","Token ID or symbol recorded"],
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
