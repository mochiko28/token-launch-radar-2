"use strict";
{
const {snapshot:snap,boardDigest:hash,manifest}=LaunchRadarData,model=buildModel(snap),
	$=sel=>document.querySelector(sel),$$=sel=>[...document.querySelectorAll(sel)],
	html=(xs,fn,sep="")=>xs.map(fn).join(sep),view=$("#view"),check=$("#checks"),
	small=body=>`<small>${body}</small>`,
	text=(sel,root=document)=>root.querySelector(sel)?.textContent,put=(sel,body)=>$(sel).innerHTML=body,
	mark=ok=>ok==null?"":ok?"✓ ":"✗ ",
	shown=(n,total)=>$("#shown").textContent=`${n}/${total} shown`,
	checks=selfChecks(model,snap,hash),
	passed=count(checks,c=>c.pass),n=checks.length,allPass=passed===n,selfLine=`${passed}/${n} self-checks pass`,
	signed=s=>s.replace(/(?<=^|[\s$(,])-(?=\$?\d)/g,"−"),
	money=n=>n==null?"unreachable":signed(usd(n)),short=moneyFmt({notation:"compact",maximumFractionDigits:2}),
	net=p=>netUsd(p.net),dash="—",mult=n=>n==null?dash:n.toFixed(3)+"×",
	chg=n=>n==null?dash:(n>0?"+":"")+signed(n.toFixed(2))+"%",
	esc=value=>String(value??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]),
	{rows:ranked,recs:all,counts,verdicts,value:{headline:report,paired,candidates:fits,form,weight,ranges:{coverage,summary:rangeCoverage}},odds:{fit:curve,validation},assumptions:{timing,notes},board:{rows:board}}=model,
	hashOk=digest(board)===hash&&same(manifest,exportManifest(board)),
	{total,watchCovered:covered,watchTotal:watchN}=counts,
	auc=k=>validation[k].auc?.toFixed(3)??dash,
	aucBasis="Held-out ranking of recorded-token vs pre-token",
	oddsTitle=h=>`${h} d scenario odds`,
	families=coverage[wide].family,
	bandName=families.Pooled.n?wide+"% range":"Uncalibrated range",
	lanes={
		ranked:["Pre-token · ranked","No token evidence. Products/exchanges must be watchlisted."],
		traded:["Token trades · market cap","Positive market cap."],
		recorded:["Token recorded · no cap","CoinGecko ID or symbol, no positive cap."],
		setAside:["Set aside · products/exchanges","Product/exchange category or name, no token evidence, off watchlist."]
	},
	choices=items=>["",...unique(items).sort()],
	actions=tallyOf(verdicts),
	scenarios=["2× cost","Reward share halved"],
	rowFailure="Row check failed",oddsLabel="Token-likeness",netTitle="Expected net",empty="<p class=inset>No matches.",
	cols={
	rank:["Rank","rank","asc"],name:["Protocol","name","asc"],
	value:["Implied value","score"],odds:[oddsLabel,"tokenOdds"],tvl:["TVL","tvl_usd"],
	growth:["7d TVL","change_7d"],days:["Days listed","ageDays"],
	verdict:["Action",p=>grades.indexOf(p.plan.verdict),"asc"],
	net:[netTitle,({plan:p})=>+usd(priced(p).net).replace(/[$,]/g,"")]
},
	order=k=>cols[k][2]||"desc",filters=[
	["Scope","scope",["all","watchlist"],"All ranked","Watchlist"],
	["Family","family",choices(ranked.map(familyKey)),"All families"],
	["Action","verdict",["",...grades],"All actions"],
	["Listed on","chain",choices(ranked.flatMap(p=>p.chains)),"All chains"],
	["Min TVL","tvl",["",1e7,5e7,1e8,5e8].map(String),"Any TVL"],
	["Issuer","flag",["","flagged","clear"],"Any issuer","Flagged","No flags"]
]
const ariaSort=({dir})=>dir+"ending",base={q:"",sort:"rank",...object(filters.map(([,k,[v]])=>[k,v]))},
	bySlug=new Map(ranked.map(p=>[p.slug,p])),hashParts=({hash})=>hash.slice(1).split("?")
function readURL(){
	const [path,query]=hashParts(location),[route,slug]=path.split("/"),qs=new URLSearchParams(query),
		key=qs.get("sort"),dir=qs.get("dir"),sort=hasOwn(cols,key)?key:"rank",
		picked=unique(qs.getAll("compare").filter(slug=>bySlug.has(slug))).slice(0,3),
		st={...base,route:hasOwn(pages,route)?route:"board",slug,sort,q:qs.get("q")??"",dir:dir==="asc"||dir==="desc"?dir:order(sort),picked}
	for(const [,k,opts] of filters){
		const v=qs.get(k)
		if(opts.includes(v)) st[k]=v
	}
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
	picked.forEach(slug=>qs.append("compare",slug))
	return "#"+path+(qs.size?"?"+qs:"")
}
const anchor=(page,st,body,attrs="",slug)=>`<a href="${esc(link(page,st,slug))}"${attrs}>${body}</a>`,
	badge=v=>`<span class="badge ${stages[v]}">${stages[v]}</span>`,
	rowLink=(p,st)=>anchor("detail",st,esc(p.name)," class=protocol",encodeURIComponent(p.slug)),
	calLink=st=>anchor("calibration",st,"Calibration →"," class=evidence"),
	days=({ageDays:n})=>n==null?dash:integer(n),
	rowName=({category,family})=>esc(category||family),
	watch=({trial})=>watchText(trial,short).join("<br>"),
	watchDate=new Date(Date.parse(snap.as_of)+min(...rules.horizons)*DAY).toJSON().slice(0,10),
	watchRow=({trial,trigger})=>{
		const [,basis,ticket]=watchText(trial,short)
		return ticket+small(basis)+small(`Next: check ≥${aprLabel(trigger.apr)} by ${watchDate} · ${weeklyMins} min`)
	},
	intro=(title,copy="",lead="",lbl="")=>`<header class=intro><div>${lbl}<h1>${title}</h1>${lead}<p>${copy}</div><small>DefiLlama<br>${esc(snap.as_of)} UTC</small></header>`,
	missTitle="Median miss · full model vs flat",
	card=(title,body,kind="kpi")=>`<section class="panel ${kind}"><h2>${title}</h2>${body}</section>`,
	inset=(title,body,kind="")=>card(title,body,"inset"+kind)

const table=(head,body,attrs)=>`<table${attrs}><thead><tr>${head}<tbody>${body}</table>`,
	th=labels=>"<th>"+labels.join("<th>"),
	factRow=([label,...cells],attrs="")=>`<tr${attrs}><th scope=row>${label}<td>${cells.join("<td>")}`
const misses=`<p class=nested>Form and weight chosen on training rows
<div class="stats misses">${html(pairs(testNames),([k,lbl])=>{
		const {miss,flat,n}=report[k]
		return`<div><span>${lbl} · n=${n}</span><strong>${mult(miss)}</strong> / ${mult(flat)}${miss!==null&&miss>=flat?small("Flat ratio ties or wins."):""}</div>`
	})}</div>`,
	coverageLine=`<p class=coverage>${rangeCoverage}`,
	delta=n=>n>0?"+"+mult(n):signed(mult(n)),
	ageDeltas=vals(paired.age.deltas),
	termNote=`<p class=term-note>Rank uses all four${ageDeltas.every(n=>n<0)?
		"; dropping age would improve held-out miss by "+ageDeltas.map(n=>mult(-n)).join("/")+" but ignore time without a token.":"."}`,
	termTable=`<div class=term-tests><b>Δ when dropped (+ = worse)</b>
${table(th(["Term",`Date (n=${report.walk.n})`,`Family (n=${report.family.n})`,"Decision"]),
	html(pairs(termNames),([term,label])=>{
		const {deltas,decision}=paired[term]
		return factRow([label,...modes.map(k=>delta(deltas[k])),decision]," class=term")
	}),' aria-label="Paired held-out tests"')}</div>`,
	laneLinks=(st,sep)=>html(pairs(lanes),([k,[lbl]])=>
	anchor("tokens",st,`<b>${counts[k]}</b> ${lbl}`,
		st.slug===k&&st.route==="tokens"?" aria-current=page":"",k),sep),
	search=({q})=>`<label>Search<input id=search type=search value="${esc(q)}" autocomplete=off></label>`,
	matches=(p,q)=>`${p.name} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase())
const kpis=st=>`<section class=kpis>
${card(`Snapshot <strong>${total}</strong>`,`<div class=groups id=token-groups></div>
<small>First match: cap > 0 → trades, CoinGecko ID or symbol → recorded, product/exchange off watchlist → set aside, else ranked.</small>`)}
${card(missTitle,`<div class=validation><div>${misses}${calLink(st)}</div>${termTable}${termNote}${coverageLine}</div>`)}
${card("Token-status AUC",`<div class=stats>${html([["loo","Leave-one-out"],["walk",testNames.walk]],([k,lbl])=>
	`<div><strong>${auc(k)}</strong><span>${lbl}</span></div>`)}</div><p>${aucBasis}. TVL and listing age.`)}
${card(`First actions · all ${counts.ranked}`,`<b>${actions}</b><p>Watchlist floor ${short(snap.floor_usd)}`)}</section>`
const option=(v,lbl,selected)=>`<option value="${esc(v)}"${selected?" selected":""}>${esc(lbl)}`,
	select=(lbl,k,opts)=>`<label>${lbl}<select name=${k}>${opts}</select></label>`,
	optName=(k,v,name)=>name??(k==="tvl"?short(v)+"+":k==="verdict"?stages[v]:v),
	filter=([lbl,k,opts,...names],st)=>select(lbl,k,html(opts,(v,i)=>option(v,optName(k,v,names[i]),v===st[k])))
function plans(st,rows){
	const best=rows.filter(p=>p.plan.capital).sort((a,b)=>b.plan.net-a.plan.net).slice(0,5)
	return inset("Top plans "+small(tallyOf(byGrade(plansOf(rows)))+" in this view"),
		small("Plans rank by expected net. Board ranks by implied value.")+(html(best,p=>{
			const f=p.plan
			return`<div><b class=pos>${net(f)} net</b>${rowLink(p,st)}
${html([`value #${p.rank} · ${firstAction(f)}`,esc(f.route),handsOn(f),money(f.cost)+" total cost"],small)}</div>`
		})
		||"<p>No funded plans.")," plans")
}
const listing=(st,head,opts="",aside="")=>`<section class=panel><div class=bar>${head}<small id=shown role=status></small></div>
<div class=filters>${search(st)}${opts}</div>${aside}<div id=results></div></section>`,
	rankPage=st=>`${intro("Pre-token rankings","30–365 d farms")}
<div class=integrity role=group aria-label=Checks></div>
${kpis(st)}
<div class=board>${listing(st,`<h2>Protocols</h2><small class=grid-key>Amber bar = value range · Tick = estimate · <b class=watch>◆</b> Watchlist</small><small id=compare-count role=status></small>`,`
${html(filters,f=>filter(f,st))}
<small class=chain-note>Plan route uses the cheapest priced listed chain.</small>`,`
<div id=active-filters></div><div id=compare></div>`)}<aside class=rail id=plans></aside></div>`
function filtered({scope,family,chain,verdict,flag,tvl,q,sort,dir}){
	const field=cols[sort][1],read=typeof field==="string"?p=>p[field]:field,sign=dir==="asc"?1:-1
	return ranked.filter(p=>matches(p,q)
		&&(scope!=="watchlist"||p.watchlist)&&(!family||p.family===family)
		&&(!chain||p.chains.includes(chain))&&(!verdict||p.plan.verdict===verdict)
		&&p.tvl_usd>=+tvl&&(!flag||!!p.flags.length===(flag==="flagged"))).sort((a,b)=>{
		const x=read(a),y=read(b),cmp=x==null||y==null?+(x==null)-+(y==null)
			:(typeof x==="string"?x.localeCompare(y):x-y)*sign
		return cmp||a.rank-b.rank
	})
}
const rangeText=(r,p)=>r[p].map(short).join("–"),
	valRange=r=>bandName+" "+rangeText(r,wide),
	detailRange=r=>valRange(r)+" · 50% range "+rangeText(r,50),
	ends=ranked.flatMap(({score,ranges})=>[score,...ranges[wide]]),
	logMin=log(min(...ends)),logSpan=log(max(...ends))-logMin||1,
	barX=n=>1+40*(log(n)-logMin)/logSpan,
	clipped=r=>r.growth!==(r.change_7d??0)
function equation(r,fmt){
	const [base,tvl,slope,...parts]=r.equation,cut=clipped(r)
	return`<small class=equation>$${base}M × (${tvl}M/${refM}M)^${slope}${html(parts,([lbl,n])=>` × ${lbl} ${n}${lbl==="growth"&&cut?" (clipped)":""}`)} = ${fmt(r.score)}</small>`
}
function rankRow(r,st){
	const {slug,score,tokenOdds,ranges,rank,plan:fp,watchlist,tvl_usd,change_7d:d}=r,
		[lo,hi]=ranges[wide].map(barX)
	return`<tr data-slug="${esc(slug)}">
<td class=rank>${rank} ${pick(r)}
<th scope=row>${rowLink(r,st)}${r.flags.length?" <span title='Issuer flag'>!</span>":""}
<small>${rowName(r)}${watchlist?" <span class=watch title=Watchlist>◆</span>":""}
<td class=value title="${valRange(ranges)}"><b>${short(score)}</b><svg class=range aria-hidden=true><path d="M${lo} 4H${hi}"/><path d="M${barX(score)} 0v8"/></svg>
<td>${pct(tokenOdds,1)}<td>${short(tvl_usd)}
<td><b class="${d>0?"pos":d<0?"neg":""}">${chg(d)}</b>
<td>${days(r)}
<td>${badge(fp.verdict)}<td>${fp.trial?watchRow(fp):`${short(fp.capital)} <b>${net(fp)}</b>${small(`${fp.horizon} d · runs on ${esc(fp.chain.name)}`)}`}<tr><td colspan=2><td colspan=7>${equation(r,short)}`
}
const exported=(rank,slug,value,verdict,fmt,[n,s,v,a]=manifest?.[rank-1]??[])=>
	n===rank&&s===slug&&fmt(v)===value&&stages[a]===verdict
function rowCheck(rows,st){
	const trs=$$("tr[data-slug]"),total=rows.length,pass=hashOk&&trs.length===total&&trs.every((tr,i)=>{
		const [rank,,value,odds]=tr.cells,n=+rank.textContent,{slug}=tr.dataset,r=rows[i],p=r?.plan,cell=tr.lastElementChild
		return slug===r?.slug&&exported(n,slug,value.firstElementChild.textContent,text(".badge",tr),short)
			&&odds.textContent===pct(board[n-1].token_odds,1)
			&&(p.trial?cell.innerHTML===watchRow(p):text("b",cell)===net(p))
	})&&$(`#sort-${st.sort}`)?.parentNode.ariaSort===ariaSort(st)
	put(".integrity",html([
		[total?pass:null,!total?"No rows to verify":pass?`${total}/${total} ranks and values match board.json`:rowFailure],
		[hashOk&&covered===watchN,`${covered}/${watchN} watchlist rows exported`],
		[allPass,selfLine]
	],([ok,lbl])=>`<span class=chip data-pass=${ok}>${mark(ok)}${lbl}</span>`))
}
function draw(st){
	const {sort,dir,picked}=st,rows=filtered(st),chips=filters.flatMap(([lbl,k,opts,...names])=>{
		const v=st[k]
		return v===base[k]?[]:[`${lbl}: ${optName(k,v,names[opts.indexOf(v)])}`]
	})
	const q=st.q.trim()
	if(q) chips.unshift(`Search: ${q}`)
	put("#token-groups",laneLinks(st))
	put("#active-filters",chips.length?`${html(chips,s=>`<span class=chip>${esc(s)}</span>`)}
${anchor("board",{...base,sort,dir,picked},"Reset filters"," class=btn")}`:"")
	shown(rows.length,st.scope==="watchlist"?covered:counts.ranked)
	const heads=html(pairs(cols),([k,[lbl]])=>{
		const active=k===sort,nextDir=active?(dir==="asc"?"desc":"asc"):order(k)
		if(k==="rank"&&chips.length) lbl=`Rank (of ${counts.ranked})`
		return`<th${active?" aria-sort="+ariaSort(st):""}>
${anchor("board",{...st,sort:k,dir:nextDir},lbl+(active?` <span aria-hidden=true>${nextDir==="desc"?"↑":"↓"}</span>`:"")," id=sort-"+k)}`
	})
	put("#results",rows.length?scroll("ranks",heads,html(rows,r=>rankRow(r,st))," role=region aria-label=Rankings"):empty)
	put("#plans",plans(st,rows))
	rowCheck(rows,st)
	compare(st)
}

