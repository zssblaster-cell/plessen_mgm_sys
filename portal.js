// Plessen Management System — portal.js
// Loaded by index.html (portal). Moved out of the page unchanged (Phase 1 split, 2026-12-18).

// ════════════════════════════════════════════════════════════════════════════
// IMPORTS — only plessen-auth credentials exposed (in crypto.js)
// All sub-system credentials live in encrypted config.js
import { portalAuth, portalDb, loadConfig,
         loadLocations, isLocationAware, locationAccessMap, normalizeLocationCode,
         DEFAULT_LOCATIONS, LEGACY_LOCATION,
         logActivity, logFailedSignIn, setActivityActor, setActivityContext, diffFields,
         ACTIVITY_CATEGORIES,
         startSessionGuard, markSessionStart, takeSignOutNotice, bindSessionNote,
         validateSessionPolicy, normalizeSessionPolicy, SESSION_POLICY_DEFAULTS, SESSION_POLICY_LIMITS,
         SESSION_POLICY_DOC,
         INVENTORY_POLICY_DOC, INVENTORY_POLICY_DEFAULTS, INVENTORY_POLICY_LIMITS,
         validateInventoryPolicy, normalizeInventoryPolicy }
  from '/crypto.js';
import { signInWithEmailAndPassword, signOut, onAuthStateChanged,
         updatePassword, EmailAuthProvider, reauthenticateWithCredential,
         createUserWithEmailAndPassword, sendPasswordResetEmail }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { doc, getDoc, setDoc, getDocs, collection,
         updateDoc, deleteDoc, query, orderBy, writeBatch,
         onSnapshot, limit, startAfter, where, Timestamp }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';

const auth = portalAuth;
const db   = portalDb;
setActivityContext({ system: 'portal' });
// Set by doLogin so onAuthStateChanged can tell a real sign-in from a page
// reload with a remembered session (which is not logged as a new sign-in).
let signingIn = false;

const SEED_SYSTEMS = [
  { key:"equipment",     label:"Equipment Management", order:1, enabled:true,
    description:"Track, service, and manage all clinic equipment",
    color:"#1d4ed8", accent:"#dbeafe", path:"/equipment" },
  { key:"inventory",     label:"Inventory", order:2, enabled:true,
    description:"Monitor stock levels, medications, and medical supplies",
    color:"#0369a1", accent:"#e0f2fe", path:"/inventory" },
  { key:"credentialing", label:"Credentialing", order:3, enabled:true,
    description:"Manage staff licenses, certifications, and credentials",
    color:"#075985", accent:"#f0f9ff", path:"/credentialing" },
];

const COLOR_PALETTE = [
  { color:"#1d4ed8", accent:"#dbeafe", label:"Blue"       },
  { color:"#0369a1", accent:"#e0f2fe", label:"Sky"        },
  { color:"#075985", accent:"#f0f9ff", label:"Teal-Blue"  },
  { color:"#0f766e", accent:"#ccfbf1", label:"Teal"       },
  { color:"#15803d", accent:"#dcfce7", label:"Green"      },
  { color:"#7e22ce", accent:"#f3e8ff", label:"Purple"     },
  { color:"#be185d", accent:"#fce7f3", label:"Pink"       },
  { color:"#b45309", accent:"#fef3c7", label:"Amber"      },
  { color:"#dc2626", accent:"#fee2e2", label:"Red"        },
  { color:"#0f172a", accent:"#f1f5f9", label:"Navy"       },
];

// ════════════════════════════════════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════════════════════════════════════
let currentUser    = null;
let currentProfile = null;
let loadedSystems  = [];   // populated from Firestore systemConfigs
let allUsers       = [];
let loadedLocations = [];  // plessen-auth locations/{CODE}, all of them (enabled + disabled)
const enabledLocations = () => loadedLocations.filter(l => l.enabled !== false);
const locByCode = code => loadedLocations.find(l => l.code === code);

// auth + db come from crypto.js import

// Expose global handlers
const G = window;
G.doLogin=doLogin; G.doSignOut=doSignOut; G.toggleGear=toggleGear;
G.openChangePw=openChangePw; G.closeChangePw=closeChangePw; G.doChangePw=doChangePw;
G.sendOwnPasswordReset=sendOwnPasswordReset;
G.openUserMgmt=openUserMgmt; G.closeUserMgmt=closeUserMgmt;
G.openUserForm=openUserForm; G.closeUserForm=closeUserForm;
G.saveUser=saveUser; G.editUser=editUser; G.deleteUser=deleteUser; G.toggleUserActive=toggleUserActive;
G.openSystemMgr=openSystemMgr; G.closeSystemMgr=closeSystemMgr;
G.openSystemForm=openSystemForm; G.backToSystemsList=backToSystemsList;
G.toggleGenericFields=toggleGenericFields; G.toggleGenericPassVis=toggleGenericPassVis;
G.saveSystem=saveSystem; G.editSystem=editSystem; G.deleteSystem=deleteSystem;
G.toggleSystemEnabled=toggleSystemEnabled;
G.openLocationMgr=openLocationMgr; G.closeLocationMgr=closeLocationMgr;
G.openLocationForm=openLocationForm; G.closeLocationForm=closeLocationForm;
G.saveLocation=saveLocation; G.editLocation=editLocation; G.toggleLocationEnabled=toggleLocationEnabled;
G.openActivityLog=openActivityLog; G.closeActivityLog=closeActivityLog; G.renderActivityLog=renderActivityLog;
G.reloadActivityLog=reloadActivityLog; G.loadMoreActivity=loadMoreActivity; G.exportActivityCSV=exportActivityCSV;
G.toggleActivityRow=toggleActivityRow;
G.openSecurity=openSecurity; G.closeSecurity=closeSecurity; G.saveSecurity=saveSecurity;
G.resetSecurityDefaults=resetSecurityDefaults; G.previewSecurity=previewSecurity;

// ════════════════════════════════════════════════════════════════════════════
// REST API HELPERS
// ════════════════════════════════════════════════════════════════════════════
// ════════════════════════════════════════════════════════════════════════════
// SYSTEM CONFIGS — load display settings from Firestore + credentials from
// encrypted config.js via crypto.js. Merge into loadedSystems at runtime.
// ════════════════════════════════════════════════════════════════════════════
async function loadSystems() {
  // Locations registry (falls back to STX/STT if it doesn't exist yet)
  loadedLocations = await loadLocations();
  // Load display settings from Firestore
  const snap = await getDocs(query(collection(db,"systemConfigs"), orderBy("order")));

  // Load Firebase credentials from encrypted config.js
  let credentials = {};
  try {
    const configs = await loadConfig();
    credentials = configs || {};
  } catch(e) {
    // e.code comes from crypto.js (CONFIG_OUT_OF_DATE, CONFIG_DECRYPT_FAILED,
    // NOT_CONFIGURED…); fall back to e.name so the warning is never blank.
    console.warn("Could not load encrypted config:", e.code || e.name || "Error", "—", e.message || "(no message)");
  }

  if (snap.empty) {
    // First run — config-tool hasn't been run yet, show placeholder cards
    const CRED_FIELDS_FR = ['apiKey','authDomain','storageBucket','messagingSenderId','appId','measurementId'];
    loadedSystems = SEED_SYSTEMS.map(s => {
      const display = Object.fromEntries(Object.entries(s).filter(([k]) => !CRED_FIELDS_FR.includes(k)));
      return { ...display, ...(credentials[s.key] || {}) };
    });
    return true;
  }

  // Credential fields must ONLY come from decrypted config.js
  // Strip them from Firestore data defensively — even if old seeding left them there
  const CRED_FIELDS = ['apiKey','authDomain','storageBucket','messagingSenderId','appId','measurementId'];

  loadedSystems = snap.docs.map(d => {
    const raw     = d.data();
    const display = { id:d.id };
    // Copy only non-credential fields from Firestore
    for (const [k,v] of Object.entries(raw)) {
      if (!CRED_FIELDS.includes(k)) display[k] = v;
    }
    // Credentials come exclusively from decrypted config.js
    const creds = credentials[raw.key] || {};
    return { ...display, ...creds };
  });
  return false;
}

// Update left panel system list from loaded systems
function updateLoginPanel() {
  const el = document.getElementById("llSystems");
  if (!el) return;
  el.innerHTML = loadedSystems.filter(s=>s.enabled).map(s=>
    `<div class="ll-sys"><span class="ll-dot"></span>${s.label}</div>`
  ).join("");
}

// Access control is no longer synced into each sub-project — every sub-system
// now watches this person's own portal profile document LIVE and reads
// access.{systemKey} directly. Setting it here (in saveUser, below) is the
// only step needed; there is nothing left to push out to sub-projects.

// ════════════════════════════════════════════════════════════════════════════
// AUTH STATE
// ════════════════════════════════════════════════════════════════════════════
onAuthStateChanged(auth, async (fbUser) => {
  if (!fbUser) { showLogin(); return; }
  const snap = await getDoc(doc(db,"users",fbUser.uid));
  if (!snap.exists()) {
    if (fbUser.email==="anthony.jolly@plesseneye.com") {
      const profile={ uid:fbUser.uid, email:fbUser.email, displayName:"Anthony Jolly",
        role:"superuser", locations:["STX","STT"],
        access:{ equipment:{STX:"editor",STT:"editor"}, inventory:{STX:"editor",STT:"editor"}, credentialing:"editor" },
        active:true, createdAt:new Date().toISOString() };
      await setDoc(doc(db,"users",fbUser.uid), profile);
      currentUser=fbUser; currentProfile=profile;
      setActivityActor(profile);
      startSessionGuard({ profile, system:'portal', signOut: doSignOut });
      logActivity('users','superuser_bootstrapped',{ target: fbUser.email });
      if (signingIn) { signingIn=false; markSessionStart(fbUser.uid); logActivity('signin','success',{ target: fbUser.email }); }
      const firstRun = await loadSystems();
      showPortal(firstRun);
    } else {
      await logActivity('signin','blocked',{ target: fbUser.email, details:{ reason:'no portal profile' } });
      signingIn=false;
      await signOut(auth);
      showLoginErr("Your account has not been configured. Contact your administrator.");
    }
    return;
  }
  const profile = snap.data();
  setActivityActor(profile);
  if (!profile.active) {
    await logActivity('signin','blocked',{ target: fbUser.email, details:{ reason:'account deactivated' } });
    signingIn=false;
    await signOut(auth); showLoginErr("Your account has been deactivated."); return;
  }
  currentUser=fbUser; currentProfile=profile;
  if (signingIn) {
    signingIn=false;
    markSessionStart(fbUser.uid);
    logActivity('signin','success',{ target: fbUser.email,
      details: profile.role==='generic' ? { generic:true, system:profile.genericFor, location:profile.genericLocation||'' } : {} });
  }
  // Generic accounts bypass the portal dashboard entirely — every visit to
  // the portal sends them straight to their assigned system. Sub-systems
  // verify the live portal session themselves (no credentials to hand off),
  // so there's nothing more to do here than redirect. "Sign Out" inside the
  // sub-system is the correct way to end a generic session, not this page.
  if (profile.role === 'generic') {
    await loadSystems();
    const targetSys = loadedSystems.find(s => s.key === profile.genericFor);
    if (targetSys) {
      const base = targetSys.path || '/' + profile.genericFor;
      const loc  = profile.genericLocation ? `?loc=${encodeURIComponent(profile.genericLocation)}` : '';
      window.location.href = base + loc; return;
    }
  }
  startSessionGuard({ profile, system:'portal', signOut: doSignOut });
  const firstRun = await loadSystems();
  showPortal(firstRun);
});

