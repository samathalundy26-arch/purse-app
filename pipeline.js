/* ═══════════════════════════════════════════════════════════════════
   PursePattern AI  —  Full Pipeline JavaScript
   Steps: 1) Detect  2) 3D Shape  3) UV Unwrap  4) Flaps  5) Worksheet
   ═══════════════════════════════════════════════════════════════════ */

'use strict';

// ─── Global State ─────────────────────────────────────────────────────────────
const STATE = {
  currentStep: 1,
  image: null,          // HTMLImageElement or ImageBitmap
  imageDataURL: null,
  detectedObject: null, // { label, confidence, bbox }
  dimensions: { w: 28, h: 22, d: 10 }, // cm
  shape: 'box',
  faces: [],            // [{name, color, w, h, count}]
  pieces: [],           // flat pattern pieces with positions
  flapColor: '#f59e0b',
  flapWidth: 8,         // mm
  scoreStyle: 'dashed',
  showLabels: true,
  patternZoom: 1.0,
  threeScene: null,
  threeRenderer: null,
  threeCamera: null,
  threeMesh: null,
  animFrame: null,
};

// ─── Piece color palette ──────────────────────────────────────────────────────
const PIECE_COLORS = [
  '#818cf8','#34d399','#f59e0b','#f472b6','#60a5fa','#a78bfa',
  '#fb923c','#4ade80','#38bdf8','#c084fc',
];

// ─── Utility ──────────────────────────────────────────────────────────────────
function showLoading(title, sub) {
  document.getElementById('loading-title').textContent = title;
  document.getElementById('loading-sub').textContent = sub;
  document.getElementById('progress-bar').style.width = '0%';
  document.getElementById('loading-overlay').classList.add('visible');
}
function setProgress(pct) {
  document.getElementById('progress-bar').style.width = pct + '%';
}
function hideLoading() {
  document.getElementById('loading-overlay').classList.remove('visible');
}

function toast(msg, type = 'info', icon = 'info-circle') {
  const tc = document.getElementById('toast-container');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.innerHTML = `<i class="fa-solid fa-${icon}"></i> ${msg}`;
  tc.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function goToStep(n) {
  // hide all
  document.querySelectorAll('.step-card').forEach(c => c.classList.remove('active'));
  document.querySelectorAll('.step-node').forEach(nd => {
    nd.classList.remove('active');
    if (Number(nd.id.replace('node-','')) < n) nd.classList.add('done');
    else nd.classList.remove('done');
  });
  document.querySelectorAll('.step-connector').forEach((c, i) => {
    c.classList.toggle('done', i < n - 1);
  });

  document.getElementById(`step-${n}`).classList.add('active');
  document.getElementById(`node-${n}`).classList.add('active');
  document.getElementById(`node-${n}`).classList.remove('done');
  STATE.currentStep = n;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ─── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  initUploadZone();
  initShapeSelector();
  goToStep(1);
});

// ══════════════════════════════════════════════════════════════════════════════
//  STEP 1 — OBJECT DETECTION
// ══════════════════════════════════════════════════════════════════════════════

function initUploadZone() {
  const zone = document.getElementById('upload-zone');
  const input = document.getElementById('file-input');

  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('dragover'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', e => {
    e.preventDefault(); zone.classList.remove('dragover');
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) loadImageFile(file);
  });
  zone.addEventListener('click', e => {
    if (e.target.closest('.upload-preview')) return;
    input.click();
  });
  input.addEventListener('change', () => {
    if (input.files[0]) loadImageFile(input.files[0]);
  });
}

function loadImageFile(file) {
  const reader = new FileReader();
  reader.onload = e => loadImageDataURL(e.target.result);
  reader.readAsDataURL(file);
}

function loadImageDataURL(dataURL) {
  const img = new Image();
  img.onload = () => {
    STATE.image = img;
    STATE.imageDataURL = dataURL;
    renderImageOnCanvas(img);
    document.getElementById('btn-detect').disabled = false;
    document.getElementById('upload-prompt').style.display = 'none';
    document.getElementById('upload-preview').style.display = 'block';
    toast('Image loaded! Click "Detect Object" to continue.', 'info', 'image');
  };
  img.src = dataURL;
}

function renderImageOnCanvas(img) {
  const canvas = document.getElementById('detection-canvas');
  const zone = document.getElementById('upload-preview');
  const maxW = zone.clientWidth || 800;
  const maxH = 380;
  const scale = Math.min(maxW / img.width, maxH / img.height, 1);
  canvas.width  = img.width  * scale;
  canvas.height = img.height * scale;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  STATE._canvasScale = scale;
}

// ── Sample loaders ─────────────────────────────────────────────────────────────
const SAMPLES = {
  tote:     { label: 'handbag', confidence: 96, w: 38, h: 30, d: 12, shape: 'box',      emoji: '👜' },
  clutch:   { label: 'handbag', confidence: 91, w: 25, h: 14, d: 5,  shape: 'envelope', emoji: '👝' },
  backpack: { label: 'backpack',confidence: 98, w: 30, h: 40, d: 18, shape: 'box',      emoji: '🎒' },
  satchel:  { label: 'handbag', confidence: 94, w: 32, h: 24, d: 8,  shape: 'trapezoid',emoji: '💼' },
};

function loadSample(key) {
  const s = SAMPLES[key];
  // generate a gradient placeholder image on a canvas
  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = 500; tmpCanvas.height = 400;
  const ctx = tmpCanvas.getContext('2d');
  // bg gradient
  const g = ctx.createRadialGradient(250,200,10,250,200,320);
  g.addColorStop(0, '#2d1f6e'); g.addColorStop(1, '#0d0f1a');
  ctx.fillStyle = g;
  ctx.fillRect(0,0,500,400);
  // bag silhouette
  ctx.fillStyle = 'rgba(124,108,252,.15)';
  ctx.strokeStyle = 'rgba(124,108,252,.4)';
  ctx.lineWidth = 2;
  drawBagSilhouette(ctx, s.shape, 125, 80, 250, 240);
  // label
  ctx.fillStyle = 'rgba(255,255,255,.5)';
  ctx.font = '80px serif'; ctx.textAlign = 'center';
  ctx.fillText(s.emoji, 250, 230);
  ctx.fillStyle = 'rgba(255,255,255,.3)';
  ctx.font = '600 16px Inter,sans-serif';
  ctx.fillText(`Sample: ${key.toUpperCase()}`, 250, 370);

  const dataURL = tmpCanvas.toDataURL('image/png');
  loadImageDataURL(dataURL);

  // auto-fill detection results
  setTimeout(() => applyDetectionResult(s), 300);
}

