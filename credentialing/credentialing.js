// Plessen Management System — credentialing.js
// Loaded by credentialing/index.html. Moved out of the page unchanged (Phase 1 split, 2026-12-18).

// ─── Firebase modular SDK v10.7.1 (matches crypto.js) ──────────────────────
import { initializeApp, getApps }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
         setPersistence, inMemoryPersistence }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { getFirestore, collection, doc, setDoc, deleteDoc, onSnapshot,
         getDoc, getDocs, query, where, writeBatch }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';
import { portalAuth, portalDb, loadConfig, describeServiceError,
         logActivity, setActivityActor, setActivityContext, logAccessChange, logAccessBlocked,
         startSessionGuard, mountGearMenu, GEAR_ICONS } from '/crypto.js';
setActivityContext({ system: 'credentialing' });

// Gear menu (top-left) — shared PMS layout. Sign Out is always last.
let gearApi=null, lastProfile=null;
function mountGear(){
  if(gearApi) return;
  gearApi=mountGearMenu(document.getElementById('gearSlot'),{
    theme:'onColor',
    identity:{ name:'Credentialing', detail:'Checking access…' },
    sections:[{ label:'Credentialing', items:[
      { id:'admin-btn', label:'Admin — file encryption key', icon:GEAR_ICONS.key, hidden:true,
        onClick:()=>{ if(window.openAdminPanel) window.openAdminPanel(); } } ] }],
    onSignOut:()=>{ if(window.doSignOut) window.doSignOut(); }
  });
}
if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',mountGear); else mountGear();

// ─── Portal-only auth. No login screen, no per-person accounts — access is
// decided LIVE by the portal for the whole session, not checked once. ───────
let auth = null;
let db   = null;
let currentServiceRole = null; // 'admin' | 'staff' | null
let profileUnsub = null;

let poCountdownIv=null;
// opts: { title, retrySeconds } — retrySeconds reloads the page instead of
// redirecting to the portal (used while a new config is deploying).
function showPortalBlocked(message, opts={}) {
  const overlay=document.getElementById('portalOverlay');
  const loading=document.getElementById('poLoading');
  const blocked=document.getElementById('poBlocked');
  const sub=document.getElementById('poSub');
  const countdown=document.getElementById('poCountdown');
  if(overlay){overlay.style.display='flex';overlay.style.opacity='1';}
  if(loading)loading.style.display='none';
  if(blocked)blocked.style.display='block';
  if(sub&&message)sub.textContent=message;
  const title=blocked&&blocked.querySelector('.po-title');
  if(title)title.textContent=opts.title||'Portal Sign-In Required';
  teardownServiceSession();
  if(poCountdownIv)clearInterval(poCountdownIv);
  const retry=!!opts.retrySeconds;
  let secs=retry?opts.retrySeconds:5;
  const label=()=>`${retry?'Retrying':'Redirecting'} in ${secs} second${secs!==1?'s':''}...`;
  if(countdown)countdown.textContent=label();
  poCountdownIv=setInterval(()=>{
    secs--;
    if(countdown)countdown.textContent=label();
    if(secs<=0){clearInterval(poCountdownIv);if(retry)window.location.reload();else window.location.href='/';}
  },1000);
}
function removePortalOverlay() {
  const o=document.getElementById('portalOverlay');
  if(!o)return; o.style.opacity='0'; setTimeout(()=>o.remove(),320);
}

window._portalSignOut=async()=>{
  await logActivity('signin','signout',{ target: portalAuth.currentUser?.email || '' });
  await signOut(portalAuth); window.location.href='/';
};

// The live profile listener can fire twice in quick succession (cached copy,
// then server copy). svcInFlight makes the second call share the first
// sign-in instead of racing it; svcGen lets a teardown (access revoked)
// cancel a sign-in that is still in progress.
let svcInFlight=null, svcInFlightRole=null, svcGen=0;
function ensureServiceSession(targetRole){
  if(svcInFlight && svcInFlightRole===targetRole) return svcInFlight;
  const prior=svcInFlight||Promise.resolve();
  svcInFlightRole=targetRole;
  const p=prior.catch(()=>{}).then(()=>doEnsureServiceSession(targetRole))
    .finally(()=>{ if(svcInFlight===p){svcInFlight=null;svcInFlightRole=null;} });
  svcInFlight=p;
  return p;
}

async function doEnsureServiceSession(targetRole){
  if(currentServiceRole===targetRole && auth?.currentUser) return true;
  const myGen=svcGen;
  try{
    const configs = await loadConfig();
    let cfg = configs?.credentialing;
    if(!cfg) throw new Error('Credentialing config not initialised — run /config-tool first.');

    const email = targetRole==='admin' ? cfg.adminEmail    : cfg.secondaryEmail;
    const pass  = targetRole==='admin' ? cfg.adminPassword : cfg.secondaryPassword;
    const APP='plessen-credentials';
    const existing=getApps().find(a=>a.name===APP);
    const crdApp=existing||initializeApp({
      apiKey:cfg.apiKey, authDomain:cfg.authDomain, projectId:cfg.projectId,
      storageBucket:cfg.storageBucket||'', messagingSenderId:cfg.messagingSenderId||'',
      appId:cfg.appId, ...(cfg.measurementId?{measurementId:cfg.measurementId}:{})
    }, APP);
    cfg=null; // null immediately — credentials no longer needed
    if(!email||!pass) throw new Error('Service account credentials missing — run /config-tool.');

    const newAuth=getAuth(crdApp);
    await setPersistence(newAuth, inMemoryPersistence); // never persist a service session
    const newDb=getFirestore(crdApp);

    // Detach live feeds BEFORE dropping the old session — otherwise they
    // lose their credentials mid-stream and Firestore rejects them.
    if(unsubP){unsubP();unsubP=null;}if(unsubM){unsubM();unsubM=null;}if(unsubFM){unsubFM();unsubFM=null;}
    if(auth?.currentUser){ try{ await signOut(auth); }catch(e){} }
    await signInWithEmailAndPassword(newAuth,email,pass);

    // Access was revoked while signing in — don't open the app
    if(myGen!==svcGen){ signOut(newAuth).catch(()=>{}); return false; }

    auth=newAuth; db=newDb; currentServiceRole=targetRole;
    isAdmin = targetRole==='admin';
    currentUser = newAuth.currentUser;

    removePortalOverlay();
    { const ab=document.getElementById('admin-btn'); if(ab) ab.style.display=isAdmin?'':'none'; }
    const roleEl=document.getElementById('user-email');
    if(roleEl)roleEl.textContent=isAdmin?'Admin':'Viewer';
    mountGear();
    if(gearApi) gearApi.setIdentity({
      name:lastProfile?.displayName||portalAuth.currentUser?.email||'Signed in',
      detail:(isAdmin?'Admin':'Viewer')+(lastProfile?.role==='generic'?' · shared device':'') });
    show('app-screen');
    listen();
    await loadFileEncKey();
    return true;
  }catch(e){
    console.error('[Credentialing] service session failed:', e.code||e.name, e.message);
    if(myGen!==svcGen) return false; // superseded by a teardown — nothing to show
    const info=describeServiceError(e);
    showPortalBlocked(info.message, info); // also tears the session down
    return false;
  }
}

function teardownServiceSession(){
  svcGen++; // cancels any sign-in still in progress
  if(unsubP){unsubP();unsubP=null;}if(unsubM){unsubM();unsubM=null;}if(unsubFM){unsubFM();unsubFM=null;}
  people=[];maint=[];fileMetas=[];
  FILE_ENC_KEY='';encKeyReady=false;
  if(auth?.currentUser){ signOut(auth).catch(()=>{}); }
  auth=null; db=null; currentServiceRole=null; currentUser=null;
  hide('app-screen');
}

onAuthStateChanged(portalAuth,(portalUser)=>{
  if(profileUnsub){profileUnsub();profileUnsub=null;}
  if(!portalUser){
    showPortalBlocked("Sign in through the Plessen Management Portal to access Credentialing.");
    return;
  }
  profileUnsub=onSnapshot(doc(portalDb,'users',portalUser.uid),(snap)=>{
    if(snap.exists()) setActivityActor(snap.data());
    if(!snap.exists()||snap.data().active===false){
      logAccessBlocked('credentialing','account inactive');
      showPortalBlocked("Your account is not active. Contact your administrator.");
      return;
    }
    const level=snap.data().access?.credentialing||'none';
    if(level==='none'){
      logAccessBlocked('credentialing','no access');
      showPortalBlocked("You don't have access to Credentialing. Contact your administrator.");
      return;
    }
    setActivityActor(snap.data());
    lastProfile=snap.data();
    startSessionGuard({ profile:lastProfile, system:'credentialing', signOut:()=>window.doSignOut&&window.doSignOut() });
    const role=level==='editor'?'admin':'staff';
    ensureServiceSession(role).then(ok=>{ if(ok) logAccessChange('credentialing','',role); });
  },()=>{
    showPortalBlocked("Could not verify your access. Please sign in again through the Portal.");
  });
});


// ── MASTER KEY (Option C) ──────────────────────────────────────────────────────
// This key encrypts the admin-set file encryption passphrase stored in Firestore.
// The file passphrase encrypts all uploaded files.
// Both are needed together — neither alone can decrypt anything.
const MASTER_KEY='3f8a2c9e1b7d4f6a0e5c8b2d9f1a4e7c3b6d0f2a5c8e1b4d7f0a3c6e9b2d5f8a';