// ════════════════════════════════════════════════════════════════════════════
// LOGIN / LOGOUT
// ════════════════════════════════════════════════════════════════════════════
async function doLogin() {
  const email = document.getElementById("loginEmail").value.trim();
  const pass  = document.getElementById("loginPass").value;
  if (!email||!pass) { showLoginErr("Both fields are required."); return; }
  const btn=document.getElementById("loginBtn");
  btn.disabled=true; btn.textContent="Signing in...";
  hideEl("loginErr");
  try {
    signingIn = true;
    await signInWithEmailAndPassword(auth, email, pass);
  } catch(e) {
    signingIn = false;
    logFailedSignIn(email, e.code || 'error', { system:'portal' });
    const msgs={"auth/wrong-password":"Incorrect password.","auth/user-not-found":"No account found.","auth/invalid-credential":"Invalid email or password.","auth/too-many-requests":"Too many attempts. Please wait."};
    showLoginErr(msgs[e.code]||e.message);
    btn.disabled=false; btn.textContent="Sign In";
  }
}
document.getElementById("loginPass").addEventListener("keydown",e=>{if(e.key==="Enter")doLogin();});
document.getElementById("loginEmail").addEventListener("keydown",e=>{if(e.key==="Enter")document.getElementById("loginPass").focus();});

async function doSignOut() {
  await logActivity('signin','signout',{ target: currentUser?.email || '' });
  await signOut(auth);
}

// ════════════════════════════════════════════════════════════════════════════
// SHOW SCREENS
// ════════════════════════════════════════════════════════════════════════════
function showLogin() {
  showEl("loginScreen"); hideEl("portalScreen");
  const notice = takeSignOutNotice();
  if (notice) {
    const el = document.getElementById("loginErr");
    showEl("loginErr"); el.textContent = notice;
    el.style.background = "#fffbeb"; el.style.borderColor = "#fde68a"; el.style.color = "#92400e";
  }
  document.getElementById("loginBtn").disabled=false;
  document.getElementById("loginBtn").textContent="Sign In";
}

// ── Generic login helpers ─────────────────────────────────────────────────────
function showSysFormErr(msg) { showEl('sysFormErr'); document.getElementById('sysFormErr').textContent=msg; }
function showLoginErr(msg) {
  const el = document.getElementById("loginErr");
  el.style.background = ""; el.style.borderColor = ""; el.style.color = "";
  showEl("loginErr"); el.textContent = msg;
}

function showPortal(isFirstRun) {
  hideEl("loginScreen"); showEl("portalScreen");
  const p=currentProfile;
  const h=new Date().getHours();
  document.getElementById("heroGreeting").textContent=
    `${h<12?"Good morning":h<17?"Good afternoon":"Good evening"}, ${(p.displayName||"").split(" ")[0]||"there"}`;
  document.getElementById("gearName").textContent=p.displayName||p.email;
  const myLocs = profileLocations(p);
  document.getElementById("gearRole").textContent=`${p.role} · ${myLocs.join(", ")||"no locations"}`;
  bindSessionNote(document.getElementById("gearSession"));
  const locLabel = document.getElementById("locLabel");
  if (locLabel) locLabel.textContent = myLocs.join(" · ") || "—";
  const isPriv=["superuser","admin"].includes(p.role);
  if (isPriv) { showEl("adminGearItems"); }
  if (p.role==="superuser") {
    document.getElementById("systemMgrBtn").style.display="";
    document.getElementById("locationMgrBtn").style.display="";
    document.getElementById("activityLogBtn").style.display="";
    document.getElementById("securityBtn").style.display="";
    seedLocationsIfMissing();
  }
  if (isFirstRun) showEl("setupBanner"); else hideEl("setupBanner");
  updateLoginPanel();
  renderCards();
}

// ════════════════════════════════════════════════════════════════════════════
// CARDS
// ════════════════════════════════════════════════════════════════════════════
const DEFAULT_SVG = `<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><rect x="8" y="8" width="40" height="40" rx="5" stroke="currentColor" stroke-width="2.5" fill="none"/><line x1="8" y1="20" x2="48" y2="20" stroke="currentColor" stroke-width="2" stroke-opacity=".4"/><rect x="14" y="28" width="12" height="3" rx="1.5" fill="currentColor" fill-opacity=".4"/><rect x="14" y="34" width="18" height="3" rx="1.5" fill="currentColor" fill-opacity=".3"/></svg>`;
const SYS_SVG={
  equipment:`<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><rect x="4" y="8" width="48" height="30" rx="4" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="8" y="12" width="40" height="22" rx="2" fill="currentColor" fill-opacity=".07"/><rect x="18" y="38" width="20" height="5" fill="currentColor" fill-opacity=".3"/><rect x="14" y="42" width="28" height="3" rx="1.5" fill="currentColor" fill-opacity=".2"/></svg>`,
  inventory:`<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><rect x="6" y="13" width="44" height="8" rx="3" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="6" y="25" width="44" height="8" rx="3" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="6" y="37" width="44" height="8" rx="3" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="10" y="16" width="14" height="2" rx="1" fill="currentColor" fill-opacity=".4"/><rect x="10" y="28" width="10" height="2" rx="1" fill="currentColor" fill-opacity=".4"/><rect x="10" y="40" width="16" height="2" rx="1" fill="currentColor" fill-opacity=".4"/></svg>`,
  credentialing:`<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><rect x="10" y="6" width="36" height="46" rx="4" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="15" y="14" width="26" height="3" rx="1.5" fill="currentColor" fill-opacity=".4"/><rect x="15" y="20" width="18" height="3" rx="1.5" fill="currentColor" fill-opacity=".3"/><circle cx="28" cy="34" r="7" stroke="currentColor" stroke-width="2" fill="none"/><path d="M25 34l2 2 4-4" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  procedures:`<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><rect x="8" y="8" width="40" height="40" rx="4" stroke="currentColor" stroke-width="2.5" fill="none"/><line x1="8" y1="20" x2="48" y2="20" stroke="currentColor" stroke-width="2" stroke-opacity=".3"/><rect x="16" y="4" width="4" height="12" rx="2" fill="currentColor" fill-opacity=".5"/><rect x="36" y="4" width="4" height="12" rx="2" fill="currentColor" fill-opacity=".5"/></svg>`,
  ordering:`<svg width="48" height="48" viewBox="0 0 56 56" fill="none"><path d="M8 12h4l6 22h20l6-16H18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="26" cy="44" r="3" stroke="currentColor" stroke-width="2.5"/><circle cx="38" cy="44" r="3" stroke="currentColor" stroke-width="2.5"/><path d="M34 18h8M38 14v8" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>`,
};
const ARROW_SVG=`<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M12 5l7 7-7 7"/></svg>`;

function renderCards() {
  const p=currentProfile;
  const isPriv=["superuser","admin"].includes(p.role);
  const grid=document.getElementById("cardsGrid");
  let html="";
  for (const sys of loadedSystems) {
    let userAccess, hasAccess;
    if (isLocationAware(sys)) {
      const m = locationAccessMap(p, sys.key);
      const codes = Object.keys(m).filter(c => locByCode(c)?.enabled !== false);
      userAccess = codes.length ? codes.map(c => `${c}:${m[c]}`).join(" ") : "none";
      hasAccess = isPriv || codes.length > 0;
    } else {
      userAccess = p.access?.[sys.key]||"none";
      hasAccess = isPriv||(userAccess!=="none");
    }
    const locked=!hasAccess;
    const icon=SYS_SVG[sys.key]||DEFAULT_SVG;
    if (!sys.enabled) {
      html+=`<div class="sys-card coming-soon" style="--card-color:${sys.color};--card-accent:${sys.accent}">
        <div class="card-top"><div class="card-icon">${icon}</div>
        <span style="font-size:10px;font-weight:700;background:#f1f5f9;color:#94a3b8;padding:3px 8px;border-radius:10px;letter-spacing:.5px">DISABLED</span></div>
        <div class="card-label">${sys.label}</div><div class="card-desc">${sys.description||""}</div>
        <div class="card-footer"><span class="card-status" style="color:#94a3b8;background:#f1f5f9">Disabled</span></div>
      </div>`;
      continue;
    }
    html+=`<div class="sys-card${locked?" locked":""}" style="--card-color:${sys.color};--card-accent:${sys.accent};cursor:${locked?"not-allowed":"pointer"}"
        onclick="${locked?"":"window.location.href='"+sys.path+"'"}">
      <div class="card-top"><div class="card-icon">${icon}</div><div class="card-arrow">${ARROW_SVG}</div></div>
      <div class="card-label">${sys.label}</div>
      <div class="card-desc">${sys.description||""}</div>
      <div class="card-footer">
        <span class="card-status">${locked?"No Access":"Open"}</span>
        ${isPriv?`<span style="font-size:11px;color:#94a3b8;font-family:'DM Mono',monospace">${userAccess}</span>`:""}
      </div>
    </div>`;
  }
  grid.innerHTML=html||`<div style="color:#94a3b8;padding:20px">No systems configured.</div>`;
}

