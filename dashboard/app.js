"use strict";
{
const {snapshot:snap,boardDigest:hash,boardBytes}=LaunchRadarData,
	model=buildModel(snap)
const $=(sel,root=document)=>root.querySelector(sel),$$=sel=>[...document.querySelectorAll(sel)],
	view=$("#view"),check=$("#checks"),
	text=(sel,root)=>$(sel,root)?.textContent,put=(sel,body)=>$(sel).innerHTML=body,

	html=(xs,fn,sep="")=>xs.map(fn).join(sep),small=body=>`<small>${body}</small>`,
	units=line=>line.replace(/(?<=\d) (?=(?:d|min)\b)/g,"&nbsp;"),
	planSmall=line=>small(units(line)),
	esc=value=>String(value??"").replace(/[&<>"]/g,c=>`&#${c.charCodeAt(0)};`),
	shown=(n,total)=>put("#shown",`${n}/${total} shown`),
	mark=ok=>ok==null?"":ok?"✓ ":"✗ ",
	chip=(label,ok)=>`<span class=chip data-pass=${ok}>${mark(ok)}${label}</span>`,

	signed=s=>s.replace(/(?<=^|[\s$(,])-(?=\$?\d)/g,"−"),
	money=n=>n==null?"unreachable":signed(usd(n)),short=compactUsd,
	net=p=>netUsd(displayNet(p)),yearly=p=>signed(pct(displayNet(p)/p.capital/p.horizon*year))+"/yr",dash="—",mult=n=>n==null?dash:n.toFixed(3)+"×",
	fixed=n=>n?.toFixed(3)??dash,perHour=p=>netUsd(displayNet(p)/p.mins*60)+" net/h hands-on",
	chg=n=>n==null?dash:(n>0?"+":"")+signed(n.toFixed(2))+"%",

	{rows:ranked,recs:all,counts,verdicts,stress,value:{headline:report,candidates:fits,fit:capFit,form,weight,ranges:{coverage,summary:rangeCoverage}},odds:{fit:curve,validation,comparisons},assumptions:{timing,notes},board:{rows:board}}=model,
	{total,ranked:rankCount,watchCovered:covered,watchTotal:watchN}=counts,
	byNet=(a,b)=>displayNet(b)-displayNet(a),
	topFarm=plansOf(ranked).filter(isFarm).sort(byNet)[0],
	headline=`${rankCount} pre-token protocols ranked by implied value · ${verdicts.FARM} Farm plans`+(topFarm
		?` · best net +${whole(displayNet(topFarm))}${topFarm.horizon===year?"/yr":`/${topFarm.horizon} d`} on ${short(topFarm.capital)}`:""),
	checks=[...boardChecks(model.board,snap,boardBytes),...selfChecks(model,snap,hash)],
	hashOk=digest(board)===hash,
	passed=count(checks,c=>c.pass),n=checks.length,allPass=passed===n,selfLine=`${passed}/${n} self-checks pass`,

	sign=n=>n<0?"−":"+",
	delta=(a,b)=>finite(a)&&finite(b)?sign(a-b)+abs(a-b).toFixed(3):dash,
	{auc,brier,tvl,tvlBrier}=validation.walk,
	metricDelta=(a,b)=>delta(+fixed(a),+fixed(b)),
	aucDelta="AUC "+metricDelta(auc,tvl),brierDelta="Brier "+metricDelta(brier,tvlBrier),
	dateOddsNote=lower(brier,tvlBrier)?`<b>${brierDelta} (better)</b><br>${aucDelta}`:aucDelta+"<br>"+brierDelta,
	oddsTitle=h=>`${h} d launch odds`,
	families=coverage[wide].family,
	bandNames=dict(bands,p=>{
		const rates=vals(coverage[p]).flatMap(({Pooled:{hits,n}})=>n?[round(100*hits/n)]:[])
		return rates.length?"held-out "+unique(rates.sort(asc)).join("–")+"%":"—"
	}),

	lanes={
		ranked:["Pre-token · ranked","Tokenless, incl. watchlist exceptions."],
		traded:["Token trades · market cap","Positive market cap."],
		recorded:["Token recorded · no cap","CoinGecko ID or symbol, no cap."],
		setAside:["Set aside · products/exchanges","Tokenless, off watchlist."]
	},
	choices=items=>["",...unique(items).sort()],
	scenarios=["2× cost","Reward share halved"],
	rowFailure="Row check failed",netTitle="Expected net",empty="<p class=inset>No matches.",
	cols={
		rank:["Rank","rank","asc"],name:["Protocol","name","asc"],
		value:["Implied value","score"],odds:["Tokened by age","tokenOdds"],tvl:["TVL","tvl_usd"],
		growth:["7d Δ","change_7d"],days:["Tokenless d",r=>r.ageDays??curve.age],
		verdict:["Action",p=>grades.indexOf(p.plan.verdict),"asc"],
		net:[netTitle,({plan:p})=>readMoney(net(priced(p)))]
	},
	order=k=>cols[k][2]||"desc",filters=[
		["Scope","scope",["all","watchlist"],"All ranked","Watchlist"],
		["Family","family",choices(ranked.map(familyKey)),"All families"],
		["Action","verdict",["",...grades],"All actions"],
		["Route chain","chain",choices(ranked.map(p=>p.plan.chain.name)),"All chains"],
		["Min TVL","tvl",["",1e7,5e7,1e8,5e8].map(String),"Any TVL"],
		["Issuer","flag",["","flagged","clear"],"Any issuer","Flagged","No flags"]
	],
	ariaSort=dir=>dir+"ending",base={q:"",sort:"rank",...object(filters.map(([,k,[v]])=>[k,v]))},
	bySlug=new Map(ranked.map(p=>[p.slug,p])),hashParts=({hash})=>hash.slice(1).split("?")
function readURL(){
	const [path,query]=hashParts(location),[route,slug]=path.split("/"),qs=new URLSearchParams(query),
		key=qs.get("sort"),dir=qs.get("dir"),sort=hasOwn(cols,key)?key:"rank",
		picked=unique(qs.getAll("compare").filter(slug=>bySlug.has(slug))).slice(0,3),
		st={...base,route:hasOwn(pages,route)?route:"board",slug,sort,q:qs.get("q")??"",dir:["asc","desc"].includes(dir)?dir:order(sort),picked}
	for(const [,k,opts] of filters) if(opts.includes(qs.get(k))) st[k]=qs.get(k)
	return st
}
function link(route,st,slug=""){
	const qs=new URLSearchParams,{dir,sort}=st
	for(const k in base) if(st[k]!==base[k]) qs.set(k,st[k])
	if(dir!==order(sort)) qs.set("dir",dir)
	return compareURL(route+(slug&&"/"+slug),qs,st.picked)
}
function compareURL(path,qs,picked){
	qs.delete("compare")
	for(const slug of picked) qs.append("compare",slug)
	return "#"+path+(qs.size?"?"+qs:"")
}
const anchor=(page,st,body,attrs="",slug)=>`<a href="${esc(link(page,st,slug))}"${attrs}>${body}</a>`,
	badge=v=>`<span class="badge ${stages[v]}">${stages[v]}</span>`,
	rowLink=({name,slug},st)=>{
		const label=esc(name)
		return anchor("detail",st,label,` class=protocol title="${label}"`,encodeURIComponent(slug))
	},
	days=({ageDays:n})=>integer(n??curve.age)+(n==null?" med.":""),
	watch=({trial})=>watchText(trial,short).join("<br>"),
	intro=(title,copy="",lead="",lbl="")=>`<header class=intro><div>${lbl}<h1>${title}</h1>${lead}<p>${copy}</div><small>DefiLlama<br>${esc(snap.as_of)} UTC</small></header>`,
	missTitle="Median miss / flat",
	card=(title,body,kind="kpi")=>`<section class="panel ${kind}"><h2>${title}</h2>${body}</section>`,
	inset=(title,body,kind="")=>card(title,body,"inset"+kind),
	tokenGroups="<div id=token-groups></div>",

	table=(head,body,kind)=>`<table class=${kind}><thead><tr>${head}<tbody>${body}</table>`,
	th=labels=>"<th>"+labels.join("<th>"),td=cells=>"<td>"+cells.join("<td>"),
	factRow=([label,...cells])=>`<tr><th scope=row>${label}${td(cells)}`,
	effect=([a,b])=>!finite(a)||!finite(b)?"n/a":a<b?"helps":a>b?"costs":"ties",
	briefRole=errors=>{
		const [date,family]=errors.map(effect)
		return `<span>brief input · ${date==="helps"&&family===date?"helps both":`${family} family, ${date} date`}</span>`
	},
	misses=`<div class=misses>${html(pairs(report),([k,{miss,flat}])=>
	`<div><span>${testNames[k]}</span><strong>${mult(miss)}</strong> / ${mult(flat)}${miss!=null&&miss>=flat?small("Flat ties or wins."):""}</div>`)}</div>`,
	termNote="With term minus without. Negative helps.",
	termGroup=(terms,caption)=>`<p>${caption}`+
		table(th(["Term","Role","Date Δ","Family Δ"]),html(terms,term=>{
			const {with:a,without:b,brier,decision,control,reason}=comparisons[term],
				errors=brier||modes.map(k=>[a[k].miss,b[k].miss]),
				role=required.includes(term)?briefRole(errors):control?"control · "+(decision==="dropped"?"out":decision):decision
			return factRow([termNames[term],role+(reason?" · "+reason:""),
				...errors.map(pair=>delta(...pair)+(brier?"":"×"))])
		}),"term-tests"),
	laneLinks=(st,sep)=>html(pairs(lanes),([k,[lbl]])=>
	anchor("tokens",st,`<b>${counts[k]}</b> ${lbl}`,st.slug===k?" aria-current=page":"",k),sep),
	matches=(p,q)=>`${p.name} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase()),
	kpis=`<section class=kpis>
${card(`Snapshot <strong>${total}</strong>`,tokenGroups)}
${card(missTitle,misses+termGroup(valueTerms,`Value error ×. ${termNote} Flat = TVL only.`))}
${card("Token odds",table(th(["Split","AUC","TVL AUC","AUC Δ","Brier"]),
	html(pairs(validation),([k,{auc,tvl,brier}])=>factRow([
		{loo:'<abbr title="Leave-one-out">LOO</abbr>',walk:"Date",family:"Family"}[k],
		fixed(auc),fixed(tvl),metricDelta(auc,tvl),fixed(brier)
	])),"odds-tests")+
	"<p>Date vs TVL: "+dateOddsNote)}
${card(`First actions · all ${rankCount}`,`<b>${tallyOf(verdicts)}</b><p>Watchlist floor ${short(snap.floor_usd)}<br>Still Farm · net ≥ ${whole(rules.stressNet)}<br>${html(stressIds,(k,i)=>`${scenarios[i]}: ${stress[k]}`," · ")}`+termGroup(oddsChoices,"Brier score. "+termNote))}</section>`,
	option=(v,lbl,selected)=>`<option value="${esc(v)}"${selected?" selected":""}>${esc(lbl)}`,
	select=(lbl,k,opts)=>`<label>${lbl}<select name=${k}>${opts}</select></label>`,
	optName=(k,v,name)=>name??(k==="tvl"?short(v)+"+":k==="verdict"?stages[v]:v)
function plans(st,rows){
	const best=rows.filter(p=>p.plan.capital).sort((a,b)=>byNet(a.plan,b.plan)).slice(0,5),
		figure=value=>`<span>${value}</span>`,
		firstFarm=ranked.find(p=>isFarm(p.plan)),
		caption=firstFarm&&ranked[0].plan.trial&&rows.includes(ranked[0])
			?`<p class=plan-caption>Farms start at rank ${firstFarm.rank}.`:""
	return inset("Top plans by net "+small(tallyOf(byGrade(plansOf(rows)))),
		caption+(html(best,p=>{
			const f=p.plan
			return`<div>${rowLink(p,st)}<b class=pos>${figure(net(f))} net · ${figure(yearly(f))}</b>
${html([`Rank #${p.rank} · ${firstAction(f)}`,`${handsOn(f)} · ${figure(perHour(f))}`,`${figure(money(displayCost(f)))} cost · via ${esc(f.chain.name)}`],planSmall)}</div>`
		})
		||"<p>No funded plans.")," plans")
}
function planRow(fp){
	const {trial,cheapestTest:p}=fp,{capital,horizon,mins}=trial?p:fp
	if(!trial) return `${short(capital)} <b>${net(fp)}</b> · ${yearly(fp)}${planSmall(`${horizon} d · ${esc(fp.chain.name)} · ${perHour(fp)}`)}`
	return `${planSmall(`Probe ${short(capital)}, ${horizon} d, ${mins} min, ${usd(displayCost(p))} cost ·`)} <b title="${actionTerms(fp)}">needs ${watchApr(trial)}</b> ${planSmall(`· ${net(trial)} net at ${short(trial.capital)}/${trial.horizon} d`)}`
}
const listing=({q},head,opts="",aside="")=>`<section class=panel><div class=bar>${head}<small id=shown role=status></small></div>
<div class=filters><label>Search<input id=search type=search value="${esc(q)}" placeholder="Name or slug" autocomplete=off></label>${opts}</div>
${aside}<div id=results></div></section>`,
	rankPage=st=>`${intro("Pre-token rankings",headline)}
<div class=integrity role=group aria-label=Checks></div>
<div class=board>${listing(st,`<h2>Protocols</h2><small>Amber bar: range · Tick: estimate · <b class=watch>◆</b> Watchlist · ⚑ Issuer flag · ${short(sig(capBase(capFit),3))} = fitted cap at ${short(refTvl)} TVL · ${forms[form]}</small><small id=compare-count role=status></small>`,
	html(filters,([lbl,k,opts,...names])=>select(lbl,k,html(opts,(v,i)=>option(v,optName(k,v,names[i]),v===st[k])))),"<div id=active-filters></div><div id=compare></div>")}${kpis}<aside id=plans></aside></div>`
function filtered({scope,family,chain,verdict,flag,tvl,q,sort,dir}){
	const field=cols[sort][1],read=typeof field==="string"?p=>p[field]:field,sign=dir==="asc"?1:-1
	return ranked.filter(p=>matches(p,q)
		&&(scope!=="watchlist"||p.watchlist)&&(!family||p.family===family)
		&&(!chain||p.plan.chain.name===chain)&&(!verdict||p.plan.verdict===verdict)
		&&p.tvl_usd>=+tvl&&(!flag||!!p.flags.length===(flag==="flagged"))).sort((a,b)=>{
		const x=read(a),y=read(b),cmp=x==null||y==null?+(x==null)-+(y==null)
			:(typeof x==="string"?x.localeCompare(y):x-y)*sign
		return cmp||a.rank-b.rank
	})
}
const detailRange=(r,p=wide)=>`${p}% range (${bandNames[p]}) ${r[p].map(short).join("–")}`,
	ends=ranked.flatMap(({score,ranges})=>[score,...ranges[wide]]),
	logMin=log(min(...ends)),logSpan=log(max(...ends))-logMin||1,
	barX=n=>1+40*(log(n)-logMin)/logSpan,
	clipped=r=>r.growth!==(r.change_7d??0),
	sig=(n,digits=10)=>+n.toPrecision(digits),
	growthSlope=capFit.omit.tiedGrowth?capFit.coefs[2]:null,
	oddsAge=r=>`${integer(r.ageDays??curve.age)} d${r.ageDays==null?" (median)":""}`,
	equationText=(r,compact,[base,tvl,slope,[,growth],...parts]=r.equation)=>{
		const fmt=compact?n=>sig(n,5):sig,
			projection=growthSlope===null?"1-wk TVL projection":"Growth",
			cap=compact?"":` (= ${usd(r.launchCap)} TVL-scaled cap)`,{age}=capFit
		return `$${fmt(base)}M × (${fmt(tvl)}M/${refM}M)^${fmt(slope)} × ${projection} [(1${sign(r.growth)}${fmt(abs(r.growth))}%)^${fmt(growthSlope??slope)} = ${fmt(growth)}]${clipped(r)?" (clipped)":""}${age?"":cap}${html(parts,([lbl,n],i)=>` × ${lbl} ${fmt(n)}${age&&!i?cap:""}`)} ≈ ${(compact?short:whole)(r.score)}`
	},
	equation=(r,compact)=>`<small class=equation>${equationText(r,compact)}</small>`
function rankRow(r,st){
	const {slug,score,tokenOdds,ranges,rank,plan:fp,watchlist,tvl_usd,change_7d:d}=r,
		[lo,hi]=ranges[wide].map(barX)
	return`<tr data-slug="${esc(slug)}">
<td class=rank>${rank} ${pick(r)}
<th scope=row>${rowLink(r,st)}${watchlist?"<small class=watch title=Watchlist> ◆</small>":""}${r.flags.length?" <small title='Issuer flag: lower value, no Farm'>⚑</small>":""}
<td class=value title="${detailRange(ranges)}"><b>${short(score)}</b><svg class=range aria-hidden=true><path d="M${lo} 4H${hi}"/><path d="M${barX(score)} 0v8"/></svg>
${td([pct(tokenOdds,1),short(tvl_usd),`<b class="${d>0?"pos":d<0?"neg":""}">${chg(d)}</b>`,days(r),
	badge(fp.verdict),planRow(fp)])}<tr><td><td class=category>${small(esc(r.category||r.family))}<td colspan=7>${equation(r,true)}`
}
const exported=(rank,slug,value,verdict,fmt,row=board[rank-1])=>
	row?.rank===rank&&row.slug===slug&&fmt(row.implied_value_usd)===value
		&&row.farm_steps[0].startsWith(verdict+" · ")
function rowCheck(rows,{sort,dir}){
	const trs=$$("tr[data-slug]"),total=rows.length,pass=hashOk&&trs.length===total&&trs.every((tr,i)=>{
		const [rank,,value,odds]=tr.cells,r=rows[i],{slug}=tr.dataset
		return slug===r.slug&&exported(+rank.textContent,slug,text("b",value),text(".badge",tr),short)
			&&odds.textContent===pct(r.tokenOdds,1)
			&&text(".equation",tr.nextElementSibling)===equationText(r,true)
			&&tr.lastElementChild.innerHTML===planRow(r.plan)
	})&&$(`#sort-${sort}`)?.parentNode.ariaSort===ariaSort(dir)
	put(".integrity",html([
		[total?pass:null,total?pass?`board.json written by model.js buildModel · page reruns it · ${total}/${total} match · #${hash}`:rowFailure:"No rows to verify"],
		[hashOk&&covered===watchN,`${covered}/${watchN} watchlist rows exported`],
		[allPass,selfLine]
	],([ok,lbl])=>chip(lbl,ok)))
}
function draw(st){
	const {sort,dir,picked}=st,rows=filtered(st),chips=filters.flatMap(([lbl,k,opts,...names])=>{
		const v=st[k]
		return v===base[k]?[]:[`${lbl}: ${optName(k,v,names[opts.indexOf(v)])}`]
	}),q=st.q.trim()
	if(q) chips.unshift(`Search: ${q}`)
	put("#token-groups",laneLinks(st))
	put("#active-filters",chips.length?`${html(chips,s=>chip(esc(s)))}
${anchor("board",{...base,sort,dir,picked},"Reset filters"," class=btn")}`:"")
	shown(rows.length,st.scope==="watchlist"?covered:rankCount)
	const heads=html(pairs(cols),([k,[lbl]])=>{
		const active=k===sort,nextDir=active?(dir==="asc"?"desc":"asc"):order(k)
		if(k==="rank"&&chips.length) lbl=`Rank (of ${rankCount})`
		return`<th${active?" aria-sort="+ariaSort(dir):""}${k==="odds"?' title="Odds a peer has a token by this age"':""}>${anchor("board",{...st,sort:k,dir:nextDir},lbl+(active?` <span aria-hidden=true>${nextDir==="desc"?"↑":"↓"}</span>`:"")," id=sort-"+k)}`
	})
	put("#results",rows.length?scroll("ranks",heads,html(rows,r=>rankRow(r,st))," role=region aria-label=Rankings"):empty)
	put("#plans",plans(st,rows))
	rowCheck(rows,st)
	compare(st)
}

function sizeResults(){
	const table=$(".ranks")
	if(!table) return
	// The header takes one row, then each protocol uses a row pair.
	const rows=$("#compare table")?9:14,scroll=table.parentNode,end=table.rows[2*rows]
	scroll.style.maxHeight=end?`${end.getBoundingClientRect().bottom-table.getBoundingClientRect().top
		+scroll.offsetHeight-scroll.clientHeight}px`:""
}
addEventListener("resize",sizeResults)

const scroll=(kind,head,body,attrs="")=>`<div class=scroll tabindex=0${attrs}>${table(head,body,kind)}</div>`,
	facts=(heads,rows)=>scroll("facts",th(heads),html(rows,factRow)),
	pick=({slug,name})=>`<input type=checkbox name=compare value="${esc(slug)}" aria-label="Compare ${esc(name)}">`
function compare(st){
	const {picked}=st,rows=picked.map(slug=>bySlug.get(slug)),n=rows.length
	$("#compare-count").textContent=`Compare ${n}/3`
	const columns=rows.map(({score,plan:p})=>[whole(score),units(firstAction(p)),badge(p.verdict),
		p.trial?units(watch(p)):net(p),p.trial?dash:units(`${handsOn(p)} · ${money(displayCost(p))}`)])
	put("#compare",n?facts(["Compare",...rows.map(r=>rowLink(r,st)+pick(r))],
		["Implied value","First action","Action",netTitle,"Time / cost"].map((label,i)=>[label,...columns.map(col=>col[i])])):"")
	sizeResults()
	for(const box of $$("[name=compare]")){
		box.checked=picked.includes(box.value)
		box.disabled=n===3&&!box.checked
	}
}
const fields=[
	["entryGas","Entry gas $"],["exitGas","Exit gas $"],["slippage","Slippage %",100],
	["delay","Exit delay (d)",36500],["lockup","Lockup days",36500]
],
	cashBasis=pct(riskFreeRate,0)+" cash",yieldNote=pct(baseYield,0)+" assumed vault yield",
	carryBasis=cashBasis+" − "+yieldNote,
	planLine=p=>firstAction(p)+(p.trial?"":` · ${netTitle} ${net(p)} · ${yearly(p)} over ${cashBasis} (${p.baseYield?yieldNote:"0% assumed yield"})`)
function shortest(n,fits){
	for(let d=0;d<20;d++){
		const s=n.toFixed(d)
		if(fits(+s,d)) return s
	}
	return n.toFixed(20)
}
function flows(fp,quote=fp.quote,action=fp,edited){
	const p=priced(action),{trial}=action,
		{horizon:h,q,capital,gas,hold,drop,claimCost:claim,verdict,mins}=p,
		{claimMins}=rules,[odds,token,noToken,expected]=quoteNumbers(p),
		{chain,tx,quote:base}=fp,name=esc(chain.name),gasLabel=["entryGas","exitGas"].every(k=>quote[k]===base[k])
			?`${tx} tx × ${money(chain.gas)}`:"Quoted gas",
		half=priceFarm(fp,capital,{quote,horizon:h,q:q/2}),pay=targets(p,quote,displayCost(p)),
		[test,farm]=pay.targets.map(t=>`${needs(t.odds,p)} or reward ${money(t.drop)}`),
		cap=usd(fp.grossCap),reward=money(drop),
		pool=shortest(100*poolShare(fp,capital),n=>abs(depositorShare*readMoney(cap)*(n/100)-readMoney(reward))<=.5)
	return`${edited?`<p>Edited inputs · ${planLine(action)}`:""}
${trial?`<p>Conditional ticket · ${esc(fp.ticketFor(capital))} · ${h} d`:""}
<div class=decision>
${trial?`<div>${watch(action)}</div>`:""}
<p><b>${oddsTitle(h)} ${odds} · Token outcome ${token}</b>
<p><b>No-token outcome ${noToken}</b>
<p>${costLine(p)}
<p>${mins-claimMins} min at ${whole(hourlyUsd)}/h (${workSplit(p)}) · ${claimMins} min paid in claim &amp; sell · net capital cost at ${pct(riskFreeRate-fp.baseYield,0)}/yr${fp.baseYield?` (${carryBasis})`:""} for ${hold} d
<p>${breakEven(p)} · ${badge(verdict)}
<p><b>${trial?"Net before extra cash reward":netTitle} ${expected}</b> = launch odds × token outcome + (1 − odds) × no-token outcome.</div>
<p>${gasLabel} on ${name} = ${money(gas)}
<p class=reward>Reward = ${pct(depositorShare,0)} × ${cap} TVL-scaled cap${fp.flagged?" after "+issuerLabel:""} before odds factor × ${pool}% pool share ≈ ${reward} · claim &amp; sell ${money(claim)}
<p class=half-q>Stress · ${oddsTitle(h)} halved to ${quotePct(half)} · ${net(half)} · ${badge(half.verdict)}
<p class=pay><b>What would make it pay</b> · ${name} · ${h} d
<br>Test ${test} · all-in cost ≤ ${money(pay.maxCost)}<br>Farm ${farm}`
}

const ticket=({plan:fp,slug})=>inset("Ticket economics",`
<div id=quote-result aria-live=polite>${flows(fp)}</div>
<form id=quote data-slug="${esc(slug)}" class=quotes>
${select("Horizon","horizon",option(0,"Auto")+html(horizons,h=>option(h,h+" days")))}
${html(fields,([k,lbl,max=1e6])=>`<label>${lbl}
<input name=${k} type=number step=any min=0 max=${max} placeholder=${fp.quote[k]}>
${small("Default")}</label>`)}
</form>`," quote")
function chart(r,p){
	const quote=priced(p),{horizon,q}=quote,pStar=displayOdds(quote),{age,end,points}=series(curve,r,horizon),
		top=min(100,5*ceil(22*max(.005,...points.map(([,p])=>p)))),
		ticks=Array.from({length:top/5+1},(_,i)=>top-5*i),
		x=d=>(2+296*(d-1)/(end-1)).toFixed(2),y=p=>(92-8400*p/top).toFixed(2)
	return`<h3>Next ${oddsTitle(horizon)} by days without a token · Fitted odds by ${oddsAge(r)} ${pct(r.tokenOdds,1)}</h3>
<div><b>${oddsAge(r)} · next ${oddsTitle(horizon)} ${quotePct(quote)}</b>
<span>${breakEven(quote,top/100)}</span></div>
<div class=plot style="--plot-h:${max(100,14*ticks.length)}px"><div class=ticks>${html(ticks,n=>small(n+"%"))}</div>
<svg viewBox="0 0 300 100" preserveAspectRatio=none aria-hidden=true>
<path class=grid d="${html(ticks,n=>`M2 ${y(n/100)}H298`)}"/>
${pStar!=null&&pStar<=top/100?`<path d="M2 ${y(pStar)}H298"/>`:""}
<polyline points="${html(points,([d,p])=>x(d)+","+y(p)," ")}"/>
<circle cx=${x(age)} cy=${y(q)} r=2 /></svg>
</div><div><span>1 d</span><span>${integer(end)} d</span></div>
<figcaption><b class=projection>${oddsTitle(90)} if tokenless · ${pct(r.plan.chances[90],1)}</b><br>Recorded token status · held-out date AUC ${fixed(auc)} · Brier ${fixed(brier)}<br>${timing}</figcaption>`
}
function valueMoves({equation:[,tvl,slope,...terms]}){
	const factors=[["TVL",(tvl/refM)**slope],...terms].sort((a,b)=>abs(b[1]-1)-abs(a[1]-1))
	return `<p class=moves>Moves the value vs 1×: ${html(factors,([label,factor],i)=>{
		const n=round(100*(factor-1)),line=label+" "+(label==="TVL"?"×"+sig(factor,3):(n?sign(n):"")+abs(n)+"%")
		return i?line:`<b>${line}</b>`
	}," · ")}`
}
const tree=(p,{steps,asset,site}=p)=>`<ol class=steps>${html(steps,([lbl,body,terms],i)=>
	`<li><div><h3>${lbl}</h3><p>${esc(signed(body))}${!i?`<span> Entry asset is ${esc(asset)}</span>`:lbl==="Verify"&&site?` <a href="${esc(site)}">${esc(site)}</a>`:""}</div><small>${esc(signed((!i&&watchNext(p))||terms))}</small>`)}</ol>`
function detail(st,r){
	const back=anchor("board",st,"← Rankings"," class=back")
	if(!r) return back+intro("Unavailable")
	const {plan:fp,ranges,edgePlans:edges,family,score,watchlist}=r,
		kind=families[family]?family:"Other",{hits=0,n=0}=families[kind]??{},
		tokenLine=r.reason==="watch"?`watchlist exception for ${r.nameRule||r.category}`:
			`no CoinGecko ID, symbol or positive cap`,
		summary=`${esc(r.category||r.family)} · ${short(r.tvl_usd)} TVL · ${chg(r.change_7d)} 7d · ${oddsAge(r)} tokenless<br>Token screen · ${lanes[r.status][0]} · ${esc(tokenLine)}`,
		lbl=`<p class=kicker>#${r.rank}/${rankCount}${watchlist?" · ◆ Watchlist":""}`,
		lead=`<p><b>${planLine(fp)}</b> · <span>${esc(fp.route)}</span>`,
		stressRows=stressIds.map((k,i)=>{
			const p=fp.stress[k]
			return [scenarios[i],badge(p.verdict),net(p)]
		}),
		flips=edges.flatMap(({verdict},i)=>verdict===fp.verdict?[]:[`flips to ${stages[verdict]} at ${i?"high":"low"} end`]),
		farmFloor=isFarm(fp)&&edges[0]?.verdict==="SKIP"?ceil(score*targets(fp,fp.quote,displayCost(fp)).targets[1].drop/fp.drop):0,
		cap=usd(r.launchCap),
		factor=shortest(r.valueAge,n=>max(1,round(readMoney(cap)*n*r.issuer))===score),
		odds=shortest(100*r.tokenOdds,n=>ageMul(n/100,weight).toFixed(factor.split(".")[1]?.length??0)===factor)
	return`${back}${intro(esc(r.name),summary,lead,lbl)}
<div class=detail><div>
${ticket(r)}
${inset("Implied token value",`<div class=amount>${whole(score)}</div>
<small class=value-range title="${detailRange(ranges,50)}">${detailRange(ranges)}</small>
${small(rangeCoverage)}
${small(`${kind}: ${hits}/${n} wide family hits`)}
${equation(r)}
${valueMoves(r)}
<div class=sources><p>${forms[form]} · ${r.ageDays==null?"Median age":days(r)+" tokenless d"}
<p>Odds factor = 1 − ${weight} × (1 − ${odds}% token odds at ${oddsAge(r)}).
<p>7-day growth ${chg(r.change_7d)}${clipped(r)?` (clipped to ${chg(r.growth)})`:""}
<p>${cap} cap × ${factor} odds factor${r.issuer===1?"":` × ${r.issuer} ${issuerLabel}`} ≈ ${whole(score)} implied value
<p>Farm gate (${esc(r.flags.join(" · "))||"no flags"})
<p>${anchor("calibration",st,"Calibration →")}</div>`," valuation")}
${inset("Nearest traded peers",facts(["Protocol","TVL","Cap"],
		r.peers.map(p=>[esc(p.name),short(p.tvl_usd),short(p.mcap_usd)])))}
</div><div>
<figure class="panel age">${chart(r,fp)}</figure>
${inset("Farm checklist · defaults",`${fp.capital?`<p class=range-net>Range-end net ${edges.map(net).join(" / ")} · ${flips.join(" · ")||"same action at both ends"}`:""}
${farmFloor?`<p class=range-net>Stays Farm while implied value ≥ ${short(farmFloor)}`:""}
${tree(fp)}`)}
${fp.capital?inset("Same ticket · defaults",facts(["Scenario","Action","Net"],stressRows)):""}
</div></div>`
}
function calibration(){
	const tests=[...modes,"pooled"],
		scores=facts(["Value form",...vals(testNames),"Pooled"],pairs(forms).map(([f,label])=>
			[label,...tests.map(k=>mult(fits[f][k]))])),
		bandTable=facts(["Family","Wide date","Wide family","Mid date","Mid family"],keys(families).map(f=>[f,...bands.flatMap(p=>modes.map(k=>{
			const b=coverage[p][k][f]
			return b?.n?`${covPct(b)} (${b.hits}/${b.n})`:dash
		}))]))
	return`${intro("Trading-token calibration")}
${inset(missTitle,misses+"<p>"+rangeCoverage)}
${inset("Outer-fold scores",scores)}
${inset("Held-out range coverage",bandTable)}`
}
function drawTokens(st){
	const {slug,q}=st,lane=hasOwn(lanes,slug),rows=all.filter(p=>(!lane||p.status===slug)&&matches(p,q)),
		byLane=groupBy(rows,laneOf)
	put("#token-groups",anchor("tokens",st,"All "+total)+" · "+laneLinks(st," · "))
	shown(rows.length,lane?counts[slug]:total)
	put("#results",html(lane?[slug]:keys(lanes),k=>{
		const [label,rule]=lanes[k],group=byLane[k]
		return inset(label,small(rule))+(group?
			facts(["Protocol","Reason","Market cap ($)","CoinGecko ID","Symbol","Category","Name match"],
				group.map(p=>[p.status==="ranked"?rowLink(p,st):esc(p.name),reasons[p.reason][1],esc(p.mcap_usd??dash),
					...[p.gecko_id,p.symbol,p.category,p.nameRule].map(v=>esc(v||dash))])):empty)
	}))
}
function detailCheck(r){
	const {rank,plan}=r,{implied_value_ranges_usd:ranges,farm_steps:steps}=board[rank-1],
	terms=watchNext(plan)
	return hashOk&&exported(rank,$("#quote").dataset.slug,text(".amount"),stages[plan.verdict],whole)
		&&text(".equation")===equationText(r)
		&&text(".intro p b")===planLine(plan)
		&&text(".value-range")===detailRange(ranges)
		&&same($$(".steps li").map((li,i)=>(i?text("p",li):$("p",li).firstChild.textContent)+" "+text("small",li)),
			steps.map((step,i)=>signed(!i&&terms?step.replace(plan.steps[0][2],terms):step)))
}
function checkTicket(){
	const lines=$$(".decision > p"),parts=i=>lines[i]?.textContent.match(/[+−]?\$[\d,.]+/g)?.map(readMoney)??[],
		[token]=parts(0),[noToken]=parts(1),[total,...costs]=parts(2),[expected]=parts(5),
		q=parseFloat(lines[0]?.textContent.match(/[\d.]+(?=%)/)?.[0])/100
	return costs.length===5&&sum(costs.map(cents))===cents(total)&&q>=0&&q<=1&&abs(q*token+(1-q)*noToken-expected)<=.5
}
function detailStatus(r,detail=true){
	const match=r&&detailCheck(r),ok=match&&checkTicket()
	check.textContent=selfLine+(r?` · ${!match?rowFailure:ok?"Rank, value, range and checklist match board.json · Ticket math passes":"Ticket math failed"}`:"")
	check.dataset.pass=allPass&&(!detail||!!ok)
}
const pages={board:rankPage,tokens:st=>intro("Token screen")+listing(st,tokenGroups),calibration,detail},draws={board:draw,tokens:drawTokens}
let last
function render(){
	const st=readURL(),{route,slug}=st,focus=document.activeElement?.id,
		r=route==="detail"&&ranked.find(p=>encodeURIComponent(p.slug)===slug)
	nav(st)
	view.innerHTML=pages[route](st,r)
	document.title=text("h1")+" · Launch Radar"
	draws[route]?.(st)
	check.hidden=route==="board"
	detailStatus(r,route==="detail")
	document.getElementById(focus)?.focus()
	if(last!==route) scrollTo(0,0)
	last=route
}

check.title=html(checks,c=>mark(c.pass)+c.name,"\n")
put(".drawer",`<ul>${html(notes,(s,i)=>"<li>"+esc(i===1?`1%/yr (${carryBasis}) for vaults/lending/staking/RWA. 4%/yr otherwise. Watch APR is extra.`:s))}</ul>`)
$("#open").onclick=()=>$("#assumptions").showModal()
view.oninput=({target:el})=>{
	if(el.id==="search"){
		const st=readURL(),{route,slug}=st
		st.q=el.value
		history.replaceState(null,"",link(route,st,route==="tokens"?slug:""))
		nav(st)
		return draws[route](st)
	}
	const {form}=el
	if(form?.id!=="quote") return
	const r=bySlug.get(form.dataset.slug),{plan}=r,quote={...plan.quote}
	for(const input of $$("#quote input")){
		const valid=input.validity.valid&&input.value
		input.nextElementSibling.textContent=valid?"Quoted":"Default"
		if(valid) quote[input.name]=input.valueAsNumber
	}
	const h=+form.horizon.value,action=chooseFarm(plan,quote,h)
	put("#quote-result",flows(plan,quote,action,h||!same(quote,plan.quote)))
	put(".age",chart(r,action))
	detailStatus(r)
}
function nav(st){
	$(".brand").href=link("board",st)
	const current=st.route==="detail"?"board":st.route
	for(const a of $$("nav a")){
		const [page]=hashParts(a)
		a.href=link(page,st)
		a.ariaCurrent=page===current?"page":null
	}
}
view.onchange=({target:el})=>{
	if(el.matches(".filters select")) location.hash=link("board",{...readURL(),[el.name]:el.value})
	if(el.name==="compare"){
		const st=readURL(),{picked}=st,{checked,value}=el
		st.picked=checked?[...picked,value].slice(0,3):picked.filter(s=>s!==value)
		history.replaceState(null,"",link("board",st))
		for(const a of $$('a[href^="#"]')){
			const [path,query]=hashParts(a)
			a.href=compareURL(path,new URLSearchParams(query),st.picked)
		}
		compare(st)
	}
}
onhashchange=render
render()
}
