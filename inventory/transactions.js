// Plessen Management System — Inventory: New Transaction: add, receive and remove; reasons; transaction camera
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).

// "Shared with …" reasons. One per OTHER location in the portal's Locations
// registry (your own is never listed) + OOG. Codes are shared_<code>, so past
// "shared_stt" records keep their meaning.
function isSharedReason(code){ return typeof code==='string' && code.indexOf('shared_')===0; }
function refreshShareReasons(){
  const sel=document.getElementById('tx-rem-reason'); if(!sel) return;
  const here=(window._invLoc||'').toUpperCase();
  const locs=(window._invLocations&&window._invLocations.length?window._invLocations:[{code:'STX',enabled:true},{code:'STT',enabled:true}])
    .filter(l=>l&&l.code&&l.enabled!==false&&String(l.code).toUpperCase()!==here&&String(l.code).toUpperCase()!=='OOG'); // OOG has its own fixed option
  sel.querySelectorAll('option[data-share-loc]').forEach(o=>o.remove());
  const before=document.getElementById('tx-rem-oog');
  locs.forEach(l=>{
    const code='shared_'+String(l.code).toLowerCase(), label='Shared with '+String(l.code).toUpperCase();
    REMOVAL_REASONS[code]=label;
    const o=document.createElement('option'); o.value=code; o.textContent=label; o.setAttribute('data-share-loc','1');
    sel.insertBefore(o,before);
  });
}

// ═══ TRANSACTION MODAL ═══
function openTxModal(prefilledSku){
  refreshShareReasons();
  txMode='add';txSelectedItem=null;txSearchTerm=prefilledSku||'';txPathBSku='';txNewSkus=[];
  document.getElementById('txModal').classList.add('open');
  if(currentRole==='tech'){
    // Tech: only remove mode, pre-filled with scan
    setTxMode('remove');
    const rs=document.getElementById('tx-rem-search');
    if(prefilledSku&&rs){rs.value=prefilledSku;txRemSearch(prefilledSku);}
    else if(rs)setTimeout(()=>{rs.value='';rs.focus();},80);
    // Hide Add mode button for tech
    const addBtn=document.getElementById('txModeAdd');
    if(addBtn)addBtn.style.display='none';
  } else {
    // Admin: full access
    const addBtn=document.getElementById('txModeAdd');
    if(addBtn)addBtn.style.display='';
    setTxMode('add');
    if(prefilledSku){
      document.getElementById('tx-add-search').value=prefilledSku;
      txAddSearch(prefilledSku);
    } else {
      setTimeout(()=>{const el=document.getElementById('tx-add-search');if(el){el.value='';el.focus();}},80);
    }
  }
  updateByDisplays();
}
function closeTxModal(){
  document.getElementById('txModal').classList.remove('open');
  txSelectedItem=null;txPathBSku='';
}

function setTxMode(mode){
  txMode=mode;
  document.getElementById('txModeAdd').className='tx-mode-btn'+(mode==='add'?' add-sel':'');
  document.getElementById('txModeRem').className='tx-mode-btn'+(mode==='remove'?' rem-sel':'');
  document.getElementById('tx-add-flow').style.display=mode==='add'?'':'none';
  document.getElementById('tx-rem-flow').style.display=mode==='remove'?'':'none';
  if(mode==='add'){txGoStep('tx-add-s1');}
  if(mode==='remove'){txRemClear();}
}