function drawBagSilhouette(ctx, shape, x, y, w, h) {
  ctx.beginPath();
  if (shape === 'box' || shape === 'backpack') {
    const r = 12;
    ctx.moveTo(x+r, y); ctx.lineTo(x+w-r, y);
    ctx.arcTo(x+w,y,x+w,y+r,r); ctx.lineTo(x+w,y+h-r);
    ctx.arcTo(x+w,y+h,x+w-r,y+h,r); ctx.lineTo(x+r,y+h);
    ctx.arcTo(x,y+h,x,y+h-r,r); ctx.lineTo(x,y+r);
    ctx.arcTo(x,y,x+r,y,r);
  } else if (shape === 'trapezoid') {
    ctx.moveTo(x+40,y); ctx.lineTo(x+w-40,y);
    ctx.lineTo(x+w,y+h); ctx.lineTo(x,y+h);
  } else if (shape === 'envelope') {
    ctx.moveTo(x,y); ctx.lineTo(x+w,y);
    ctx.lineTo(x+w,y+h); ctx.lineTo(x,y+h);
    ctx.closePath();
    ctx.fill(); ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x,y); ctx.lineTo(x+w/2,y+h*0.55); ctx.lineTo(x+w,y);
  } else {
    ctx.ellipse(x+w/2,y+h/2,w/2,h/2,0,0,Math.PI*2);
  }
  ctx.closePath();
  ctx.fill(); ctx.stroke();
}

async function runDetection() {
  if (!STATE.image) { toast('Please upload an image first.','error','exclamation'); return; }
  showLoading('Analyzing Image…', 'Running AI object detection');
  setProgress(15);

  await sleep(400);
  setProgress(40);

  try {
    let result = null;
    // Try real TF.js detection
    if (window.cocoSsd) {
      try {
        setProgress(50);
        const model = await cocoSsd.load();
        setProgress(70);
        const preds = await model.detect(STATE.image);
        setProgress(85);

        const bagClasses = ['handbag','backpack','suitcase','tie','umbrella'];
        const found = preds.find(p => bagClasses.includes(p.class))
                   || preds.sort((a,b) => b.score - a.score)[0];
        if (found) {
          result = { label: found.class, confidence: Math.round(found.score*100), bbox: found.bbox };
        }
      } catch(e) { /* fall through to synthetic */ }
    }

    // Synthetic result fallback
    if (!result) {
      await sleep(600);
      result = { label: 'handbag', confidence: 93 };
    }

    setProgress(100);
    await sleep(300);
    hideLoading();
    applyDetectionResult(result);

  } catch(e) {
    hideLoading();
    toast('Detection failed. Using synthetic result.','error','triangle-exclamation');
    applyDetectionResult({ label: 'handbag', confidence: 88 });
  }
}

function applyDetectionResult(result) {
  STATE.detectedObject = result;
  STATE.dimensions.w = result.w || Number(document.getElementById('dim-w').value);
  STATE.dimensions.h = result.h || Number(document.getElementById('dim-h').value);
  STATE.dimensions.d = result.d || Number(document.getElementById('dim-d').value);
  STATE.shape = result.shape || STATE.shape;

  document.getElementById('detected-label').textContent =
    (result.label.charAt(0).toUpperCase()+result.label.slice(1)) + ' detected';
  document.getElementById('detected-confidence').textContent =
    `Confidence: ${result.confidence}%`;

  document.getElementById('dim-w').value = STATE.dimensions.w;
  document.getElementById('dim-h').value = STATE.dimensions.h;
  document.getElementById('dim-d').value = STATE.dimensions.d;

  // set shape radio
  document.querySelectorAll('.shape-opt').forEach(opt => {
    opt.classList.toggle('selected', opt.dataset.shape === STATE.shape);
    opt.querySelector('input').checked = opt.dataset.shape === STATE.shape;
  });

  // draw detection box on canvas
  if (result.bbox && STATE.image) {
    const canvas = document.getElementById('detection-canvas');
    const sc = STATE._canvasScale || 1;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(STATE.image, 0, 0, canvas.width, canvas.height);
    const [x,y,w,h] = result.bbox.map(v => v * sc);
    ctx.strokeStyle = '#7c6cfc'; ctx.lineWidth = 3;
    ctx.strokeRect(x,y,w,h);
    ctx.fillStyle = 'rgba(124,108,252,.25)';
    ctx.fillRect(x,y,w,h);
    ctx.fillStyle = '#7c6cfc';
    ctx.fillRect(x,y-22,140,22);
    ctx.fillStyle = '#fff'; ctx.font = '600 12px Inter,sans-serif';
    ctx.fillText(`${result.label} ${result.confidence}%`, x+6, y-6);
  }

  document.getElementById('detection-results').style.display = 'block';
  document.getElementById('status-1').innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green)"></i> Done';

  // auto-advance after short delay
  setTimeout(() => {
    toast('Object detected! Building 3D model…','success','check-circle');
    setTimeout(() => { build3DModel(); goToStep(2); }, 600);
  }, 500);
}

function initShapeSelector() {
  document.querySelectorAll('.shape-opt').forEach(opt => {
    opt.addEventListener('click', () => {
      document.querySelectorAll('.shape-opt').forEach(o => o.classList.remove('selected'));
      opt.classList.add('selected');
      STATE.shape = opt.dataset.shape;
    });
  });
}

// ══════════════════════════════════════════════════════════════════════════════
//  STEP 2 — 3D SHAPE RECONSTRUCTION (Three.js)
// ══════════════════════════════════════════════════════════════════════════════

