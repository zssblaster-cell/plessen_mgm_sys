// Plessen Management System — Inventory: Page and tab navigation, badges, mobile nav and filter drawer
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).


// ═══ NAVIGATION ═══
function showPage(name){
  document.querySelectorAll('.page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.nt').forEach(t=>t.classList.remove('active'));
  const pageEl=document.getElementById('page-'+name);
  if(pageEl)pageEl.classList.add('active');
  // Match nav tab by onclick content rather than fragile index
  document.querySelectorAll('.nt').forEach(t=>{
    if(t.getAttribute('onclick')&&t.getAttribute('onclick').includes("'"+name+"'"))
      t.classList.add('active');
  });
  if(name==='analytics')doRefreshAnalytics();
  if(name==='changelog')renderChangelog();
  // Auto-focus scanner when on inventory page
  if(name==='inventory'){
    setTimeout(()=>{
      const sl=document.getElementById('scanLive');
      if(sl&&!document.querySelector('.modal-wrap.open,.modal-overlay.open,[class*="Modal"][style*="flex"]'))
        sl.focus();
    },100);
  }
  // Sync mobile bottom nav
  ['inventory','analytics','changelog'].forEach(p=>{
    const btn=document.getElementById('mn-'+p);
    if(btn)btn.classList.toggle('active',p===name);
  });
}
function showSub(name){
  document.querySelectorAll('.sub-page').forEach(p=>p.classList.remove('active'));
  document.querySelectorAll('.snt').forEach(t=>t.classList.remove('active'));
  const el=document.getElementById('sub-'+name);if(el)el.classList.add('active');
  const snt=document.getElementById('snt-'+name);if(snt)snt.classList.add('active');
  if(name==='overview')renderOverview();
  if(name==='restock')renderRestock();
  if(name==='expiring')renderExpiring();
  if(name==='trends')renderTrends();
  if(name==='savings')renderSavings();
}
function goRestock(){showPage('analytics');showSub('restock');}
function goExpiring(){showPage('analytics');showSub('expiring');}
function goChangelog(){
  showPage('changelog');
  document.getElementById('cl-date-filter').value='today';
  renderChangelog();
}
function doRefreshAnalytics(){
  const active=document.querySelector('.sub-page.active');
  if(!active)return;
  const id=active.id.replace('sub-','');
  if(id==='overview')renderOverview();
  else if(id==='restock')renderRestock();
  else if(id==='expiring')renderExpiring();
  else if(id==='trends')renderTrends();
  else if(id==='savings')renderSavings();
}


// ═══ BADGES ═══
function updateBadges(){
  const items=inventory.filter(r=>r.item&&r.item.trim()&&!r.inactive);
  // Restock count
  const needsR=items.filter(r=>calcTotal(r)===0||(r.par&&calcTotal(r)<=parseFloat(r.par))||r.reorder==='REORDER');
  const outN=items.filter(r=>calcTotal(r)===0).length;
  document.getElementById('s-restock').textContent=needsR.length;
  const rsub=document.getElementById('s-restock-sub');
  if(rsub)rsub.textContent=outN>0?outN+' completely out of stock':'Check PAR levels';
  // Expiring
  let expN=0;
  items.forEach(r=>{
    if(r.lotDetails&&r.lotDetails.length)r.lotDetails.forEach(l=>{if(l.expiry){const d=daysLeft(l.expiry);if(d>=0&&d<=30)expN++;}});
    else if(r.expiry){const d=daysLeft(r.expiry);if(d>=0&&d<=30)expN++;}
  });
  document.getElementById('s-expiring').textContent=expN;
  const esub=document.getElementById('s-expiring-sub');
  if(esub)esub.textContent=expN>0?'Within 30 days':'None within 30 days';
  // Restock badges
  ['restockBadge','restockBadge2'].forEach(id=>{const el=document.getElementById(id);if(!el)return;if(needsR.length>0){el.textContent=needsR.length;el.style.display='';}else el.style.display='none';});
  // Expiry badge
  const eb=document.getElementById('expBadge');if(eb){if(expN>0){eb.textContent=expN;eb.style.display='';}else eb.style.display='none';}
  // CL badge
  const rec=changeLog.filter(l=>Date.now()-new Date(l.ts).getTime()<86400000).length;
  const cb=document.getElementById('clBadge');if(cb){if(rec>0){cb.textContent=rec;cb.style.display='';}else cb.style.display='none';}
  // Last updated stat card
  if(changeLog.length>0){
    const last=changeLog[0];const d=new Date(last.ts);
    const diff=Date.now()-d.getTime();
    let ago=diff<60000?'Just now':diff<3600000?Math.floor(diff/60000)+'m ago':diff<86400000?Math.floor(diff/3600000)+'h ago':d.toLocaleDateString('en-US',{month:'short',day:'numeric'});
    document.getElementById('s-updated').textContent=ago;
    const usub=document.getElementById('s-updated-sub');
    if(usub)usub.textContent=(last.item+': '+(last.detail||last.type)).substring(0,55);
  }
  document.getElementById('s-total').textContent=items.length;
  // Vendor dropdown
  const vendors=[...new Set(inventory.map(r=>r.vendor).filter(Boolean))].sort();
  const vs=document.getElementById('fVendor'),cv=vs.value;
  vs.innerHTML='<option value="">All Vendors</option>'+vendors.map(v=>`<option${v===cv?' selected':''}>${v}</option>`).join('');
  const ov=document.getElementById('ov-vendor');if(ov)ov.innerHTML='<option value="">All Vendors</option>'+vendors.map(v=>`<option>${v}</option>`).join('');
  // Sync badges to mobile nav
  const _rb=document.getElementById('restockBadge');
  const _mnrb=document.getElementById('mn-restock-badge');
  if(_rb&&_mnrb){_mnrb.style.display=_rb.style.display;_mnrb.textContent=_rb.textContent;}
  const _cb=document.getElementById('clBadge');
  const _mncb=document.getElementById('mn-cl-badge');
  if(_cb&&_mncb){_mncb.style.display=_cb.style.display;_mncb.textContent=_cb.textContent;}
}

