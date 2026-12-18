// Plessen Management System — Inventory: Barcode scanning: keyboard wedge, camera and scanner devices
// Part of the Inventory page (loaded by inventory/index.html). Split from inventory-app.js unchanged (Phase 1b, 2026-12-18).



// ═══ SCANNER ═══
function onScanInput(val){
  clearTimeout(scanTO);
  if(!val||val.length<3)return;
  scanTO=setTimeout(()=>{
    const code=val.trim();
    if(!code)return;
    if(_scanLocked){document.getElementById('scanLive').value='';return;}
    const now=Date.now();
    if(now-lastScanTime<SCAN_COOLDOWN){
      // Still in cooldown — clear and ignore (each scan is fresh, no accumulation)
      document.getElementById('scanLive').value='';
      return;
    }
    lastScanTime=now;_scanLocked=true;
    // Clear ALL inputs that could have accumulated content from typing or prior scan
    document.getElementById('scanLive').value='';
    const si=document.getElementById('searchInput');
    if(si){si.value='';applyFilters&&applyFilters();}
    // Clear tx search too if tx modal is open
    const txRS=document.getElementById('tx-rem-search');
    if(txRS)txRS.value='';
    const txAS=document.getElementById('tx-add-search');
    if(txAS)txAS.value='';
    handleBarcodeScan(code);
    setTimeout(()=>{_scanLocked=false;},SCAN_COOLDOWN);
  },400);
}
function onScanKey(e){if(e.key==='Enter'){onScanInput(e.target.value);e.preventDefault();}}
function handleBarcodeScan(code){
  // If verify modal is open, treat as badge scan
  const vm=document.getElementById('verifyModal');
  if(vm&&vm.style.display!=='none'){verifyBadgeScan(code);return;}

  // FIX 5: Always clear search/scanLive before acting on new scan
  const si=document.getElementById('searchInput');
  if(si){si.value='';window.Data&&Data.setSearch&&Data.setSearch('');}

  // Find item by exact SKU match first, then partial
  const exactMatches=inventory.filter(r=>getSkus(r).some(s=>s.toLowerCase()===code.toLowerCase()));
  const matches=exactMatches.length?exactMatches:findBySku(code);
  const r=matches.length===1?matches[0]:null;

  if(r){
    // Item found — open remove modal with defaults: qty=1, used for patient
    openTxModal(code);
    setTimeout(()=>{
      setTxMode('remove');
      txRemSelectItem(r);  // select item in remove flow
      // Pre-set qty to 1 in remove form
      const qtyEl=document.getElementById('tx-rem-qty');
      if(qtyEl){qtyEl.value='1';}
      // Pre-set reason to "used for patient"
      const reasonEl=document.getElementById('tx-rem-reason');
      if(reasonEl)reasonEl.value='used_patient';
      // Auto-select FEFO lot
      const lotEl=document.getElementById('tx-rem-lot');
      if(lotEl&&r.lotDetails&&r.lotDetails.length){
        const fefo=getFefo(r.lotDetails);
        if(fefo)lotEl.value=fefo.lot;
      }
      // Focus qty field so user can optionally change it
      if(qtyEl)qtyEl.focus();
    },200);
  } else {
    // Item not found or multiple matches — open modal with barcode in search
    openTxModal(code);
  }
  // Re-focus scanLive after processing so next scan is captured immediately
  setTimeout(()=>{
    const txOpen=document.getElementById('txModal')?.classList.contains('open');
    if(!txOpen){
      document.getElementById('scanLive')?.focus();
    }
  },300);
}


// ── CAMERA ──
async function toggleCamera(){
  const btn=document.getElementById('camBtn'),wrap=document.getElementById('camWrap');
  if(camOn){stopCam();btn.className='btn-cam';btn.innerHTML='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>Camera';return;}
  try{
    const constraints={video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}};
    camStream=await navigator.mediaDevices.getUserMedia(constraints);
    const vid=document.getElementById('camVideo');vid.srcObject=camStream;
    wrap.classList.add('open');btn.className='btn-cam cam-on';
    btn.innerHTML='<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>Stop Cam';
    camOn=true;startDetect(vid);
  }catch(e){showToast('Camera error: '+e.message,'error');}
}
function stopCam(){if(camStream){camStream.getTracks().forEach(t=>t.stop());camStream=null;}camOn=false;document.getElementById('camWrap').classList.remove('open');}

function startDetect(vid){
  if('BarcodeDetector' in window){
    const det=new BarcodeDetector({formats:['code_128','code_39','ean_13','ean_8','qr_code','upc_a','upc_e','data_matrix','itf','codabar']});
    const tick=async()=>{if(!camOn)return;try{const codes=await det.detect(vid);if(codes.length){onCamHit(codes[0].rawValue);return;}}catch(e){}requestAnimationFrame(tick);};
    vid.addEventListener('loadedmetadata',()=>requestAnimationFrame(tick),{once:true});
  } else {
    // ZXing fallback for Safari / iOS
    const s=document.createElement('script');s.src='https://unpkg.com/@zxing/library@0.18.6/umd/index.min.js';
    s.onload=()=>{const reader=new ZXing.BrowserMultiFormatReader();reader.decodeFromVideoDevice(null,'camVideo',(res,err)=>{if(res&&camOn)onCamHit(res.getText());});};
    document.head.appendChild(s);
  }
}