const scroll=(kind,head,body,attrs="")=>`<div class=scroll tabindex=0${attrs}>${table(head,body," class="+kind)}</div>`,
	facts=(heads,rows)=>scroll("facts",th(heads),html(rows,row=>factRow(row))),
	pick=({slug,name})=>`<input type=checkbox name=compare value="${esc(slug)}" aria-label="Compare ${esc(name)}">`
function compare(st){
	const {picked}=st,rows=picked.map(slug=>bySlug.get(slug)),n=rows.length
	$("#compare-count").textContent=`Compare ${n}/3`
	put("#compare",n?facts(["Compare",...rows.map(r=>rowLink(r,st)+pick(r))],[
		[cols.value[0],(_,r)=>whole(r.score)],
		["First action",firstAction],
		[cols.verdict[0],p=>badge(p.verdict)],
		[netTitle,p=>p.trial?watch(p):net(p)],
		["Time / cost",p=>p.trial?dash:`${handsOn(p)} · ${money(p.cost)}`]
	].map(([label,read])=>[label,...rows.map(r=>read(r.plan,r))])):"")
	for(const box of $$("[name=compare]")){
		box.checked=picked.includes(box.value)
		box.disabled=n===3&&!box.checked
	}
}
const sources=(r,st)=>`<div class=sources><p>Ranked value rounds to dollars (min $1).
<p>${forms[form]} · The odds model uses TVL and listing age (${r.ageDays==null?"median age":days(r)+" d listed"}) for token-likeness.
<p>Status = 1 − ${weight} × (1 − token-likeness).
<p>7-day growth ${chg(r.change_7d)}${clipped(r)?` (clipped to ${chg(r.growth)})`:""}
<p>Farm payoff cap ${short(r.plan.grossCap)} · Issuer factor ${r.haircut} (${html(r.flags,esc," · ")||"no flags"})
<p>${calLink(st)}</div>`,
	fields=[
	["entryGas","Entry gas $"],["exitGas","Exit gas $"],["slippage","Slippage %",100],
	["delay","Exit delay (d)",36500],["lockup","Lockup days",36500]
],
	planLine=p=>firstAction(p)+(p.trial?"":` · ${netTitle} ${net(p)}`)
