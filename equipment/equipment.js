// Plessen Management System — equipment.js
// Loaded by equipment/index.html. Moved out of the page unchanged (Phase 1 split, 2026-12-18).

// ════════════════════════════════════════════════════════════════════════
// FIREBASE IMPORTS
// ════════════════════════════════════════════════════════════════════════
import { portalAuth, portalDb, loadConfig, initSystemApp, describeServiceError,
         loadLocations, resolveLocation, rememberLocation, renderLocationSwitcher,
         LEGACY_LOCATION, logActivity, setActivityActor, setActivityContext,
         logAccessChange, logAccessBlocked,
         startSessionGuard, mountGearMenu, GEAR_ICONS }
  from '/crypto.js';
setActivityContext({ system: 'equipment' });
import { getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
         setPersistence, inMemoryPersistence }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { getFirestore, collection, doc, addDoc, updateDoc, deleteDoc, setDoc,
         getDoc, getDocs, onSnapshot, query, orderBy, writeBatch }
  from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';

// ════════════════════════════════════════════════════════════════════════
// AUTH — portal-only. This system has no login screen and no accounts of
// its own beyond two fixed service accounts (admin / viewer). Access is
// decided entirely by the portal, watched LIVE for the whole session —
// not checked once at login. If access is revoked or the portal session
// ends, this app is kicked out within seconds, mid-session.
// ════════════════════════════════════════════════════════════════════════
let auth = null;
let db   = null;
let currentServiceRole = null; // 'admin' | 'viewer' | null
let currentLoc = null;         // 'STX' | 'STT' | … — data lives under sites/{currentLoc}/
let profileUnsub = null;
let lastProfile = null, locationsCache = null, applySeq = 0, wantedLoc = null;

// Every read/write goes through these, so the location can never be mixed up.
const col  = (name)     => collection(db, 'sites', currentLoc, name);
const dref = (name, id) => doc(db, 'sites', currentLoc, name, id);

function bootAuth() {
  onAuthStateChanged(portalAuth, (portalUser) => {
    if (profileUnsub) { profileUnsub(); profileUnsub = null; }
    if (!portalUser) {
      teardownServiceSession();
      showPortalBlocked("Sign in through the Plessen Management Portal to access Equipment.");
      return;
    }
    // Live listener on this person's own portal profile — fires instantly
    // on any change (access per location, active flag), not just on next login.
    profileUnsub = onSnapshot(doc(portalDb, 'users', portalUser.uid), (snap) => {
      if (!snap.exists() || snap.data().active === false) {
        teardownServiceSession();
        logAccessBlocked('equipment', 'account inactive');
        showPortalBlocked("Your account is not active. Contact your administrator.");
        return;
      }
      applyProfile(snap.data());
    }, () => {
      teardownServiceSession();
      showPortalBlocked("Could not verify your access. Please sign in again through the Portal.");
    });
  });
}

// Access is per location: { STX:'editor', STT:'viewer' }. editor → that
// location's admin account, viewer → its viewer account.
async function applyProfile(profile) {
  lastProfile = profile;
  setActivityActor(profile);
  startSessionGuard({ profile, system: 'equipment', signOut: doSignOut });
  const seq = ++applySeq;
  if (!locationsCache) locationsCache = await loadLocations();
  if (seq !== applySeq) return;
  const r = resolveLocation('equipment', profile, locationsCache, wantedLoc || currentLoc);
  if (!r.current) {
    logAccessBlocked('equipment', 'no access at any enabled location');
    teardownServiceSession();
    showPortalBlocked("You don't have access to Equipment at any location. Contact your administrator.");
    return;
  }
  const level = r.allowed.find(a => a.code === r.current).level;
  const previous = currentLoc;
  renderLocationSwitcher(document.getElementById('locSwitch'), r.allowed, r.current, (code) => {
    wantedLoc = code; rememberLocation('equipment', code);
    if (lastProfile) applyProfile(lastProfile);
  });
  const ok = await ensureServiceSession(r.current, level === 'editor' ? 'admin' : 'viewer');
  if (ok === 'ok') logAccessChange('equipment', currentLoc, userRole, profile.role === 'generic' ? { generic:true } : {});
  if (ok === 'ok' && gearApi) gearApi.setIdentity({
    name: profile.displayName || portalAuth.currentUser?.email || 'Signed in',
    detail: `${userRole === 'admin' ? 'Admin' : 'Viewer'} · ${currentLoc}` + (profile.role === 'generic' ? ' · shared device' : '')
  });
  if (ok === 'failed' && previous && previous !== r.current && r.allowed.some(a => a.code === previous)) {
    wantedLoc = previous;              // that location isn't set up — go back
    applyProfile(lastProfile);
  }
}

// The live profile listener can fire twice in quick succession (cached copy,
// then server copy). svcInFlight makes the second call share the first
// sign-in instead of racing it; svcGen lets a teardown (access revoked) or a
// location switch cancel a sign-in that is still in progress.
let svcInFlight = null, svcInFlightKey = null, svcGen = 0;
function ensureServiceSession(loc, targetRole) {
  const key = loc + ':' + targetRole;
  if (svcInFlight && svcInFlightKey === key) return svcInFlight;
  const prior = svcInFlight || Promise.resolve();
  svcInFlightKey = key;
  const p = prior.catch(()=>{}).then(() => doEnsureServiceSession(loc, targetRole))
    .finally(() => { if (svcInFlight === p) { svcInFlight = null; svcInFlightKey = null; } });
  svcInFlight = p;
  return p;
}

async function doEnsureServiceSession(loc, targetRole) {
  // Already on the right location + account — nothing to do.
  if (currentLoc === loc && currentServiceRole === targetRole && auth?.currentUser) return 'ok';
  const myGen = ++svcGen;

  try {
    // Decrypt fresh each time a switch is actually needed — never cached.
    let cfg = null;
    const configs = await loadConfig();
    cfg = configs?.equipment || null;
    if (!cfg) throw new Error("Equipment config not initialised — run /config-tool first.");
    let lc = cfg.locations?.[loc];
    const email = lc && (targetRole === 'admin' ? lc.adminEmail    : lc.secondaryEmail);
    const pass  = lc && (targetRole === 'admin' ? lc.adminPassword : lc.secondaryPassword);
    const eqApp = initSystemApp(cfg, "plessen-repair");
    cfg = null; lc = null; // null immediately — credentials no longer needed

    if (!email || !pass) {
      const e = new Error(`Equipment at ${loc} has no service accounts yet — a superuser must add the ${loc} passwords in /config-tool and Generate.`);
      e.code = 'LOCATION_NOT_CONFIGURED'; throw e;
    }

    const newAuth = getAuth(eqApp);
    await setPersistence(newAuth, inMemoryPersistence); // never persist a service session
    const newDb = getFirestore(eqApp);

    // Switching location or role: detach live feeds and clear the screen
    // BEFORE the old session ends, so nothing from one location lingers.
    stopListeners();
    equipment = []; reports = []; selectedEqId = null; editMode = false;
    setBanner(null);
    if (auth?.currentUser) { try { await signOut(auth); } catch(e){} }

    await signInWithEmailAndPassword(newAuth, email, pass);

    // Superseded (access revoked or another switch) while signing in
    if (myGen !== svcGen) { signOut(newAuth).catch(()=>{}); return 'superseded'; }

    auth = newAuth; db = newDb; currentServiceRole = targetRole; currentLoc = loc;
    userRole = targetRole;
    wantedLoc = null; rememberLocation('equipment', loc);
    removePortalOverlay();
    if (currentView !== 'dashboard' && currentView !== 'reports') currentView = 'dashboard';
    showApp();
    applyRoleGating();
    await openLocationData(myGen);
    return 'ok';
  } catch(e) {
    console.error('[Equipment] service session failed:', e.code || e.name, e.message);
    if (myGen !== svcGen) return 'superseded';
    const info = describeServiceError(e);
    if (e.code === 'LOCATION_NOT_CONFIGURED') logActivity('access','location_not_configured',{ location: loc });
    if (e.code === 'LOCATION_NOT_CONFIGURED' && currentLoc && currentLoc !== loc && auth?.currentUser) {
      alert(info.message);           // stay where we are
      return 'failed';
    }
    teardownServiceSession();
    showPortalBlocked(info.message, info);
    return 'failed';
  }
}

function teardownServiceSession() {
  svcGen++; // cancels any sign-in still in progress
  stopListeners();
  if (auth?.currentUser) { signOut(auth).catch(()=>{}); }
  auth = null; db = null; currentServiceRole = null; currentLoc = null;
  equipment = []; reports = [];
  hideEl('appScreen');
}

// Hide admin-only actions for viewer-level access. Viewers can view and log
// new repair reports; everything else is admin-only (and enforced by the rules).
function applyRoleGating() {
  const isViewer = userRole === 'viewer';
  document.body.classList.toggle('role-viewer', isViewer);
  const addBtn = document.getElementById('addEqBtn');
  if (addBtn) addBtn.style.display = isViewer ? 'none' : '';
  const migBtn = document.getElementById('migrationToolBtn');
  if (migBtn) migBtn.style.display = isViewer ? 'none' : '';
  updateDetailActions();
}
const adminOnly = () => {
  if (userRole === 'admin') return true;
  alert('Viewers can view equipment and log new repair reports. Ask an admin to make this change.');
  return false;
};

