// Plessen Management System — config-tool.js
// Loaded by config-tool.html. Moved out of the page unchanged (Phase 1 split, 2026-12-18).

import { initializeApp, getApps }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-app.js';
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, collection, getDocs }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';
// Version helpers shared with every system (single source of truth)
import { readConfigVersion, selectKeyForFile, LEGACY_VERSION,
         loadLocations, isLocationAware, serviceEmail, LOCATION_SECONDARY_ROLE,
         logActivity, logFailedSignIn, setActivityActor, setActivityContext,
         startSessionGuard, markSessionStart, takeSignOutNotice } from '/crypto.js';

// ── Portal bootstrap (same as crypto.js) ─────────────────────────────────────
const PORTAL_MIN = {
  apiKey:     "AIzaSyAeboC3xoZR_jyUs1yqBpqK4LgFkBnXEwQ",
  authDomain: "plessen-auth.firebaseapp.com",
  projectId:  "plessen-auth"
};
const app  = initializeApp(PORTAL_MIN, "config-tool");
const auth = getAuth(app);
const db   = getFirestore(app);
// Activity log entries from this page use the config tool's own session.
setActivityContext({ system: 'config-tool' });
const act = (category, action, info) => logActivity(category, action, info, { db, auth });
let signingIn = false;

// ── State ──────────────────────────────────────────────────────────────────
let currentUser   = null;
let systems       = [];      // array of system config objects
let generatedBlob = null;    // the generated config.js content
let locations     = [];      // plessen-auth locations registry (all, incl. disabled)
let pending       = null;    // { keyHex, ver, prevK, prevVer, cryptoScript } — not yet activated
let livePollIv    = null;
let isDirty       = false;   // unsaved changes flag
let lastSaved     = null;    // HH:MM of last save

const COLORS = [
  { color:"#1d4ed8", accent:"#dbeafe" },
  { color:"#0369a1", accent:"#e0f2fe" },
  { color:"#075985", accent:"#f0f9ff" },
  { color:"#0f766e", accent:"#ccfbf1" },
  { color:"#15803d", accent:"#dcfce7" },
  { color:"#7e22ce", accent:"#f3e8ff" },
  { color:"#be185d", accent:"#fce7f3" },
  { color:"#b45309", accent:"#fef3c7" },
  { color:"#dc2626", accent:"#fee2e2" },
  { color:"#0f172a", accent:"#f1f5f9" },
];

// DEFAULT_SYSTEMS intentionally has no hardcoded Firebase credentials.
// On first run the form is empty — enter credentials manually from Firebase Console.
// Subsequent runs pre-populate from the existing decrypted config.js.
const DEFAULT_SYSTEMS = [
  { key:"equipment",     label:"Equipment Management",  description:"Track, service, and manage all clinic equipment",      path:"/equipment",     color:"#1d4ed8", accent:"#dbeafe", order:1, enabled:true, apiKey:"", authDomain:"", projectId:"", storageBucket:"", messagingSenderId:"", appId:"", measurementId:"", adminEmail:"", adminPassword:"", secondaryRoleName:"viewer", secondaryEmail:"", secondaryPassword:"" },
  { key:"inventory",     label:"Inventory",             description:"Monitor stock levels, medications, and medical supplies", path:"/inventory",   color:"#0369a1", accent:"#e0f2fe", order:2, enabled:true, apiKey:"", authDomain:"", projectId:"", storageBucket:"", messagingSenderId:"", appId:"", measurementId:"", adminEmail:"", adminPassword:"", secondaryRoleName:"tech", secondaryEmail:"", secondaryPassword:"" },
  { key:"credentialing", label:"Credentialing",         description:"Manage staff licenses, certifications, and credentials", path:"/credentialing", color:"#075985", accent:"#f0f9ff", order:3, enabled:true, apiKey:"", authDomain:"", projectId:"", storageBucket:"", messagingSenderId:"", appId:"", measurementId:"", adminEmail:"", adminPassword:"", secondaryRoleName:"staff", secondaryEmail:"", secondaryPassword:"" },
];

// Expose globals
window.doLogin=doLogin; window.doSignOut=doSignOut;
window.addSystem=addSystem; window.removeSystem=removeSystem;
window.generateConfig=generateConfig; window.downloadConfig=downloadConfig;
window.retryPush=retryPush; window.manualActivate=manualActivate;
window.setLocCred=setLocCred;
// Inline oninput/onchange handlers run in the page's global scope, but these
// live inside this module — expose them so the handlers can reach them.
Object.defineProperty(window,'systems',{get:()=>systems,configurable:true});
window.syncFromDOM=syncFromDOM; window.renderSystems=renderSystems;
window.selectColor=selectColor;
window.saveGithubConfig=saveGithubConfig;
window.testGithubConnection=testGithubConnection;
window.toggleTokenVisibility=toggleTokenVisibility;
window.togglePassVis=togglePassVis;
window.saveDisplaySettings=saveDisplaySettings;
window.markDirty=markDirty;

