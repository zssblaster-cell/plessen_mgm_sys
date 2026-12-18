// Plessen Management System — Inventory: Tech PIN checks, lockout and PIN-verified removal
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).


// ── WEB CRYPTO HASHING (PBKDF2 — 100,000 iterations) ──
// PBKDF2 is purpose-built for passwords/PINs. Each hash attempt requires
// 100,000 SHA-256 rounds, making brute-force attacks ~100,000x harder than
// plain SHA-256. Built into all modern browsers via Web Crypto API.
async function hashPin(pin){
  const enc=new TextEncoder();
  const keyMaterial=await crypto.subtle.importKey(
    'raw',enc.encode(pin),'PBKDF2',false,['deriveBits']
  );
  const bits=await crypto.subtle.deriveBits({
    name:'PBKDF2',
    salt:enc.encode('plessen_ophthalmic_2025'),
    iterations:100000,
    hash:'SHA-256'
  },keyMaterial,256);
  return Array.from(new Uint8Array(bits)).map(b=>b.toString(16).padStart(2,'0')).join('');
}
async function checkPin(pin,storedHash){
  if(!storedHash)return false;
  const h=await hashPin(pin);
  return h===storedHash;
}

// Called by Firebase module after login - show role screen
function fmtLockTime(ms){
  if(ms<=0)return'0s';
  const s=Math.ceil(ms/1000);
  if(s<60)return s+'s';
  const m=Math.floor(s/60),rs=s%60;
  return m+'m'+(rs>0?' '+rs+'s':'');
}

// ═══ VERIFY MODAL (tech removal authentication) ═══
function openVerifyModal(removalData){
  // Admin is already fully authorized by being signed in as the admin
  // service account (decided by the portal) — no PIN step needed.
  // Only tech-level sessions PIN-identify which staff member is acting.
  if(currentRole==='admin'){
    verifyContext=removalData;
    verifySuccess();
    return;
  }
  verifyContext=removalData;
  verifyMode='pin';
  verifyAttempts=0;
  // Only reset lockout if it has expired
  if(Date.now()>verifyLockedUntil)verifyLockedUntil=0;
  document.getElementById('verifyPinInput').value='';
  document.getElementById('verifyErr').textContent='';
  document.getElementById('verifyScanErr').textContent='';
  document.getElementById('verifyItemInfo').textContent=
    'Removing 1 × '+(removalData.item||'item')+' — Used for patient';
  setVerifyMode('pin');
  document.getElementById('verifyModal').style.display='flex';
  setTimeout(()=>document.getElementById('verifyPinInput').focus(),80);
}

function setVerifyMode(mode){
  verifyMode=mode;
  document.getElementById('vTabPin').classList.toggle('active',mode==='pin');
  document.getElementById('vTabScan').classList.toggle('active',mode==='scan');
  document.getElementById('verifyPinSection').style.display=mode==='pin'?'':'none';
  document.getElementById('verifyScanSection').style.display=mode==='scan'?'':'none';
  document.getElementById('verifySubmitBtn').style.display=mode==='pin'?'':'none';
  if(mode==='pin')setTimeout(()=>document.getElementById('verifyPinInput').focus(),80);
}

function verifyBadgeScan(badgeId){
  // Check if any tech has this badge ID
  const tech=appConfig.techs.find(t=>t.badgeId&&t.badgeId===badgeId);
  if(tech){
    // Badge matches a tech - but must be the logged-in tech
    if(currentTech&&tech.name===currentTech.name){
      verifySuccess();
    } else {
      document.getElementById('verifyScanErr').textContent='Badge does not match your account.';
    }
  } else {
    document.getElementById('verifyScanErr').textContent='Badge not recognised.';
  }
}