function flows(fp,quote=fp.quote,action=fp,edited){
	const {trial}=action,p=priced(action),
		{horizon:h,q,capital,noToken,tokenNet,pStar,gas,hold,drop,claimCost:claim,verdict}=p,
		{chain,tx,quote:base}=fp,name=esc(chain.name),gasLabel=quote.entryGas===base.entryGas&&quote.exitGas===base.exitGas
			?`${tx} tx × ${money(chain.gas)}`:"Quoted gas",
		half=priceFarm(fp,capital,{quote,horizon:h,q:q/2}),pay=targets(p,quote),
		[test,farm]=pay.targets.map(t=>`${needs(t.odds,q)} or reward ${money(t.drop)}`)
	return`${edited?`<p class=quote-action>With edited inputs · ${planLine(action)}`:""}
${trial?`<p class=conditional>Conditional ticket · ${esc(fp.ticketFor(capital))} · ${h} d`:""}
<div class=decision>
${trial?`<div class=watch-terms>${watch(action)}</div>`:""}
<p><b>${oddsTitle(h)} ${chance(q)} · Token outcome ${netUsd(tokenNet)}</b>
<p><b>No-token outcome ${netUsd(noToken)}</b>
<p>${costLine(p)}
<p>${timeLine(p)} at ${whole(hourlyUsd)}/h · capital cost at ${pct(riskFreeRate,0)}/yr for ${hold} d
<p>${breakEven(pStar)} · ${badge(verdict)}
<p><b>${trial?"Net before cash reward":netTitle} ${net(p)}</b> = scenario odds × token outcome + (1 − odds) × no-token outcome.</div>
<p class=gas>${gasLabel} on ${name} = ${money(gas)}
<p>Token reward ${money(drop)} − claim &amp; sell ${money(claim)}
<p class=half-q>Halved ${oddsTitle(h)} (${chance(q/2)}) · ${net(half)} · ${badge(half.verdict)}
<p class=pay><b>What would make it pay</b> · ${name} · ${h} d
<br>Test ${test} · all-in cost ≤ ${money(pay.maxCost)}<br>Farm ${farm}`
}