// ── Auth ──────────────────────────────────────────────────────────────────────
onAuthStateChanged(auth, async (user) => {
  if (!user) {
    showEl("loginSection"); hideEl("mainSection");
    const notice = takeSignOutNotice(); if (notice) showLoginErr(notice);
    return;
  }
  // Verify superuser
  const snap = await getDoc(doc(db, "users", user.uid));
  if (!snap.exists() || snap.data().role !== "superuser") {
    await act('signin','blocked',{ target: user.email, details:{ reason:'not a superuser' } });
    signingIn = false;
    await signOut(auth);
    showLoginErr("Superuser access required for config-tool.");
    return;
  }
  currentUser = user;
  setActivityActor(snap.data());
  if (signingIn) { signingIn = false; markSessionStart(user.uid); act('signin','success',{ target: user.email }); }
  startSessionGuard({ auth, db, profile: snap.data(), system: 'config-tool', signOut: doSignOut, redirectTo: '/config-tool' });
  hideEl("loginSection"); showEl("mainSection");
  document.getElementById("welcomeMsg").textContent = "Welcome, " + (snap.data().displayName || user.email);
  locations = await loadLocations();
  await Promise.all([ loadExistingConfig(), loadGithubConfig() ]);
});

async function doLogin() {
  const email = document.getElementById("loginEmail").value.trim();
  const pass  = document.getElementById("loginPass").value;
  if (!email||!pass) { showLoginErr("Both fields required."); return; }
  hideEl("loginErr");
  try { signingIn = true; await signInWithEmailAndPassword(auth, email, pass); }
  catch(e) { signingIn = false; logFailedSignIn(email, e.code || 'error', { db, system:'config-tool' }); showLoginErr(e.message); }
}
async function doSignOut() { await act('signin','signout',{ target: currentUser?.email || '' }); await signOut(auth); }

// ── Load existing config (to pre-populate fields) ─────────────────────────────
async function loadExistingConfig() {
  const statusEl = document.getElementById("configStatus");
  statusEl.innerHTML = '<span class="status-dot" style="background:#6366f1;animation:pulse 1s infinite"></span>Loading...';

  // ── Step 1: Load display settings from Firestore systemConfigs ────────────
  // This is what "Save Settings" writes to. Always checked first.
  let displaySystems = [];
  try {
    const snap = await getDocs(collection(db, "systemConfigs"));
    if (!snap.empty) {
      displaySystems = snap.docs
        .map(d => ({ key: d.id, ...d.data() }))
        .sort((a, b) => (a.order||99) - (b.order||99));
    }
  } catch(e) {
    console.warn("Could not read systemConfigs:", e.message);
  }

  // ── Step 2: Load Firebase credentials from encrypted config.js ────────────
  // This is what "Generate config.js" writes. Merged on top of display settings.
  let credentials = {};
  let credSource  = "none";
  try {
    const [cryptoSnap, keySnap] = await Promise.all([
      getDoc(doc(db, "system", "crypto")),
      getDoc(doc(db, "system", "keyFragment"))
    ]);
    if (cryptoSnap.exists() && keySnap.exists()) {
      const res = await fetch("/config.js?v=" + Date.now());
      if (res.ok) {
        const blob = await res.text();
        if (!blob.includes("PLACEHOLDER_RUN_CONFIG_TOOL")) {
          const decryptFn = (new Function("return (" + cryptoSnap.data().script + ")"))();
          credentials = await decryptFn(blob, selectKeyForFile(blob, keySnap.data())) || {};
          credSource  = "config.js";
        } else {
          credSource = "placeholder";
        }
      }
    }
  } catch(e) {
    console.warn("Could not decrypt config.js (ok if first run):", e.code || e.name, e.message);
    credSource = "unreadable";
  }

  // ── Step 3: Merge and render ───────────────────────────────────────────────
  if (displaySystems.length > 0) {
    // Merge Firestore display settings + decrypted credentials
    systems = displaySystems.map(sys => ({
      ...sys,
      ...(credentials[sys.key] || {})
    }));
    const credMsg = credSource === "config.js"
      ? " + credentials from config.js"
      : credSource === "unreadable"
        ? " — ⚠ live config.js could not be decrypted: re-enter credentials, then Generate"
      : credSource === "placeholder"
        ? " — run Generate to add credentials"
        : " — credentials not yet generated";
    statusEl.innerHTML = '<span class="status-dot" style="background:#22c55e"></span>'
      + systems.length + ' systems loaded from Firestore' + credMsg;
  } else if (Object.keys(credentials).length > 0) {
    // Have credentials but display settings never saved — load from config.js
    systems = Object.entries(credentials).map(([key, val]) => ({ key, ...val }));
    systems.sort((a,b) => (a.order||99)-(b.order||99));
    statusEl.innerHTML = '<span class="status-dot" style="background:#eab308"></span>'
      + 'Loaded from config.js — click Save Settings to persist display settings to Firestore';
  } else {
    // Nothing saved yet — start with default structure, empty credential fields
    systems = JSON.parse(JSON.stringify(DEFAULT_SYSTEMS));
    statusEl.innerHTML = '<span class="status-dot" style="background:#64748b"></span>'
      + 'First-time setup — fill in Firebase credentials below then Generate';
  }

  renderSystems();
  isDirty = false;
  updateSaveStatus();
}

// ── Render systems ─────────────────────────────────────────────────────────────
function renderSystems() {
  const container = document.getElementById("systemsContainer");
  container.innerHTML = systems.map((sys, idx) => renderSystemCard(sys, idx)).join("");
}