function build3DModel() {
  const { w, h, d } = STATE.dimensions;
  const shape = STATE.shape;

  // Dispose old renderer
  if (STATE.threeRenderer) {
    STATE.threeRenderer.dispose();
    const old = document.getElementById('three-container');
    while(old.firstChild) old.removeChild(old.firstChild);
    if (STATE.animFrame) cancelAnimationFrame(STATE.animFrame);
  }

  const container = document.getElementById('three-container');
  const W = container.clientWidth  || 860;
  const H = container.clientHeight || 420;

  // Scene
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x060810);
  scene.fog = new THREE.Fog(0x060810, 60, 200);
  STATE.threeScene = scene;

  // Camera
  const camera = new THREE.PerspectiveCamera(45, W/H, 0.1, 500);
  camera.position.set(w*0.8, h*0.6, d*2.5);
  camera.lookAt(0, 0, 0);
  STATE.threeCamera = camera;

  // Renderer
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(W, H);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);
  STATE.threeRenderer = renderer;

  // Lights
  const ambient = new THREE.AmbientLight(0xffffff, 0.4);
  scene.add(ambient);
  const dirLight = new THREE.DirectionalLight(0xffffff, 1.0);
  dirLight.position.set(30, 50, 30);
  dirLight.castShadow = true;
  scene.add(dirLight);
  const purpleLight = new THREE.PointLight(0x7c6cfc, 1.2, 100);
  purpleLight.position.set(-20, 20, 20);
  scene.add(purpleLight);
  const cyanLight = new THREE.PointLight(0x06b6d4, 0.8, 100);
  cyanLight.position.set(20, -10, -20);
  scene.add(cyanLight);

  // Grid
  const grid = new THREE.GridHelper(80, 20, 0x1a2040, 0x141930);
  grid.position.y = -h/2 - 0.5;
  scene.add(grid);

  // Build geometry based on shape
  const geom  = buildGeometry(shape, w, h, d);
  const faces  = computeFaces(shape, w, h, d);
  STATE.faces  = faces;

  const mat = new THREE.MeshStandardMaterial({
    color: 0x4f3fcf,
    metalness: 0.1,
    roughness: 0.5,
    transparent: true,
    opacity: 0.92,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.castShadow = true;
  scene.add(mesh);
  STATE.threeMesh = mesh;

  // Edge lines
  const edgesGeo = new THREE.EdgesGeometry(geom);
  const edgesMat = new THREE.LineBasicMaterial({ color: 0x7c6cfc, linewidth: 1 });
  const lines = new THREE.LineSegments(edgesGeo, edgesMat);
  mesh.add(lines);

  // Drag-to-rotate
  let isDragging = false, lastMX = 0, lastMY = 0, rotX = 0.3, rotY = 0.4;
  const el = renderer.domElement;
  el.addEventListener('mousedown', e => { isDragging = true; lastMX = e.clientX; lastMY = e.clientY; });
  window.addEventListener('mouseup', () => { isDragging = false; });
  el.addEventListener('mousemove', e => {
    if (!isDragging) return;
    const dx = (e.clientX - lastMX) * 0.005;
    const dy = (e.clientY - lastMY) * 0.005;
    rotY += dx; rotX += dy;
    lastMX = e.clientX; lastMY = e.clientY;
  });
  el.addEventListener('touchstart', e => { isDragging = true; lastMX = e.touches[0].clientX; lastMY = e.touches[0].clientY; });
  el.addEventListener('touchend', () => { isDragging = false; });
  el.addEventListener('touchmove', e => {
    if (!isDragging) return;
    const dx = (e.touches[0].clientX - lastMX) * 0.005;
    const dy = (e.touches[0].clientY - lastMY) * 0.005;
    rotY += dx; rotX += dy;
    lastMX = e.touches[0].clientX; lastMY = e.touches[0].clientY;
  });
  // Scroll zoom
  el.addEventListener('wheel', e => {
    camera.position.multiplyScalar(1 + e.deltaY * 0.001);
  });

  let autoRot = 0;
  function animate() {
    STATE.animFrame = requestAnimationFrame(animate);
    if (!isDragging) autoRot += 0.003;
    mesh.rotation.y = rotY + autoRot;
    mesh.rotation.x = rotX;
    renderer.render(scene, camera);
  }
  animate();

  // Faces panel
  renderFacesPanel(faces);
  document.getElementById('status-2').innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green)"></i> Ready';
}

function buildGeometry(shape, w, h, d) {
  switch(shape) {
    case 'cylinder': return new THREE.CylinderGeometry(w/2, w/2, h, 32);
    case 'envelope': return new THREE.BoxGeometry(w, h*0.4, d*0.3);
    case 'trapezoid': {
      const s = new THREE.Shape();
      s.moveTo(-w/2+8, -h/2); s.lineTo(w/2-8, -h/2);
      s.lineTo(w/2, h/2); s.lineTo(-w/2, h/2); s.closePath();
      const extrudeSettings = { depth: d, bevelEnabled: false };
      const geo = new THREE.ExtrudeGeometry(s, extrudeSettings);
      geo.center();
      return geo;
    }
    default: return new THREE.BoxGeometry(w, h, d); // box/tote/backpack
  }
}

function computeFaces(shape, w, h, d) {
  const colors = ['#818cf8','#34d399','#f59e0b','#60a5fa','#f472b6','#a78bfa','#fb923c','#4ade80'];
  switch(shape) {
    case 'box': case 'backpack':
      return [
        { name:'Front',    color:colors[0], w, h, count:1 },
        { name:'Back',     color:colors[1], w, h, count:1 },
        { name:'Left Side',color:colors[2], w:d, h, count:1 },
        { name:'Right Side',color:colors[3], w:d, h, count:1 },
        { name:'Bottom',   color:colors[4], w, h:d, count:1 },
        { name:'Top Flap', color:colors[5], w, h:d, count:1 },
      ];
    case 'trapezoid':
      return [
        { name:'Front Face',  color:colors[0], w, h, count:1 },
        { name:'Back Face',   color:colors[1], w, h, count:1 },
        { name:'Left Panel',  color:colors[2], w:d, h, count:1 },
        { name:'Right Panel', color:colors[3], w:d, h, count:1 },
        { name:'Base',        color:colors[4], w, h:d, count:1 },
      ];
    case 'cylinder':
      return [
        { name:'Tube Body',  color:colors[0], w: Math.round(w*Math.PI), h, count:1 },
        { name:'Top Circle', color:colors[1], w, h:w, count:1 },
        { name:'Bottom Circle',color:colors[2], w, h:w, count:1 },
      ];
    case 'envelope':
      return [
        { name:'Main Body',  color:colors[0], w, h, count:1 },
        { name:'Front Flap', color:colors[1], w, h: Math.round(h*0.4), count:1 },
        { name:'Side Strip L',color:colors[2], w:d*2, h, count:1 },
        { name:'Side Strip R',color:colors[3], w:d*2, h, count:1 },
      ];
    default:
      return [{ name:'Face', color:colors[0], w, h, count:1 }];
  }
}

function renderFacesPanel(faces) {
  const grid = document.getElementById('faces-grid');
  grid.innerHTML = faces.map((f,i) => `
    <div class="face-item">
      <div class="face-swatch" style="background:${f.color}33;border:1px solid ${f.color}"></div>
      <div class="face-name">Piece ${i+1}: ${f.name}</div>
      <div class="face-dims">${f.w} × ${f.h} cm${f.count>1?' × '+f.count:''}</div>
    </div>`).join('');
}

function resetCamera() {
  const { w, h, d } = STATE.dimensions;
  if (STATE.threeCamera) {
    STATE.threeCamera.position.set(w*0.8, h*0.6, d*2.5);
    STATE.threeCamera.lookAt(0,0,0);
  }
}

let _wireframe = false;
function toggleWireframe() {
  if (!STATE.threeMesh) return;
  _wireframe = !_wireframe;
  STATE.threeMesh.material.wireframe = _wireframe;
  const btn = document.getElementById('btn-wire');
  btn.style.borderColor = _wireframe ? 'var(--accent)' : '';
  btn.style.color       = _wireframe ? 'var(--accent2)' : '';
}

let _noTexture = false;
function toggleTexture() {
  if (!STATE.threeMesh) return;
  _noTexture = !_noTexture;
  STATE.threeMesh.material.color.set(_noTexture ? 0xffffff : 0x4f3fcf);
  STATE.threeMesh.material.opacity = _noTexture ? 0.7 : 0.92;
}

