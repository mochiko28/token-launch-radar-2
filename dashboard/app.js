"use strict";
{
const {snapshot:snap,boardDigest:hash,manifest}=LaunchRadarData,model=buildModel(snap),
	$=sel=>document.querySelector(sel),$$=sel=>[...document.querySelectorAll(sel)],
	html=(xs,fn,sep="")=>xs.map(fn).join(sep),view=$("#view"),check=$("#checks"),
	text=(sel,root=document)=>root.querySelector(sel).textContent,put=(sel,body)=>$(sel).innerHTML=body,
	mark=ok=>ok==null?"":ok?"✓ ":"✗ ",
	shown=(n,total)=>$("#shown").textContent=`${n}/${total} shown`,
	$_results=selfChecks(model,snap,hash),
	passed=count($_results,c=>c.pass),n=$_results.length,allPass=passed===n,selfLine=`${passed}/${n} self-checks pass`,
	signed=s=>s.replace(/(^|[\s$(,])-(?=\$?\d)/g,"$1−"),
	money=n=>n==null?"unreachable":signed(usd(n)),short=moneyFmt({notation:"compact",maximumFractionDigits:2}),
	net=p=>farmNet(p.net),dash="—",mult=n=>n==null?dash:n.toFixed(3)+"×",
	chg=n=>n==null?dash:(n>0?"+":"")+signed(n.toFixed(2))+"%",
	esc=value=>String(value??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c])
const {rows:rs,recs:$_recs,counts:ns,verdicts,value:{headline:$_headline,ablation:$_ablation,candidates:$_candidates,form:$_form,weight:$_weight,ranges:{coverage:$_coverage}},odds:{fit:curve,validation},assumptions:{timing,notes},board:{rows:board}}=model,
	hashOk=digest(board)===hash&&same(manifest,exportManifest(board)),
	{watchCovered:$_covered,watchTotal:watchN}=ns,
	auc=k=>validation[k].auc?.toFixed(3)??dash,
	aucLabel="Token-screen ranking accuracy (AUC)",
	aucLine=`${aucLabel} ${auc("walk")} walk-forward`,
	{walk:dateBands,family:$_famBands}=$_coverage[wideBand],
	bandName=$_famBands.Pooled.n?wideBand+"% range":"Uncalibrated range",
	covPct=({n,hits})=>n?pct(hits/n,0):dash,
	lanes={
		ranked:["Pre-token · ranked","No token evidence. Products/exchanges must be watchlisted."],
		traded:["Token trades · market cap","Positive market cap."],
		recorded:["Token recorded · no cap","CoinGecko ID or symbol, no positive cap."],
		setAside:["Set aside · products/exchanges","Product/exchange category or name, no token evidence, off watchlist."]
	},
	choices=items=>["",...unique(items).sort()],
	$_actions=actionCounts(verdicts),
	scenarios=["Default","2× cost","Reward share halved"],
	oddsLabel="Token-likeness",$_netLabel="Expected net",empty="<p class=empty>No matches.",
	cols={
	rank:["Rank","rank","asc"],name:["Protocol","name","asc"],
	value:["Implied value","score"],odds:[oddsLabel,"tokenOdds"],tvl:["TVL","tvl_usd"],
	growth:["7d TVL","change_7d"],days:["Days listed","ageDays"],
	verdict:["Action",p=>grades.indexOf(p.plan.verdict),"asc"],
	net:[$_netLabel,({plan:p})=>+usd(priced(p).net).replace(/[$,]/g,"")]
}
const order=k=>cols[k][2]||"desc",filters=[
	["Scope","scope",["all","watchlist"],"All ranked","Watchlist"],
	["Family","family",choices(rs.map(familyKey)),"All families"],
	["Action","verdict",["",...grades],"All actions"],
	["Listed on","chain",choices(rs.flatMap(p=>p.chains)),"All chains"],
	["Min TVL","tvl",["",1e7,5e7,1e8,5e8].map(String),"Any TVL"],
	["Issuer","flag",["","flagged","clear"],"Any issuer","Flagged","No flags"]
]
const ariaSort=st=>st.dir+"ending",base={q:"",sort:"rank",...object(filters.map(([,k,[v]])=>[k,v]))},
	bySlug=new Map(rs.map(p=>[p.slug,p])),picked=new Set,hashParts=({hash})=>hash.slice(1).split("?")
function readRoute(){
	const [path,query]=hashParts(location),[$_route,slug]=path.split("/"),qs=new URLSearchParams(query),
		by=qs.get("sort"),dir=qs.get("dir"),sort=hasOwn(cols,by)?by:"rank",
		st={...base,route:hasOwn(pages,$_route)?$_route:"board",slug,sort,q:qs.get("q")??"",dir:["asc","desc"].includes(dir)?dir:order(sort)}
	for(const [,k,opts] of filters){
		const v=qs.get(k)
		if(opts.includes(v)) st[k]=v
	}
	return st
}
function link($_route,st,slug=""){
	const qs=new URLSearchParams(),{dir,sort}=st
	for(const k in base) if(st[k]!==base[k]) qs.set(k,st[k])
	if(dir!==order(sort)) qs.set("dir",dir)
	return "#"+$_route+(slug&&"/"+slug)+(qs.size?"?"+qs:"")
}
const anchor=(page,st,body,attrs="",slug)=>`<a href="${esc(link(page,st,slug))}"${attrs}>${body}</a>`,
	badge=v=>`<span class="badge ${$_stages[v]}">${$_stages[v]}</span>`,
	pLink=(p,st)=>anchor("detail",st,esc(p.name)," class=protocol",encodeURIComponent(p.slug)),
	calLink=st=>anchor("calibration",st,"Calibration →"," class=evidence"),
	days=({ageDays:n})=>n==null?dash:integer(n),
	rowName=({category,family:$_family})=>esc(category||$_family),
	watch=p=>watchLines(p,short).join("<br>")
const intro=(title,copy="",lead="",lbl="")=>`<header class=intro><div>${lbl}<h1>${title}</h1>${lead}<p>${copy}</div><small>DefiLlama<br>${esc(snap.as_of)} UTC</small></header>`,
	missTitle="Median miss · full model vs flat ratio",
	panel=(kind,title,body)=>`<section class="panel ${kind}"><h2>${title}</h2>${body}</section>`,
	card=(title,body)=>panel("kpi",title,body),inset=(title,body,kind="")=>panel("inset"+kind,title,body)

const misses=`<p class=nested>Misses: form chosen inside each training fold</p>
<div class="stats misses">${html(entries($_outerTests),([k,lbl])=>{
		const {miss,flat,n}=$_headline[k]
		return`<div><span>${lbl} · n=${n}</span><strong>${mult(miss)}</strong> / ${mult(flat)}${miss!==null&&miss>=flat?"<small>Flat ratio ties or wins.</small>":""}</div>`
	})}</div>
<p class=coverage>${bandName} · Coverage ${covPct(dateBands.Pooled)} date / ${covPct($_famBands.Pooled)} family</p>`
const dropMiss=t=>$_schemes.map(s=>mult($_ablation[t]?.[s].miss)),
	drops=terms.map(t=>[outerTerms[t],...dropMiss(t)]),
	kept=t=>$_ablation[t]?["kept","mixed: kept","dropped"][count($_schemes,s=>$_ablation[t][s].miss<$_headline[s].miss)]:
		"no traded peer carries an issuer flag: untestable",
	dropLine=`<p class=drop>Held out without · ${html(drops,([lbl,...miss])=>lbl+" "+miss.join("/")," · ")}</p>`
const groupLinks=(st,sep)=>html(entries(lanes),([k,[lbl]])=>
	anchor("tokens",st,`<b>${ns[k]}</b> ${lbl}`,
		st.slug===k&&st.route==="tokens"?" aria-current=page":"",k),sep),
	search=({q})=>`<label>Search<input id=search type=search value="${esc(q)}" autocomplete=off></label>`,
	matches=(p,q)=>`${p.name} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase())
const kpis=st=>`<section class=kpis>
${card(`Snapshot <strong>${ns.total}</strong>`,`<div class=groups id=token-groups></div>
<small>First match: cap > 0 → trades, CoinGecko ID or symbol → recorded, product/exchange off watchlist → set aside, else ranked.</small>`)}
${card(missTitle,misses+dropLine+calLink(st))}
${card(aucLabel,`<div class=stats>${html([["loo","Leave-one-out"],["walk",$_outerTests.walk]],([k,lbl])=>
	`<div><strong>${auc(k)}</strong><span>${lbl}</span></div>`)}</div><p>Token-likeness uses TVL and listing age`)}
${card(`First actions · all ${ns.ranked}`,`<b>${$_actions}</b><p>Watchlist floor ${short(snap.floor_usd)}`)}</section>`
const option=(v,lbl,selected)=>`<option value="${esc(v)}"${selected?" selected":""}>${esc(lbl)}`,
	select=(lbl,k,opts)=>`<label>${lbl}<select name=${k}>${opts}</select></label>`,
	optName=(k,v,name)=>name??(k==="tvl"?short(v)+"+":k==="verdict"?$_stages[v]:v),
	filter=([lbl,k,opts,...$_names],st)=>select(lbl,k,html(opts,(v,i)=>option(v,optName(k,v,$_names[i]),v===st[k])))
function plans(st,rows){
	const best=rows.filter(p=>p.plan.capital).sort((a,b)=>b.plan.net-a.plan.net).slice(0,5)
	return inset(`Top plans <small>${actionCounts(byGrade(plansOf(rows)))} in this view</small>`,
		html(best,p=>{
			const f=p.plan
			return`<div><b class=pos>${net(f)} net</b>${pLink(p,st)}
${html([firstAction(f),esc(f.route),handsOn(f),money(f.cost)+" total cost"],s=>`<small>${s}</small>`)}</div>`
		})
		||"<p>No funded plans."," plans")
}
const listing=(st,head,opts="",aside="")=>`<section class=panel><div class=bar>${head}<small id=shown role=status></small></div>
<div class=filters>${search(st)}${opts}</div>${aside}<div id=results></div></section>`,
	rankPage=st=>`${intro("Pre-token rankings","30–365 d farms")}
<div class=integrity role=group aria-label=Checks></div>
${kpis(st)}
<div class=board>${listing(st,`<h2>Protocols</h2><small class=grid-key>Amber bar = value range · Tick = estimate · <b class=watch>◆</b> Watchlist · Status = token-likeness factor (TVL, age)</small><small id=compare-count role=status></small>`,`
${html(filters,f=>filter(f,st))}
<small class=chain-note>Plan route uses the cheapest priced listed chain.</small>`,`
<div id=active-filters></div><div id=compare></div>`)}<aside class=rail id=plans></aside></div>`
function filtered({scope,family:$_family,chain,verdict:$_verdict,flag,tvl,q,sort,dir}){
	const field=cols[sort][1],read=typeof field==="string"?p=>p[field]:field,sign=dir==="asc"?1:-1
	return rs.filter(p=>matches(p,q)
		&&(scope!=="watchlist"||p.watchlist)&&(!$_family||p.family===$_family)
		&&(!chain||p.chains.includes(chain))&&(!$_verdict||p.plan.verdict===$_verdict)
		&&p.tvl_usd>=+tvl&&(!flag||!!p.flags.length===(flag==="flagged"))).sort((a,b)=>{
		const x=read(a),y=read(b),cmp=x==null||y==null?+(x==null)-+(y==null)
			:(typeof x==="string"?x.localeCompare(y):x-y)*sign
		return cmp||a.rank-b.rank
	})
}
const rangeText=(r,p)=>r[p].map(short).join("–"),
	valRange=r=>bandName+" "+rangeText(r,wideBand),
	detailRange=r=>valRange(r)+" · 50% range "+rangeText(r,50),
	ends=rs.flatMap(({score,ranges:$_ranges})=>[score,...$_ranges[wideBand]]),
	logMin=log(min(...ends)),logSpan=log(max(...ends))-logMin||1,
	barX=n=>1+40*(log(n)-logMin)/logSpan,
	clipped=r=>r.growth!==(r.change_7d??0)
function equation(r,fmt){
	const [base,tvl,slope,...parts]=r.equation,cut=clipped(r)
	return`<small class=equation>$${base}M × (${tvl}M/${refM}M)^${slope}${html(parts,([lbl,n])=>` × ${lbl} ${n}${lbl==="growth"&&cut?" (clipped)":""}`)} = ${fmt(r.score)}</small>`
}
function rankRow(r,st){
	const {slug,score,tokenOdds:$_tokenOdds,ranges:$_ranges,rank,plan:fp,watchlist:$_watchlist,tvl_usd,change_7d:d}=r,
		[lo,hi]=$_ranges[wideBand].map(barX)
	return`<tr data-slug="${esc(slug)}">
<td class=rank>${rank} ${pick(r)}
<th scope=row>${pLink(r,st)}${r.flags.length?" <span title='Issuer flag'>!</span>":""}
<small>${rowName(r)}${$_watchlist?" <span class=watch title=Watchlist>◆</span>":""}
<td class=value title="${valRange($_ranges)}"><b>${short(score)}</b><svg class=range aria-hidden=true><path d="M${lo} 4H${hi}"/><path d="M${barX(score)} 0v8"/></svg>${equation(r,short)}
<td>${pct($_tokenOdds,1)}<td>${short(tvl_usd)}
<td><b class="${d>0?"pos":d<0?"neg":""}">${chg(d)}</b>
<td>${days(r)}
<td>${badge(fp.verdict)}<td>${fp.trial?watch(fp.trial):`${$_stages[fp.verdict]} ${short(fp.capital)} <b>${net(fp)}</b><small>${fp.horizon} d</small>`}`
}
const exported=(rank,slug,value,$_verdict,fmt,[n,s,v,a]=manifest?.[rank-1]??[])=>
	n===rank&&s===slug&&fmt(v)===value&&$_stages[a]===$_verdict
function rowCheck(rows,st){
	const trs=$$("#results tbody tr"),total=rows.length,pass=hashOk&&trs.length===total&&trs.every((tr,i)=>{
		const [rank,,value,odds]=tr.cells,n=+rank.textContent,{slug}=tr.dataset,r=rows[i],p=r?.plan,cell=tr.lastElementChild
		return slug===r?.slug&&exported(n,slug,value.firstElementChild.textContent,tr.querySelector(".badge")?.textContent,short)
			&&odds.textContent===pct(board[n-1].token_odds,1)
			&&(p.trial?cell.innerHTML===watch(p.trial):text("b",cell)===net(p))
	})&&$(`#sort-${st.sort}`)?.parentNode.ariaSort===ariaSort(st)
	put(".integrity",html([
		[total?pass:null,!total?"No rows to verify":pass?`${total}/${total} ranks and values match board.json`:"Row check failed"],
		[hashOk&&$_covered===watchN,`${$_covered}/${watchN} watchlist rows exported`],
		[allPass,selfLine]
	],([ok,lbl])=>`<span class=chip data-pass=${ok}>${mark(ok)}${lbl}</span>`))
}
function draw(st){
	const rows=filtered(st),chips=filters.flatMap(([lbl,k,opts,...$_names])=>{
		const v=st[k]
		return v===base[k]?[]:[`${lbl}: ${optName(k,v,$_names[opts.indexOf(v)])}`]
	})
	const q=st.q.trim()
	if(q) chips.unshift(`Search: ${q}`)
	put("#token-groups",groupLinks(st))
	put("#active-filters",chips.length?`${html(chips,s=>`<span class=chip>${esc(s)}</span>`)}
${anchor("board",{...base,sort:st.sort,dir:st.dir},"Reset filters"," class=btn")}`:"")
	shown(rows.length,st.scope==="watchlist"?$_covered:ns.ranked)
	const heads=html(entries(cols),([k,[lbl]])=>{
		const active=k===st.sort,dir=active?(st.dir==="asc"?"desc":"asc"):order(k)
		if(k==="rank"&&chips.length) lbl=`Rank (of ${ns.ranked})`
		return`<th${active?" aria-sort="+ariaSort(st):""}>
${anchor("board",{...st,sort:k,dir},lbl+(active?` <span aria-hidden=true>${dir==="desc"?"↑":"↓"}</span>`:"")," id=sort-"+k)}`
	})
	put("#results",rows.length?table("ranks",heads,html(rows,r=>rankRow(r,st))," role=region aria-label=Rankings"):empty)
	put("#plans",plans(st,rows))
	rowCheck(rows,st)
	compare(st)
}

