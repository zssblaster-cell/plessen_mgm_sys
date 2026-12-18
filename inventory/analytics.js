// Plessen Management System — Inventory: Analytics: overview, needs restock, expiring, trends, savings
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).


function getMedSub(name){const n=name.toLowerCase();if(n.includes('lidocaine')||n.includes('proparacaine')||n.includes('tetracaine')||n.includes('altacaine'))return'Anesthetics';if(n.includes('cipro')||n.includes('moxiflox')||(n.includes('tobramycin')&&!n.includes('inject'))||n.includes('polymyxin')||n.includes('erythromycin')||n.includes('cefazolin')||n.includes('vancomycin')||n.includes('maxitrol'))return'Antibiotics';if(n.includes('prednisolone')||n.includes('dexamethasone')||n.includes('ketorolac'))return'Anti-Inflammatory';if(n.includes('tropicamide')||n.includes('phenylephrine')||n.includes('cyclopentolate')||n.includes('atropine')||n.includes('pilocarpine'))return'Dilation/Miotic';if(n.includes('latanoprost')||n.includes('timolol')||n.includes('brimonidine')||n.includes('dorzolamide')||n.includes('combigan')||n.includes('apraclonidine')||n.includes('acetazolamide'))return'Glaucoma';if(n.includes('avastin')||n.includes('lucentis')||n.includes('eylea')||n.includes('vabysmo')||n.includes('ozurdex')||n.includes('durysta')||n.includes('kenalog'))return'Intravitreal';if(n.includes('systane')||n.includes('refresh')||n.includes('goniosol')||n.includes('genteal')||n.includes('saline')||n.includes('clear eyes'))return'Lubricants';if(n.includes('bss')||n.includes('sodium chloride')||n.includes('sterile water')||n.includes('betadine')||n.includes('fluorescein'))return'Solutions';if(n.includes('tylenol')||n.includes('ibuprofen')||n.includes('benadryl')||n.includes('glucose')||n.includes('epi pen'))return'Oral/Emergency';return'Other';}