function renderSystemCard(sys, idx) {
  const swatches = COLORS.map(c =>
    `<div class="swatch${sys.color===c.color?" on":""}" style="background:${c.color}" title="${c.color}"
         onclick="selectColor(${idx},'${c.color}','${c.accent}')"></div>`
  ).join("");

  return `<div class="card" id="syscard_${idx}">
    <div class="sys-header">
      <div style="display:flex;align-items:center;gap:10px">
        <div style="width:12px;height:12px;border-radius:50%;background:${sys.color}"></div>
        <div style="font-size:14px;font-weight:700">${sys.label||"New System"}</div>
        <span class="sys-key">${sys.key||"key"}</span>
      </div>
      <div style="display:flex;align-items:center;gap:10px">
        <label class="toggle-wrap">
          <input type="checkbox" ${sys.enabled?"checked":""} onchange="systems[${idx}].enabled=this.checked;markDirty()">
          <span class="toggle-track"></span>
        </label>
        <button class="btn btn-danger btn-sm" onclick="removeSystem(${idx})" style="padding:4px 10px;font-size:11px">Remove</button>
      </div>
    </div>

    <div style="font-size:11px;font-weight:700;color:#4a4a7a;text-transform:uppercase;letter-spacing:.6px;margin-bottom:10px">Display Settings</div>
    <div class="grid2" style="margin-bottom:10px">
      <div>
        <label class="fl">System Key *</label>
        <input class="fi" value="${sys.key||""}" placeholder="equipment" oninput="systems[${idx}].key=this.value.trim().toLowerCase().replace(/\s+/g,'_');markDirty()" ${idx<3?"style=\"opacity:.6\" title=\"Key cannot be changed for built-in systems\"":""}>
      </div>
      <div>
        <label class="fl">Label *</label>
        <input class="fi" value="${sys.label||""}" placeholder="Equipment Management" oninput="systems[${idx}].label=this.value;markDirty()">
      </div>
      <div>
        <label class="fl">Path</label>
        <input class="fi" value="${sys.path||""}" placeholder="/equipment" oninput="systems[${idx}].path=this.value;markDirty()">
      </div>
      <div>
        <label class="fl">Order</label>
        <input class="fi" type="number" value="${sys.order||idx+1}" min="1" oninput="systems[${idx}].order=parseInt(this.value)||${idx+1};markDirty()">
      </div>
    </div>
    <div style="margin-bottom:10px">
      <label class="fl">Description</label>
      <input class="fi" value="${sys.description||""}" placeholder="Brief description" oninput="systems[${idx}].description=this.value;markDirty()">
    </div>
    <div style="margin-bottom:14px">
      <label class="fl">Color</label>
      <div class="color-swatches">${swatches}</div>
    </div>

    <div class="section-div"></div>
    <div style="font-size:11px;font-weight:700;color:#4a4a7a;text-transform:uppercase;letter-spacing:.6px;margin-bottom:10px">Firebase Configuration</div>
    <div class="grid2">
      <div>
        <label class="fl">API Key *</label>
        <input class="fi" value="${sys.apiKey||""}" placeholder="AIzaSy..." oninput="systems[${idx}].apiKey=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Auth Domain *</label>
        <input class="fi" value="${sys.authDomain||""}" placeholder="project.firebaseapp.com" oninput="systems[${idx}].authDomain=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Project ID *</label>
        <input class="fi" value="${sys.projectId||""}" placeholder="my-project" oninput="systems[${idx}].projectId=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Storage Bucket</label>
        <input class="fi" value="${sys.storageBucket||""}" placeholder="project.firebasestorage.app" oninput="systems[${idx}].storageBucket=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Messaging Sender ID</label>
        <input class="fi" value="${sys.messagingSenderId||""}" placeholder="123456789" oninput="systems[${idx}].messagingSenderId=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">App ID *</label>
        <input class="fi" value="${sys.appId||""}" placeholder="1:123:web:abc" oninput="systems[${idx}].appId=this.value.trim();markDirty()">
      </div>
    </div>
    <div>
      <label class="fl">Measurement ID (optional)</label>
      <input class="fi" value="${sys.measurementId||""}" placeholder="G-XXXXXXXXXX" oninput="systems[${idx}].measurementId=this.value.trim();markDirty()">
    </div>

    <div class="section-div"></div>
    <div style="font-size:11px;font-weight:700;color:#4a4a7a;text-transform:uppercase;letter-spacing:.6px;margin-bottom:6px">Service Accounts</div>
    ${isLocationAware(sys) ? renderLocationAccounts(sys, idx) : `
    <div style="font-size:11px;color:#64748b;line-height:1.5;margin-bottom:12px">
      Two fixed accounts control access inside this system — not per-person.
      The portal decides which one a user's browser signs into, based on their live-verified access level.
      Create these once in ${sys.projectId||"this project"}'s Firebase Auth, then enter the same credentials here.
    </div>
    <div class="grid2" style="margin-bottom:10px">
      <div>
        <label class="fl">Admin Account Email *</label>
        <input class="fi" value="${sys.adminEmail||""}" placeholder="${sys.key||'system'}-admin@plesseneye.com" oninput="systems[${idx}].adminEmail=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Admin Account Password *</label>
        <div style="display:flex;gap:6px">
          <input type="password" class="fi" style="flex:1" value="${sys.adminPassword||""}" placeholder="Password set in Firebase Auth" oninput="systems[${idx}].adminPassword=this.value;markDirty()">
          <button type="button" class="btn btn-ghost btn-xs" onclick="togglePassVis(this)" style="flex-shrink:0">👁</button>
        </div>
      </div>
    </div>
    <div class="grid2">
      <div>
        <label class="fl">Secondary Role Name</label>
        <input class="fi" value="${sys.secondaryRoleName||"staff"}" placeholder="viewer / tech / staff" oninput="systems[${idx}].secondaryRoleName=this.value.trim().toLowerCase();markDirty()">
      </div>
      <div></div>
      <div>
        <label class="fl">Secondary Account Email *</label>
        <input class="fi" value="${sys.secondaryEmail||""}" placeholder="${sys.key||'system'}-${sys.secondaryRoleName||'staff'}@plesseneye.com" oninput="systems[${idx}].secondaryEmail=this.value.trim();markDirty()">
      </div>
      <div>
        <label class="fl">Secondary Account Password *</label>
        <div style="display:flex;gap:6px">
          <input type="password" class="fi" style="flex:1" value="${sys.secondaryPassword||""}" placeholder="Password set in Firebase Auth" oninput="systems[${idx}].secondaryPassword=this.value;markDirty()">
          <button type="button" class="btn btn-ghost btn-xs" onclick="togglePassVis(this)" style="flex-shrink:0">👁</button>
        </div>
      </div>
    </div>
    `}
  </div>`;
}