const table=(kind,head,body,attrs="")=>`<div class=scroll tabindex=0${attrs}><table class=${kind}><thead><tr>${head}<tbody>${body}</table></div>`,
	facts=(heads,rs)=>table("facts","<th>"+heads.join("<th>"),
		html(rs,([first,...cells])=>`<tr><th scope=row>${first}<td>${cells.join("<td>")}`)),
	pick=({rank,name})=>`<input type=checkbox name=compare value=${rank} aria-label="Compare ${esc(name)}">`
function compare(st){
	const rows=Array.from(picked,n=>rs[n-1]),n=picked.size
	$("#compare-count").textContent=`Compare ${n}/3`
	put("#compare",n?facts(["Compare",...rows.map(r=>pLink(r,st)+pick(r))],[
		[cols.value[0],r=>whole(r.score)],
		["First action",r=>firstAction(r.plan)],
		[cols.verdict[0],({plan:p})=>badge(p.verdict)],
		[$_netLabel,({plan:p})=>p.trial?watch(p.trial):net(p)],
		["Time / cost",({plan:p})=>p.trial?dash:`${handsOn(p)} · ${money(p.cost)}`]
	].map(([label,read])=>[label,...rows.map(read)])):"")
	for(const box of $$("[name=compare]")){
		box.checked=picked.has(+box.value)
		box.disabled=n===3&&!box.checked
	}
}
const sources=(r,st)=>`<div class=sources><p>Value at launch ${short(r.plan.grossCap)} (traded-peer fit${r.haircut===1?"":" × issuer factor"}) · Ranked value ${short(r.score)} = that × status (rounded${r.score===1?", min $1":""})
<p>7-day growth ${chg(r.change_7d)}${clipped(r)?` (uses ${chg(r.growth)})`:""}
<p>${forms[$_form]} · ${r.ageDays==null?"median age":days(r)+" d listed"}${$_form==="shrink"?` · 1 − ${$_weight} × (1 − token-likeness)`:""}
<p>Issuer factor · ${r.flags.map(esc).join(" · ")||"No flags"}
<p>${calLink(st)}</div>`,
	fields=[
	["entryGas","Entry gas $"],["exitGas","Exit gas $"],["slippage","Slippage %",100],
	["delay","Exit delay (d)",36500],["lockup","Lockup days",36500]
],
	planLine=p=>firstAction(p)+(p.trial?"":` · ${$_netLabel} ${net(p)}`)
