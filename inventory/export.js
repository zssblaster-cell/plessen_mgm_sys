// Plessen Management System — Inventory: Excel export of the Analytics lists
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

function loadXlsx(){
  if(window.XLSX) return Promise.resolve(window.XLSX);
  if(loadXlsx._p) return loadXlsx._p;
  loadXlsx._p=new Promise((res,rej)=>{
    const sc=document.createElement('script');sc.src=XLSX_SRC;
    sc.onload=()=>window.XLSX?res(window.XLSX):rej(new Error('The Excel library did not load'));
    sc.onerror=()=>{loadXlsx._p=null;rej(new Error('Could not load the Excel library — check the connection and try again'));};
    document.head.appendChild(sc);
  });
  return loadXlsx._p;
}
function restockStatus(r){const tq=calcTotal(r);return tq===0?'Out of stock':tq<=2?'Low':(r.par&&tq<=parseFloat(r.par))?'Below PAR':'Flagged';}
function numOrBlank(v){const n=parseFloat(v);return isNaN(n)?'':n;}
function analyticsExportData(kind){
  if(kind==='restock'){
    renderRestock();
    const tab={out:'Out of Stock',low:'Low Stock',par:'Below PAR'}[rsFilter]||'Needs Restock';
    return {title:tab,money:[7],header:['Item','SKU','Category','Vendor','On Hand','PAR','Status','Unit Price'],
      rows:_rsShown.map(r=>[r.item,(getSkus(r)||[]).join(', '),r.category||'',r.vendor||'',calcTotal(r),numOrBlank(r.par),restockStatus(r),numOrBlank(r.price)])};
  }
  if(kind==='expiring'){
    renderExpiring();
    return {title:exDays>=9999?'Expiring (all)':'Expiring within '+exDays+' days',money:[],
      header:['Status','Item','Category','Lot','Expiry','Days Left','Qty'],
      rows:_exShown.map(e=>{const d=daysLeft(e.expiry);return[d<0?'Expired':d<=14?'Urgent':d<=60?'Soon':'OK',e.item,e.category||'',e.lot,e.expiry,d,numOrBlank(e.qty)];})};
  }
  renderOverview();
  return {title:'Item Prices and Value',money:[2,4],header:['Item','Category','Unit Price','Qty','Total Value'],
    rows:_ovRows.map(r=>[r.item,r.category||'',Number(r.price)||0,calcTotal(r),Math.round(r.tv*100)/100])};
}
async function exportAnalytics(kind){
  const d=analyticsExportData(kind);
  if(!d.rows.length){showToast('Nothing to export in this list','warning');return;}
  let X;try{X=await loadXlsx();}catch(e){showToast(e.message,'error');return;}
  const ws=X.utils.aoa_to_sheet([d.header,...d.rows]);
  ws['!cols']=d.header.map((h,i)=>({wch:Math.min(50,Math.max(h.length,...d.rows.map(r=>String(r[i]??'').length))+2)}));
  ws['!autofilter']={ref:X.utils.encode_range({s:{c:0,r:0},e:{c:d.header.length-1,r:d.rows.length}})};
  d.money.forEach(c=>{for(let r=1;r<=d.rows.length;r++){const cell=ws[X.utils.encode_cell({c,r})];if(cell&&typeof cell.v==='number')cell.z='$#,##0.00';}});
  const wb=X.utils.book_new();
  X.utils.book_append_sheet(wb,ws,d.title.replace(/[\\/?*\[\]:]/g,'').slice(0,31));
  const fname=['Inventory',window._invLoc||'',d.title.replace(/[^A-Za-z0-9]+/g,'-').replace(/^-|-$/g,''),new Date().toLocaleDateString('en-CA')].filter(Boolean).join('-')+'.xlsx';
  X.writeFile(wb,fname);
  showToast('Exported '+d.rows.length+' row'+(d.rows.length!==1?'s':''),'success');
}