// ── Location-based systems: one admin + one secondary account PER LOCATION ──
// Emails are fixed by the naming pattern the Firestore rules read the location
// from, so they're generated here (not typed) — only passwords are entered.
function ensureLocationCreds(sys) {
  if (!isLocationAware(sys)) return;
  sys.locations = sys.locations || {};
  // Fixed by the rules — not editable, whatever an older config saved.
  const role = LOCATION_SECONDARY_ROLE;
  sys.secondaryRoleName = role;
  for (const l of locations) {
    const c = sys.locations[l.code] || {};
    c.adminEmail     = serviceEmail(sys.key, l.code, "admin");
    c.secondaryEmail = serviceEmail(sys.key, l.code, role);
    c.adminPassword     = c.adminPassword || "";
    c.secondaryPassword = c.secondaryPassword || "";
    sys.locations[l.code] = c;
  }
}

function setLocCred(idx, code, field, value) {
  const sys = systems[idx];
  sys.locations = sys.locations || {};
  sys.locations[code] = sys.locations[code] || {};
  sys.locations[code][field] = value;
  markDirty();
}

function renderLocationAccounts(sys, idx) {
  ensureLocationCreds(sys);
  const pw = (code, field, val) => `
        <div style="display:flex;gap:6px">
          <input type="password" class="fi" style="flex:1" value="${val||""}" placeholder="Password set in Firebase Auth"
                 oninput="setLocCred(${idx},'${code}','${field}',this.value)">
          <button type="button" class="btn btn-ghost btn-xs" onclick="togglePassVis(this)" style="flex-shrink:0">👁</button>
        </div>`;
  return `
    <div style="font-size:11px;color:#64748b;line-height:1.5;margin-bottom:12px">
      This system keeps <strong style="color:#a5b4fc">separate data per location</strong>. Each location has its own two accounts (admin + viewer) —
      the database only lets an account into its own location. Create them in ${sys.projectId||"this project"}'s Firebase Auth
      with exactly these emails, then enter the passwords. A location left blank simply can't be opened yet.
    </div>
    ${locations.map(l => {
      const c = sys.locations[l.code];
      const done = c.adminPassword && c.secondaryPassword;
      return `
    <div style="border:1px solid #2e2060;border-left:4px solid ${l.color||'#6366f1'};border-radius:9px;padding:12px 14px;margin-bottom:10px;${l.enabled===false?'opacity:.55':''}">
      <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px">
        <span style="font-size:13px;font-weight:700;color:#e2e8f0">${l.code}</span>
        <span style="font-size:12px;color:#94a3b8">${l.name||""}${l.enabled===false?" · disabled":""}</span>
        <span style="margin-left:auto;font-size:10px;font-weight:700;padding:2px 8px;border-radius:8px;${done?"background:#14532d33;color:#86efac":"background:#7f1d1d33;color:#fca5a5"}">${done?"READY":"NOT SET"}</span>
      </div>
      <div class="grid2">
        <div><label class="fl">Admin Account</label><input class="fi" value="${c.adminEmail}" readonly style="opacity:.75;font-family:monospace"></div>
        <div><label class="fl">Admin Password</label>${pw(l.code,"adminPassword",c.adminPassword)}</div>
        <div><label class="fl">Viewer Account</label><input class="fi" value="${c.secondaryEmail}" readonly style="opacity:.75;font-family:monospace"></div>
        <div><label class="fl">Viewer Password</label>${pw(l.code,"secondaryPassword",c.secondaryPassword)}</div>
      </div>
    </div>`; }).join("")}`;
}
window.ensureLocationCreds = ensureLocationCreds;

function addSystem() {
  syncFromDOM();          // preserve existing cards' values before re-render
  systems.push({ key:"", label:"", description:"", path:"", color:"#1d4ed8", accent:"#dbeafe",
    order:systems.length+1, enabled:true, apiKey:"", authDomain:"", projectId:"",
    storageBucket:"", messagingSenderId:"", appId:"", measurementId:"",
    adminEmail:"", adminPassword:"", secondaryRoleName:"staff", secondaryEmail:"", secondaryPassword:"" });
  isDirty = true;
  renderSystems();
  updateSaveStatus();
  window.scrollTo({ top: document.body.scrollHeight, behavior:"smooth" });
}

function removeSystem(idx) {
  if (!confirm(`Remove "${systems[idx].label||systems[idx].key}"?`)) return;
  syncFromDOM();          // preserve other cards' values before re-render
  systems.splice(idx, 1);
  isDirty = true;
  renderSystems();
  updateSaveStatus();
}

function selectColor(idx, color, accent) {
  syncFromDOM();          // preserve all typed values before re-render
  systems[idx].color  = color;
  systems[idx].accent = accent;
  isDirty = true;
  renderSystems();
  updateSaveStatus();
}

