// Plessen Management System — Inventory: portal sign-in check, location, gear menu, session timeout, undo policy (ES module)
// Part of the Inventory page. Was inventory-auth.js, unchanged (Phase 1b, 2026-12-18).

import { portalAuth, portalDb, loadConfig, describeServiceError,
         loadLocations, resolveLocation, rememberLocation, renderLocationSwitcher,
         LEGACY_LOCATION, logActivity, setActivityActor, setActivityContext,
         logAccessChange, logAccessBlocked,
         startSessionGuard, mountGearMenu, GEAR_ICONS, watchInventoryPolicy } from '/crypto.js';
setActivityContext({ system: 'inventory' });

// Staff undo setting (portal → Security → Inventory), kept live.
var _invPolicyUnsub=null;
function startInventoryPolicy(){
  if(_invPolicyUnsub) return;
  _invPolicyUnsub=watchInventoryPolicy(function(p){
    window._invUndoPolicy=p;
    try{ if(typeof window.renderHistPanel==='function' && document.getElementById('histBody')) window.renderHistPanel(); }catch(e){}
  });
}

// Gear menu (top-left) — shared PMS layout. "Settings" keeps the id the main
// script already shows/hides by role (admin only). Sign Out is always last.
var gearApi=mountGearMenu(document.getElementById('gearSlot'),{
  theme:'onColor',
  identity:{ name:'Inventory', detail:'Checking access…' },
  sections:[{ label:'Inventory', items:[
    { id:'settingsBtn', label:'Settings — roster & PINs', icon:GEAR_ICONS.settings, hidden:true,
      onClick:function(){ if(window.openSettings) window.openSettings(); } } ] }],
  onSignOut:function(){ if(window.doLogout) window.doLogout(); }
});
// The main (non-module) script logs migration steps through this bridge.
window._logActivity = function(category, action, info){ return logActivity(category, action, info||{}); };
import { onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-auth.js';
import { doc, onSnapshot } from 'https://www.gstatic.com/firebasejs/10.7.1/firebase-firestore.js';

// The original site — its pre-location data (plessen/*) is moved into
// sites/STX/… by the one-time move tool in the main script.
window._legacyLocation = LEGACY_LOCATION;

var poCountdownIv=null;
// opts: { title, retrySeconds } — retrySeconds reloads the page instead of
// redirecting to the portal (used while a new config is deploying).
function showPortalBlocked(message,opts){
  opts=opts||{};
  var o=document.getElementById('portalOverlay');
  var l=document.getElementById('poLoading'),b=document.getElementById('poBlocked'),
      c=document.getElementById('poCountdown'),s2=document.getElementById('poSub');
  if(o){o.style.display='flex';o.style.opacity='1';}
  if(l)l.style.display='none';if(b)b.style.display='block';
  if(s2&&message)s2.textContent=message;
  var t=b&&b.querySelector('.po-title');if(t)t.textContent=opts.title||'Portal Sign-In Required';
  if(window._teardownInventoryService)window._teardownInventoryService();
  if(poCountdownIv)clearInterval(poCountdownIv);
  var retry=!!opts.retrySeconds;
  var s=retry?opts.retrySeconds:5;
  var label=function(){return (retry?'Retrying in ':'Redirecting in ')+s+' second'+(s!==1?'s':'')+'...';};
  if(c)c.textContent=label();
  poCountdownIv=setInterval(function(){s--;if(c)c.textContent=label();if(s<=0){clearInterval(poCountdownIv);if(retry)window.location.reload();else window.location.href='/';}},1000);
}
function removePortalOverlay(){
  var o=document.getElementById('portalOverlay');if(!o)return;o.style.opacity='0';setTimeout(function(){o.remove();},320);
}

// Sign Out inside the app ends the PORTAL session, not just this tab's.
window._portalSignOut=async function(){
  await logActivity('signin','signout',{ target: portalAuth.currentUser ? portalAuth.currentUser.email : '' });
  await signOut(portalAuth); window.location.href='/';
};

// ── Location + role, decided LIVE from the portal profile ──────────────────
// Access is per location: { STX:'editor', STT:'viewer' }. editor → the
// location's admin account, viewer → its tech account. Changing access, or
// removing a location, takes effect within seconds while the app is open.
var profileUnsub=null, locationsCache=null, lastProfile=null, currentLoc=null, applySeq=0;
async function getLocations(){
  if(!locationsCache){ locationsCache=await loadLocations(); window._invLocations=locationsCache; }
  return locationsCache;
}

function applyProfile(profile){
  lastProfile=profile;
  setActivityActor(profile);
  startInventoryPolicy();
  startSessionGuard({ profile:profile, system:'inventory',
    signOut:function(){ if(window.doLogout) window.doLogout(); },
    beforeSignOut:function(){ return window._flushPendingSave ? window._flushPendingSave() : null; } });
  var seq=++applySeq;
  getLocations().then(function(locs){
    if(seq!==applySeq) return; // a newer profile update arrived
    var r=resolveLocation('inventory', profile, locs, currentLoc);
    if(!r.current){
      logAccessBlocked('inventory','no access at any enabled location');
      showPortalBlocked("You don't have access to Inventory at any location. Contact your administrator.");
      return;
    }
    var level=r.allowed.find(function(a){return a.code===r.current;}).level;
    openLocation(r, level==='editor'?'admin':'tech', profile.role==='generic');
  });
}

function openLocation(r, role, isGeneric){
  var loc=r.current, previous=currentLoc;
  renderLocationSwitcher(document.getElementById('locSwitch'), r.allowed, loc, function(code){
    currentLoc=code; rememberLocation('inventory', code);
    if(lastProfile) applyProfile(lastProfile);
  });
  if(typeof window._ensureInventoryService!=='function') return;
  window._ensureInventoryService(loc, role, isGeneric, loadConfig).then(function(ok){
    if(!ok) return;
    currentLoc=loc; rememberLocation('inventory', loc);
    logAccessChange('inventory', loc, role==='admin'?'admin':'viewer', isGeneric?{generic:true}:{});
    if(gearApi) gearApi.setIdentity({
      name:(lastProfile&&lastProfile.displayName)||(portalAuth.currentUser&&portalAuth.currentUser.email)||'Signed in',
      detail:(role==='admin'?'Admin':'Viewer')+' · '+loc+(isGeneric?' · shared device':'') });
    removePortalOverlay();
  },function(e){
    var info=describeServiceError(e);
    if(e && e.code==='LOCATION_NOT_CONFIGURED') logActivity('access','location_not_configured',{ location: loc });
    // Another location still works — go back to it instead of locking them out
    if(previous && previous!==loc && r.allowed.some(function(a){return a.code===previous;})){
      alert(info.message);
      currentLoc=previous;
      if(lastProfile) applyProfile(lastProfile);
      return;
    }
    showPortalBlocked(info.message,info);
  });
}

onAuthStateChanged(portalAuth,function(portalUser){
  if(profileUnsub){profileUnsub();profileUnsub=null;}
  if(!portalUser){
    showPortalBlocked("Sign in through the Plessen Management Portal to access Inventory.");
    return;
  }
  profileUnsub=onSnapshot(doc(portalDb,'users',portalUser.uid),function(snap){
    if(!snap.exists()||snap.data().active===false){
      logAccessBlocked('inventory','account inactive');
      showPortalBlocked("Your account is not active. Contact your administrator.");
      return;
    }
    applyProfile(snap.data());
  },function(){
    showPortalBlocked("Could not verify your access. Please sign in again through the Portal.");
  });
});