// ════════════════════════════════════════════════════════════════════════════
// GEAR MENU
// ════════════════════════════════════════════════════════════════════════════
function toggleGear() {
  const m=document.getElementById("gearMenu");
  const b=document.getElementById("gearBtn");
  if (m.classList.contains("hidden")) { showEl("gearMenu"); b.classList.add("open"); }
  else { hideEl("gearMenu"); b.classList.remove("open"); }
}
document.addEventListener("click",e=>{
  if (!document.getElementById("gearWrap")?.contains(e.target)) {
    hideEl("gearMenu"); document.getElementById("gearBtn")?.classList.remove("open");
  }
});

// ════════════════════════════════════════════════════════════════════════════
// CHANGE PASSWORD
// ════════════════════════════════════════════════════════════════════════════
function openChangePw() {
  closeGear();
  ["pwCurrent","pwNew","pwConfirm"].forEach(id=>document.getElementById(id).value="");
  hideEl("pwErr"); hideEl("pwOk"); showEl("changePwModal");
}
function closeChangePw() { hideEl("changePwModal"); }
async function doChangePw() {
  const cur=document.getElementById("pwCurrent").value;
  const nw=document.getElementById("pwNew").value;
  const conf=document.getElementById("pwConfirm").value;
  hideEl("pwErr"); hideEl("pwOk");
  if (!cur||!nw) { showEl("pwErr"); document.getElementById("pwErr").textContent="All fields required."; return; }
  if (nw!==conf) { showEl("pwErr"); document.getElementById("pwErr").textContent="Passwords do not match."; return; }
  if (nw.length<8) { showEl("pwErr"); document.getElementById("pwErr").textContent="Min 8 characters."; return; }
  try {
    await reauthenticateWithCredential(currentUser, EmailAuthProvider.credential(currentUser.email, cur));
    await updatePassword(currentUser, nw);
    logActivity('account','password_changed',{ target: currentUser.email });
    showEl("pwOk"); setTimeout(closeChangePw,2000);
  } catch(e) {
    showEl("pwErr");
    document.getElementById("pwErr").textContent=
      (e.code==="auth/wrong-password"||e.code==="auth/invalid-credential")?"Current password incorrect.":
      e.code==="auth/too-many-requests"?"Too many attempts — wait a few minutes and try again.":
      e.code==="auth/password-does-not-meet-requirements"?"The new password doesn't meet the password rules.":e.message;
  }
}

// ════════════════════════════════════════════════════════════════════════════
// USER MANAGEMENT
// ════════════════════════════════════════════════════════════════════════════
async function openUserMgmt() {
  closeGear(); showEl("userMgmtModal");
  await loadUsers();
}
function closeUserMgmt() { hideEl("userMgmtModal"); }

async function loadUsers() {
  try {
    const snap=await getDocs(collection(db,"users"));
    allUsers=snap.docs.map(d=>({id:d.id,...d.data()}));
    await convertLegacyAccess();
    renderUsersTable();
  } catch(e) {
    document.getElementById("usersTableBody").innerHTML=`<tr><td colspan="6" style="color:#dc2626;padding:16px">${e.message}</td></tr>`;
  }
}

function renderUsersTable() {
  const rp={"superuser":"role-superuser","admin":"role-admin","staff":"role-staff","viewer":"role-viewer"};
  const rows=allUsers.map(u=>{
    const dots=loadedSystems.map(s=>{
      if (isLocationAware(s)) {
        const m = locationAccessMap(u, s.key);
        return enabledLocations().map(l=>{
          const a = m[l.code]||"none";
          const col=a==="none"?"#e2e8f0":a==="editor"?s.color:"#93c5fd";
          return `<span class="access-dot" style="background:${col}" title="${s.label} · ${l.code}: ${a}"></span>`;
        }).join("");
      }
      const a=u.access?.[s.key]||"none";
      const col=a==="none"?"#e2e8f0":a==="editor"?s.color:"#93c5fd";
      return `<span class="access-dot" style="background:${col}" title="${s.label}: ${a}"></span>`;
    }).join(`<span style="display:inline-block;width:6px"></span>`);
    return `<tr>
      <td style="font-weight:600">${esc(u.displayName||"—")}</td>
      <td style="font-family:'DM Mono',monospace;font-size:11px">${esc(u.email)}</td>
      <td><span class="role-pill ${rp[u.role]||"role-staff"}">${u.role}</span></td>
      <td><div class="access-dots">${dots}</div></td>
      <td><span style="font-size:11px;font-weight:700;padding:2px 8px;border-radius:5px;${u.active?"background:#dcfce7;color:#166534":"background:#fee2e2;color:#991b1b"}">${u.active?"Active":"Inactive"}</span></td>
      <td><div style="display:flex;gap:6px;flex-wrap:wrap">
        ${u.role==="superuser" && currentProfile?.role!=="superuser"
          ? `<span style="font-size:11px;color:#94a3b8">Superuser-only</span>`
          : `<button class="btn btn-ghost btn-xs" onclick="editUser('${u.id}')">Edit</button>
             ${u.id!==currentUser.uid
               ? `<button class="btn btn-ghost btn-xs" onclick="toggleUserActive('${u.id}')"
                    style="${u.active?"color:#b45309":"color:#15803d"}">${u.active?"Deactivate":"Activate"}</button>`
               : ""}
             ${u.id!==currentUser.uid && currentProfile?.role==="superuser"
               ? `<button class="btn btn-danger btn-xs" onclick="deleteUser('${u.id}')">Delete</button>`
               : ""}`}
      </div></td>
    </tr>`;
  }).join("")||`<tr><td colspan="6" style="text-align:center;color:#94a3b8;padding:24px">No users found.</td></tr>`;
  document.getElementById("usersTableBody").innerHTML=rows;
}

const accessSelect = (id, val) => `
      <select id="${id}" style="padding:5px 10px;border:1.5px solid #e2e8f0;border-radius:7px;font-family:'Plus Jakarta Sans',sans-serif;font-size:12px;color:#0f172a;background:#fff;outline:none">
        <option value="none"   ${val==="none"?"selected":""}>No Access</option>
        <option value="viewer" ${val==="viewer"?"selected":""}>Viewer</option>
        <option value="editor" ${val==="editor"?"selected":""}>Editor</option>
      </select>`;

// Location-based systems get one row per enabled location; others one row.
function buildAccessFields(currentAccess) {
  const fakeProfile = { access: currentAccess||{} };
  return loadedSystems.filter(s=>s.enabled).map(s=>{
    if (isLocationAware(s)) {
      const m = locationAccessMap(fakeProfile, s.key);
      return `
    <div class="access-row" style="flex-direction:column;align-items:stretch;gap:6px">
      <div style="display:flex;align-items:center;gap:8px">
        <div style="width:10px;height:10px;border-radius:50%;background:${s.color}"></div>
        <span style="font-size:13px;font-weight:600;color:#0f172a">${s.label}</span>
        <span style="font-size:10px;font-weight:700;color:#64748b;background:#f1f5f9;padding:2px 7px;border-radius:8px">PER LOCATION</span>
      </div>
      ${enabledLocations().map(l=>`
      <div style="display:flex;align-items:center;justify-content:space-between;padding-left:18px">
        <span style="font-size:12px;color:#334155;display:flex;align-items:center;gap:6px">
          <span style="width:8px;height:8px;border-radius:2px;background:${l.color||'#64748b'}"></span>${l.code} — ${l.name||''}</span>
        ${accessSelect(`access_${s.key}__${l.code}`, m[l.code]||"none")}
      </div>`).join("")}
    </div>`;
    }
    return `
    <div class="access-row">
      <div style="display:flex;align-items:center;gap:8px">
        <div style="width:10px;height:10px;border-radius:50%;background:${s.color}"></div>
        <span style="font-size:13px;font-weight:600;color:#0f172a">${s.label}</span>
      </div>
      ${accessSelect(`access_${s.key}`, typeof currentAccess?.[s.key]==="string" ? currentAccess[s.key] : "none")}
    </div>`;
  }).join("");
}

function openUserForm(uid) {
  // Only an existing superuser can grant the superuser role — hidden entirely
  // for everyone else, not just disabled (disabled options can still be set
  // programmatically in some browsers).
  const superOpt = document.getElementById("uRoleSuperuserOpt");
  if (superOpt) superOpt.style.display = currentProfile?.role==="superuser" ? "" : "none";
  if (!uid) {
    document.getElementById("editUserId").value="";
    document.getElementById("userFormTitle").textContent="Add User";
    document.getElementById("userFormSaveBtn").textContent="Create User";
    ["uName","uEmail","uPass"].forEach(id=>document.getElementById(id).value="");
    document.getElementById("uRole").value="staff";
    document.getElementById("passHint").textContent="Required for new users";
    showEl("uPassGroup"); hideEl("uPwPanel");
    lockGenericRole(false);
    document.getElementById("systemAccessFields").innerHTML=buildAccessFields({});
  }
  hideEl("userFormErr"); showEl("userFormModal");
}

function editUser(uid) {
  const u=allUsers.find(x=>x.id===uid);
  if (!u) return;
  // Non-superusers cannot open or edit an existing superuser's record at all —
  // not just prevented from selecting the role, blocked from viewing it.
  if (u.role==="superuser" && currentProfile?.role!=="superuser") {
    alert("Only a superuser can view or edit another superuser's account.");
    return;
  }
  const superOpt = document.getElementById("uRoleSuperuserOpt");
  if (superOpt) superOpt.style.display = currentProfile?.role==="superuser" ? "" : "none";
  document.getElementById("editUserId").value=uid;
  document.getElementById("userFormTitle").textContent="Edit User";
  document.getElementById("userFormSaveBtn").textContent="Save Changes";
  document.getElementById("uName").value=u.displayName||"";
  document.getElementById("uEmail").value=u.email;
  // Passwords of existing people can't be set from here (Firebase only lets a
  // person change their own) — the box is hidden and replaced by renderPwPanel.
  document.getElementById("uPass").value="";
  hideEl("uPassGroup");
  renderPwPanel(u);
  lockGenericRole(u.role==="generic");
  document.getElementById("uRole").value=u.role||"staff";
  document.getElementById("systemAccessFields").innerHTML=buildAccessFields(u.access||{});
  hideEl("userFormErr"); showEl("userFormModal");
}

