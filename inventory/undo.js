// Plessen Management System — Inventory: Staff undo of removals and its time window
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).



// ═══ UNDO TRANSACTION ═══
// Staff only. Whether staff may undo, and for how long, is set by superusers in
// the portal (gear → Security → Inventory); the module script keeps
// window._invUndoPolicy live. Admins have no Undo — they correct quantities in
// the item's edit menu. The database rules enforce the same thing (24 h ceiling).
function undoPolicy() {
  return window._invUndoPolicy || { techUndoEnabled: true, techUndoMinutes: 30 };
}
function canUndoTx(tx) {
  if (!tx || tx.mode !== 'remove') return false;
  if (tx.reversed) return false;
  if (currentRole !== 'tech') return false;
  const p = undoPolicy();
  if (!p.techUndoEnabled) return false;
  // Removals saved before this update have no tsMs — the rules can't time them.
  const t = Number(tx.tsMs) || 0;
  if (!t) return false;
  return Date.now() - t <= p.techUndoMinutes * 60000;
}

function undoTransaction(txId) {
  const tx = (window.transactions||transactions).find(t => t.id === txId);
  if (!tx || !canUndoTx(tx)) {
    showToast('This transaction can no longer be undone', 'error');
    return;
  }
  // Require PIN verification before undoing
  requireVerifyForUndo(tx);
}

function requireVerifyForUndo(tx) {
  // Use existing verify modal flow
  const data = {
    item:   tx.item,
    itemId: inventory.find(r => r.item === tx.item)?.id,
    lot:    tx.lot,
    unit:   tx.unit,
    _undoTx: tx,
  };
  // Show verify modal with custom message
  const verifyInfo = document.getElementById('verifyItemInfo');
  if (verifyInfo) {
    verifyInfo.textContent = 'Returning ' + (tx.qty||1) + ' × ' + tx.item + ' to stock — not used for patient';
  }
  verifyContext = data;
  verifyAttempts = 0;
  if (Date.now() > verifyLockedUntil) verifyLockedUntil = 0;
  document.getElementById('verifyPinInput').value = '';
  document.getElementById('verifyErr').textContent = '';
  document.getElementById('verifyModal').style.display = 'flex';
  setTimeout(() => document.getElementById('verifyPinInput').focus(), 80);
}

function completeUndoTransaction(data) {
  const tx = data._undoTx;
  if (!tx) return;

  // Double-check window hasn't expired during PIN entry
  if (!canUndoTx(tx)) {
    showToast('Undo window expired', 'error');
    return;
  }

  const r = inventory.find(x => x.item === tx.item);
  if (!r) { showToast('Item not found in inventory', 'error'); return; }

  // The undo record is created first so the item, the original removal and
  // the record can all point at each other — the database rules check that
  // they match (same item, same amount, inside the window, only once).
  const reversalId = Date.now() + Math.random();
  const undoQty = parseFloat(tx.qty) || 1;
  r.undoRef = String(reversalId);

  // Return qty to the correct lot
  if (tx.lot && r.lotDetails && r.lotDetails.length) {
    const li = r.lotDetails.findIndex(l => l.lot === tx.lot);
    if (li > -1) {
      const old = r.lotDetails[li].qty;
      r.lotDetails[li].qty = (parseFloat(old) || 0) + undoQty;
      syncTotal(r);
      logChange('qty', r.item,
        'Lot ' + tx.lot + ': ' + old + '→' + r.lotDetails[li].qty +
        ' [UNDO — returned to stock by ' + getCurrentUserName() + ']');
    } else {
      // Lot no longer exists — add back to total directly
      r.quantity = (parseFloat(r.quantity) || 0) + undoQty;
      syncTotal(r);
    }
  } else {
    r.quantity = (parseFloat(r.quantity) || 0) + undoQty;
    syncTotal(r);
    logChange('qty', r.item,
      'Qty returned: +' + tx.qty + ' [UNDO by ' + getCurrentUserName() + ']');
  }

  // Mark original transaction as reversed
  const txIdx = (window.transactions||transactions).findIndex(t => t.id === tx.id);
  if (txIdx > -1) {
    (window.transactions||transactions)[txIdx].reversed = true;
    (window.transactions||transactions)[txIdx].reversedBy = getCurrentUserName();
    (window.transactions||transactions)[txIdx].reversedAt = new Date().toISOString();
    (window.transactions||transactions)[txIdx].reversedByTx = String(reversalId);
  }

  // Add a reversal transaction record
  const reversalTx = {
    id:          reversalId,
    mode:        'add',
    type:        'undo',
    reasonCode:  'undo',
    reasonLabel: 'Returned to stock (not used)',
    item:        tx.item,
    itemId:      String(r.id),
    reverses:    String(tx.id),
    qty:         undoQty,
    unit:        tx.unit || 'units',
    lot:         tx.lot || '',
    by:          getCurrentUserName(),
    date:        new Date().toISOString().slice(0, 10),
    notes:       'Undo of removal at ' + new Date(tx.ts).toLocaleTimeString(),
    ts:          new Date().toISOString(),
  };
  (window.transactions||transactions).unshift(reversalTx);

  saveAll();
  applyFilters();
  renderHistPanel();
  showToast(tx.item + ' returned to stock', 'ok');
}