function verifyShowLockout(errEl,until){
  const remaining=until-Date.now();
  if(remaining<=0){verifyAttempts=0;verifyLockedUntil=0;if(errEl)errEl.textContent='';
    var vf=document.getElementById('verifyAttemptFill');if(vf)vf.style.width='0%';
    return;}
  if(errEl)errEl.textContent='Too many attempts. Try again in '+fmtLockTime(remaining)+'.';
  setTimeout(()=>verifyShowLockout(errEl,until),1000);
}
async function verifySubmit(){
  if(verifyMode==='scan')return;
  const errEl=document.getElementById('verifyErr');
  if(Date.now()<verifyLockedUntil){verifyShowLockout(errEl,verifyLockedUntil);return;}
  const pin=document.getElementById('verifyPinInput').value.trim();
  if(!pin){errEl.textContent='Enter your PIN.';return;}
  errEl.textContent='Checking…';

  let pinOk=false;
  let matchedTech=null;

  // Tech PIN purely identifies WHICH staff member is acting — it never
  // grants or elevates access. Admin never reaches this modal at all
  // (see openVerifyModal above).
  for(const t of (appConfig.techs||[])){
    if(await checkPin(pin,t.pinHash||'')){
      pinOk=true; matchedTech=t; break;
    }
  }

  document.getElementById('verifyPinInput').value='';

  if(pinOk){
    // Success — identify the staff member and proceed
    verifyAttempts=0; verifyLockedUntil=0;
    var _vf=document.getElementById('verifyAttemptFill');
    if(_vf)_vf.style.width='0%';
    if(matchedTech) currentTech=matchedTech;
    verifySuccess();
  } else {
    // Wrong PIN — increment counter for brute-force protection.
    // Lockout only triggers after PIN_MAX_ATTEMPTS *consecutive* failures,
    // preventing someone from hammering random PINs.
    verifyAttempts++;
    var _vf=document.getElementById('verifyAttemptFill');
    if(_vf)_vf.style.width=(verifyAttempts/PIN_MAX_ATTEMPTS*100)+'%';
    if(verifyAttempts>=PIN_MAX_ATTEMPTS){
      verifyLockoutCount++;
      const ms=PIN_LOCKOUT_BASE_MS*Math.pow(2,verifyLockoutCount-1);
      verifyLockedUntil=Date.now()+ms;
      verifyAttempts=0;
      var _vf2=document.getElementById('verifyAttemptFill');if(_vf2)_vf2.style.width='0%';
      verifyShowLockout(errEl,verifyLockedUntil);
    } else {
      const left=PIN_MAX_ATTEMPTS-verifyAttempts;
      errEl.textContent='PIN not recognised. '+left+' attempt'+(left!==1?'s':'')+' remaining before lockout.';
      document.getElementById('verifyPinInput').focus();
    }
  }
}

function verifySuccess(){
  document.getElementById('verifyModal').style.display='none';
  if(verifyContext){
    if(verifyContext._undoTx){
      // This is an undo, not a removal
      completeUndoTransaction(verifyContext);
    } else {
      completeTechRemoval(verifyContext);
    }
    verifyContext=null;
  }
}

function verifyCancel(){
  verifyAttempts=0;verifyLockedUntil=0;verifyLockoutCount=0;
  document.getElementById('verifyModal').style.display='none';
  document.getElementById('verifyErr').textContent='';
  document.getElementById('verifyPinInput').value='';
  verifyContext=null;
}

function completeTechRemoval(data){
  // data: {item, itemId, lot, unit, qty}
  const qty=parseFloat(data.qty)||1;  // use qty from form, default 1
  const idx=inventory.findIndex(r=>r.id===data.itemId);
  if(idx<0){showToast('Item not found','error');return;}
  const r=inventory[idx];
  if(data.lot&&r.lotDetails&&r.lotDetails.length){
    const li=r.lotDetails.findIndex(l=>l.lot===data.lot);
    if(li>-1){
      const old=r.lotDetails[li].qty;
      const left=Math.max(0,(parseFloat(old)||0)-qty);
      r.lotDetails[li].qty=left;
      syncTotal(r); // drops the lot if it's now empty — so log 'left', not r.lotDetails[li]
      logChange('qty',r.item,'Lot '+data.lot+': '+old+'→'+left+' [Used for patient — '+getCurrentUserName()+']');
    }
  } else {
    const old=parseFloat(r.quantity)||0;
    r.quantity=Math.max(0,old-qty);
    syncTotal(r);
    logChange('qty',r.item,'Qty:'+old+'→'+r.quantity+' [Used for patient — '+getCurrentUserName()+']');
  }
  const tx={id:Date.now()+Math.random(),mode:'remove',type:'use',reasonCode:'used_patient',
    reasonLabel:'Used for patient',item:r.item,qty,unit:data.unit||'units',
    lot:data.lot||'',by:getCurrentUserName(),
    date:new Date().toISOString().slice(0,10),notes:'',ts:new Date().toISOString(),tsMs:Date.now()};
  transactions.unshift(tx);
  saveAll();closeTxModal();applyFilters();
  showToast(qty+' × '+r.item+' removed — Used for patient','warning');
}
