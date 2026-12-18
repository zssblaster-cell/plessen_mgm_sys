// Plessen Management System — Inventory: Transaction log and change log panels, CSV exports
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

function renderHistPanel(){
  const modeEl=document.getElementById('hist-mode');
  const daysEl=document.getElementById('hist-days');
  const mode=modeEl?modeEl.value||'':'';
  const days=parseInt(daysEl?daysEl.value||'9999':'9999')||9999;
  const cut=Date.now()-days*86400000;
  const list=(window.transactions||transactions).filter(t=>new Date(t.ts).getTime()>cut&&(!mode||t.mode===mode)).slice(0,200);
  const body=document.getElementById('histBody');if(!body)return;
  if(!list.length){body.innerHTML='<tr><td colspan="9" style="padding:16px;text-align:center;color:var(--text3);font-size:13px">No transactions in this period</td></tr>';return;}
  body.innerHTML=list.map(t=>{
    const isAdd=t.mode==='add'||t.type==='receive';
    const d=new Date(t.ts);
    const ts=d.toLocaleDateString('en-US',{month:'short',day:'numeric'})+' '+d.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});
    return '<tr><td><span class="'+(isAdd?'tx-add':'tx-remove')+'">'+(isAdd?'+ Add':'− Remove')+'</span></td>'
      +'<td><strong>'+t.item+'</strong></td>'
      +'<td style="font-weight:700;color:'+(isAdd?'var(--okm)':'var(--danger)')+'">'+( isAdd?'+':'-')+t.qty+' '+(t.unit||'')+'</td>'
      +'<td style="font-family:monospace;font-size:11px">'+(t.lot||'—')+'</td>'
      +'<td style="font-size:11px">'+(t.expiry||'—')+'</td>'
      +'<td style="font-size:11px;color:var(--text2)">'+(t.reasonLabel||'—')+'</td>'
      +'<td style="font-size:11px;color:var(--text3)">'+(t.by||'—')+'</td>'
      +'<td style="font-size:11px;color:var(--text3)">'+ts+'</td>'
      +(canUndoTx(t)
        ? '<td><button class="btn btn-s btn-xs" style="background:var(--warn-bg);color:var(--warn);border:1px solid var(--warn);white-space:nowrap" onclick="undoTransaction('+JSON.stringify(t.id)+')">↩ Undo</button></td>'
        : t.reversed
          ? '<td><span style="font-size:10px;font-weight:600;color:var(--text3);background:var(--surface2);padding:2px 6px;border-radius:8px">REVERSED</span></td>'
          : '<td></td>')
      +'</tr>';
  }).join('');
}
function clFilt(type,el){clf=type;document.querySelectorAll('.clfb').forEach(f=>f.classList.remove('active'));el.classList.add('active');renderChangelog();}
function renderChangelog(){
  const df=document.getElementById('cl-date-filter').value;
  let cutoff=0;
  if(df==='today'){const t=new Date();t.setHours(0,0,0,0);cutoff=t.getTime();}
  else if(df!=='9999')cutoff=Date.now()-parseInt(df)*86400000;
  let entries=(window.changeLog||changeLog).filter(l=>!cutoff||new Date(l.ts).getTime()>=cutoff);
  if(clf!=='all')entries=entries.filter(l=>l.type===clf);
  const body=document.getElementById('clBody');
  if(!entries.length){body.innerHTML='<div class="empty">No changes in selected period.</div>';return;}
  const ico={add:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',edit:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',qty:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 6 13.5 15.5 8.5 10.5 1 18"/></svg>',del:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>'};
  const lbl={add:'Added',edit:'Edited',qty:'Qty Updated',del:'Deleted'};
  body.innerHTML=entries.map(l=>{const d=new Date(l.ts);const ts=d.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})+' '+d.toLocaleTimeString('en-US',{hour:'2-digit',minute:'2-digit'});return`<div class="cl-e"><div class="cl-ic ${l.type}">${ico[l.type]||ico.edit}</div><div style="flex:1"><div style="font-size:13px;font-weight:600">${l.item||'Unknown'}</div><div style="font-size:11px;color:var(--text3)">${lbl[l.type]||l.type} · ${ts}${l.by?' · '+l.by:''}</div>${l.detail?`<div style="font-size:12px;color:var(--text2);margin-top:2px;background:var(--bg);padding:3px 8px;border-radius:4px">${l.detail}</div>`:''}</div></div>`;}).join('');}


// ═══ EXPORT ═══
function exportCSV(){const h=['Status','SKU','Item','Qty','Price','Category','Vendor','Expiry','Lot','Multi-Lot','Notes'];const rows=filtered.map(r=>[r.reorder,(getSkus(r)||[]).join('|'),r.item,calcTotal(r),r.price,r.category,r.vendor,r.expiry||'',r.lot||'','Yes',r.notes||''].map(v=>`"${String(v||'').replace(/"/g,'""')}"`));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([[h,...rows].map(r=>r.join(',')).join('\n')],{type:'text/csv'}));a.download=`plessen_inventory_${new Date().toISOString().slice(0,10)}.csv`;a.click();showToast('Exported','success');}
function exportTx(){const h=['Mode','Reason','Item','Qty','Unit','Lot','By','Date','Notes'];const rows=transactions.map(t=>[t.mode||'',t.reasonLabel||'',t.item,t.qty,t.unit||'',t.lot||'',t.by||'',t.date||'',t.notes||''].map(v=>`"${String(v).replace(/"/g,'""')}"`));const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([[h,...rows].map(r=>r.join(',')).join('\n')],{type:'text/csv'}));a.download=`plessen_transactions_${new Date().toISOString().slice(0,10)}.csv`;a.click();showToast('Exported','success');}
