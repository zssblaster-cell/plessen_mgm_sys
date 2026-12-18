// Plessen Management System — Inventory: Item table: filters, sorting, paging, selection and batch actions, inactive items
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

function expInline(exp){if(!exp)return'';const d=daysLeft(exp);if(d<0)return'<span class="eexp">EXPIRED</span>';if(d<=14)return`<span class="eurg">${d}d</span>`;if(d<=60)return`<span class="esoon">${d}d</span>`;return`<span class="eok">${exp}</span>`;}
function lotCls(exp){if(!exp)return'';const d=daysLeft(exp);if(d<0)return'exp-c';if(d<=14)return'urg-c';if(d<=60)return'warn-c';return'fefo-c';}

// ═══ FILTER & TABLE ═══
function applyFilters(){
  const q=document.getElementById('searchInput').value.toLowerCase();
  const cat=document.getElementById('fCat').value;
  const st=document.getElementById('fStatus').value;
  const vv=document.getElementById('fVendor').value;
  perPage=parseInt(document.getElementById('perPage').value);
  const onInactiveTab=document.getElementById('inv-tab-inactive')?.classList.contains('active');
  filtered=inventory.filter(r=>{
    if(!r.item||!r.item.trim())return false;
    // Inactive items only shown in the inactive tab
    if(onInactiveTab){if(!r.inactive)return false;}
    else{if(r.inactive)return false;}
    const mq=!q||r.item.toLowerCase().includes(q)||(r.sku||'').toLowerCase().includes(q)||(r.vendor||'').toLowerCase().includes(q)||(r.notes||'').toLowerCase().includes(q);
    return mq&&(!cat||r.category===cat)&&(!st||r.reorder===st)&&(!vv||r.vendor===vv);
  });
  filtered.sort((a,b)=>{
    let va=a[sortCol]||'',vb=b[sortCol]||'';
    if(sortCol==='quantity'||sortCol==='price'){va=parseFloat(va)||0;vb=parseFloat(vb)||0;}
    else{va=String(va).toLowerCase();vb=String(vb).toLowerCase();}
    return va<vb?-sortDir:va>vb?sortDir:0;
  });
  currentPage=1;renderTable();updateBadges();updateInactiveBadge();
}
function renderTable(){
  const total=filtered.length,pages=Math.ceil(total/perPage)||1;
  const start=(currentPage-1)*perPage,end=Math.min(start+perPage,total),page=filtered.slice(start,end);
  document.getElementById('tableInfo').textContent=`Showing ${start+1}–${end} of ${total} items`;
  const body=document.getElementById('tBody');body.innerHTML='';
  if(!page.length){body.innerHTML='<tr><td colspan="9"><div class="empty">No items match.</div></td></tr>';renderPg(pages);syncCbAll();return;}
  page.forEach(r=>{
    const reorder=r.reorder==='REORDER';const sel=selectedIds.has(r.id);
    const tq=calcTotal(r);const ee=getEarliestExp(r);
    const expCls=ee?(()=>{const d=daysLeft(ee);return d<0?' ee':d<=14?' eu':d<=60?' es':''})():'';
    const skuArr=getSkus(r);const sku=skuArr.length?'<span class="sku" title="'+skuArr.join(', ')+'">'+skuArr[0].substring(0,13)+(skuArr[0].length>13?'…':'')+(skuArr.length>1?' +'+( skuArr.length-1):'')+' </span>':'<span style="color:var(--text3)">—</span>';
    const cat=r.category?`<span class="badge cat-${r.category}">${r.category}</span>`:'—';
    const pi=formatPrice(r);
    let nm=r.item;
    if(ee)nm+=`<br>${expInline(ee)}`;
    else if(r.expiry)nm+=`<br>${expInline(r.expiry)}`;
    if(r.notes)nm+=`<br><small style="color:var(--text3);font-weight:400">${r.notes}</small>`;
    // Show distinct lot vendors in item name cell
    const lotVendors=[...new Set((r.lotDetails||[]).map(l=>l.vendor).filter(Boolean))];
    if(lotVendors.length)nm+=`<br><small style="color:var(--text3);font-weight:400">📦 ${lotVendors.join(', ')}</small>`;
    const _fefo=r.lotDetails&&r.lotDetails.length?getFefo(r.lotDetails):null;
    let qtyCell=`<div style="min-width:70px"><strong style="font-size:14px">${tq}</strong>${_fefo?`<br><span class="fefo-badge">USE: ${_fefo.lot||'?'}</span>`:''}</div>`;
    const ldLen=r.lotDetails?r.lotDetails.length:0;const toggleBtn=`<button class="lot-toggle" id="lt-${r.id}" onclick="event.stopPropagation();toggleLots(${r.id})"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" style="width:10px;height:10px"><polyline points="9 18 15 12 9 6"/></svg>${ldLen>0?ldLen+' lot'+(ldLen!==1?'s':''):'Lots'}</button>`;
    const tr=document.createElement('tr');
    tr.className=`${reorder?'rr':''}${expCls}${sel?' sel':''}`;tr.id=`row-${r.id}`;
    tr.innerHTML=`<td><input type="checkbox" class="cb" ${sel?'checked':''} onchange="toggleSel(${r.id},this.checked)"></td>
      <td><span class="badge ${reorder?'bre':'bok'}">${reorder?'⚠ Reorder':'✓ OK'}</span></td>
      <td class="hm">${sku}</td>
      <td style="padding:0;display:flex;align-items:stretch">${r.image?`<img src="${r.image}" style="width:auto;max-width:60px;min-height:100%;height:100%;object-fit:contain;flex-shrink:0;background:transparent;display:block;align-self:stretch">`:''}
        <div style="padding:8px 10px;flex:1;min-width:0;cursor:pointer" onclick="openItemModal(${r.id})" title="Click to edit"><span class="iname" style="text-decoration:underline dotted;text-underline-offset:3px">${nm}</span>${toggleBtn?'<br>'+toggleBtn:''}</div></td>
      <td>${qtyCell}</td><td class="hm">${pi}</td><td class="hm">${cat}</td>
      <td class="hm" style="color:var(--text2)">${r.vendor||'—'}</td>
      <td><div class="abts">
        <button class="ib e" onclick="openItemModal(${r.id})" title="Edit"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg></button>
        <button class="ib d" onclick="openDelModal(${r.id})" title="Delete"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg></button><button class="ib" onclick="toggleInactive(${r.id})" title="${r.inactive?'Restore to active':'Mark inactive'}" style="${r.inactive?'color:var(--ok-mid)':'color:var(--text3)'}">${r.inactive?'↩':'⏸'}</button>
      </div></td>`;
    body.appendChild(tr);
    // All items have lot tracking - always create sub-row
    {const sub=document.createElement('tr');sub.className='lot-sub-row';sub.id=`lsub-${r.id}`;sub.style.display='none';sub.innerHTML=`<td colspan="9"><div class="lot-panel" id="lpanel-${r.id}"></div></td>`;body.appendChild(sub);}
  });
  renderPg(pages);syncCbAll();
}