// ════════════════════════════════════════════════════════════════════════════
// PASSWORD PANEL (Edit User) — own account: reset email. Someone else:
// superusers get the delete-and-re-add steps; admins are told a superuser must
// do it. Admins never open superuser records, so they never see those steps.
// ════════════════════════════════════════════════════════════════════════════
// Shared-device accounts keep role "generic" — it isn't a choice in the list,
// so the role is shown locked instead of silently becoming "" on save.
function lockGenericRole(isGeneric) {
  const sel = document.getElementById("uRole"), opt = document.getElementById("uRoleGenericOpt");
  if (opt) opt.style.display = isGeneric ? "" : "none";
  sel.disabled = !!isGeneric;
  sel.title = isGeneric ? "Shared-device accounts are managed in System Manager" : "";
}
const ACCESS_WORD = { editor:'Editor', viewer:'Viewer', admin:'Editor', staff:'Viewer' };
function accessSummary(u) {
  const acc = u.access || {}, out = [];
  for (const s of loadedSystems) {
    const v = acc[s.key];
    if (!v || v === 'none') continue;
    if (typeof v === 'object') {
      const parts = Object.entries(v).filter(([,lvl]) => lvl && lvl !== 'none')
        .map(([loc,lvl]) => `${loc} ${ACCESS_WORD[lvl] || lvl}`);
      if (parts.length) out.push(`${s.label}: ${parts.join(', ')}`);
    } else out.push(`${s.label}: ${ACCESS_WORD[v] || v}`);
  }
  return out;
}
function renderPwPanel(u) {
  const el = document.getElementById("uPwPanel");
  const own = u.id === currentUser?.uid;
  const isSuper = currentProfile?.role === "superuser";
  const acc = accessSummary(u);
  const accHtml = acc.length
    ? `<ul style="margin:4px 0 0 18px;padding:0">${acc.map(a=>`<li>${esc(a)}</li>`).join("")}</ul>`
    : `<div style="color:#64748b">No system access.</div>`;
  const title = t => `<div style="font-weight:700;color:#0f172a;margin-bottom:4px">${t}</div>`;
  if (own) {
    el.innerHTML = title("Your password") +
      `<div>We'll email a link to <strong>${esc(u.email)}</strong> to set a new password. You can also use Change Password in the gear menu.</div>
       <button type="button" class="btn btn-ghost btn-sm" id="pwResetBtn" style="margin-top:8px" onclick="sendOwnPasswordReset()">Send password reset email</button>
       <div id="pwResetMsg" class="field-hint" style="margin-top:6px"></div>`;
  } else if (!isSuper) {
    el.innerHTML = title("Changing this person's password") +
      `<div>A superuser must change this person's password. Ask a superuser and give them this person's name and email:
       <strong>${esc(u.displayName || "")}</strong> (${esc(u.email)}).</div>
       <div style="margin-top:8px;font-weight:600">Their current access</div>${accHtml}`;
  } else {
    const pid = auth.app?.options?.projectId || "";
    const consoleUrl = pid ? `https://console.firebase.google.com/project/${encodeURIComponent(pid)}/authentication/users` : "";
    const consoleLink = consoleUrl ? `<a href="${consoleUrl}" target="_blank" rel="noopener" style="color:#1d4ed8;font-weight:600">Firebase console → Authentication → Users</a>` : "Firebase console → plessen-auth → Authentication → Users";
    const generic = u.role === "generic";
    el.innerHTML = title(generic ? "Changing this shared-device password" : "Changing this person's password") +
      `<div style="margin-bottom:6px">Firebase only lets people change their own password, so it's done by re-creating the login:</div>
       <ol style="margin:0 0 0 18px;padding:0">
         <li>Note their access (listed below) — you'll set it again.</li>
         <li>Close this form and <strong>Delete</strong> them in the user list (type the email to confirm).</li>
         <li>In the ${consoleLink}, delete the login for <strong>${esc(u.email)}</strong>.</li>
         ${generic
           ? `<li>Gear → System Manager → edit the system → enter the new <strong>Shared Staff Password</strong> → Save. The shared account is re-created with it.</li>`
           : `<li><strong>Add User</strong> with the same email, the new password and the access below.</li>
              <li>Give them the password and ask them to change it (gear → Change Password).</li>`}
       </ol>
       <div style="margin-top:8px;font-weight:600">Their current access</div>${accHtml}`;
  }
  showEl("uPwPanel");
}
async function sendOwnPasswordReset() {
  const btn = document.getElementById("pwResetBtn"), msg = document.getElementById("pwResetMsg");
  if (!currentUser?.email) return;
  btn.disabled = true; msg.style.color = ""; msg.textContent = "Sending…";
  try {
    await sendPasswordResetEmail(auth, currentUser.email);
    logActivity('account', 'password_reset_sent', { target: currentUser.email });
    msg.style.color = "#166534";
    msg.textContent = `Sent. Check ${currentUser.email} (and the spam folder) for the link.`;
  } catch (e) {
    msg.style.color = "#dc2626";
    msg.textContent = "Couldn't send: " + (e.code || e.message);
    btn.disabled = false;
  }
}

// Active/Inactive — reversible. Every sub-system watches the profile LIVE, so
// deactivating kicks the person out of any open system within seconds, and
// reactivating restores access on their next visit.
async function toggleUserActive(uid) {
  const u = allUsers.find(x=>x.id===uid);
  if (!u) return;
  if (uid===currentUser.uid) { alert("You can't deactivate your own account."); return; }
  if (u.role==="superuser" && currentProfile?.role!=="superuser") { alert("Only a superuser can change another superuser's status."); return; }
  const next = !u.active;
  if (!next && !confirm(`Deactivate ${u.email}?\n\nThey will be signed out of every system within seconds. You can reactivate them at any time.`)) return;
  try {
    await updateDoc(doc(db,"users",uid), { active:next, updatedAt:new Date().toISOString() });
    logActivity('users', next ? 'activated' : 'deactivated', { target: u.email });
    await loadUsers();
  } catch(e) { alert("Error: "+e.message); }
}

// Delete — permanent. Removes the portal profile, which ends access everywhere
// immediately. The login account in plessen-auth → Authentication can't be
// deleted from a browser (needs admin privileges), so it's left for manual
// cleanup; on its own it has no access to anything.
async function deleteUser(uid) {
  const u = allUsers.find(x=>x.id===uid);
  if (!u) return;
  if (currentProfile?.role!=="superuser") { alert("Only a superuser can delete users."); return; }
  if (uid===currentUser.uid) { alert("You can't delete your own account."); return; }
  const typed = prompt(`Permanently delete ${u.email}?\n\nTheir profile and all system access will be removed. This cannot be undone (use Deactivate for a temporary block).\n\nType the email address to confirm:`);
  if (typed===null) return;
  if (typed.trim().toLowerCase()!==String(u.email).toLowerCase()) { alert("Email didn't match — nothing was deleted."); return; }
  try {
    await deleteDoc(doc(db,"users",uid));
    logActivity('users','deleted',{ target: u.email, details:{ role: u.role, access: u.access } });
    await loadUsers();
    let copied = false;
    try { await navigator.clipboard.writeText(u.email); copied = true; } catch(_) {}
    alert(`✓ ${u.email} deleted — access removed from all systems.\n\nOne manual step left: remove the leftover login account in\nFirebase console → plessen-auth → Authentication → Users.\n` + (copied ? "(Email copied to your clipboard.)" : ""));
  } catch(e) { alert("Error: "+e.message); }
}

function closeUserForm() { hideEl("userFormModal"); }

// Every location where this person has any access in any location-based system.
function profileLocations(p) {
  const set = new Set();
  for (const s of loadedSystems) {
    if (!isLocationAware(s)) continue;
    Object.keys(locationAccessMap(p, s.key)).forEach(c => set.add(c));
  }
  const order = c => loadedLocations.findIndex(l => l.code === c);
  return [...set].sort((a,b) => order(a) - order(b));
}

// One-time upgrade: profiles saved before locations hold a single access
// string per location-based system — rewrite it as { STX: level }.
async function convertLegacyAccess() {
  const isSuper = currentProfile?.role === "superuser";
  const awareKeys = loadedSystems.filter(isLocationAware).map(s => s.key);
  const batch = writeBatch(db);
  let n = 0;
  for (const u of allUsers) {
    if (u.role === "superuser" && !isSuper) continue;   // rules: superuser records are superuser-only
    let changed = false;
    const access = { ...(u.access || {}) };
    for (const k of awareKeys) {
      if (typeof access[k] === "string") { access[k] = locationAccessMap(u, k); changed = true; }
    }
    if (!changed) continue;
    const update = { access, locations: profileLocations({ access }), updatedAt: new Date().toISOString() };
    if (u.role === "generic" && u.genericFor && awareKeys.includes(u.genericFor) && !u.genericLocation) {
      update.genericLocation = LEGACY_LOCATION;
    }
    batch.update(doc(db, "users", u.id), update);
    Object.assign(u, update);
    n++;
  }
  if (n) {
    try { await batch.commit(); logActivity('users','access_converted',{ details:{ profiles:n, to:'per-location (existing access → '+LEGACY_LOCATION+')' } }); }
    catch(e) { console.warn("[locations] legacy access conversion failed:", e.code || e.message); }
  }
}

// ── LOCATIONS REGISTRY (superusers) ─────────────────────────────────────────
async function seedLocationsIfMissing() {
  try {
    const snap = await getDocs(collection(db, "locations"));
    if (!snap.empty) return;
    const batch = writeBatch(db);
    for (const l of DEFAULT_LOCATIONS) batch.set(doc(db, "locations", l.code), { ...l, createdAt: new Date().toISOString() });
    await batch.commit();
    logActivity('locations','seeded',{ details:{ locations: DEFAULT_LOCATIONS.map(l=>l.code) } });
    loadedLocations = await loadLocations();
  } catch(e) { console.warn("[locations] could not seed registry:", e.code || e.message); }
}

function openLocationMgr() { closeGear(); renderLocationsList(); hideEl("locFormWrap"); showEl("locationMgrModal"); }
function closeLocationMgr() { hideEl("locationMgrModal"); }