// ════════════════════════════════════════════════════════════════════════
// LOCATION DATA — sites/{LOC}/equipment, sites/{LOC}/reports, sites/{LOC}/meta/layout
// ════════════════════════════════════════════════════════════════════════
function setBanner(kind, html) {
  const el = document.getElementById('locBanner'); if (!el) return;
  if (!kind) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const c = { info:['#1e1b4b','#c7d2fe','#4f46e5'], warn:['#422006','#fde68a','#d97706'], ok:['#052e16','#bbf7d0','#16a34a'], err:['#450a0a','#fecaca','#dc2626'] }[kind];
  el.style.cssText = `margin:12px 20px 0;padding:12px 16px;border-radius:10px;font-size:13px;line-height:1.55;background:${c[0]};color:${c[1]};border:1.5px solid ${c[2]}`;
  el.classList.remove('hidden');
  el.innerHTML = html;
}
const bannerBtn = (label, fn, primary) =>
  `<button onclick="${fn}" class="btn btn-sm ${primary?'btn-primary':'btn-ghost'}" style="margin:8px 8px 0 0">${label}</button>`;

async function openLocationData(gen) {
  const loc = currentLoc;
  try {
    const layout = await getDoc(dref('meta','layout'));
    if (gen !== svcGen) return;
    if (!layout.exists()) {
      // Original site: the pre-location data (top-level equipment/reports)
      // may still be waiting to be moved. Anywhere else: a new location.
      if (loc === LEGACY_LOCATION && userRole === 'admin') {
        const legacy = await getDocs(collection(db,'equipment'));
        if (gen !== svcGen) return;
        if (!legacy.empty) { showMoveBanner(legacy.size); render(); return; }
      }
      if (loc === LEGACY_LOCATION && userRole !== 'admin') {
        setBanner('warn', `<strong>${loc} equipment is being upgraded.</strong> An admin needs to open Equipment once to finish moving the data. Nothing is lost.`);
        render(); return;
      }
      if (userRole === 'admin') await setDoc(dref('meta','layout'), { version:2, createdAt:new Date().toISOString(), createdBy:'new-location' });
    } else if (loc === LEGACY_LOCATION && userRole === 'admin' && layout.data().movedFrom && !layout.data().legacyRemoved) {
      showCleanupBanner(layout.data().counts || {});
    }
    startListeners();
  } catch (e) {
    console.error('[Equipment] could not open location data:', e.code, e.message);
    setBanner('err', `⚠ Could not load equipment for ${loc} (${e.code || e.message}). ` +
      (e.code === 'permission-denied' ? 'The Firestore rules for plessen-repair may not be published yet.' : 'Check your connection and reload.'));
  }
}

function showMoveBanner(n) {
  setBanner('warn', `<strong>One-time upgrade needed for ${LEGACY_LOCATION}.</strong> Equipment now keeps data per location. ` +
    `This copies the current ${n} equipment records and all service reports into ${LEGACY_LOCATION}'s section. ` +
    `A full backup file downloads first, and the old copy is kept until you confirm everything matches.<br>` +
    bannerBtn(`Back up and move ${LEGACY_LOCATION} data`, 'runEquipmentMove()', true));
}
function showCleanupBanner(c) {
  setBanner('ok', `✓ <strong>${LEGACY_LOCATION} moved and verified:</strong> ${c.equipment||0} equipment records and ${c.reports||0} reports — all match. ` +
    `The old copy is still kept. Once you have checked a few records, remove it.<br>` +
    bannerBtn('Remove the old copy', 'removeEquipmentLegacy()', true) + bannerBtn('Later', 'dismissLocBanner()', false));
}
window.dismissLocBanner = () => setBanner(null);

function downloadJSON(name, obj) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type:'application/json' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
}
async function commitInChunks(ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const b = writeBatch(db);
    ops.slice(i, i + 400).forEach(o => o[0] === 'set' ? b.set(o[1], o[2]) : b.delete(o[1]));
    await b.commit();
  }
}

window.runEquipmentMove = async function() {
  if (userRole !== 'admin' || currentLoc !== LEGACY_LOCATION) return;
  const gen = svcGen;
  try {
    setBanner('info', `⏳ Reading the current ${LEGACY_LOCATION} data…`);
    const [eqSnap, rpSnap] = await Promise.all([getDocs(collection(db,'equipment')), getDocs(collection(db,'reports'))]);
    logActivity('migration','move_started',{ location: LEGACY_LOCATION, target:'equipment' });
    const eq = eqSnap.docs.map(d => ({ id:d.id, data:d.data() }));
    const rp = rpSnap.docs.map(d => ({ id:d.id, data:d.data() }));
    downloadJSON(`equipment-${LEGACY_LOCATION}-backup-${today()}.json`,
      { exportedAt:new Date().toISOString(), source:'plessen-repair / equipment + reports', equipment:eq, reports:rp });
    setBanner('info', `⏳ Copying ${eq.length} equipment records and ${rp.length} reports…`);
    // Same document IDs, so reports keep pointing at their equipment.
    await commitInChunks([
      ...eq.map(x => ['set', dref('equipment', x.id), x.data]),
      ...rp.map(x => ['set', dref('reports', x.id), x.data]),
    ]);
    const [e2, r2] = await Promise.all([getDocs(col('equipment')), getDocs(col('reports'))]);
    if (e2.size !== eq.length || r2.size !== rp.length) {
      logActivity('migration','move_mismatch',{ location: LEGACY_LOCATION, target:'equipment',
        details:{ equipment:`${e2.size}/${eq.length}`, reports:`${r2.size}/${rp.length}` } });
      setBanner('err', `⚠ The copy does not match (equipment ${e2.size}/${eq.length}, reports ${r2.size}/${rp.length}). Nothing was removed. ` +
        `Run the move again; it is safe to repeat.<br>` + bannerBtn('Run the move again', 'runEquipmentMove()', true));
      return;
    }
    const counts = { equipment:eq.length, reports:rp.length };
    await setDoc(dref('meta','layout'), { version:2, movedAt:new Date().toISOString(), movedFrom:'equipment+reports', counts, legacyRemoved:false });
    if (gen !== svcGen) return;
    logActivity('migration','move_verified',{ location: LEGACY_LOCATION, target:'equipment', details: counts });
    showCleanupBanner(counts);
    startListeners();
  } catch (e) {
    console.error('[Equipment] move failed:', e.code, e.message);
    logActivity('migration','move_failed',{ location: LEGACY_LOCATION, target:'equipment', details:{ error: e.code || e.message } });
    setBanner('err', `⚠ The move stopped (${e.code || e.message}). Nothing was removed — the old data is untouched. ` +
      (e.code === 'permission-denied' ? 'Check that the new plessen-repair rules are published. ' : '') +
      '<br>' + bannerBtn('Try again', 'runEquipmentMove()', true));
  }
};

window.removeEquipmentLegacy = async function() {
  if (userRole !== 'admin' || currentLoc !== LEGACY_LOCATION) return;
  if (!confirm(`Remove the old copy of the ${LEGACY_LOCATION} equipment and reports?\n\nYour backup file and the new location data are not affected.`)) return;
  try {
    const [eqSnap, rpSnap] = await Promise.all([getDocs(collection(db,'equipment')), getDocs(collection(db,'reports'))]);
    await commitInChunks([...eqSnap.docs, ...rpSnap.docs].map(d => ['del', d.ref]));
    await setDoc(dref('meta','layout'), { legacyRemoved:true, legacyRemovedAt:new Date().toISOString() }, { merge:true });
    logActivity('migration','legacy_removed',{ location: LEGACY_LOCATION, target:'equipment' });
    setBanner('ok', `✓ Old copy removed. ${LEGACY_LOCATION} now runs fully on the location layout.`);
    setTimeout(() => setBanner(null), 6000);
  } catch (e) {
    setBanner('err', `⚠ Could not remove the old copy (${e.code}). Your data in the new layout is fine.`);
  }
};


// ════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ════════════════════════════════════════════════════════════════════════
const EQ_TYPES        = ["Diagnostic","Imaging","Surgical","Monitoring","IT / Network","Office Equipment","Other"];
const DEFAULT_LOCS    = ["Front Desk","Exam Room 1","Exam Room 2","Office","Storage","Lab"];
const STATUS_LABELS   = { active:"Active", needs_service:"Needs Service", not_working:"Not Working" };
const STATUS_COLORS   = { active:"#22c55e", needs_service:"#eab308", not_working:"#ef4444" };
const PRIORITY_COLORS = { high:"#ef4444", medium:"#eab308", low:"#22c55e" };
const REPAIR_STATUSES = ["pending","repair_scheduled","sent_for_repair","received","completed"];
const REPAIR_LABELS   = { pending:"Pending", repair_scheduled:"Repair Scheduled", sent_for_repair:"Sent for Repair", received:"Received Back", completed:"Completed" };
const today           = () => new Date().toISOString().split("T")[0];
const ts              = () => new Date().toLocaleString();
const uid             = () => Date.now().toString(36)+Math.random().toString(36).slice(2,6);

// ════════════════════════════════════════════════════════════════════════
// STATE
// ════════════════════════════════════════════════════════════════════════
let equipment     = [];
let reports       = [];
let currentView   = 'dashboard';
let selectedEqId  = null;
let editMode      = false;
let editForm      = {};
let filterStatus  = 'all';
let filterType    = 'all';
let searchQ       = '';
let reportsTab    = 'active';
let gearOpen      = false;
let addReportEqId = null;
let closeRptId    = null;
let completeRptId = null;
let userRole      = 'viewer';
let unsubEq       = null;
let unsubRpts     = null;

// auth + db initialised in ensureServiceSession() below, driven by bootAuth()