function txGoStep(stepId){
  ['tx-add-s1','tx-add-s2a','tx-add-s2b','tx-add-s3-new','tx-add-s3-existing']
    .forEach(id=>{const el=document.getElementById(id);if(el)el.classList.toggle('active',id===stepId);});
}
function txAddSearch(val){
  txSearchTerm=val.trim();
  document.getElementById('tx-add-no-match').style.display='none';
  clearTimeout(_txSearchTO);
  if(!val||val.trim().length<2){document.getElementById('tx-add-results').style.display='none';return;}
  _txSearchTO=setTimeout(()=>{
    const results=findItems(val);
    txShowResults('tx-add-results', results, (item)=>txAddSelectItem(item));
  },200);
}
function txShowResults(containerId, results, onSelect){
  const el=document.getElementById(containerId);if(!el)return;
  if(!results.length){
    el.style.display='none';
    if(containerId==='tx-add-results'&&txSearchTerm.length>=2){
      document.getElementById('tx-add-no-match').style.display='';
      document.getElementById('tx-add-no-match-term').textContent=txSearchTerm;
    }
    return;
  }
  el.style.display='';
  el.innerHTML=results.map((r,i)=>{
    const skus=getSkus(r);const tq=calcTotal(r);
    return '<div class="tx-result-item" onclick="arguments[0].stopPropagation()">'
      +'<div><div class="tx-result-name">'+r.item+'</div>'
      +'<div class="tx-result-meta">'+(r.category||'—')+' · '+(r.vendor||'—')
      +(skus.length?' · <span class="tx-result-sku">'+skus.slice(0,2).join(', ')+(skus.length>2?' +more':' ')+'</span>':'')
      +'</div></div>'
      +'<div class="tx-result-qty">Qty: '+tq+'</div></div>';
  }).join('');
  // Add click listeners after render
  el.querySelectorAll('.tx-result-item').forEach((el2,i)=>{
    el2.addEventListener('click',()=>onSelect(results[i]));
  });
}
function txRemSelectItem(item){
  // Select an item in the remove flow (used after barcode scan)
  txSelectedItem=item;
  const rs=document.getElementById('tx-rem-search');
  if(rs){rs.value=item.item;}
  // Run search to populate lot dropdown
  txRemSearch(item.item);
  // Move to remove form step
  setTimeout(()=>{
    txGoStep('tx-rem-form');
    // Show the remove form fields
    const form=document.getElementById('tx-rem-flow');
    if(form)form.style.display='';
  },100);
}

function txAddSelectItem(item){
  txSelectedItem=item;
  document.getElementById('tx-add-results').style.display='none';
  document.getElementById('tx-add-no-match').style.display='none';
  const skus=getSkus(item);const tq=calcTotal(item);
  document.getElementById('tx-add-confirm-name').textContent=item.item;
  document.getElementById('tx-add-confirm-meta').innerHTML=
    (item.category||'—')+' · Current qty: <strong>'+tq+'</strong>'
    +(skus.length?'<br><small>SKUs: '+skus.join(', ')+'</small>':'');
  txGoStep('tx-add-s2a');
}
function txConfirmYes(){
  if(!txSelectedItem)return;
  // Show add form for existing item
  txGoStep('tx-add-s3-existing');
  document.getElementById('tx-add-existing-name').textContent=txSelectedItem.item;
  const tq=calcTotal(txSelectedItem);
  document.getElementById('tx-add-existing-meta').innerHTML=(txSelectedItem.category||'—')+' · Current qty: <strong>'+tq+'</strong>';
  // Populate lot selector
  txPopulateRemLots(txSelectedItem);
  document.getElementById('tx-ex-qty').value='';
  document.getElementById('tx-ex-lot').value='';
  document.getElementById('tx-ex-expiry').value='';
  document.getElementById('tx-ex-by').value='';
  document.getElementById('tx-ex-notes').value='';
  checkExistingExpiryReq();
}
function txConfirmNo(){txGoStep('tx-add-s1');setTimeout(()=>{const el=document.getElementById('tx-add-search');if(el)el.focus();},80);}

