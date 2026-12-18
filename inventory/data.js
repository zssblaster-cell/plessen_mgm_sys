// Plessen Management System — Inventory: shared arrays + Firebase data layer (saving, loading, live updates, service session)
// Part of the Inventory page. Was inventory-globals.js + inventory-data.js, unchanged (Phase 1b, 2026-12-18).

window.inventory = window.inventory || [];
window.changeLog = window.changeLog || [];
window.transactions = window.transactions || [];

(function(){
if(typeof firebase==='undefined'){
  document.addEventListener('DOMContentLoaded',function(){
    var sub=document.getElementById('poSub');
    if(sub)sub.textContent='Connection Required — this app must be opened from a web server (Vercel), not a local file.';
    var cd=document.getElementById('poCountdown');if(cd)cd.style.display='none';
  });return;
}
// ════════════════════════════════════════════════════════════════════════════
// DATA LAYER — one Firestore document per item, transaction and change-log
// entry, kept per location under sites/{LOC}/… :
//   sites/{LOC}/items/{itemId}        sites/{LOC}/transactions/{id}
//   sites/{LOC}/changelog/{id}        sites/{LOC}/meta/config  (tech roster + PIN hashes)
//   sites/{LOC}/meta/layout           (marks the location as set up)
// The screen keeps working on the same in-memory lists (window.inventory,
// window.changeLog, window.transactions). fbSave() compares them with the last
// copy synced to Firestore and writes only what changed — so the database
// rules can check every single change (a tech may only lower quantities).
// ════════════════════════════════════════════════════════════════════════════
var db   = null;
var auth = null;
var currentServiceRole = null; // 'admin' | 'tech' | null
var currentLoc = null;         // 'STX' | 'STT' | …
var siteRef = null;            // db.collection('sites').doc(currentLoc)
var fbLoadRanOnce = false;
var invUnsubs = [];            // live Firestore feeds — detached on teardown / switch
var synced = { items:new Map(), transactions:new Map(), changelog:new Map() }; // key → canonical JSON last synced
var LEGACY = window._legacyLocation || 'STX';
// Activity log bridge (set by the module script, which loads after this one)
function act(category, action, info){ try{ if(window._logActivity) window._logActivity(category, action, info); }catch(e){} }

function detachInventoryListeners(){
  invUnsubs.forEach(function(u){ try{u();}catch(e){} });
  invUnsubs = [];
}
function clearLocalData(){
  window._fbReady=false;
  clearTimeout(_sq); clearTimeout(window._saveRetry);
  mutArr(window.inventory,[]); mutArr(window.changeLog,[]); mutArr(window.transactions,[]);
  synced.items.clear(); synced.transactions.clear(); synced.changelog.clear();
  setBanner(null);
}

// Stable JSON: object keys sorted, so a copy read back from Firestore (which
// may return fields in any order) compares equal to what we wrote.
function canon(v){
  if(Array.isArray(v)) return '['+v.map(canon).join(',')+']';
  if(v && typeof v==='object') return '{'+Object.keys(v).sort().filter(function(k){return v[k]!==undefined;})
    .map(function(k){return JSON.stringify(k)+':'+canon(v[k]);}).join(',')+'}';
  var j=JSON.stringify(v); return j===undefined?'null':j;
}
function plain(o){ return JSON.parse(JSON.stringify(o)); }
function entryKey(e){ return String(e.id); }

// The live profile listener can fire twice in quick succession (cached copy,
// then server copy). svcInFlight makes the second call share the first
// sign-in instead of racing it; svcGen lets a teardown (access revoked) or a
// location switch cancel a sign-in or a load that is still in progress.
var svcInFlight = null, svcInFlightKey = null, svcGen = 0;

// Resolves true when the app is open, false when superseded. REJECTS with the
// real error on failure so the module script can show it.
window._ensureInventoryService = function(loc, targetRole, isGeneric, loadConfig){
  var key = loc+':'+targetRole;
  if(svcInFlight && svcInFlightKey===key) return svcInFlight;
  var prior = svcInFlight || Promise.resolve();
  svcInFlightKey = key;
  var p = prior.catch(function(){}).then(function(){
    return doEnsureInventoryService(loc, targetRole, isGeneric, loadConfig);
  });
  var clear = function(){ if(svcInFlight===p){ svcInFlight=null; svcInFlightKey=null; } };
  p.then(clear, clear);
  svcInFlight = p;
  return p;
};

function locationNotConfigured(loc){
  var e=new Error('Inventory at '+loc+' has no service accounts yet — a superuser must add the '+loc+' passwords in /config-tool and Generate.');
  e.code='LOCATION_NOT_CONFIGURED'; return e;
}

function doEnsureInventoryService(loc, targetRole, isGeneric, loadConfig){
  // Already on the correct location + account — skip re-auth on unrelated profile changes
  if(currentLoc===loc && currentServiceRole===targetRole && auth && auth.currentUser){
    if(isGeneric){ showGenericSessionBadge(); } else { hideGenericSessionBadge(); }
    return Promise.resolve(true);
  }
  var myGen = ++svcGen;
  var appRef = null;
  return loadConfig().then(function(configs){
    var cfg=configs&&configs.inventory;
    if(!cfg)throw new Error('Inventory config not initialised — run /config-tool first.');
    var lc = cfg.locations && cfg.locations[loc];
    var email = lc && (targetRole==='admin' ? lc.adminEmail    : lc.secondaryEmail);
    var pass  = lc && (targetRole==='admin' ? lc.adminPassword : lc.secondaryPassword);
    var fbCfg = {apiKey:cfg.apiKey,authDomain:cfg.authDomain,projectId:cfg.projectId,
      storageBucket:cfg.storageBucket||'',messagingSenderId:cfg.messagingSenderId||'',appId:cfg.appId};
    cfg=null; lc=null; // null immediately — credentials no longer needed
    if(!email||!pass) throw locationNotConfigured(loc);

    var appName='plessen-inventory';
    appRef = firebase.apps.find(function(a){return a.name===appName;});
    if(!appRef) appRef = firebase.initializeApp(fbCfg, appName);
    var newAuth = appRef.auth();

    // Switching location or role: save anything pending to the OLD location,
    // detach its feeds and clear the screen BEFORE the old session ends.
    var before = (auth && auth.currentUser) ? flushPendingSave() : Promise.resolve();
    return before.then(function(){
      detachInventoryListeners(); fbLoadRanOnce=false; clearLocalData();
      return newAuth.setPersistence(firebase.auth.Auth.Persistence.NONE);
    }).then(function(){
      var signOutP = (auth && auth.currentUser) ? auth.signOut().catch(function(){}) : Promise.resolve();
      return signOutP.then(function(){ return newAuth.signInWithEmailAndPassword(email,pass); });
    }).then(function(){
      // Superseded (access revoked, or another switch) while signing in
      if(myGen!==svcGen){ newAuth.signOut().catch(function(){}); return false; }

      auth = newAuth;
      db   = appRef.firestore();
      currentServiceRole = targetRole;
      currentLoc = loc; window._invLoc = loc;
      siteRef = db.collection('sites').doc(loc);
      window._authEmail = email;

      var ma=document.getElementById('mainApp'),lb=document.getElementById('logoutBtn');
      if(ma)ma.style.display='';
      if(lb)lb.style.display='flex';

      if(isGeneric){ showGenericSessionBadge(); } else { hideGenericSessionBadge(); }
      if(window.activateRole) window.activateRole(targetRole,null);
      if(!fbLoadRanOnce){ fbLoadRanOnce=true; setTimeout(function(){ fbLoad(myGen); },120); }
      return true;
    });
  }).catch(function(e){
    console.error('[Inventory] service session failed:', (e&&(e.code||e.name)), e&&e.message);
    if(myGen!==svcGen) return false; // superseded — nothing to show
    window._teardownInventoryService();
    throw e;
  });
}

window._teardownInventoryService = function(){
  svcGen++; // cancels any sign-in or load still in progress
  detachInventoryListeners();
  fbLoadRanOnce=false;
  clearLocalData();
  if(auth && auth.currentUser){ auth.signOut().catch(function(){}); }
  auth=null; db=null; currentServiceRole=null; currentLoc=null; siteRef=null;
  window._authEmail=null;
  var ma=document.getElementById('mainApp'),lb=document.getElementById('logoutBtn');
  if(ma)ma.style.display='none';
  if(lb)lb.style.display='none';
  if(window.resetAppState)window.resetAppState();
};

function setSS(s){
  var el=document.getElementById('syncStatus'),dot=document.getElementById('syncDot');if(!el)return;
  var m={loading:{t:'Loading...',c:'#60a5fa',a:true},saving:{t:'Saving...',c:'#fbbf24',a:true},synced:{t:'Synced',c:'#34d399',a:false},error:{t:'Sync Error',c:'#f87171',a:false},offline:{t:'Offline',c:'#9ca3af',a:false}};
  var st=m[s]||m.synced;el.textContent=st.t;dot.style.background=st.c;dot.style.animation=st.a?'pulse2 1s infinite':'none';
}

// ── Banner (location setup / move messages) ──────────────────────────────────
function setBanner(kind, html){
  var el=document.getElementById('locBanner'); if(!el) return;
  if(!kind){ el.style.display='none'; el.innerHTML=''; return; }
  var c={info:['#eff6ff','#1e40af','#93c5fd'],warn:['#fffbeb','#92400e','#f59e0b'],ok:['#ecfdf5','#065f46','#34d399'],err:['#fef2f2','#991b1b','#f87171']}[kind]||['#eff6ff','#1e40af','#93c5fd'];
  el.style.cssText='display:block;margin:12px 20px 0;padding:12px 16px;border-radius:10px;font-size:13px;line-height:1.55;background:'+c[0]+';color:'+c[1]+';border:1.5px solid '+c[2];
  el.innerHTML=html;
}
function bannerBtn(label, fn, primary){
  return '<button onclick="'+fn+'" style="margin:8px 8px 0 0;padding:6px 12px;border-radius:7px;font-weight:700;font-size:12px;cursor:pointer;'+
    (primary?'background:#0d2d5e;color:#fff;border:0':'background:#fff;color:#0d2d5e;border:1.5px solid #cbd5e1')+'">'+label+'</button>';
}

// ── SAVE: write only what changed since the last sync ────────────────────────
var _sq=null, _saveChain=Promise.resolve(), _denies=[];
window.fbSave=function(){
  if(!window._fbReady||!siteRef){
    clearTimeout(window._saveRetry);
    window._saveRetry=setTimeout(window.fbSave,2000);
    return Promise.resolve();
  }
  var site=siteRef, loc=currentLoc, gen=svcGen, isAdmin=currentServiceRole==='admin';
  var ops=[], undo=[];
  function remember(map,key){ undo.push([map,key,synced[map].has(key),synced[map].get(key)]); }

  // Items: set changed/new ones, delete ones no longer in the list
  var seen=new Set();
  window.inventory.forEach(function(r){
    var key=String(r.id); seen.add(key);
    if(typeof r.quantity!=='number') r.quantity=parseFloat(r.quantity)||0; // rules compare numbers
    var data=plain(r), j=canon(data);
    if(synced.items.get(key)!==j){ remember('items',key); synced.items.set(key,j); ops.push(['set',site.collection('items').doc(key),data]); }
  });
  Array.from(synced.items.keys()).forEach(function(key){
    if(!seen.has(key)){ remember('items',key); synced.items.delete(key); ops.push(['del',site.collection('items').doc(key)]); }
  });
  // History: new entries are added; existing ones are only rewritten by an
  // admin — or by staff marking a removal as undone (those fields only);
  // entries trimmed from the on-screen list are never deleted here.
  [['transactions',window.transactions],['changelog',window.changeLog]].forEach(function(pair){
    var name=pair[0];
    pair[1].forEach(function(e){
      if(e.id===undefined||e.id===null||e.id==='') e.id=Date.now()+Math.random();
      if(!e.ts) e.ts=new Date().toISOString();
      var key=entryKey(e), prev=synced[name].get(key);
      // The undo window counts from when the removal reaches the database.
      if(name==='transactions' && prev===undefined) e.tsMs=Date.now();
      var data=plain(e), j=canon(data);
      if(prev===undefined || (prev!==j && (isAdmin || (name==='transactions' && onlyReversalChanged(prev,data))))){
        remember(name,key); synced[name].set(key,j); ops.push(['set',site.collection(name).doc(key),data]);
      }
    });
  });
  if(!ops.length){ setSS('synced'); return _saveChain; }
  setSS('saving');
  _saveChain=_saveChain.catch(function(){}).then(function(){
    return commitInChunks(ops);
  }).then(function(){
    if(gen===svcGen && loc===currentLoc) setSS('synced');
  }).catch(function(e){
    console.error('[Inventory] save failed:', e.code, e.message);
    // Put the "last synced" copies back so the change is retried / reconciled
    undo.reverse().forEach(function(u){ if(u[2]) synced[u[0]].set(u[1],u[3]); else synced[u[0]].delete(u[1]); });
    if(gen!==svcGen || loc!==currentLoc) return;
    setSS('error');
    if(e.code==='permission-denied'){
      var now=Date.now(); _denies=_denies.filter(function(t){return now-t<30000;}); _denies.push(now);
      if(_denies.length>3){ // something keeps producing a disallowed change — stop and say so
        window._fbReady=false;
        setBanner('err','⚠ Changes keep being refused by the database for this access level. Saving is paused — reload the page; if it continues, contact an admin.');
        return;
      }
      if(window.showToast) window.showToast('That change isn\'t allowed for your access level — reloading the latest data','error');
      reloadSite();
    } else if(window.showToast){
      window.showToast('Could not save ('+(e.code||'error')+') — will retry','error');
      clearTimeout(window._saveRetry); window._saveRetry=setTimeout(window.fbSave,4000);
    }
  });
  return _saveChain;
};
var REVERSAL_FIELDS=['reversed','reversedBy','reversedAt','reversedByTx'];
function onlyReversalChanged(prevJson, data){
  try{
    var a=JSON.parse(prevJson), b=plain(data);
    REVERSAL_FIELDS.forEach(function(k){ delete a[k]; delete b[k]; });
    return canon(a)===canon(b) && data.reversed===true;
  }catch(e){ return false; }
}
function commitInChunks(ops){
  var chunks=[]; for(var i=0;i<ops.length;i+=400) chunks.push(ops.slice(i,i+400));
  return chunks.reduce(function(p,chunk){
    return p.then(function(){
      var b=db.batch();
      chunk.forEach(function(o){ if(o[0]==='set') b.set(o[1],o[2]); else b.delete(o[1]); });
      return b.commit();
    });
  },Promise.resolve());
}
function flushPendingSave(){
  if(!window._fbReady) return Promise.resolve();
  clearTimeout(_sq); clearTimeout(window._saveRetry);
  return window.fbSave().catch(function(){});
}
window.fbSaveDebounced=function(){setSS('saving');clearTimeout(_sq);_sq=setTimeout(window.fbSave,900);};
// logChange() calls this right away; the diff makes it cheap.
window.fbSaveChangelog=function(){ if(window._fbReady) window.fbSave(); };
// Tech roster + PIN hashes for THIS location — admin only.
window.fbSaveConfig=function(cfg){
  if(!siteRef||currentServiceRole!=='admin')return;
  siteRef.collection('meta').doc('config').set(plain(cfg)).catch(function(e){console.error('config save:',e);});
};
// "Clear Log" (admin): removes every change-log entry for this location.
window.fbClearChangelog=function(){
  if(!siteRef||currentServiceRole!=='admin')return Promise.resolve();
  var col=siteRef.collection('changelog');
  return col.get().then(function(snap){
    var ops=snap.docs.map(function(d){ synced.changelog.delete(d.id); return ['del',d.ref]; });
    act('migration','changelog_cleared',{ location: currentLoc, target:'inventory', details:{ entries: ops.length } });
    return commitInChunks(ops);
  }).catch(function(e){ console.error('clear log:',e); if(window.showToast)window.showToast('Could not clear the log ('+e.code+')','error'); });
};

function migrateItem(r,i){
  if(!Array.isArray(r.skus))r.skus=r.sku?[String(r.sku).trim()].filter(Boolean):[];
  if(!Array.isArray(r.lotNums))r.lotNums=r.lot?[String(r.lot).trim()].filter(Boolean):[];
  if(!Array.isArray(r.lotDetails))r.lotDetails=[];
  if(r.lotDetails.length===0&&r.quantity>0&&r.lot)
    r.lotDetails=[{lot:r.lot,qty:parseFloat(r.quantity)||0,expiry:r.expiry||'',received:'',vendor:r.vendor||'',price:parseFloat(r.price)||0,notes:''}];
  if(!r.id)r.id=i+1;
  delete r.multilot;
  return r;
}
function mutArr(arr,data){if(!arr||!data)return;arr.length=0;data.forEach(function(x){arr.push(x);});}
function byId(a,b){ return (Number(a.id)||0)-(Number(b.id)||0); }
function byTsDesc(a,b){ return String(b.ts||'').localeCompare(String(a.ts||'')); }
function rerenderAll(){
  if(typeof updateBadges==='function')updateBadges();
  if(typeof applyFilters==='function')applyFilters();
  var clPage=document.getElementById('page-changelog');
  if(clPage&&clPage.classList.contains('active')&&typeof renderChangelog==='function')renderChangelog();
  var histBody=document.getElementById('histBody');
  if(histBody&&typeof renderHistPanel==='function')renderHistPanel();
}

// ── LOAD ─────────────────────────────────────────────────────────────────────
function fbLoad(gen){
  if(gen===undefined) gen=svcGen;
  var site=siteRef, loc=currentLoc, isAdmin=currentServiceRole==='admin';
  if(!site) return;
  setSS('loading');
  site.collection('meta').doc('layout').get().then(function(layout){
    if(gen!==svcGen) return;
    if(layout.exists) return loadSite(gen, layout.data());
    // Not set up yet. At the original site, the old single-document data may
    // still be waiting to be moved; anywhere else it's a brand-new location.
    return legacyExists(loc).then(function(hasLegacy){
      if(gen!==svcGen) return;
      if(hasLegacy){
        showMoveBanner(loc);
        window._fbReady=false; setSS('synced'); rerenderAll();
        return;
      }
      if(loc===LEGACY && !isAdmin){
        // Tech accounts can't see the old data; the move hasn't been run.
        setBanner('warn','<strong>'+loc+' inventory is being upgraded.</strong> An admin needs to open Inventory once to finish moving the data. Nothing is lost.');
        window._fbReady=false; setSS('synced'); rerenderAll();
        return;
      }
      if(!isAdmin) return loadSite(gen, {});
      return site.collection('meta').doc('layout').set({version:2,createdAt:new Date().toISOString(),createdBy:'new-location'})
        .then(function(){ return loadSite(gen, {version:2, createdBy:'new-location'}); });
    });
  }).catch(function(e){ loadFailed(e); });
}

function loadSite(gen, layout){
  var site=siteRef, loc=currentLoc, isAdmin=currentServiceRole==='admin';
  return Promise.all([
    site.collection('items').get(),
    site.collection('transactions').orderBy('ts','desc').get(),
    site.collection('changelog').orderBy('ts','desc').limit(2000).get(),
    site.collection('meta').doc('config').get()
  ]).then(function(res){
    if(gen!==svcGen) return;
    synced.items.clear(); synced.transactions.clear(); synced.changelog.clear();
    var items=res[0].docs.map(function(d,i){
      var r=migrateItem(Object.assign({},d.data()),i);
      if(r.id===undefined) r.id=d.id;
      synced.items.set(d.id, canon(plain(r)));
      return r;
    }).sort(byId);
    function entries(snap,name){
      return snap.docs.map(function(d){
        var e=Object.assign({},d.data()); if(e.id===undefined) e.id=d.id;
        synced[name].set(d.id, canon(plain(e))); return e;
      });
    }
    mutArr(window.inventory, items);
    mutArr(window.transactions, entries(res[1],'transactions'));
    mutArr(window.changeLog, entries(res[2],'changelog'));
    window._fbReady=true;
    setSS('synced');
    rerenderAll();
    var cfgSnap=res[3], cfg={techs:[]};
    if(cfgSnap.exists&&cfgSnap.data()) cfg.techs=cfgSnap.data().techs||[];
    if(window.applyConfig)window.applyConfig(cfg);

    if(loc===LEGACY && isAdmin && layout && layout.movedFrom && !layout.legacyRemoved) showLegacyCleanupBanner(layout);
    else if(isAdmin && items.length===0) showNewLocationBanner(loc);
    else setBanner(null);

    attachListeners(gen);
  }).catch(function(e){ loadFailed(e); });
}

function loadFailed(e){
  console.error('[Inventory] load failed:', e.code, e.message);
  setSS('error');
  setBanner('err','⚠ Could not load inventory for '+(currentLoc||'this location')+' ('+(e.code||e.message)+'). '+
    (e.code==='permission-denied'?'The Firestore rules for plessen-inventory may not be published yet.':'Check your connection and reload.'));
  // Read-only local copy for THIS location only (never another location's data).
  if(window.localFallbackBoot)window.localFallbackBoot();
  if(window.applyConfig)window.applyConfig({techs:[]});
}

function reloadSite(){
  if(!siteRef) return;
  detachInventoryListeners();
  window._fbReady=false;
  fbLoad(svcGen);
}

// ── LIVE FEEDS: apply other devices' changes, item by item ──────────────────
function attachListeners(gen){
  detachInventoryListeners(); // never stack a second set of feeds
  var site=siteRef, loc=currentLoc;
  var onErr=function(e){ console.error('[Inventory] live feed error:', e.code, e.message); };

  invUnsubs.push(site.collection('items').onSnapshot(function(snap){
    if(gen!==svcGen||loc!==currentLoc) return;
    var changed=false;
    snap.docChanges().forEach(function(ch){
      var key=ch.doc.id;
      var idx=window.inventory.findIndex(function(r){return String(r.id)===key;});
      var had=synced.items.has(key), last=synced.items.get(key);
      var localJ=idx>-1?canon(plain(window.inventory[idx])):null;
      var localDirty = idx>-1 ? localJ!==last : had;   // unsaved local edit, or a local delete not yet sent
      if(ch.type==='removed'){
        synced.items.delete(key);
        if(idx>-1 && !localDirty){ window.inventory.splice(idx,1); changed=true; }
        return;
      }
      var r=migrateItem(Object.assign({},ch.doc.data()),idx>-1?idx:window.inventory.length);
      if(r.id===undefined) r.id=key;
      var sj=canon(plain(r));
      synced.items.set(key,sj);          // local edits (if any) win on the next save
      if(localDirty) return;
      if(idx>-1){ if(localJ!==sj){ window.inventory[idx]=r; changed=true; } }
      else { window.inventory.push(r); changed=true; }
    });
    if(changed){
      window.inventory.sort(byId);
      rerenderAll();
      if(!snap.metadata.hasPendingWrites && window.showToast) window.showToast('Updated from another device');
    }
  },onErr));

  function entryFeed(name, arr, query){
    return query.onSnapshot(function(snap){
      if(gen!==svcGen||loc!==currentLoc) return;
      var list=arr(), changed=false;
      snap.docChanges().forEach(function(ch){
        var key=ch.doc.id;
        var idx=list.findIndex(function(e){return entryKey(e)===key;});
        if(ch.type==='removed'){
          synced[name].delete(key);
          if(idx>-1){ list.splice(idx,1); changed=true; }
          return;
        }
        var e=Object.assign({},ch.doc.data()); if(e.id===undefined) e.id=key;
        var sj=canon(plain(e)); synced[name].set(key,sj);
        if(idx>-1){ if(canon(plain(list[idx]))!==sj){ list[idx]=e; changed=true; } }
        else { list.push(e); changed=true; }
      });
      if(changed){ list.sort(byTsDesc); rerenderAll(); }
    },onErr);
  }
  invUnsubs.push(entryFeed('transactions', function(){return window.transactions;}, site.collection('transactions').orderBy('ts','desc')));
  invUnsubs.push(entryFeed('changelog', function(){return window.changeLog;}, site.collection('changelog').orderBy('ts','desc').limit(2000)));
}

// ── NEW LOCATION ─────────────────────────────────────────────────────────────
function showNewLocationBanner(loc){
  setBanner('info','<strong>'+loc+' has no items yet.</strong> Start from the standard item list (every item, quantity 0, no lots), or add items yourself.<br>'+
    bannerBtn('Start from the standard item list','window._invStarterList()',true)+bannerBtn('Start empty','window._invDismissBanner()',false));
}
window._invDismissBanner=function(){ setBanner(null); };
window._invStarterList=function(){
  if(currentServiceRole!=='admin'||!window._fbReady) return;
  if(window.inventory.length){ setBanner(null); return; }
  var raw=window.RAW||[];
  if(!raw.length){ alert('No standard item list is available.'); return; }
  if(!confirm('Add '+raw.length+' items to '+currentLoc+' with quantity 0?')) return;
  var items=raw.map(function(r,i){
    var x=Object.assign({},r,{id:i+1,notes:r.notes||'',expiry:'',lot:'',quantity:0,reorder:'REORDER',
      skus:r.sku?[String(r.sku)].filter(Boolean):[],lotNums:[],lotDetails:[]});
    return migrateItem(x,i);
  });
  mutArr(window.inventory, items);
  if(window.logChange) window.logChange('add','Item list','Started '+currentLoc+' from the standard item list ('+items.length+' items)');
  window.fbSave(); setBanner('ok','✓ '+items.length+' items added to '+currentLoc+'. Receive stock to set quantities.');
  act('migration','starter_list_used',{ location: currentLoc, target:'inventory', details:{ items: items.length } });
  rerenderAll();
};

// ── ONE-TIME MOVE of the original data (plessen/*) into sites/STX/… ──────────
function legacyExists(loc){
  if(loc!==LEGACY || currentServiceRole!=='admin') return Promise.resolve(false);
  return db.doc('plessen/inventory').get().then(function(s){ return s.exists; })
    .catch(function(e){ if(e&&e.code==='permission-denied') throw e; return false; });
}
function showMoveBanner(loc){
  setBanner('warn','<strong>One-time upgrade needed for '+loc+'.</strong> Inventory now keeps each item, transaction and log entry separately, per location. '+
    'This copies the current '+loc+' data into the new layout. A full backup file downloads first, and the old copy is kept until you confirm everything matches.<br>'+
    bannerBtn('Back up and move '+loc+' data','window._invRunMove()',true));
}
function downloadJSON(name, obj){
  var a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(obj,null,2)],{type:'application/json'}));
  a.download=name; document.body.appendChild(a); a.click(); a.remove();
}
function uniqueKeys(list, prefix){
  var seen=new Set();
  return list.map(function(e,i){
    var x=plain(e);
    if(x.id===undefined||x.id===null||x.id==='') x.id=prefix+'-'+i;
    var key=String(x.id);
    while(seen.has(key)){ key=key+'-'+i; x.id=key; }
    seen.add(key);
    if(!x.ts){ var d=x.date?new Date(x.date):null; x.ts=(d&&!isNaN(d))?d.toISOString():new Date(0).toISOString(); }
    return [key,x];
  });
}
function totalUnits(items){ return items.reduce(function(s,r){ return s+(Number(r.quantity)||0); },0); }

