// Plessen Management System — Inventory: Start-up: event listeners, window bridges and boot (loaded last)
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

// Shown only when Firestore can't be reached: this location's last cached copy,
// read-only (saves stay blocked until a real load succeeds).
window.localFallbackBoot=function(){
  loadAll();
  updateBadges();applyFilters();
};

// ── ADD FLOW ──
var _txSearchTO=null;

// Path B — existing search
let _txExTO=null;

// ── REMOVE FLOW ──
let _txRemTO=null;
// ═══ EXCEL EXPORT — Analytics lists (what is on screen, with its filters) ═══
const XLSX_SRC='https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';
window.exportAnalytics=exportAnalytics;


// ═══ CHANGELOG ═══
let clf='all';

// ═══ KEYBOARD ═══
document.addEventListener('keydown',e=>{
  // ── ESC: close any open modal/overlay ──
  if(e.key==='Escape'){
    closeItemModal();closeLotModal();closeDelModal();closeDevModal();
    document.getElementById('bDelModal').classList.remove('open');
    stopCam();stopTxCam();closeSettings();closeImgCapture();
    return;
  }

  // ── ENTER: submit the active modal ──
  if(e.key==='Enter'){
    // Only when focus is on an input/select inside a modal (not textarea)
    const ae=document.activeElement;
    if(ae&&(ae.tagName==='INPUT'||ae.tagName==='SELECT')&&!ae.closest('textarea')){
      const modal=ae.closest('.modal-wrap,.modal-overlay,[id$="Modal"],[id$="modal"]');
      if(modal){
        // Find the primary button in this modal
        const primary=modal.querySelector('.btn-p,.btn-primary,[data-primary]');
        if(primary&&!primary.disabled){
          e.preventDefault();
          primary.click();
          return;
        }
      }
    }
    // PIN inputs specifically
    if(ae&&ae.id==='verifyPinInput'){e.preventDefault();verifySubmit();return;}
    if(ae&&ae.id==='pinInput'){e.preventDefault();submitPin();return;}
  }

  // ── Ctrl/Cmd shortcuts ──
  // Only fire when this tab/window has focus — addEventListener only fires for
  // the active document, so this naturally won't interfere with other tabs.
  // isTyping guard prevents shortcuts from firing while typing in app inputs,
  // but allows them when focus is on the body or non-input elements.
  const ae2=document.activeElement;
  const tag=ae2?.tagName;
  // scanLive is a background scanner capture input — not real typing
  const isScanLive=ae2?.id==='scanLive';
  const isTyping=!isScanLive&&(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'
    ||ae2?.isContentEditable);

  if((e.metaKey||e.ctrlKey)&&!e.shiftKey&&!e.altKey){
    switch(e.key.toLowerCase()){
      case 'k':
        e.preventDefault();
        // Always focus search, even from an input (it's a navigation shortcut)
        document.getElementById('searchInput')?.focus();
        document.getElementById('searchInput')?.select();
        break;
      case 'q':
        // Ctrl+Q — open new transaction (Ctrl+T is browser-reserved)
        e.preventDefault();
        if(!isTyping)openTxModal();
        break;
      case 'n':
        if(!isTyping&&currentRole==='admin'){e.preventDefault();openItemModal();}
        break;
      case 'e':
        if(!isTyping&&currentRole==='admin'){
          e.preventDefault();
          document.querySelector('[onclick*="exportCSV"]')?.click();
        }
        break;
      // All other Ctrl combinations: do NOT preventDefault — let browser handle them
    }
  }
}, true) // ← true = capture phase, fires BEFORE browser default;
window.resetAppState=resetAppState;

// ═══ CONFIG LOADING ═══


window.applyConfig = async function(cfg){
  if(!cfg)return;
  let needsSave=false;
  // Handle techs — migrate plain pins to hashes
  if(cfg.techs&&cfg.techs.length){
    const migrated=[];
    for(const t of cfg.techs){
      if(t.pinHash){
        migrated.push(t);
      } else if(t.pin){
        // Legacy plain PIN — hash it
        const pinHash=await hashPin(t.pin);
        migrated.push({name:t.name,pinHash,badgeId:t.badgeId||''});
        needsSave=true;
      }
    }
    appConfig.techs=migrated;
  }
  if(needsSave&&window.fbSaveConfig){
    // Save migrated hashes to Firestore (removes plain text PINs)
    window.fbSaveConfig({techs:appConfig.techs});
  }
};

// ═══ TX CAMERA (inside modal) ═══
let txCamFrame=null;

// Update mobile nav badges when updateBadges runs

// ═══ ITEM IMAGE SYSTEM ═══
// Stores compressed base64 image on the item record as r.image
// Max stored size: 800×800px, JPEG quality 0.72 → ~50-100KB typical

let _imgCamStream=null, _imgFacing='environment', _imgPendingData=null;

let _pendingImageForSave=null;
// ═══ BOOT ═══
// Expose functions so Firebase module can call them after data loads
window.RAW = RAW;
window.updateBadges = updateBadges;
window.applyFilters = applyFilters;
window.renderChangelog = renderChangelog;
window.renderHistPanel = renderHistPanel;
window.applyConfig = applyConfig;
window.activateRole = activateRole;
window.logChange = logChange;
window.saveAll = saveAll;
window.getSkus = getSkus;
window.calcTotal = calcTotal;
window.getFefo = getFefo;
window.findItems = findItems;
window.findBySku = findBySku;
// localFallbackBoot: when Firestore can't be reached, show this location's own
// last cached copy (read-only). Never seeds the built-in list — that would show
// one location's catalog at another.
window.localFallbackBoot = function(){
  if(!window.inventory.length) loadAll();
  updateBadges();applyFilters();
};

// ═══ SELECTION ═══