// ════════════════════════════════════════════════════════════════════════
// EXPOSE GLOBALS
// ════════════════════════════════════════════════════════════════════════
const W = window;
W.doSignOut=doSignOut; W.toggleGear=toggleGear;
W.setView=setView; W.openAddReportModal=openAddReportModal; W.closeAddReport=closeAddReport;
W.submitReport=submitReport; W.onUsableChange=onUsableChange;
W.openCloseReport=openCloseReport; W.closeCloseReport=closeCloseReport; W.submitCloseReport=submitCloseReport;
W.reopenReport=reopenReport;
W.closeCompleteModal=closeCompleteModal; W.confirmComplete=confirmComplete;
W.openExportModal=openExportModal; W.closeExportModal=closeExportModal; W.runExport=runExport;
W.selectEquipment=selectEquipment; W.startEdit=startEdit; W.cancelEdit=cancelEdit; W.saveEdit=saveEdit;
W.setEditField=setEditField; W.saveNewEquipment=saveNewEquipment;
W.updateRepairField=updateRepairField; W.handleRepairStatusChange=handleRepairStatusChange;
W.setFilter=setFilter; W.setSearch=setSearch; W.setReportsTab=setReportsTab;
W.openMigrationTool=openMigrationTool; W.closeMigrationTool=closeMigrationTool;
W.switchMigTab=switchMigTab; W.handleMigDrop=handleMigDrop; W.handleMigFile=handleMigFile;
W.parseMigJSON=parseMigJSON; W.resetMigration=resetMigration; W.runMigration=runMigration;
W.renderMigPreview=renderMigPreview;
W.toggleActive=toggleActive;

// ════════════════════════════════════════════════════════════════════════
// AUTH BOOT
// ════════════════════════════════════════════════════════════════════════
bootAuth();

// Sign Out now means what it says — there is no equipment-specific session
// anymore, only the portal's. Ending it here ends it everywhere.
async function doSignOut() {
  await logActivity('signin','signout',{ target: portalAuth.currentUser?.email || '' });
  teardownServiceSession();
  await signOut(portalAuth);
  window.location.href = '/';
}


// ════════════════════════════════════════════════════════════════════════
// REAL-TIME LISTENERS
// ════════════════════════════════════════════════════════════════════════
function stopListeners() {
  if (unsubEq)   { unsubEq();   unsubEq   = null; }
  if (unsubRpts) { unsubRpts(); unsubRpts = null; }
}

function startListeners() {
  stopListeners(); // never stack a second set of feeds on top of the first
  unsubEq = onSnapshot(col('equipment'), snap => {
    equipment = snap.docs.map(d => ({ id:d.id, ...d.data() }));
    render();
  }, err => console.error('Equipment listener error:', err));

  unsubRpts = onSnapshot(col('reports'), snap => {
    reports = snap.docs.map(d => ({ id:d.id, ...d.data() }));
    updateReportsBadge();
    if (currentView==='reports'||currentView==='detail') render();
  }, err => console.error('Reports listener error:', err));
}

function updateReportsBadge() {
  const active = reports.filter(r=>r.status==='active').length;
  const badge  = document.getElementById('reportsBadge');
  if (badge) { badge.textContent=active; if(active>0) badge.classList.remove('hidden'); else badge.classList.add('hidden'); }
}

// ════════════════════════════════════════════════════════════════════════
// NAVIGATION
// ════════════════════════════════════════════════════════════════════════
function setView(v, eqId) {
  currentView = v;
  if (eqId !== undefined) selectedEqId = eqId;
  editMode = false; editForm = {};
  // Update nav buttons
  ['Dash','Reports'].forEach(n => document.getElementById('nav'+n)?.classList.remove('on'));
  if (v==='dashboard') document.getElementById('navDash')?.classList.add('on');
  if (v==='reports')   document.getElementById('navReports')?.classList.add('on');
  // Topbar buttons
  const addBtn    = document.getElementById('addEqBtn');
  const detailAct = document.getElementById('detailActions');
  if (addBtn)    addBtn.classList.toggle('hidden', v!=='dashboard');
  if (detailAct) { detailAct.classList.add('hidden'); detailAct.innerHTML=''; }
  render();
}

function selectEquipment(id) { setView('detail', id); }

// ════════════════════════════════════════════════════════════════════════
// RENDER
// ════════════════════════════════════════════════════════════════════════
function render() {
  const mc = document.getElementById('mainContent');
  if (!mc) return;
  if      (currentView==='dashboard')     mc.innerHTML = renderDashboard();
  else if (currentView==='detail')        mc.innerHTML = renderDetail();
  else if (currentView==='addEquipment')  mc.innerHTML = renderAddEquipment();
  else if (currentView==='reports')       mc.innerHTML = renderReports();
  updateDetailActions();
}

// ── Dashboard ──────────────────────────────────────────────────────────
function renderDashboard() {
  const filtered = equipment.filter(eq => {
    const ms = filterStatus==='all' || eq.status===filterStatus;
    const mt = filterType==='all'   || eq.equipType===filterType;
    const mq = !searchQ || (eq.name||'').toLowerCase().includes(searchQ.toLowerCase()) || (eq.brand||'').toLowerCase().includes(searchQ.toLowerCase());
    return ms && mt && mq;
  });
  const grouped = {};
  filtered.forEach(eq => { const t=eq.equipType||'Other'; if(!grouped[t]) grouped[t]=[]; grouped[t].push(eq); });
  const typeFilters = ['all',...EQ_TYPES].map(t =>
    `<button class="filter-btn${filterType===t?' on':''}" onclick="setFilter('type','${t}')">${t==='all'?'All Types':t}</button>`
  ).join('');
  const statusFilters = ['all','active','needs_service','not_working'].map(s =>
    `<button class="filter-btn${filterStatus===s?' on':''}" onclick="setFilter('status','${s}')">${s==='all'?'All Statuses':STATUS_LABELS[s]}</button>`
  ).join('');
  let cards = '';
  if (filtered.length===0) {
    cards = '<div style="color:#4a4a7a;padding:40px;text-align:center">No equipment found.</div>';
  } else {
    Object.entries(grouped).sort(([a],[b])=>a.localeCompare(b)).forEach(([type, items]) => {
      cards += `<div class="type-header">${type} <span style="color:#4a4a7a;font-weight:400">(${items.length})</span></div>`;
      cards += '<div class="cards-grid">';
      items.forEach(eq => {
        const eqReports  = reports.filter(r=>r.status==='active'&&r.equipId===eq.id);
        const sc         = STATUS_COLORS[eq.status]||'#94a3b8';
        const rptBadge   = eqReports.length ? `<div style="margin-top:8px;padding-top:8px;border-top:1px solid #1e2035">${eqReports.slice(0,2).map(r=>`<div style="display:flex;align-items:center;justify-content:space-between;padding:3px 6px;border-radius:4px;background:#0a0a1a;margin-bottom:2px"><span style="font-size:10px;color:#94a3b8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1">${r.title}</span><span class="pbadge p-${r.priority}" style="margin-left:5px;flex-shrink:0">${r.priority}</span></div>`).join('')}${eqReports.length>2?`<div style="font-size:10px;color:#4a4a7a;text-align:center">+${eqReports.length-2} more</div>`:''}</div>` : '';
        cards += `<div class="eq-card" onclick="selectEquipment('${eq.id}')">
          <div class="card-head" onclick="event.stopPropagation()">
            <div style="display:flex;align-items:center;gap:5px">
              <span class="ind-dot" style="background:${sc};box-shadow:0 0 5px ${sc}88" title="${STATUS_LABELS[eq.status]}"></span>
            </div>
            <button class="btn-xs btn-ghost" style="border:none;background:transparent;color:#4a4a7a;font-size:14px;cursor:pointer;padding:2px 6px" onclick="openAddReportModal('${eq.id}')" title="Add service report">+</button>
          </div>
          <div class="card-img">${eqIconSVG(eq.image||'monitor',60)}</div>
          <div class="card-body">
            <div class="card-name">${eq.name}</div>
            <div class="card-sub">${eq.brand||''}${eq.model?' · '+eq.model:''}</div>
            <span class="status-pill s-${eq.status}">${STATUS_LABELS[eq.status]||eq.status}</span>
            ${rptBadge}
          </div>
        </div>`;
      });
      cards += '</div>';
    });
  }
  return `<div class="page">
    <div class="toolbar">
      <input class="search-inp" placeholder="Search by name, brand..." value="${searchQ}" oninput="setSearch(this.value)">
      ${statusFilters}
      <div style="width:1px;height:20px;background:#1e2035"></div>
      ${typeFilters}
    </div>
    ${cards}
  </div>`;
}