window._invRunMove=function(){
  if(currentServiceRole!=='admin'||currentLoc!==LEGACY||!siteRef) return;
  var site=siteRef, gen=svcGen, loc=currentLoc;
  setBanner('info','⏳ Reading the current '+loc+' data…');
  act('migration','move_started',{ location: loc, target:'inventory' });
  var names=['inventory','changelog','transactions','config'];
  var src={};
  Promise.all(names.map(function(n){ return db.doc('plessen/'+n).get(); })).then(function(snaps){
    names.forEach(function(n,i){ src[n]=snaps[i].exists?snaps[i].data():null; });
    downloadJSON('inventory-'+loc+'-backup-'+new Date().toISOString().slice(0,10)+'.json',
      {exportedAt:new Date().toISOString(), source:'plessen-inventory / plessen/*', documents:src});
    var items=(src.inventory?JSON.parse(src.inventory.data):[]).map(function(r,i){
      r=migrateItem(plain(r),i);
      r.quantity=Number(typeof calcTotal==='function'?calcTotal(r):r.quantity)||0;
      return plain(r);
    });
    var idSeen=new Set();
    items.forEach(function(r,i){ while(idSeen.has(String(r.id))) r.id=Number(r.id)+100000+i; idSeen.add(String(r.id)); });
    var tx=uniqueKeys(src.transactions?JSON.parse(src.transactions.data):[],'legacy-tx');
    var cl=uniqueKeys(src.changelog?JSON.parse(src.changelog.data):[],'legacy-log');
    var cfg=src.config?{techs:src.config.techs||[]}:{techs:[]};
    var ops=[];
    items.forEach(function(r){ ops.push(['set',site.collection('items').doc(String(r.id)),r]); });
    tx.forEach(function(p){ ops.push(['set',site.collection('transactions').doc(p[0]),p[1]]); });
    cl.forEach(function(p){ ops.push(['set',site.collection('changelog').doc(p[0]),p[1]]); });
    ops.push(['set',site.collection('meta').doc('config'),cfg]);
    var expect={items:items.length,transactions:tx.length,changelog:cl.length,units:totalUnits(items)};
    setBanner('info','⏳ Writing '+expect.items+' items, '+expect.transactions+' transactions and '+expect.changelog+' log entries…');
    return commitInChunks(ops).then(function(){
      return Promise.all([site.collection('items').get(),site.collection('transactions').get(),site.collection('changelog').get()]);
    }).then(function(chk){
      var got={items:chk[0].size,transactions:chk[1].size,changelog:chk[2].size,
               units:totalUnits(chk[0].docs.map(function(d){return d.data();}))};
      var okAll=got.items===expect.items&&got.transactions===expect.transactions&&got.changelog===expect.changelog&&Math.abs(got.units-expect.units)<1e-6;
      if(!okAll){
        act('migration','move_mismatch',{ location: loc, target:'inventory', details:{ expected: expect, found: got } });
        setBanner('err','⚠ The copy does not match: items '+got.items+'/'+expect.items+', transactions '+got.transactions+'/'+expect.transactions+
          ', log '+got.changelog+'/'+expect.changelog+', units '+got.units+'/'+expect.units+'. Nothing was removed. Run the move again; it is safe to repeat.<br>'+
          bannerBtn('Run the move again','window._invRunMove()',true));
        return;
      }
      act('migration','move_verified',{ location: loc, target:'inventory', details: expect });
      return site.collection('meta').doc('layout').set({version:2,movedAt:new Date().toISOString(),movedFrom:'plessen/*',
        counts:expect,legacyRemoved:false}).then(function(){
        if(gen!==svcGen) return;
        reloadSite();
        setTimeout(function(){
          showLegacyCleanupBanner({counts:expect});
        },800);
      });
    });
  }).catch(function(e){
    console.error('[Inventory] move failed:', e.code, e.message);
    act('migration','move_failed',{ location: loc, target:'inventory', details:{ error: e.code || e.message } });
    setBanner('err','⚠ The move stopped ('+(e.code||e.message)+'). Nothing was removed — the old data is untouched. '+
      (e.code==='permission-denied'?'Check that the new plessen-inventory rules are published. ':'')+'<br>'+bannerBtn('Try again','window._invRunMove()',true));
  });
};
function showLegacyCleanupBanner(layout){
  var c=(layout&&layout.counts)||{};
  setBanner('ok','✓ <strong>'+LEGACY+' moved and verified:</strong> '+(c.items||0)+' items, '+(c.transactions||0)+' transactions, '+(c.changelog||0)+
    ' log entries, '+(c.units||0)+' total units — all match. The old copy is still kept. Once you have checked a few items, remove it.<br>'+
    bannerBtn('Remove the old copy','window._invRemoveLegacy()',true)+bannerBtn('Later','window._invDismissBanner()',false));
}
window._invRemoveLegacy=function(){
  if(currentServiceRole!=='admin'||currentLoc!==LEGACY) return;
  if(!confirm('Remove the old single-document copy of the '+LEGACY+' inventory?\n\nYour backup file and the new layout are not affected.')) return;
  var site=siteRef;
  var b=db.batch();
  ['inventory','changelog','transactions','config'].forEach(function(n){ b.delete(db.doc('plessen/'+n)); });
  b.commit().then(function(){
    return site.collection('meta').doc('layout').set({legacyRemoved:true,legacyRemovedAt:new Date().toISOString()},{merge:true});
  }).then(function(){
    act('migration','legacy_removed',{ location: LEGACY, target:'inventory' });
    setBanner('ok','✓ Old copy removed. '+LEGACY+' now runs fully on the new layout.');
    setTimeout(function(){ setBanner(null); },6000);
  }).catch(function(e){
    setBanner('err','⚠ Could not remove the old copy ('+e.code+'). Your data in the new layout is fine.');
  });
};

