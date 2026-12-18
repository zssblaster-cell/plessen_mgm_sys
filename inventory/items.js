// Plessen Management System — Inventory: Add/edit item form, tags, delete, item photos
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).


// ═══ ITEM MODAL ═══
function openItemModal(id=null){
  editId=id;
  document.getElementById('itemModalTitle').textContent=id?'Edit Item':'Add Item';
  const r=id?inventory.find(x=>x.id===id):null;
  fSkus=r?[...getSkus(r)]:[];
  fLots=r?[...getLotNums(r)]:[];
  document.getElementById('f-item').value=r?r.item||'':'';
  document.getElementById('f-qty').value=r?calcTotal(r):'';
  document.getElementById('f-price').value=r?(r.priceLow||r.price||''):'';
  const fph=document.getElementById('f-price-high');if(fph)fph.value=r?r.priceHigh||'':'';
  document.getElementById('f-par').value=r?r.par||'':'';
  document.getElementById('f-status').value=r?r.reorder||'OK':'OK';
  document.getElementById('f-cat').value=r?r.category||'':'';
  document.getElementById('f-vendor').value=r?r.vendor||'':'';
  document.getElementById('f-notes').value=r?r.notes||'':'';
  renderTagList('f-skus-display', fSkus, 'sku');
  renderTagList('f-lots-display', fLots, 'lot');
  const inactiveChk=document.getElementById('f-inactive');
  if(inactiveChk)inactiveChk.checked=!!(r&&r.inactive);
  document.getElementById('itemModal').classList.add('open');
  // Load image preview
  loadItemImageIntoModal(id?inventory.find(x=>x.id===id):null);
  setTimeout(()=>document.getElementById('f-item').focus(),80);
}
function closeItemModal(){document.getElementById('itemModal').classList.remove('open');editId=null;}

function renderTagList(containerId, arr, type){
  const el=document.getElementById(containerId);if(!el)return;
  if(!arr.length){el.innerHTML='<span style="color:var(--text3);font-size:12px">None added yet</span>';return;}
  el.innerHTML=arr.map((v,i)=>'<span class="tag">'+escH(v)+'<span class="tx" data-t="'+type+'" data-i="'+i+'">×</span></span>').join('');
  el.querySelectorAll('span.tx').forEach(function(x){x.onclick=function(){removeItemTag(this.dataset.t,+this.dataset.i);};});
}
function removeItemTag(type,idx){
  if(type==='sku'){fSkus.splice(idx,1);renderTagList('f-skus-display',fSkus,'sku');}
  else{fLots.splice(idx,1);renderTagList('f-lots-display',fLots,'lot');}
}
function addItemTag(type){
  const inputId=type==='sku'?'f-sku-input':'f-lot-input';
  const val=document.getElementById(inputId).value.trim();
  if(!val)return;
  if(type==='sku'){if(!fSkus.includes(val)){fSkus.push(val);renderTagList('f-skus-display',fSkus,'sku');}
  }else{if(!fLots.includes(val)){fLots.push(val);renderTagList('f-lots-display',fLots,'lot');}}
  document.getElementById(inputId).value='';
}

function saveItem(){
  _pendingImageForSave=_imgPendingData;
  const item=document.getElementById('f-item').value.trim();
  if(!item){showToast('Item name required','error');return;}
  const cat=document.getElementById('f-cat').value;
  const existingRecord=editId?inventory.find(x=>x.id===editId):null;
  // Barcode uniqueness check — warn if any SKU in fSkus is already used by another item
  for(const sku of fSkus){
    if(!sku)continue;
    const conflict=inventory.find(r=>r.id!==(editId||0)&&getSkus(r).some(s=>s.toLowerCase()===sku.toLowerCase()));
    if(conflict){
      showToast('Barcode "'+sku+'" already used by "'+conflict.item+'"','error');
      return;
    }
  }
  const data={
    item,skus:[...fSkus],lotNums:[...fLots],
    quantity:parseFloat(document.getElementById('f-qty').value)||0,
    price:parseFloat(document.getElementById('f-price').value)||0,
    priceLow:parseFloat(document.getElementById('f-price').value)||0,
    priceHigh:parseFloat(document.getElementById('f-price-high')?.value)||parseFloat(document.getElementById('f-price').value)||0,
    par:document.getElementById('f-par').value.trim(),
    reorder:(()=>{
      const qty=parseFloat(document.getElementById('f-qty').value)||0;
      const par=parseFloat(document.getElementById('f-par').value)||0;
      const manual=document.getElementById('f-status').value;
      // If PAR is set, auto-compute; otherwise use manual selection
      if(par>0)return(qty===0||qty<=par)?'REORDER':'OK';
      return manual||'OK';
    })(),
    category:cat,vendor:document.getElementById('f-vendor').value.trim(),
    expiry:existingRecord?existingRecord.expiry||'':'',
    notes:document.getElementById('f-notes').value.trim(),
    image:_pendingImageForSave!==null?_pendingImageForSave:undefined,
    inactive:document.getElementById('f-inactive')?.checked||false,
  };
  _pendingImageForSave=null;
  if(editId){
    const idx=inventory.findIndex(x=>x.id===editId);
    if(idx>-1){
      if(data.image===undefined)data.image=existingRecord?existingRecord.image||null:null;
      const old=inventory[idx];const ch=[];
      if(old.item!==data.item)ch.push('Name:'+old.item+'→'+data.item);
      if(old.category!==data.category)ch.push('Cat→'+data.category);
      if(old.reorder!==data.reorder)ch.push('Status→'+data.reorder);
      if((old.expiry||'')!==data.expiry)ch.push('Exp→'+(data.expiry||'none'));
      const oldSkus=JSON.stringify(getSkus(old));const newSkus=JSON.stringify(data.skus);
      if(oldSkus!==newSkus)ch.push('SKUs updated');
      inventory[idx]={...inventory[idx],...data};
      if(ch.length)logChange('edit',data.item,ch.join(' | '));
    }
    showToast('Item updated','success');
  } else {
    const maxId=inventory.reduce((m,r)=>Math.max(m,r.id||0),0);
    inventory.push({...data,id:maxId+1,lotDetails:[]});
    logChange('add',data.item,'Added: qty '+data.quantity+' cat:'+(data.category||'—'));
  }
  saveAll();closeItemModal();applyFilters();
}