// ── Detail view ────────────────────────────────────────────────────────
function renderDetail() {
  const eq = equipment.find(e=>e.id===selectedEqId);
  if (!eq) return '<div class="page" style="color:#4a4a7a;padding:40px">Equipment not found. <button class="btn btn-ghost btn-sm" onclick="setView(\'dashboard\')">← Back</button></div>';
  const eqRpts = reports.filter(r=>r.equipId===eq.id);
  const activeR = eqRpts.filter(r=>r.status==='active');
  const sc = STATUS_COLORS[eq.status]||'#94a3b8';
  if (editMode) {
    return `<div class="page">
      <div style="display:flex;align-items:center;gap:14px;margin-bottom:18px">
        <button class="btn btn-ghost btn-sm" onclick="setView('dashboard')">← Back</button>
        <div style="font-size:18px;font-weight:800">${eq.name}</div>
      </div>
      <div class="edit-banner"><span>Edit Mode — save or cancel when done</span></div>
      <div class="sec">
        <div class="sec-title">Equipment Info</div>
        <div class="fgrid" style="gap:12px;margin-bottom:12px">
          <div><label class="fl">Name</label><input class="ei" value="${editForm.name||''}" onchange="setEditField('name',this.value)"></div>
          <div><label class="fl">Equipment Type</label><select class="es" onchange="setEditField('equipType',this.value)">${EQ_TYPES.map(t=>`<option${(editForm.equipType||eq.equipType)===t?' selected':''}>${t}</option>`).join('')}</select></div>
          <div><label class="fl">Brand</label><input class="ei" value="${editForm.brand||''}" onchange="setEditField('brand',this.value)"></div>
          <div><label class="fl">Model</label><input class="ei" value="${editForm.model||''}" onchange="setEditField('model',this.value)"></div>
          <div><label class="fl">Serial Number</label><input class="ei" value="${editForm.sn||''}" onchange="setEditField('sn',this.value)"></div>
          <div><label class="fl">Start Date</label><input type="date" class="ei" value="${editForm.startDate||''}" onchange="setEditField('startDate',this.value)"></div>
          <div><label class="fl">Initial Price ($)</label><input class="ei" value="${editForm.price||''}" onchange="setEditField('price',this.value)"></div>
          <div><label class="fl">Location</label><select class="es" onchange="setEditField('location',this.value)">${DEFAULT_LOCS.map(l=>`<option${(editForm.location||eq.location)===l?' selected':''}>${l}</option>`).join('')}</select></div>
          <div><label class="fl">IP Address</label><input class="ei" value="${editForm.ip||''}" onchange="setEditField('ip',this.value)" placeholder="192.168.1.x"></div>
        </div>
        <div class="divider"></div>
        <div style="font-size:11px;font-weight:700;color:#4a4a7a;text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Repair Facility</div>
        <div class="fgrid" style="gap:10px;margin-bottom:10px">
          <div><label class="fl">Facility Name</label><input class="ei" value="${editForm.repairFacility||''}" onchange="setEditField('repairFacility',this.value)"></div>
          <div><label class="fl">Address</label><input class="ei" value="${editForm.repairAddress||''}" onchange="setEditField('repairAddress',this.value)"></div>
        </div>
        <div class="divider"></div>
        <div style="display:flex;align-items:center;justify-content:space-between">
          <span style="font-size:13px;font-weight:600">Active / Inactive</span>
          <label class="toggle-wrap"><input type="checkbox" ${editForm.active!==false?'checked':''} onchange="setEditField('active',this.checked)"><span class="toggle-track"></span></label>
        </div>
      </div>
    </div>`;
  }
  // View mode
  const rptRows = eqRpts.map(r => {
    const isActive = r.status==='active';
    return `<div class="rpt-card${isActive?' active':''}">
      <div style="display:flex;align-items:flex-start;gap:10px;margin-bottom:${isActive?'12px':'0'}">
        <div style="flex:1">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:4px">
            <span style="font-size:13px;font-weight:700">${r.title}</span>
            <span class="pbadge p-${r.priority}">${r.priority}</span>
            <span class="chip" style="background:${r.usable?'#16a34a22':'#7f1d1d22'};color:${r.usable?'#86efac':'#fca5a5'}">${r.usable?'Usable':'Out of Service'}</span>
            ${!isActive?`<span class="chip" style="background:#37415122;color:#9ca3af">Closed</span>`:''}
          </div>
          <div style="font-size:11px;color:#4a4a7a;font-family:'DM Mono',monospace;margin-bottom:5px">${r.date||''}${r.openedBy?' · '+r.openedBy:''}</div>
          <div style="font-size:13px;color:#94a3b8;line-height:1.5">${r.description||''}</div>
          ${!isActive&&r.closeReason?`<div style="margin-top:6px;font-size:12px;color:#64748b;font-style:italic">Closed ${r.closeDate||''}${r.closedBy?' by '+r.closedBy:''}: ${r.closeReason}</div>`:''}
        </div>
        ${isActive?`<div style="display:flex;gap:5px;flex-shrink:0">
          <button class="btn btn-danger btn-xs" onclick="openCloseReport('${r.id}')">Close</button>
        </div>`:`<button class="btn btn-success btn-xs" onclick="reopenReport('${r.id}')">Reopen</button>`}
      </div>
      ${isActive?`<div style="background:#080c14;border:1px solid #1e2035;border-radius:8px;padding:12px">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:#4a4a7a;margin-bottom:10px">Repair Tracking</div>
        <div class="repair-grid">
          <div style="grid-column:1/-1" class="repair-field"><label>Repair Status</label>
            <select class="ri" onchange="handleRepairStatusChange('${r.id}',this.value)">
              ${REPAIR_STATUSES.map(s=>`<option value="${s}"${r.repairStatus===s?' selected':''}>${REPAIR_LABELS[s]}</option>`).join('')}
            </select>
          </div>
          <div class="repair-field"><label>Date Sent</label><input type="date" class="ri" value="${r.sentDate||''}" onchange="updateRepairField('${r.id}','sentDate',this.value)"></div>
          <div class="repair-field"><label>Date Received</label><input type="date" class="ri" value="${r.receivedDate||''}" ${!r.sentDate?'disabled style="opacity:.4"':''} onchange="updateRepairField('${r.id}','receivedDate',this.value)"></div>
          <div class="repair-field"><label>Cost ($)</label><input class="ri" placeholder="0.00" value="${r.cost||''}" onchange="updateRepairField('${r.id}','cost',this.value)"></div>
          <div class="repair-field"><label>Invoice #</label><input class="ri" placeholder="INV-001" value="${r.invoice||''}" onchange="updateRepairField('${r.id}','invoice',this.value)"></div>
        </div>
      </div>`:''}
    </div>`;
  }).join('');
  return `<div class="page">
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:22px">
      <button class="btn btn-ghost btn-sm" onclick="setView('dashboard')">← Back</button>
      <div style="flex:1">
        <div style="font-size:20px;font-weight:800">${eq.name}</div>
        <div style="font-size:11px;color:#4a4a7a;font-family:'DM Mono',monospace;margin-top:2px">${eq.brand||''}${eq.model?' / '+eq.model:''}${eq.equipType?` · ${eq.equipType}`:''}</div>
        <div style="display:flex;gap:8px;align-items:center;margin-top:6px">
          <span class="status-pill s-${eq.status}">${STATUS_LABELS[eq.status]||eq.status}</span>
        </div>
      </div>
    </div>
    <div class="sec">
      <div class="sec-title">Equipment Info</div>
      <div class="info-grid">
        ${[['Serial Number',eq.sn],['Location',eq.location],['Start Date',eq.startDate],['Price',eq.price?`$${Number(eq.price).toLocaleString()}`:'—'],['IP Address',eq.ip||'Not configured'],['Status',eq.active!==false?'Active':'Inactive']].map(([k,v])=>`<div><div class="info-label">${k}</div><div class="info-val">${v||'—'}</div></div>`).join('')}
      </div>
      ${eq.repairFacility||eq.repairAddress?`<div class="divider"></div><div style="background:#080c14;border:1px solid #1e2035;border-radius:8px;padding:12px"><div style="font-size:10px;font-weight:700;text-transform:uppercase;color:#4a4a7a;margin-bottom:6px">Repair Facility</div>${eq.repairFacility?`<div style="font-size:13px;font-weight:600;color:#e2e8f0;margin-bottom:3px">${eq.repairFacility}</div>`:''}${eq.repairAddress?`<div style="font-size:12px;color:#94a3b8;font-family:'DM Mono',monospace;white-space:pre-line">${eq.repairAddress}</div>`:''}</div>`:''}
      <div class="divider"></div>
      <div style="display:flex;align-items:center;justify-content:space-between">
        <span style="font-size:13px;font-weight:600">Active / Inactive</span>
        <label class="toggle-wrap"><input type="checkbox" ${eq.active!==false?'checked':''} onchange="toggleActive('${eq.id}',this.checked)"><span class="toggle-track"></span></label>
      </div>
    </div>
    <div class="sec">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px">
        <div class="sec-title" style="margin-bottom:0">Service Reports</div>
        <button class="btn btn-primary btn-sm" onclick="openAddReportModal('${eq.id}')">+ New Report</button>
      </div>
      ${eqRpts.length===0?'<div style="color:#4a4a7a;font-size:13px">No service reports filed.</div>':rptRows}
    </div>
    <div class="sec">
      <div class="sec-title">Status Log</div>
      ${(eq.statusLog||[]).length===0?'<div style="color:#4a4a7a;font-size:13px">No status changes recorded.</div>':(eq.statusLog||[]).map(l=>`<div class="log-entry">${l.ts} — ${l.text}${l.actor?' ('+l.actor+')':''}</div>`).join('')}
    </div>
  </div>`;
}