// ── Helpers ────────────────────────────────────────────────────────────────────
function uid(){return Date.now().toString(36)+Math.random().toString(36).slice(2);}
function esc(s){return(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function daysUntil(s){if(!s)return null;const n=new Date();n.setHours(0,0,0,0);return Math.floor((new Date(s+'T00:00:00')-n)/86400000);}
function docStatus(d){if(d===null)return'none';if(d<0)return'expired';if(d<=30)return'danger';if(d<=90)return'warn';return'ok';}
function maintDaysUntil(i){if(!i.lastDone||!i.intervalDays)return null;const l=new Date(i.lastDone+'T00:00:00'),nx=new Date(l.getTime()+i.intervalDays*86400000),n=new Date();n.setHours(0,0,0,0);return Math.floor((nx-n)/86400000);}
function maintStatus(i){const d=maintDaysUntil(i);if(d===null)return'none';if(d<0)return'expired';const nd=parseInt(i.notifyDays)||30;if(d<=nd&&d<=30)return'danger';if(d<=nd)return'warn';return'ok';}
function worstStatus(p){const o=['expired','danger','warn','ok','none'];let w='none';for(const d of(p.docs||[])){const s=docStatus(daysUntil(d.expiry));if(o.indexOf(s)<o.indexOf(w))w=s;}return w;}
function nextDueDate(i){if(!i.lastDone||!i.intervalDays)return null;const l=new Date(i.lastDone+'T00:00:00');return new Date(l.getTime()+i.intervalDays*86400000).toISOString().split('T')[0];}
function statusLabel(d){if(d===null)return'—';if(d<0)return`Overdue ${Math.abs(d)}d`;if(d===0)return'Due today!';return`${d}d remaining`;}
function statusText(d){if(d===null)return'No expiry';if(d<0)return'Expired';if(d===0)return'Due today';if(d<=30)return'Expiring soon';if(d<=90)return'Upcoming';return'Current';}
function fmtDate(s){if(!s)return'—';const[y,m,d]=s.split('-');return['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][+m-1]+' '+ +d+', '+y;}
function fullName(p){return[p.firstName,p.middleName,p.lastName].filter(Boolean).join(' ')||p.name||'';}
function initials(p){const n=fullName(p)||'?';return n.split(' ').filter(Boolean).map(w=>w[0]).slice(0,2).join('').toUpperCase();}
function intLabel(days){if(!days)return'—';days=parseInt(days);if(days%365===0)return`Every ${days/365}yr${days/365>1?'s':''}`;if(days%30===0)return`Every ${days/30}mo${days/30>1?'s':''}`;if(days%7===0)return`Every ${days/7}wk${days/7>1?'s':''}`;return`Every ${days}d`;}
function fmtBytes(b){if(!b)return'';if(b<1024)return b+'B';if(b<1024*1024)return(b/1024).toFixed(1)+'KB';return(b/1024/1024).toFixed(1)+'MB';}

// ── Data constants ─────────────────────────────────────────────────────────────
// Specialties per category
const SPECIALTIES={
  md:['Ophthalmologist','Retina Specialist','Cornea Specialist','Glaucoma Specialist','Oculoplastics Specialist','Pediatric Ophthalmologist','Neuro-Ophthalmologist','General Ophthalmologist','Anesthesiology','Cardiology','Dermatology','Emergency Medicine','Family Medicine','General Surgery','Internal Medicine','Neurology','OB/GYN','Oncology','Orthopedic Surgery','Otolaryngology (ENT)','Pathology','Pediatrics','Psychiatry','Radiology','Urology','Other'],
  do:['Ophthalmologist','Retina Specialist','Cornea Specialist','Glaucoma Specialist','Oculoplastics Specialist','Pediatric Ophthalmologist','Neuro-Ophthalmologist','General Ophthalmologist','Anesthesiology','Cardiology','Dermatology','Emergency Medicine','Family Medicine','General Surgery','Internal Medicine','Neurology','OB/GYN','Oncology','Orthopedic Surgery','Otolaryngology (ENT)','Pathology','Pediatrics','Psychiatry','Radiology','Urology','Other'],
  od:['Comprehensive Optometrist','Medical Optometrist','Pediatric Optometrist','Low Vision Specialist','Contact Lens Specialist (Hard/RGP)','Contact Lens Specialist (Soft)','Glasses & Optical Dispensing','Surgical Co-Management','Neuro-Optometrist','Sports Vision Specialist','Other'],
  nppa:['Nurse Practitioner (NP)','Physician Assistant (PA)','Certified Registered Nurse Anesthetist (CRNA)','Clinical Nurse Specialist (CNS)','Certified Nurse Midwife (CNM)','Ophthalmic NP','Ophthalmic PA','Other'],
  staff:['Optician','Ophthalmic Technician','Ophthalmic Assistant','Ophthalmic Photographer','Certified Ophthalmic Assistant (COA)','Certified Ophthalmic Technician (COT)','Registered Nurse (RN)','Licensed Practical Nurse (LPN)','Medical Assistant','Surgical Coordinator','Billing Specialist','Coding Specialist','Front Desk / Patient Services','Practice Manager','Other'],
};
const _PHYS_GROUPS={'Licenses & Registrations':['Medical license','DEA license','State controlled substance license','NPI registration','Medicare enrollment','Medicaid enrollment'],'Board & Certifications':['Board certification','ACLS certification','BLS certification','ATLS certification','Subspecialty certification','CAQH profile'],'Insurance & Privileges':['Malpractice insurance','Hospital privileges','Professional liability insurance'],'Compliance & Education':['CME credits','HIPAA training','Background check','Flu vaccine / immunizations']};
const _STAFF_GROUPS={'Licenses & Registrations':['Professional license','DEA license','NPI registration','Medicare enrollment','Medicaid enrollment'],'Certifications':['ACLS certification','BLS certification','Specialty certification'],'Insurance & Credentialing':['Malpractice insurance','Professional liability insurance'],'Compliance & Education':['CEU credits','HIPAA training','Background check','TB test / health screening']};
const DOC_GROUPS={
  md:_PHYS_GROUPS, do:_PHYS_GROUPS, od:_PHYS_GROUPS, nppa:_STAFF_GROUPS, staff:_STAFF_GROUPS,
  business:{'Business Licenses':['Business license','State business registration','DBA filing'],'Insurance':['General liability insurance','Workers compensation','Professional liability insurance','Cyber liability insurance'],'Healthcare Accreditation':['Medicare provider agreement','Medicaid provider agreement','CLIA certificate','Accreditation (AAAHC/TJC)','OSHA compliance'],'Contracts & Legal':['Lease agreement','HIPAA BAA','Tax-exempt status','DEA registration','Controlled substance registration']}
};
const CAT_LABEL={md:'MD',do:'DO',od:'OD',nppa:'NP / PA',staff:'Staff',business:'Business'};
const CAT_CLR={
  md:{bg:'#dbeafe',tx:'#1e40af'},
  do:{bg:'#e0e7ff',tx:'#3730a3'},
  od:{bg:'#d1fae5',tx:'#065f46'},
  nppa:{bg:'#fce7f3',tx:'#9d174d'},
  staff:{bg:'#e0f2fe',tx:'#0369a1'},
  business:{bg:'#eff6ff',tx:'#1d4ed8'}
};
const MAINT_ICON={'Diagnostic Equipment':'🔬','Surgical Equipment':'🩺','IT & Technology':'💻','Safety & Compliance':'🛡️','Facility':'🏢','Office Equipment':'🖨️','Other':'⚙️'};
const CHUNK_SIZE=500*1024; // 500KB per chunk — safe under Firestore 1MB doc limit after base64 overhead

// ── State ──────────────────────────────────────────────────────────────────────
let people=[],maint=[],fileMetas=[],currentUser=null,isAdmin=false;
let unsubP=null,unsubM=null,unsubFM=null;
let mainTab='credentials',credTab='all',metricFilter=null;
let editId=null,editMId=null,addDocPersonId=null,rowCtr=0;
let rF={expired:true,danger:true,warn:false},lastHtml='';
// File encryption key — loaded from Firestore appConfig, decrypted with MASTER_KEY
// Lives in memory only — never written to DOM or localStorage
let FILE_ENC_KEY='';
let encKeyReady=false;

// ── UI helpers ─────────────────────────────────────────────────────────────────
const $=id=>document.getElementById(id);
function show(id){$(id).style.display='block';}
function hide(id){$(id).style.display='none';}
function toast(msg,type='ok'){const t=$('toast');t.textContent=msg;t.className='toast show '+type;setTimeout(()=>t.className='toast',3500);}
window.openModal=id=>$(id).classList.add('open');
window.closeModal=id=>$(id).classList.remove('open');

// ── AES-256-GCM Crypto ────────────────────────────────────────────────────────
const enc=new TextEncoder(),dec=new TextDecoder();

async function deriveKey(passphrase,salt='PlessenPhSalt2024'){
  const raw=await crypto.subtle.importKey('raw',enc.encode(passphrase),{name:'PBKDF2'},false,['deriveKey']);
  return crypto.subtle.deriveKey(
    {name:'PBKDF2',salt:enc.encode(salt),iterations:150000,hash:'SHA-256'},
    raw,{name:'AES-GCM',length:256},false,['encrypt','decrypt']
  );
}

async function aesEncrypt(plaintext,passphrase){
  const key=await deriveKey(passphrase);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=typeof plaintext==='string'?enc.encode(plaintext):plaintext;
  const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,data);
  // Pack: [iv(12)] + [ciphertext]
  const out=new Uint8Array(12+cipher.byteLength);
  out.set(iv);out.set(new Uint8Array(cipher),12);
  return btoa(String.fromCharCode(...out)); // base64 string
}

async function aesDecrypt(b64,passphrase){
  const bytes=Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
  const iv=bytes.slice(0,12),cipher=bytes.slice(12);
  const key=await deriveKey(passphrase);
  return crypto.subtle.decrypt({name:'AES-GCM',iv},key,cipher);
}

async function aesDecryptToString(b64,passphrase){
  const buf=await aesDecrypt(b64,passphrase);
  return dec.decode(buf);
}

// ── Encryption key management (Option C) ─────────────────────────────────────
// Admin sets a file passphrase → encrypted with MASTER_KEY → stored in Firestore
// On every login → fetched from Firestore → decrypted with MASTER_KEY → held in memory

async function loadFileEncKey(){
  try{
    const snap=await getDoc(doc(db,'appConfig','fileEncryption'));
    if(!snap.exists()||!snap.data().encryptedKey){
      encKeyReady=false;
      updateKeyStatus(false);
      return;
    }
    const decrypted=await aesDecryptToString(snap.data().encryptedKey,MASTER_KEY);
    FILE_ENC_KEY=decrypted;
    encKeyReady=true;
    updateKeyStatus(true);
  }catch(e){
    console.error('Key load error:',e);
    encKeyReady=false;
    updateKeyStatus(false);
  }
}

function updateKeyStatus(ready){
  const el=$('enc-key-status');
  if(!el)return;
  el.textContent=ready?'🔒 File encryption active':'⚠️ File encryption not configured';
  el.style.color=ready?'#4ade80':'#fca5a5';
}

// Admin saves a new file encryption passphrase
window.saveFileEncKey=async()=>{
  const passphrase=$('admin-enc-key').value.trim();
  if(passphrase.length<12){alert('Passphrase must be at least 12 characters for security.');return;}
  try{
    const encrypted=await aesEncrypt(passphrase,MASTER_KEY);
    await setDoc(doc(db,'appConfig','fileEncryption'),{
      encryptedKey:encrypted,
      setAt:new Date().toISOString(),
      setBy:currentUser.email
    });
    FILE_ENC_KEY=passphrase;
    encKeyReady=true;
    updateKeyStatus(true);
    $('admin-enc-key').value='';
    toast('File encryption key saved and activated ✓');
  }catch(e){
    toast('Error saving key: '+e.message,'error');
  }
};

// ── File chunking ─────────────────────────────────────────────────────────────
function arrayBufferToBase64(buffer){
  const bytes=new Uint8Array(buffer);
  let binary='';
  for(let i=0;i<bytes.byteLength;i++)binary+=String.fromCharCode(bytes[i]);
  return btoa(binary);
}
function base64ToArrayBuffer(b64){
  const binary=atob(b64);
  const bytes=new Uint8Array(binary.length);
  for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
  return bytes.buffer;
}
function chunkArrayBuffer(buffer,chunkSize){
  const chunks=[];
  let offset=0;
  while(offset<buffer.byteLength){
    chunks.push(buffer.slice(offset,offset+chunkSize));
    offset+=chunkSize;
  }
  return chunks;
}

// ── Generate filename ─────────────────────────────────────────────────────────
function makeFileName(person,docType,ext){
  const date=new Date().toISOString().split('T')[0].replace(/-/g,'');
  const typeClean=docType.replace(/[^a-zA-Z0-9]/g,'_').replace(/_+/g,'_');
  let prefix='';
  if(person.category==='md'||person.category==='staff'){
    const inits=initials(person);
    const id=person.npi||person.employeeId||'NOID';
    prefix=`${inits}-${id}`;
  } else {
    const words=(fullName(person)||person.name||'BIZ').split(' ').filter(Boolean);
    const abbr=words.map(w=>w[0]).join('').toUpperCase().slice(0,6)||'BIZ';
    prefix=`${abbr}-BIZ`;
  }
  return `${prefix}-${typeClean}-${date}.${ext}`;
}

// ── Upload file (encrypt → chunk → store in Firestore) ────────────────────────
window.triggerFileUpload=(personId,docId,docType)=>{
  if(!encKeyReady){
    toast('File encryption not configured. Ask your admin to set it up in ⚙ Users → File Encryption.','error');
    return;
  }
  // Create hidden input, trigger click
  const input=document.createElement('input');
  input.type='file';
  input.accept='.pdf,.jpg,.jpeg,.png,.gif,.doc,.docx';
  input.onchange=()=>{if(input.files[0])doUpload(personId,docId,docType,input.files[0]);};
  input.click();
};

async function doUpload(personId,docId,docType,file){
  const MAX=15*1024*1024; // 15MB practical limit
  if(file.size>MAX){toast('File too large. Maximum size is 15MB.','error');return;}
  const ext=file.name.split('.').pop().toLowerCase();
  const allowed=['pdf','jpg','jpeg','png','gif','doc','docx'];
  if(!allowed.includes(ext)){toast('File type not allowed. Use PDF, image, or Word doc.','error');return;}

  const person=people.find(p=>p.id===personId);if(!person)return;
  const fileName=makeFileName(person,docType,ext);
  const fileId=uid();

  // Show progress modal
  showUploadProgress(0,'Reading file…');
  try{
    // 1. Read
    const rawBuffer=await file.arrayBuffer();
    showUploadProgress(15,'Encrypting…');

    // 2. Encrypt with FILE_ENC_KEY
    const encryptedB64=await aesEncrypt(rawBuffer,FILE_ENC_KEY);
    const encryptedBuffer=base64ToArrayBuffer(encryptedB64);
    showUploadProgress(35,'Splitting into chunks…');

    // 3. Chunk
    const chunks=chunkArrayBuffer(encryptedBuffer,CHUNK_SIZE);
    const totalChunks=chunks.length;
    const chunkIds=[];

    // 4. Upload each chunk to Firestore
    for(let i=0;i<chunks.length;i++){
      showUploadProgress(35+Math.round((i/chunks.length)*55),`Uploading chunk ${i+1} of ${totalChunks}…`);
      const chunkId=uid();
      chunkIds.push(chunkId);
      const chunkB64=arrayBufferToBase64(chunks[i]);
      await setDoc(doc(db,'filesChunks',chunkId),{
        fileId,chunkIndex:i,totalChunks,data:chunkB64
      });
    }

    showUploadProgress(92,'Saving metadata…');

    // 5. Save metadata
    const meta={
      id:fileId,personId,docId,
      personNPI:person.npi||person.employeeId||'',
      personInitials:initials(person),
      personName:fullName(person)||person.name||'',
      personCategory:person.category,
      docType,fileName,
      originalName:file.name,
      fileSize:file.size,
      fileExt:ext,
      totalChunks,chunkIds,
      uploadedAt:new Date().toISOString(),
      uploadedBy:currentUser.email
    };
    await setDoc(doc(db,'filesMeta',fileId),meta);
    showUploadProgress(100,'Done!');
    setTimeout(()=>hideUploadProgress(),800);
    toast(`${file.name} uploaded and encrypted ✓`);
    renderAll();
  }catch(e){
    hideUploadProgress();
    console.error('Upload error:',e);
    toast('Upload failed: '+e.message,'error');
  }
}

function showUploadProgress(pct,label){
  let modal=$('upload-progress-modal');
  if(!modal){
    modal=document.createElement('div');
    modal.id='upload-progress-modal';
    modal.style.cssText='position:fixed;inset:0;background:rgba(15,23,42,.6);z-index:200;display:flex;align-items:center;justify-content:center';
    modal.innerHTML=`<div style="background:#fff;border-radius:16px;padding:32px 40px;width:340px;text-align:center;border:1.5px solid #bfdbfe">
      <div style="font-size:15px;font-weight:600;color:#1e3a8a;margin-bottom:16px">Uploading File</div>
      <div style="background:#e2e8f0;border-radius:20px;height:10px;overflow:hidden;margin-bottom:12px">
        <div id="upload-progress-bar" style="height:100%;background:#1e3a8a;border-radius:20px;transition:width .3s;width:0%"></div>
      </div>
      <div id="upload-progress-label" style="font-size:13px;color:#475569"></div>
    </div>`;
    document.body.appendChild(modal);
  }
  modal.style.display='flex';
  $('upload-progress-bar').style.width=pct+'%';
  $('upload-progress-label').textContent=label;
}
function hideUploadProgress(){
  const m=$('upload-progress-modal');
  if(m)m.style.display='none';
}

// ── View / download file (fetch chunks → reassemble → decrypt → open) ─────────
window.viewFile=async(fileId)=>{
  if(!encKeyReady){toast('File encryption not configured.','error');return;}
  const meta=fileMetas.find(f=>f.id===fileId);if(!meta)return;
  showUploadProgress(0,'Fetching file…');
  try{
    // Fetch all chunks
    const chunkData=[];
    for(let i=0;i<meta.totalChunks;i++){
      showUploadProgress(Math.round((i/meta.totalChunks)*70),`Loading chunk ${i+1} of ${meta.totalChunks}…`);
      const chunkSnap=await getDoc(doc(db,'filesChunks',meta.chunkIds[i]));
      if(!chunkSnap.exists())throw new Error(`Chunk ${i} missing`);
      chunkData.push(chunkSnap.data().data);
    }
    showUploadProgress(75,'Reassembling…');

    // Reassemble chunks into single base64 string then buffer
    const totalLen=chunkData.reduce((s,c)=>s+atob(c).length,0);
    const combined=new Uint8Array(totalLen);
    let offset=0;
    for(const c of chunkData){
      const bytes=Uint8Array.from(atob(c),ch=>ch.charCodeAt(0));
      combined.set(bytes,offset);offset+=bytes.length;
    }
    showUploadProgress(85,'Decrypting…');

    // The chunks reassemble to a base64 string that was the encrypted output
    const encB64=arrayBufferToBase64(combined.buffer);
    const decrypted=await aesDecrypt(encB64,FILE_ENC_KEY);

    showUploadProgress(95,'Opening…');
    const mimeMap={pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',gif:'image/gif',doc:'application/msword',docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'};
    const mime=mimeMap[meta.fileExt]||'application/octet-stream';
    const blob=new Blob([decrypted],{type:mime});
    const url=URL.createObjectURL(blob);
    window.open(url,'_blank');
    setTimeout(()=>URL.revokeObjectURL(url),120000);
    showUploadProgress(100,'Done!');
    setTimeout(()=>hideUploadProgress(),600);
  }catch(e){
    hideUploadProgress();
    console.error('View error:',e);
    toast('Failed to open file: '+e.message,'error');
  }
};

// ── Delete file (chunks + metadata) ──────────────────────────────────────────
window.deleteFile=async(fileId)=>{
  const meta=fileMetas.find(f=>f.id===fileId);if(!meta)return;
  if(!confirm(`Delete "${meta.originalName}"? This cannot be undone.`))return;
  try{
    // Delete all chunks
    const batch=writeBatch(db);
    for(const cid of(meta.chunkIds||[])){
      batch.delete(doc(db,'filesChunks',cid));
    }
    batch.delete(doc(db,'filesMeta',fileId));
    await batch.commit();
    toast('File deleted.');
  }catch(e){toast('Delete failed: '+e.message,'error');}
};

// ── File helpers ──────────────────────────────────────────────────────────────
function filesForDoc(personId,docId){return fileMetas.filter(f=>f.personId===personId&&f.docId===docId);}

function renderFilePills(personId,docId,docType){
  const files=filesForDoc(personId,docId);
  const pills=files.map(f=>`
    <span class="file-pill">
      <button class="file-view-btn" onclick="viewFile('${f.id}')" title="${esc(f.originalName)} (${fmtBytes(f.fileSize)})">📎 ${esc(f.originalName.length>20?f.originalName.slice(0,18)+'…':f.originalName)}</button>
      <button class="file-del-btn" onclick="deleteFile('${f.id}')" title="Delete file">✕</button>
    </span>`).join('');
  const uploadBtn=`<button class="file-upload-btn" onclick="triggerFileUpload('${personId}','${docId}','${esc(docType)}')" title="Attach file">＋ Attach</button>`;
  return `<div class="doc-files">${pills}${uploadBtn}</div>`;
}

// ── Auth ───────────────────────────────────────────────────────────────────────
// Sign Out now ends the PORTAL session (the only real session left) —
// ending it here ends it everywhere, not just this tab.
window.doSignOut=async()=>{ if(window._portalSignOut) window._portalSignOut(); };

// ── Firestore listeners ────────────────────────────────────────────────────────
function listen(){
  if(!db){console.error('listen() called before db init');return;}
  if(unsubP)unsubP();if(unsubM)unsubM();if(unsubFM)unsubFM();
  unsubP=onSnapshot(collection(db,'people'),
    snap=>{people=snap.docs.map(d=>d.data()).sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||''));renderAll();},
    err=>{console.error('People:',err);toast('Data error: '+err.message,'error');}
  );
  unsubM=onSnapshot(collection(db,'maintenance'),
    snap=>{maint=snap.docs.map(d=>d.data()).sort((a,b)=>(a.createdAt||'').localeCompare(b.createdAt||''));renderAll();},
    err=>console.error('Maint:',err)
  );
  unsubFM=onSnapshot(collection(db,'filesMeta'),
    snap=>{fileMetas=snap.docs.map(d=>d.data());renderAll();},
    err=>console.error('FileMeta:',err)
  );
  renderAll();
}
async function savePerson(p){await setDoc(doc(db,'people',p.id),p);}
async function deletePerson(id){await deleteDoc(doc(db,'people',id));}
async function saveMaintItem(i){await setDoc(doc(db,'maintenance',i.id),i);}
async function deleteMaintItem(id){await deleteDoc(doc(db,'maintenance',id));}

// ── Render ─────────────────────────────────────────────────────────────────────
function renderAll(){
  try{renderMetrics();renderAlerts();if(mainTab==='credentials')renderCreds();else renderMaint();}
  catch(e){console.error('Render error:',e);toast('Display error: '+e.message,'error');}
}
function renderMetrics(){
  const cE=people.filter(p=>worstStatus(p)==='expired').length;
  const cD=people.filter(p=>worstStatus(p)==='danger').length;
  const mO=maint.filter(i=>maintStatus(i)==='expired').length;
  const mD=maint.filter(i=>maintStatus(i)==='danger'||maintStatus(i)==='warn').length;
  $('metrics').innerHTML=`
    <div class="metric${metricFilter==='all-creds'?' active':''}" onclick="applyMetricFilter('all-creds','credentials')"><div class="mval">${people.length}</div><div class="mlbl">Staff tracked</div></div>
    <div class="metric${metricFilter==='expired-creds'?' active':''}" onclick="applyMetricFilter('expired-creds','credentials')"><div class="mval red">${cE}</div><div class="mlbl">Expired creds</div></div>
    <div class="metric${metricFilter==='danger-creds'?' active':''}" onclick="applyMetricFilter('danger-creds','credentials')"><div class="mval amber">${cD}</div><div class="mlbl">Expiring ≤30d</div></div>
    <div class="metric${metricFilter==='all-maint'?' active':''}" onclick="applyMetricFilter('all-maint','maintenance')"><div class="mval">${maint.length}</div><div class="mlbl">Maint. items</div></div>
    <div class="metric${metricFilter==='overdue-maint'?' active':''}" onclick="applyMetricFilter('overdue-maint','maintenance')"><div class="mval red">${mO}</div><div class="mlbl">Maint. overdue</div></div>
    <div class="metric${metricFilter==='due-maint'?' active':''}" onclick="applyMetricFilter('due-maint','maintenance')"><div class="mval amber">${mD}</div><div class="mlbl">Maint. due soon</div></div>`;
}
window.applyMetricFilter=(filter,tab)=>{
  metricFilter=metricFilter===filter?null:filter;
  document.querySelectorAll('.main-tab').forEach(b=>b.classList.remove('active'));
  document.querySelector(`.main-tab[data-tab="${tab}"]`).classList.add('active');
  mainTab=tab;
  const btn=$('header-add-btn');
  if(tab==='maintenance'){btn.textContent='+ Add item';btn.onclick=()=>openAddMaintModal();}
  else{btn.textContent='+ Add record';btn.onclick=()=>openAddModal();}
  if(tab==='credentials'){const sf=$('status-filter');if(filter==='expired-creds')sf.value='expired';else if(filter==='danger-creds')sf.value='danger';else sf.value='all';}
  renderAll();
};
function renderAlerts(){
  const ce=people.filter(p=>worstStatus(p)==='expired'),cd=people.filter(p=>worstStatus(p)==='danger'),mo=maint.filter(i=>maintStatus(i)==='expired');
  const ae=$('alert-expired'),ad=$('alert-danger'),am=$('alert-maint');
  if(ce.length){ae.innerHTML=`<strong>${ce.length} record${ce.length>1?'s have':' has'} expired credentials</strong> — ${ce.map(p=>`<em>${esc(fullName(p))}</em>`).join(', ')}.`;ae.classList.add('show');}else ae.classList.remove('show');
  if(cd.length){ad.innerHTML=`<strong>${cd.length} credential${cd.length>1?'s':''} expiring within 30 days</strong> — ${cd.map(p=>`<em>${esc(fullName(p))}</em>`).join(', ')}.`;ad.classList.add('show');}else ad.classList.remove('show');
  if(mo.length){am.innerHTML=`<strong>${mo.length} maintenance item${mo.length>1?'s are':' is'} overdue</strong> — ${mo.map(i=>`<em>${esc(i.name)}</em>`).join(', ')}.`;am.classList.add('show');}else am.classList.remove('show');
}

// ── CREDENTIALS ────────────────────────────────────────────────────────────────
function renderCreds(){
  $('cred-section').style.display='block';$('maint-section').style.display='none';
  const s=$('search').value.toLowerCase(),sf=$('status-filter').value,o=['expired','danger','warn','ok','none'];
  const f=people.filter(p=>{
    if(credTab!=='all'&&p.category!==credTab)return false;
    const name=fullName(p).toLowerCase();
    const specs=(p.specialties||[]).join(' ').toLowerCase()+(p.specialty||'').toLowerCase();
    if(s&&!name.includes(s)&&!specs.includes(s)&&!(p.role||'').toLowerCase().includes(s))return false;
    if(sf!=='all'&&worstStatus(p)!==sf)return false;
    return true;
  }).sort((a,b)=>o.indexOf(worstStatus(a))-o.indexOf(worstStatus(b)));
  const el=$('card-list');
  if(!f.length){el.innerHTML=`<div class="empty-state"><strong>${people.length===0?'No records yet':'Nothing matches'}</strong><span>${people.length===0?'Click "+ Add record" to get started.':'Try adjusting the filters.'}</span></div>`;return;}
  const providers=f.filter(p=>p.category!=='business');
  const businesses=f.filter(p=>p.category==='business');
  el.innerHTML=[...providers.map(renderProviderCard),...businesses.map(renderBusinessSection)].join('');
}

function renderProviderCard(p){
  const ws=worstStatus(p),cc=CAT_CLR[p.category],groups=DOC_GROUPS[p.category];
  const grouped={};for(const g of Object.keys(groups))grouped[g]=[];
  for(const d of(p.docs||[])){if(grouped[d.group]!==undefined)grouped[d.group].push(d);else{grouped['Other']=grouped['Other']||[];grouped['Other'].push(d);}}
  const ec=(p.docs||[]).filter(d=>docStatus(daysUntil(d.expiry))==='expired').length;
  const dc=(p.docs||[]).filter(d=>docStatus(daysUntil(d.expiry))==='danger').length;
  const secs=Object.entries(grouped).filter(([,d])=>d.length>0).map(([g,docs])=>`
    <div class="doc-group"><div class="grp-hdr">${esc(g)}</div><div class="doc-grid">${docs.map(d=>{
      const days=daysUntil(d.expiry),st=docStatus(days);
      return`<div class="doc-chip st-${st}">
        <div class="doc-type">${esc(d.type)}</div>
        ${d.licenseNo?`<div class="doc-licno">Lic #: ${esc(d.licenseNo)}</div>`:''}
        <div class="doc-date">${fmtDate(d.expiry)}</div>
        ${st!=='none'?`<div class="doc-st ${st}">${st==='ok'?'Current':statusLabel(days)}</div>`:''}
        ${d.notes?`<div class="doc-notes">${esc(d.notes)}</div>`:''}
        ${renderFilePills(p.id,d.id,d.type)}
      </div>`;}).join('')}</div></div>`).join('');
  const dob=p.dob?`<span class="meta-item">DOB: ${fmtDate(p.dob)}</span>`:'';
  const ssn=p.ssn4?`<span class="meta-item">SSN: ***-**-${esc(p.ssn4)}</span>`:'';
  const npi=p.npi?`<span class="meta-item">NPI: ${esc(p.npi)}</span>`:'';
  const name=fullName(p);
  return`<div class="pcard st-${ws}">
    <div class="pcard-hdr">
      <div class="avatar" style="background:${cc.bg};color:${cc.tx}">${initials(p)}</div>
      <div style="flex:1;min-width:0">
        <div class="pname">${esc(name)}<span class="badge bc-${p.category}">${CAT_LABEL[p.category]}</span>${ec>0?`<span class="badge bx">${ec} expired</span>`:''} ${dc>0?`<span class="badge bs">${dc} expiring soon</span>`:''}</div>
        <div class="pmeta">
          ${(p.specialties&&p.specialties.length?p.specialties:p.specialty?[p.specialty]:[]).map(s=>`<span class="spec-pill">${esc(s)}</span>`).join('')}
          ${p.role?`<span class="meta-item">${esc(p.role)}</span>`:''}
          ${npi}${dob}${ssn}${p.email?`<span class="meta-item">${esc(p.email)}</span>`:''}
        </div>
      </div>
      <div class="cactions">
        <button class="bg" onclick="toggleBody('pb-${p.id}',this)">▾ Show</button>
        <button class="bg" onclick="openAddDocModal('${p.id}')">+ Doc</button>
        <button class="bg" onclick="openEditModal('${p.id}')">Edit</button>
        <button class="bg bdel" onclick="confirmDelP('${p.id}','${esc(name)}')">Remove</button>
      </div>
    </div>
    <div class="pbody" id="pb-${p.id}" hidden>
      ${!(p.docs||[]).length?'<div class="empty-card">No documents yet. Click "+ Doc" to add credentials.</div>':secs}
    </div>
  </div>`;
}

function renderBusinessSection(p){
  const cc=CAT_CLR.business,docs=p.docs||[];
  const ec=docs.filter(d=>docStatus(daysUntil(d.expiry))==='expired').length;
  const dc=docs.filter(d=>docStatus(daysUntil(d.expiry))==='danger').length;
  const docCards=docs.map(d=>{
    const days=daysUntil(d.expiry),st=docStatus(days);
    const stClr={expired:'var(--red)',danger:'var(--amber)',warn:'#2563eb',ok:'var(--green)',none:'var(--t3)'};
    return`<div class="biz-doc-card st-b-${st}">
      <div class="biz-doc-top">
        <div>
          <div class="biz-doc-name">${esc(d.type)}</div>
          <div class="biz-doc-group">${esc(d.group)}</div>
          ${d.licenseNo?`<div class="biz-doc-licno">Lic #: ${esc(d.licenseNo)}</div>`:''}
        </div>
        <span class="biz-doc-status" style="color:${stClr[st]}">${statusText(days)}</span>
      </div>
      <div class="biz-doc-date">Expires: ${fmtDate(d.expiry)}</div>
      ${d.notes?`<div class="doc-notes" style="margin-top:4px">${esc(d.notes)}</div>`:''}
      ${renderFilePills(p.id,d.id,d.type)}
    </div>`;
  }).join('');
  const name=fullName(p)||p.name||'Business';
  return`<div class="biz-section">
    <div class="biz-header">
      <div class="avatar" style="background:${cc.bg};color:${cc.tx};font-size:12px">${initials(p)}</div>
      <div style="flex:1">
        <div class="biz-name">${esc(name)}<span class="badge bc-business">Business</span>${ec>0?`<span class="badge bx">${ec} expired</span>`:''} ${dc>0?`<span class="badge bs">${dc} expiring soon</span>`:''}</div>
        ${p.email?`<div class="pmeta">${esc(p.email)}</div>`:''}
      </div>
      <div class="cactions">
        <button class="bg" onclick="toggleBody('biz-docs-${p.id}',this)">▾ Show</button>
        <button class="bg" onclick="openAddDocModal('${p.id}')">+ Doc</button>
        <button class="bg" onclick="openEditModal('${p.id}')">Edit</button>
        <button class="bg bdel" onclick="confirmDelP('${p.id}','${esc(name)}')">Remove</button>
      </div>
    </div>
    <div class="biz-docs" id="biz-docs-${p.id}" hidden>
      ${!docs.length?'<div class="empty-card" style="padding:12px">No documents yet. Click "+ Doc" to add.</div>':docCards}
    </div>
  </div>`;
}

window.toggleBody=(id,btn)=>{const b=$(id);if(!b)return;b.hidden=!b.hidden;btn.textContent=b.hidden?'▾ Show':'▴ Hide';};
window.switchMainTab=el=>{
  document.querySelectorAll('.main-tab').forEach(b=>b.classList.remove('active'));
  el.classList.add('active');mainTab=el.dataset.tab;metricFilter=null;
  const btn=$('header-add-btn');
  if(mainTab==='maintenance'){btn.textContent='+ Add item';btn.onclick=()=>openAddMaintModal();}
  else{btn.textContent='+ Add record';btn.onclick=()=>openAddModal();}
  renderAll();
};
// Search boxes and filters call these from inline handlers, so they must be on window.
window.renderCreds=renderCreds; window.renderMaint=renderMaint;
window.switchCredTab=el=>{document.querySelectorAll('.cred-tab').forEach(b=>b.classList.remove('active'));el.classList.add('active');credTab=el.dataset.cat;metricFilter=null;renderCreds();};

// ── Person modal ───────────────────────────────────────────────────────────────
window.openAddModal=()=>{
  editId=null;$('pm-title').textContent='Add record';
  ['f-fname','f-mname','f-lname','f-npi','f-email','f-phone','f-dob','f-ssn4','f-empid'].forEach(id=>$(id)&&($(id).value=''));
  $('f-cat').value='md';onCatChange();buildDocSections('md',[]);openModal('person-modal');
};
window.openEditModal=id=>{
  const p=people.find(x=>x.id===id);if(!p)return;
  editId=id;$('pm-title').textContent='Edit record';
  $('f-fname').value=p.firstName||p.name||'';$('f-mname').value=p.middleName||'';$('f-lname').value=p.lastName||'';
  $('f-cat').value=p.category;$('f-npi').value=p.npi||'';$('f-email').value=p.email||'';
  $('f-phone').value=p.phone||'';$('f-dob').value=p.dob||'';$('f-ssn4').value=p.ssn4||'';
  if($('f-empid'))$('f-empid').value=p.employeeId||'';
  onCatChange(p.specialties||p.specialty||p.role||'');buildDocSections(p.category,p.docs||[]);openModal('person-modal');
};
// Build specialty checklist (multi-select)
function buildSpecialtyList(cat, selected){
  const list=SPECIALTIES[cat]||[];
  const sel=Array.isArray(selected)?selected:(selected?[selected]:[]);
  $('f-specialty-list').innerHTML=list.map(s=>`
    <label class="spec-check-row">
      <input type="checkbox" value="${esc(s)}"${sel.includes(s)?' checked':''}>
      <span>${esc(s)}</span>
    </label>`).join('');
}
function getSelectedSpecialties(){
  return [...document.querySelectorAll('#f-specialty-list input:checked')].map(i=>i.value);
}

window.onCatChange=(prefill)=>{
  const cat=$('f-cat').value;
  const specWrap=$('f-specialty-wrap'),roleWrap=$('f-role-wrap'),dobWrap=$('f-dobssn-wrap'),empWrap=$('f-empid-wrap');
  const npiLbl=$('f-npi-label-text'),npiStar=$('f-npi-req-star');
  const npiRequired=['md','do','od','nppa'];
  const hasDobSsn=['md','do','od','nppa','staff'];
  const hasEmpId=['staff'];

  if(cat==='business'){
    specWrap.style.display='none';roleWrap.style.display='block';
    npiLbl.textContent='Tax ID / EIN';npiStar.style.display='none';
    dobWrap.style.display='none';if(empWrap)empWrap.style.display='none';
  } else {
    specWrap.style.display='block';roleWrap.style.display='none';
    npiLbl.textContent='NPI #';
    npiStar.style.display=npiRequired.includes(cat)?'inline':'none';
    dobWrap.style.display=hasDobSsn.includes(cat)?'grid':'none';
    if(empWrap)empWrap.style.display=hasEmpId.includes(cat)?'block':'none';
    // Build checklist — prefill can be array or string (legacy)
    buildSpecialtyList(cat, prefill||[]);
  }
  if(prefill===undefined)buildDocSections(cat,[]);
};
function buildDocSections(cat,ex,containerId='doc-sections'){
  rowCtr=0;const g=DOC_GROUPS[cat];
  $(containerId).innerHTML=Object.entries(g).map(([gn,pr])=>{
    const gd=ex.filter(d=>d.group===gn);const rows=gd.length?gd:[null];
    return`<div class="dsec" data-group="${esc(gn)}" data-cat="${esc(cat)}">
      <div class="dsec-hdr"><div class="dsec-title">${esc(gn)}</div><button type="button" class="bg" onclick="addDocRow(this)">+ Add</button></div>
      <div class="drows">${rows.map(d=>buildDocRow(gn,cat,pr,d)).join('')}</div>
    </div>`;
  }).join('');
}
function buildDocRow(gn,cat,pr,ex){
  rowCtr++;
  const sv=ex&&pr.includes(ex.type)?ex.type:pr[0];
  const cv=ex&&!pr.includes(ex.type)?ex.type:'';
  return`<div class="doc-row">
    <select class="dr-type" onchange="onTC(this)">
      <option value="">Custom…</option>
      ${pr.map(t=>`<option value="${esc(t)}"${sv===t?' selected':''}>${esc(t)}</option>`).join('')}
    </select>
    <input type="text" class="dr-custom" placeholder="Custom name" value="${esc(cv)}" style="display:${cv?'block':'none'}">
    <input type="text" class="dr-licno" placeholder="License #" value="${esc(ex?.licenseNo||'')}">
    <input type="date" class="dr-date" value="${esc(ex?.expiry||'')}">
    <input type="text" class="dr-notes" placeholder="Notes" value="${esc(ex?.notes||'')}">
    <button type="button" class="bg bdel" onclick="this.closest('.doc-row').remove()">✕</button>
  </div>`;
}
window.onTC=sel=>{sel.parentElement.querySelector('.dr-custom').style.display=sel.value===''?'block':'none';};
window.addDocRow=btn=>{
  const s=btn.closest('.dsec'),pr=DOC_GROUPS[s.dataset.cat]?.[s.dataset.group]||[];
  const div=document.createElement('div');div.innerHTML=buildDocRow(s.dataset.group,s.dataset.cat,pr,null);
  s.querySelector('.drows').appendChild(div.firstElementChild);
};
function collectDocsFrom(containerId){
  const d=[];
  document.querySelectorAll(`#${containerId} .dsec`).forEach(s=>{
    const gn=s.dataset.group;
    s.querySelectorAll('.doc-row').forEach(r=>{
      const sel=r.querySelector('.dr-type').value,cust=r.querySelector('.dr-custom').value.trim();
      const licenseNo=r.querySelector('.dr-licno').value.trim();
      const exp=r.querySelector('.dr-date').value,notes=r.querySelector('.dr-notes').value.trim();
      const type=sel===''?cust:sel;
      if(type)d.push({id:uid(),group:gn,type,licenseNo:licenseNo||null,expiry:exp||null,notes});
    });
  });
  return d;
}
window.savePersonForm=async()=>{
  const firstName=$('f-fname').value.trim(),lastName=$('f-lname').value.trim(),middleName=$('f-mname').value.trim();
  if(!firstName&&!lastName){alert('Please enter at least a first or last name.');return;}
  const cat=$('f-cat').value,npi=$('f-npi').value.trim();
  const npiRequired=['md','do','od','nppa'];
  if(npiRequired.includes(cat)&&!npi){alert('NPI # is required for this category.');$('f-npi').focus();return;}
  const ssn4=$('f-ssn4').value.replace(/\D/g,'').slice(-4);
  const now=new Date().toISOString(),ex=editId?people.find(p=>p.id===editId):null;
  const name=[firstName,middleName,lastName].filter(Boolean).join(' ');
  const specialties=cat!=='business'?getSelectedSpecialties():[];
  const p={
    id:editId||uid(),name,firstName,middleName,lastName,category:cat,
    specialties,
    specialty:specialties.join(', '), // legacy field for backward compat
    role:cat==='business'?($('f-role').value.trim()):'',
    npi,employeeId:$('f-empid')?$('f-empid').value.trim():'',
    email:$('f-email').value.trim(),phone:$('f-phone').value.trim(),
    dob:$('f-dob').value||null,ssn4:ssn4||null,
    docs:collectDocsFrom('doc-sections'),createdAt:ex?.createdAt||now,updatedAt:now
  };
  try{await savePerson(p);closeModal('person-modal');toast(editId?'Record updated.':'Record added.');}
  catch(e){toast('Error: '+e.message,'error');}
};
window.confirmDelP=async(id,name)=>{if(!confirm(`Remove "${name}"?`))return;try{await deletePerson(id);toast('Record removed.');}catch(e){toast('Error.','error');}};

// ── Add Document modal ─────────────────────────────────────────────────────────
window.openAddDocModal=id=>{
  addDocPersonId=id;
  const p=people.find(x=>x.id===id);if(!p)return;
  $('adoc-title').textContent='Add document — '+esc(fullName(p)||p.name||'');
  buildDocSections(p.category,[],'adoc-sections');
  openModal('adoc-modal');
};
window.saveAddDocForm=async()=>{
  const p=people.find(x=>x.id===addDocPersonId);if(!p)return;
  const newDocs=collectDocsFrom('adoc-sections');
  if(!newDocs.length){alert('Please add at least one document.');return;}
  const updated={...p,docs:[...(p.docs||[]),...newDocs],updatedAt:new Date().toISOString()};
  try{await savePerson(updated);closeModal('adoc-modal');toast(`${newDocs.length} document${newDocs.length>1?'s':''} added.`);}
  catch(e){toast('Error: '+e.message,'error');}
};

// ── MAINTENANCE ────────────────────────────────────────────────────────────────
function renderMaint(){
  $('cred-section').style.display='none';$('maint-section').style.display='block';
  const o=['expired','danger','warn','ok','none'],s=$('maint-search').value.toLowerCase(),cf=$('maint-cat-filter').value;
  let f=maint.filter(i=>{
    if(cf!=='all'&&i.category!==cf)return false;
    if(s&&!i.name.toLowerCase().includes(s)&&!(i.location||'').toLowerCase().includes(s))return false;
    return true;
  }).sort((a,b)=>o.indexOf(maintStatus(a))-o.indexOf(maintStatus(b)));
  if(metricFilter==='overdue-maint')f=f.filter(i=>maintStatus(i)==='expired');
  else if(metricFilter==='due-maint')f=f.filter(i=>maintStatus(i)==='danger'||maintStatus(i)==='warn');
  const el=$('maint-list');
  if(!f.length){el.innerHTML=`<div class="empty-state"><strong>${maint.length===0?'No maintenance items yet':'Nothing matches'}</strong><span>${maint.length===0?'Click "+ Add item" to get started.':'Try adjusting the filters.'}</span></div>`;return;}
  const byC={};for(const i of f){const c=i.category||'Other';if(!byC[c])byC[c]=[];byC[c].push(i);}
  el.innerHTML=Object.entries(byC).map(([cat,items])=>`
    <div class="mcat-sec"><div class="mcat-hdr">${esc(cat)}</div>
    <div class="mgrid">${items.map(renderMaintCard).join('')}</div></div>`).join('');
}
function renderMaintCard(item){
  const st=maintStatus(item),days=maintDaysUntil(item),next=nextDueDate(item);
  const stLbl={expired:'Overdue',danger:'Due soon',warn:'Upcoming',ok:'On schedule',none:'Not scheduled'};
  const stClr={expired:'var(--red)',danger:'var(--amber)',warn:'#2563eb',ok:'var(--green)',none:'var(--t3)'};
  const icon=MAINT_ICON[item.category]||'⚙️';
  const daysTxt=days===null?'':(days<0?` (${Math.abs(days)}d overdue)`:days===0?' (today)':`(${days}d away)`);
  return`<div class="mcard st-b-${st}">
    <div class="mcard-hdr">
      <div class="micon">${icon}</div>
      <div style="flex:1;min-width:0"><div class="mname">${esc(item.name)}</div><div class="mmeta">${esc(item.location||'')}${item.serialNo?` · S/N: ${esc(item.serialNo)}`:''}</div></div>
      <div style="display:flex;gap:5px;flex-shrink:0">
        <button class="bg" onclick="openEditMaintModal('${item.id}')">Edit</button>
        <button class="bg" onclick="markDone('${item.id}')">✓ Done</button>
        <button class="bg bdel" onclick="confirmDelM('${item.id}','${esc(item.name)}')">✕</button>
      </div>
    </div>
    <div class="mdetails">
      <div class="mrow"><span class="mlbl">Frequency</span><span class="mval">${intLabel(item.intervalDays)}</span></div>
      <div class="mrow"><span class="mlbl">Last done</span><span class="mval">${fmtDate(item.lastDone)}</span></div>
      <div class="mrow"><span class="mlbl">Next due</span><span class="mval" style="color:${stClr[st]};font-weight:600">${fmtDate(next)}</span></div>
      ${days!==null?`<div class="mrow"><span class="mlbl">Status</span><span class="mval" style="color:${stClr[st]};font-weight:600">${stLbl[st]}${daysTxt}</span></div>`:''}
      ${item.notifyDays?`<div class="mrow"><span class="mlbl">Notify</span><span class="mval">${item.notifyDays}d before due</span></div>`:''}
      ${item.notes?`<div class="mrow"><span class="mlbl">Notes</span><span class="mval">${esc(item.notes)}</span></div>`:''}
    </div>
  </div>`;
}
window.openAddMaintModal=()=>{
  editMId=null;$('mm-title').textContent='Add maintenance item';
  ['m-name','m-location','m-serial','m-last-done','m-notes'].forEach(id=>$(id).value='');
  $('m-category').value='Diagnostic Equipment';$('m-interval-preset').value='90';
  $('m-custom-wrap').style.display='none';$('m-interval-custom').value='';$('m-notify-days').value='30';
  openModal('maint-modal');
};
window.openEditMaintModal=id=>{
  const item=maint.find(x=>x.id===id);if(!item)return;
  editMId=id;$('mm-title').textContent='Edit maintenance item';
  $('m-name').value=item.name||'';$('m-category').value=item.category||'Diagnostic Equipment';
  $('m-location').value=item.location||'';$('m-serial').value=item.serialNo||'';
  $('m-last-done').value=item.lastDone||'';$('m-notes').value=item.notes||'';$('m-notify-days').value=item.notifyDays||30;
  const pr=[1,7,30,90,180,365,730];
  if(pr.includes(parseInt(item.intervalDays))){$('m-interval-preset').value=String(item.intervalDays);$('m-custom-wrap').style.display='none';}
  else{$('m-interval-preset').value='0';$('m-interval-custom').value=item.intervalDays||'';$('m-custom-wrap').style.display='block';}
  openModal('maint-modal');
};
window.onIntChange=()=>{$('m-custom-wrap').style.display=$('m-interval-preset').value==='0'?'block':'none';};
window.saveMaintForm=async()=>{
  const name=$('m-name').value.trim();if(!name){alert('Please enter an item name.');return;}
  const pv=$('m-interval-preset').value,cv=$('m-interval-custom').value;
  const intervalDays=parseInt(pv==='0'?cv:pv)||0;if(!intervalDays){alert('Please enter a maintenance interval.');return;}
  const notifyDays=parseInt($('m-notify-days').value)||30;
  const now=new Date().toISOString(),ex=editMId?maint.find(i=>i.id===editMId):null;
  const item={id:editMId||uid(),name,category:$('m-category').value,location:$('m-location').value.trim(),serialNo:$('m-serial').value.trim(),lastDone:$('m-last-done').value||null,intervalDays,notifyDays,notes:$('m-notes').value.trim(),createdAt:ex?.createdAt||now,updatedAt:now};
  try{await saveMaintItem(item);closeModal('maint-modal');toast(editMId?'Item updated.':'Item added.');}
  catch(e){toast('Error: '+e.message,'error');}
};
window.markDone=async id=>{
  const item=maint.find(x=>x.id===id);if(!item)return;
  const today=new Date().toISOString().split('T')[0];
  try{await saveMaintItem({...item,lastDone:today,updatedAt:new Date().toISOString()});toast('Marked as done today ✓');}
  catch(e){toast('Error.','error');}
};
window.confirmDelM=async(id,name)=>{if(!confirm(`Remove "${name}"?`))return;try{await deleteMaintItem(id);toast('Item removed.');}catch(e){toast('Error.','error');}};

// ── Admin panel ────────────────────────────────────────────────────────────────
// Access control (who can use Credentialing, admin vs staff) is decided
// entirely by the Portal now — there is no in-app user list to manage here.
// This panel is for File Encryption Key setup only (admin-only).
window.openAdminPanel=()=>{openModal('admin-modal');};

// ── Export ─────────────────────────────────────────────────────────────────────
window.openExportModal=()=>{
  const pList=$('export-people-list');
  pList.innerHTML=people.map(p=>`
    <label class="pcheck-row">
      <input type="checkbox" class="exp-person-cb" value="${p.id}" checked>
      <span style="flex:1">${esc(fullName(p)||p.name)}</span>
      <span class="badge bc-${p.category}">${CAT_LABEL[p.category]}</span>
    </label>`).join('')||'<div style="font-size:12px;color:var(--t3)">No records yet.</div>';
  openModal('export-modal');
};
window.runExport=()=>{
  const fmt=$('export-format').value;
  const inclCreds=$('exp-creds').checked,inclMaint=$('exp-maint').checked;
  const statusFilter=$('export-status-filter').value;
  const selectedIds=[...document.querySelectorAll('.exp-person-cb:checked')].map(i=>i.value);
  if(!inclCreds&&!inclMaint){alert('Please select at least one section.');return;}
  if(fmt==='excel')exportExcel(inclCreds,inclMaint,statusFilter,selectedIds);
  else exportPDF(inclCreds,inclMaint,statusFilter,selectedIds);
};
function filterDocsForExport(docs,statusFilter){
  if(statusFilter==='all')return docs||[];
  return(docs||[]).filter(d=>{const st=docStatus(daysUntil(d.expiry));return statusFilter==='expired'?st==='expired':statusFilter==='danger'?['expired','danger'].includes(st):['expired','danger','warn'].includes(st);});
}
function exportExcel(inclCreds,inclMaint,statusFilter,selectedIds){
  const wb=XLSX.utils.book_new();
  if(inclCreds){
    const rows=[['Name','Category','Specialty/Role','NPI','Employee ID','Email','Document Type','Group','License #','Expiry Date','Status','Notes']];
    people.filter(p=>selectedIds.includes(p.id)).forEach(p=>{
      const docs=filterDocsForExport(p.docs,statusFilter);
      if(!docs.length){rows.push([fullName(p)||p.name,CAT_LABEL[p.category],p.specialty||p.role||'',p.npi||'',p.employeeId||'',p.email||'','','','','','','']);return;}
      docs.forEach(d=>{const days=daysUntil(d.expiry);rows.push([fullName(p)||p.name,CAT_LABEL[p.category],p.specialty||p.role||'',p.npi||'',p.employeeId||'',p.email||'',d.type,d.group,d.licenseNo||'',d.expiry||'',statusText(days),d.notes||'']);});
    });
    const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:22},{wch:14},{wch:22},{wch:14},{wch:12},{wch:24},{wch:28},{wch:22},{wch:16},{wch:14},{wch:14},{wch:24}];
    XLSX.utils.book_append_sheet(wb,ws,'Credentials');
  }
  if(inclMaint){
    const rows=[['Item Name','Category','Location','Serial/Model #','Last Done','Interval','Next Due','Notify (days)','Status','Notes']];
    maint.forEach(i=>{const days=maintDaysUntil(i),next=nextDueDate(i),st=maintStatus(i);const stLbl={expired:'Overdue',danger:'Due soon',warn:'Upcoming',ok:'On schedule',none:'Not scheduled'};rows.push([i.name,i.category||'',i.location||'',i.serialNo||'',i.lastDone||'',intLabel(i.intervalDays),next||'',i.notifyDays||'',stLbl[st],i.notes||'']);});
    const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:24},{wch:20},{wch:18},{wch:16},{wch:14},{wch:14},{wch:14},{wch:14},{wch:14},{wch:28}];
    XLSX.utils.book_append_sheet(wb,ws,'Maintenance');
  }
  XLSX.writeFile(wb,`Plessen_Credentials_${new Date().toISOString().split('T')[0]}.xlsx`);
  closeModal('export-modal');toast('Excel file downloaded.');
}
function exportPDF(inclCreds,inclMaint,statusFilter,selectedIds){
  const today=new Date().toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'});
  const stColor={expired:'#7f1d1d',danger:'#92400e',warn:'#1e40af',ok:'#166534',none:'#64748b'};
  const stBg={expired:'#fee2e2',danger:'#fef3c7',warn:'#dbeafe',ok:'#dcfce7',none:'#f1f5f9'};
  let credHtml='',maintHtml='';
  if(inclCreds){
    credHtml=`<h2 style="color:#1e3a8a;font-size:16px;margin:24px 0 12px;border-bottom:2px solid #bfdbfe;padding-bottom:8px">Credentials</h2>`;
    people.filter(p=>selectedIds.includes(p.id)).forEach(p=>{
      const docs=filterDocsForExport(p.docs,statusFilter);
      credHtml+=`<div style="margin-bottom:18px;border:1px solid #bfdbfe;border-radius:8px;overflow:hidden">
        <div style="background:#eff6ff;padding:10px 14px;border-bottom:1px solid #bfdbfe">
          <span style="font-weight:700;font-size:13px;color:#1e3a8a">${esc(fullName(p)||p.name)}</span>
          <span style="margin-left:8px;font-size:11px;color:#64748b">${esc(CAT_LABEL[p.category])} · ${esc(p.specialty||p.role||'')}${p.npi?' · NPI: '+esc(p.npi):''}${p.employeeId?' · EMP: '+esc(p.employeeId):''}</span>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px">
          <thead><tr style="background:#f8faff">
            <th style="padding:7px 10px;text-align:left;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0">Document</th>
            <th style="padding:7px 10px;text-align:left;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0">License #</th>
            <th style="padding:7px 10px;text-align:left;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0">Expiry</th>
            <th style="padding:7px 10px;text-align:left;color:#475569;font-weight:600;border-bottom:1px solid #e2e8f0">Status</th>
          </tr></thead>
          <tbody>${docs.length?docs.map(d=>{const days=daysUntil(d.expiry),st=docStatus(days);return`<tr><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${esc(d.type)}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${esc(d.licenseNo||'—')}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${fmtDate(d.expiry)}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9"><span style="background:${stBg[st]};color:${stColor[st]};padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600">${statusText(days)}</span></td></tr>`;}).join(''):`<tr><td colspan="4" style="padding:10px;color:#94a3b8;font-style:italic">No documents match the selected filter.</td></tr>`}</tbody>
        </table>
      </div>`;
    });
  }
  if(inclMaint){
    maintHtml=`<h2 style="color:#1e3a8a;font-size:16px;margin:24px 0 12px;border-bottom:2px solid #bfdbfe;padding-bottom:8px">Maintenance</h2>
    <table style="width:100%;border-collapse:collapse;font-size:12px;border:1px solid #bfdbfe;border-radius:8px;overflow:hidden">
      <thead><tr style="background:#eff6ff"><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Item</th><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Category</th><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Interval</th><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Last Done</th><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Next Due</th><th style="padding:8px 10px;text-align:left;color:#1e40af;font-weight:700;border-bottom:1px solid #bfdbfe">Status</th></tr></thead>
      <tbody>${maint.map(i=>{const days=maintDaysUntil(i),next=nextDueDate(i),st=maintStatus(i);const stLbl={expired:'Overdue',danger:'Due soon',warn:'Upcoming',ok:'On schedule',none:'Not scheduled'};return`<tr><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9"><strong>${esc(i.name)}</strong>${i.location?`<br><span style="color:#94a3b8;font-size:11px">${esc(i.location)}</span>`:''}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${esc(i.category||'')}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${intLabel(i.intervalDays)}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${fmtDate(i.lastDone)}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9">${fmtDate(next)}</td><td style="padding:7px 10px;border-bottom:1px solid #f1f5f9"><span style="background:${stBg[st]||'#f1f5f9'};color:${stColor[st]||'#64748b'};padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600">${stLbl[st]}</span></td></tr>`;}).join('')}</tbody>
    </table>`;
  }
  const html=`<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;margin:0;padding:32px;color:#0f172a}@media print{body{padding:16px}}
  #portalOverlay{position:fixed;inset:0;background:#fff;z-index:9999;
    display:flex;align-items:center;justify-content:center;transition:opacity .3s}
  .po-spinner{width:36px;height:36px;border:3px solid #dde3ec;border-top-color:#1a5fb4;
    border-radius:50%;animation:poSpin .7s linear infinite;margin:0 auto 12px}
  @keyframes poSpin{to{transform:rotate(360deg)}}
  #poLoading{text-align:center;color:#4a5568;font-size:13px}
  #poBlocked{text-align:center;max-width:380px;padding:36px;background:#fff;
    border-radius:12px;box-shadow:0 4px 32px rgba(0,0,0,.12);border:1px solid #dde3ec}
  .po-lock{font-size:40px;margin-bottom:12px}
  .po-title{font-size:17px;font-weight:700;color:#0f1923;margin-bottom:8px}
  .po-sub{font-size:13px;color:#4a5568;line-height:1.6;margin-bottom:16px}
  .po-countdown{font-size:11px;color:#94a3b8;margin-bottom:18px}
  .po-btn-crd{display:inline-block;padding:10px 20px;background:#1a5fb4;color:#fff;
    border-radius:8px;text-decoration:none;font-weight:700;font-size:13px}
  </style></head><body>
<div id="portalOverlay">
  <div id="poLoading"><div class="po-spinner"></div><div>Verifying portal session...</div></div>
  <div id="poBlocked" style="display:none">
    <div class="po-lock">🔒</div>
    <div class="po-title">Portal Sign-In Required</div>
    <div class="po-sub" id="poSub">This system requires you to sign in through the Plessen Management Portal first.</div>
    <div class="po-countdown" id="poCountdown">Redirecting in 5 seconds...</div>
    <a href="/" class="po-btn-crd">← Return to Portal</a>
  </div>
</div>
  <div style="display:flex;align-items:center;justify-content:space-between;border-bottom:3px solid #1e3a8a;padding-bottom:16px;margin-bottom:24px">
    <div><div style="font-size:10px;font-weight:700;color:#2563eb;text-transform:uppercase;letter-spacing:.1em">Plessen Ophthalmology</div><div style="font-size:22px;font-weight:700;color:#1e3a8a">Credential &amp; Maintenance Report</div></div>
    <div style="text-align:right;font-size:12px;color:#64748b">Generated: ${today}</div>
  </div>${credHtml}${maintHtml}</body></html>`;
  const win=window.open('','_blank');win.document.write(html);win.document.close();setTimeout(()=>{win.print();},600);
  closeModal('export-modal');
}

// ── Reminder ───────────────────────────────────────────────────────────────────
window.openReminderModal=()=>{
  $('person-checklist').innerHTML=people.map(p=>`<label class="pcheck-row"><input type="checkbox" value="${p.id}"><span style="flex:1">${esc(fullName(p)||p.name)}</span><span class="badge bc-${p.category}">${CAT_LABEL[p.category]}</span></label>`).join('')||'<div style="font-size:13px;color:var(--t3);padding:8px">No records yet.</div>';
  $('reminder-result').style.display='none';$('email-preview').classList.remove('show');
  updateTogBtns();openModal('reminder-modal');
};
window.toggleFilter=k=>{rF[k]=!rF[k];updateTogBtns();};
function updateTogBtns(){['expired','danger','warn'].forEach(k=>{const b=$('tog-'+k);b.className='toggle-btn';if(rF[k])b.classList.add('on-'+k);});}
function getTargets(){
  const ids=[...document.querySelectorAll('#person-checklist input:checked')].map(i=>i.value);
  const pool=ids.length?people.filter(p=>ids.includes(p.id)):people;
  const t=[];
  for(const p of pool)for(const d of(p.docs||[])){const days=daysUntil(d.expiry);if(days===null)continue;const st=docStatus(days);if(rF[st])t.push({person:p,doc:d,days,st});}
  return t;
}
function buildEmailHtml(targets,rName){
  const today=new Date().toLocaleDateString('en-US',{year:'numeric',month:'long',day:'numeric'});
  const exp=targets.filter(t=>t.days<0).length,dan=targets.filter(t=>t.days>=0&&t.days<=30).length;
  const rows=targets.map(t=>{
    const col=t.days<0?'#7f1d1d':t.days<=30?'#92400e':'#1e40af';
    const bg=t.days<0?'#fee2e2':t.days<=30?'#fef3c7':'#dbeafe';
    const lbl=t.days<0?`Expired ${Math.abs(t.days)}d ago`:t.days===0?'Expires TODAY':`Expires in ${t.days} days`;
    return`<tr><td style="padding:10px 14px;border-bottom:1px solid #eee;font-size:13px">${esc(fullName(t.person)||t.person.name)}</td><td style="padding:10px 14px;border-bottom:1px solid #eee;font-size:13px">${esc(t.doc.type)}</td><td style="padding:10px 14px;border-bottom:1px solid #eee;font-size:13px">${fmtDate(t.doc.expiry)}</td><td style="padding:10px 14px;border-bottom:1px solid #eee"><span style="background:${bg};color:${col};font-size:11px;font-weight:700;padding:3px 10px;border-radius:20px">${lbl}</span></td></tr>`;
  }).join('');
  return`<!DOCTYPE html><html><head><meta charset="utf-8"></head><body style="margin:0;background:#eff6ff;font-family:system-ui,sans-serif"><div style="max-width:700px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;border:1px solid #bfdbfe"><div style="background:#1e3a8a;padding:28px 32px"><div style="font-size:9px;font-weight:700;color:#93c5fd;text-transform:uppercase;letter-spacing:.12em;margin-bottom:4px">Plessen Ophthalmology</div><div style="font-size:20px;font-weight:700;color:#fff">Credential Reminder</div></div><div style="padding:28px 32px"><p style="font-size:15px;color:#1e3a8a;margin:0 0 8px;font-weight:600">Hello ${esc(rName)},</p><p style="font-size:13px;color:#555;line-height:1.6;margin:0 0 24px">${exp>0?`<strong style="color:#7f1d1d">${exp} credential${exp>1?'s have':' has'} expired.</strong> `:''}${dan>0?`<strong style="color:#92400e">${dan} expiring within 30 days.</strong>`:''}</p><table style="width:100%;border-collapse:collapse;border:1px solid #bfdbfe"><thead><tr style="background:#eff6ff"><th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:700;color:#1e40af;text-transform:uppercase">Person</th><th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:700;color:#1e40af;text-transform:uppercase">Document</th><th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:700;color:#1e40af;text-transform:uppercase">Expiry</th><th style="padding:9px 14px;text-align:left;font-size:11px;font-weight:700;color:#1e40af;text-transform:uppercase">Status</th></tr></thead><tbody>${rows}</tbody></table><p style="font-size:12px;color:#aaa;margin:20px 0 0">Plessen Ophthalmology · ${today}</p></div></div></body></html>`;
}
window.previewReminder=()=>{
  const t=getTargets(),rn=$('r-name').value.trim()||'Administrator';
  const res=$('reminder-result');res.style.display='block';
  if(!t.length){res.innerHTML='<div class="rbox info">No documents match the selected filters.</div>';$('email-preview').classList.remove('show');return;}
  lastHtml=buildEmailHtml(t,rn);res.innerHTML=`<div class="rbox ok">${t.length} document(s) included.</div>`;
  $('email-preview').classList.add('show');$('preview-frame').srcdoc=lastHtml;
};
window.openMailto=()=>{
  const re=$('r-email').value.trim();if(!re){alert('Please enter a recipient email.');return;}
  const t=getTargets();if(!t.length){alert('No documents match the filters.');return;}
  const exp=t.filter(x=>x.days<0).length,dan=t.filter(x=>x.days>=0&&x.days<=30).length;
  const subj=encodeURIComponent(`[Action Required] ${exp} Expired, ${dan} Expiring Soon — Plessen Ophthalmology`);
  const body=encodeURIComponent(['Credential expiration summary:','',...t.map(x=>`• ${fullName(x.person)||x.person.name} | ${x.doc.type} | ${fmtDate(x.doc.expiry)} | ${statusLabel(x.days)}`),'',`Plessen Ophthalmology · ${new Date().toLocaleDateString()}`].join('\n'));
  window.location.href=`mailto:${encodeURIComponent(re)}?subject=${subj}&body=${body}`;
};
window.copyHtml=()=>{if(!lastHtml)return;navigator.clipboard.writeText(lastHtml).then(()=>toast('HTML copied!')).catch(()=>alert('Copy failed.'));};