function openDelModal(id){deleteId=id;const r=inventory.find(x=>x.id===id);document.getElementById('delName').textContent=r?r.item:'item';document.getElementById('delModal').classList.add('open');}
function closeDelModal(){document.getElementById('delModal').classList.remove('open');deleteId=null;}
function confirmDel(){if(deleteId){const r=inventory.find(x=>x.id===deleteId);if(r)logChange('del',r.item,'Deleted');inventory=inventory.filter(x=>x.id!==deleteId);saveAll();closeDelModal();applyFilters();showToast('Deleted','error');}}

// ── compress image via canvas ──
function compressImage(file, maxPx=800, quality=0.72){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=e=>{
      const img=new Image();
      img.onload=()=>{
        let w=img.width,h=img.height;
        if(w>maxPx||h>maxPx){
          if(w>h){h=Math.round(h*maxPx/w);w=maxPx;}
          else{w=Math.round(w*maxPx/h);h=maxPx;}
        }
        const canvas=document.createElement('canvas');
        canvas.width=w;canvas.height=h;
        canvas.getContext('2d').drawImage(img,0,0,w,h);
        resolve(canvas.toDataURL('image/jpeg',quality));
      };
      img.onerror=reject;
      img.src=e.target.result;
    };
    reader.onerror=reject;
    reader.readAsDataURL(file);
  });
}

// ── handle file upload ──
async function handleImgUpload(input){
  const file=input.files[0];
  if(!file)return;
  if(!file.type.startsWith('image/')){showToast('Please select an image file','error');return;}
  if(file.size>15*1024*1024){showToast('Image too large (max 15MB)','error');return;}
  showToast('Compressing image…','');
  try{
    const data=await compressImage(file);
    setItemImage(data);
  }catch(e){showToast('Could not process image','error');}
  input.value=''; // reset so same file can be re-selected
}

// ── set image in the modal preview ──
function setItemImage(dataUrl){
  _imgPendingData=dataUrl;
  const preview=document.getElementById('imgPreview');
  const placeholder=document.getElementById('imgPlaceholder');
  const removeBtn=document.getElementById('imgRemoveBtn');
  const box=document.getElementById('imgPreviewBox');
  if(preview){preview.src=dataUrl;preview.style.display='';}
  if(placeholder)placeholder.style.display='none';
  if(removeBtn)removeBtn.style.display='';
  if(box)box.style.borderStyle='solid';
  showToast('Image ready — save item to store it','ok');
}

function clearItemImage(){
  _imgPendingData=null;
  const preview=document.getElementById('imgPreview');
  const placeholder=document.getElementById('imgPlaceholder');
  const removeBtn=document.getElementById('imgRemoveBtn');
  const box=document.getElementById('imgPreviewBox');
  if(preview){preview.src='';preview.style.display='none';}
  if(placeholder)placeholder.style.display='';
  if(removeBtn)removeBtn.style.display='none';
  if(box)box.style.borderStyle='dashed';
}

function loadItemImageIntoModal(r){
  if(r&&r.image){
    setItemImage(r.image);
  } else {
    clearItemImage();
  }
}

// ── CAMERA CAPTURE ──
async function openImgCapture(){
  const overlay=document.getElementById('imgCaptureOverlay');
  const video=document.getElementById('imgCaptureVideo');
  if(!overlay||!video)return;
  try{
    _imgCamStream=await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:_imgFacing},width:{ideal:1280},height:{ideal:960}}
    });
    video.srcObject=_imgCamStream;
    overlay.style.display='flex';
  }catch(e){
    showToast('Camera not available — check browser permissions','error');
  }
}

function closeImgCapture(){
  if(_imgCamStream){_imgCamStream.getTracks().forEach(t=>t.stop());_imgCamStream=null;}
  const overlay=document.getElementById('imgCaptureOverlay');
  const video=document.getElementById('imgCaptureVideo');
  if(overlay)overlay.style.display='none';
  if(video)video.srcObject=null;
}

async function switchImgCamera(){
  _imgFacing=_imgFacing==='environment'?'user':'environment';
  closeImgCapture();
  await new Promise(r=>setTimeout(r,200));
  openImgCapture();
}

function captureImg(){
  const video=document.getElementById('imgCaptureVideo');
  const canvas=document.getElementById('imgCaptureCanvas');
  if(!video||!canvas)return;
  // Flash effect
  const overlay=document.getElementById('imgCaptureOverlay');
  if(overlay){
    overlay.style.background='rgba(255,255,255,.8)';
    setTimeout(()=>{overlay.style.background='rgba(0,0,0,.9)';},120);
  }
  // Draw frame to canvas and compress
  let w=video.videoWidth,h=video.videoHeight;
  const maxPx=800;
  if(w>maxPx||h>maxPx){
    if(w>h){h=Math.round(h*maxPx/w);w=maxPx;}
    else{w=Math.round(w*maxPx/h);h=maxPx;}
  }
  canvas.width=w;canvas.height=h;
  canvas.getContext('2d').drawImage(video,0,0,w,h);
  const dataUrl=canvas.toDataURL('image/jpeg',0.72);
  closeImgCapture();
  setItemImage(dataUrl);
}