function onCamHit(val){
  const flash=document.getElementById('camFlash');flash.textContent=val;flash.classList.add('show');
  setTimeout(()=>flash.classList.remove('show'),1400);
  document.getElementById('camWrap').style.boxShadow='0 0 0 2px #34d399';
  setTimeout(()=>document.getElementById('camWrap').style.boxShadow='',500);
  onScanInput(val);
}


// ── DEVICE DISCOVERY ──
function openDevModal(){document.getElementById('devModal').classList.add('open');populateDevList();}
function closeDevModal(){document.getElementById('devModal').classList.remove('open');}
function populateDevList(){
  const list=document.getElementById('devList');list.innerHTML='';
  const devs=[
    {name:'USB HID Scanner (plug-and-play)',sub:'Zebra, Honeywell, Datalogic — click scan field then scan',type:'USB HID',status:'ready'},
    ...('bluetooth' in navigator?[{name:'Bluetooth Scanner',sub:'Pair via OS first, then click Scan Bluetooth',type:'Bluetooth',status:'available'}]:[]),
    ...('serial' in navigator?[{name:'USB / RS-232 Serial',sub:'Older scanners — Chrome/Edge only',type:'Serial',status:'available'}]:[]),
    {name:'WiFi Scanner (Bridge)',sub:'Requires plessen_scanner_bridge.js on local network',type:'WiFi',status:'available'},
  ];
  devs.forEach(d=>{
    const el=document.createElement('div');el.className='device-item';
    const statusCls=d.status==='ready'?'conn':'';
    el.innerHTML=`<div><div class="d-name">${d.name}</div><div class="d-type">${d.sub}</div></div><button class="d-connect ${statusCls}" onclick="connectDev('${d.type}')">${d.status==='ready'?'✓ Ready':'Connect'}</button>`;
    list.appendChild(el);
  });
}
function connectDev(type){
  if(type==='USB HID'){setScanConnected('USB HID Scanner');showToast('USB HID ready — click a scan field and scan','success');closeDevModal();}
  else if(type==='Bluetooth')doDiscoverBT();
  else if(type==='Serial')doConnectSerial();
  else if(type==='WiFi')doScanWifi();
}
async function doDiscoverBT(){
  if(!('bluetooth' in navigator)){document.getElementById('devStatus').innerHTML='<span style="color:var(--danger)">Web Bluetooth requires Chrome/Edge on Android or desktop.</span>';return;}
  try{
    document.getElementById('devStatus').textContent='Searching…';
    const device=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:['00001101-0000-1000-8000-00805f9b34fb']});
    setScanConnected(device.name||'BT Scanner');
    document.getElementById('devStatus').innerHTML=`<span style="color:var(--okm)">✓ ${device.name||'BT Scanner'} paired — scan into the scanner bar field</span>`;
    addDevToList(device.name||'BT Scanner','Bluetooth','connected');
  }catch(e){if(e.name!=='NotFoundError')document.getElementById('devStatus').innerHTML=`<span style="color:var(--danger)">${e.message}</span>`;}
}
async function doConnectSerial(){
  if(!('serial' in navigator)){document.getElementById('devStatus').innerHTML='<span style="color:var(--danger)">WebSerial: Chrome/Edge desktop only.</span>';return;}
  try{
    const port=await navigator.serial.requestPort();await port.open({baudRate:9600});
    setScanConnected('USB Serial Scanner');addDevToList('USB Serial Scanner','USB Serial','connected');
    document.getElementById('devStatus').innerHTML='<span style="color:var(--okm)">✓ Serial scanner connected</span>';
    const reader=port.readable.getReader();let buf='';
    (async()=>{try{while(true){const{value,done}=await reader.read();if(done)break;buf+=new TextDecoder().decode(value);if(buf.includes('\n')||buf.includes('\r')){const code=buf.trim();buf='';if(code)onScanInput(code);}}}catch(e){reader.releaseLock();}})();
  }catch(e){document.getElementById('devStatus').innerHTML=`<span style="color:var(--danger)">${e.message}</span>`;}
}
function doScanWifi(){
  const host=window.location.hostname||'localhost';
  document.getElementById('devStatus').textContent='Searching for WiFi scanner bridge…';
  let found=false;
  [2525,8765,9001].forEach(port=>{
    if(found)return;
    try{
      const ws=new WebSocket(`ws://${host}:${port}`);
      ws.onopen=()=>{found=true;wsBridge=ws;setScanConnected(`WiFi Bridge :${port}`);addDevToList(`WiFi Scanner Bridge :${port}`,'WiFi','connected');document.getElementById('devStatus').innerHTML=`<span style="color:var(--okm)">✓ Bridge connected on port ${port}</span>`;ws.onmessage=e=>{if(e.data)onScanInput(e.data.trim());};};
      ws.onerror=()=>{};
    }catch(e){}
  });
  setTimeout(()=>{if(!found)document.getElementById('devStatus').innerHTML='<span style="color:var(--text3)">Bridge not found. Is plessen_scanner_bridge.js running?</span>';},3000);
}
function setScanConnected(name){document.getElementById('scanDot').className='sdot2 conn';document.getElementById('scanStatusTxt').textContent=name;}
function addDevToList(name,type,status){
  const list=document.getElementById('devList');
  const el=document.createElement('div');el.className='device-item';
  el.innerHTML=`<div><div class="d-name">${name}</div><div class="d-type">${type}</div></div><span class="d-connect conn">✓ Connected</span>`;
  list.insertBefore(el,list.firstChild);
}