function renderOverview(){
  Object.values(aCharts).forEach(c=>{try{c.destroy();}catch(e){}});aCharts={};
  const cat=document.getElementById('ov-cat').value,st=document.getElementById('ov-status').value,vv=(document.getElementById('ov-vendor')||{}).value||'';
  const all=inventory.filter(r=>r.item&&r.item.trim()&&!r.inactive&&(!cat||r.category===cat)&&(!st||r.reorder===st)&&(!vv||r.vendor===vv));
  const catC={},catV={};
  all.forEach(r=>{if(r.category)catC[r.category]=(catC[r.category]||0)+1;});
  all.forEach(r=>{const v=r.lotDetails&&r.lotDetails.length?r.lotDetails.reduce((s,l)=>(parseFloat(l.qty)||0)*(parseFloat(l.price||r.price)||0)+s,0):(parseFloat(r.quantity)||0)*(parseFloat(r.price)||0);if(r.category&&v>0)catV[r.category]=(catV[r.category]||0)+v;});
  const totalV=all.reduce((s,r)=>s+(r.lotDetails&&r.lotDetails.length?r.lotDetails.reduce((ls,l)=>(parseFloat(l.qty)||0)*(parseFloat(l.price||r.price)||0)+ls,0):(parseFloat(r.quantity)||0)*(parseFloat(r.price)||0)),0);
  const meds=all.filter(r=>r.category==='Medications');const medSub={};
  meds.forEach(r=>{const s=getMedSub(r.item||'');if(!medSub[s])medSub[s]={ok:0,re:0};if(r.reorder==='REORDER')medSub[s].re++;else medSub[s].ok++;});
  const clrs=['#1a5fb4','#0891b2','#059669','#b45309','#9333ea','#e11d48'];
  const cats=Object.keys(catC),vc=Object.keys(catV),sk=Object.keys(medSub);
  _ovRows=all.filter(r=>r.price>0).map(r=>({...r,tv:calcTotal(r)*(r.price||0)})).sort((a,b)=>b.tv-a.tv);
  document.getElementById('ovContent').innerHTML=`
  <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:13px">
  <div class="ac"><div class="act">Items by Category</div><div class="acs">Total: ${all.length}</div><div class="ach"><canvas id="chCat"></canvas></div></div>
  <div class="ac"><div class="act">Value by Category</div><div class="acs">Total: <span class="vpill">$${totalV.toLocaleString()}</span></div><div class="ach"><canvas id="chVal"></canvas></div></div>
  <div class="ac"><div class="act">Medication Stock by Type</div><div class="acs">In-stock vs reorder</div><div class="ach"><canvas id="chMed"></canvas></div></div>
  <div class="ac" style="grid-column:1/-1"><div class="act">Item Prices &amp; Value</div><div class="acs">Items with prices — sorted by total value</div>
  <div style="max-height:230px;overflow-y:auto"><table class="at"><thead><tr><th>Item</th><th>Category</th><th>Unit Price</th><th>Qty</th><th>Total Value</th></tr></thead><tbody>
  ${all.filter(r=>r.price>0).map(r=>({...r,tv:calcTotal(r)*(r.price||0)})).sort((a,b)=>b.tv-a.tv).map(r=>`<tr><td><span class="a-link" onclick="openItemModal(${r.id})" title="Edit item">${r.item}</span></td><td><span class="badge cat-${r.category||'Other'}">${r.category||'—'}</span></td><td>$${Number(r.price).toFixed(2)}</td><td>${calcTotal(r)}</td><td><strong>$${r.tv.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}</strong></td></tr>`).join('')||'<tr><td colspan="5" style="padding:14px;text-align:center;color:var(--text3)">Add prices to see values</td></tr>'}
  </tbody></table></div></div></div>`;
  if(cats.length)aCharts.cat=new Chart(document.getElementById('chCat'),{type:'doughnut',data:{labels:cats,datasets:[{data:cats.map(c=>catC[c]),backgroundColor:clrs,borderWidth:2,borderColor:'#fff'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'right',labels:{font:{size:11},padding:7}}}}});
  if(vc.length)aCharts.val=new Chart(document.getElementById('chVal'),{type:'bar',data:{labels:vc,datasets:[{data:vc.map(c=>catV[c]),backgroundColor:clrs,borderRadius:4}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{display:false}},scales:{y:{ticks:{callback:v2=>'$'+v2.toLocaleString(),font:{size:10}}},x:{ticks:{font:{size:10}}}}}});
  if(sk.length)aCharts.med=new Chart(document.getElementById('chMed'),{type:'bar',data:{labels:sk,datasets:[{label:'In Stock',data:sk.map(k=>medSub[k].ok),backgroundColor:'#059669',borderRadius:3},{label:'Reorder',data:sk.map(k=>medSub[k].re),backgroundColor:'#b45309',borderRadius:3}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{font:{size:11}}}},scales:{x:{stacked:true,ticks:{font:{size:9}}},y:{stacked:true,ticks:{font:{size:10}}}}}});
}