function renderLocationsList() {
  const users = allUsers.length ? allUsers : null;
  document.getElementById("locationsList").innerHTML = loadedLocations.map(l => `
    <div class="sys-mgr-card">
      <div class="sys-color-dot" style="background:${l.color||'#64748b'}"></div>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:700;color:#0f172a">${l.name||l.code}
          <span style="font-size:10px;font-family:'DM Mono',monospace;color:#94a3b8;margin-left:6px">${l.code}</span>
          ${l.enabled===false?'<span style="font-size:10px;font-weight:700;color:#991b1b;background:#fee2e2;padding:1px 7px;border-radius:8px;margin-left:6px">DISABLED</span>':''}
        </div>
        <div style="font-size:11px;color:#64748b;font-family:'DM Mono',monospace">data: sites/${l.code}/… · accounts: {system}-${l.code.toLowerCase()}-admin@</div>
      </div>
      <label class="toggle-wrap" title="${l.enabled!==false?"Disable":"Enable"} location">
        <input type="checkbox" ${l.enabled!==false?"checked":""} onchange="toggleLocationEnabled('${l.code}',this.checked)">
        <span class="toggle-track"></span>
      </label>
      <button class="btn btn-ghost btn-xs" onclick="editLocation('${l.code}')">Edit</button>
    </div>`).join("") || `<div style="color:#94a3b8;font-size:13px;padding:16px">No locations.</div>`;
}

function openLocationForm(loc) {
  document.getElementById("editLocCode").value = loc?.code || "";
  document.getElementById("locFormTitle").textContent = loc ? `Edit ${loc.code}` : "Add Location";
  document.getElementById("locCode").value = loc?.code || "";
  document.getElementById("locCode").disabled = !!loc;
  document.getElementById("locName").value = loc?.name || "";
  document.getElementById("locColor").value = loc?.color || "#7e22ce";
  document.getElementById("locOrder").value = loc?.order || loadedLocations.length + 1;
  hideEl("locFormErr"); showEl("locFormWrap");
}
function closeLocationForm() { hideEl("locFormWrap"); }
function editLocation(code) { const l = locByCode(code); if (l) openLocationForm(l); }

async function saveLocation() {
  const existing = document.getElementById("editLocCode").value;
  const code = normalizeLocationCode(existing || document.getElementById("locCode").value);
  const name = document.getElementById("locName").value.trim();
  const err = m => { showEl("locFormErr"); document.getElementById("locFormErr").textContent = m; };
  hideEl("locFormErr");
  if (code.length < 2) return err("Code must be 2–8 letters or digits (e.g. STT).");
  if (!name) return err("Name is required.");
  if (!existing && locByCode(code)) return err(`${code} already exists.`);
  const data = {
    code, name,
    color: document.getElementById("locColor").value || "#64748b",
    order: parseInt(document.getElementById("locOrder").value) || loadedLocations.length + 1,
    enabled: existing ? (locByCode(code)?.enabled !== false) : true,
    updatedAt: new Date().toISOString(),
    ...(existing ? {} : { createdAt: new Date().toISOString() })
  };
  const btn = document.getElementById("locSaveBtn");
  btn.disabled = true;
  try {
    const before = locByCode(code);
    await setDoc(doc(db, "locations", code), data, { merge: true });
    logActivity('locations', existing ? 'updated' : 'created', { target: code,
      details: existing ? diffFields(before, data, ['name','color','order']) : { name: data.name, color: data.color } });
    loadedLocations = await loadLocations();
    renderLocationsList(); closeLocationForm(); renderCards();
    if (!existing) alert(`✓ ${code} added.\n\nNext: create its service accounts in each location-based system's Firebase project ` +
      `(e.g. equipment-${code.toLowerCase()}-admin@ / equipment-${code.toLowerCase()}-viewer@, inventory-${code.toLowerCase()}-admin@ / inventory-${code.toLowerCase()}-viewer@), ` +
      `then enter their passwords in /config-tool and Generate.`);
  } catch(e) { err(e.message); }
  btn.disabled = false;
}

async function toggleLocationEnabled(code, enabled) {
  if (!enabled && !confirm(`Disable ${code}?\n\nIts data is kept, but nobody can open it until it's enabled again.`)) { renderLocationsList(); return; }
  try {
    await setDoc(doc(db, "locations", code), { enabled, updatedAt: new Date().toISOString() }, { merge: true });
    logActivity('locations', enabled ? 'enabled' : 'disabled', { target: code });
    loadedLocations = await loadLocations();
    renderLocationsList(); renderCards();
  } catch(e) { alert("Could not update: " + e.message); renderLocationsList(); }
}

// Delete a login account this save just created. Allowed without admin
// privileges because we hold that new account's own ID token.
async function rollbackNewAccount(idToken) {
  try {
    const key = auth.app?.options?.apiKey;
    const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:delete?key=${key}`,
      { method:"POST", headers:{"Content-Type":"application/json"}, body: JSON.stringify({ idToken }) });
    return res.ok;
  } catch(_) { return false; }
}

// "Email already in use" → is it an orphan (login account with no profile)?
// Verifies ownership with the password typed in the form, then returns its
// uid so saveUser can attach the profile. Returns null if cancelled/blocked.
async function repairOrphanAccount(apiKey, email, pass) {
  const res = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${apiKey}`,
    { method:"POST", headers:{"Content-Type":"application/json"},
      body: JSON.stringify({ email, password:pass, returnSecureToken:false }) });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(`A login account for ${email} already exists, but the password entered doesn't match it. ` +
      `Delete ${email} in Firebase → plessen-auth → Authentication, then create the user again.`);
  }
  const existing = await getDoc(doc(db,"users",data.localId));
  if (existing.exists()) {
    throw new Error(`${email} already has a portal profile — find them in the user list and use Edit instead.`);
  }
  const ok = confirm(`A login account for ${email} already exists but has no portal profile (orphaned account).\n\nAttach a profile to it with the role and access you selected?`);
  return ok ? data.localId : null;
}