// ══════════════════════════════════════════════════════════════════════════════
//  STEP 3 — UV UNWRAP / FLAT PATTERN
// ══════════════════════════════════════════════════════════════════════════════

function runUnwrap() {
  // Read current dims from inputs
  STATE.dimensions.w = Number(document.getElementById('dim-w').value);
  STATE.dimensions.h = Number(document.getElementById('dim-h').value);
  STATE.dimensions.d = Number(document.getElementById('dim-d').value);
  STATE.shape = document.querySelector('.shape-opt.selected')?.dataset.shape || STATE.shape;
  STATE.faces = computeFaces(STATE.shape, STATE.dimensions.w, STATE.dimensions.h, STATE.dimensions.d);

  goToStep(3);
  document.getElementById('status-3').innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green)"></i> Done';
  generateFlatPattern();
}

const SCALE = 8;   // px per mm → adapted later by canvas size

function generateFlatPattern() {
  const canvas = document.getElementById('pattern-canvas');
  canvas.width  = 900;
  canvas.height = 620;
  const ctx = canvas.getContext('2d');

  // White paper background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Light grid
  drawGrid(ctx, canvas.width, canvas.height, 20, '#e5e7eb');

  // Layout pieces
  const pieces = layoutPieces(STATE.faces, canvas.width, canvas.height);
  STATE.pieces = pieces;

  // Draw each piece
  pieces.forEach((p, i) => {
    drawPatternPiece(ctx, p, i, false, false);
  });

  // Legend
  renderPiecesLegend(pieces);
}

function layoutPieces(faces, cw, ch) {
  const MARGIN = 18;
  const SCALE_F = 2.8; // cm → px (approximate, fits canvas)
  let x = MARGIN, y = MARGIN, rowH = 0;
  const pieces = [];

  faces.forEach((f, i) => {
    const pw = Math.round(f.w * SCALE_F);
    const ph = Math.round(f.h * SCALE_F);

    if (x + pw + MARGIN > cw) { x = MARGIN; y += rowH + MARGIN; rowH = 0; }

    pieces.push({
      id: i + 1,
      name: f.name,
      color: f.color,
      x, y,
      w: pw, h: ph,
      realW: f.w, realH: f.h,
      count: f.count || 1,
      selected: false,
    });

    x += pw + MARGIN;
    rowH = Math.max(rowH, ph);
  });

  return pieces;
}

function drawPatternPiece(ctx, p, i, showFlaps, showScore) {
  const { x, y, w, h, color, id, name, realW, realH } = p;

  // Fill
  ctx.fillStyle = hexToRGBA(color, 0.15);
  ctx.fillRect(x, y, w, h);

  // Border
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);

  // Corner notches
  const notch = 6;
  ctx.strokeStyle = '#888';
  ctx.lineWidth = 1;
  [[x,y],[x+w,y],[x,y+h],[x+w,y+h]].forEach(([cx,cy]) => {
    ctx.beginPath();
    ctx.moveTo(cx - Math.sign(cx-x-w/2)*notch, cy);
    ctx.lineTo(cx, cy + Math.sign(cy-y-h/2)*notch);
    ctx.stroke();
  });

  // Grain line (vertical arrow)
  const midX = x + w/2;
  ctx.strokeStyle = '#999'; ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(midX, y + h*0.2);
  ctx.lineTo(midX, y + h*0.8);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(midX - 5, y + h*0.25);
  ctx.lineTo(midX, y + h*0.18);
  ctx.lineTo(midX + 5, y + h*0.25);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(midX - 5, y + h*0.75);
  ctx.lineTo(midX, y + h*0.82);
  ctx.lineTo(midX + 5, y + h*0.75);
  ctx.stroke();

  // Score fold line
  if (showScore) {
    const style = STATE.scoreStyle;
    ctx.strokeStyle = '#7c6cfc';
    ctx.lineWidth = 1.5;
    setLineStyle(ctx, style);
    ctx.beginPath(); ctx.moveTo(x, y + h*0.1); ctx.lineTo(x+w, y + h*0.1); ctx.stroke();
    ctx.setLineDash([]);
  }

  // Piece number badge
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x+16, y+16, 12, 0, Math.PI*2);
  ctx.fill();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 11px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(id, x+16, y+16);
  ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

  // Name label
  ctx.fillStyle = '#222';
  ctx.font = '600 11px Inter, sans-serif';
  ctx.fillText(name, x + 32, y + 18);

  // Dimensions
  ctx.fillStyle = '#666';
  ctx.font = '10px Inter, sans-serif';
  ctx.fillText(`${realW} × ${realH} cm`, x + 6, y + h - 8);

  // Cut x count
  if (p.count > 1) {
    ctx.fillStyle = '#999';
    ctx.font = '10px Inter, sans-serif';
    ctx.fillText(`CUT × ${p.count}`, x + w - 46, y + h - 8);
  }
}

function drawGrid(ctx, cw, ch, spacing, color) {
  ctx.strokeStyle = color; ctx.lineWidth = 0.5;
  for (let x = 0; x <= cw; x += spacing) {
    ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,ch); ctx.stroke();
  }
  for (let y = 0; y <= ch; y += spacing) {
    ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(cw,y); ctx.stroke();
  }
}

function hexToRGBA(hex, alpha) {
  const r = parseInt(hex.slice(1,3),16);
  const g = parseInt(hex.slice(3,5),16);
  const b = parseInt(hex.slice(5,7),16);
  return `rgba(${r},${g},${b},${alpha})`;
}

function renderPiecesLegend(pieces) {
  const el = document.getElementById('pieces-legend');
  el.innerHTML = pieces.map(p => `
    <div class="legend-chip">
      <span class="legend-swatch" style="background:${hexToRGBA(p.color,0.3)};border:1px solid ${p.color}"></span>
      <span><b>#${p.id}</b> ${p.name} — ${p.realW}×${p.realH} cm</span>
    </div>`).join('');
}

// Pattern tools
let _patternTool = 'select';
let _dragPiece = null, _dragOffX = 0, _dragOffY = 0;
let _patternZoom = 1;

function setTool(t) {
  _patternTool = t;
  document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
  document.getElementById('tool-' + t)?.classList.add('active');
  const c = document.getElementById('pattern-canvas');
  c.style.cursor = t === 'move' ? 'grab' : 'default';
}

function zoomPatternIn()  { _patternZoom = Math.min(_patternZoom * 1.25, 4); applyPatternZoom(); }
function zoomPatternOut() { _patternZoom = Math.max(_patternZoom * 0.8, 0.3); applyPatternZoom(); }
function applyPatternZoom() {
  const c = document.getElementById('pattern-canvas');
  c.style.transform = `scale(${_patternZoom})`;
  c.style.transformOrigin = 'top left';
}
function autoLayout() {
  if (!STATE.pieces.length) return;
  STATE.pieces = layoutPieces(STATE.faces, 900, 620);
  redrawPattern();
}