// ── Add Equipment ──────────────────────────────────────────────────────
function renderAddEquipment() {
  return `<div class="page" style="max-width:700px">
    <div style="display:flex;align-items:center;gap:14px;margin-bottom:22px">
      <button class="btn btn-ghost btn-sm" onclick="setView('dashboard')">← Back</button>
      <div style="font-size:18px;font-weight:800">Add New Equipment</div>
    </div>
    <div class="sec">
      <div class="sec-title">Basic Info</div>
      <div class="fgrid" style="gap:12px;margin-bottom:12px">
        <div><label class="fl">Equipment Name *</label><input class="fi" id="nName" placeholder="e.g. IOL Argos"></div>
        <div><label class="fl">Equipment Type</label><select class="fs" id="nType">${EQ_TYPES.map(t=>`<option>${t}</option>`).join('')}</select></div>
        <div><label class="fl">Brand</label><input class="fi" id="nBrand"></div>
        <div><label class="fl">Model</label><input class="fi" id="nModel"></div>
        <div><label class="fl">Serial Number</label><input class="fi" id="nSN"></div>
        <div><label class="fl">Start Date</label><input type="date" class="fi" id="nDate" value="${today()}"></div>
        <div><label class="fl">Initial Price ($)</label><input class="fi" id="nPrice"></div>
        <div><label class="fl">Location</label><select class="fs" id="nLoc">${DEFAULT_LOCS.map(l=>`<option>${l}</option>`).join('')}</select></div>
        <div><label class="fl">IP Address</label><input class="fi" id="nIP" placeholder="192.168.1.x (optional)"></div>
      </div>
      <div class="divider"></div>
      <div style="font-size:11px;font-weight:700;color:#4a4a7a;text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px">Repair Facility (optional)</div>
      <div class="fgrid" style="gap:10px;margin-bottom:12px">
        <div><label class="fl">Facility Name</label><input class="fi" id="nRepairFac"></div>
        <div><label class="fl">Address</label><input class="fi" id="nRepairAddr"></div>
      </div>
    </div>
    <div id="addEqErr" class="err-txt hidden" style="margin-bottom:10px"></div>
    <div style="display:flex;gap:10px;justify-content:flex-end">
      <button class="btn btn-ghost" onclick="setView('dashboard')">Cancel</button>
      <button class="btn btn-primary" onclick="saveNewEquipment()">Add Equipment</button>
    </div>
  </div>`;
}

// ── Reports view ────────────────────────────────────────────────────────
function renderReports() {
  const activeRpts   = reports.filter(r=>r.status==='active');
  const closedRpts   = reports.filter(r=>r.status==='inactive');
  const displayRpts  = reportsTab==='active' ? activeRpts : closedRpts;
  const rptCards = displayRpts.map(r => {
    const eq = equipment.find(e=>e.id===r.equipId);
    const isActive = r.status==='active';
    return `<div class="rpt-card${isActive?' active':''}">
      <div style="display:flex;align-items:flex-start;gap:12px;margin-bottom:${isActive?'12px':'0'}">
        <div style="width:40px;height:40px;background:#0a0a1a;border:1px solid #1e2035;border-radius:8px;display:flex;align-items:center;justify-content:center;flex-shrink:0;color:#6366f1">${eqIconSVG(r.equipImage||'monitor',26)}</div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:3px">
            <span style="font-size:14px;font-weight:700">${r.title}</span>
            <span class="pbadge p-${r.priority}">${r.priority}</span>
            ${!r.usable?`<span class="chip" style="background:#7f1d1d22;color:#fca5a5">Out of Service</span>`:''}
            ${!isActive?`<span class="chip" style="background:#37415122;color:#9ca3af">Closed</span>`:''}
          </div>
          <div style="font-size:11px;color:#6366f1;font-family:'DM Mono',monospace;margin-bottom:4px">${eq?.name||r.equipName||''}</div>
          <div style="font-size:13px;color:#94a3b8;line-height:1.5">${r.description||''}</div>
          ${!isActive&&r.closeReason?`<div style="margin-top:5px;font-size:12px;color:#64748b;font-style:italic">Closed ${r.closeDate||''}${r.closedBy?' by '+r.closedBy:''}: ${r.closeReason}</div>`:''}
          <div style="font-size:11px;color:#4a4a7a;font-family:'DM Mono',monospace;margin-top:5px;display:flex;gap:12px;flex-wrap:wrap">
            <span>Filed ${r.date||''}</span>${r.openedBy?`<span style="color:#a5b4fc">By: ${r.openedBy}</span>`:''}${r.lastUpdated?`<span>Updated: ${r.lastUpdated}</span>`:''}
          </div>
        </div>
        ${isActive?`<button class="btn btn-danger btn-sm" style="flex-shrink:0" onclick="openCloseReport('${r.id}')">Close</button>`:`<button class="btn btn-success btn-sm" style="flex-shrink:0" onclick="reopenReport('${r.id}')">Reopen</button>`}
      </div>
      ${isActive?`<div style="background:#080c14;border:1px solid #1e2035;border-radius:8px;padding:12px">
        <div style="font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:#4a4a7a;margin-bottom:10px">Repair Tracking</div>
        <div class="repair-grid">
          <div style="grid-column:1/-1" class="repair-field"><label>Repair Status</label>
            <select class="ri" onchange="handleRepairStatusChange('${r.id}',this.value)">
              ${REPAIR_STATUSES.map(s=>`<option value="${s}"${r.repairStatus===s?' selected':''}>${REPAIR_LABELS[s]}</option>`).join('')}
            </select>
          </div>
          <div class="repair-field"><label>Date Sent</label><input type="date" class="ri" value="${r.sentDate||''}" onchange="updateRepairField('${r.id}','sentDate',this.value)"></div>
          <div class="repair-field"><label>Date Received</label><input type="date" class="ri" value="${r.receivedDate||''}" ${!r.sentDate?'disabled style="opacity:.4"':''} onchange="updateRepairField('${r.id}','receivedDate',this.value)"></div>
          <div class="repair-field"><label>Cost ($)</label><input class="ri" placeholder="0.00" value="${r.cost||''}" onchange="updateRepairField('${r.id}','cost',this.value)"></div>
          <div class="repair-field"><label>Invoice #</label><input class="ri" placeholder="INV-001" value="${r.invoice||''}" onchange="updateRepairField('${r.id}','invoice',this.value)"></div>
        </div>
      </div>`:''}
    </div>`;
  }).join('') || `<div style="text-align:center;padding:50px 20px;color:#4a4a7a">No ${reportsTab} reports.</div>`;
  return `<div class="page" style="max-width:860px">
    <div style="margin-bottom:18px">
      <div style="font-size:18px;font-weight:800">Service Reports</div>
      <div style="font-size:12px;color:#64748b;margin-top:3px">${activeRpts.length} active · ${closedRpts.length} closed</div>
    </div>
    <div style="display:flex;gap:3px;background:#0a0a1a;border-radius:9px;padding:3px;width:fit-content;margin-bottom:20px">
      ${['active','inactive'].map(t=>`<button class="nav-btn${reportsTab===t?' on':''}" onclick="setReportsTab('${t}')">${t==='active'?'Active':'Closed'}${t==='active'&&activeRpts.length>0?` <span class="badge" style="background:#6366f1;color:#fff">${activeRpts.length}</span>`:''}</button>`).join('')}
    </div>
    ${rptCards}
  </div>`;
}

// ════════════════════════════════════════════════════════════════════════
// DETAIL TOPBAR ACTIONS
// ════════════════════════════════════════════════════════════════════════
function updateDetailActions() {
  const el = document.getElementById('detailActions');
  if (!el) return;
  const isViewer = userRole === 'viewer';
  if (currentView==='detail') {
    el.classList.remove('hidden');
    if (isViewer) {
      el.innerHTML = ''; // viewers get no edit action at all
    } else if (editMode) {
      el.innerHTML=`<button class="btn btn-ghost btn-sm" onclick="cancelEdit()">Cancel</button><button class="btn btn-primary btn-sm" onclick="saveEdit()">Save Changes</button>`;
    } else {
      el.innerHTML=`<button class="btn btn-warn btn-sm" onclick="startEdit()">Edit Equipment</button>`;
    }
  } else {
    el.classList.add('hidden'); el.innerHTML='';
  }
  const addBtn = document.getElementById('addEqBtn');
  if (addBtn) addBtn.classList.toggle('hidden', currentView!=='dashboard' || isViewer);
}

// ════════════════════════════════════════════════════════════════════════
// EQUIPMENT CRUD
// ════════════════════════════════════════════════════════════════════════
async function saveNewEquipment() {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const name = document.getElementById('nName')?.value.trim();
  if (!name) { const el=document.getElementById('addEqErr'); if(el){el.textContent='Name is required';el.classList.remove('hidden');} return; }
  const data = {
    name, equipType:document.getElementById('nType')?.value,
    brand:document.getElementById('nBrand')?.value||'',
    model:document.getElementById('nModel')?.value||'',
    sn:document.getElementById('nSN')?.value||'',
    startDate:document.getElementById('nDate')?.value||today(),
    price:document.getElementById('nPrice')?.value||'',
    location:document.getElementById('nLoc')?.value||DEFAULT_LOCS[0],
    ip:document.getElementById('nIP')?.value||'',
    repairFacility:document.getElementById('nRepairFac')?.value||'',
    repairAddress:document.getElementById('nRepairAddr')?.value||'',
    status:'active', active:true, statusLog:[], createdAt:today()
  };
  try { await addDoc(col('equipment'), data); setView('dashboard'); }
  catch(e) { const el=document.getElementById('addEqErr'); if(el){el.textContent=e.message;el.classList.remove('hidden');} }
}

function startEdit() {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const eq=equipment.find(e=>e.id===selectedEqId); if(!eq) return;
  editForm={name:eq.name,equipType:eq.equipType||'',brand:eq.brand||'',model:eq.model||'',
    sn:eq.sn||'',startDate:eq.startDate||'',price:eq.price||'',location:eq.location||'',
    ip:eq.ip||'',repairFacility:eq.repairFacility||'',repairAddress:eq.repairAddress||'',active:eq.active!==false};
  editMode=true; render();
}
function cancelEdit() { editMode=false; editForm={}; render(); }
function setEditField(field, val) { editForm[field]=val; }