function renderRestock(){
  const cat=document.getElementById('rs-cat').value;
  const items=inventory.filter(r=>r.item&&r.item.trim()&&!r.inactive&&(!cat||r.category===cat));
  const out=items.filter(r=>calcTotal(r)===0);
  const low=items.filter(r=>calcTotal(r)>0&&calcTotal(r)<=2);
  const par=items.filter(r=>r.par&&calcTotal(r)>0&&calcTotal(r)<=parseFloat(r.par));
  const manual=items.filter(r=>r.reorder==='REORDER'&&calcTotal(r)>2&&!(r.par&&calcTotal(r)<=parseFloat(r.par)));
  document.getElementById('rsStats').innerHTML=`
    <div class="sc sd"><div class="sl">Out of Stock</div><div class="sv cd">${out.length}</div></div>
    <div class="sc sw"><div class="sl">Low (≤2)</div><div class="sv cw">${low.length}</div></div>
    <div class="sc st"><div class="sl">Below PAR</div><div class="sv ct">${par.length}</div></div>
    <div class="sc"><div class="sl">Flagged</div><div class="sv">${manual.length}</div></div>`;
  // "All" lists each item once (an item can be both low and below PAR)
  let shown=rsFilter==='out'?out:rsFilter==='low'?low:rsFilter==='par'?par:[...new Map([...out,...low,...par,...manual].map(r=>[r.id,r])).values()];
  _rsShown=shown;
  const el=document.getElementById('rsContent');
  if(!shown.length){el.innerHTML='<div class="empty" style="grid-column:1/-1">No items need restocking.</div>';return;}
  el.innerHTML=shown.map(r=>{
    const tq=calcTotal(r);const cls=tq===0?'out':tq<=2?'low':'par';
    const status=tq===0?'OUT OF STOCK':tq<=2?`Low — ${tq} remaining`:r.par?`Below PAR level (${r.par})`:'Manually flagged';
    return`<div class="restock-card ${cls}">
      <div style="flex:1"><div class="rc-name a-link" onclick="openItemModal(${r.id})" title="Edit item">${r.item}</div>
      <div class="rc-meta">${r.category||'—'} · ${r.vendor||'—'}</div>
      <div class="rc-meta" style="margin-top:2px;font-weight:600;color:${cls==='out'?'var(--danger)':cls==='low'?'var(--warn)':'var(--teal)'}">${status}</div></div>
      <div style="text-align:right;flex-shrink:0"><div class="rc-qty ${cls}">${tq}</div>
      <button class="btn btn-p btn-xs" style="margin-top:5px" onclick="addStockFor(${r.id})">+ Add Stock</button></div>
    </div>`;}).join('');
}
// "+ Add Stock" on a restock card: New Transaction with that item already picked
function addStockFor(id){
  const r=inventory.find(x=>x.id===id);if(!r)return;
  showPage('inventory');
  openTxModal((getSkus(r)||[])[0]||r.item);
}

function switchRS(f,el){rsFilter=f;document.querySelectorAll('#sub-restock .pt').forEach(t=>t.classList.remove('active'));el.classList.add('active');renderRestock();}

function renderExpiring(){
  const days=exDays,cat=document.getElementById('ex-cat').value;
  const entries=[];
  inventory.forEach(r=>{
    if(!r.item||!r.item.trim()||r.inactive)return;
    if(cat&&r.category!==cat)return;
    if(r.lotDetails&&r.lotDetails.length)r.lotDetails.forEach((l,i)=>{if(l.expiry)entries.push({item:r.item,category:r.category,lot:l.lot||'—',expiry:l.expiry,qty:l.qty,id:r.id,lotIdx:i});});
    else if(r.expiry)entries.push({item:r.item,category:r.category,lot:r.lot||'—',expiry:r.expiry,qty:calcTotal(r),id:r.id,lotIdx:null});
  });
  entries.sort((a,b)=>new Date(a.expiry)-new Date(b.expiry));
  const expired=entries.filter(e=>daysLeft(e.expiry)<0);
  const expiring=entries.filter(e=>{const d=daysLeft(e.expiry);return d>=0&&d<=days;});
  const shown=[...expired,...expiring];
  _exShown=shown;
  document.getElementById('exStats').innerHTML=`
    <div class="sc sd"><div class="sl">Expired</div><div class="sv cd">${expired.length}</div></div>
    <div class="sc sd"><div class="sl">≤14 days</div><div class="sv cd">${entries.filter(e=>{const d=daysLeft(e.expiry);return d>=0&&d<=14;}).length}</div></div>
    <div class="sc sw"><div class="sl">≤60 days</div><div class="sv cw">${entries.filter(e=>{const d=daysLeft(e.expiry);return d>14&&d<=60;}).length}</div></div>
    <div class="sc"><div class="sl">All Tracked</div><div class="sv">${entries.length}</div></div>`;
  const banner=document.getElementById('exBanner');
  banner.innerHTML=expired.length>0?`<div style="background:linear-gradient(90deg,#b91c1c,#dc2626);color:#fff;padding:8px 14px;font-size:13px;font-weight:600;border-radius:var(--rl);margin-bottom:11px">⚠ ${expired.length} lot${expired.length!==1?'s':''} EXPIRED — remove immediately</div>`:'';
  const body=document.getElementById('exBody');
  if(!shown.length){body.innerHTML=`<tr><td colspan="8"><div class="empty">No items expiring within ${days===9999?'any timeframe':days+' days'}.</div></td></tr>`;}
  else body.innerHTML=shown.map(e=>{
    const d=daysLeft(e.expiry);
    const bdg=d<0?'<span class="eexp">EXPIRED '+Math.abs(d)+'d ago</span>':d<=14?'<span class="eurg">'+d+'d</span>':d<=60?'<span class="esoon">'+d+'d</span>':'<span class="eok">'+d+'d</span>';
    const editFn=e.lotIdx!==null?'openLotModal('+e.id+','+e.lotIdx+')':'openItemModal('+e.id+')';
    const rowCls=d<0?'ee':d<=14?'eu':d<=60?'es':'';
    return '<tr class="'+rowCls+'"><td>'+bdg+'</td><td><strong class="a-link" onclick="openItemModal('+e.id+')" title="Edit item">'+e.item+'</strong></td><td><span class="badge cat-'+(e.category||'Other')+'">'+(e.category||'—')+'</span></td><td style="font-family:monospace;font-size:11px">'+e.lot+'</td><td style="font-weight:600">'+e.expiry+'</td><td>'+bdg+'</td><td>'+e.qty+'</td><td><button class="ib e" onclick="'+editFn+'"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:13px;height:13px"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button></td></tr>';
  }).join('');
  const noExp=inventory.filter(r=>r.category==='Medications'&&r.item&&r.item.trim()&&!r.inactive&&!r.expiry&&!(r.lotDetails&&r.lotDetails.length));
  document.getElementById('noExpList').innerHTML=noExp.length===0
    ?'<p style="font-size:12px;color:var(--okm)">✓ All medications have expiry tracking.</p>'
    :'<div style="display:flex;flex-wrap:wrap;gap:6px">'+noExp.map(r=>'<div style="background:var(--bg);border:1px solid var(--border);border-radius:var(--r);padding:3px 8px;font-size:12px;display:flex;align-items:center;gap:5px">'+r.item+'<button class="ib e" style="width:18px;height:18px" onclick="openItemModal('+r.id+')"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:11px;height:11px"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button></div>').join('')+'</div>';
}
function switchEX(d,el){exDays=d;document.querySelectorAll('#sub-expiring .pt').forEach(t=>t.classList.remove('active'));el.classList.add('active');renderExpiring();}