function txAddPath(path){
  if(path==='new'){
    txGoStep('tx-add-s3-new');
    // Pre-fill search term as name suggestion
    document.getElementById('tx-new-name').value=txSearchTerm;
    // Pre-add the scanned SKU if it looks like one (numeric-ish)
    txNewSkus=txSearchTerm&&/^[\d\-+A-Z]{4,}$/i.test(txSearchTerm)?[txSearchTerm]:[];
    renderTxNewTags();
    document.getElementById('tx-new-qty').value='';
    document.getElementById('tx-new-lot').value='';
    document.getElementById('tx-new-expiry').value='';
    document.getElementById('tx-new-cat').value='';
    document.getElementById('tx-new-by').value='';
    document.getElementById('tx-new-notes').value='';
    checkNewExpiryReq();
    setTimeout(()=>document.getElementById('tx-new-name').focus(),80);
  } else {
    txPathBSku=txSearchTerm;
    txGoStep('tx-add-s2b');
    setTimeout(()=>document.getElementById('tx-add-existing-search').focus(),80);
  }
}
function txAddBackToSearch(){
  txGoStep('tx-add-s1');
  document.getElementById('tx-add-no-match').style.display='none';
  document.getElementById('tx-add-results').style.display='none';
  setTimeout(()=>document.getElementById('tx-add-search').focus(),80);
}
function txExistingSearch(val){
  clearTimeout(_txExTO);
  if(!val||val.trim().length<2){document.getElementById('tx-add-existing-results').style.display='none';return;}
  _txExTO=setTimeout(()=>{
    const results=findItems(val);
    txShowResults('tx-add-existing-results',results,(item)=>txExistingSelect(item));
  },200);
}
function txExistingSelect(item){
  txSelectedItem=item;
  document.getElementById('tx-add-existing-results').style.display='none';
  txGoStep('tx-add-s3-existing');
  document.getElementById('tx-add-existing-name').textContent=item.item;
  const tq=calcTotal(item);
  document.getElementById('tx-add-existing-meta').innerHTML=(item.category||'—')+' · Current qty: <strong>'+tq+'</strong>';
  txPopulateRemLots(item);
  document.getElementById('tx-ex-qty').value='';
  document.getElementById('tx-ex-lot').value='';
  document.getElementById('tx-ex-expiry').value='';
  document.getElementById('tx-ex-by').value='';
  document.getElementById('tx-ex-notes').value='';
  checkExistingExpiryReq();
}

// New medication SKU tags
function renderTxNewTags(){renderTagWrap('tx-new-skus-display',txNewSkus,'txnew');}
function renderTagWrap(containerId,arr,prefix){
  const el=document.getElementById(containerId);if(!el)return;
  el.innerHTML=arr.length===0?'<span style="color:var(--text3);font-size:12px">None added yet</span>':
    arr.map((v,i)=>'<span class="tag">'+v+'<span class="tx" data-t="'+prefix+'" data-i="'+i+'">×</span></span>').join('');
  el.querySelectorAll("span.tx").forEach(function(x){x.onclick=function(){removeTxNewTag(this.dataset.t,+this.dataset.i);};});
}
function removeTxNewTag(prefix,idx){txNewSkus.splice(idx,1);renderTxNewTags();}
function addTxNewTag(type){
  const val=document.getElementById('tx-new-sku-input').value.trim();
  if(!val)return;
  if(!txNewSkus.includes(val)){txNewSkus.push(val);renderTxNewTags();}
  document.getElementById('tx-new-sku-input').value='';
}

// Expiry requirement checks
function checkNewExpiryReq(){
  const cat=document.getElementById('tx-new-cat').value;
  const lot=document.getElementById('tx-new-lot').value.trim();
  const isMed=cat==='Medications';
  const req=isMed||lot.length>0;
  document.getElementById('tx-new-expiry-star').style.display=req?'':'none';
  document.getElementById('tx-new-expiry-note').style.display=req?'':'none';
}
function checkExistingExpiryReq(){
  const r=txSelectedItem;
  const isMed=r&&r.category==='Medications';
  const lot=document.getElementById('tx-ex-lot').value.trim();
  const req=isMed||lot.length>0;
  document.getElementById('tx-ex-expiry-star').style.display=req?'':'none';
  document.getElementById('tx-ex-expiry-note').style.display=req?'':'none';
}