async function saveEdit() {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const eq=equipment.find(e=>e.id===selectedEqId); if(!eq) return;
  const logs=[...eq.statusLog||[]];
  if (editForm.status&&editForm.status!==eq.status) logs.unshift({id:uid(),ts:ts(),text:`Status: "${STATUS_LABELS[eq.status]}" → "${STATUS_LABELS[editForm.status]}"`,actor:'Manual Edit'});
  try {
    await updateDoc(dref('equipment',selectedEqId), {...editForm, statusLog:logs});
    editMode=false; editForm={};
  } catch(e) { alert('Save failed: '+e.message); }
}

async function toggleActive(id, val) {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  try { await updateDoc(dref('equipment',id), { active:val }); } catch(e) { alert(e.message); }
}

// Status recalc from reports
async function recalcStatus(equipId) {
  const active = reports.filter(r=>r.status==='active'&&r.equipId===equipId);
  const newStatus = active.length===0?'active':active.some(r=>!r.usable)?'not_working':'needs_service';
  const eq = equipment.find(e=>e.id===equipId); if(!eq) return;
  if (newStatus!==eq.status) {
    const logs=[{id:uid(),ts:ts(),text:`Status: "${STATUS_LABELS[eq.status]}" → "${STATUS_LABELS[newStatus]}"`,actor:'Auto (Service Reports)'},...(eq.statusLog||[])];
    await updateDoc(dref('equipment',equipId), {status:newStatus, statusLog:logs});
  }
}

// ════════════════════════════════════════════════════════════════════════
// REPORTS CRUD
// ════════════════════════════════════════════════════════════════════════
function openAddReportModal(eqId) {
  addReportEqId=eqId;
  const eq=equipment.find(e=>e.id===eqId);
  document.getElementById('addReportSubtitle').textContent=eq?.name||'Equipment';
  ['rOpenedBy','rTitle','rDesc'].forEach(id=>document.getElementById(id).value='');
  document.getElementById('rUsable').value='yes';
  document.getElementById('rPriority').value='high';
  hideEl('addReportErr'); hideEl('autoPriorityBadge');
  showEl('addReportModal');
}
function closeAddReport() { hideEl('addReportModal'); }
function onUsableChange() {
  const usable=document.getElementById('rUsable').value==='yes';
  document.getElementById('rPriority').disabled=!usable;
  document.getElementById('rPriority').style.opacity=usable?'1':'.5';
  if(!usable){document.getElementById('rPriority').value='high';}
  document.getElementById('autoPriorityBadge').classList.toggle('hidden',usable);
}
async function submitReport() {
  const openedBy=document.getElementById('rOpenedBy').value.trim();
  const title=document.getElementById('rTitle').value.trim();
  const desc=document.getElementById('rDesc').value.trim();
  if(!openedBy||!title||!desc){showEl('addReportErr');document.getElementById('addReportErr').textContent='All fields are required.';return;}
  const usable=document.getElementById('rUsable').value==='yes';
  const eq=equipment.find(e=>e.id===addReportEqId);
  const data={equipId:addReportEqId,equipName:eq?.name||'',equipImage:eq?.image||'monitor',
    title,description:desc,usable,priority:usable?document.getElementById('rPriority').value:'high',
    openedBy,date:today(),lastUpdated:today(),status:'active',
    repairStatus:'pending',sentDate:'',receivedDate:'',cost:'',invoice:'',
    closeReason:'',closeDate:'',closedBy:''};
  try {
    await addDoc(col('reports'), data);
    await recalcStatus(addReportEqId);
    closeAddReport();
  } catch(e){showEl('addReportErr');document.getElementById('addReportErr').textContent=e.message;}
}

function openCloseReport(rptId) {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  closeRptId=rptId;
  document.getElementById('cClosedBy').value='';
  document.getElementById('cReason').value='';
  hideEl('closeReportErr'); showEl('closeReportModal');
}
function closeCloseReport() { hideEl('closeReportModal'); }
async function submitCloseReport() {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const closedBy=document.getElementById('cClosedBy').value.trim();
  const reason=document.getElementById('cReason').value.trim();
  if(!closedBy||!reason){showEl('closeReportErr');document.getElementById('closeReportErr').textContent='Both fields required.';return;}
  const rpt=reports.find(r=>r.id===closeRptId); if(!rpt) return;
  try {
    await updateDoc(dref('reports',closeRptId),{status:'inactive',closeReason:reason,closeDate:today(),closedBy,lastUpdated:today()});
    await recalcStatus(rpt.equipId);
    closeCloseReport();
  } catch(e){showEl('closeReportErr');document.getElementById('closeReportErr').textContent=e.message;}
}

async function reopenReport(rptId) {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const rpt=reports.find(r=>r.id===rptId); if(!rpt) return;
  try {
    await updateDoc(dref('reports',rptId),{status:'active',closeReason:'',closeDate:'',closedBy:'',lastUpdated:today()});
    await recalcStatus(rpt.equipId);
  } catch(e){alert(e.message);}
}

async function updateRepairField(rptId, field, val) {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  try { await updateDoc(dref('reports',rptId),{[field]:val,lastUpdated:today()}); } catch(e){alert(e.message);}
}

function handleRepairStatusChange(rptId, status) {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  if (status==='completed') { completeRptId=rptId; showEl('completeModal'); return; }
  updateRepairField(rptId,'repairStatus',status);
}
async function confirmComplete(alsoClose) {
  if(!completeRptId) return;
  await updateRepairField(completeRptId,'repairStatus','completed');
  if (alsoClose) { openCloseReport(completeRptId); }
  closeCompleteModal(); completeRptId=null;
}
function closeCompleteModal() { hideEl('completeModal'); }

// ════════════════════════════════════════════════════════════════════════
// EXPORT
// ════════════════════════════════════════════════════════════════════════
function openExportModal() {
  closeGear();
  const list=document.getElementById('exportEqList');
  if(list){list.innerHTML=equipment.map(eq=>`<label style="display:flex;align-items:center;gap:8px;font-size:13px;color:#94a3b8;cursor:pointer;padding:4px 8px;border-radius:6px;background:#0a0a1a;border:1px solid #1e2035;margin-bottom:3px"><input type="checkbox" class="exp-eq-cb" data-id="${eq.id}" style="accent-color:#6366f1"> ${eq.name} <span style="color:#4a4a7a;font-size:11px">— ${eq.equipType||eq.brand||''}</span></label>`).join('');}
  showEl('exportModal');
}
function closeExportModal() { hideEl('exportModal'); }

function runExport() {
  const selectedIds=[...document.querySelectorAll('.exp-eq-cb:checked')].map(cb=>cb.dataset.id);
  const sel=selectedIds.length>0?equipment.filter(e=>selectedIds.includes(e.id)):equipment;
  const expInfo=document.getElementById('expInfo')?.checked;
  const expFac=document.getElementById('expRepairFac')?.checked;
  const expActive=document.getElementById('expActiveRpts')?.checked;
  const expDone=document.getElementById('expRepairsDone')?.checked;
  const wb=XLSX.utils.book_new();
  const H=(r)=>r.map(c=>({v:c,s:{font:{bold:true,color:{rgb:'FFFFFF'}},fill:{fgColor:{rgb:'1E1B4B'}}}}));
  if(expInfo){
    const rows=[['Equipment Name','Type','Brand','Model','Serial No','Location','Start Date','Price','Status','Active','IP Address']];
    // Group by type
    const byType={};
    sel.forEach(e=>{const t=e.equipType||'Other';if(!byType[t])byType[t]=[];byType[t].push(e);});
    Object.entries(byType).sort(([a],[b])=>a.localeCompare(b)).forEach(([type,items])=>{
      rows.push([`── ${type} ──`,'','','','','','','','','','']);
      items.forEach(e=>rows.push([e.name,e.equipType||'',e.brand||'',e.model||'',e.sn||'',e.location||'',e.startDate||'',e.price?`$${Number(e.price).toLocaleString()}`:'',STATUS_LABELS[e.status]||'',e.active!==false?'Yes':'No',e.ip||'']));
    });
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Equipment Info');
  }
  if(expFac){
    const rows=[['Equipment','Type','Repair Facility','Address']];
    sel.filter(e=>e.repairFacility||e.repairAddress).forEach(e=>rows.push([e.name,e.equipType||'',e.repairFacility||'',e.repairAddress||'']));
    if(rows.length>1) XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Repair Facilities');
  }
  if(expActive){
    const rows=[['Equipment','Type','Date Reported','Title','Priority','Usable','Repair Status','Opened By','Last Updated','Description']];
    sel.forEach(e=>reports.filter(r=>r.equipId===e.id&&r.status==='active').forEach(r=>rows.push([e.name,e.equipType||'',r.date||'',r.title||'',r.priority||'',r.usable?'Yes':'No',REPAIR_LABELS[r.repairStatus]||'',r.openedBy||'',r.lastUpdated||'',r.description||''])));
    if(rows.length===1) rows.push(['No active reports','','','','','','','','','']);
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Active Reports');
  }
  if(expDone){
    const rows=[['Equipment','Type','Date Reported','Title','Opened By','Closed By','Date Closed','Closure Reason','Repair Status','Date Sent','Date Received','Cost','Invoice','Last Updated']];
    sel.forEach(e=>reports.filter(r=>r.equipId===e.id&&r.status==='inactive').forEach(r=>rows.push([e.name,e.equipType||'',r.date||'',r.title||'',r.openedBy||'',r.closedBy||'',r.closeDate||'',r.closeReason||'',REPAIR_LABELS[r.repairStatus]||'',r.sentDate||'',r.receivedDate||'',r.cost?`$${r.cost}`:'',r.invoice||'',r.lastUpdated||''])));
    if(rows.length===1) rows.push(['No completed repairs','','','','','','','','','','','','','']);
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(rows),'Repairs Done');
  }
  XLSX.writeFile(wb,`plessen-equipment-${today()}.xlsx`);
  closeExportModal();
}