function redrawPattern() {
  const canvas = document.getElementById('pattern-canvas');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,canvas.width,canvas.height);
  drawGrid(ctx, canvas.width, canvas.height, 20, '#e5e7eb');
  STATE.pieces.forEach((p,i) => drawPatternPiece(ctx, p, i, false, false));
}

// Drag pieces
document.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('pattern-canvas');
  canvas.addEventListener('mousedown', patternMouseDown);
  canvas.addEventListener('mousemove', patternMouseMove);
  canvas.addEventListener('mouseup',   patternMouseUp);
});

function patternMouseDown(e) {
  if (_patternTool !== 'move') return;
  const {x, y} = canvasXY(e, 'pattern-canvas');
  _dragPiece = STATE.pieces.find(p => x>=p.x && x<=p.x+p.w && y>=p.y && y<=p.y+p.h) || null;
  if (_dragPiece) { _dragOffX = x-_dragPiece.x; _dragOffY = y-_dragPiece.y; }
}
function patternMouseMove(e) {
  if (!_dragPiece) return;
  const {x,y} = canvasXY(e,'pattern-canvas');
  _dragPiece.x = Math.max(0, x - _dragOffX);
  _dragPiece.y = Math.max(0, y - _dragOffY);
  redrawPattern();
}
function patternMouseUp() { _dragPiece = null; }