function renderTrends(){
  Object.keys(aCharts).filter(k=>k.startsWith('tr')).forEach(k=>{try{aCharts[k].destroy();}catch(e){}delete aCharts[k];});
  const days=trendDays,cat=document.getElementById('tr-cat').value,mf=document.getElementById('tr-type').value;
  const cut=days===9999?0:Date.now()-days*86400000;
  const txs=transactions.filter(t=>{
    const inPeriod=new Date(t.ts).getTime()>cut;
    const modeOk=!mf||(mf==='add'?(t.mode==='add'||t.type==='receive'):t.mode==='remove');
    if(!inPeriod||!modeOk)return false;
    if(cat){const inv=inventory.find(r=>r.item===t.item);return inv&&inv.category===cat;}
    return true;
  });
  const byItem={};txs.forEach(t=>{if(!byItem[t.item])byItem[t.item]={added:0,removed:0};if(t.mode==='add'||t.type==='receive')byItem[t.item].added+=t.qty;else byItem[t.item].removed+=t.qty;});
  const byReason={};txs.filter(t=>t.mode==='remove').forEach(t=>{const r=t.reasonLabel||'Unknown';byReason[r]=(byReason[r]||0)+t.qty;});
  const byCat={};txs.forEach(t=>{const inv=inventory.find(r=>r.item===t.item);const c=inv?inv.category:'Other';if(!byCat[c])byCat[c]={added:0,removed:0};if(t.mode==='add'||t.type==='receive')byCat[c].added+=t.qty;else byCat[c].removed+=t.qty;});
  const dailyN=Math.min(days===9999?60:days,60);const dailyMap={};
  for(let i=dailyN-1;i>=0;i--){const d=new Date(Date.now()-i*86400000);dailyMap[d.toISOString().slice(0,10)]={added:0,removed:0};}
  txs.forEach(t=>{const k=t.date||t.ts.slice(0,10);if(dailyMap[k]){if(t.mode==='add'||t.type==='receive')dailyMap[k].added+=t.qty;else dailyMap[k].removed+=t.qty;}});
  const dKeys=Object.keys(dailyMap);
  const totalAdded=txs.filter(t=>t.mode==='add'||t.type==='receive').reduce((s,t)=>s+t.qty,0);
  const totalRemoved=txs.filter(t=>t.mode==='remove').reduce((s,t)=>s+t.qty,0);
  const injections=txs.filter(t=>t.mode==='remove'&&getMedSub(t.item)==='Intravitreal').reduce((s,t)=>s+t.qty,0);
  const topItems=Object.entries(byItem).sort((a,b)=>(b[1].added+b[1].removed)-(a[1].added+a[1].removed)).slice(0,12);
  const clrs=['#1a5fb4','#0891b2','#059669','#b45309','#9333ea','#e11d48'];
  const bca=Object.keys(byCat);
  document.getElementById('trContent').innerHTML=`
  <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:9px;margin-bottom:13px">
    <div class="sc so"><div class="sl">Total Added</div><div class="sv co">${totalAdded}</div></div>
    <div class="sc sd"><div class="sl">Total Removed</div><div class="sv cd">${totalRemoved}</div></div>
    <div class="sc st"><div class="sl">Injections Given</div><div class="sv ct">${injections}</div><div class="sc-sub">Intravitreal removals</div></div>
    <div class="sc"><div class="sl">Transactions</div><div class="sv">${txs.length}</div></div>
  </div>
  <div style="display:grid;grid-template-columns:2fr 1fr;gap:13px;margin-bottom:13px">
    <div class="ac"><div class="act">Daily Activity — Last ${dailyN} days</div><div class="acs">Added (green) vs Removed (red)</div><div class="ach"><canvas id="trDaily"></canvas></div></div>
    <div class="ac"><div class="act">Removals by Reason</div><div class="acs">Why medications were removed</div>${!Object.keys(byReason).length?'<div class="empty">No removal data yet</div>':`<div style="max-height:195px;overflow-y:auto"><table class="at"><thead><tr><th>Reason</th><th>Units</th></tr></thead><tbody>${Object.entries(byReason).sort((a,b)=>b[1]-a[1]).map(([r,q])=>`<tr><td>${r}</td><td><strong>${q}</strong></td></tr>`).join('')}</tbody></table></div>`}</div>
  </div>
  <div style="display:grid;grid-template-columns:2fr 1fr;gap:13px;margin-bottom:13px">
    <div class="ac"><div class="act">Top Items by Activity</div><div class="acs">Most used/restocked in period</div><div class="ach" style="height:240px"><canvas id="trItems"></canvas></div></div>
    <div class="ac"><div class="act">Activity by Category</div><div class="acs">Volume breakdown</div><div class="ach"><canvas id="trCat"></canvas></div></div>
  </div>
  <div class="ac"><div class="act">Full Medication Usage Table</div><div class="acs">All items with activity — from transaction log only</div>
  <div style="max-height:260px;overflow-y:auto"><table class="at"><thead><tr><th>Item</th><th>Type</th><th>Category</th><th>Added</th><th>Removed</th><th>Net Change</th></tr></thead><tbody>
  ${Object.entries(byItem).sort((a,b)=>(b[1].added+b[1].removed)-(a[1].added+a[1].removed)).map(([name,vv])=>{const inv=inventory.find(r=>r.item===name);const sub=getMedSub(name);const net=vv.added-vv.removed;return`<tr><td>${name}</td><td style="font-size:11px;color:var(--text3)">${sub}</td><td><span class="badge cat-${inv?inv.category:'Other'}">${inv?inv.category:'—'}</span></td><td style="color:var(--okm);font-weight:600">+${vv.added}</td><td style="color:var(--danger);font-weight:600">−${vv.removed}</td><td style="font-weight:700;color:${net>=0?'var(--okm)':'var(--danger)'}">${net>=0?'+':''}${net}</td></tr>`;}).join('')||'<tr><td colspan="6" style="padding:14px;text-align:center;color:var(--text3)">No transaction data. Log additions and removals to see trends.</td></tr>'}
  </tbody></table></div></div>`;
  if(dKeys.length)aCharts.trDaily=new Chart(document.getElementById('trDaily'),{type:'bar',data:{labels:dKeys.map(k=>{const d=new Date(k);return d.toLocaleDateString('en-US',{month:'short',day:'numeric'});}),datasets:[{label:'Added',data:Object.values(dailyMap).map(d=>d.added),backgroundColor:'rgba(5,150,105,.7)',borderRadius:3},{label:'Removed',data:Object.values(dailyMap).map(d=>d.removed),backgroundColor:'rgba(185,28,28,.7)',borderRadius:3}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{font:{size:11}}}},scales:{x:{ticks:{font:{size:9},maxRotation:45}},y:{ticks:{font:{size:10}}}}}});
  if(topItems.length)aCharts.trItems=new Chart(document.getElementById('trItems'),{type:'bar',data:{labels:topItems.map(([n])=>n.length>20?n.substring(0,20)+'…':n),datasets:[{label:'Added',data:topItems.map(([,v])=>v.added),backgroundColor:'rgba(5,150,105,.7)',borderRadius:3},{label:'Removed',data:topItems.map(([,v])=>v.removed),backgroundColor:'rgba(185,28,28,.7)',borderRadius:3}]},options:{responsive:true,maintainAspectRatio:false,indexAxis:'y',plugins:{legend:{labels:{font:{size:10}}}},scales:{x:{ticks:{font:{size:10}}},y:{ticks:{font:{size:9}}}}}});
  if(bca.length)aCharts.trCat=new Chart(document.getElementById('trCat'),{type:'doughnut',data:{labels:bca,datasets:[{data:bca.map(c=>byCat[c].added+byCat[c].removed),backgroundColor:clrs,borderWidth:2,borderColor:'#fff'}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{position:'right',labels:{font:{size:10},padding:5}}}}});
}
function switchTR(d,el){trendDays=d;document.querySelectorAll('#trPeriodTabs .pt').forEach(t=>t.classList.remove('active'));el.classList.add('active');renderTrends();}