// ── Sync DOM values into systems[] ───────────────────────────────────────────
// Called before any renderSystems() or generateConfig() to capture typed values
// that oninput may have missed (e.g. rapid clicks)
function syncFromDOM() {
  systems.forEach((sys, idx) => {
    const card = document.getElementById("syscard_" + idx);
    if (!card) return;
    card.querySelectorAll("input.fi, textarea.fi").forEach(el => {
      const oc    = el.getAttribute("oninput") || "";
      const match = oc.match(/systems\[\d+\]\.(\w+)=this\.value/);
      if (match) systems[idx][match[1]] = el.value.trim ? el.value.trim() : el.value;
    });
    const cb = card.querySelector("input[type=\"checkbox\"]");
    if (cb) systems[idx].enabled = cb.checked;
  });
}

// ── Dirty tracking + save status ──────────────────────────────────────────────
function markDirty() {
  isDirty = true;
  updateSaveStatus();
}

function updateSaveStatus() {
  const el = document.getElementById("saveStatus");
  if (!el) return;
  if (isDirty) {
    el.style.background = "#78350f";
    el.style.color      = "#fcd34d";
    el.textContent      = "● Unsaved changes";
  } else if (lastSaved) {
    el.style.background = "#14532d22";
    el.style.color      = "#86efac";
    el.textContent      = "✓ Saved " + lastSaved;
  } else {
    el.style.background = "#1e2035";
    el.style.color      = "#64748b";
    el.textContent      = "No changes";
  }
}

// Save display settings to Firestore (NOT credentials — those need Generate)
async function saveDisplaySettings() {
  syncFromDOM();
  const btn = document.getElementById("saveBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Saving..."; }
  hideEl("globalErr"); hideEl("globalOk");

  // Validate — need at least a key for each system
  const incomplete = systems.filter(s => !s.key);
  if (incomplete.length > 0) {
    showGlobalErr("One or more systems is missing a Key — fill in the Key field before saving.");
    if (btn) { btn.disabled = false; btn.textContent = "💾 Save Settings"; }
    return;
  }

  try {
    // Save each system's display settings to Firestore systemConfigs
    // NOTE: Firebase credentials (apiKey etc.) are NOT saved here — those
    // are encrypted into config.js by Generate. Only display fields saved.
    for (const sys of systems) {
      console.log("Saving system:", sys.key, sys.label);
      await setDoc(doc(db, "systemConfigs", sys.key), {
        key:         sys.key,
        label:       sys.label       || "",
        description: sys.description || "",
        path:        sys.path        || "/" + sys.key,
        color:       sys.color       || "#1d4ed8",
        accent:      sys.accent      || "#dbeafe",
        order:       Number(sys.order) || 1,
        enabled:     sys.enabled     !== false,
        updatedAt:   new Date().toISOString()
      }, { merge: true });
      console.log("Saved:", sys.key);
    }
    const now = new Date();
    lastSaved = now.toLocaleTimeString([], { hour:"2-digit", minute:"2-digit" });
    act('config','display_settings_saved',{ details:{ systems: systems.map(x => x.key) } });
    isDirty   = false;
    updateSaveStatus();
    showGlobalOk("✓ Settings saved to Firestore at " + lastSaved + " — " + systems.length + " systems");
    window.scrollTo({ top: 0, behavior: "smooth" });
    if (btn) { btn.disabled = false; btn.textContent = "💾 Save Settings"; }
  } catch(e) {
    console.error("saveDisplaySettings failed:", e);
    showGlobalErr("Save failed: " + e.message
      + (e.code === "permission-denied" ? " — check Firestore rules for systemConfigs collection." : ""));
    if (btn) { btn.disabled = false; btn.textContent = "💾 Save Settings"; }
  }
}