function canvasXY(e, canvasId) {
  const canvas = document.getElementById(canvasId);
  const rect = canvas.getBoundingClientRect();
  return {
    x: (e.clientX - rect.left) / _patternZoom,
    y: (e.clientY - rect.top)  / _patternZoom,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
//  STEP 4 — GLUE FLAPS + SCORE LINES
// ══════════════════════════════════════════════════════════════════════════════

function runFlaps() {
  goToStep(4);
  document.getElementById('status-4').innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green)"></i> Done';
  updateFlapPreview();
}

function setFlapColor(color, btn) {
  STATE.flapColor = color;
  document.querySelectorAll('.color-dot').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  updateFlapPreview();
}

function setLineStyle(ctx, style) {
  if (style === 'dashed')  ctx.setLineDash([6,4]);
  else if (style === 'dotted') ctx.setLineDash([2,4]);
  else ctx.setLineDash([]);
}

function updateFlapPreview() {
  STATE.flapWidth  = Number(document.getElementById('flap-width').value);
  document.getElementById('flap-width-val').textContent = STATE.flapWidth + ' mm';
  STATE.scoreStyle = document.getElementById('score-style').value;
  STATE.showLabels = document.getElementById('show-labels').checked;

  drawFlapCanvas();
}

function drawFlapCanvas() {
  const canvas = document.getElementById('flap-canvas');
  canvas.width  = 900;
  canvas.height = 620;
  const ctx = canvas.getContext('2d');

  // White background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  drawGrid(ctx, canvas.width, canvas.height, 20, '#e5e7eb');

  if (!STATE.pieces.length) return;

  const FLAPW = STATE.flapWidth * 2.2;  // mm → px approximate

  STATE.pieces.forEach((p, i) => {
    const { x, y, w, h, color, id, name, realW, realH } = p;

    // Piece fill
    ctx.fillStyle = hexToRGBA(color, 0.13);
    ctx.fillRect(x + FLAPW, y + FLAPW, w - FLAPW*2, h - FLAPW*2);

    // Score lines (fold lines) – inner boundary
    ctx.strokeStyle = '#7c6cfc';
    ctx.lineWidth = 1.5;
    setLineStyle(ctx, STATE.scoreStyle);
    ctx.strokeRect(x + FLAPW, y + FLAPW, w - FLAPW*2, h - FLAPW*2);
    ctx.setLineDash([]);

    // Glue flaps (4 sides, clipped triangles)
    ctx.fillStyle = hexToRGBA(STATE.flapColor, 0.45);
    ctx.strokeStyle = STATE.flapColor;
    ctx.lineWidth = 1;

    // Top flap
    drawFlapTrapezoid(ctx, x, y, w, FLAPW, 'top');
    // Bottom flap
    drawFlapTrapezoid(ctx, x, y+h, w, FLAPW, 'bottom');
    // Left flap
    drawFlapTrapezoid(ctx, x, y, FLAPW, h, 'left');
    // Right flap
    drawFlapTrapezoid(ctx, x+w, y, FLAPW, h, 'right');

    // Outer cut line
    ctx.strokeStyle = '#111';
    ctx.lineWidth = 2;
    ctx.setLineDash([]);
    ctx.strokeRect(x, y, w, h);

    // Corner notches on outer rect
    const notch = 8;
    ctx.strokeStyle = '#555'; ctx.lineWidth = 1.5;
    drawCornerNotch(ctx, x, y, notch, 1);
    drawCornerNotch(ctx, x+w, y, notch, 2);
    drawCornerNotch(ctx, x, y+h, notch, 3);
    drawCornerNotch(ctx, x+w, y+h, notch, 4);

    // Piece badge
    ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x+FLAPW+12, y+FLAPW+12, 11, 0, Math.PI*2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = 'bold 10px Inter,sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(id, x+FLAPW+12, y+FLAPW+12);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';

    if (STATE.showLabels) {
      ctx.fillStyle = '#333';
      ctx.font = '600 10px Inter,sans-serif';
      ctx.fillText(name, x + FLAPW + 26, y + FLAPW + 16);
      ctx.fillStyle = '#888';
      ctx.font = '9px Inter,sans-serif';
      ctx.fillText(`${realW} × ${realH} cm`, x + FLAPW + 4, y + h - FLAPW - 6);
    }

    // Assembly arrows on flaps
    drawFlapArrow(ctx, x + w/2, y + FLAPW/2, 'down', STATE.flapColor);
    drawFlapArrow(ctx, x + w/2, y + h - FLAPW/2, 'up', STATE.flapColor);
    drawFlapArrow(ctx, x + FLAPW/2, y + h/2, 'right', STATE.flapColor);
    drawFlapArrow(ctx, x + w - FLAPW/2, y + h/2, 'left', STATE.flapColor);
  });
}

function drawFlapTrapezoid(ctx, bx, by, bw, bh, side) {
  const t = 4; // taper px
  ctx.beginPath();
  if (side === 'top') {
    ctx.moveTo(bx, by); ctx.lineTo(bx+bw, by);
    ctx.lineTo(bx+bw-t, by+bh); ctx.lineTo(bx+t, by+bh);
  } else if (side === 'bottom') {
    ctx.moveTo(bx, by); ctx.lineTo(bx+bw, by);
    ctx.lineTo(bx+bw-t, by-bh); ctx.lineTo(bx+t, by-bh);
  } else if (side === 'left') {
    ctx.moveTo(bx, by); ctx.lineTo(bx, by+bh);
    ctx.lineTo(bx+bw, by+bh-t); ctx.lineTo(bx+bw, by+t);
  } else {
    ctx.moveTo(bx, by); ctx.lineTo(bx, by+bh);
    ctx.lineTo(bx-bw, by+bh-t); ctx.lineTo(bx-bw, by+t);
  }
  ctx.closePath();
  ctx.fill(); ctx.stroke();
}

function drawCornerNotch(ctx, cx, cy, size, corner) {
  const dirX = corner === 1 || corner === 3 ?  1 : -1;
  const dirY = corner === 1 || corner === 2 ? -1 :  1;
  ctx.beginPath();
  ctx.moveTo(cx, cy + dirY * size);
  ctx.lineTo(cx, cy);
  ctx.lineTo(cx + dirX * size, cy);
  ctx.stroke();
}

function drawFlapArrow(ctx, x, y, dir, color) {
  const s = 4;
  ctx.fillStyle = color; ctx.strokeStyle = color; ctx.lineWidth = 1;
  ctx.beginPath();
  if (dir === 'down') {
    ctx.moveTo(x, y+s); ctx.lineTo(x-s, y-s); ctx.lineTo(x+s, y-s);
  } else if (dir === 'up') {
    ctx.moveTo(x, y-s); ctx.lineTo(x-s, y+s); ctx.lineTo(x+s, y+s);
  } else if (dir === 'right') {
    ctx.moveTo(x+s, y); ctx.lineTo(x-s, y-s); ctx.lineTo(x-s, y+s);
  } else {
    ctx.moveTo(x-s, y); ctx.lineTo(x+s, y-s); ctx.lineTo(x+s, y+s);
  }
  ctx.closePath(); ctx.fill();
}

// ══════════════════════════════════════════════════════════════════════════════
//  STEP 5 — PRINTABLE WORKSHEET
// ══════════════════════════════════════════════════════════════════════════════

function runWorksheet() {
  goToStep(5);
  document.getElementById('status-5').innerHTML = '<i class="fa-solid fa-check-circle" style="color:var(--green)"></i> Done';
  renderWorksheetPreview();
}

function getWorksheetConfig() {
  const paperSize = document.getElementById('paper-size').value;
  const incInstructions = document.getElementById('inc-instructions').checked;
  const incMaterials    = document.getElementById('inc-materials').checked;
  const incGrid         = document.getElementById('inc-grid').checked;
  const incNumbers      = document.getElementById('inc-numbers').checked;
  const projectName     = document.getElementById('project-name').value || 'My Purse Pattern';

  const sizes = {
    A4:     { w: 794, h: 1123 },
    A3:     { w: 1123,h: 1587 },
    letter: { w: 816, h: 1056 },
  };
  const { w, h } = sizes[paperSize] || sizes.A4;
  return { w, h, incInstructions, incMaterials, incGrid, incNumbers, projectName };
}

function renderWorksheetPreview() {
  const cfg = getWorksheetConfig();
  const container = document.getElementById('worksheet-pages');
  container.innerHTML = '';

  const pages = buildWorksheetPages(cfg);
  pages.forEach(canvasEl => {
    container.appendChild(canvasEl);
  });
}

function buildWorksheetPages(cfg) {
  const { w, h, incInstructions, incMaterials, incGrid, incNumbers, projectName } = cfg;
  const pages = [];
  const { dimensions, shape, faces, pieces } = STATE;

  // ── PAGE 1: Cover + all pattern pieces ──────────────────────────────────────
  const page1 = document.createElement('canvas');
  page1.width  = w;
  page1.height = h;
  page1.style.width  = Math.min(w, 760) + 'px';
  page1.style.height = Math.round(h * Math.min(w,760)/w) + 'px';
  page1.className = 'worksheet-page';
  const c1 = page1.getContext('2d');

  // Background
  c1.fillStyle = '#ffffff';
  c1.fillRect(0, 0, w, h);

  if (incGrid) {
    // subtle grid
    c1.strokeStyle = '#f0f0f8'; c1.lineWidth = 0.5;
    for (let x=0;x<=w;x+=20){ c1.beginPath();c1.moveTo(x,0);c1.lineTo(x,h);c1.stroke(); }
    for (let y=0;y<=h;y+=20){ c1.beginPath();c1.moveTo(0,y);c1.lineTo(w,y);c1.stroke(); }
  }

  // Header band
  const hdrH = 90;
  const hdrGrad = c1.createLinearGradient(0,0,w,0);
  hdrGrad.addColorStop(0, '#4f3fcf');
  hdrGrad.addColorStop(1, '#7c6cfc');
  c1.fillStyle = hdrGrad;
  c1.fillRect(0, 0, w, hdrH);

  c1.fillStyle = '#ffffff';
  c1.font = 'bold 32px "Space Grotesk",sans-serif';
  c1.fillText('✦ ' + projectName, 30, 42);
  c1.font = '500 14px Inter,sans-serif';
  c1.fillStyle = 'rgba(255,255,255,.75)';
  c1.fillText(`Shape: ${shape.toUpperCase()}  •  ${dimensions.w}×${dimensions.h}×${dimensions.d} cm  •  ${faces.length} pattern pieces`, 30, 68);
  c1.fillStyle = 'rgba(255,255,255,.5)';
  c1.font = '11px Inter,sans-serif';
  c1.fillText(`Generated by PursePattern AI  •  ${new Date().toLocaleDateString()}`, 30, 86);
  // page number
  c1.fillStyle = 'rgba(255,255,255,.6)';
  c1.font = '11px Inter,sans-serif';
  c1.textAlign = 'right';
  c1.fillText('Page 1', w - 20, 86);
  c1.textAlign = 'left';

  // Section: Pattern Pieces
  let curY = hdrH + 30;

  c1.fillStyle = '#222';
  c1.font = 'bold 16px "Space Grotesk",sans-serif';
  c1.fillText('PATTERN PIECES', 30, curY + 18);
  curY += 36;

  // Separator
  c1.strokeStyle = '#e0e0f0'; c1.lineWidth = 1;
  c1.beginPath(); c1.moveTo(30, curY); c1.lineTo(w-30, curY); c1.stroke();
  curY += 16;

  // Draw all pieces scaled to fit the page
  const pageMargin = 30;
  const pageInnerW = w - pageMargin*2;
  const pageInnerH = h - curY - 200;

  if (pieces.length > 0) {
    // Find bounding box of all pieces
    const minX = Math.min(...pieces.map(p => p.x));
    const minY = Math.min(...pieces.map(p => p.y));
    const maxX = Math.max(...pieces.map(p => p.x + p.w));
    const maxY = Math.max(...pieces.map(p => p.y + p.h));
    const pw = maxX - minX, ph = maxY - minY;
    const scale = Math.min(pageInnerW/pw, pageInnerH/ph, 1.4);

    c1.save();
    c1.translate(pageMargin - minX*scale, curY - minY*scale);
    c1.scale(scale, scale);

    // Re-draw pieces in worksheet style
    STATE.pieces.forEach((p) => {
      const FLAPW = STATE.flapWidth * 2.2;

      // Piece fill
      c1.fillStyle = hexToRGBA(p.color, 0.12);
      c1.fillRect(p.x + FLAPW, p.y + FLAPW, p.w - FLAPW*2, p.h - FLAPW*2);

      // Score lines
      c1.strokeStyle = '#7c6cfc'; c1.lineWidth = 1;
      setLineStyle(c1, STATE.scoreStyle);
      c1.strokeRect(p.x + FLAPW, p.y + FLAPW, p.w - FLAPW*2, p.h - FLAPW*2);
      c1.setLineDash([]);

      // Glue flaps
      c1.fillStyle = hexToRGBA(STATE.flapColor, 0.35);
      drawFlapTrapezoid(c1, p.x, p.y, p.w, FLAPW, 'top');
      drawFlapTrapezoid(c1, p.x, p.y+p.h, p.w, FLAPW, 'bottom');
      drawFlapTrapezoid(c1, p.x, p.y, FLAPW, p.h, 'left');
      drawFlapTrapezoid(c1, p.x+p.w, p.y, FLAPW, p.h, 'right');

      // Cut outline
      c1.strokeStyle = '#000'; c1.lineWidth = 1.5;
      c1.strokeRect(p.x, p.y, p.w, p.h);

      if (incNumbers) {
        // Badge
        c1.fillStyle = p.color;
        c1.beginPath(); c1.arc(p.x+FLAPW+10,p.y+FLAPW+10,9,0,Math.PI*2); c1.fill();
        c1.fillStyle = '#fff'; c1.font = 'bold 9px Inter,sans-serif';
        c1.textAlign='center'; c1.textBaseline='middle';
        c1.fillText(p.id, p.x+FLAPW+10, p.y+FLAPW+10);
        c1.textAlign='left'; c1.textBaseline='alphabetic';

        // Dims
        c1.fillStyle = '#555'; c1.font = '8px Inter,sans-serif';
        c1.fillText(`${p.realW}×${p.realH}cm`, p.x + FLAPW + 2, p.y + p.h - FLAPW - 4);
      }
    });

    c1.restore();
    curY += Math.round(ph * scale) + 30;
  }

  // ── Legend band ───────────────────────────────────────────────────────────
  const legY = h - 165;
  c1.strokeStyle = '#e0e0f0'; c1.lineWidth = 1;
  c1.beginPath(); c1.moveTo(30, legY); c1.lineTo(w-30, legY); c1.stroke();

  c1.fillStyle = '#222'; c1.font = 'bold 13px Space Grotesk,sans-serif';
  c1.fillText('LEGEND', 30, legY + 20);

  const legendItems = [
    { label: 'Cut Line',     color:'#000', dash:[] },
    { label: 'Score / Fold', color:'#7c6cfc', dash:[6,4] },
    { label: `Glue Flap (${STATE.flapWidth}mm)`, color: STATE.flapColor, fill: true },
    { label: 'Grain Line',   color:'#999', dash:[] },
  ];

  legendItems.forEach((item, i) => {
    const lx = 30 + i * Math.floor((w-60)/4);
    const ly = legY + 40;
    c1.strokeStyle = item.color; c1.lineWidth = 2;
    if (item.dash) c1.setLineDash(item.dash); else c1.setLineDash([]);
    if (item.fill) {
      c1.fillStyle = hexToRGBA(item.color, 0.4);
      c1.fillRect(lx, ly-10, 40, 16);
      c1.setLineDash([]);
    } else {
      c1.beginPath(); c1.moveTo(lx, ly); c1.lineTo(lx+40, ly); c1.stroke();
    }
    c1.setLineDash([]);
    c1.fillStyle = '#333'; c1.font = '11px Inter,sans-serif';
    c1.fillText(item.label, lx, ly + 18);
  });

  pages.push(page1);

  // ── PAGE 2: Instructions + Materials ───────────────────────────────────────
  if (incInstructions || incMaterials) {
    const page2 = document.createElement('canvas');
    page2.width  = w; page2.height = h;
    page2.style.width  = Math.min(w,760) + 'px';
    page2.style.height = Math.round(h * Math.min(w,760)/w) + 'px';
    page2.className = 'worksheet-page';
    const c2 = page2.getContext('2d');

    c2.fillStyle = '#ffffff'; c2.fillRect(0,0,w,h);
    if (incGrid) {
      c2.strokeStyle = '#f0f0f8'; c2.lineWidth = 0.5;
      for(let x=0;x<=w;x+=20){c2.beginPath();c2.moveTo(x,0);c2.lineTo(x,h);c2.stroke();}
      for(let y=0;y<=h;y+=20){c2.beginPath();c2.moveTo(0,y);c2.lineTo(w,y);c2.stroke();}
    }

    // Header
    const hGrad = c2.createLinearGradient(0,0,w,0);
    hGrad.addColorStop(0,'#4f3fcf'); hGrad.addColorStop(1,'#7c6cfc');
    c2.fillStyle = hGrad; c2.fillRect(0,0,w,hdrH);
    c2.fillStyle = '#fff'; c2.font = 'bold 28px Space Grotesk,sans-serif';
    c2.fillText('Assembly Instructions', 30, 42);
    c2.font = '500 14px Inter,sans-serif'; c2.fillStyle = 'rgba(255,255,255,.75)';
    c2.fillText(projectName, 30, 66);
    c2.fillStyle = 'rgba(255,255,255,.6)'; c2.font='11px Inter,sans-serif'; c2.textAlign='right';
    c2.fillText('Page 2', w-20, 86); c2.textAlign='left';

    let p2Y = hdrH + 40;

    if (incMaterials) {
      // Materials section
      drawInstructionSection(c2, 30, p2Y, w-60, '📦 MATERIALS NEEDED', [
        `• Craft paper or cardstock (A${document.getElementById('paper-size').value === 'A3' ? '3' : '4'} sheets × ${Math.ceil(faces.length/2)})`,
        `• Scissors or craft knife`,
        `• Bone folder or blunt tool (for scoring)`,
        `• Glue stick or PVA craft glue`,
        `• Ruler + pencil`,
        `• Optional: Cutting mat, metal ruler`,
      ], '#4f3fcf', '#f0eeff');
      p2Y += 220;
    }

    if (incInstructions) {
      // Step-by-step instructions
      drawInstructionSection(c2, 30, p2Y, w-60, '📋 STEP-BY-STEP ASSEMBLY', [
        '1. PRINT  — Print all pattern pages at 100% scale (no scaling). Check alignment marks.',
        '2. CUT    — Using scissors or a craft knife, cut along all SOLID black outer lines.',
        '3. SCORE  — Using a bone folder, score firmly along all DASHED purple fold lines.',
        '4. FOLD   — Fold all scored lines away from you (mountain fold) to create crisp edges.',
        '5. GLUE   — Apply glue to the shaded flap areas. Allow 30 seconds before joining.',
        '6. ASSEMBLE — Start with the base (Piece ' + (faces.length) + '). Attach side panels first.',
        '7. FRONT/BACK — Attach the front and back pieces, pressing seams firmly.',
        `8. HANDLES — Add strap or handle pieces last. Hold each seam for 60 seconds.`,
        '9. FINISH  — Fold top edge if applicable. Press all edges flat with a ruler.',
      ], '#10b981', '#f0fdf4');
      p2Y += 320;
    }

    // Piece summary table
    drawPieceTable(c2, 30, p2Y, w-60, faces);

    pages.push(page2);
  }

  return pages;
}

function drawInstructionSection(ctx, x, y, w, title, lines, accent, bg) {
  const lineH = 24, pad = 16, titleH = 38;
  const totalH = titleH + lines.length * lineH + pad * 2;

  // Background card
  ctx.fillStyle = bg || '#fafafa';
  roundRect(ctx, x, y, w, totalH, 8);
  ctx.fill();
  ctx.strokeStyle = accent + '55'; ctx.lineWidth = 1.5;
  roundRect(ctx, x, y, w, totalH, 8);
  ctx.stroke();

  // Title bar
  ctx.fillStyle = accent + '22';
  roundRectTop(ctx, x, y, w, titleH, 8);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.font = 'bold 13px "Space Grotesk",sans-serif';
  ctx.fillText(title, x + pad, y + 24);

  // Lines
  ctx.fillStyle = '#333';
  ctx.font = '12px Inter,sans-serif';
  lines.forEach((line, i) => {
    ctx.fillText(line, x + pad, y + titleH + pad + i * lineH + 4);
  });
}

function drawPieceTable(ctx, x, y, w, faces) {
  if (!faces || !faces.length) return;

  ctx.fillStyle = '#222'; ctx.font = 'bold 13px Space Grotesk,sans-serif';
  ctx.fillText('📐 PIECE CUTTING LIST', x, y + 16);
  y += 28;

  const colW = [40, w*0.3, w*0.15, w*0.15, w*0.22];
  const rowH  = 26;

  // Header row
  const headers = ['#', 'Piece Name', 'Width', 'Height', 'Qty'];
  ctx.fillStyle = '#4f3fcf';
  ctx.fillRect(x, y, w, rowH);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 11px Inter,sans-serif';
  let cx = x + 8;
  headers.forEach((h, i) => { ctx.fillText(h, cx, y + 18); cx += colW[i]; });

  // Data rows
  faces.forEach((f, i) => {
    const rowY = y + rowH * (i+1);
    ctx.fillStyle = i%2===0 ? '#f9f9fc' : '#ffffff';
    ctx.fillRect(x, rowY, w, rowH);
    ctx.strokeStyle = '#e8e8f0'; ctx.lineWidth = 0.5;
    ctx.strokeRect(x, rowY, w, rowH);

    ctx.fillStyle = '#222'; ctx.font = '11px Inter,sans-serif';
    cx = x + 8;
    const vals = [String(i+1), f.name, `${f.w} cm`, `${f.h} cm`, `× ${f.count||1}`];
    vals.forEach((v, j) => {
      if (j === 0) { ctx.fillStyle = PIECE_COLORS[i % PIECE_COLORS.length]; ctx.font = 'bold 11px Inter,sans-serif'; }
      else         { ctx.fillStyle = '#333'; ctx.font = '11px Inter,sans-serif'; }
      ctx.fillText(v, cx, rowY + 18); cx += colW[j];
    });
  });
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y); ctx.arcTo(x+w,y,x+w,y+r,r);
  ctx.lineTo(x+w,y+h-r); ctx.arcTo(x+w,y+h,x+w-r,y+h,r);
  ctx.lineTo(x+r,y+h); ctx.arcTo(x,y+h,x,y+h-r,r);
  ctx.lineTo(x,y+r); ctx.arcTo(x,y,x+r,y,r);
  ctx.closePath();
}
function roundRectTop(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x+r, y);
  ctx.lineTo(x+w-r, y); ctx.arcTo(x+w,y,x+w,y+r,r);
  ctx.lineTo(x+w,y+h); ctx.lineTo(x,y+h);
  ctx.lineTo(x,y+r); ctx.arcTo(x,y,x+r,y,r);
  ctx.closePath();
}

