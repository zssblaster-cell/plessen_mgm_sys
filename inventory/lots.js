// Plessen Management System — Inventory: Lots panel and lot editing
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).



// ═══ LOT PANEL ═══
function toggleLots(id){const btn=document.getElementById(`lt-${id}`),sub=document.getElementById(`lsub-${id}`),panel=document.getElementById(`lpanel-${id}`);const open=btn.classList.toggle('open');sub.style.display=open?'':'none';if(open)renderLotPanel(id,panel);}
function renderLotPanel(id,panel){
  const r=inventory.find(x=>x.id===id);if(!r)return;
  const lots=(r.lotDetails||[]).map((l,i)=>({...l,_i:i})).sort((a,b)=>(!a.expiry&&!b.expiry)?0:!a.expiry?1:!b.expiry?-1:new Date(a.expiry)-new Date(b.expiry));
  const fefo=getFefo(r.lotDetails||[]);const tq=calcTotal(r);
  let h=`<div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:9px;flex-wrap:wrap;gap:6px">
    <div style="font-size:12px;font-weight:700;color:var(--navy)">${r.item} — <strong>${tq}</strong> total, ${lots.length} lot${lots.length!==1?'s':''}</div>
    <div style="display:flex;gap:5px">
      <button class="recv-btn" onclick="openLotModal(${id},null)"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>Receive New Lot</button>
      <button class="btn btn-ok btn-xs" onclick="openTxModal()">Add Stock</button>
      <button class="btn btn-d btn-xs" onclick="openTxModal()">Remove</button>
    </div></div>`;
  if(!lots.length){h+='<div style="padding:12px;text-align:center;color:var(--text3);font-size:12px">No lots yet. Click "Receive New Lot".</div>';}
  else{
    h+=`<div style="font-size:11px;color:var(--text3);margin-bottom:6px">Sorted FEFO — use highlighted lot first</div><div class="lot-grid">`;
    lots.forEach(lot=>{
      const isFEFO=fefo&&fefo.lot===lot.lot&&(parseFloat(lot.qty)||0)>0;
      const d=lot.expiry?daysLeft(lot.expiry):null;const cls=isFEFO&&!lot.expiry?'fefo-c':lotCls(lot.expiry);
      const isLow=(parseFloat(lot.qty)||0)<=1&&(parseFloat(lot.qty)||0)>0;
      h+=`<div class="lot-card ${cls}">
        <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:6px;flex-wrap:wrap;gap:3px">
          <div style="display:flex;gap:3px;flex-wrap:wrap">${isFEFO?'<span class="fefo-badge">USE NEXT</span>':''}${d!==null&&d<0?'<span class="lot-urg-b">EXPIRED</span>':d!==null&&d<=14?'<span class="lot-urg-b">⚠ URGENT</span>':d!==null&&d<=60?'<span class="lot-warn-b">SOON</span>':''}${isLow?'<span class="lot-warn-b">LOW</span>':''}</div>
          <div style="display:flex;gap:3px"><button class="btn btn-s btn-xs" onclick="openLotModal(${id},${lot._i})">Edit</button><button class="btn btn-d btn-xs" onclick="deleteLot(${id},${lot._i})">✕</button></div>
        </div>
        <div class="lot-field"><label>Lot #</label><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap"><span style="font-family:monospace;font-size:13px;font-weight:700;color:var(--navy)">${lot.lot||'—'}</span>${lot.vendor?`<span style="font-size:11px;font-weight:600;color:var(--text3);background:var(--surface2);padding:1px 6px;border-radius:10px;border:1px solid var(--border)">${lot.vendor}</span>`:''}</div></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <div class="lot-field"><label>Quantity</label><input class="lot-input" type="number" value="${lot.qty||0}" min="0" style="font-weight:700;font-size:14px" onchange="updLotQty(${id},${lot._i},this.value)" onclick="this.select()"></div>
          <div class="lot-field"><label>Expiry${lot.expiry?' '+expInline(lot.expiry):''}</label><input class="lot-input" type="date" value="${lot.expiry||''}" onchange="updLotField(${id},${lot._i},'expiry',this.value)"></div>
          <div class="lot-field"><label>Received</label><input class="lot-input" type="date" value="${lot.received||''}" onchange="updLotField(${id},${lot._i},'received',this.value)"></div>
          <div class="lot-field"><label>Price ($)</label><input class="lot-input" type="number" value="${lot.price||''}" step="0.01" onchange="updLotField(${id},${lot._i},'price',this.value)"></div>
        </div>
        <div class="lot-field" style="margin-top:5px"><label>Vendor</label><input class="lot-input" type="text" value="${lot.vendor||''}" placeholder="Supplier" onchange="updLotField(${id},${lot._i},'vendor',this.value)"></div>
        <div class="lot-field"><label>Notes</label><input class="lot-input" type="text" value="${lot.notes||''}" placeholder="Notes…" onchange="updLotField(${id},${lot._i},'notes',this.value)"></div>
        ${d!==null&&d>=0?`<div style="margin-top:4px;font-size:11px;font-weight:600;color:${d<=14?'var(--danger)':d<=60?'var(--warn)':'var(--text3)'}">Expires in ${d} days</div>`:''}
      </div>`;
    });h+='</div>';}
  panel.innerHTML=h;
}
function updLotQty(iid,li,val){const r=inventory.find(x=>x.id===iid);if(!r||!r.lotDetails)return;const old=(r.lotDetails[li]&&r.lotDetails[li].qty)||0;r.lotDetails[li].qty=parseFloat(val)||0;syncTotal(r);logChange('qty',r.item,`Lot ${r.lotDetails[li].lot||li}: ${old}→${val}`);saveAll();updateBadges();rerenderRow(iid);renderLotPanel(iid,document.getElementById(`lpanel-${iid}`));}
function updLotField(iid,li,field,val){const r=inventory.find(x=>x.id===iid);if(!r||!r.lotDetails)return;r.lotDetails[li][field]=field==='price'?parseFloat(val)||0:val;if(field==='expiry')logChange('edit',r.item,`Lot ${r.lotDetails[li].lot}: expiry→${val||'none'}`);saveAll();if(field==='expiry'){updateBadges();rerenderRow(iid);renderLotPanel(iid,document.getElementById(`lpanel-${iid}`));}if(field==='price')updateBadges();}
function deleteLot(iid,li){const r=inventory.find(x=>x.id===iid);if(!r||!r.lotDetails)return;if(!confirm('Delete lot "'+(r.lotDetails[li]&&r.lotDetails[li].lot||'#'+(li+1))+'"?'))return;logChange('del',r.item,`Lot removed: ${r.lotDetails[li].lot||'?'}`);r.lotDetails.splice(li,1);syncTotal(r);saveAll();rerenderRow(iid);renderLotPanel(iid,document.getElementById(`lpanel-${iid}`));showToast('Lot deleted','error');}
function rerenderRow(iid){const r=inventory.find(x=>x.id===iid);if(!r)return;const row=document.getElementById(`row-${iid}`);if(!row)return;const tq=calcTotal(r),cells=row.querySelectorAll('td');if(cells[4]){const fefo=r.lots&&r.lots.length?getFefo(r.lots):null;cells[4].innerHTML=`<div style="min-width:70px"><strong style="font-size:14px">${tq}</strong>${fefo?`<br><span class="fefo-badge">USE: ${fefo.lot||'?'}</span>`:''}</div>`;}if(cells[1]){const ro=r.reorder==='REORDER';cells[1].innerHTML=`<span class="badge ${ro?'bre':'bok'}">${ro?'⚠ Reorder':'✓ OK'}</span>`;}updateBadges();}