// ── Generate encrypted config.js ──────────────────────────────────────────────
async function generateConfig() {
  hideEl("globalErr"); hideEl("globalOk"); hideEl("downloadArea");

  // Sync DOM → systems array before validating
  syncFromDOM();

  // Validate
  for (const sys of systems) {
    if (!sys.key||!sys.label||!sys.apiKey||!sys.projectId||!sys.appId) {
      showGlobalErr(`"${sys.label||sys.key||"A system"}" is missing required fields (Key, Label, API Key, Project ID, App ID).`);
      return;
    }
    if (isLocationAware(sys)) {
      ensureLocationCreds(sys);
      const entries = Object.entries(sys.locations || {});
      const half = entries.find(([,c]) => !!c.adminPassword !== !!c.secondaryPassword);
      if (half) {
        showGlobalErr(`"${sys.label||sys.key}" · ${half[0]}: enter BOTH the admin and the secondary password, or leave both blank.`);
        return;
      }
      if (!entries.some(([,c]) => c.adminPassword && c.secondaryPassword)) {
        showGlobalErr(`"${sys.label||sys.key}" has no location with service account passwords — set at least one location.`);
        return;
      }
    } else if (!sys.adminEmail||!sys.adminPassword||!sys.secondaryEmail||!sys.secondaryPassword) {
      showGlobalErr(`"${sys.label||sys.key}" is missing Service Account credentials — both the admin and secondary accounts must have an email and password.`);
      return;
    }
  }

  try {
    // Build config object
    const configObj = {};
    systems.forEach(sys => {
      const { key, ...rest } = sys;
      configObj[key] = rest;
    });

    // Generate AES-256-GCM key
    const rawKey = await crypto.subtle.generateKey({ name:"AES-GCM", length:256 }, true, ["encrypt","decrypt"]);
    const exportedKey = await crypto.subtle.exportKey("raw", rawKey);
    const keyHex = Array.from(new Uint8Array(exportedKey)).map(b=>b.toString(16).padStart(2,"0")).join("");

    // Encrypt
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plaintext = new TextEncoder().encode(JSON.stringify(configObj));
    const ciphertext = await crypto.subtle.encrypt({ name:"AES-GCM", iv }, rawKey, plaintext);

    // Pack: iv(12) + ciphertext → base64
    const combined = new Uint8Array(12 + ciphertext.byteLength);
    combined.set(iv, 0);
    combined.set(new Uint8Array(ciphertext), 12);
    const blob = btoa(String.fromCharCode(...combined));

    // The decryption script (stored in Firestore, executed at runtime)
    const cryptoScript = `async(c,k)=>{const m=c.match(/PLESSEN_ENCRYPTED_CONFIG="([^"]+)"/);if(!m)throw new Error('Invalid config.js');const b=Uint8Array.from(atob(m[1]),x=>x.charCodeAt(0));const iv=b.slice(0,12),ct=b.slice(12),kb=new Uint8Array(k.k.match(/.{2}/g).map(h=>parseInt(h,16))),ck=await crypto.subtle.importKey('raw',kb,{name:'AES-GCM'},false,['decrypt']),pt=await crypto.subtle.decrypt({name:'AES-GCM',iv},ck,ct);return JSON.parse(new TextDecoder().decode(pt))}`;

    // Version label — plain, non-secret; ties this file to this key
    const ver = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");

    // The key that matches what's LIVE right now becomes the "previous" key,
    // so the site keeps working until the new file finishes deploying.
    const prev = await findLiveKey();

    generatedBlob = `// config.js — Plessen Encrypted System Configuration\n// Generated by /config-tool on ${new Date().toISOString()}\n// Do not edit manually. Re-run config-tool to update.\nconst PLESSEN_CONFIG_VERSION="${ver}";\nconst PLESSEN_ENCRYPTED_CONFIG="${blob}";`;
    pending = { keyHex, ver, prevK: prev.k, prevVer: prev.ver, cryptoScript };

    resetPublishUI();
    showEl("downloadArea");
    await attemptPush();

  } catch(e) {
    showGlobalErr("Generation failed: " + e.message);
  }
}

// Which key decrypts the config.js that is live right now?
// Returns { k, ver } (both null if nothing usable exists yet).
async function findLiveKey() {
  const none = { k: null, ver: null };
  try {
    const keySnap = await getDoc(doc(db, "system", "keyFragment"));
    if (!keySnap.exists()) return none;
    const kd = keySnap.data();
    const res = await fetch("/config.js?v=" + Date.now());
    const liveVer = res.ok ? readConfigVersion(await res.text()) : null;
    const curVer  = kd.ver || LEGACY_VERSION;
    if (liveVer === curVer)                              return { k: kd.k, ver: curVer };
    if (kd.prevK && liveVer === (kd.prevVer || LEGACY_VERSION)) return { k: kd.prevK, ver: kd.prevVer || LEGACY_VERSION };
    // Live file matches neither key (already out of sync) — keep the current
    // key as "previous" so at least the most recent state is preserved.
    return { k: kd.k || null, ver: curVer };
  } catch(e) {
    console.warn("findLiveKey:", e.code || e.name, e.message);
    return none;
  }
}

// Step 1 → push. Only on success does step 2 (activate key) run.
async function attemptPush() {
  if (!pending) return;
  hideEl("pushFailActions");
  setStep("Push", "…", "#6366f1", "Pushing config.js to GitHub...");
  setPushStatus("Pushing config.js to GitHub...", "#94a3b8", true);
  try {
    await pushToGitHub(generatedBlob);
    setStep("Push", "✓", "#22c55e", "Pushed config.js to GitHub (v" + pending.ver + ")");
    act('config','pushed',{ target:'config.js', details:{ version: pending.ver } });
  } catch(pushErr) {
    setStep("Push", "✗", "#ef4444", "GitHub push failed: " + pushErr.message);
    act('config','push_failed',{ target:'config.js', details:{ version: pending.ver, error: pushErr.message } });
    setPushStatus("✗ GitHub push failed: " + pushErr.message + " — nothing changed, live system unaffected.", "#fca5a5", false);
    document.getElementById("resultTitle").textContent = "⚠ Push Failed — Nothing Changed";
    showEl("pushFailActions");
    return;
  }
  await activatePending("Pushed to GitHub — waiting for Vercel to deploy v" + pending.ver + "...");
}

async function retryPush() { await attemptPush(); }

// Push is broken — hand over the file and activate the key. Safe because the
// previous key is kept: the live site keeps working until you upload it.
async function manualActivate() {
  if (!pending) return;
  downloadConfig();
  hideEl("pushFailActions");
  setStep("Push", "⬇", "#eab308", "Downloaded — upload config.js to the repo root yourself");
  act('config','manual_upload',{ target:'config.js', details:{ version: pending.ver } });
  await activatePending("Upload the downloaded config.js to GitHub — waiting for Vercel to serve v" + pending.ver + "...");
}

