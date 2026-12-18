// Plessen Management System — Inventory: Shared helpers: saving/loading, totals, SKU and item lookups, toasts, prices
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).



function escH(s){return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');}

// ═══ STORAGE ═══
function initInventory(){
  inventory=RAW.map((r,i)=>({
    ...r,id:i+1,notes:r.notes||'',expiry:r.expiry||'',
    skus:r.sku?[r.sku].filter(Boolean):[],
    lotNums:[],lotDetails:[],
    quantity:parseFloat(r.quantity)||0
  }));
  changeLog=[];transactions=[];saveAll();
}
// Local per-device cache, one per location (never mixes STX and STT data)
function lsKey(k){return k+'_'+(window._invLoc||'none');}
function saveAll(){
  try{
    if(!window._fbReady)return; // never cache a half-loaded or switching location
    localStorage.setItem(lsKey('pI8'),JSON.stringify(window.inventory));
    localStorage.setItem(lsKey('pL8'),JSON.stringify(window.changeLog));
    localStorage.setItem(lsKey('pT8'),JSON.stringify(window.transactions));
  }catch(e){}
  if(window.fbSaveDebounced)window.fbSaveDebounced();
}
function loadAll(){
  try{
    const i=localStorage.getItem(lsKey('pI8')),l=localStorage.getItem(lsKey('pL8')),t=localStorage.getItem(lsKey('pT8'));
    if(i){const d=JSON.parse(i);window.inventory.length=0;d.forEach(function(x){window.inventory.push(x);});}
    if(l){const d=JSON.parse(l);window.changeLog.length=0;d.forEach(function(x){window.changeLog.push(x);});}
    if(t){const d=JSON.parse(t);window.transactions.length=0;d.forEach(function(x){window.transactions.push(x);});}
    return!!i;
  }catch(e){}return false;
}
function logChange(type,item,detail=''){
  const by=getCurrentUserName?getCurrentUserName():'';
  changeLog.unshift({type,item,detail,by,ts:new Date().toISOString(),id:Date.now()+Math.random()});
  if(changeLog.length>2000)changeLog.pop();
  updateBadges();
  // Re-render changelog page live if it's open
  const clPage=document.getElementById('page-changelog');
  if(clPage&&clPage.classList.contains('active'))renderChangelog();
  // Write changelog to Firestore immediately (separate from debounced full save)
  if(window.fbSaveChangelog)window.fbSaveChangelog();
}

// Helper: get all SKUs for an item (array)
function getSkus(r){return Array.isArray(r.skus)?r.skus:(r.sku?[r.sku]:[]);}
// Helper: get lot nums list
function getLotNums(r){return Array.isArray(r.lotNums)?r.lotNums:[];}
// Helper: match item by sku or name
function findBySku(val){
  const v=val.trim().toLowerCase();if(!v)return[];
  return inventory.filter(r=>getSkus(r).some(s=>s.toLowerCase().includes(v)));
}
function findByName(val){
  const v=val.trim().toLowerCase();if(!v)return[];
  return inventory.filter(r=>r.item&&r.item.toLowerCase().includes(v));
}
function findItems(val){
  if(!val||val.trim().length<1)return[];
  const byS=findBySku(val),byN=findByName(val);
  const ids=new Set(byS.map(r=>r.id));
  return [...byS,...byN.filter(r=>!ids.has(r.id))].slice(0,12);
}


// ═══ LOT HELPERS ═══
function daysLeft(exp){if(!exp)return null;return Math.ceil((new Date(exp)-new Date())/86400000);}
function calcTotal(r){if(r.lotDetails&&r.lotDetails.length)return r.lotDetails.reduce((s,l)=>s+(parseFloat(l.qty)||0),0);return parseFloat(r.quantity)||0;}
function getEarliestExp(r){if(r.lotDetails&&r.lotDetails.length){const w=r.lotDetails.filter(l=>l.expiry).sort((a,b)=>new Date(a.expiry)-new Date(b.expiry));return w.length?w[0].expiry:null;}return r.expiry||null;}
function getFefo(lots){const v=lots.filter(l=>(parseFloat(l.qty)||0)>0&&l.expiry).sort((a,b)=>new Date(a.expiry)-new Date(b.expiry));return v.length?v[0]:(lots.find(l=>(parseFloat(l.qty)||0)>0)||null);}
function syncTotal(r){
  if(r.lotDetails&&r.lotDetails.length){
    const before=r.lotDetails.length;
    r.lotDetails=r.lotDetails.filter(l=>(parseFloat(l.qty)||0)>0);
    if(r.lotDetails.length!==before){
      const surviving=new Set(r.lotDetails.map(l=>l.lot));
      if(r.lotNums)r.lotNums=r.lotNums.filter(n=>surviving.has(n));
    }
  }
  r.quantity=calcTotal(r);
  // Auto-set reorder status based on PAR level
  const qty=parseFloat(r.quantity)||0;
  const par=parseFloat(r.par)||0;
  if(qty===0)r.reorder='REORDER';
  else if(par>0&&qty<=par)r.reorder='REORDER';
  else r.reorder='OK';
}


// ═══ TOAST ═══
function showToast(msg,type=''){const el=document.getElementById('toast');el.textContent=msg;el.className='toast show '+type;setTimeout(()=>el.classList.remove('show'),3200);}

function getCurrentUserName(){
  if(currentRole==='admin')return'Admin';
  if(currentTech)return currentTech.name;
  return'—';
}

// ═══ PRICE RANGE HELPERS ═══
function getItemPriceRange(r){
  // Collect prices from lots
  const lotPrices=(r.lotDetails||[]).map(l=>parseFloat(l.price)||0).filter(p=>p>0);
  const itemPrice=parseFloat(r.price)||0;
  const itemPriceLow=parseFloat(r.priceLow)||0;
  const itemPriceHigh=parseFloat(r.priceHigh)||0;

  // If lots have prices, derive from lots
  if(lotPrices.length>1){
    const lo=Math.min(...lotPrices),hi=Math.max(...lotPrices);
    if(lo!==hi)return{lo,hi,isRange:true};
    return{lo,hi:lo,isRange:false};
  }
  if(lotPrices.length===1)return{lo:lotPrices[0],hi:lotPrices[0],isRange:false};

  // Otherwise use item-level price(s)
  if(itemPriceLow>0&&itemPriceHigh>0&&itemPriceLow!==itemPriceHigh)
    return{lo:itemPriceLow,hi:itemPriceHigh,isRange:true};
  const p=itemPrice||itemPriceLow||itemPriceHigh;
  return{lo:p,hi:p,isRange:false};
}

function formatPrice(r){
  const {lo,hi,isRange}=getItemPriceRange(r);
  if(!lo&&!hi)return'—';
  if(isRange)return`{$${lo.toFixed(2)} — $${hi.toFixed(2)}}`;
  return`$${lo.toFixed(2)}`;
}
