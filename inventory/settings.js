// Plessen Management System — Inventory: Roles, roster and PIN settings
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

// Click-outside-to-close disabled — use X button to close


// ═══════════════════════════════════════════════════
// ── ROLE & AUTH SYSTEM ──
// ═══════════════════════════════════════════════════

function resetAppState(){
  currentRole=null;currentTech=null;
  verifyAttempts=0;verifyLockedUntil=0;verifyLockoutCount=0;
  appConfig={techs:[]};
  const badge=document.getElementById('roleBadge');if(badge)badge.style.display='none';
  const sb=document.getElementById('settingsBtn');if(sb)sb.style.display='none';
  const tb=document.getElementById('newTxBtn');if(tb)tb.style.display='none';
  const lb=document.getElementById('logoutBtn');if(lb)lb.style.display='none';
  document.querySelectorAll('.admin-only').forEach(el=>el.style.display='none');
}

function activateRole(role,tech){
  currentRole=role;
  currentTech=tech;
  // Update UI
  const badge=document.getElementById('roleBadge');
  const adminEls=document.querySelectorAll('.admin-only');
  const txBtn=document.getElementById('newTxBtn');
  const settingsBtn=document.getElementById('settingsBtn');
  // Always show logout button and role badge
  const lb=document.getElementById('logoutBtn');
  if(lb)lb.style.display='flex';
  if(role==='admin'){
    badge.className='role-badge admin';
    badge.innerHTML='<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> Admin';
    badge.style.display='flex';
    adminEls.forEach(el=>el.style.display='');
    document.querySelectorAll('.mobile-nav .admin-only').forEach(el=>el.style.display='');
    if(settingsBtn)settingsBtn.style.display='';
    if(txBtn)txBtn.style.display='';
  } else {
    badge.className='role-badge tech';
    badge.innerHTML='👤 '+(tech?tech.name:'Staff');
    badge.style.display='flex';
    adminEls.forEach(el=>el.style.display='none');
    document.querySelectorAll('.mobile-nav .admin-only').forEach(el=>el.style.display='none');
    if(settingsBtn)settingsBtn.style.display='none';
    if(txBtn)txBtn.style.display='';
  }
  // Update performed-by displays
  updateByDisplays();

  showPage('inventory');
  updateBadges();
  applyFilters();
  updateKbTip(); // update shortcut tooltip for this role
}

function updateByDisplays(){
  const name=currentRole==='admin'?'Admin':(currentTech?currentTech.name:'—');
  ['tx-ex-by-display','tx-new-by-display'].forEach(id=>{
    const el=document.getElementById(id);if(el)el.textContent=name;
  });
}

// ═══ TX MODAL - ROLE-AWARE OPEN ═══

// ═══ SETTINGS ═══
function openSettings(){
  if(currentRole!=='admin'){showToast('Admin access required','error');return;}
  renderTechList();
  hideAddTech();
  document.getElementById('settingsModal').style.display='flex';
}

function closeSettings(){
  document.getElementById('settingsModal').style.display='none';
}

function renderTechList(){
  const el=document.getElementById('s-tech-list');
  if(!el)return;
  if(!appConfig.techs.length){
    el.innerHTML='<div style="color:var(--text3);font-size:12px;padding:8px 0">No staff members yet. Add one above.</div>';
    return;
  }
  el.innerHTML=appConfig.techs.map((t,i)=>`
    <div class="tech-row">
      <div class="tech-name-cell">${t.name}</div>
      <div class="tech-pin-cell">PIN: ••••••</div>
      <div style="font-size:11px;color:var(--text3);flex:1">${t.badgeId?'Badge: '+t.badgeId.substring(0,8)+'…':''}</div>
      <button class="btn btn-s btn-sm" onclick="editTech(${i})">Edit</button>
      <button class="btn btn-d btn-sm" onclick="deleteTech(${i})">Delete</button>
    </div>`).join('');
}

function showAddTech(){
  document.getElementById('s-add-tech-form').style.display='';
  document.getElementById('s-tech-name').value='';
  document.getElementById('s-tech-pin').value='';
  document.getElementById('s-tech-badge').value='';
  document.getElementById('s-add-tech-err').textContent='';
  setTimeout(()=>document.getElementById('s-tech-name').focus(),80);
}

function hideAddTech(){
  const form=document.getElementById('s-add-tech-form');
  if(form){form.style.display='none';form.dataset.editIdx='';}
}

async function saveTech(){
  const name=document.getElementById('s-tech-name').value.trim();
  const pin=document.getElementById('s-tech-pin').value.trim();
  const badge=document.getElementById('s-tech-badge').value.trim();
  const form=document.getElementById('s-add-tech-form');
  const editIdx=form.dataset.editIdx!==undefined&&form.dataset.editIdx!==''?parseInt(form.dataset.editIdx):-1;
  const errEl=document.getElementById('s-add-tech-err');
  if(!name){errEl.textContent='Name is required.';return;}
  // PIN is required for new techs, optional when editing (blank = keep existing)
  if(!pin&&editIdx<0){errEl.textContent='PIN is required for new staff members.';return;}
  if(pin&&pin.length<4){errEl.textContent='PIN must be at least 4 characters.';return;}
  errEl.textContent='Saving…';
  // Hash the PIN (or keep existing hash if blank during edit)
  let pinHash=pin?await hashPin(pin):(editIdx>=0&&appConfig.techs[editIdx]?appConfig.techs[editIdx].pinHash:'');
  if(!pinHash){errEl.textContent='PIN is required.';return;}
  // Check PIN uniqueness by hash (skip current entry if editing)
  const pinConflict=appConfig.techs.find((t,i)=>t.pinHash===pinHash&&i!==editIdx);
  if(pinConflict){errEl.textContent='That PIN is already in use.';return;}
  const techEntry={name,pinHash,badgeId:badge};
  if(editIdx>=0){
    appConfig.techs[editIdx]=techEntry;
    // Update currentTech if we just edited the logged-in tech
    if(currentTech&&currentTech.name===appConfig.techs[editIdx].name)currentTech=techEntry;
    showToast('Staff member updated: '+name,'success');
  } else {
    appConfig.techs.push(techEntry);
    showToast('Staff member added: '+name,'success');
  }
  errEl.textContent='';
  saveConfig();renderTechList();hideAddTech();
}

function deleteTech(idx){
  if(!confirm('Remove '+appConfig.techs[idx].name+' from staff list?'))return;
  appConfig.techs.splice(idx,1);
  saveConfig();
  renderTechList();
}

function editTech(idx){
  const t=appConfig.techs[idx];
  showAddTech();
  document.getElementById('s-tech-name').value=t.name;
  document.getElementById('s-tech-pin').value=t.pin;
  document.getElementById('s-tech-badge').value=t.badgeId||'';
  document.getElementById('s-add-tech-form').dataset.editIdx=idx;
}

function saveConfig(){
  // Save to Firestore via window.fbSaveConfig
  if(window.fbSaveConfig)window.fbSaveConfig(appConfig);
}