function flows(fp,quote=fp.quote,action=fp,edited){
	const {trial}=action,p=priced(action),
		{horizon:h,q,capital:$_capital,noToken:$_noToken,tokenNet:$_tokenNet,pStar:$_pStar,gas,hold,drop,claimCost:$_claimCost,verdict:$_verdict,net:gain}=p,
		{chain,tx,quote:base}=fp,name=esc(chain.name),gasLabel=["entryGas","exitGas"].every(k=>quote[k]===base[k])
			?`${tx} tx × ${money(chain.gas)}`:"Quoted gas",
		half=priceFarm(fp,$_capital,{quote,horizon:h,q:q/2}),pay=targetsFor(p,quote),
		[test,farm]=pay.targets.map(t=>`${needs(t.odds,q)} or reward ${money(t.drop)}`)
	return`${edited?`<p class=quote-action>With edited inputs · ${planLine(action)}`:""}
${trial?`<p class=conditional>Conditional ticket · ${esc(fp.ticketFor($_capital))} · ${h} d`:""}
<div class=decision>
${trial?`<div class=watch-terms>${watch(trial)}</div>`:""}
<p><b>Launch chance (${h} d) ${chance(q)} · Token outcome ${farmNet($_tokenNet)}</b>
<p><b>No-token outcome ${farmNet($_noToken)}</b>
<p>${farmCost(p)}
<p>${farmTime(p)} at ${whole(A.hourlyUsd)}/h · capital cost at ${pct(A.riskFreeRate,0)}/yr for ${hold} d
<p>${breakEven($_pStar)} · ${badge($_verdict)}
<p><b>${trial?"Net before cash reward":$_netLabel} ${farmNet(gain)}</b> = launch chance × token outcome + chance of no token × no-token outcome.</div>
<p class=gas>${gasLabel} on ${name} = ${money(gas)}
<p>Token reward ${money(drop)} − claim &amp; sell ${money($_claimCost)}
<p class=half-q>Launch chance halved (${chance(q/2)}) · ${net(half)} · ${badge(half.verdict)}
<p class=pay><b>What would make it pay</b> · ${name} · ${h} d${fp.flagged?" · Farm needs clear flags":""}
<br>Test ${test} · all-in cost ≤ ${money(pay.maxCost)}<br>Farm ${farm}`
}