// Save new medication
function txSaveNew(){
  const name=document.getElementById('tx-new-name').value.trim();
  const cat=document.getElementById('tx-new-cat').value;
  const qty=parseFloat(document.getElementById('tx-new-qty').value)||0;
  const lot=document.getElementById('tx-new-lot').value.trim();
  const expiry=document.getElementById('tx-new-expiry').value;
  const by=getCurrentUserName();
  const notes=document.getElementById('tx-new-notes').value.trim();
  if(!name){showToast('Item name required','error');return;}
  if(!cat){showToast('Category required','error');return;}
  if(txNewSkus.length===0){showToast('At least one SKU is required','error');return;}
  if(qty<=0){showToast('Quantity must be > 0','error');return;}
  if(!lot){showToast('Lot number is required','error');return;}
  const isMed=cat==='Medications';
  if((isMed||lot)&&!expiry){showToast(isMed?'Expiry date required for medications':'Expiry date required when lot # is entered','error');return;}
  const maxId=inventory.reduce((m,r)=>Math.max(m,r.id||0),0);
  const lotEntry={lot,qty,expiry,received:new Date().toISOString().slice(0,10),vendor:document.getElementById('tx-new-vendor').value.trim(),price:parseFloat(document.getElementById('tx-new-price').value)||0,notes};
  const newItem={
    id:maxId+1,item:name,skus:txNewSkus,lotNums:[lot],
    quantity:qty,price:parseFloat(document.getElementById('tx-new-price').value)||0,
    par:document.getElementById('tx-new-par').value.trim(),
    reorder:qty===0?'REORDER':'OK',category:cat,
    vendor:document.getElementById('tx-new-vendor').value.trim(),
    expiry,notes:'',lotDetails:[lotEntry]
  };
  inventory.push(newItem);
  const tx={id:Date.now()+Math.random(),mode:'add',type:'receive',reasonLabel:'New medication added',
    item:name,qty,unit:document.getElementById('tx-new-unit').value,lot,expiry,by,
    date:new Date().toISOString().slice(0,10),notes,ts:new Date().toISOString()};
  transactions.unshift(tx);
  logChange('add',name,'New item created: qty '+qty+', lot '+lot+(expiry?', exp '+expiry:''));
  saveAll();closeTxModal();applyFilters();
  showToast('New medication added: '+name,'success');
}

