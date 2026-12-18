// Plessen Management System — credentialing-admin.js
// Loaded by credentialing/index.html. Moved out of the page unchanged (Phase 1 split, 2026-12-18).

// Sync admin panel encryption status display
window.updateAdminEncStatus=()=>{
  const el=document.getElementById('enc-key-status-admin');
  if(!el)return;
  el.textContent=encKeyReady?'✅ Encryption key is configured and active':'⚠️ Not configured — file uploads are disabled until a key is set';
  el.style.color=encKeyReady?'var(--green)':'var(--amber)';
};
// Expose encKeyReady for the inline script above
Object.defineProperty(window,'encKeyReady',{get:()=>window._encKeyReady||false,set:v=>{window._encKeyReady=v;}});