const ticket=({plan:fp,slug})=>inset("Ticket economics",`
<div id=quote-result aria-live=polite>${flows(fp)}</div>
<p class=timing>${aucLine}.
<form id=quote data-slug="${esc(slug)}" class=quotes>
${select("Horizon","horizon",option(0,"Auto")+html(A.horizons,h=>option(h,h+" days")))}
${html(fields,([k,lbl,max=1e6])=>`<label>${lbl}
<input name=${k} type=number step=any min=0 max=${max} placeholder=${fp.quote[k]}>
<small>Default</small></label>`)}
</form>`," quote")
function chart(r,p){
	const {horizon:h,pStar:$_pStar,q}=priced(p),{age,end,points}=series(curve,r,h),
		top=ceil(10*max(.1,...points.map(([,p])=>p)))/10,
		x=d=>(2+296*(d-1)/(end-1)).toFixed(2),y=p=>(44-40*p/top).toFixed(2)
	return`<h3>${h}-day launch chance by days without a token</h3>
<div><span>0–${pct(top,0)} · <b>${integer(age)} d${r.ageDays==null?" (median)":""} · ${chance(q)}</b></span>
<span>${breakEven($_pStar,top)}</span></div>
<svg viewBox="0 0 300 48" preserveAspectRatio=none aria-hidden=true>
${$_pStar!=null&&$_pStar<=top?`<path d="M2 ${y($_pStar)}H298"/>`:""}
<polyline points="${html(points,([d,p])=>x(d)+","+y(p)," ")}"/>
<circle cx=${x(age)} cy=${y(q)} r=2 /></svg>
<div><span>1 d</span><span>${integer(end)} d</span></div>
<figcaption>${timing}</figcaption>`
}
const li=s=>"<li>"+esc(s),tree=steps=>`<ol class=steps>${html(steps,([lbl,body,terms])=>
	`<li><div><h3>${lbl}</h3><p>${esc(signed(body))}</div><small>${esc(signed(terms))}</small>`)}</ol>`