// Save add to existing item
function txSaveExisting(){
  if(!txSelectedItem){showToast('No item selected','error');return;}
  const qty=parseFloat(document.getElementById('tx-ex-qty').value)||0;
  const lot=document.getElementById('tx-ex-lot').value.trim();
  const expiry=document.getElementById('tx-ex-expiry').value;
  const by=getCurrentUserName();
  const notes=document.getElementById('tx-ex-notes').value.trim();
  const unit=document.getElementById('tx-ex-unit').value;
  if(qty<=0){showToast('Quantity must be > 0','error');return;}
  if(!lot){showToast('Lot number is required','error');return;}
  const isMed=txSelectedItem.category==='Medications';
  if((isMed||lot)&&!expiry){showToast(isMed?'Expiry date required for medications':'Expiry date required when lot # is entered','error');return;}
  const idx=inventory.findIndex(r=>r.id===txSelectedItem.id);
  if(idx<0){showToast('Item not found','error');return;}
  const r=inventory[idx];
  if(!r.lotDetails)r.lotDetails=[];
  if(!r.lotNums)r.lotNums=[];
  // If item had a plain quantity with no lot tracking, migrate it first
  // so it isn't wiped when calcTotal switches to summing lotDetails
  if(r.lotDetails.length===0&&(parseFloat(r.quantity)||0)>0){
    r.lotDetails.push({
      lot:'Prior Stock',qty:parseFloat(r.quantity)||0,
      expiry:r.expiry||'',received:'',vendor:r.vendor||'',
      price:r.price||0,notes:'Migrated from plain quantity'
    });
    if(!r.lotNums.includes('Prior Stock'))r.lotNums.push('Prior Stock');
  }
  // Add to or create lot entry
  const li=r.lotDetails.findIndex(l=>l.lot===lot);
  if(li>-1){
    const old=r.lotDetails[li].qty;
    r.lotDetails[li].qty=(parseFloat(old)||0)+qty;
    if(expiry&&!r.lotDetails[li].expiry)r.lotDetails[li].expiry=expiry;
    logChange('qty',r.item,'Lot '+lot+': '+old+'→'+r.lotDetails[li].qty+' [added]');
  } else {
    r.lotDetails.push({lot,qty,expiry,received:new Date().toISOString().slice(0,10),vendor:r.vendor||'',price:r.price||0,notes});
    logChange('qty',r.item,'New lot '+lot+': +'+qty+(expiry?' exp '+expiry:''));
  }
  // Append lot to lotNums if new
  if(!r.lotNums.includes(lot))r.lotNums.push(lot);
  // Path B: append new SKU to item skus[]
  if(txPathBSku&&!getSkus(r).includes(txPathBSku)){
    if(!r.skus)r.skus=[];
    r.skus.push(txPathBSku);
    logChange('edit',r.item,'New SKU added from Path B: '+txPathBSku);
  }
  syncTotal(r);
  const tx={id:Date.now()+Math.random(),mode:'add',type:'receive',reasonLabel:'Restocked',
    item:r.item,qty,unit,lot,expiry,by,
    date:new Date().toISOString().slice(0,10),notes,ts:new Date().toISOString()};
  transactions.unshift(tx);
  saveAll();closeTxModal();applyFilters();
  showToast('Added '+qty+' × '+r.item,'success');
}
function txRemSearch(val){
  clearTimeout(_txRemTO);
  if(!val||val.trim().length<2){document.getElementById('tx-rem-results').style.display='none';return;}
  _txRemTO=setTimeout(()=>{
    const results=findItems(val);
    txShowResults('tx-rem-results',results,(item)=>txRemSelect(item));
  },200);
}
function txRemSelect(item){
  txSelectedItem=item;
  document.getElementById('tx-rem-results').style.display='none';
  const tq=calcTotal(item);
  document.getElementById('tx-rem-confirm-name').textContent=item.item;
  document.getElementById('tx-rem-confirm-meta').innerHTML=(item.category||'—')+' · Current qty: <strong>'+tq+'</strong>';
  document.getElementById('tx-rem-form').style.display='';
  refreshShareReasons();
  document.getElementById('tx-rem-reason').value='';
  document.getElementById('tx-rem-shared-wrap').style.display='none';
  document.getElementById('tx-rem-qty').value='1';
  document.getElementById('tx-rem-by').value='';
  document.getElementById('tx-rem-notes').value='';
  txPopulateRemLots(item);
}
function txPopulateRemLots(item){
  const sel=document.getElementById('tx-rem-lot');if(!sel)return;
  sel.innerHTML='<option value="">— Not specified —</option>';
  if(item.lotDetails&&item.lotDetails.length){
    const fefo=getFefo(item.lotDetails);
    item.lotDetails.filter(l=>(parseFloat(l.qty)||0)>0).forEach(l=>{
      sel.innerHTML+='<option value="'+l.lot+'"'+(fefo&&fefo.lot===l.lot?' selected':'')+'>'+l.lot+' — qty:'+l.qty+(l.expiry?' exp:'+l.expiry:'')+(fefo&&fefo.lot===l.lot?' ★FEFO':'')+'</option>';
    });
  }
}
function txRemReasonChange(){
  const r=document.getElementById('tx-rem-reason').value;
  document.getElementById('tx-rem-shared-wrap').style.display=isSharedReason(r)?'':'none';
}
function txRemClear(){
  txSelectedItem=null;
  document.getElementById('tx-rem-form').style.display='none';
  document.getElementById('tx-rem-search').value='';
  document.getElementById('tx-rem-results').style.display='none';
}
function txSaveRemove(){
  if(!txSelectedItem){showToast('No item selected','error');return;}
  // Tech flow: 1 unit, used for patient, requires verification
  if(currentRole==='tech'){
    const lot=document.getElementById('tx-rem-lot').value;
    const unit=document.getElementById('tx-rem-unit')?.value||'units';
    const qty=parseFloat(document.getElementById('tx-rem-qty').value)||1;
    if(qty<=0){showToast('Quantity must be greater than 0','error');return;}
    const remData={item:txSelectedItem.item,itemId:txSelectedItem.id,lot,unit,qty};
    openVerifyModal(remData);
    return;
  }
  // Admin flow: full form
  const reasonCode=document.getElementById('tx-rem-reason').value;
  const qty=parseFloat(document.getElementById('tx-rem-qty').value)||0;
  const lot=document.getElementById('tx-rem-lot').value;
  const notes=document.getElementById('tx-rem-notes').value.trim();
  const unit=document.getElementById('tx-rem-unit').value;
  const by=getCurrentUserName();
  if(!reasonCode){showToast('Removal reason is required','error');document.getElementById('tx-rem-reason').focus();return;}
  if(qty<=0){showToast('Quantity must be > 0','error');return;}
  const reasonLabel=REMOVAL_REASONS[reasonCode]||reasonCode;
  const shared=isSharedReason(reasonCode)?(document.getElementById('tx-rem-shared')||{}).value||'':'';
  const noteParts=['Reason: '+reasonLabel,shared?'Shared with: '+shared:'',notes].filter(Boolean);
  const idx=inventory.findIndex(r=>r.id===txSelectedItem.id);
  if(idx<0){showToast('Item not found','error');return;}
  const r=inventory[idx];
  if(lot&&r.lotDetails&&r.lotDetails.length){
    const li=r.lotDetails.findIndex(l=>l.lot===lot);
    if(li>-1){
      const old=r.lotDetails[li].qty;
      const left=Math.max(0,(parseFloat(old)||0)-qty);
      r.lotDetails[li].qty=left;
      syncTotal(r); // drops the lot if it's now empty — so log 'left', not r.lotDetails[li]
      logChange('qty',r.item,'Lot '+lot+': '+old+'→'+left+' ['+reasonLabel+']');
    }
  } else {
    const old=parseFloat(r.quantity)||0;
    r.quantity=Math.max(0,old-qty);
    r.reorder=r.quantity===0?'REORDER':'OK';
    logChange('qty',r.item,'Qty:'+old+'→'+r.quantity+' ['+reasonLabel+']');
  }
  const type=(reasonCode==='expired'||reasonCode==='contaminated'||reasonCode==='damaged'||reasonCode==='recalled')?'waste':'use';
  const tx={id:Date.now()+Math.random(),mode:'remove',type,reasonCode,reasonLabel,
    item:r.item,qty,unit,lot:lot||'',by,
    date:new Date().toISOString().slice(0,10),notes:noteParts.join(' | '),ts:new Date().toISOString(),tsMs:Date.now()};
  transactions.unshift(tx);
  saveAll();closeTxModal();applyFilters();
  showToast('Removed '+qty+' × '+r.item+' — '+reasonLabel,'warning');
}
async function toggleTxCamera(){
  if(txCamStream){stopTxCam();return;}
  const overlay=document.getElementById('txCamOverlay');
  const vid=document.getElementById('txCamVideo');
  const result=document.getElementById('txCamResult');
  if(!overlay||!vid)return;
  try{
    txCamStream=await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}
    });
    vid.srcObject=txCamStream;
    if(result)result.textContent='';
    overlay.style.display='flex';
    startTxDetect(vid);
  }catch(e){
    showToast('Camera not available — check browser permissions','error');
  }
}