// ═══ LOT MODAL ═══
function openLotModal(iid,li){editLotItemId=iid;editLotIdx=li;const r=inventory.find(x=>x.id===iid);document.getElementById('lot-item-name').textContent=r?r.item:'';document.getElementById('lotModalTitle').textContent=li===null?'Receive New Lot':'Edit Lot';if(li!==null&&r.lotDetails&&r.lotDetails[li]){const l=r.lotDetails[li];['lot','qty','expiry','received','vendor','price','notes'].forEach(f=>{const el=document.getElementById('l-'+f);if(el)el.value=l[f]||'';});}else{['l-lot','l-qty','l-expiry','l-vendor','l-price','l-notes'].forEach(x=>document.getElementById(x).value='');document.getElementById('l-received').value=new Date().toISOString().slice(0,10);}document.getElementById('lotModal').classList.add('open');setTimeout(()=>document.getElementById('l-lot').focus(),80);}
function closeLotModal(){document.getElementById('lotModal').classList.remove('open');editLotItemId=null;editLotIdx=null;}
function saveLot(){const lot=document.getElementById('l-lot').value.trim();const qty=parseFloat(document.getElementById('l-qty').value)||0;if(!lot){showToast('Lot # required','error');return;}const r=inventory.find(x=>x.id===editLotItemId);if(!r)return;if(!r.lotDetails)r.lotDetails=[];const data={lot,qty,expiry:document.getElementById('l-expiry').value||'',received:document.getElementById('l-received').value||'',vendor:document.getElementById('l-vendor').value.trim(),price:parseFloat(document.getElementById('l-price').value)||0,notes:document.getElementById('l-notes').value.trim()};if(editLotIdx!==null){const old=r.lotDetails[editLotIdx]||{};const ch=[];if(old.qty!==qty)ch.push(`qty:${old.qty}→${qty}`);if((old.expiry||'')!==data.expiry)ch.push(`exp:${old.expiry||'none'}→${data.expiry||'none'}`);r.lotDetails[editLotIdx]=data;if(ch.length)logChange('edit',r.item,`Lot ${lot}: ${ch.join(', ')}`);showToast('Lot updated','success');}else{r.lotDetails.push(data);if(!r.lotNums)r.lotNums=[];if(data.lot&&!r.lotNums.includes(data.lot))r.lotNums.push(data.lot);logChange('add',r.item,`New lot: ${lot}, qty:${qty}${data.expiry?', exp:'+data.expiry:''}`);transactions.unshift({id:Date.now()+Math.random(),mode:'add',type:'receive',reasonLabel:'Lot received',item:r.item,qty,unit:'units',lot,by:'',date:data.received||new Date().toISOString().slice(0,10),notes:data.notes||'',ts:new Date().toISOString()});showToast('Lot added','success');}syncTotal(r);saveAll();closeLotModal();renderLotPanel(editLotItemId,document.getElementById(`lpanel-${editLotItemId}`));rerenderRow(editLotItemId);updateBadges();}