function renderSavings(){
  const savings=[
    {t:'<strong>Avastin</strong> — Compounded bevacizumab ~$60/dose vs Lucentis/Eylea at $1,850–$2,100 for appropriate AMD patients.',v:'~$1,800+/dose',gpo:false},
    {t:'<strong>Henry Schein Connect GPO</strong> — Reduces supply costs 12–20% on gloves, drapes, and consumables.',v:'12–20%',gpo:true},
    {t:'<strong>Generic Glaucoma Drops</strong> — Latanoprost, Timolol, Brimonidine, Dorzolamide generics at 40–70% savings.',v:'40–70%',gpo:false},
    {t:'<strong>Eylea HD extended dosing</strong> — Fewer injections per year reduces total annual treatment costs.',v:'Fewer visits',gpo:false},
    {t:'<strong>AMD/Concordance GPO</strong> — Alternative distributors for ophthalmic-specific supplies.',v:'10–15%',gpo:true},
    {t:'<strong>Ozurdex vs compounded Kenalog</strong> — Triamcinolone ~$35/vial vs Ozurdex ~$1,200/implant for select cases.',v:'~$1,165/tx',gpo:false},
    {t:'<strong>Multi-lot bulk purchasing</strong> — Negotiate volume discounts on Avastin, Eylea PFS, Cefazolin via Besse/Pine Pharma.',v:'Volume discount',gpo:false},
    {t:'<strong>Natacyn 1%</strong> — Only FDA-approved antifungal eye drop at ~$320. Monitor expiry to avoid waste.',v:'Waste reduction',gpo:false},
  ];
  document.getElementById('savContent').innerHTML=`<div class="ac"><div class="act" style="font-size:14px;margin-bottom:10px">Savings Opportunities — GPO &amp; Purchasing</div>${savings.map(s=>`<div class="sav-item"><div style="flex:1">${s.t}</div><div style="display:flex;flex-direction:column;align-items:flex-end;gap:2px"><span class="sav-v">${s.v}</span>${s.gpo?'<span class="gpo">GPO</span>':''}</div></div>`).join('')}</div>`;
}