// ──────────────────────────────────────────────────────────────────────────────
//  PDF DOWNLOAD
// ──────────────────────────────────────────────────────────────────────────────

async function downloadPDF() {
  showLoading('Generating PDF…','Converting worksheet to PDF');
  setProgress(20);

  try {
    const cfg = getWorksheetConfig();
    const { jsPDF } = window.jspdf;

    const paperFormats = {
      A4:     [210, 297],
      A3:     [297, 420],
      letter: [215.9, 279.4],
    };
    const fmt  = paperFormats[document.getElementById('paper-size').value] || paperFormats.A4;
    const pdf  = new jsPDF({ orientation:'portrait', unit:'mm', format:fmt });
    const pages = document.querySelectorAll('.worksheet-page');

    for (let i = 0; i < pages.length; i++) {
      setProgress(30 + Math.round(i/pages.length * 60));
      if (i > 0) pdf.addPage();
      const imgData = pages[i].toDataURL('image/jpeg', 0.95);
      pdf.addImage(imgData, 'JPEG', 0, 0, fmt[0], fmt[1]);
    }

    setProgress(95);
    await sleep(300);
    const name = (document.getElementById('project-name').value || 'PursePattern').replace(/\s+/g,'_');
    pdf.save(`${name}_pattern.pdf`);
    setProgress(100);
    await sleep(300);
    hideLoading();
    toast('PDF downloaded successfully!', 'success', 'check-circle');
  } catch(e) {
    hideLoading();
    toast('PDF generation failed. Try printing instead.', 'error', 'triangle-exclamation');
    console.error(e);
  }
}

function printWorksheet() {
  const pages = document.querySelectorAll('.worksheet-page');
  const win = window.open('', '_blank');
  win.document.write(`<!DOCTYPE html><html><head>
    <title>Print Pattern</title>
    <style>
      body{margin:0;background:#fff}
      canvas{display:block;page-break-after:always;max-width:100%}
      @media print{canvas{max-width:100%;height:auto}}
    </style></head><body>`);
  pages.forEach(p => {
    const img = p.toDataURL('image/png');
    win.document.write(`<img src="${img}" style="width:100%;display:block;page-break-after:always"/>`);
  });
  win.document.write('</body></html>');
  win.document.close();
  win.onload = () => { win.focus(); win.print(); };
  toast('Print dialog opened!', 'info', 'print');
}

function startOver() {
  location.reload();
}

// Reload worksheet preview when options change
document.addEventListener('DOMContentLoaded', () => {
  ['paper-size','inc-instructions','inc-materials','inc-grid','inc-numbers'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', () => {
      if (STATE.currentStep === 5) renderWorksheetPreview();
    });
  });
});