function detail(st,r){
	const back=anchor("board",st,"← Rankings"," class=back")
	if(!r) return back+intro("Unavailable")
	const {plan:fp,ranges:$_ranges,edgePlans:edges,family:$_family,score,watchlist:$_watchlist}=r,
		kind=$_famBands[$_family]?$_family:"Other",{hits=0,n=0}=$_famBands[kind]??{},
		tokenLine=r.reason==="watch"?`watchlist exception — kept despite ${r.nameRule||r.category}`:
			`no CoinGecko ID, token symbol or ${r.mcap_usd==null?"":"positive "}market cap in the snapshot`,
		summary=`${rowName(r)} · ${short(r.tvl_usd)} TVL · ${chg(r.change_7d)} 7d · ${days(r)} d listed<br><span id=token-reason>Token screen · ${lanes[r.status][0]} · ${esc(tokenLine)}</span>`,
		lbl=`<p class=kicker>#${r.rank}/${ns.ranked}${$_watchlist?" · ◆ Watchlist":""}`,
		lead=`<p><b class=route>${planLine(fp)}</b> · <span class=plan-route>${esc(fp.route)}</span>
<small>All ${ns.ranked} · ${$_actions}</small>`,
		stressRows=[fp,...$_stressKeys.map(k=>fp.stress[k])].map((p,i)=>
			[scenarios[i],badge(p.verdict),net(p)]),
		flips=edges.flatMap(({verdict:$_verdict},i)=>$_verdict===fp.verdict?[]:[`flips to ${$_stages[$_verdict]} at ${i?"high":"low"} end`])
	return`${back}${intro(esc(r.name),summary,lead,lbl)}
<div class=detail><div>
${ticket(r)}
${inset("Implied token value",`<div class=amount>${whole(score)}</div>
<small class=value-range>${detailRange($_ranges)}</small>
<small>${kind}: ${hits}/${n} family-test values in 80% range</small>
${equation(r,whole)}${sources(r,st)}`," valuation")}
${inset("Nearest traded peers",facts(["Protocol","TVL","Cap"],
		r.peers.map(p=>[esc(p.name),short(p.tvl_usd),short(p.mcap_usd)]))," peers")}
</div><div>
<figure class="panel age">${chart(r,fp)}</figure>
${inset("Farm checklist · snapshot defaults",`${fp.capital?`<p class=range-net>${$_netLabel} ${edges.map(net).join(" / ")} · ${flips.join(" · ")||`same action at both ends of ${bandName}`}`:""}
<h3>Exit triggers</h3><ul class=exits>${html(fp.exits,s=>li(signed(s)))}</ul>${tree(fp.steps)}`)}
${fp.capital?inset("Same ticket · snapshot defaults",facts(["Scenario","Action","Net"],stressRows)," stress"):""}
</div></div>`
}
function calibration(){
	const $_tests=[...$_schemes,"pooled"],heads=values($_outerTests),
		$_scores=facts(["Value form",...heads,"Pooled"],entries(forms).map(([f,label])=>
			[label+(f===$_form?" · deployed":""),...$_tests.map(k=>mult($_candidates[f][k]))])),
		table=facts(["Model",...$_schemes.map(k=>`${$_outerTests[k]} · n=${$_headline[k].n}`),"Tests improved without it → verdict"],[
			["Full model",...$_schemes.map(k=>mult($_headline[k].miss)),dash],
			...entries(outerTerms).map(([t,label])=>["Without "+label,...dropMiss(t),kept(t)])]),
		bands=facts(["Family",...bandPcts.flatMap(p=>[`${p}% date`,`${p}% family`])],keys($_famBands).map(f=>[f,...bandPcts.flatMap(p=>$_schemes.map(k=>{
			const b=$_coverage[p][k][f]
			return b?.n?`${covPct(b)} (${b.hits}/${b.n})`:dash
		}))]))
	return`${intro("Trading-token calibration")}
${inset(missTitle,misses+`<p>Flat uses median training cap/TVL.`)}
${inset("Reference scores on outer folds",$_scores," candidates")}
${inset("Held-out median miss by omitted term",table," ablation")}
${inset("Held-out range coverage",`<p>Fixed deployed formula. Training-only residuals, families under 8 pooled as Other, widths shrunk toward pooled.</p>`+bands," bands")}
${inset(oddsLabel,`<p class=likeness>${aucLine}. ${timing}`)}`
}
const tokens=st=>`${intro("Token screen")}
${listing(st,"<div id=token-groups></div>")}`
function drawTokens(st){
	const {slug,q}=st,lane=hasOwn(lanes,slug),rows=$_recs.filter(p=>(!lane||p.status===slug)&&matches(p,q)),
		byLane=groupBy(rows,laneOf)
	put("#token-groups",anchor("tokens",st,"All "+ns.total)+" · "+groupLinks(st," · "))
	shown(rows.length,lane?ns[slug]:ns.total)
	put("#results",html(lane?[slug]:keys(lanes),k=>{
		const [label,rule]=lanes[k]
		return `<div class=inset><h2>${label}</h2><small>${rule}</small></div>`+(byLane[k]?
			facts(["Protocol","Reason","Market cap ($)","CoinGecko ID","Symbol","Category","Name rule hit"],
				byLane[k].map(p=>[bySlug.has(p.slug)?pLink(p,st):esc(p.name),reasons[p.reason][1],esc(p.mcap_usd??dash),
					...[p.gecko_id,p.symbol,p.category,p.nameRule].map(v=>esc(v||dash))])):empty)
	}))
}
function detailCheck(){
	const rank=parseInt(text(".kicker").slice(1)),i=rank-1,fp=rs[i].plan,
		{implied_value_ranges_usd:$_ranges,farm_steps:steps}=board[i]
	return hashOk&&exported(rank,$("#quote").dataset.slug,text(".amount"),$_stages[fp.verdict],whole)
		&&text(".route")===planLine(fp)
		&&text(".value-range")===detailRange($_ranges)
		&&same($$(".steps li").map(li=>text("p",li)+" "+li.lastElementChild.textContent),steps.map(signed))
}
const pages={board:rankPage,tokens,calibration,detail},draws={board:draw,tokens:drawTokens}
let last
function render(){
	const st=readRoute(),{route:$_route,slug}=st,focus=document.activeElement?.id,
		r=$_route==="detail"&&rs.find(p=>encodeURIComponent(p.slug)===slug)
	nav(st)
	view.innerHTML=pages[$_route](st,r)
	document.title=text("h1")+" · Launch Radar"
	draws[$_route]?.(st)
	const match=r&&detailCheck()
	check.hidden=$_route==="board"
	check.textContent=selfLine
	if(r) check.append(match?" · Rank, value, range and checklist match board.json":" · Row check failed")
	check.dataset.pass=allPass&&($_route!=="detail"||!!match)
	document.getElementById(focus)?.focus()
	if(last!==$_route) scrollTo(0,0)
	last=$_route
}