async function saveUser() {
  const uid=document.getElementById("editUserId").value;
  const name=document.getElementById("uName").value.trim();
  const email=document.getElementById("uEmail").value.trim();
  const pass=document.getElementById("uPass").value;
  let role=document.getElementById("uRole").value;
  // Defense in depth: an existing shared-device account always stays generic.
  if (uid && allUsers.find(x=>x.id===uid)?.role==="generic") role="generic";
  hideEl("userFormErr");
  if (!name||!email) { showEl("userFormErr"); document.getElementById("userFormErr").textContent="Name and email required."; return; }
  if (!uid&&!pass)   { showEl("userFormErr"); document.getElementById("userFormErr").textContent="Password required for new users."; return; }
  if (pass&&pass.length<8) { showEl("userFormErr"); document.getElementById("userFormErr").textContent="Min 8 characters."; return; }
  // Hard guard — defense in depth even though the option is hidden in the UI.
  // Only an existing superuser may grant or hold the superuser role.
  if (role==="superuser" && currentProfile?.role!=="superuser") {
    showEl("userFormErr"); document.getElementById("userFormErr").textContent="Only a superuser can grant the superuser role.";
    return;
  }
  if (role==="superuser") {
    const ok = confirm(`Grant Superuser to ${name || email}?\n\nThis gives full System Manager access — adding systems, service account credentials, and GitHub deployment. This is not reversible by anyone except another superuser.`);
    if (!ok) return;
  }
  // Start from the stored access so systems/locations not shown in the form
  // (disabled ones) keep their values instead of being wiped.
  const existingUser = uid ? allUsers.find(x=>x.id===uid) : null;
  const access = JSON.parse(JSON.stringify(existingUser?.access || {}));
  for (const s of loadedSystems) {
    if (!s.enabled) continue;
    if (isLocationAware(s)) {
      const m = locationAccessMap({access}, s.key);  // converts a legacy string
      for (const l of enabledLocations()) {
        const v = document.getElementById(`access_${s.key}__${l.code}`)?.value || "none";
        if (v==="none") delete m[l.code]; else m[l.code]=v;
      }
      access[s.key] = m;
    } else {
      access[s.key] = document.getElementById("access_"+s.key)?.value||"none";
    }
  }
  const locs = profileLocations({access});
  const btn=document.getElementById("userFormSaveBtn");
  btn.disabled=true; btn.textContent="Saving...";
  // Set when THIS save created a brand-new login account — used to roll it
  // back if the profile write fails, so no orphaned account is left behind.
  let rollbackIdToken = null;
  let attachedOrphan = false;
  try {
    let fbUid=uid;
    if (!uid) {
      // Created via REST so the admin's own signed-in session is never disturbed —
      // createUserWithEmailAndPassword would otherwise auto-sign-in as the new user.
      const portalApiKey = auth.app?.options?.apiKey;
      if (!portalApiKey) throw new Error("Portal API key unavailable.");
      const createRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${portalApiKey}`,
        { method:"POST", headers:{"Content-Type":"application/json"},
          body: JSON.stringify({ email, password:pass, returnSecureToken:true }) }
      );
      const createData = await createRes.json();
      if (createRes.ok) {
        fbUid = createData.localId;
        rollbackIdToken = createData.idToken;
      } else if ((createData.error?.message||"").startsWith("EMAIL_EXISTS")) {
        // A login account already exists for this email. If it has no profile
        // it's an orphan (console-created, or a failed earlier attempt) —
        // offer to attach a profile, verified with the password typed above.
        fbUid = await repairOrphanAccount(portalApiKey, email, pass);
        if (!fbUid) { btn.disabled=false; btn.textContent="Create User"; return; }
        attachedOrphan = true;
      } else {
        throw new Error(createData.error?.message || "Could not create account.");
      }
    }
    // This is the ONLY step that matters now — every sub-system watches this
    // document LIVE and reads access.{systemKey} directly. There is nothing
    // left to sync out to sub-projects.
    try {
      if (uid) {
        // Existing user: updateDoc REPLACES each field it names — so `access`
        // is written whole and a location set to "No Access" is really gone.
        // (A merge would keep the old entry.) Status is changed only with the
        // Activate/Deactivate button — editing never silently re-activates.
        await updateDoc(doc(db,"users",fbUid),{
          email, displayName:name, role, locations:locs, access,
          updatedAt:new Date().toISOString()
        });
      } else {
        await setDoc(doc(db,"users",fbUid),{
          uid:fbUid, email, displayName:name, role, locations:locs, access,
          active:true, createdAt:new Date().toISOString(), updatedAt:new Date().toISOString()
        });
      }
    } catch(profileErr) {
      if (rollbackIdToken) {
        const rolledBack = await rollbackNewAccount(rollbackIdToken);
        logActivity('users','create_failed',{ target: email, details:{ error: profileErr.message, loginRemoved: rolledBack } });
        throw new Error("Profile could not be saved (" + profileErr.message + "). " +
          (rolledBack ? "The new login account was removed — nothing was left behind."
                      : "The new login account could NOT be removed automatically — delete " + email + " in Firebase → plessen-auth → Authentication."));
      }
      throw profileErr;
    }
    rollbackIdToken = null;
    if (uid) {
      const changes = diffFields(
        { name: existingUser?.displayName, email: existingUser?.email, role: existingUser?.role, access: existingUser?.access },
        { name, email, role, access });
      if (Object.keys(changes).length) logActivity('users','updated',{ target: email, details: changes });
    } else {
      logActivity('users', attachedOrphan ? 'orphan_attached' : 'created', { target: email, details:{ name, role, access } });
    }
    btn.textContent="✓ Saved";
    await loadUsers();
    setTimeout(()=>{ btn.disabled=false; btn.textContent=uid?"Save Changes":"Create User"; },1200);
  } catch(e) {
    showEl("userFormErr"); document.getElementById("userFormErr").textContent=e.message;
    btn.disabled=false; btn.textContent=uid?"Save Changes":"Create User";
  }
}

// ════════════════════════════════════════════════════════════════════════════
// SYSTEM MANAGER
// ════════════════════════════════════════════════════════════════════════════
function openSystemMgr() {
  closeGear(); renderSystemsList();
  showEl("sysMgrList"); hideEl("sysMgrForm");
  showEl("systemMgrModal");
}
function closeSystemMgr() { hideEl("systemMgrModal"); }
function backToSystemsList() {
  renderSystemsList(); showEl("sysMgrList"); hideEl("sysMgrForm");
}

function renderSystemsList() {
  document.getElementById("systemsList").innerHTML=loadedSystems.map(s=>`
    <div class="sys-mgr-card">
      <div class="sys-color-dot" style="background:${s.color}"></div>
      <div style="flex:1;min-width:0">
        <div style="font-size:13px;font-weight:700;color:#0f172a">${s.label}
          <span style="font-size:10px;font-family:'DM Mono',monospace;color:#94a3b8;margin-left:6px">${s.key}</span>
        </div>
        <div style="font-size:11px;color:#64748b;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${s.projectId||"—"}</div>
      </div>
      <label class="toggle-wrap" title="${s.enabled?"Disable":"Enable"} system">
        <input type="checkbox" ${s.enabled?"checked":""} onchange="toggleSystemEnabled('${s.key}',this.checked)">
        <span class="toggle-track"></span>
      </label>
      <button class="btn btn-ghost btn-xs" onclick="editSystem('${s.key}')">Edit</button>
      <button class="btn btn-danger btn-xs" onclick="deleteSystem('${s.key}')">Delete</button>
    </div>`).join("")||`<div style="color:#94a3b8;font-size:13px;padding:16px">No systems configured.</div>`;
}

function buildColorSwatches(selected) {
  return COLOR_PALETTE.map(c=>`
    <div class="color-swatch${c.color===selected?" selected":""}"
         style="background:${c.color}"
         title="${c.label}"
         onclick="selectColor('${c.color}','${c.accent}')"></div>`
  ).join("");
}

window.selectColor = function(color, accent) {
  document.getElementById("sysColor").value=color;
  document.getElementById("sysAccent").value=accent;
  document.querySelectorAll(".color-swatch").forEach(el=>{
    el.classList.toggle("selected", el.style.background===color||el.style.background===color.toLowerCase());
  });
};

function openSystemForm(sys) {
  document.getElementById("editSysKey").value=sys?.key||"";
  document.getElementById("sysFormTitle").textContent=sys?"Edit System":"Add System";
  document.getElementById("sysFormSaveBtn").textContent=sys?"Save Changes":"Add System";
  document.getElementById("sysKey").value=sys?.key||"";
  document.getElementById("sysKey").disabled=!!sys;
  document.getElementById("sysLabel").value=sys?.label||"";
  document.getElementById("sysDesc").value=sys?.description||"";
  document.getElementById("sysPath").value=sys?.path||"";
  document.getElementById("sysOrder").value=sys?.order||loadedSystems.length+1;
  document.getElementById("sysEnabled").checked=sys?.enabled!==false;
  document.getElementById("sysLocationAware").checked = sys ? isLocationAware(sys) : false;
  document.getElementById("sysGenericLoc").innerHTML = enabledLocations()
    .map(l=>`<option value="${l.code}">${l.code} — ${l.name||''}</option>`).join("");
  // Show project ID from decrypted config (read-only — edit via config-tool)
  const projDisplay = document.getElementById("sysProjectIdDisplay");
  if (projDisplay) projDisplay.textContent = sys?.projectId || "Not yet configured — run config-tool";
  document.getElementById("sysColor").value=sys?.color||"#1d4ed8";
  document.getElementById("sysAccent").value=sys?.accent||"#dbeafe";
  document.getElementById("colorSwatches").innerHTML=buildColorSwatches(sys?.color||"#1d4ed8");
  // Generic login fields
  const genEnabled = sys?.genericLogin?.enabled || false;
  document.getElementById('sysGenericEnabled').checked = genEnabled;
  document.getElementById('sysGenericEmail').value = genericEmailFor(sys?.key || 'system');
  document.getElementById('sysGenericPass').value = '';
  document.getElementById('genericFields').style.display = genEnabled ? '' : 'none';
  hideEl("sysFormErr"); hideEl("sysMgrList"); showEl("sysMgrForm");
}

// Generic (shared-device) account email: one per system, or one per system
// AND location for location-based systems — a shared device sits at one site.
function genericEmailFor(key) {
  key = String(key||'system').trim().toLowerCase().replace(/\s+/g,'_');
  const aware = document.getElementById('sysLocationAware')?.checked;
  document.getElementById('sysGenericLocWrap').style.display = aware ? '' : 'none';
  if (!aware) return `generic-${key}@plesseneye.com`;
  const loc = (document.getElementById('sysGenericLoc')?.value || LEGACY_LOCATION).toLowerCase();
  return `generic-${key}-${loc}@plesseneye.com`;
}
function toggleGenericFields() {
  const enabled = document.getElementById('sysGenericEnabled').checked;
  document.getElementById('genericFields').style.display = enabled ? '' : 'none';
  const key = document.getElementById('sysKey').value || document.getElementById('editSysKey').value || 'system';
  document.getElementById('sysGenericEmail').value = genericEmailFor(key);
}
document.getElementById('sysLocationAware')?.addEventListener('change', toggleGenericFields);

function toggleGenericPassVis() {
  const el = document.getElementById('sysGenericPass');
  el.type = el.type === 'password' ? 'text' : 'password';
}

function editSystem(key) {
  const sys=loadedSystems.find(s=>s.key===key);
  if (sys) openSystemForm(sys);
}

async function toggleSystemEnabled(key, enabled) {
  try {
    await setDoc(doc(db,"systemConfigs",key), { enabled }, { merge:true });
    logActivity('systems', enabled ? 'enabled' : 'disabled', { target: key });
    const idx=loadedSystems.findIndex(s=>s.key===key);
    if (idx>-1) loadedSystems[idx].enabled=enabled;
    renderCards();
  } catch(e) { alert("Could not update: "+e.message); }
}

async function deleteSystem(key) {
  if (!confirm(`Delete system "${key}"? This removes it from the portal. The Firebase project itself is not affected.`)) return;
  try {
    await deleteDoc(doc(db,"systemConfigs",key));
    logActivity('systems','deleted',{ target: key });
    loadedSystems=loadedSystems.filter(s=>s.key!==key);
    renderSystemsList(); renderCards();
  } catch(e) { alert("Error: "+e.message); }
}

async function saveSystem() {
  const existingKey=document.getElementById("editSysKey").value;
  const key=(existingKey||document.getElementById("sysKey").value).trim().toLowerCase().replace(/\s+/g,"_");
  const label=document.getElementById("sysLabel").value.trim();
  hideEl("sysFormErr");
  if (!key||!label) {
    showEl("sysFormErr"); document.getElementById("sysFormErr").textContent="Key and Label are required."; return;
  }
  const btn=document.getElementById("sysFormSaveBtn");
  btn.disabled=true; btn.textContent="Saving...";
  try {
    // Only display settings saved to Firestore — NO Firebase credentials
    // Credentials live exclusively in encrypted config.js (manage via /config-tool)
    const genericEnabled = document.getElementById('sysGenericEnabled').checked;
    // Derive email directly from the system key — never read from the readonly display field
    // which may be stale or unpopulated
    const locationAware  = document.getElementById('sysLocationAware').checked;
    const genericLoc     = locationAware ? (document.getElementById('sysGenericLoc').value || LEGACY_LOCATION) : null;
    const genericEmail   = genericEnabled
      ? (locationAware ? `generic-${key}-${genericLoc.toLowerCase()}@plesseneye.com` : `generic-${key}@plesseneye.com`) : '';
    // What a generic account may do: viewer only — never admin.
    const genericAccess  = locationAware ? { [key]: { [genericLoc]: 'viewer' } } : { [key]: 'viewer' };
    const genericExtra   = locationAware ? { genericLocation: genericLoc } : {};
    const prevGeneric    = loadedSystems.find(s=>s.key===key)?.genericLogin || {};
    const genericPass    = document.getElementById('sysGenericPass').value;
    const sysData={
      key, label, description:document.getElementById("sysDesc").value.trim(),
      path:document.getElementById("sysPath").value.trim()||`/${key}`,
      order:parseInt(document.getElementById("sysOrder").value)||loadedSystems.length+1,
      enabled:document.getElementById("sysEnabled").checked,
      color:document.getElementById("sysColor").value||"#1d4ed8",
      accent:document.getElementById("sysAccent").value||"#dbeafe",
      locationAware,
      genericLogin: {
        enabled: genericEnabled,
        email: genericEnabled ? genericEmail : '',
        // per-location accounts already created for this system
        locations: locationAware && genericEnabled
          ? [...new Set([...(prevGeneric.locations||[]), ...(genericPass ? [genericLoc] : [])])]
          : (prevGeneric.locations||[])
      },
      updatedAt:new Date().toISOString(),
      ...(existingKey?{}:{createdAt:new Date().toISOString()})
    };
    const sysBefore = loadedSystems.find(s=>s.key===key);
    await setDoc(doc(db,"systemConfigs",key), sysData, { merge:true });
    logActivity('systems', existingKey ? 'updated' : 'created', { target: key,
      details: existingKey ? diffFields(sysBefore, sysData, ['label','description','path','order','enabled','color','locationAware'])
                           : { label, path: sysData.path, locationAware } });
    // Sync generic account if enabled and password provided
    if (genericEnabled && genericPass && genericEmail) {
      // Validate email format before any REST calls
      if (!genericEmail.includes('@') || !genericEmail.includes('.')) {
        showSysFormErr('Generic email is invalid: ' + genericEmail);
        btn.disabled=false; btn.textContent='Save System'; return;
      }
      // Firebase requires passwords to be at least 6 characters
      if (genericPass.length < 6) {
        showSysFormErr('Generic password must be at least 6 characters.');
        btn.disabled=false; btn.textContent='Save System'; return;
      }
      // Step 1: Create generic user in portal (plessen-auth) via REST
      // Using REST avoids Firebase SDK signing in as the new user automatically
      try {
        // Get portal API key from the initialized app config
        const portalApiKey = auth.app?.options?.apiKey || currentProfile?._apiKey;
        if (!portalApiKey) throw new Error('Portal API key unavailable — cannot create generic account.');
        const createRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${portalApiKey}`,
          { method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ email:genericEmail, password:genericPass, returnSecureToken:true }) }
        );
        const createData = await createRes.json();
        if (!createRes.ok && createData.error?.message !== 'EMAIL_EXISTS') {
          // Surface the actual Firebase error instead of a generic 400
          throw new Error(createData.error?.message || ('Request failed (' + createRes.status + ')'));
        }
        if (createRes.ok) {
          logActivity('systems','generic_account_created',{ target: genericEmail, details:{ system:key, location: genericLoc||'' } });
          // Write user profile — admin's auth session is still active
          // access is always 'viewer' for generic accounts — never admin,
          // matches how every sub-system's live listener reads this field.
          await setDoc(doc(db, 'users', createData.localId), {
            uid: createData.localId, email: genericEmail,
            displayName: `Generic - ${label}${genericLoc?' ('+genericLoc+')':''}`, role: 'generic',
            genericFor: key, access: genericAccess, ...genericExtra,
            locations: genericLoc ? [genericLoc] : [],
            active: true, createdAt: new Date().toISOString()
          });
        }
        // If EMAIL_EXISTS — account already set up, just update Firestore profile
        if (createData.error?.message === 'EMAIL_EXISTS') {
          // Sign in as generic to get UID, then update profile
          const signRes = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${portalApiKey}`,
            { method:'POST', headers:{'Content-Type':'application/json'},
              body: JSON.stringify({ email:genericEmail, password:genericPass, returnSecureToken:true }) }
          );
          if (signRes.ok) {
            const signData = await signRes.json();
            await setDoc(doc(db, 'users', signData.localId), {
              uid: signData.localId, email: genericEmail,
              displayName: `Generic - ${label}${genericLoc?' ('+genericLoc+')':''}`, role: 'generic',
              genericFor: key, access: genericAccess, ...genericExtra,
              locations: genericLoc ? [genericLoc] : [],
              active: true, updatedAt: new Date().toISOString()
            }, { merge: true });
          }
        }
      } catch(portalErr) {
        showSysFormErr('Could not create generic portal account: ' + portalErr.message);
        btn.disabled=false; btn.textContent='Save System'; return;
      }
      // That's it — no sub-system sync needed. Every sub-system watches this
      // portal profile LIVE and reads access.{key} directly the moment the
      // generic account signs in.
    }
    // Update local cache
    const idx=loadedSystems.findIndex(s=>s.key===key);
    if (idx>-1) loadedSystems[idx]={...loadedSystems[idx],...sysData};
    else loadedSystems.push(sysData);
    loadedSystems.sort((a,b)=>a.order-b.order);
    renderCards(); backToSystemsList();
    btn.disabled=false; btn.textContent=existingKey?"Save Changes":"Add System";
  } catch(e) {
    showEl("sysFormErr"); document.getElementById("sysFormErr").textContent=e.message;
    btn.disabled=false; btn.textContent=existingKey?"Save Changes":"Add System";
  }
}

// ════════════════════════════════════════════════════════════════════════════
// SECURITY (superusers) — plessen-auth system/sessionPolicy
// ════════════════════════════════════════════════════════════════════════════
let secCurrent = null;   // policy as stored (normalized), for the change log
let secInvCurrent = null; // inventory policy as stored
const SEC_FIELDS = [['idleMinutes','secIdle'],['genericIdleMinutes','secGenericIdle'],
                    ['maxSessionHours','secMax'],['warnSeconds','secWarn']];
function secFill(p) {
  SEC_FIELDS.forEach(([k,id]) => { const el=document.getElementById(id); el.value=p[k];
    const L=SESSION_POLICY_LIMITS[k]; el.min=L.min; el.max=L.max; });
  document.getElementById('secBrowserClose').checked = !!p.signOutOnBrowserClose;
  previewSecurity();
}
function secRead() {
  const o = {};
  SEC_FIELDS.forEach(([k,id]) => { o[k] = document.getElementById(id).value.trim(); });
  o.signOutOnBrowserClose = document.getElementById('secBrowserClose').checked;
  return o;
}
function secInvFill(p) {
  const L = INVENTORY_POLICY_LIMITS.techUndoMinutes, el = document.getElementById('secInvUndoMin');
  el.value = p.techUndoMinutes; el.min = L.min; el.max = L.max;
  document.getElementById('secInvUndo').checked = !!p.techUndoEnabled;
}
function secInvRead() {
  return { techUndoEnabled: document.getElementById('secInvUndo').checked,
           techUndoMinutes: document.getElementById('secInvUndoMin').value.trim() };
}
function previewSecurity() {
  const { ok, policy:p, errors } = validateSessionPolicy(secRead());
  SEC_FIELDS.forEach(([k,id]) => { document.getElementById(id+'Err').textContent = errors[k] || ''; });
  const inv = validateInventoryPolicy(secInvRead());
  document.getElementById('secInvUndoMinErr').textContent = inv.errors.techUndoMinutes || '';
  document.getElementById('secInvUndoMin').disabled = !inv.policy.techUndoEnabled;
  document.getElementById('secSaveBtn').disabled = !ok || !inv.ok;
  document.getElementById('secPreview').innerHTML = ok
    ? `People are signed out after <strong>${p.idleMinutes} min</strong> without activity; shared-device accounts after <strong>${p.genericIdleMinutes} min</strong>. ` +
      `A <strong>${p.warnSeconds}-second</strong> countdown appears first. Nobody stays signed in longer than <strong>${p.maxSessionHours} h</strong>, even while active. ` +
      (p.signOutOnBrowserClose ? 'Closing the browser signs them out.' : 'Closing the browser does <strong>not</strong> sign them out.') +
      (inv.ok ? (inv.policy.techUndoEnabled
        ? ` In Inventory, staff can undo a removal for <strong>${inv.policy.techUndoMinutes} min</strong>.`
        : ' In Inventory, staff <strong>cannot</strong> undo removals.') : '')
    : 'Fix the highlighted values to see a summary.';
}
async function openSecurity() {
  if (currentProfile?.role !== 'superuser') return;
  closeGear();
  hideEl('secErr'); hideEl('secOk');
  document.getElementById('secMeta').textContent = 'Loading…';
  showEl('securityModal');
  try {
    const [snap, invSnap] = await Promise.all([getDoc(doc(db, ...SESSION_POLICY_DOC)), getDoc(doc(db, ...INVENTORY_POLICY_DOC))]);
    const raw = snap.exists() ? snap.data() : null;
    secCurrent = normalizeSessionPolicy(raw);
    secInvCurrent = normalizeInventoryPolicy(invSnap.exists() ? invSnap.data() : null);
    secInvFill(secInvCurrent);
    secFill(secCurrent);
    document.getElementById('secMeta').textContent = raw && raw.updatedAt
      ? `Last changed ${new Date(raw.updatedAt).toLocaleString()}${raw.updatedBy ? ' by ' + raw.updatedBy : ''}.`
      : 'Using the starting values — nothing has been saved yet.';
  } catch (e) {
    secCurrent = { ...SESSION_POLICY_DEFAULTS }; secInvCurrent = { ...INVENTORY_POLICY_DEFAULTS };
    secInvFill(secInvCurrent); secFill(secCurrent);
    document.getElementById('secMeta').textContent = '';
    showEl('secErr'); document.getElementById('secErr').textContent = 'Could not load the current settings: ' + (e.code || e.message);
  }
}
function closeSecurity() { hideEl('securityModal'); }
function resetSecurityDefaults() { secInvFill({ ...INVENTORY_POLICY_DEFAULTS }); secFill({ ...SESSION_POLICY_DEFAULTS }); }
async function saveSecurity() {
  if (currentProfile?.role !== 'superuser') return;
  const { ok, policy } = validateSessionPolicy(secRead());
  const inv = validateInventoryPolicy(secInvRead());
  if (!ok || !inv.ok) { previewSecurity(); return; }
  const btn = document.getElementById('secSaveBtn');
  btn.disabled = true; btn.textContent = 'Saving…'; hideEl('secErr'); hideEl('secOk');
  try {
    const stamp = { updatedAt: new Date().toISOString(), updatedBy: currentUser?.email || '' };
    await Promise.all([
      setDoc(doc(db, ...SESSION_POLICY_DOC), { ...policy, ...stamp }),
      setDoc(doc(db, ...INVENTORY_POLICY_DOC), { ...inv.policy, ...stamp })
    ]);
    const sChanges = diffFields(secCurrent || {}, policy, Object.keys(SESSION_POLICY_DEFAULTS));
    const iChanges = diffFields(secInvCurrent || {}, inv.policy, Object.keys(INVENTORY_POLICY_DEFAULTS));
    if (Object.keys(sChanges).length) logActivity('security', 'session_policy_updated', { target: 'sessionPolicy', details: sChanges });
    if (Object.keys(iChanges).length) logActivity('security', 'inventory_policy_updated', { system: 'inventory', target: 'inventoryPolicy', details: iChanges });
    const changes = { ...sChanges, ...iChanges };
    secCurrent = policy; secInvCurrent = inv.policy;
    document.getElementById('secMeta').textContent = `Last changed just now by ${currentUser?.email || 'you'}.`;
    showEl('secOk'); document.getElementById('secOk').textContent = Object.keys(changes).length
      ? 'Saved. Everyone who is signed in now follows the new rules.' : 'Saved — nothing was different.';
  } catch (e) {
    showEl('secErr'); document.getElementById('secErr').textContent = 'Could not save: ' + (e.code || e.message) +
      (e.code === 'permission-denied' ? ' — only superusers can change this.' : '');
  }
  btn.textContent = 'Save'; previewSecurity();
}

// ════════════════════════════════════════════════════════════════════════════
// ACTIVITY LOG (superusers) — plessen-auth auditLog, newest first
// ════════════════════════════════════════════════════════════════════════════
const AL_PAGE = 200;
const AL_COLORS = { signin:'#1d4ed8', account:'#0369a1', access:'#0f766e', users:'#7e22ce',
                    systems:'#b45309', locations:'#be185d', config:'#dc2626', security:'#9333ea', migration:'#15803d' };
let alEntries = [], alLiveUnsub = null, alLastDoc = null, alExhausted = false, alOpen = new Set();

function alBaseQuery() {
  const parts = [collection(db,'auditLog')];
  const from = document.getElementById('alFrom').value, to = document.getElementById('alTo').value;
  if (from) parts.push(where('ts','>=', Timestamp.fromDate(new Date(from+'T00:00:00'))));
  if (to)   parts.push(where('ts','<=', Timestamp.fromDate(new Date(to+'T23:59:59.999'))));
  parts.push(orderBy('ts','desc'));
  return parts;
}
const alRow = d => ({ id:d.id, ...d.data() });

function openActivityLog() {
  if (currentProfile?.role !== 'superuser') return;
  closeGear();
  const cat = document.getElementById('alCategory');
  if (cat.options.length <= 1) cat.innerHTML = '<option value="">All categories</option>' +
    ACTIVITY_CATEGORIES.map(c => `<option value="${c}">${c}</option>`).join('');
  showEl('activityLogModal');
  reloadActivityLog();
}
function closeActivityLog() {
  hideEl('activityLogModal');
  if (alLiveUnsub) { alLiveUnsub(); alLiveUnsub = null; }
}

// First page is LIVE: new entries appear as they happen. Entries already shown
// are kept even when newer ones push them off the live page, and "Load more"
// always continues from the OLDEST entry held — so nothing is ever skipped.
let alSnaps = new Map();   // id → DocumentSnapshot (for the paging cursor)
function alAdd(docs, older) {
  const byId = new Map(alEntries.map(e => [e.id, e]));
  docs.forEach(d => { alSnaps.set(d.id, d); byId.set(d.id, { ...alRow(d), _older: older }); });
  alEntries = [...byId.values()].sort((x, y) => (y.ts?.toMillis?.() ?? Infinity) - (x.ts?.toMillis?.() ?? Infinity));
  const oldest = [...alEntries].reverse().find(e => e.ts && alSnaps.has(e.id));
  alLastDoc = oldest ? alSnaps.get(oldest.id) : null;
}
function reloadActivityLog() {
  if (alLiveUnsub) { alLiveUnsub(); alLiveUnsub = null; }
  alEntries = []; alSnaps = new Map(); alLastDoc = null; alExhausted = false; alOpen = new Set();
  document.getElementById('alBody').innerHTML = '<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px">Loading…</td></tr>';
  let first = true;
  alLiveUnsub = onSnapshot(query(...alBaseQuery(), limit(AL_PAGE)), snap => {
    alAdd(snap.docs, false);
    if (first) { alExhausted = snap.docs.length < AL_PAGE; first = false; }
    renderActivityLog();
  }, err => {
    document.getElementById('alBody').innerHTML = `<tr><td colspan="7" style="color:#dc2626;padding:16px">Could not load the activity log (${err.code||err.message}). ` +
      (err.code === 'permission-denied' ? 'Check that the auditLog rules block is published in plessen-auth.' : '') + `</td></tr>`;
  });
}
async function loadMoreActivity() {
  if (alExhausted || !alLastDoc) return;
  const btn = document.getElementById('alMoreBtn'); btn.disabled = true; btn.textContent = 'Loading…';
  try {
    const snap = await getDocs(query(...alBaseQuery(), startAfter(alLastDoc), limit(AL_PAGE)));
    alAdd(snap.docs, true);
    if (snap.docs.length < AL_PAGE) alExhausted = true;
    renderActivityLog();
  } catch(e) { alert('Could not load more: ' + (e.code || e.message)); }
  btn.disabled = false; btn.textContent = 'Load more';
}

function alWhen(e) {
  const d = e.ts && e.ts.toDate ? e.ts.toDate() : null;
  return d ? d.toLocaleString([], { year:'numeric', month:'short', day:'2-digit', hour:'2-digit', minute:'2-digit', second:'2-digit' }) : '…';
}
function alWho(e) {
  if (!e.actorUid) return `<span style="color:#dc2626">${esc(e.email||'?')}</span><div style="font-size:10px;color:#94a3b8">not signed in</div>`;
  return `${esc(e.actorName || e.actorEmail)}<div style="font-size:10px;color:#94a3b8">${esc(e.actorEmail)}${e.actorRole?' · '+esc(e.actorRole):''}</div>`;
}
function esc(v) { return String(v ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c])); }
const alShort = v => typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—');

// Details: before → after per field when the entry is a change, else key: value
function alDetails(e) {
  const d = e.details || {};
  const extra = e.actorUid ? '' : `<div>reason: <code>${esc(e.reason||'')}</code></div>`;
  const keys = Object.keys(d);
  if (!keys.length) return extra || '<span style="color:#94a3b8">No further details.</span>';
  return extra + keys.map(k => {
    const v = d[k];
    if (v && typeof v === 'object' && 'from' in v && 'to' in v)
      return `<div style="margin:2px 0"><strong>${esc(k)}</strong>: <span style="color:#991b1b;text-decoration:line-through">${esc(alShort(v.from))}</span> → <span style="color:#166534">${esc(alShort(v.to))}</span></div>`;
    return `<div style="margin:2px 0"><strong>${esc(k)}</strong>: ${esc(alShort(v))}</div>`;
  }).join('');
}

function alFiltered() {
  const cat = document.getElementById('alCategory').value;
  const sys = document.getElementById('alSystem').value;
  const loc = document.getElementById('alLocation').value;
  const person = document.getElementById('alPerson').value.trim().toLowerCase();
  const q = document.getElementById('alSearch').value.trim().toLowerCase();
  return alEntries.filter(e =>
    (!cat || e.category === cat) && (!sys || e.system === sys) && (!loc || e.location === loc) &&
    (!person || [e.actorName, e.actorEmail, e.email].some(x => String(x||'').toLowerCase().includes(person))) &&
    (!q || JSON.stringify([e.action, e.target, e.details, e.reason, e.device, e.actorEmail, e.email]).toLowerCase().includes(q)));
}

function renderActivityLog() {
  // keep the system / location filters in step with what's loaded
  const fill = (id, label, vals) => {
    const el = document.getElementById(id), cur = el.value;
    el.innerHTML = `<option value="">${label}</option>` + [...vals].filter(Boolean).sort().map(v => `<option value="${esc(v)}">${esc(v)}</option>`).join('');
    el.value = cur;
  };
  fill('alSystem', 'All systems', new Set(alEntries.map(e => e.system)));
  fill('alLocation', 'All locations', new Set(alEntries.map(e => e.location)));
  const rows = alFiltered();
  document.getElementById('alCount').textContent = `${rows.length} shown · ${alEntries.length} loaded${alExhausted ? ' (all)' : ''}`;
  document.getElementById('alMoreBtn').style.display = alExhausted ? 'none' : '';
  document.getElementById('alBody').innerHTML = rows.map(e => {
    const c = AL_COLORS[e.category] || '#64748b';
    const open = alOpen.has(e.id);
    return `<tr style="cursor:pointer" onclick="toggleActivityRow('${e.id}')">
      <td style="white-space:nowrap;font-family:'DM Mono',monospace;font-size:11px">${alWhen(e)}</td>
      <td style="font-size:12px">${alWho(e)}</td>
      <td><span style="font-size:10px;font-weight:700;padding:2px 8px;border-radius:8px;color:${c};background:${c}18;text-transform:uppercase;letter-spacing:.4px">${esc(e.category)}</span></td>
      <td style="font-size:12px;font-weight:600">${esc(String(e.action||'').replace(/_/g,' '))}</td>
      <td style="font-size:12px">${esc(e.target||'')}</td>
      <td style="font-size:12px">${esc(e.system||'')}${e.location?' · '+esc(e.location):''}</td>
      <td style="font-size:11px;color:#64748b">${esc(e.device||'')}</td>
    </tr>` + (open ? `<tr><td colspan="7" style="background:#f8fafc;font-size:12px;line-height:1.6;padding:10px 16px">${alDetails(e)}</td></tr>` : '');
  }).join('') || `<tr><td colspan="7" style="text-align:center;color:#94a3b8;padding:24px">No matching activity.</td></tr>`;
}
function toggleActivityRow(id) { alOpen.has(id) ? alOpen.delete(id) : alOpen.add(id); renderActivityLog(); }

function exportActivityCSV() {
  const rows = alFiltered();
  const head = ['When (ISO)','Who','Email','Role','Category','Action','Target','System','Location','Device','Details'];
  const lines = rows.map(e => [
    e.ts && e.ts.toDate ? e.ts.toDate().toISOString() : '',
    e.actorName||'', e.actorEmail||e.email||'', e.actorRole||'', e.category, e.action, e.target||'',
    e.system||'', e.location||'', e.device||'', JSON.stringify(e.actorUid ? (e.details||{}) : { reason:e.reason||'' })
  ].map(v => `"${String(v).replace(/"/g,'""')}"`).join(','));
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type:'text/csv' }));
  a.download = `activity-log-${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  logActivity('config','activity_log_exported',{ details:{ rows: rows.length } });
}

// ════════════════════════════════════════════════════════════════════════════
// UTILS
// ════════════════════════════════════════════════════════════════════════════
function showEl(id){ document.getElementById(id)?.classList.remove("hidden"); }
function hideEl(id){ document.getElementById(id)?.classList.add("hidden"); }
function closeGear(){ hideEl("gearMenu"); document.getElementById("gearBtn")?.classList.remove("open"); }