// ════════════════════════════════════════════════════════════════════════
// GEAR + FILTERS + MISC
// ════════════════════════════════════════════════════════════════════════
// Gear menu (top-left) — shared PMS layout. Sign Out is always last.
const gearApi = mountGearMenu(document.getElementById('gearSlot'), {
  theme: 'dark',
  identity: { name: 'Equipment', detail: 'Checking access…' },
  sections: [
    { label: 'Data Management', items: [
      { label: 'Export Data', icon: GEAR_ICONS.download, onClick: () => openExportModal() } ] },
    { label: 'Advanced', items: [
      { id: 'migrationToolBtn', label: 'Migration Tool', icon: GEAR_ICONS.download, hidden: true, onClick: () => openMigrationTool() } ] }
  ],
  onSignOut: () => doSignOut()
});
function toggleGear() { /* kept for old inline handlers; the menu toggles itself */ }
function closeGear() { gearApi && gearApi.close(); }
function setFilter(type,val){if(type==='status')filterStatus=val;else filterType=val;render();}
function setSearch(val){searchQ=val;render();}
function setReportsTab(tab){reportsTab=tab;render();}

// ════════════════════════════════════════════════════════════════════════
// SVG ICONS
// ════════════════════════════════════════════════════════════════════════
function eqIconSVG(type,size) {
  const icons={
    monitor:`<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><rect x="4" y="8" width="48" height="30" rx="4" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="8" y="12" width="40" height="22" rx="2" fill="currentColor" fill-opacity=".08"/><rect x="18" y="38" width="20" height="5" fill="currentColor" fill-opacity=".3"/><rect x="14" y="42" width="28" height="3" rx="1.5" fill="currentColor" fill-opacity=".2"/></svg>`,
    camera: `<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><rect x="6" y="16" width="44" height="30" rx="5" stroke="currentColor" stroke-width="2.5" fill="none"/><path d="M22 16V10h12v6" stroke="currentColor" stroke-width="2.5"/><circle cx="28" cy="30" r="9" stroke="currentColor" stroke-width="2.5" fill="none"/><circle cx="28" cy="30" r="4" fill="currentColor" fill-opacity=".3"/></svg>`,
    tablet: `<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><rect x="12" y="4" width="32" height="48" rx="5" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="16" y="10" width="24" height="32" rx="2" fill="currentColor" fill-opacity=".08"/><circle cx="28" cy="46" r="2.5" stroke="currentColor" stroke-width="2"/></svg>`,
    router: `<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><rect x="8" y="32" width="40" height="16" rx="4" stroke="currentColor" stroke-width="2.5" fill="none"/><line x1="18" y1="32" x2="18" y2="20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><line x1="28" y1="32" x2="28" y2="14" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><line x1="38" y1="32" x2="38" y2="20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/><circle cx="20" cy="40" r="3" fill="#22c55e" fill-opacity=".8"/><circle cx="30" cy="40" r="3" fill="#22c55e" fill-opacity=".8"/></svg>`,
    phone:  `<svg width="${size}" height="${size}" viewBox="0 0 56 56" fill="none"><rect x="16" y="4" width="24" height="48" rx="5" stroke="currentColor" stroke-width="2.5" fill="none"/><rect x="20" y="10" width="16" height="30" rx="2" fill="currentColor" fill-opacity=".08"/><circle cx="28" cy="46" r="2.5" stroke="currentColor" stroke-width="2"/></svg>`,
  };
  return icons[type]||icons.monitor;
}

// ════════════════════════════════════════════════════════════════════════
// UI HELPERS
// ════════════════════════════════════════════════════════════════════════
function showEl(id){document.getElementById(id)?.classList.remove('hidden')}
function hideEl(id){document.getElementById(id)?.classList.add('hidden')}
function showApp(){showEl('appScreen');render()}

// ════════════════════════════════════════════════════════════════════════
// PORTAL OVERLAY
// ════════════════════════════════════════════════════════════════════════
let poCountdownIv = null;
// opts: { title, retrySeconds } — retrySeconds reloads the page instead of
// redirecting to the portal (used while a new config is deploying).
function showPortalBlocked(message, opts = {}) {
  const overlay   = document.getElementById('portalOverlay');
  const loading   = document.getElementById('poLoading');
  const blocked   = document.getElementById('poBlocked');
  const sub       = document.getElementById('poSub');
  const countdown = document.getElementById('poCountdown');
  if (overlay) { overlay.style.display = 'flex'; overlay.style.opacity = '1'; }
  if (loading) loading.style.display = 'none';
  if (blocked) blocked.classList.remove('hidden');
  if (sub && message) sub.textContent = message;
  const title = blocked && blocked.querySelector('.po-title');
  if (title) title.textContent = opts.title || 'Portal Sign-In Required';
  hideEl('appScreen');
  if (poCountdownIv) clearInterval(poCountdownIv); // don't stack timers on repeated calls
  const retry = !!opts.retrySeconds;
  let secs = retry ? opts.retrySeconds : 5;
  const label = () => (retry ? 'Retrying in ' : 'Redirecting in ') + secs + ' second' + (secs!==1?'s':'') + '...';
  if (countdown) countdown.textContent = label();
  poCountdownIv = setInterval(() => {
    secs--;
    if (countdown) countdown.textContent = label();
    if (secs <= 0) { clearInterval(poCountdownIv); if (retry) window.location.reload(); else window.location.href = '/'; }
  }, 1000);
}
function removePortalOverlay() {
  const overlay = document.getElementById('portalOverlay');
  if (!overlay) return;
  overlay.style.opacity = '0';
  setTimeout(() => overlay.remove(), 320);
}

// ════════════════════════════════════════════════════════════════════════
// MIGRATION TOOL
// ════════════════════════════════════════════════════════════════════════
let migTab = 'equipment';
let migRows = [];
let migHeaders = [];

const EQ_FIELDS = [
  { key:'name',           label:'Equipment Name', req:true,  hints:['name','equipment','equipment name','item'] },
  { key:'equipType',      label:'Type',           req:false, hints:['type','equipment type','category','kind'] },
  { key:'brand',          label:'Brand',          req:false, hints:['brand','manufacturer','make'] },
  { key:'model',          label:'Model',          req:false, hints:['model','model number','model no'] },
  { key:'sn',             label:'Serial Number',  req:false, hints:['sn','serial','serial number','s/n'] },
  { key:'location',       label:'Location',       req:false, hints:['location','room','area','department'] },
  { key:'startDate',      label:'Start Date',     req:false, hints:['start date','purchase date','date','acquired'] },
  { key:'price',          label:'Price ($)',       req:false, hints:['price','cost','purchase price'] },
  { key:'ip',             label:'IP Address',     req:false, hints:['ip','ip address'] },
  { key:'repairFacility', label:'Repair Facility',req:false, hints:['repair facility','service provider','vendor'] },
  { key:'repairAddress',  label:'Repair Address', req:false, hints:['repair address','address'] },
];

const RPT_FIELDS = [
  { key:'equipName',   label:'Equipment Name', req:true,  hints:['equipment','equipment name','name','asset'] },
  { key:'title',       label:'Issue Title',    req:true,  hints:['title','issue','problem','fault'] },
  { key:'description', label:'Description',    req:false, hints:['description','details','notes','comments'] },
  { key:'priority',    label:'Priority',       req:false, hints:['priority','urgency','severity'] },
  { key:'openedBy',    label:'Opened By',      req:false, hints:['opened by','reported by','technician'] },
  { key:'date',        label:'Date Opened',    req:false, hints:['date','open date','reported date'] },
  { key:'closeReason', label:'Close Reason',   req:false, hints:['close reason','resolution','fix'] },
  { key:'closeDate',   label:'Date Closed',    req:false, hints:['close date','resolved date'] },
  { key:'closedBy',    label:'Closed By',      req:false, hints:['closed by','resolved by'] },
  { key:'cost',        label:'Repair Cost ($)',req:false, hints:['cost','repair cost','amount'] },
  { key:'invoice',     label:'Invoice #',      req:false, hints:['invoice','invoice number'] },
];

function openMigrationTool() { if (!adminOnly()) return; closeGear(); resetMigration(); showEl('migrationModal'); }
function closeMigrationTool() { hideEl('migrationModal'); }

function switchMigTab(tab) {
  migTab = tab;
  document.getElementById('migTabEq').classList.toggle('on', tab==='equipment');
  document.getElementById('migTabRpt').classList.toggle('on', tab==='repair');
  if (migRows.length) renderMigMapping();
}

function handleMigDrop(e) {
  e.preventDefault();
  document.getElementById('migDropZone').classList.remove('over');
  if (e.dataTransfer.files[0]) handleMigFile(e.dataTransfer.files[0]);
}