// ═══ INVENTORY SUB-TABS ═══
function showInvTab(tab){
  ['list','history','inactive'].forEach(t=>{
    const pg=document.getElementById('inv-page-'+t);
    const nt=document.getElementById('inv-tab-'+t);
    if(pg)pg.classList.toggle('active',t===tab);
    if(nt)nt.classList.toggle('active',t===tab);
  });
  if(tab==='history')renderHistPanel();
  if(tab==='inactive')renderInactiveTab();
  if(tab==='list')applyFilters(); // re-filter to exclude inactive
}

// ═══ MOBILE NAV & FILTERS ═══
function mobileNav(page){
  // Update bottom nav active state
  ['inventory','analytics','changelog'].forEach(p=>{
    const btn=document.getElementById('mn-'+p);
    if(btn)btn.classList.toggle('active',p===page);
  });
  showPage(page);
}

function openFilterDrawer(){
  // Sync desktop selects → mobile selects
  ['fCat','fStatus','fVendor','sortSel'].forEach(id=>{
    const desk=document.getElementById(id);
    const mob=document.getElementById(id+'-m');
    if(desk&&mob)mob.value=desk.value;
  });
  // Sync vendor options
  const dv=document.getElementById('fVendor');
  const mv=document.getElementById('fVendor-m');
  if(dv&&mv){mv.innerHTML=dv.innerHTML;}
  document.getElementById('filterDrawer').classList.add('open');
}

function closeFilterDrawer(){
  document.getElementById('filterDrawer').classList.remove('open');
}

function syncMobileFilter(desktopId,mobileId){
  const mob=document.getElementById(mobileId);
  const desk=document.getElementById(desktopId);
  if(mob&&desk){desk.value=mob.value;applyFilters();}
}

// ═══ SHORTCUT TOOLTIP ═══
function updateKbTip(){
  const tip=document.getElementById('kbTip');
  if(!tip)return;

  // Shortcuts available to everyone
  const shared=[
    {key:'Ctrl+Q', label:'New transaction'},
    {key:'Ctrl+K', label:'Focus search'},
    {key:'Esc',    label:'Close modal'},
  ];

  // Admin-only shortcuts
  const adminOnly=[
    {key:'Ctrl+N', label:'New item'},
    {key:'Ctrl+E', label:'Export CSV'},
  ];

  const rows=currentRole==='admin'
    ?[...shared,...adminOnly]
    :shared;

  tip.innerHTML=rows.map(r=>
    '<div class="kb-tip-row">'+
      '<span class="kb-tip-label">'+r.label+'</span>'+
      '<span class="kb-tip-key">'+r.key+'</span>'+
    '</div>'
  ).join('');
}