function stopTxCam(){
  if(txCamStream){txCamStream.getTracks().forEach(t=>t.stop());txCamStream=null;}
  cancelAnimationFrame(txCamFrame);txCamFrame=null;
  const overlay=document.getElementById('txCamOverlay');
  if(overlay)overlay.style.display='none';
}

function startTxDetect(vid){
  if(!('BarcodeDetector' in window)){
    showToast('Camera scanning not supported — try Chrome or Edge','warning');
    stopTxCam();return;
  }
  const det=new BarcodeDetector({formats:['ean_13','ean_8','code_128','code_39','qr_code','upc_a','upc_e','itf']});
  const flash=document.getElementById('txCamFlash');
  const result=document.getElementById('txCamResult');
  let lastCode='',lastTime=0;
  function detect(){
    txCamFrame=requestAnimationFrame(detect);
    if(vid.readyState<2)return;
    det.detect(vid).then(function(codes){
      if(!codes.length)return;
      const code=codes[0].rawValue;
      const now=Date.now();
      if(_scanLocked||(code===lastCode&&now-lastTime<SCAN_COOLDOWN))return;
      lastCode=code;lastTime=now;
      // Flash feedback
      if(flash){flash.classList.add('flash');setTimeout(()=>flash.classList.remove('flash'),250);}
      if(result)result.textContent='✓ Scanned: '+code;
      // Brief pause so user sees the result, then close and fill search
      setTimeout(function(){
        stopTxCam();
        // Fill the active search input based on which flow is open
        const remFlow=document.getElementById('tx-rem-flow');
        const isRemove=remFlow&&remFlow.style.display!=='none';
        const searchId=isRemove?'tx-rem-search':'tx-add-search';
        const searchEl=document.getElementById(searchId);
        if(searchEl){
          searchEl.value=code;
          searchEl.dispatchEvent(new Event('input'));
          searchEl.focus();
        }
      },600);
    }).catch(function(){});
  }
  detect();
}