check.title=html($_results,c=>mark(c.pass)+c.name,"\n")
put(".drawer",`<ul>${html(notes,li)}</ul>`)
$("#open").onclick=()=>$("#assumptions").showModal()
view.oninput=({target:el})=>{
	if(el.id==="search"){
		const st={...readRoute(),q:el.value},{route:$_route,slug}=st
		history.replaceState(null,"",link($_route,st,$_route==="tokens"?slug:""))
		nav(st)
		return draws[$_route](st)
	}
	const {form:$_form}=el
	if($_form?.id!=="quote") return
	const r=bySlug.get($_form.dataset.slug),fp=r.plan,quote={...fp.quote}
	for(const input of $$("#quote input")){
		const valid=input.validity.valid&&input.value
		input.nextElementSibling.textContent=valid?"Quoted":"Default"
		if(valid) quote[input.name]=input.valueAsNumber
	}
	const h=+$_form.horizon.value,action=chooseFarm(fp,quote,h)
	put("#quote-result",flows(fp,quote,action,h||!same(quote,fp.quote)))
	put(".age",chart(r,action))
}
function nav(st){
	$(".brand").href=link("board",st)
	const page=st.route,current=page==="detail"?"board":page
	for(const a of $$("nav a")){
		const [$_route]=hashParts(a)
		a.href=link($_route,st)
		a.ariaCurrent=$_route===current?"page":null
	}
}
view.onchange=({target:el})=>{
	if(el.matches(".filters select")) location.hash=link("board",{...readRoute(),[el.name]:el.value})
	if(el.name==="compare"){
		const n=+el.value
		if(!el.checked) picked.delete(n)
		else if(picked.size<3) picked.add(n)
		compare(readRoute())
	}
}
onhashchange=render
render()
}