function showGenericSessionBadge(){
  var topbar=document.getElementById('topbar')||document.querySelector('.topbar')||document.querySelector('.hdr-r');
  if(!topbar)return;
  if(document.getElementById('genericBadge'))return; // already shown
  var badge=document.createElement('div');
  badge.id='genericBadge';
  badge.style.cssText='display:inline-flex;align-items:center;gap:5px;padding:3px 9px;background:#dbeafe;color:#1e40af;border:1px solid #93c5fd;border-radius:20px;font-size:11px;font-weight:700;margin:0 8px';
  badge.textContent='Generic Session';
  topbar.insertBefore(badge, topbar.firstChild);
}
function hideGenericSessionBadge(){
  var badge=document.getElementById('genericBadge');
  if(badge)badge.remove();
}

// Sign Out ends the PORTAL session (the only real session) — everywhere.
window._flushPendingSave=function(){ return flushPendingSave(); };
window.doLogout=function(){
  flushPendingSave().then(function(){
    window._fbReady=false;
    if(window._portalSignOut) window._portalSignOut();
  });
};
window.addEventListener('online',  function(){ if(window._fbReady)setSS('synced'); });
window.addEventListener('offline', function(){ setSS('offline'); });
window.addEventListener('beforeunload', function(){ if(window._fbReady){ clearTimeout(_sq); window.fbSave(); } });
})();