// ═══ PAGINATION & SORT ═══
function renderPg(pages){const bar=document.getElementById('pgBar');if(pages<=1){bar.innerHTML='';return;}let h=`<span class="pg-i">Page ${currentPage} of ${pages}</span><div class="pgb"><button class="pb" onclick="goPage(${currentPage-1})" ${currentPage===1?'disabled':''}>‹</button>`;for(let i=1;i<=pages;i++){if(pages>8&&Math.abs(i-currentPage)>2&&i!==1&&i!==pages){if(i===currentPage-3||i===currentPage+3)h+='<button class="pb" disabled>…</button>';continue;}h+=`<button class="pb ${i===currentPage?'active':''}" onclick="goPage(${i})">${i}</button>`;}h+=`<button class="pb" onclick="goPage(${currentPage+1})" ${currentPage===pages?'disabled':''}>›</button></div>`;bar.innerHTML=h;}
function goPage(p){const pg=Math.ceil(filtered.length/perPage)||1;currentPage=Math.max(1,Math.min(p,pg));renderTable();window.scrollTo(0,0);}
function thSort(col){if(sortCol===col)sortDir*=-1;else{sortCol=col;sortDir=1;}applyFilters();}
function applySortSel(){const[col,dir]=document.getElementById('sortSel').value.split('|');sortCol=col;sortDir=parseInt(dir);applyFilters();}
function syncCbAll(){const s=(currentPage-1)*perPage,pg=filtered.slice(s,s+perPage),cb=document.getElementById('cbAll');if(!cb)return;cb.checked=pg.length>0&&pg.every(r=>selectedIds.has(r.id));cb.indeterminate=!cb.checked&&pg.some(r=>selectedIds.has(r.id));}