function handleMigFile(file) {
  if (!file) return;
  clearMigErr();
  const ext = file.name.split('.').pop().toLowerCase();
  const reader = new FileReader();
  if (ext === 'json') {
    reader.onload = e => parseMigJSONStr(e.target.result);
    reader.readAsText(file);
  } else if (ext==='xlsx'||ext==='xls') {
    reader.onload = e => {
      try {
        const wb = XLSX.read(new Uint8Array(e.target.result), {type:'array'});
        const ws = wb.Sheets[wb.SheetNames[0]];
        migRows    = XLSX.utils.sheet_to_json(ws, {defval:''});
        migHeaders = migRows.length ? Object.keys(migRows[0]) : [];
        if (!migRows.length) { showMigErr('No data rows found.'); return; }
        renderMigMapping();
      } catch(err) { showMigErr('Could not read file: ' + err.message); }
    };
    reader.readAsArrayBuffer(file);
  } else { showMigErr('Unsupported file type. Use .xlsx, .xls, or .json'); }
}

function parseMigJSON() { parseMigJSONStr(document.getElementById('migJsonPaste').value.trim()); }
function parseMigJSONStr(str) {
  clearMigErr();
  try {
    const p = JSON.parse(str);
    migRows    = Array.isArray(p) ? p : [p];
    migHeaders = migRows.length ? Object.keys(migRows[0]) : [];
    if (!migRows.length) { showMigErr('No records found.'); return; }
    renderMigMapping();
  } catch(e) { showMigErr('Invalid JSON: ' + e.message); }
}

function autoDetectCol(hints, headers) {
  const lh = headers.map(h => (h||'').toLowerCase().trim());
  for (const hint of hints) {
    const idx = lh.findIndex(h => h===hint || h.includes(hint) || hint.includes(h));
    if (idx !== -1) return headers[idx];
  }
  return '(skip)';
}

function renderMigMapping() {
  const fields = migTab==='equipment' ? EQ_FIELDS : RPT_FIELDS;
  const cols   = ['(skip)', ...migHeaders];
  document.getElementById('migMappingRows').innerHTML = fields.map(f => {
    const auto = autoDetectCol(f.hints, migHeaders);
    const opts = cols.map(c => `<option value="${c}"${c===auto?' selected':''}>${c}</option>`).join('');
    return `<div class="map-row">
      <div class="map-lbl">${f.label}${f.req?'<span class="map-req">*</span>':''}</div>
      <select class="map-sel" id="map_${f.key}" onchange="renderMigPreview()">${opts}</select>
    </div>`;
  }).join('');
  document.getElementById('migPreviewCount').textContent = '(first ' + Math.min(migRows.length,5) + ' of ' + migRows.length + ')';
  renderMigPreview();
  showEl('migMappingSection');
  const btn=document.getElementById('migImportBtn');
  btn.disabled=false; btn.style.opacity='1'; btn.style.cursor='pointer';
  btn.textContent='Import ' + migRows.length + ' Record' + (migRows.length!==1?'s':'');
}

function renderMigPreview() {
  const fields  = migTab==='equipment' ? EQ_FIELDS : RPT_FIELDS;
  const preview = migRows.slice(0,5);
  const thead   = '<tr>' + fields.map(f=>`<th>${f.label}</th>`).join('') + '</tr>';
  const tbody   = preview.map(row => {
    const cells = fields.map(f => {
      const sel = document.getElementById('map_'+f.key);
      const col = sel ? sel.value : '';
      return `<td title="${col&&col!=='(skip)'?row[col]||'':''}">${col&&col!=='(skip)'?(row[col]||'—'):'—'}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  document.getElementById('migPreviewTable').innerHTML = `<thead>${thead}</thead><tbody>${tbody}</tbody>`;
}

function getMigMapping(fields) {
  const m = {};
  fields.forEach(f => { const el=document.getElementById('map_'+f.key); m[f.key]=el?el.value:'(skip)'; });
  return m;
}

async function runMigration() {
  if (!adminOnly()) { if (typeof render==='function') render(); return; }
  const fields  = migTab==='equipment' ? EQ_FIELDS : RPT_FIELDS;
  const mapping = getMigMapping(fields);
  const missing = fields.filter(f => f.req && (!mapping[f.key]||mapping[f.key]==='(skip)'));
  if (missing.length) { showMigErr('Required fields not mapped: '+missing.map(f=>f.label).join(', ')); return; }
  showEl('migProgressSection'); hideEl('migResult'); clearMigErr();
  document.getElementById('migImportBtn').disabled = true;
  if (migTab==='equipment') await importEquipmentRows(mapping);
  else                       await importRepairRows(mapping);
}

async function importEquipmentRows(mapping) {
  let done=0,skipped=0,errors=[];
  const fill=document.getElementById('migProgFill');
  const msg=document.getElementById('migProgressMsg');
  for (let i=0;i<migRows.length;i++) {
    const row  = migRows[i];
    const name = getCol(row,mapping.name);
    if (!name) { skipped++; continue; }
    try {
      await addDoc(col('equipment'), {
        name,
        equipType:      getCol(row,mapping.equipType)||'Other',
        brand:          getCol(row,mapping.brand),
        model:          getCol(row,mapping.model),
        sn:             getCol(row,mapping.sn),
        location:       getCol(row,mapping.location),
        startDate:      fmtDateCol(getCol(row,mapping.startDate)),
        price:          getCol(row,mapping.price),
        ip:             getCol(row,mapping.ip),
        repairFacility: getCol(row,mapping.repairFacility),
        repairAddress:  getCol(row,mapping.repairAddress),
        status:'active', active:true, statusLog:[], createdAt:today(), importedAt:today()
      });
      done++;
    } catch(e) { errors.push(name+': '+e.message); }
    fill.style.width=Math.round(((i+1)/migRows.length)*100)+'%';
    msg.textContent='Importing '+done+' of '+migRows.length+'...';
  }
  showMigResult(done,skipped,errors,'equipment records');
}

async function importRepairRows(mapping) {
  const eqSnap = await getDocs(col('equipment'));
  const eqMap  = {};
  eqSnap.docs.forEach(d => { if(d.data().name) eqMap[d.data().name.toLowerCase().trim()]=d.id; });
  let done=0,skipped=0,unlinked=0,errors=[];
  const fill=document.getElementById('migProgFill');
  const msg=document.getElementById('migProgressMsg');
  for (let i=0;i<migRows.length;i++) {
    const row       = migRows[i];
    const equipName = getCol(row,mapping.equipName);
    const title     = getCol(row,mapping.title);
    if (!equipName||!title) { skipped++; continue; }
    const equipId = eqMap[equipName.toLowerCase().trim()]||null;
    if (!equipId) unlinked++;
    const rawClose  = getCol(row,mapping.closeDate);
    const isClosed  = !!(rawClose||getCol(row,mapping.closeReason));
    try {
      await addDoc(col('reports'), {
        equipId:equipId||'', equipName, title,
        description:getCol(row,mapping.description),
        priority:(getCol(row,mapping.priority)||'medium').toLowerCase(),
        openedBy:getCol(row,mapping.openedBy),
        date:fmtDateCol(getCol(row,mapping.date))||today(),
        lastUpdated:today(),
        status:isClosed?'inactive':'active',
        repairStatus:'pending', usable:true,
        closeReason:getCol(row,mapping.closeReason),
        closeDate:fmtDateCol(rawClose),
        closedBy:getCol(row,mapping.closedBy),
        cost:getCol(row,mapping.cost),
        invoice:getCol(row,mapping.invoice),
        importedAt:today()
      });
      done++;
    } catch(e) { errors.push(title+': '+e.message); }
    fill.style.width=Math.round(((i+1)/migRows.length)*100)+'%';
    msg.textContent='Importing '+done+' of '+migRows.length+'...';
  }
  const extra = unlinked ? unlinked+' record'+(unlinked!==1?'s':'')+' saved without equipment link (no match found by name).' : '';
  showMigResult(done,skipped,errors,'repair records',extra);
}

function getCol(row,col) { if(!col||col==='(skip)')return''; return String(row[col]||'').trim(); }
function fmtDateCol(val) {
  if (!val) return '';
  if (typeof val==='number'&&val>10000) { const d=new Date(Math.round((val-25569)*86400*1000)); return d.toISOString().split('T')[0]; }
  const d=new Date(val); return isNaN(d.getTime())?'':d.toISOString().split('T')[0];
}
function showMigResult(done,skipped,errors,noun,extra) {
  hideEl('migProgressSection');
  const el=document.getElementById('migResult');
  el.className='mig-result '+(errors.length?'err':'ok');
  el.innerHTML='<strong>✓ '+done+' '+noun+' imported.</strong>'
    +(skipped?' '+skipped+' rows skipped (missing required fields).':'')
    +(extra?'<br><span style="font-weight:400">'+extra+'</span>':'')
    +(errors.length?'<br>Errors: '+errors.slice(0,3).join('; ')+(errors.length>3?'...':''):'');
  showEl('migResult');
  document.getElementById('migImportBtn').disabled=false;
}
function resetMigration() {
  migRows=[]; migHeaders=[];
  ['migMappingSection','migProgressSection','migResult'].forEach(id=>hideEl(id));
  clearMigErr();
  const fi=document.getElementById('migFileInput'); if(fi) fi.value='';
  const jp=document.getElementById('migJsonPaste'); if(jp) jp.value='';
  const pf=document.getElementById('migProgFill'); if(pf) pf.style.width='0%';
  const btn=document.getElementById('migImportBtn');
  if(btn){btn.disabled=true;btn.style.opacity='.5';btn.style.cursor='not-allowed';btn.textContent='Import Records';}
}
function showMigErr(msg){showEl('migErr');document.getElementById('migErr').textContent=msg;}
function clearMigErr(){hideEl('migErr');}