// Step 2 — write key (+ previous key) and decrypt script, then display settings.
async function activatePending(waitMsg) {
  const p = pending;
  try {
    const now = new Date().toISOString();
    await Promise.all([
      setDoc(doc(db, "system", "keyFragment"), {
        k: p.keyHex, ver: p.ver, prevK: p.prevK || null, prevVer: p.prevVer || null,
        v: 2, updatedAt: now, updatedBy: currentUser.email
      }),
      setDoc(doc(db, "system", "crypto"), { script: p.cryptoScript, v: 2, updatedAt: now, updatedBy: currentUser.email })
    ]);
    for (const sys of systems) {
      await setDoc(doc(db, "systemConfigs", sys.key), {
        key: sys.key, label: sys.label, description: sys.description||"",
        path: sys.path||"/"+sys.key, color: sys.color, accent: sys.accent,
        order: sys.order||1, enabled: sys.enabled!==false,
        updatedAt: now
      }, { merge: true });
    }
    setStep("Key", "✓", "#22c55e", "Key v" + p.ver + " active (previous key v" + (p.prevVer || "none") + " kept for the deploy window)");
    act('config','key_activated',{ target:'config.js', details:{ version: p.ver, previous: p.prevVer || null,
      systems: systems.map(x => x.key), locations: Object.fromEntries(systems.filter(isLocationAware).map(x => [x.key,
        Object.entries(x.locations||{}).filter(([,c]) => c.adminPassword && c.secondaryPassword).map(([k]) => k)])) } });
  } catch(e) {
    setStep("Key", "✗", "#ef4444", "Could not activate key: " + e.message);
    setPushStatus("✗ Key activation failed: " + e.message + " — config.js was pushed but will not decrypt until you Generate again.", "#fca5a5", false);
    return;
  }
  pending = null;
  setPushStatus(waitMsg, "#94a3b8", true);
  startLivePoll(p.ver);
}

// Step 3 — watch the live site until it serves the new version.
function startLivePoll(ver) {
  if (livePollIv) clearInterval(livePollIv);
  const started = Date.now();
  setStep("Live", "…", "#6366f1", "Waiting for Vercel to serve v" + ver + "...");
  const check = async () => {
    try {
      const res = await fetch("/config.js?v=" + Date.now());
      const liveVer = res.ok ? readConfigVersion(await res.text()) : "unreachable";
      if (liveVer === ver) {
        clearInterval(livePollIv); livePollIv = null;
        setStep("Live", "✓", "#22c55e", "Live ✓ — v" + ver);
        act('config','live',{ target:'config.js', details:{ version: ver } });
        setPushStatus("✓ Live ✓ — every system is now using v" + ver + ".", "#86efac", false);
        document.getElementById("resultTitle").textContent = "✅ Config Generated & Live";
        showGlobalOk("✅ Done — config.js v" + ver + " is live.");
        return;
      }
      const mins = Math.floor((Date.now() - started) / 60000);
      setStep("Live", "…", "#6366f1", "Waiting for Vercel — live is still v" + liveVer + (mins ? " (" + mins + " min)" : ""));
      if (Date.now() - started > 10 * 60000) {
        act('config','deploy_delayed',{ target:'config.js', details:{ version: ver, liveVersion: liveVer } });
        clearInterval(livePollIv); livePollIv = null;
        setStep("Live", "!", "#eab308", "Still serving v" + liveVer + " after 10 min — check the Vercel deployment. Systems keep working on the previous key.");
        setPushStatus("⚠ Vercel has not deployed v" + ver + " yet. The previous version keeps working in the meantime.", "#fde68a", false);
      }
    } catch(e) { /* transient — try again next tick */ }
  };
  check();
  livePollIv = setInterval(check, 5000);
}

function resetPublishUI() {
  if (livePollIv) { clearInterval(livePollIv); livePollIv = null; }
  document.getElementById("resultTitle").textContent = "Publishing Config…";
  hideEl("pushFailActions");
  setStep("Push", "1", "", "Push config.js to GitHub");
  setStep("Key",  "2", "", "Activate new key in Firestore (previous key kept for the deploy window)");
  setStep("Live", "3", "", "Live on Vercel");
}
function setStep(name, badge, color, msg) {
  const b = document.getElementById("step" + name + "Badge"), m = document.getElementById("step" + name + "Msg");
  if (b) { b.textContent = badge; b.style.background = color || ""; }
  if (m) m.textContent = msg;
}
function setPushStatus(msg, color, spinning) {
  const el = document.getElementById("pushStatusMsg"), sp = document.getElementById("pushSpinner");
  if (el) { el.textContent = msg; el.style.color = color; }
  if (sp) sp.style.display = spinning ? "block" : "none";
}

function downloadConfig() {
  if (!generatedBlob) return;
  const a = document.createElement("a");
  a.href = "data:text/javascript;charset=utf-8," + encodeURIComponent(generatedBlob);
  a.download = "config.js";
  a.click();
}

// ── GitHub Integration ────────────────────────────────────────────────────────
let githubCfg = null; // loaded from Firestore

async function loadGithubConfig() {
  try {
    const snap = await getDoc(doc(db, "system", "githubConfig"));
    if (!snap.exists()) return;
    const data = snap.data();
    githubCfg = data;
    document.getElementById("ghOwner").value  = data.owner  || "";
    document.getElementById("ghRepo").value   = data.repo   || "";
    document.getElementById("ghBranch").value = data.branch || "main";
    document.getElementById("ghPath").value   = data.path   || "config.js";
    document.getElementById("ghToken").value  = data.token  || "";
    updateGithubStatusBadge(!!data.token && !!data.owner && !!data.repo);
  } catch(e) {
    console.warn("Could not load GitHub config:", e.message);
  }
}