const ticket=({plan:fp,slug})=>inset("Ticket economics",`
<div id=quote-result aria-live=polite>${flows(fp)}</div>
<form id=quote data-slug="${esc(slug)}" class=quotes>
${select("Horizon","horizon",option(0,"Auto")+html(rules.horizons,h=>option(h,h+" days")))}
${html(fields,([k,lbl,max=1e6])=>`<label>${lbl}
<input name=${k} type=number step=any min=0 max=${max} placeholder=${fp.quote[k]}>
${small("Default")}</label>`)}
</form>`," quote")
function chart(r,p){
	const {horizon,pStar,q}=priced(p),{age,end,points}=series(curve,r,horizon),
		top=min(1,ceil(220*max(.005,...points.map(([,p])=>p)))/200),
		x=d=>(2+296*(d-1)/(end-1)).toFixed(2),y=p=>(92-84*p/top).toFixed(2)
	return`<h3>${oddsTitle(horizon)} by days without a token</h3>
<div><b>${integer(age)} d${r.ageDays==null?" (median)":""} · ${chance(q)}</b>
<span>${breakEven(pStar,top)}</span></div>
<div class=plot><div class=ticks>${html([top,top/2,0],n=>small(+(n*100).toFixed(2)+"%"))}</div>
<svg viewBox="0 0 300 100" preserveAspectRatio=none aria-hidden=true>
<path class=grid d="M2 8H298M2 50H298M2 92H298"/>
${pStar!=null&&pStar<=top?`<path d="M2 ${y(pStar)}H298"/>`:""}
<polyline points="${html(points,([d,p])=>x(d)+","+y(p)," ")}"/>
<circle cx=${x(age)} cy=${y(q)} r=2 /></svg>
</div><div><span>1 d</span><span>${integer(end)} d</span></div>
<figcaption>${timing}</figcaption>`
}
const list=(items,attrs="")=>`<ul${attrs}>${html(items,s=>"<li>"+esc(s))}</ul>`,tree=(steps,venue)=>`<ol class=steps>${html(steps,([lbl,body,terms],i)=>
	`<li><div><h3>${lbl}</h3><p>${esc(signed(body))}${i?"":venue}</div><small>${esc(signed(terms))}</small>`)}</ol>`