// ═══ SELECTION ═══
function toggleSel(id,c){c?selectedIds.add(id):selectedIds.delete(id);updBB();syncCbAll();}
function toggleAll(c){const s=(currentPage-1)*perPage;filtered.slice(s,s+perPage).forEach(r=>c?selectedIds.add(r.id):selectedIds.delete(r.id));updBB();renderTable();}
function updBB(){const n=selectedIds.size;document.getElementById('batchCnt').textContent=`${n} item${n!==1?'s':''} selected`;document.getElementById('batchBar').style.display=n>0?'flex':'none';}
function clearSel(){selectedIds.clear();updBB();renderTable();}
function batchCatFn(){const c=document.getElementById('batchCatSel').value;if(!c){showToast('Select category','warning');return;}selectedIds.forEach(id=>{const idx=inventory.findIndex(r=>r.id===id);if(idx>-1){logChange('edit',inventory[idx].item,`Category→${c}`);inventory[idx].category=c;}});saveAll();clearSel();applyFilters();showToast(`Category→${c}`,'success');}
function batchStatusFn(){const s=document.getElementById('batchStSel').value;if(!s){showToast('Select status','warning');return;}selectedIds.forEach(id=>{const idx=inventory.findIndex(r=>r.id===id);if(idx>-1){logChange('edit',inventory[idx].item,`Status→${s}`);inventory[idx].reorder=s;}});saveAll();clearSel();applyFilters();showToast('Status updated','success');}
function batchDelFn(){if(!selectedIds.size)return;document.getElementById('bDelCnt').textContent=`${selectedIds.size} item${selectedIds.size!==1?'s':''}`;document.getElementById('bDelModal').classList.add('open');}
function confirmBDel(){selectedIds.forEach(id=>{const r=inventory.find(x=>x.id===id);if(r)logChange('del',r.item,'Batch deleted');});inventory=inventory.filter(r=>!selectedIds.has(r.id));saveAll();selectedIds.clear();document.getElementById('bDelModal').classList.remove('open');applyFilters();showToast('Deleted','error');}
function updQty(id,val){
  const idx=inventory.findIndex(x=>x.id===id);
  if(idx>-1){const old=inventory[idx].quantity;inventory[idx].quantity=parseFloat(val)||0;
    if(parseFloat(val)===0)inventory[idx].reorder='REORDER';
    logChange('qty',inventory[idx].item,'Qty:'+old+'→'+val);saveAll();updateBadges();showToast('Qty updated','success');}
}


// ═══ INACTIVE ITEMS ═══
function toggleInactive(id){
  const r=inventory.find(x=>x.id===id);
  if(!r)return;
  r.inactive=!r.inactive;
  logChange('edit',r.item,(r.inactive?'Marked inactive':'Restored to active'));
  saveAll();applyFilters();
  showToast(r.item+(r.inactive?' marked inactive':' restored to active'),
            r.inactive?'warn':'ok');
}

function renderInactiveTab(){
  const body=document.getElementById('inactiveBody');
  if(!body)return;
  const inactive=inventory.filter(r=>r.inactive&&r.item&&r.item.trim());
  if(!inactive.length){
    body.innerHTML='<tr><td colspan="5" style="padding:24px;text-align:center;color:var(--text3);font-size:13px">No inactive items</td></tr>';
    return;
  }
  body.innerHTML=inactive.map(r=>`<tr style="opacity:.7">
    <td><strong>${r.item}</strong>${r.notes?'<br><small style="color:var(--text3)">'+r.notes+'</small>':''}</td>
    <td style="font-size:12px">${r.category||'—'}</td>
    <td style="font-size:13px;font-weight:700">${calcTotal(r)||0}</td>
    <td style="font-size:12px">${r.vendor||'—'}</td>
    <td><button class="act-btn" title="Restore to active" onclick="toggleInactive(${r.id});renderInactiveTab();updateInactiveBadge()" style="color:var(--ok-mid);border-color:var(--ok-mid)">↩ Restore</button></td>
  </tr>`).join('');
}

function updateInactiveBadge(){
  const cnt=inventory.filter(r=>r.inactive).length;
  const el=document.getElementById('inactive-count');
  if(el)el.textContent=cnt;
}