async function saveGithubConfig() {
  const owner  = document.getElementById("ghOwner").value.trim();
  const repo   = document.getElementById("ghRepo").value.trim();
  const branch = document.getElementById("ghBranch").value.trim() || "main";
  const path   = document.getElementById("ghPath").value.trim()   || "config.js";
  const token  = document.getElementById("ghToken").value.trim();
  const msgEl  = document.getElementById("githubConfigMsg");

  if (!owner || !repo || !token) {
    msgEl.style.color = "#fca5a5";
    msgEl.textContent = "Owner, repo, and token are required.";
    return;
  }
  try {
    await setDoc(doc(db, "system", "githubConfig"), {
      owner, repo, branch, path, token,
      updatedAt: new Date().toISOString(),
      updatedBy: currentUser.email
    });
    githubCfg = { owner, repo, branch, path, token };
    msgEl.style.color = "#86efac";
    msgEl.textContent = "✓ GitHub settings saved.";
    act('config','github_settings_saved',{ details:{ owner, repo, branch, path } });   // never the token
    updateGithubStatusBadge(true);
  } catch(e) {
    msgEl.style.color = "#fca5a5";
    msgEl.textContent = "Save failed: " + e.message;
  }
}

async function testGithubConnection() {
  const msgEl = document.getElementById("githubConfigMsg");
  const owner  = document.getElementById("ghOwner").value.trim();
  const repo   = document.getElementById("ghRepo").value.trim();
  const token  = document.getElementById("ghToken").value.trim();
  if (!owner || !repo || !token) { msgEl.style.color="#fca5a5"; msgEl.textContent="Fill in owner, repo, and token first."; return; }
  msgEl.style.color = "#94a3b8"; msgEl.textContent = "Testing...";
  try {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}`, {
      headers: { "Authorization": `Bearer ${token}`, "Accept": "application/vnd.github.v3+json" }
    });
    if (res.ok) {
      const data = await res.json();
      msgEl.style.color = "#86efac";
      msgEl.textContent = `✓ Connected — ${data.full_name} (${data.default_branch})`;
      updateGithubStatusBadge(true);
    } else {
      msgEl.style.color = "#fca5a5";
      msgEl.textContent = `✗ Failed (${res.status}) — check token and repo name.`;
    }
  } catch(e) {
    msgEl.style.color = "#fca5a5";
    msgEl.textContent = "Connection error: " + e.message;
  }
}

function updateGithubStatusBadge(configured) {
  const badge = document.getElementById("githubStatusBadge");
  if (!badge) return;
  if (configured) {
    badge.style.background = "#14532d22";
    badge.style.color      = "#86efac";
    badge.textContent      = "✓ Configured";
  } else {
    badge.style.background = "#1e2035";
    badge.style.color      = "#64748b";
    badge.textContent      = "Not configured";
  }
}

// Get current SHA of a file in the repo (required for updates)
async function getFileSha(token, owner, repo, branch, filePath) {
  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}?ref=${branch}`,
    { headers: { "Authorization": `Bearer ${token}`, "Accept": "application/vnd.github.v3+json" } }
  );
  if (res.status === 404) return null; // file doesn't exist yet — first push
  if (!res.ok) throw new Error(`Could not get file SHA: ${res.status}`);
  const data = await res.json();
  return data.sha;
}

// Push content to GitHub via Contents API
async function pushToGitHub(content) {
  // Load latest GitHub config from Firestore in case it changed
  const snap = await getDoc(doc(db, "system", "githubConfig"));
  if (!snap.exists()) throw new Error("GitHub not configured — save GitHub settings first.");
  const { owner, repo, branch, path: filePath, token } = snap.data();
  if (!token || !owner || !repo) throw new Error("GitHub settings incomplete — check owner, repo, and token.");

  // Get current file SHA (needed for updates, null for first push)
  const sha = await getFileSha(token, owner, repo, branch, filePath);

  // Push
  const body = {
    message:  `Update ${filePath} via Plessen config-tool — ${new Date().toISOString().split("T")[0]}`,
    content:  btoa(unescape(encodeURIComponent(content))), // base64, handles unicode
    branch,
    ...(sha ? { sha } : {})
  };

  const res = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/contents/${filePath}`,
    {
      method:  "PUT",
      headers: {
        "Authorization": `Bearer ${token}`,
        "Accept":        "application/vnd.github.v3+json",
        "Content-Type":  "application/json"
      },
      body: JSON.stringify(body)
    }
  );

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.message || `GitHub API error ${res.status}`);
  }
  return res.json();
}

function toggleTokenVisibility() {
  const inp = document.getElementById("ghToken");
  inp.type  = inp.type === "password" ? "text" : "password";
}

// Generic toggle for any password input preceded by its toggle button —
// used by the Service Account admin/secondary password fields
function togglePassVis(btn) {
  const inp = btn.previousElementSibling;
  if (!inp) return;
  inp.type = inp.type === "password" ? "text" : "password";
}

// ── Utilities ──────────────────────────────────────────────────────────────────
function showEl(id) { document.getElementById(id)?.classList.remove("hidden"); }
function hideEl(id) { document.getElementById(id)?.classList.add("hidden"); }
function showLoginErr(msg) { showEl("loginErr"); document.getElementById("loginErr").textContent = msg; }
function showGlobalErr(msg){ showEl("globalErr"); document.getElementById("globalErr").textContent = msg; }
function showGlobalOk(msg) { showEl("globalOk");  document.getElementById("globalOk").textContent  = msg; }