function detail(st,r){
	const back=anchor("board",st,"← Rankings"," class=back")
	if(!r) return back+intro("Unavailable")
	const {plan:fp,ranges,edgePlans:edges,family,score,watchlist}=r,site=venueFor(r),
		venue=`<span> Entry asset is ${esc(fp.asset)} · ${/^https?:\/\/\S+$/i.test(site)?`<a href="${esc(site)}"><u>${esc(site)}</u></a>`:
			"venue URL not in snapshot · verify on the official site first ($0 committed)"}</span>`,
		kind=families[family]?family:"Other",{hits=0,n=0}=families[kind]??{},
		tokenLine=r.reason==="watch"?`watchlist exception — kept despite ${r.nameRule||r.category}`:
			`no CoinGecko ID, token symbol or ${r.mcap_usd==null?"":"positive "}market cap in the snapshot`,
		summary=`${rowName(r)} · ${short(r.tvl_usd)} TVL · ${chg(r.change_7d)} 7d · ${days(r)} d listed<br><span id=token-reason>Token screen · ${lanes[r.status][0]} · ${esc(tokenLine)}</span>`,
		lbl=`<p class=kicker>#${r.rank}/${counts.ranked}${watchlist?" · ◆ Watchlist":""}`,
		lead=`<p><b class=route>${planLine(fp)}</b> · <span class=plan-route>${esc(fp.route)}</span>`,
		stressRows=stressIds.map((k,i)=>{
			const p=fp.stress[k]
			return [scenarios[i],badge(p.verdict),net(p)]
		}),
		flips=edges.flatMap(({verdict},i)=>verdict===fp.verdict?[]:[`flips to ${stages[verdict]} at ${i?"high":"low"} end`])
	return`${back}${intro(esc(r.name),summary,lead,lbl)}
<div class=detail><div>
${ticket(r)}
${inset("Implied token value",`<div class=amount>${whole(score)}</div>
<small class=value-range>${detailRange(ranges)}</small>
<small class=coverage>${rangeCoverage}</small>
${small(`${kind}: ${hits}/${n} family-test values in 80% range`)}
${equation(r,whole)}${sources(r,st)}`," valuation")}
${inset("Nearest traded peers",facts(["Protocol","TVL","Cap"],
		r.peers.map(p=>[esc(p.name),short(p.tvl_usd),short(p.mcap_usd)]))," peers")}
</div><div>
<figure class="panel age">${chart(r,fp)}</figure>
${inset("Farm checklist · snapshot defaults",`${fp.capital?`<p class=range-net>${netTitle} ${edges.map(net).join(" / ")} · ${flips.join(" · ")||`same action at both ends of ${bandName}`}`:""}
<h3>Exit triggers</h3>${list(fp.exits.map(signed)," class=exits")}${tree(fp.steps,venue)}`)}
${fp.capital?inset("Same ticket · snapshot defaults",facts(["Scenario","Action","Net"],stressRows)," stress"):""}
</div></div>`
}
function calibration(){
	const tests=[...modes,"pooled"],
		scores=facts(["Value form",...vals(testNames),"Pooled"],pairs(forms).map(([f,label])=>
			[label,...tests.map(k=>mult(fits[f][k]))])),
		bandTable=facts(["Family",...bands.flatMap(p=>[`${p}% date`,`${p}% family`])],keys(families).map(f=>[f,...bands.flatMap(p=>modes.map(k=>{
			const b=coverage[p][k][f]
			return b?.n?`${covPct(b)} (${b.hits}/${b.n})`:dash
		}))]))
	return`${intro("Trading-token calibration")}
${inset(missTitle,misses+coverageLine)}
${inset("Reference scores on outer folds",scores," candidates")}
${inset("Paired tests · change in median miss when dropped",termTable+termNote)}
${inset("Held-out range coverage",bandTable," bands")}
${inset(oddsLabel,`<p class=likeness>${aucBasis}. Walk-forward AUC ${auc("walk")}. ${timing}`)}`
}
const tokens=st=>`${intro("Token screen")}
${listing(st,"<div id=token-groups></div>")}`
function drawTokens(st){
	const {slug,q}=st,lane=hasOwn(lanes,slug),rows=all.filter(p=>(!lane||p.status===slug)&&matches(p,q)),
		byLane=groupBy(rows,laneOf)
	put("#token-groups",anchor("tokens",st,"All "+total)+" · "+laneLinks(st," · "))
	shown(rows.length,lane?counts[slug]:total)
	put("#results",html(lane?[slug]:keys(lanes),k=>{
		const [label,rule]=lanes[k]
		return`<div class=inset><h2>${label}</h2>${small(rule)}</div>`+(byLane[k]?
			facts(["Protocol","Reason","Market cap ($)","CoinGecko ID","Symbol","Category","Name rule hit"],
				byLane[k].map(p=>[bySlug.has(p.slug)?rowLink(p,st):esc(p.name),reasons[p.reason][1],esc(p.mcap_usd??dash),
					...[p.gecko_id,p.symbol,p.category,p.nameRule].map(v=>esc(v||dash))])):empty)
	}))
}
function detailCheck(){
	const rank=parseInt(text(".kicker").slice(1)),i=rank-1,{plan}=ranked[i],
		{implied_value_ranges_usd:ranges,farm_steps:steps}=board[i]
	return hashOk&&exported(rank,$("#quote").dataset.slug,text(".amount"),stages[plan.verdict],whole)
		&&text(".route")===planLine(plan)
		&&text(".value-range")===detailRange(ranges)
		&&same($$(".steps li").map(li=>li.querySelector("p").firstChild.textContent+" "+li.lastElementChild.textContent),steps.map(signed))
}
const pages={board:rankPage,tokens,calibration,detail},draws={board:draw,tokens:drawTokens}
let last
function render(){
	const st=readURL(),{route,slug}=st,focus=document.activeElement?.id,
		r=route==="detail"&&ranked.find(p=>encodeURIComponent(p.slug)===slug)
	nav(st)
	view.innerHTML=pages[route](st,r)
	document.title=text("h1")+" · Launch Radar"
	draws[route]?.(st)
	const match=r&&detailCheck()
	check.hidden=route==="board"
	check.textContent=selfLine+(r?` · ${match?"Rank, value, range and checklist match board.json":rowFailure}`:"")
	check.dataset.pass=allPass&&(route!=="detail"||!!match)
	document.getElementById(focus)?.focus()
	if(last!==route) scrollTo(0,0)
	last=route
}

check.title=html(checks,c=>mark(c.pass)+c.name,"\n")
put(".drawer",list(notes))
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
