import * as THREE from 'three';

/* =====================================================================
   الورشة المظلمة 3D — النسخة التجريبية الأولى
   ===================================================================== */

// ---------- إعدادات وحالة ----------
const settings = { sound: true, quality: 'high', sens: 1 };
const PLAYER_R = 0.3;
const WORLD = { minX: -13, maxX: 13, minZ: -16, maxZ: 14 };
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const player = {
  pos: new THREE.Vector3(0, 0, 13),
  yaw: 0, pitch: 0,
  eye: 1.65, crouch: false,
  stamina: 100,
  hp: 100, hitT: 0,
  hand: null,                       // الجسم المحمول باليد
  slots: [null, null, null, null],
  sel: -1,
};
const flags = {
  keyFound: false, drawerSearched: false, internalOpened: false,
  powered: false, storeEntered: false,
  secretFound: false, recsDone: false, panelSolved: false, endingChosen: false, diaryRead: false, drawerLocked: true, carStarted: false,
};
const state = { paused: true, rotPaused: false };
// ---- إعدادات قابلة للتغيير ----
const INSTAGRAM_URL = 'https://www.instagram.com/18M_ALE_K/';
const CAR_USER = 'مالي';
const CAR_PASS = '18M_ALE_K'; // كلمة السر = الحساب الموجود على الباركود بسياج الساحة
let keepPortrait = false, gameStarted = false;
const joy = { id: null, cx: 0, cy: 0, x: 0, y: 0 };
const keys = {};
let runHeld = false;
let currentTarget = null;

const F = new THREE.Vector3(), R = new THREE.Vector3(), U = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);


// ---------- نظام الحركة التدريجية ----------
const EASE = {
  outBack: k => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2); },
  outCubic: k => 1 - Math.pow(1 - k, 3),
  inOutCubic: k => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
};
const tweens = [];
function tween(obj, key, to, dur, ease = EASE.outCubic, onDone = null) {
  tweens.push({ obj, key, from: obj[key], to, t: 0, dur, ease, onDone });
}
function updateTweens(dt) {
  for (let i = tweens.length - 1; i >= 0; i--) {
    const tw = tweens[i];
    tw.t += dt;
    const k = Math.min(1, tw.t / tw.dur);
    tw.obj[tw.key] = tw.from + (tw.to - tw.from) * tw.ease(k);
    if (k >= 1) {
      tweens.splice(i, 1);
      if (tw.onDone) tw.onDone();
    }
  }
}

// ---------- الصوت (يبدأ بعد الضغط على ابدأ) ----------
let actx = null, master = null, noiseBuf = null;
function initAudio() {
  if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    actx = new AC();
    master = actx.createGain();
    master.gain.value = settings.sound ? 0.7 : 0;
    master.connect(actx.destination);

    noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    // صوت المطر: ضوضاء مفلترة بحلقة مستمرة
    const rain = actx.createBufferSource();
    rain.buffer = noiseBuf; rain.loop = true;
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 1400;
    const rg = actx.createGain(); rg.gain.value = 0.12;
    rain.connect(lp).connect(rg).connect(master);
    rain.start();
  } catch (e) {
    actx = null; // الصوت اختياري: اللعبة تستمر بدونه
  }
}
function sfxTone(freq, dur, type = 'sine', vol = 0.15) {
  if (!actx || !settings.sound) return;
  const t = actx.currentTime;
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master); o.start(t); o.stop(t + dur + 0.02);
}
function sfxNoise(dur, vol, freq, type = 'lowpass') {
  if (!actx || !settings.sound || !noiseBuf) return;
  const t = actx.currentTime;
  const src = actx.createBufferSource(); src.buffer = noiseBuf;
  const f = actx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
  const g = actx.createGain();
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(master);
  src.start(t, Math.random() * 0.5); src.stop(t + dur + 0.05);
}
const sfxDoor = () => sfxNoise(0.6, 0.12, 900, 'bandpass');
const sfxThud = () => sfxNoise(0.12, 0.25, 300);
const sfxWhoosh = () => sfxNoise(0.25, 0.15, 1500, 'highpass');
const sfxKnock = () => sfxNoise(0.35, 0.7, 160);
const sfxLocked = () => sfxTone(180, 0.25, 'square', 0.08);

// ---------- المحرك ----------
const canvas = document.getElementById('scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0d1828);
scene.fog = new THREE.FogExp2(0x16233a, 0.016);
const camera = new THREE.PerspectiveCamera(70, 1, 0.05, 120);
scene.add(camera);

function applyQuality() {
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, settings.quality === 'high' ? 1.5 : 1));
  renderer.shadowMap.enabled = settings.quality === 'high';
  renderer.shadowMap.type = THREE.BasicShadowMap;
  if (typeof rainGeo !== 'undefined') rainGeo.setDrawRange(0, (settings.quality === 'high' ? RAIN_N : 300) * 2);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
}
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// إضاءة عامة خافتة + قمر
scene.add(new THREE.HemisphereLight(0x6f8fc4, 0x2a2c30, 1.1));
const moon = new THREE.DirectionalLight(0xc2d4ff, 1.3);
moon.position.set(-18, 30, 12);
moon.castShadow = true;
moon.shadow.mapSize.set(1024, 1024);
Object.assign(moon.shadow.camera, { left: -22, right: 22, top: 22, bottom: -22, near: 1, far: 80 });
moon.shadow.camera.updateProjectionMatrix();
scene.add(moon);

// المصباح اليدوي: ضوء على الكاميرا + نموذج صغير في اليد
const flash = new THREE.SpotLight(0xfff3d6, 14, 34, Math.PI / 6, 0.4, 1.2);
flash.position.set(0.15, -0.1, 0);
flash.target.position.set(0, 0, -1);
camera.add(flash);
camera.add(flash.target);

// ---------- خامات مولّدة من الكود (بدون ملفات خارجية) ----------
function makeTex(base, size = 256, repeat = 1) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < size * size * 0.12; i++) {
    const x = Math.random() * size, y = Math.random() * size, s = 1 + Math.random() * 2;
    g.fillStyle = Math.random() < 0.6 ? `rgba(0,0,0,${Math.random() * 0.35})` : `rgba(255,255,255,${Math.random() * 0.12})`;
    g.fillRect(x, y, s, s);
  }
  g.lineWidth = 1;
  for (let i = 0; i < 6; i++) {
    g.strokeStyle = 'rgba(0,0,0,0.25)';
    const x = Math.random() * size, y = Math.random() * size;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + (Math.random() - 0.5) * 60, y + Math.random() * 40); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeWoodTex() {
  const size = 256, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#8a5a2b'; g.fillRect(0, 0, size, size);
  for (let x = 0; x < size; x += 32) {
    g.fillStyle = `rgba(0,0,0,${0.15 + Math.random() * 0.2})`;
    g.fillRect(x, 0, 2, size);
    for (let k = 0; k < 10; k++) {
      g.fillStyle = `rgba(255,220,160,${Math.random() * 0.08})`;
      g.fillRect(x + 4 + Math.random() * 24, Math.random() * size, 2, 40 + Math.random() * 60);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const M = {
  ground: new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeTex('#3a4452', 512, 16), roughness: 0.45, metalness: 0.1 }),
  wet:    new THREE.MeshStandardMaterial({ color: 0x1b2633, roughness: 0.05, metalness: 0.6 }),
  wall:   new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeTex('#6d7682', 512, 1), roughness: 0.9 }),
  roof:   new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.8 }),
  door:   new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeWoodTex(), roughness: 0.7 }),
  wood:   new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeWoodTex(), roughness: 0.85 }),
  metal:  new THREE.MeshStandardMaterial({ color: 0x737a84, roughness: 0.4, metalness: 0.7 }),
  gen:    new THREE.MeshStandardMaterial({ color: 0xe0a51a, roughness: 0.5, metalness: 0.5 }),
  car:    new THREE.MeshStandardMaterial({ color: 0x7a8a9c, roughness: 0.5, metalness: 0.4 }),
  blue:   new THREE.MeshStandardMaterial({ color: 0x2f74e0, roughness: 0.5, metalness: 0.4 }),
  red:    new THREE.MeshStandardMaterial({ color: 0xe03a2c, roughness: 0.5, metalness: 0.3 }),
  rubber: new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 }),
  fence:  new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeFenceTex(), roughness: 0.6, metalness: 0.5, transparent: true, alphaTest: 0.4 }),
  glass:  new THREE.MeshStandardMaterial({ color: 0x2f6b4f, roughness: 0.1, metalness: 0.1, transparent: true, opacity: 0.85 }),
  gold:   new THREE.MeshStandardMaterial({ color: 0xc9a23a, roughness: 0.3, metalness: 0.8 }),
};

// ---------- مواد الأغراض الواقعية ----------
const RM = {
  woodDark: new THREE.MeshStandardMaterial({ color: 0x4a2c16, roughness: 0.9 }),
  woodLight: new THREE.MeshStandardMaterial({ color: 0xb98a55, roughness: 0.7 }),
  paper: new THREE.MeshStandardMaterial({ color: 0xd8cbb0, roughness: 0.95 }),
  leather: new THREE.MeshStandardMaterial({ color: 0x3b2416, roughness: 0.6 }),
  steelDark: new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.35, metalness: 0.85 }),
  steel: new THREE.MeshStandardMaterial({ color: 0xb8bec8, roughness: 0.25, metalness: 0.9 }),
  label: new THREE.MeshStandardMaterial({ color: 0xe8e0c8, roughness: 0.9, side: THREE.DoubleSide }),
  redPaint: new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.45, metalness: 0.2 }),
  ribbon: new THREE.MeshStandardMaterial({ color: 0x9a1b1b, roughness: 0.8 }),
  plastic: new THREE.MeshStandardMaterial({ color: 0x1c1f24, roughness: 0.5 }),
  glassClear: new THREE.MeshStandardMaterial({ color: 0xa8e0c8, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.32, depthWrite: false }),
  glassAmber: new THREE.MeshStandardMaterial({ color: 0x8a4a14, roughness: 0.05, metalness: 0.0, transparent: true, opacity: 0.6, depthWrite: false }),
  cork: new THREE.MeshStandardMaterial({ color: 0xb08050, roughness: 0.9 }),
};
function makeStencilTex(text, bg, fg) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 256, 128);
  g.strokeStyle = fg; g.lineWidth = 6; g.strokeRect(8, 8, 240, 112);
  g.fillStyle = fg; g.font = 'bold 54px Tahoma, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 128, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- قوالب بناء ----------
const obstacles = [];      // صناديق تصادم AABB (للاعب والأجسام)
const solidMeshes = [];    // مجسمات صلبة (للرؤية والاختيار)
const extraTargets = [];   // مجسمات غير صلبة قابلة للتفاعل

function mk(geo, mat, x, y, z) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  scene.add(m);
  return m;
}
function addBox(w, h, d, mat, x, y, z, solid = true) {
  const m = mk(new THREE.BoxGeometry(w, h, d), mat, x, y + h / 2, z);
  if (solid) {
    obstacles.push({ minX: x - w / 2, maxX: x + w / 2, minY: y, maxY: y + h, minZ: z - d / 2, maxZ: z + d / 2 });
    solidMeshes.push(m);
  }
  return m;
}
function addBarrel(x, z, mat) {
  const pts = [];
  for (let i = 0; i <= 12; i++) { const t = i / 12; pts.push(new THREE.Vector2(0.4 + Math.sin(t * Math.PI) * 0.07, t)); }
  const m = mk(new THREE.LatheGeometry(pts, 28), mat, x, 0, z);
  obstacles.push({ minX: x - 0.42, maxX: x + 0.42, minY: 0, maxY: 1, minZ: z - 0.42, maxZ: z + 0.42 });
  solidMeshes.push(m);
  return m;
}
function addTires(x, z, count) {
  for (let i = 0; i < count; i++) {
    const t = makeTire();
    t.position.set(x, 0.16 + i * 0.32, z);
    t.rotation.y = i * 0.7;
    scene.add(t);
  }
  obstacles.push({ minX: x - 0.6, maxX: x + 0.6, minY: 0, maxY: count * 0.32, minZ: z - 0.6, maxZ: z + 0.6 });
}

// ---------- الأرض ----------
const ground = mk(new THREE.PlaneGeometry(60, 60), M.ground, 0, 0, -2);
ground.rotation.x = -Math.PI / 2; ground.position.set(0, 0, -2); ground.castShadow = false;
for (const [x, z, r] of [[-3, 6, 2.2], [4, -1, 1.6], [-9, -8, 1.8], [8, 8, 2.5], [-1, -14, 1.2]]) {
  const p = new THREE.Mesh(new THREE.CircleGeometry(r, 24), M.wet);
  p.rotation.x = -Math.PI / 2; p.position.set(x, 0.01, z); scene.add(p);
}

// ---------- الساحة والسياج ----------
addBox(0.1, 1.8, 32, M.fence, -13.5, 0, -1);
addBox(0.1, 1.8, 32, M.fence, 13.5, 0, -1);
addBox(27, 1.8, 0.1, M.fence, 0, 0, 14.5);
addBox(27, 1.8, 0.1, M.fence, 0, 0, -16.5);

// سيارة قديمة (نموذج تفصيلي)
const carObj = makeCar(-8, -4);
scene.add(carObj);
solidMeshes.push(...tagGroup(carObj, { type: 'car' }));
obstacles.push({ minX: -9.05, maxX: -6.95, minY: 0.25, maxY: 1.25, minZ: -6.2, maxZ: -1.8 });

// براميل وإطارات
addBarrel(4, 5, M.blue);
addBarrel(5.2, 4.2, M.red);
addBarrel(-4, 3, M.blue);
addBarrel(-5.6, -2.5, M.red);
addTires(7, -4, 2);
addTires(-10.5, 9, 3);

// ---------- مبنى الورشة ----------
// جدار خلفي وجانبي
addBox(5.1, 3.2, 0.3, M.wall, -3.75, 0, -12.15);
addBox(5.1, 3.2, 0.3, M.wall, 3.75, 0, -12.15);
addBox(2.4, 0.6, 0.3, M.wall, 0, 2.6, -12.15, false);
addBox(0.3, 3.2, 10.3, M.wall, -6.15, 0, -7);
addBox(0.3, 3.2, 10.3, M.wall, 6.15, 0, -7);
// الجدار الأمامي بفتحة الباب (-1.2 .. 1.2)
addBox(5.1, 3.2, 0.3, M.wall, -3.75, 0, -2.15);
addBox(5.1, 3.2, 0.3, M.wall, 3.75, 0, -2.15);
addBox(2.4, 0.6, 0.3, M.wall, 0, 2.6, -2.15, false);
// الجدار الداخلي بفتحة الباب الداخلي
addBox(5.1, 3.2, 0.3, M.wall, -3.75, 0, -7);
addBox(5.1, 3.2, 0.3, M.wall, 3.75, 0, -7);
addBox(2.4, 0.6, 0.3, M.wall, 0, 2.6, -7, false);
// السقف
addBox(12.6, 0.25, 10.3, M.roof, 0, 3.2, -7, false);

// ---------- الأبواب ----------
const doors = [];
function makeDoor(hx, hz, locked, mat = M.door) {
  const pivot = new THREE.Group();
  pivot.position.set(hx, 0, hz);
  scene.add(pivot);
  const panel = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.6, 0.12), mat);
  panel.position.set(1.2, 1.3, 0);
  panel.castShadow = true; panel.receiveShadow = true;
  pivot.add(panel);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 14, 10), RM.steel);
  knob.position.set(0.9, 0, 0.09);
  panel.add(knob);
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.3, 0.02), RM.steelDark);
  plate.position.set(0.9, 0, 0.07);
  panel.add(plate);
  for (const hy of [-0.9, 0.9]) {
    const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 10), RM.steelDark);
    hinge.position.set(-1.2, hy, 0.07);
    panel.add(hinge);
  }
  // ألواح خشب عمودية على الباب
  for (const px of [-0.8, -0.2, 0.4]) {
    const plank = new THREE.Mesh(new THREE.BoxGeometry(0.02, 2.5, 0.01), RM.woodDark);
    plank.position.set(px, 0, 0.065);
    panel.add(plank);
  }
  const obs = { minX: hx, maxX: hx + 2.4, minY: 0, maxY: 2.6, minZ: hz - 0.12, maxZ: hz + 0.12 };
  obstacles.push(obs);
  solidMeshes.push(panel);
  const d = { pivot, obs, open: false, locked, angle: 0, ia: null };
  d.ia = { type: 'door', ref: d };
  panel.userData.ia = d.ia;
  doors.push(d);
  return d;
}
const frontDoor = makeDoor(-1.2, -2.15, false);
const internalDoor = makeDoor(-1.2, -7, true);
addDoorFrame(-1.2, -2.15);
addDoorFrame(-1.2, -7);

function setDoor(d, open) {
  d.open = open;
  if (open) {
    const i = obstacles.indexOf(d.obs);
    if (i >= 0) obstacles.splice(i, 1);
    if (d === internalDoor) flags.internalOpened = true;
  } else if (obstacles.indexOf(d.obs) < 0) {
    obstacles.push(d.obs);
  }
  sfxDoor();
  tween(d, 'angle', open ? -Math.PI / 2 : 0, open ? 0.9 : 0.6, open ? EASE.outBack : EASE.outCubic,
    () => { if (!open) sfxThud(); });
}
function updateDoors(dt) {
  for (const d of doors) {
    d.shakeT = Math.max(0, (d.shakeT || 0) - dt);
    const shake = d.shakeT > 0 ? Math.sin(performance.now() * 0.09) * 0.06 * (d.shakeT / 0.4) : 0;
    d.pivot.rotation.y = d.angle + shake;
  }
}

// ---------- الداخل: طاولة، درج، مولّدة، رفوف ----------
// طاولة الصيانة
addBox(3, 0.9, 0.9, M.wood, -4, 0, -4);
// الدرج (غير صلب، قابل للتفاعل)
const drawerMesh = addBox(0.9, 0.22, 0.06, M.metal, -4, 0.55, -3.52, false);
{
  const dHandle = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.025, 0.03), RM.steel);
  dHandle.position.set(0, 0.02, 0.045);
  drawerMesh.add(dHandle);
  for (const kx of [-0.36, 0.36]) {
    const dScrew = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10), RM.steelDark);
    dScrew.rotation.x = Math.PI / 2; dScrew.position.set(kx, 0, 0.035);
    drawerMesh.add(dScrew);
  }
}
drawerMesh.userData.ia = { type: 'drawer' };
extraTargets.push(drawerMesh);
// رف الحائط
addBox(0.3, 1.4, 2.0, M.wood, -5.75, 0, -4.5, false);
// المولّدة
// الرف الخشبي الذي تُوجد عليه القطعة
addBox(0.6, 1.0, 2.4, M.wood, 5.6, 0, -4.5);

// غرفة التخزين: صناديق مكدّسة، رف معدني بأغراض، براميل
function addCrateSolid(x, y, z) {
  const c = makeCrate();
  c.position.set(x, y + 0.275, z);
  scene.add(c);
  obstacles.push({ minX: x - 0.275, maxX: x + 0.275, minY: y, maxY: y + 0.55, minZ: z - 0.275, maxZ: z + 0.275 });
}
addCrateSolid(3.2, 0, -10.0);
addCrateSolid(3.85, 0, -10.5);
addCrateSolid(3.2, 0.55, -10.0);
const storeRack = makeShelfRack(5.45, -9.2);
storeRack.rotation.y = Math.PI / 2;
scene.add(storeRack);
obstacles.push({ minX: 5.14, maxX: 5.76, minY: 0, maxY: 2, minZ: -9.7, maxZ: -8.7 });
addBarrel(-3.0, -11.3, M.red);
addBarrel(-2.2, -11.6, M.blue);


// صناديق مكدّسة في الساحة
addBox(1, 1, 1, M.wood, -11, 0, -8);
addBox(1, 1, 1, M.wood, -10, 0, -8.2);
addBox(1, 1, 1, M.wood, -10.5, 1, -8.1);
// علبة أدوات حمراء على الطاولة، ولوحة أدوات على الحائط
addBox(0.6, 0.3, 0.35, M.red, -4.6, 0.9, -4.1, false);
addBox(1.2, 1.0, 0.05, M.metal, -2.5, 1.2, -6.82, false);


// ---------- الممر السري: خزانة تُدفع تكشف باباً في الجدار الخلفي ----------
const stoneMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeStoneTex(), roughness: 0.95 });
const secretDoor = makeDoor(-1.2, -12.15, true, stoneMat);
secretDoor.lockMsg = 'جدار صلب هنا... ربما تخفي الخزانة شيئاً';
// الحجرة الخفية خلف الباب
addBox(0.3, 3.2, 3.2, stoneMat, -1.35, 0, -13.9);
addBox(0.3, 3.2, 3.2, stoneMat, 1.35, 0, -13.9);
addBox(3, 3.2, 0.3, stoneMat, 0, 0, -15.5);
addBox(3, 0.25, 3.5, M.roof, 0, 3.2, -13.9, false);
obstacles.push({ minX: -0.4, maxX: 0.4, minY: 0, maxY: 0.8, minZ: -14.45, maxZ: -13.95 });
scene.add(makeOldTable(0, -14.2));
const recObj = makeRecorder(0, 0.85, -14.2);
scene.add(recObj);
extraTargets.push(...tagGroup(recObj, { type: 'rec' }));

// ديكور الحجرة الخفية: أرضية حجرية، لوحة قارب، شمعة مرتجفة، وأشرطة قديمة
const hiddenFloor = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 3.3), stoneMat);
hiddenFloor.rotation.x = -Math.PI / 2;
hiddenFloor.position.set(0, 0.01, -13.9);
hiddenFloor.receiveShadow = true;
scene.add(hiddenFloor);

const boatCanvas = document.createElement('canvas'); boatCanvas.width = 256; boatCanvas.height = 192;
const bg = boatCanvas.getContext('2d');
bg.fillStyle = '#2b3d52'; bg.fillRect(0, 0, 256, 192);
bg.fillStyle = '#1d4e6b'; bg.fillRect(0, 110, 256, 82);
bg.fillStyle = '#6b4a2b'; bg.beginPath(); bg.moveTo(80, 110); bg.lineTo(176, 110); bg.lineTo(160, 130); bg.lineTo(96, 130); bg.closePath(); bg.fill();
bg.fillStyle = '#e8dcc0'; bg.beginPath(); bg.arc(200, 40, 16, 0, Math.PI * 2); bg.fill();
bg.fillStyle = '#e8c9a0'; bg.beginPath(); bg.arc(128, 88, 8, 0, Math.PI * 2); bg.fill();
bg.fillStyle = '#c96a4a'; bg.fillRect(122, 96, 12, 20);
const boatTex = new THREE.CanvasTexture(boatCanvas);
boatTex.colorSpace = THREE.SRGBColorSpace;
const paintingGroup = new THREE.Group();
paintingGroup.position.set(1.16, 2.0, -13.4);
paintingGroup.rotation.y = -Math.PI / 2;
scene.add(paintingGroup);
gm(new THREE.BoxGeometry(0.7, 0.55, 0.04), RM.woodDark, 0, 0, 0, paintingGroup);
const painting = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.45), new THREE.MeshStandardMaterial({ map: boatTex, roughness: 0.8 }));
painting.position.set(0, 0, 0.021);
paintingGroup.add(painting);

const candleGroup = new THREE.Group();
candleGroup.position.set(0.25, 0.8, -14.05);
scene.add(candleGroup);
gm(new THREE.CylinderGeometry(0.06, 0.07, 0.02, 20), RM.steelDark, 0, 0.01, 0, candleGroup);
gm(new THREE.TorusGeometry(0.055, 0.006, 8, 20), RM.steel, 0, 0.02, 0, candleGroup).rotation.x = Math.PI / 2;
const wax = new THREE.MeshStandardMaterial({ color: 0xf1e6c8, roughness: 0.7 });
gm(new THREE.CylinderGeometry(0.022, 0.024, 0.13, 18), wax, 0, 0.085, 0, candleGroup);
gm(new THREE.CylinderGeometry(0.024, 0.024, 0.01, 18), wax, 0, 0.15, 0, candleGroup);
for (const [dx, dz, dy] of [[0.024, 0.0, 0.11], [-0.01, 0.022, 0.07]]) {
  gm(new THREE.CylinderGeometry(0.004, 0.004, 0.04, 8), wax, dx, dy, dz, candleGroup);
}
gm(new THREE.CylinderGeometry(0.002, 0.002, 0.02, 6), RM.plastic, 0, 0.165, 0, candleGroup);
const flameMat = new THREE.MeshStandardMaterial({ color: 0xffd28a, emissive: 0xff9a3a, emissiveIntensity: 2 });
const flame = new THREE.Mesh(new THREE.SphereGeometry(0.012, 10, 8), flameMat);
flame.position.set(0, 0.18, 0);
flame.scale.set(1, 2.2, 1);
candleGroup.add(flame);
const glow = new THREE.Mesh(new THREE.SphereGeometry(0.05, 14, 10), new THREE.MeshBasicMaterial({ color: 0xffa633, transparent: true, opacity: 0.12, depthWrite: false }));
glow.position.set(0, 0.18, 0);
candleGroup.add(glow);
const candleLight = new THREE.PointLight(0xffa64d, 1.2, 3, 2);
candleLight.position.set(0.25, 1.1, -14.05);
scene.add(candleLight);

const cassA = makeCassette(0x1f2937, 'ليلى ١'); cassA.position.set(-0.27, 0.8, -14.3); cassA.rotation.y = 0.15; scene.add(cassA);
const cassB = makeCassette(0x7c2d12, 'ليلى ٢'); cassB.position.set(-0.27, 0.812, -14.3); cassB.rotation.y = -0.1; scene.add(cassB);
const cassC = makeCassette(0x14532d, 'الفيضان'); cassC.position.set(-0.27, 0.824, -14.3); cassC.rotation.y = 0.35; scene.add(cassC);
const paperTexA = makePaperTex(['ليلى، الليلة الرابعة', 'المولّدة تبتلع الوقت', 'لا أستطيع إخراجها']);
const paperTexB = makePaperTex(['الظل يكبر كلما', 'أطعمته ضوءاً', 'سامحني']);
const paperMats = [paperTexA, paperTexB].map(t => new THREE.MeshStandardMaterial({ map: t, roughness: 0.95, side: THREE.DoubleSide }));
const pA = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.28), paperMats[0]);
pA.rotation.x = -Math.PI / 2; pA.rotation.z = 0.2; pA.position.set(-0.08, 0.805, -14.12); scene.add(pA);
const pB = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.28), paperMats[1]);
pB.rotation.x = -Math.PI / 2; pB.rotation.z = -0.35; pB.position.set(-0.1, 0.809, -14.1); scene.add(pB);
const pen = gm(new THREE.CylinderGeometry(0.005, 0.005, 0.14, 8), RM.plastic, -0.02, 0.815, -13.98, scene);
pen.rotation.set(0, 0.5, Math.PI / 2);
// الخزانة المعدنية (تُدفع جانباً)
const cabObs = { minX: -4.95, maxX: -4.05, minY: 0, maxY: 1.6, minZ: -10.9, maxZ: -10.3 };
obstacles.push(cabObs);
const cabMesh = makeCabinet(-4.5, -10.6);
scene.add(cabMesh);
solidMeshes.push(...tagGroup(cabMesh, { type: 'cab' }));
const RECORDINGS = [
  'صوت سليم: إذا سمعت هذا فقد وصلت. كل شيء في هذه الورشة مرتبط ببعضه: ما تفتحه يفتح ما بعده.',
  'صوت سليم: المولّدة لا تشتغل بدون قطعتها من الرف، والقطعة لا تكفي بدون وقود. الوقود في الساحة الغربية.',
  'صوت سليم: اللوحة لا تستجيب إلا لكهرباء كاملة، وبعد أن تسمع كل ما أقوله. أنا لم أشرح لها شيئاً أبداً... كانت تفهم الأشياء وحدها.',
];
let recIdx = 0;


// ---------- الحوار والقصة ----------
const scenes = [];
let activeScene = null;
function showDialog(lines, onDone) {
  scenes.push({ lines: lines.slice(), onDone });
  if (!activeScene) startNextScene();
}
function startNextScene() {
  activeScene = scenes.shift() || null;
  if (!activeScene) return;
  state.paused = true;
  el('dialog').classList.remove('hidden');
  renderLine();
}
function renderLine() {
  const line = activeScene.lines[0];
  el('dlgName').textContent = line.who || '';
  el('dlgText').textContent = line.text;
  const box = el('dlgChoices');
  box.innerHTML = '';
  el('dlgNext').classList.toggle('hidden', !!line.choices);
  if (line.choices) {
    for (const c of line.choices) {
      const b = document.createElement('button');
      b.className = 'ctl big-btn';
      b.textContent = c.label;
      b.addEventListener('click', () => {
        scenes.length = 0; activeScene = null;
        el('dialog').classList.add('hidden');
        box.innerHTML = '';
        c.fn();
      });
      box.appendChild(b);
    }
  }
}
function nextLine() {
  activeScene.lines.shift();
  if (activeScene.lines.length) { renderLine(); return; }
  const cb = activeScene.onDone;
  activeScene = null;
  if (scenes.length) startNextScene();
  else { el('dialog').classList.add('hidden'); state.paused = false; }
  if (cb) cb();
}
document.getElementById('dlgNext').addEventListener('click', nextLine);

function openIgnition() {
  if (flags.carStarted) { toast('السيارة تعمل بالفعل'); return; }
  if (!flags.panelSolved) { sfxLocked(); toast('السيارة لا تستجيب بعد. أكمل ما في الورشة أولاً'); return; }
  state.paused = true;
  document.getElementById('igMsg').textContent = '';
  document.getElementById('igUser').value = ''; document.getElementById('igPass').value = '';
  document.getElementById('ignition').classList.remove('hidden');
}
function closeIgnition() {
  document.getElementById('ignition').classList.add('hidden');
  state.paused = !!activeScene;
}
document.getElementById('igCancel').addEventListener('click', closeIgnition);
document.getElementById('igGo').addEventListener('click', () => {
  if (document.getElementById('igUser').value.trim() === CAR_USER && document.getElementById('igPass').value.trim().toLowerCase() === CAR_PASS.toLowerCase()) {
    flags.carStarted = true;
    sfxTone(120, 0.5, 'sawtooth', 0.08);
    closeIgnition();
    showDialog([
      { who: 'أنت', text: 'المحرك يسعل، ثم يدور. الأضواء الأمامية تشق الضباب والمطر فوق الساحة.' },
      { who: 'أنت', text: 'الطريق مفتوح أمامك. لكن سليم ينتظر في الغرفة الأخيرة، وأنت لم تكلّمه بعد.', choices: [
        { label: 'اركب واطلع من الورشة', fn: endingRoad },
        { label: 'ارجع وكلّم سليم', fn: () => toast('سليم ينتظرك في الغرفة الأخيرة') },
      ] },
    ]);
  } else {
    sfxLocked();
    document.getElementById('igMsg').textContent = 'اسم المستخدم أو كلمة السر غلط';
  }
});
function endingRoad() {
  flags.endingChosen = true;
  showEnding('النهاية: الطريق', 'أدرت المحرك وخرجت من بوابة الساحة، والمطر يضرب الزجاج. في المرآة الخلفية ظل طويل يقف عند باب الورشة... ثم يختفي. بعد أيام وصلتك رسالة بلا مرسل: صورة طفلة تقف على ضفة نهر، وخلفها سطر واحد: "شكراً لأنك خرجت".');
}

function showEnding(title, text) {
  scenes.length = 0; activeScene = null;
  el('dialog').classList.add('hidden');
  el('endTitle').textContent = title;
  el('endText').textContent = text;
  el('ending').classList.remove('hidden');
  state.paused = true;
}
document.getElementById('btnRestart').addEventListener('click', () => location.reload());

const INTRO = [
  { who: 'أنت', text: 'وصلتني رسالة من سليم الحداد بعد عشرين عاماً من الصمت: "تعال إلى الورشة. لا تأتِ بالكهرباء."' },
  { who: 'أنت', text: 'سليم كان أمهر ميكانيكي في المدينة. ثم ذات ليلة فاض النهر، وأخذ معه ابنته ليلى، وأغلق سليم ورشته.' },
  { who: 'أنت', text: 'الورشة مغلقة منذ ذلك اليوم. الساحة مظلمة، والمطر لا يتوقف، وشيء ما يتحرك بين البراميل.' },
  { who: 'أنت', text: 'ابحث عن مفتاح الباب أولاً... ثم ادخل.' },
];
const MISSION_STORY = {
  0: [{ who: 'ملاحظة', text: 'ورقة صغيرة مطوية داخل الدرج، بخط سليم: "لا تفتح الباب الداخلي وحدك. الظل يسمع الأبواب."' }],
  1: [{ who: 'أنت', text: 'خلف الباب الداخلي غرفة التخزين. في الهواء رائحة زيت محروق ومطر قديم.' }],
  2: [
    { who: 'أنت', text: 'صورة مهترئة مخبأة خلف الخزانة: طفلة تبتسم بجانب قارب صغير، وعلى ظهرها: "ليلى — ٢٠٠٦".' },
    { who: 'أنت', text: 'الفيضان أخذها في تلك الليلة. ومنذ ذلك اليوم لم تُغلق هذه الورشة أبداً.' },
  ],
  3: [{ who: 'أنت', text: 'انتهت التسجيلات. الصمت في الحجرة الخفية ثقيل، وكأن شيئاً ينتظر أن يُشغَّل.' }],
  4: [{ who: 'أنت', text: 'أضاءت المصابيح فجأة... ومن الغرفة الخلفية سُمعت طرقات بطيئة، كأن أحداً يعدّ.' }],
  5: [{ who: 'أنت', text: 'الصفحات تتحدث عن إيقاع الطرق على الباب الأخير. وكأن الورشة كلها مصممة لتُفتح بتسلسل واحد.' }],
  6: [
    { who: 'أنت', text: 'اللوحة تعمل. صوت باب ثقيل يُفتح في الزاوية الشرقية من الساحة.' },
    { who: 'أنت', text: 'ومن بعيد، صوت محرك سيارة قديمة يحاول أن يدور... كأن أحداً ينتظر منذ عشرين عاماً أن يُشغَّل.' },
  ],
  7: [{ who: 'أنت', text: 'السيارة دارت أخيراً. كل شيء في هذه الورشة كان يقودك إلى هنا... إلى الغرفة الأخيرة.' }],
};


// ---------- الغرفة الأخيرة: لوحة كهرباء + باب + سليم ----------
const finalDoor = makeDoor(9.0, -12.15, true, M.door);
finalDoor.lockMsg = 'الباب لا يتحرك. يبدو أنه مرتبط بلوحة في الحجرة الخفية';
addBox(0.3, 3.2, 3.6, M.wall, 7.85, 0, -13.7);
addBox(0.3, 3.2, 3.6, M.wall, 12.15, 0, -13.7);
addBox(4.6, 3.2, 0.3, M.wall, 10, 0, -15.5);
addBox(1.3, 3.2, 0.3, M.wall, 8.35, 0, -12.15);
addBox(0.9, 3.2, 0.3, M.wall, 11.85, 0, -12.15);
addBox(2.4, 0.6, 0.3, M.wall, 10.2, 2.6, -12.15, false);
addBox(4.6, 0.25, 3.6, M.roof, 10, 3.2, -13.7, false);

// سليم: واقف بمصباح، يُكلَّم
const salimBody = addBox(0.5, 1.8, 0.5, M.car, 10.5, 0, -14);
salimBody.userData.ia = { type: 'npc' };
const salimHead = mk(new THREE.SphereGeometry(0.17, 12, 10), new THREE.MeshStandardMaterial({ color: 0xc08a66, roughness: 0.8 }), 10.5, 1.95, -14);
salimHead.userData.ia = { type: 'npc' };
extraTargets.push(salimHead);
const salimLamp = new THREE.PointLight(0xffc27a, 3, 6, 1.5);
salimLamp.position.set(10.5, 1.9, -13.6);
scene.add(salimLamp);

// لوحة الكهرباء: ثلاثة مفاتيح، الحل: تشغيل، إطفاء، تشغيل
const swState = [false, false, false, false, false];
const swTarget = [true, false, true, false, true];   // الأرقام الفردية تشتعل فقط
const swMats = [];
addBox(1.5, 0.8, 0.05, M.metal, 0, 1.1, -15.32, false);
for (const bx of [-0.68, 0.68]) for (const by of [0.95, 1.25, 1.75]) {
  const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.016, 10), RM.steel);
  bolt.rotation.x = Math.PI / 2; bolt.position.set(bx, by, -15.29);
  scene.add(bolt);
}
for (let i = 0; i < 5; i++) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.4, metalness: 0.5 });
  swMats.push(mat);
  const sw = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.34, 0.12), mat);
  sw.position.set(-0.56 + i * 0.28, 1.5, -15.27);
  sw.userData.ia = { type: 'sw', idx: i };
  scene.add(sw);
  extraTargets.push(sw);
}
function toggleSwitch(i) {
  if (!flags.powered) { toast('اللوحة ميتة... المولّدة مطفأة'); sfxLocked(); return; }
  if (flags.panelSolved) { toast('اللوحة مفتوحة بالفعل'); return; }
  if (!flags.recsDone) { sfxLocked(); toast('اللوحة لا تستجيب بعد. هناك كلام لم تسمعه كله'); return; }
  if (!flags.diaryRead) { sfxLocked(); toast('اللوحة لا تستجيب بعد. لم تفهم بعد ما كانت تريده ليلى'); return; }
  swState[i] = !swState[i];
  swMats[i].color.set(swState[i] ? 0x22c55e : 0x4b5563);
  sfxTone(swState[i] ? 620 : 380, 0.08, 'square', 0.05);
  if (swState.every((v, k) => v === swTarget[k])) {
    flags.panelSolved = true;
    finalDoor.locked = false;
    toast('اللوحة تعمل! انفتح باب في الزاوية الشرقية');
  }
}
function readDiary() {
  flags.diaryRead = true;
  showDialog([
    { who: 'مذكرات سليم — صفحة ١', text: 'ليلى كانت تحب صوت المطر على السقف. سأصلح الكهرباء وأعيد ذلك الصوت إلى البيت.' },
    { who: 'مذكرات سليم — صفحة ٢', text: 'المولّدة تبتلع الوقت كل ليلة. والظل يكبر كلما أطعمته ضوءاً.' },
    { who: 'مذكرات سليم — صفحة ٣', text: 'إذا قرأ أحد هذه الصفحات، أرجوه: لا تشغّل المولّدة بعد الآن.' },
    { who: 'مذكرات سليم — صفحة ٤', text: 'ليلى ما زالت تطرق الباب الأخير كل ليلة، بالإيقاع الذي كانت تعلّمني إياه. أتمنى لو أستطيع أن أقول لها إنني آسف.' },
  ]);
}
function talkSalim() {
  const ready = flags.recsDone && flags.diaryRead;
  const options = [
    { label: 'أطفئ المولّدة وأتركه يرحل', fn: endingPeace },
    { label: 'أبقِ المولّدة تعمل وأتبع الظل', fn: endingTaken },
  ];
  if (ready) options.push({ label: 'أخبره أنك قرأت الصفحات، وساعده على الخروج من الظل', fn: endingTrue });
  showDialog([
    { who: 'سليم', text: 'جئت... كنت أعرف أن الظل سيقودك إليّ.' },
    { who: 'سليم', text: 'ابنتي ليلى ضاعت في الفيضان قبل عشرين عاماً. ظننت أن الكهرباء تستطيع أن تعيد ما أخذه النهر.' },
    { who: 'سليم', text: 'الظل ليس وحشاً. إنه ما بقي منها فيّ... وأنا كنت أغذّيه بالمولّدة كل ليلة.' },
    { who: 'سليم', text: 'القرار لك.', choices: options },
  ]);
}
function endingPeace() {
  flags.powered = false;
  flags.endingChosen = true;
  showEnding('النهاية: الهدوء', 'أطفأت المولّدة. انطفأ الظل مع آخر صوت للمحرك، وبقيت الورشة صامتة. خرجت قبل الفجر ومعك صورة ليلى، ومذكرات لم يعد أحد يحتاجها.');
}
function endingTaken() {
  flags.endingChosen = true;
  showEnding('النهاية: الظل', 'بقيت المولّدة تعمل. الضوء يكفي لترى كل شيء... إلا وجهك في المرآة. في الليل تسمع خطوات تعود إلى الساحة، وتعرف أنها خطواتك أنت، وأنت واقف في مكانك.');
}
function endingTrue() {
  flags.powered = false;
  flags.endingChosen = true;
  showEnding('النهاية الحقيقية: الذاكرة', 'قلت لسليم ما قرأته. بكى، ثم أطفأ المولّدة بيده. الظل لم يهجم؛ تراجع نحو الباب الأخير وذاب مع ضوء الفجر. على الطاولة بقيت المذكرات، وفي آخر صفحة سطر جديد بخط يشبه خط ليلى: "شكراً لأنك سمعت."');
}

// ---------- الإضاءة الداخلية (تتقطع) ----------
const lamps = [];
function addLamp(x, y, z) {
  const swing = new THREE.Group();
  swing.position.set(x, 3.2, z);
  scene.add(swing);
  const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.01, 0.3, 6), M.rubber);
  cord.position.y = -0.15; swing.add(cord);
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.2, 0.18, 32, 1, true), M.metal);
  shade.position.y = -0.39; swing.add(shade);
  const mat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xffb050, emissiveIntensity: 0 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 24, 16), mat);
  bulb.position.y = -0.34; swing.add(bulb);
  const light = new THREE.PointLight(0xffb868, 0, 9, 1.5);
  light.position.y = -0.45; swing.add(light);
  lamps.push({ light, mat, timer: 0, on: false, target: 0, swing, phase: Math.random() * 6.28 });
}
addLamp(-3, 2.9, -4.5);
addLamp(2.5, 2.9, -4.5);
addLamp(0, 2.9, -9.5);

function updateLights(dt) {
  for (const L of lamps) {
    if (flags.powered) {
      L.target = 6;
    } else {
      L.timer -= dt;
      if (L.timer <= 0) { L.on = Math.random() < 0.3; L.timer = 0.05 + Math.random() * 0.6; }
      L.target = L.on ? 1.2 : 0;
    }
    L.light.intensity += (L.target - L.light.intensity) * Math.min(1, dt * 14);
    L.mat.emissiveIntensity = L.light.intensity * 0.3;
    L.swing.rotation.z = Math.sin(performance.now() * 0.0012 + L.phase) * 0.06;
  }
  if (typeof genLampMat !== 'undefined') {
    genLampMat.emissive.set(flags.powered ? 0x22ff66 : 0xff2a2a);
    genLampMat.emissiveIntensity = flags.powered ? 1.5 : 0.6;
  }
}

// ---------- الأغراض القابلة للالتقاط (مخزون) ----------
const pickups = [];
function addPickup(id, name, obj) {
  scene.add(obj);
  const ia = { type: 'pick', ref: null };
  const meshes = [];
  obj.traverse(c => { if (c.isMesh) { c.userData.ia = ia; meshes.push(c); } });
  const p = { id, name, mesh: obj, meshes, ia };
  ia.ref = p;
  pickups.push(p);
  return p;
}
const ICON = {
  key: '<circle cx="13" cy="20" r="7" fill="none" stroke="#facc15" stroke-width="4"/><path d="M20 20H36M30 20V27M25 20V25" stroke="#facc15" stroke-width="4" fill="none"/>',
  fuel: '<rect x="10" y="10" width="20" height="24" rx="3" fill="#dc2626"/><rect x="15" y="4" width="10" height="6" fill="#9ca3af"/>',
  part: '<circle cx="20" cy="20" r="11" fill="none" stroke="#cbd5e1" stroke-width="6" stroke-dasharray="4 3"/><circle cx="20" cy="20" r="5" fill="#94a3b8"/>',
  hammer: '<rect x="18" y="12" width="4" height="25" fill="#a16207"/><rect x="9" y="5" width="22" height="9" fill="#94a3b8"/>',
  bottle: '<rect x="16" y="5" width="8" height="7" fill="#d1d5db"/><path d="M14 12h12v22a4 4 0 0 1-12 0z" fill="#4ade80" opacity=".75"/>',
  crate: '<rect x="8" y="8" width="24" height="24" fill="#a16207" stroke="#451a03" stroke-width="2"/><path d="M8 8L32 32M32 8L8 32" stroke="#451a03" stroke-width="2"/>',
  can: '<rect x="11" y="8" width="18" height="26" rx="3" fill="#dc2626"/><rect x="11" y="8" width="18" height="4" fill="#cbd5e1"/>',
  def: '<rect x="10" y="10" width="20" height="20" fill="#64748b"/>',
};
const BODY_ICON = { 'مطرقة': 'hammer', 'زجاجة': 'bottle', 'صندوق': 'crate', 'علبة معدنية': 'can' };
let slotsKey = '';
function renderSlots() {
  const key = player.slots.map(it => it ? it.id + it.name : '-').join('|') + '#' + player.sel;
  if (key === slotsKey) return;
  slotsKey = key;
  for (let i = 0; i < 4; i++) {
    const node = el('sl' + i);
    const it = player.slots[i];
    node.classList.toggle('sel', i === player.sel);
    if (!it) { node.innerHTML = '<span class="lbl">فارغة</span>'; continue; }
    node.innerHTML = '<div class="ico"><svg viewBox="0 0 40 40">' + (ICON[it.icon] || ICON.def) + '</svg></div><span class="cnt">' + it.name + '</span>';
  }
}
function putInSlot(item) {
  const i = player.slots.indexOf(null);
  if (i < 0) return -1;
  player.slots[i] = item;
  renderSlots();
  return i;
}
function countItem(id) { return player.slots.filter(it => it && it.id === id).length; }
function takeItem(id) {
  const i = player.slots.findIndex(it => it && it.id === id);
  if (i < 0) return false;
  player.slots[i] = null;
  renderSlots();
  return true;
}
function unequipHand() {
  if (player.hand) player.hand.group.visible = false;
  player.hand = null;
  player.sel = -1;
}
function selectSlot(i) {
  const it = player.slots[i];
  if (!it) { toast('الخانة فارغة'); return; }
  if (player.sel === i) return;
  unequipHand();
  player.sel = i;
  if (it.ref) { player.hand = it.ref; it.ref.group.visible = true; it.ref.held = true; }
  renderSlots();
}
function releaseHand() {
  const h = player.hand;
  if (!h) return null;
  player.slots[player.sel] = null;
  player.hand = null;
  player.sel = -1;
  h.group.visible = true;
  h.held = false;
  h.vel.set(0, 0, 0);
  renderSlots();
  return h;
}
function pickPickup(p) {
  const idx = putInSlot({ id: p.id, name: p.name, icon: p.id });
  if (idx < 0) { sfxLocked(); toast('الحقيبة ممتلئة. ارمِ أو أسقط شيئاً أولاً'); return; }
  scene.remove(p.mesh);
  pickups.splice(pickups.indexOf(p), 1);
  if (p.id === 'key') flags.keyFound = true;
  sfxTone(720, 0.12, 'triangle');
  toast('التقطت ' + p.name + ' ووضعته في الخانة ' + (idx + 1));
}

// وقود في الساحة
addPickup('fuel', 'وقود', makeFuelCan(-9, 0, 5));
// قطعة مولّدة على الرف
addPickup('part', 'قطعة مولّدة', makeGear(5.6, 1.08, -4.5));

function spawnKeyInDrawer() {
  return addPickup('key', 'مفتاح', makeKey(-4.1, 0.92, -3.8));
}
const DRAWER_Z = -3.52;
function searchDrawer() {
  if (flags.drawerLocked) {
    if (player.hand && player.hand.name === 'مطرقة') {
      flags.drawerLocked = false;
      sfxKnock();
      d_shake();
      toast('كسرت القفل بالمطرقة');
    } else {
      sfxLocked();
      toast('الدرج مقفل بقفل صغير. تحتاج شيئاً ثقيلاً لكسره');
      return;
    }
  }
  flags.drawerOpen = !flags.drawerOpen;
  sfxNoise(0.25, 0.3, 700, 'bandpass');
  tween(drawerMesh.position, 'z', DRAWER_Z + (flags.drawerOpen ? 0.32 : 0), 0.6, EASE.outCubic);
  if (!flags.drawerOpen) { toast('أغلقت الدرج'); return; }
  if (flags.drawerSearched) { toast('الدرج فارغ الآن'); return; }
  flags.drawerSearched = true;
  setTimeout(() => {
    const key = spawnKeyInDrawer();
    key.mesh.position.set(-4.1, 0.55, -3.7);
    tween(key.mesh.position, 'y', 0.92, 0.55, EASE.outBack);
    toast('وجدت مفتاحاً داخل الدرج!');
    sfxTone(960, 0.15, 'triangle');
  }, 350);
}
function d_shake() { /* اهتزاز بسيط للدرج عند الكسر */
  tween(drawerMesh.position, 'x', drawerMesh.position.x + 0.03, 0.08, EASE.outCubic, () => tween(drawerMesh.position, 'x', drawerMesh.position.x - 0.03, 0.12));
}


// ---------- نماذج الأغراض ثلاثية الأبعاد ----------
function gm(geo, mat, x, y, z, parent, cast = true) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = cast; m.receiveShadow = true;
  parent.add(m);
  return m;
}

// ---------- أغراض قابلة للرمي (تخضع للفيزياء) ----------
const bodies = [];
function addBody({ name, group, x, y, z, r, bounce, meshes }) {
  scene.add(group);
  const b = { name, group, pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(), r, bounce, held: false, meshes: [], ia: null, lastThud: 0 };
  b.ia = { type: 'body', ref: b };
  group.position.copy(b.pos);
  group.traverse(c => { if (c.isMesh) { c.castShadow = true; c.userData.ia = b.ia; b.meshes.push(c); } });
  bodies.push(b);
  return b;
}

const hammer = addBody({ name: 'مطرقة', group: makeHammer(), x: -4.3, y: 1.4, z: -4.2, r: 0.15, bounce: 0.35 });
const bottle = addBody({ name: 'زجاجة', group: makeBottle(), x: -6, y: 0.2, z: 8, r: 0.1, bounce: 0.3 });
const crateA = addBody({ name: 'صندوق', group: makeCrate(), x: -2.2, y: 0.4, z: 2, r: 0.3, bounce: 0.15 });
const crateB = addBody({ name: 'صندوق', group: makeCrate(), x: 2.2, y: 0.4, z: 0.5, r: 0.3, bounce: 0.15 });
addBody({ name: 'علبة معدنية', group: makeCan(), x: 1.2, y: 0.5, z: -1.0, r: 0.07, bounce: 0.25 });

function collideSphereAABB(b, o) {
  const p = b.pos, r = b.r;
  const cx = clamp(p.x, o.minX, o.maxX), cy = clamp(p.y, o.minY, o.maxY), cz = clamp(p.z, o.minZ, o.maxZ);
  const dx = p.x - cx, dy = p.y - cy, dz = p.z - cz;
  const d2 = dx * dx + dy * dy + dz * dz;
  if (d2 >= r * r) return;
  let nx, ny, nz, push;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    nx = dx / d; ny = dy / d; nz = dz / d; push = r - d;
  } else {
    // مركز الجسم داخل الصندوق: يخرج من أقرب وجه
    const faces = [
      [p.x - o.minX, -1, 0, 0], [o.maxX - p.x, 1, 0, 0],
      [p.y - o.minY, 0, -1, 0], [o.maxY - p.y, 0, 1, 0],
      [p.z - o.minZ, 0, 0, -1], [o.maxZ - p.z, 0, 0, 1],
    ];
    faces.sort((a, c) => a[0] - c[0]);
    const f = faces[0];
    nx = f[1]; ny = f[2]; nz = f[3]; push = f[0] + r;
  }
  p.x += nx * push; p.y += ny * push; p.z += nz * push;
  const vn = b.vel.x * nx + b.vel.y * ny + b.vel.z * nz;
  if (vn < 0) {
    const k = (1 + b.bounce) * vn;
    b.vel.x -= k * nx; b.vel.y -= k * ny; b.vel.z -= k * nz;
  }
}
function updateBodies(dt) {
  for (const b of bodies) {
    if (b.held) continue;
    b.vel.y -= 13 * dt;
    b.pos.addScaledVector(b.vel, dt);
    if (b.pos.y < b.r) {
      const imp = -b.vel.y;
      b.pos.y = b.r;
      if (imp > 1.5) {
        b.vel.y = imp * b.bounce;
        const now = performance.now();
        if (now - b.lastThud > 150) { sfxThud(); b.lastThud = now; }
      } else {
        b.vel.y = 0;
      }
      const f = Math.exp(-4 * dt);
      b.vel.x *= f; b.vel.z *= f;
    }
    for (const o of obstacles) collideSphereAABB(b, o);
    b.pos.x = clamp(b.pos.x, WORLD.minX + b.r, WORLD.maxX - b.r);
    b.pos.z = clamp(b.pos.z, WORLD.minZ + b.r, WORLD.maxZ - b.r);
    b.group.position.copy(b.pos);
  }
}

// ---------- اللاعب: الحركة والتصادم ----------
function blockedXZ(x, z) {
  for (const o of obstacles) {
    const cx = clamp(x, o.minX, o.maxX), cz = clamp(z, o.minZ, o.maxZ);
    const dx = x - cx, dz = z - cz;
    if (dx * dx + dz * dz < PLAYER_R * PLAYER_R) return true;
  }
  for (const b of bodies) {
    if (b.held) continue;
    const dx = x - b.pos.x, dz = z - b.pos.z;
    const rr = PLAYER_R + b.r;
    if (dx * dx + dz * dz < rr * rr && b.pos.y < 1.2) return true;
  }
  return false;
}
function movePlayer(dx, dz) {
  const p = player.pos;
  if (!blockedXZ(p.x + dx, p.z)) p.x += dx;
  if (!blockedXZ(p.x, p.z + dz)) p.z += dz;
  p.x = clamp(p.x, WORLD.minX, WORLD.maxX);
  p.z = clamp(p.z, WORLD.minZ, WORLD.maxZ);
}
function updatePlayer(dt) {
  const fwdKey = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
  const strKey = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
  const mx = clamp(joy.x + strKey, -1, 1);
  const my = clamp(joy.y + fwdKey, -1, 1);
  const mag = Math.hypot(mx, my);
  const moving = mag > 0.12;
  const running = (runHeld || keys.ShiftLeft) && moving && player.stamina > 0 && !player.crouch;

  const speed = player.crouch ? 1.1 : running ? 5.0 : 2.5;
  if (running) player.stamina = Math.max(0, player.stamina - 22 * dt);
  else player.stamina = Math.min(100, player.stamina + (moving ? 8 : 14) * dt);

  if (moving) {
    const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    const rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);
    const m = Math.min(mag, 1) / mag;     // تطبيع الاتجاه
    const dx = (fx * my + rx * mx) * m * speed * dt;
    const dz = (fz * my + rz * mx) * m * speed * dt;
    movePlayer(dx, dz);
  }
}
function updateCamera(dt) {
  const targetEye = player.crouch ? 1.05 : 1.65;
  player.eye += (targetEye - player.eye) * Math.min(1, dt * 10);
  camera.position.set(player.pos.x, player.eye, player.pos.z);
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
  camera.updateMatrixWorld();
  camera.getWorldDirection(F);
  R.crossVectors(F, UP).normalize();
  U.crossVectors(R, F).normalize();
  if (player.hand) {
    const h = player.hand;
    h.pos.copy(camera.position).addScaledVector(F, 0.7).addScaledVector(R, -0.28).addScaledVector(U, -0.22);
    h.vel.set(0, 0, 0);
    h.group.position.copy(h.pos);
  }
}

// ---------- الاختيار بالتصويب ----------
const ray = new THREE.Raycaster();
const CENTER = new THREE.Vector2(0, 0);
function findTarget() {
  const list = solidMeshes.concat(extraTargets);
  for (const p of pickups) list.push(...p.meshes);
  for (const b of bodies) if (!b.held) list.push(...b.meshes);
  ray.setFromCamera(CENTER, camera);
  ray.far = 2.6;
  const hits = ray.intersectObjects(list, false);
  if (!hits.length) return null;
  return hits[0].object.userData.ia || null;
}
function labelFor(t) {
  switch (t.type) {
    case 'door':   return t.ref.open ? 'أغلق الباب' : t.ref.locked ? 'الباب مقفل' : 'افتح الباب';
    case 'drawer': return flags.drawerLocked ? 'الدرج مقفل (تحتاج أداة)' : flags.drawerOpen ? 'أغلق الدرج' : 'افتح الدرج';
    case 'clue':   return 'اقرأ الكتابة';
    case 'car':    return flags.carStarted ? 'السيارة شغّالة' : 'شغّل السيارة';
    case 'barcode': return 'امسح الباركود';
    case 'gen':    return flags.powered ? 'المولّدة تعمل' : 'أصلح المولّدة';
    case 'pick':   return 'التقط ' + t.ref.name;
    case 'body':   return 'التقط ' + t.ref.name;
    case 'cab':    return flags.secretFound ? 'الخزانة مدفوعة' : 'ادفع الخزانة';
    case 'rec':    return recIdx >= RECORDINGS.length ? 'انتهى الشريط' : 'شغّل جهاز التسجيل';
    case 'sw':     return 'حرّك المفتاح الكهربائي';
    case 'npc':    return 'تكلّم مع سليم';
    case 'diary':  return 'اقرأ المذكرات';
  }
  return '';
}

// ---------- أفعال التفاعل ----------
function doorAction(d) {
  if (d.open) { setDoor(d, false); return; }
  if (d.lockMsg && d.locked) { toast(d.lockMsg); sfxLocked(); d.shakeT = 0.4; return; }
  if (d.locked) {
    if (takeItem('key')) {
      d.locked = false;
      toast('فتحت القفل بالمفتاح');
      setDoor(d, true);
    } else {
      sfxLocked();
      d.shakeT = 0.4;
      toast('الباب مقفل. تحتاج إلى مفتاح');
    }
    return;
  }
  setDoor(d, true);
}
function useGenerator() {
  if (flags.powered) { toast('المولّدة تعمل'); return; }
  if (countItem('fuel') < 1 || countItem('part') < 1) {
    sfxLocked();
    toast('تحتاج إلى وقود وقطعة مولّدة لإصلاحها');
    return;
  }
  takeItem('fuel'); takeItem('part');
  flags.powered = true;
  sfxTone(110, 0.6, 'sawtooth', 0.06);
  toast('أصلحت المولّدة وعادت الكهرباء');
}
function pickBody(b) {
  const idx = putInSlot({ id: 'body', name: b.name, icon: BODY_ICON[b.name] || 'def', ref: b });
  if (idx < 0) { sfxLocked(); toast('الحقيبة ممتلئة. ارمِ أو أسقط شيئاً أولاً'); return; }
  b.held = true;
  b.vel.set(0, 0, 0);
  selectSlot(idx);
  sfxTone(520, 0.1, 'triangle');
  toast('التقطت ' + b.name + ' ووضعته في الخانة ' + (idx + 1));
}
function dropHand() {
  const h = releaseHand();
  if (h) toast('أسقطت ' + h.name);
}
function throwHand() {
  const h = player.hand;
  if (!h) { toast('اختر غرضاً من الخانات أولاً'); return; }
  releaseHand();
  h.pos.copy(camera.position).addScaledVector(F, 0.6);
  h.vel.copy(F).multiplyScalar(11);
  h.vel.y += 2.5;
  sfxWhoosh();
  toast('رميت ' + h.name);
}
function pushCabinet() {
  if (flags.secretFound) { toast('الخزانة مدفوعة بالفعل'); return; }
  flags.secretFound = true;
  tween(cabMesh.position, 'x', -2.5, 0.9, EASE.inOutCubic);
  tween(cabObs, 'minX', -2.95, 0.9, EASE.inOutCubic);
  tween(cabObs, 'maxX', -2.05, 0.9, EASE.inOutCubic, () => { secretDoor.locked = false; toast('خلف الخزانة باب مخفي!'); });
  sfxNoise(0.9, 0.2, 260, 'lowpass');
}
function playRecording() {
  if (recIdx >= RECORDINGS.length) { toast('انتهى الشريط'); return; }
  showDialog([{ who: 'تسجيل سليم', text: RECORDINGS[recIdx] }]);
  recIdx++;
  if (recIdx >= RECORDINGS.length) flags.recsDone = true;
}
function interact() {
  const t = currentTarget;
  if (!t) {
    if (player.hand) dropHand();
    else toast('لا يوجد شيء قريب يمكن التفاعل معه');
    return;
  }
  switch (t.type) {
    case 'door':   doorAction(t.ref); break;
    case 'drawer': searchDrawer(); break;
    case 'gen':    useGenerator(); break;
    case 'pick':   pickPickup(t.ref); break;
    case 'body':   pickBody(t.ref); break;
    case 'cab':    pushCabinet(); break;
    case 'rec':    playRecording(); break;
    case 'sw':     toggleSwitch(t.ref.idx); break;
    case 'npc':    talkSalim(); break;
    case 'diary':  readDiary(); break;
    case 'clue':   showDialog([{ who: t.ref.who, text: t.ref.text }]); break;
    case 'car':    openIgnition(); break;
    case 'barcode':
      if (!flags.panelSolved) { toast('لا يوجد شيء يستحق المسح بعد'); sfxLocked(); break; }
      window.open(INSTAGRAM_URL, '_blank'); toast('فتحت الصفحة'); break;
  }
  updateHud();
}
function toggleCrouch() {
  player.crouch = !player.crouch;
  toast(player.crouch ? 'تنحنّيت' : 'وقفت');
}
function toggleFlash() {
  flash.visible = !flash.visible;
  sfxTone(flash.visible ? 900 : 500, 0.05, 'square', 0.05);
  updateHud();
}

// ---------- المهمات ----------
function isInStorage(p) {
  return p.z < -7.4 && p.z > -11.9 && p.x > -5.9 && p.x < 5.9;
}
const MISSIONS = [
  { text: 'ابحث عن شيء ثقيل تكسر به الدرج المقفل في الورشة', done: () => flags.keyFound },
  { text: 'افتح الباب الداخلي بالمفتاح', done: () => flags.internalOpened },
  { text: 'في غرفة التخزين ادفع الخزانة المعدنية', done: () => flags.secretFound },
  { text: 'استمع إلى التسجيلات الثلاثة في الحجرة الخفية', done: () => flags.recsDone },
  { text: 'اجمع الوقود وقطعة المولّدة وأصلح المولّدة', done: () => flags.powered },
  { text: 'اقرأ مذكرات سليم على الطاولة في الحجرة الخفية', done: () => flags.diaryRead },
  { text: 'حل لوحة الكهرباء الخمسة لفتح الباب الأخير', done: () => flags.panelSolved },
  { text: 'اقرأ الحساب على الباركود بسياج الساحة الشرقية، ثم شغّل السيارة بالمستخدم وكلمة السر', done: () => flags.carStarted },
  { text: 'اذهب إلى الغرفة الأخيرة وكلّم سليم', done: () => flags.endingChosen },
];
let missionIdx = 0;
function checkMissions() {
  if (!flags.storeEntered && isInStorage(player.pos)) flags.storeEntered = true;
  while (missionIdx < MISSIONS.length && MISSIONS[missionIdx].done()) {
    const doneIdx = missionIdx;
    missionIdx++;
    sfxTone(880, 0.2, 'triangle');
    if (MISSION_STORY[doneIdx]) showDialog(MISSION_STORY[doneIdx]);
    toast(missionIdx < MISSIONS.length ? 'أنجزت مهمة! الهدف التالي: ' + MISSIONS[missionIdx].text : 'أنجزت كل المهمات المتاحة في هذا الإصدار');
    updateHud();
  }
}

// ---------- أحداث الرعب الخفيفة ----------
let knockT = 20;
function updateHorror(dt) {
  knockT -= dt;
  if (knockT <= 0) {
    knockT = 20 + Math.random() * 25;
    if (!flags.powered) sfxKnock();
  }
}


// ---------- الظل: كائن يتجوّل ويطارد ويتراجع أمام الكشاف ----------
const shadowMat = new THREE.MeshStandardMaterial({ color: 0x06080c, roughness: 1 });
const cloakMat = new THREE.MeshStandardMaterial({ color: 0x0b0e16, roughness: 0.95, side: THREE.DoubleSide });
const eyeMat = new THREE.MeshStandardMaterial({ color: 0x300000, emissive: 0xff2a2a, emissiveIntensity: 2.0 });
const shadowGroup = new THREE.Group();

// الثوب: مخروط مفتوح يتسع نحو الأسفل
const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.42, 1.2, 20, 1, true), cloakMat);
skirt.position.y = 0.6; shadowGroup.add(skirt);
// الجذع: شكل انسيابي دوّار
const torsoPts = [];
for (let i = 0; i <= 14; i++) {
  const t = i / 14;
  torsoPts.push(new THREE.Vector2(0.1 + Math.sin(t * Math.PI) * 0.17 + (1 - t) * 0.05, t * 0.95));
}
const torso = new THREE.Mesh(new THREE.LatheGeometry(torsoPts, 24), cloakMat);
torso.position.y = 0.7; shadowGroup.add(torso);
// القلنسوة والوجه
const hood = new THREE.Mesh(new THREE.SphereGeometry(0.17, 20, 14), shadowMat);
hood.position.set(0, 1.62, 0); shadowGroup.add(hood);
const hoodTip = new THREE.Mesh(new THREE.ConeGeometry(0.15, 0.4, 20), cloakMat);
hoodTip.position.set(0, 1.86, -0.03); hoodTip.rotation.x = -0.25; shadowGroup.add(hoodTip);
for (const ex of [-0.06, 0.06]) {
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.026, 8, 6), eyeMat);
  eye.position.set(ex, 1.6, 0.15); shadowGroup.add(eye);
}
// الذراعان الطويلان مع مخالب، كل ذراع يدور من الكتف
function makeArm(side) {
  const arm = new THREE.Group();
  arm.position.set(side * 0.22, 1.42, 0);
  const limb = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.75, 6, 10), cloakMat);
  limb.position.y = -0.45; arm.add(limb);
  for (let k = -1; k <= 1; k++) {
    const claw = new THREE.Mesh(new THREE.ConeGeometry(0.018, 0.14, 6), shadowMat);
    claw.position.set(k * 0.03, -1.0, 0.01); claw.rotation.x = Math.PI; arm.add(claw);
  }
  shadowGroup.add(arm);
  return arm;
}
const armL = makeArm(-1), armR = makeArm(1);
// هالة من الدخان حول الكائن
const AURA_N = 70;
const auraPos = new Float32Array(AURA_N * 3);
const auraSeed = new Float32Array(AURA_N * 3);
for (let i = 0; i < AURA_N; i++) {
  auraSeed[i * 3] = (Math.random() - 0.5) * 1.1;
  auraSeed[i * 3 + 1] = Math.random() * 2.2;
  auraSeed[i * 3 + 2] = (Math.random() - 0.5) * 1.1;
}
const auraGeo = new THREE.BufferGeometry();
auraGeo.setAttribute('position', new THREE.BufferAttribute(auraPos, 3));
const aura = new THREE.Points(auraGeo, new THREE.PointsMaterial({ color: 0x2a1a33, size: 0.3, transparent: true, opacity: 0.35, depthWrite: false }));
shadowGroup.add(aura);
// توهّج أحمر خافت يكشفه في الظلام
const eyeLight = new THREE.PointLight(0xff3030, 0.9, 4, 2);
eyeLight.position.set(0, 1.6, 0.4); shadowGroup.add(eyeLight);
const shadowParts = { armL, armR, torso, hood, hoodTip, aura, auraPos, auraSeed, t: 0 };
scene.add(shadowGroup);
const shadow = { pos: new THREE.Vector3(2, 0, -9), target: new THREE.Vector3(2, 0, -9), timer: 0, retreat: 0, chasing: false, mode: 'wander' };
const ROOMS = { minX: -5.6, maxX: 5.6, minZ: -11.7, maxZ: -2.4 };

function moveShadow(dx, dz) {
  const e = shadow;
  if (!blockedXZ(e.pos.x + dx, e.pos.z)) e.pos.x += dx;
  if (!blockedXZ(e.pos.x, e.pos.z + dz)) e.pos.z += dz;
}
function respawnPlayer() {
  player.pos.set(0, 0, 13);
  player.hp = 100;
  if (player.hand) releaseHand();
  shadow.pos.set(2, 0, -9);
  toast('الظل أمسك بك! عدت إلى ساحة الورشة');
}
function animateShadow(dt) {
  const P = shadowParts;
  P.t += dt;
  const chasing = shadow.mode === 'chase';
  const retreating = shadow.mode === 'retreat';
  const sway = Math.sin(P.t * 2.2) * 0.12;
  const targetArm = chasing ? -1.5 : retreating ? -0.2 : 0.2;
  P.armL.rotation.x += ((targetArm + sway) - P.armL.rotation.x) * Math.min(1, dt * 6);
  P.armR.rotation.x += ((targetArm - sway) - P.armR.rotation.x) * Math.min(1, dt * 6);
  const bob = Math.sin(P.t * 3.5) * (chasing ? 0.05 : 0.02);
  P.torso.position.y = 0.7 + bob;
  P.hood.position.y = 1.62 + bob;
  P.hoodTip.position.y = 1.86 + bob;
  shadowGroup.rotation.x += ((chasing ? 0.15 : 0) - shadowGroup.rotation.x) * Math.min(1, dt * 4);
  for (let i = 0; i < AURA_N; i++) {
    let y = P.auraSeed[i * 3 + 1] + P.t * 0.15 * (chasing ? 2 : 1);
    y = y % 2.2;
    P.auraPos[i * 3] = P.auraSeed[i * 3] * (1 + y * 0.25 + Math.sin(P.t + i) * 0.05);
    P.auraPos[i * 3 + 1] = y;
    P.auraPos[i * 3 + 2] = P.auraSeed[i * 3 + 2] * (1 + y * 0.25);
  }
  P.aura.geometry.attributes.position.needsUpdate = true;
  P.aura.material.opacity = chasing ? 0.55 : 0.3;
}
function updateShadow(dt) {
  const e = shadow, p = player.pos;
  const dx = p.x - e.pos.x, dz = p.z - e.pos.z;
  const dist = Math.hypot(dx, dz) || 0.001;

  // الكشاف يطرد الظل إذا وُجّه نحوه
  const fx = F.x, fz = F.z, fl = Math.hypot(fx, fz) || 1;
  const facing = ((dx * fx + dz * fz) / (dist * fl)) > 0.7;
  if (flash.visible && dist < 9 && facing) e.retreat = 2.0;
  e.retreat -= dt;

  let speed = 0;
  if (e.retreat > 0) {
    e.mode = 'retreat';
    moveShadow(-dx / dist * 2.6 * dt, -dz / dist * 2.6 * dt);
  } else if (dist < (player.crouch ? 3 : 9)) {
    if (!e.chasing) { e.chasing = true; sfxKnock(); }
    e.mode = 'chase';
    moveShadow(dx / dist * 2.6 * dt, dz / dist * 2.6 * dt);
  } else {
    e.chasing = false;
    e.mode = 'wander';
    e.timer -= dt;
    const tx = e.target.x - e.pos.x, tz = e.target.z - e.pos.z;
    if (e.timer <= 0 || Math.hypot(tx, tz) < 0.3) {
      e.target.set(ROOMS.minX + Math.random() * (ROOMS.maxX - ROOMS.minX), 0, ROOMS.minZ + Math.random() * (ROOMS.maxZ - ROOMS.minZ));
      e.timer = 4 + Math.random() * 4;
    }
    const d2 = Math.hypot(tx, tz) || 0.001;
    moveShadow(tx / d2 * 1.2 * dt, tz / d2 * 1.2 * dt);
  }

  // الهجوم عند الاقتراب الشديد
  const dNow = Math.hypot(p.x - e.pos.x, p.z - e.pos.z);
  if (dNow < 0.8 && e.mode === 'chase') {
    player.hp -= 32 * dt;
    player.hitT = 1.5;
    if (player.hp <= 0) respawnPlayer();
  }
  shadowGroup.position.set(e.pos.x, 0, e.pos.z);
  shadowGroup.rotation.y = Math.atan2(p.x - e.pos.x, p.z - e.pos.z);
  shadowGroup.visible = dNow < 14;
  animateShadow(dt);
}



// ---------- نماذج واقعية للأغراض ----------
function makeCan() {
  const g = new THREE.Group();
  const inner = new THREE.Group(); inner.position.y = -0.07; g.add(inner);
  gm(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 28), RM.steel, 0, 0, 0, inner);
  gm(new THREE.CylinderGeometry(0.0505, 0.0505, 0.07, 28, 1, true), RM.redPaint, 0, -0.01, 0, inner);
  gm(new THREE.CylinderGeometry(0.047, 0.047, 0.004, 28), RM.steelDark, 0, 0.072, 0, inner);
  gm(new THREE.TorusGeometry(0.047, 0.004, 8, 28), RM.steel, 0, 0.072, 0, inner).rotation.x = Math.PI / 2;
  gm(new THREE.BoxGeometry(0.03, 0.004, 0.012), RM.steelDark, 0, 0.076, 0.012, inner);
  return g;
}
function makeBook(color) {
  const g = new THREE.Group();
  const cover = new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
  gm(new THREE.BoxGeometry(0.2, 0.006, 0.14), cover, 0, 0.003, 0, g);
  gm(new THREE.BoxGeometry(0.2, 0.006, 0.14), cover, 0, 0.032, 0, g);
  gm(new THREE.BoxGeometry(0.19, 0.024, 0.13), RM.paper, 0.004, 0.0175, 0, g);
  gm(new THREE.BoxGeometry(0.008, 0.035, 0.14), cover, -0.096, 0.0175, 0, g);
  return g;
}
function makeWrench() {
  const g = new THREE.Group();
  gm(new THREE.BoxGeometry(0.035, 0.24, 0.012), RM.steelDark, 0, 0, 0, g);
  const head = gm(new THREE.TorusGeometry(0.032, 0.011, 8, 16, Math.PI * 1.5), RM.steel, 0, 0.14, 0, g);
  head.rotation.z = Math.PI * 0.25;
  return g;
}
function makeTire() {
  const g = new THREE.Group();
  const tread = gm(new THREE.TorusGeometry(0.45, 0.16, 18, 40), M.rubber, 0, 0, 0, g);
  tread.rotation.x = Math.PI / 2;
  gm(new THREE.CylinderGeometry(0.28, 0.28, 0.2, 28), RM.steelDark, 0, 0, 0, g);
  gm(new THREE.CylinderGeometry(0.12, 0.12, 0.22, 20), RM.steel, 0, 0, 0, g);
  for (let k = 0; k < 5; k++) {
    const a = k * Math.PI * 2 / 5;
    gm(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 8), RM.plastic, Math.cos(a) * 0.2, 0, Math.sin(a) * 0.2, g);
  }
  return g;
}
function makeFuelCan(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  gm(new THREE.BoxGeometry(0.36, 0.46, 0.22), RM.redPaint, 0, 0.23, 0, g);
  gm(new THREE.BoxGeometry(0.2, 0.03, 0.12), RM.steelDark, 0, 0.475, 0, g);
  gm(new THREE.BoxGeometry(0.37, 0.05, 0.23), RM.plastic, 0, 0.02, 0, g);
  const spout = gm(new THREE.CylinderGeometry(0.014, 0.02, 0.2, 10), RM.steel, 0.22, 0.42, 0, g);
  spout.rotation.z = -0.7;
  gm(new THREE.TorusGeometry(0.1, 0.012, 8, 18, Math.PI), RM.steelDark, 0, 0.46, 0, g);
  gm(new THREE.BoxGeometry(0.2, 0.09, 0.005), RM.label, 0, 0.27, 0.116, g);
  return g;
}
function makeGear(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  gm(new THREE.CylinderGeometry(0.11, 0.11, 0.022, 24), RM.steel, 0, 0, 0, g).rotation.x = Math.PI / 2;
  for (let k = 0; k < 12; k++) {
    const a = k * Math.PI / 6;
    const t = gm(new THREE.BoxGeometry(0.035, 0.045, 0.024), RM.steel, Math.cos(a) * 0.13, Math.sin(a) * 0.13, 0, g);
    t.rotation.z = a;
  }
  gm(new THREE.CylinderGeometry(0.035, 0.035, 0.03, 16), RM.steelDark, 0, 0, 0, g).rotation.x = Math.PI / 2;
  gm(new THREE.CylinderGeometry(0.012, 0.012, 0.035, 8), RM.steel, 0, 0, 0, g).rotation.x = Math.PI / 2;
  return g;
}
function makeKey(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  gm(new THREE.TorusGeometry(0.035, 0.009, 8, 18), M.gold, -0.04, 0, 0, g);
  gm(new THREE.BoxGeometry(0.1, 0.018, 0.018), M.gold, 0.05, 0, 0, g);
  gm(new THREE.BoxGeometry(0.03, 0.035, 0.018), M.gold, 0.1, -0.018, 0, g);
  gm(new THREE.BoxGeometry(0.025, 0.028, 0.018), M.gold, 0.08, -0.016, 0, g);
  return g;
}
function makeBottle() {
  const g = new THREE.Group();
  const inner = new THREE.Group(); inner.position.y = -0.1; g.add(inner);
  const pts = [
    new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.045, 0.0), new THREE.Vector2(0.052, 0.012),
    new THREE.Vector2(0.052, 0.14), new THREE.Vector2(0.036, 0.17), new THREE.Vector2(0.017, 0.19),
    new THREE.Vector2(0.016, 0.205), new THREE.Vector2(0.0, 0.205),
  ];
  const glassMat = Math.random() < 0.5 ? RM.glassClear : RM.glassAmber;
  const body = new THREE.Mesh(new THREE.LatheGeometry(pts, 28), glassMat);
  body.castShadow = true;
  inner.add(body);
  gm(new THREE.CylinderGeometry(0.018, 0.018, 0.03, 16), RM.cork, 0, 0.22, 0, inner);
  gm(new THREE.CylinderGeometry(0.0535, 0.0535, 0.08, 28, 1, true), RM.label, 0, 0.065, 0, inner);
  return g;
}
function makeHammer() {
  const g = new THREE.Group();
  gm(new THREE.CylinderGeometry(0.013, 0.017, 0.34, 14), RM.woodLight, 0, 0, 0, g);
  gm(new THREE.CylinderGeometry(0.024, 0.022, 0.12, 16), RM.plastic, 0, -0.1, 0, g);
  gm(new THREE.CylinderGeometry(0.026, 0.026, 0.02, 16), RM.steelDark, 0, -0.165, 0, g);
  gm(new THREE.BoxGeometry(0.1, 0.05, 0.045), RM.steel, 0, 0.16, 0, g);
  gm(new THREE.CylinderGeometry(0.024, 0.024, 0.04, 16), RM.steelDark, 0.04, 0.16, 0, g).rotation.z = Math.PI / 2;
  const claw = gm(new THREE.BoxGeometry(0.05, 0.028, 0.035), RM.steelDark, -0.075, 0.165, 0, g);
  claw.rotation.z = 0.35;
  return g;
}
function makeCrate() {
  const g = new THREE.Group();
  gm(new THREE.BoxGeometry(0.55, 0.55, 0.55), RM.woodLight, 0, 0, 0, g);
  for (const y of [-0.18, 0, 0.18]) {
    gm(new THREE.BoxGeometry(0.56, 0.035, 0.012), RM.woodDark, 0, y, 0.28, g);
    gm(new THREE.BoxGeometry(0.56, 0.035, 0.012), RM.woodDark, 0, y, -0.28, g);
    gm(new THREE.BoxGeometry(0.012, 0.035, 0.56), RM.woodDark, 0.28, y, 0, g);
    gm(new THREE.BoxGeometry(0.012, 0.035, 0.56), RM.woodDark, -0.28, y, 0, g);
  }
  for (const cx of [-0.27, 0.27]) for (const cy of [-0.27, 0.27]) for (const cz of [-0.27, 0.27]) {
    gm(new THREE.BoxGeometry(0.06, 0.06, 0.06), RM.steelDark, cx, cy, cz, g);
  }
  const stencil = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.15),
    new THREE.MeshStandardMaterial({ map: makeStencilTex('قطع', '#c9b48a', '#2a1d10'), roughness: 0.8 }));
  stencil.position.set(0, 0.05, 0.287);
  g.add(stencil);
  return g;
}
function makeDiary(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  gm(new THREE.BoxGeometry(0.2, 0.012, 0.28), RM.leather, 0, 0.006, 0, g);
  gm(new THREE.BoxGeometry(0.185, 0.012, 0.265), RM.paper, 0, 0.018, 0, g);
  gm(new THREE.BoxGeometry(0.185, 0.008, 0.265), RM.leather, 0, 0.03, 0, g);
  gm(new THREE.BoxGeometry(0.012, 0.012, 0.265), RM.leather, -0.1, 0.02, 0, g);
  gm(new THREE.BoxGeometry(0.02, 0.004, 0.12), RM.ribbon, 0.03, 0.036, 0.2, g);
  return g;
}
function makeRecorder(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  gm(new THREE.BoxGeometry(0.34, 0.08, 0.22), RM.plastic, 0, 0.04, 0, g);
  gm(new THREE.BoxGeometry(0.3, 0.012, 0.18), RM.plastic, 0, 0.086, 0, g);
  gm(new THREE.BoxGeometry(0.22, 0.01, 0.12), RM.steelDark, 0, 0.095, -0.02, g);
  for (const rx of [-0.06, 0.06]) {
    gm(new THREE.CylinderGeometry(0.035, 0.035, 0.008, 20), RM.steel, rx, 0.1, -0.02, g);
    gm(new THREE.CylinderGeometry(0.012, 0.012, 0.01, 10), RM.plastic, rx, 0.104, -0.02, g);
  }
  gm(new THREE.BoxGeometry(0.1, 0.03, 0.04), RM.steelDark, 0, 0.05, 0.12, g);
  for (let k = 0; k < 4; k++) gm(new THREE.BoxGeometry(0.2, 0.006, 0.01), RM.steel, 0, 0.082, 0.07 - k * 0.025, g);
  return g;
}
function tagGroup(g, ia) {
  const list = [];
  g.traverse(c => { if (c.isMesh) { c.userData.ia = ia; list.push(c); } });
  return list;
}

// ---------- تفاصيل ثلاثية الأبعاد للبيئة ----------
// لافتة الورشة فوق الباب
function makeSignTex() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#14100c'; g.fillRect(0, 0, 1024, 160);
  g.strokeStyle = '#b8861b'; g.lineWidth = 8; g.strokeRect(10, 10, 1004, 140);
  g.fillStyle = '#f2c75c'; g.font = 'bold 96px Tahoma, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('الورشة المظلمة', 512, 84);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 0.66),
  new THREE.MeshStandardMaterial({ map: makeSignTex(), emissive: 0x332200, emissiveIntensity: 0.4, roughness: 0.6 }));
sign.position.set(0, 2.85, -1.96);
scene.add(sign);

// حلقات البراميل
for (const [bx, bz] of [[4, 5], [5.2, 4.2], [-4, 3], [-5.6, -2.5]]) {
  for (const by of [0.2, 0.8]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.45, 0.02, 6, 24), M.metal);
    ring.rotation.x = Math.PI / 2; ring.position.set(bx, by, bz); scene.add(ring);
  }
}

// المولّدة: نموذج تفصيلي (قاعدة، هيكل، خزان، لوحة بعدادات، عادم، ملصق تحذير)
function makeGaugeTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = '#e9e4d4'; g.beginPath(); g.arc(64, 64, 63, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#2b2b2b'; g.lineWidth = 4; g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2); g.stroke();
  for (let k = 0; k <= 10; k++) {
    const a = Math.PI * 0.75 + k * (Math.PI * 1.5 / 10);
    g.lineWidth = k % 5 === 0 ? 4 : 2;
    g.beginPath();
    g.moveTo(64 + Math.cos(a) * 46, 64 + Math.sin(a) * 46);
    g.lineTo(64 + Math.cos(a) * 56, 64 + Math.sin(a) * 56);
    g.stroke();
  }
  g.fillStyle = '#b3261e'; g.fillRect(92, 78, 24, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeWarnTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  g.fillStyle = '#f5c400'; g.fillRect(0, 0, 512, 160);
  g.fillStyle = '#111';
  for (let k = -2; k < 10; k++) {
    g.beginPath();
    g.moveTo(k * 60, 160); g.lineTo(k * 60 + 30, 160); g.lineTo(k * 60 + 70, 0); g.lineTo(k * 60 + 40, 0);
    g.fill();
  }
  g.fillStyle = '#f5c400'; g.fillRect(60, 42, 392, 76);
  g.fillStyle = '#111'; g.font = 'bold 46px Tahoma, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('جهد كهربائي عالٍ', 256, 80);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const genGroup = new THREE.Group();
genGroup.position.set(4.3, 0, -5.5);
scene.add(genGroup);
const genNeedles = [];
const genLampMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0xff2a2a, emissiveIntensity: 0.6 });

// القاعدة والعجلات
gm(new THREE.BoxGeometry(1.5, 0.08, 1.0), RM.plastic, 0, 0.04, 0, genGroup);
for (const sx of [-0.62, 0.62]) for (const sz of [-0.4, 0.4]) gm(new THREE.BoxGeometry(0.05, 0.1, 0.05), RM.steelDark, sx, 0.13, sz, genGroup);
for (const sx of [-0.62, 0.62]) {
  const w = gm(new THREE.CylinderGeometry(0.1, 0.1, 0.07, 20), RM.plastic, sx, 0.1, 0.5, genGroup);
  w.rotation.z = Math.PI / 2;
}
// الهيكل الرئيسي
gm(new THREE.BoxGeometry(1.4, 0.7, 0.9), M.gen, 0, 0.47, 0, genGroup);
// شبكات التهوية على الجانب الأمامي
for (let k = 0; k < 7; k++) gm(new THREE.BoxGeometry(0.5, 0.025, 0.02), RM.plastic, -0.35, 0.2 + k * 0.07, 0.46, genGroup);
// مسامير الزوايا العلوية
for (const bx of [-0.6, 0.6]) for (const bz of [-0.36, 0.36]) gm(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 8), RM.steelDark, bx, 0.83, bz, genGroup);
// الخزان العلوي وغطاؤه
const tank = gm(new THREE.CylinderGeometry(0.2, 0.2, 0.9, 24), RM.steel, 0, 1.0, 0, genGroup);
tank.rotation.z = Math.PI / 2;
gm(new THREE.CylinderGeometry(0.05, 0.05, 0.04, 14), RM.steelDark, 0.2, 1.2, 0, genGroup);
// العادم
gm(new THREE.CylinderGeometry(0.04, 0.045, 0.6, 14), RM.steelDark, -0.45, 1.05, -0.25, genGroup);
gm(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 14), RM.steelDark, -0.45, 1.37, -0.25, genGroup);
// لوحة التحكم بعدادين
gm(new THREE.BoxGeometry(0.62, 0.42, 0.02), RM.plastic, 0.3, 0.62, 0.46, genGroup);
const gaugeTex = makeGaugeTex();
for (const gx of [0.14, 0.42]) {
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.08, 28), new THREE.MeshStandardMaterial({ map: gaugeTex, roughness: 0.4 }));
  face.position.set(gx, 0.66, 0.478);
  genGroup.add(face);
  const piv = new THREE.Group();
  piv.position.set(gx, 0.66, 0.481);
  genGroup.add(piv);
  const needle = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.07, 0.003), RM.redPaint);
  needle.position.y = 0.03;
  piv.add(needle);
  genNeedles.push(piv);
}
// زر التشغيل ومؤشر الحالة
const startBtn = gm(new THREE.CylinderGeometry(0.03, 0.03, 0.03, 16), RM.redPaint, 0.12, 0.45, 0.47, genGroup);
startBtn.rotation.x = Math.PI / 2;
const lampBulb = new THREE.Mesh(new THREE.SphereGeometry(0.025, 12, 10), genLampMat);
lampBulb.position.set(0.36, 0.45, 0.475);
genGroup.add(lampBulb);
// ملصق التحذير
const warn = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), new THREE.MeshStandardMaterial({ map: makeWarnTex(), roughness: 0.6 }));
warn.position.set(0.3, 0.2, 0.466);
genGroup.add(warn);

// التصادم والاختيار بالتصويب
obstacles.push({ minX: 4.3 - 0.75, maxX: 4.3 + 0.75, minY: 0, maxY: 1.2, minZ: -5.5 - 0.5, maxZ: -5.5 + 0.5 });
solidMeshes.push(...tagGroup(genGroup, { type: 'gen' }));

function updateGenerator(dt) {
  const t = performance.now() * 0.001;
  const on = flags.powered;
  for (const n of genNeedles) {
    const target = on ? 0.7 + Math.sin(t * 7 + n.position.x * 9) * 0.08 : -0.9;
    n.rotation.z += (target - n.rotation.z) * Math.min(1, dt * 5);
  }
  genGroup.position.y = on ? Math.sin(t * 38) * 0.0015 : 0;
  if (typeof candleLight !== 'undefined') candleLight.intensity = 1.1 + Math.sin(t * 23) * 0.12 + Math.random() * 0.06;
}

// طاولة الصيانة: ملزمة، أدوات على اللوحة، مذكرات سليم
const vise = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.3), M.metal);
vise.position.set(-5.2, 1.0, -4); vise.castShadow = true; scene.add(vise);
for (let k = 0; k < 3; k++) {
  const tool = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.34, 0.03), M.metal);
  tool.position.set(-3.2 + k * 0.5, 1.45 + (k % 2) * 0.12, -6.78); tool.rotation.z = (k - 1) * 0.2;
  scene.add(tool);
}
const diaryObj = makeDiary(-3.2, 0.92, -4.0);
scene.add(diaryObj);
scene.add(makeToolbox(-3.3, 0.9, -4.25));
{
  const pc1 = makeCan(); pc1.position.set(-4.9, 1.04, -4.3); scene.add(pc1);
  const pc2 = makeCan(); pc2.position.set(-4.6, 1.04, -3.75); scene.add(pc2);
}
extraTargets.push(...tagGroup(diaryObj, { type: 'diary' }));

// علب على الرف الخشبي
for (const [cx, cz, mat] of [[5.45, -4.1, M.red], [5.6, -4.4, M.blue], [5.5, -4.9, M.red]]) {
  const can = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.14, 12), mat);
  can.position.set(cx, 1.07, cz); can.castShadow = true; scene.add(can);
}

// سياج علوي وزجاجات مرمية في الساحة
for (const [x, z, sz] of [[-13.5, -1, 32], [13.5, -1, 32]]) {
  const rail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, sz), M.fence);
  rail.position.set(x, 1.8, z); scene.add(rail);
}
for (const [x, z] of [[0, 14.5], [0, -16.5]]) {
  const rail = new THREE.Mesh(new THREE.BoxGeometry(27, 0.08, 0.12), M.fence);
  rail.position.set(x, 1.8, z); scene.add(rail);
}
for (const [x, z] of [[-6, 10], [2, 11], [7, -9], [-2, -12.8], [11, 6]]) {
  const b = makeBottle(); b.position.set(x, 0, z); b.rotation.z = Math.random() * 1.2 - 0.6;
  scene.add(b);
}

// ---------- كتب وأدوات معلّقة ----------
const BOOK_COLORS = [0x6b2a1a, 0x1f4d3a, 0x2a2f5e, 0x5a4a1f, 0x3a1f2e];
for (let k = 0; k < 5; k++) {
  const b = makeBook(BOOK_COLORS[k]);
  b.position.set(-4.7 + (k % 2) * 0.1, 0.9 + k * 0.036, -4.0);
  b.rotation.y = (k - 2) * 0.12;
  scene.add(b);
}
for (const [wx, wy, wr] of [[-2.85, 1.35, 0.3], [-2.45, 1.15, -0.2], [-2.1, 1.42, 0.1]]) {
  const w = makeWrench();
  w.position.set(wx, wy, -6.77);
  w.rotation.z = wr;
  scene.add(w);
}
// ---------- كتابات مخفية على الجدران (تُقرأ بالتفاعل) ----------
function makeWallTex(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 256);
  g.fillStyle = 'rgba(30,18,10,0.35)'; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#d6c08a'; g.font = 'bold 34px Tahoma, Arial, sans-serif';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = 'rgba(0,0,0,0.8)'; g.shadowBlur = 4;
  const lines = text.split('\n');
  const lh = 50, top = 128 - (lines.length - 1) * lh / 2;
  lines.forEach((ln, k) => g.fillText(ln, 256, top + k * lh));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function addClue(x, y, z, rotY, text, who = 'مكتوب على الجدار') {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.55),
    new THREE.MeshStandardMaterial({ map: makeWallTex(text), transparent: true, depthWrite: false, roughness: 0.9 }));
  m.position.set(x, y, z);
  m.rotation.y = rotY;
  scene.add(m);
  m.userData.ia = { type: 'clue', ref: { text, who } };
  extraTargets.push(m);
  return m;
}
// تحت الطاولة (على واجهة الطاولة السفلية، ينحني اللاعب ليقرأها)
addClue(-5.2, 0.35, -3.53, 0, 'ليلى كانت تعدّ كل شيء\nبالأرقام الفردية فقط.\nحتى خطواتها على السلم.', 'تحت الطاولة، بخط يد صغير');
// قرب لوحة الكهرباء
addClue(0, 2.2, -15.33, 0, 'خمسة مفاتيح كهربائية.\nكل واحد له رقمه من اليسار.');
// في غرفة التخزين
addClue(-4.5, 1.9, -11.97, 0, 'الخزانة ليست مثبتة بالأرض.\nادفعها وانظر خلفها.');
// على الجدار الخارجي الغربي
addClue(-6.32, 1.8, -5, -Math.PI / 2, 'الوقود في الجهة الغربية،\nقرب الإطارات والصناديق.');
// داخل الحجرة الخفية
addClue(-1.19, 1.8, -14.2, Math.PI / 2, 'الرسائل لا تكشف كل شيء\nدفعة واحدة.');
// فوق باب السيارة: اسم المستخدم وتلميح كلمة السر
addClue(-6.86, 1.85, -4, Math.PI / 2, 'المستخدم: مالي\nكلمة السر: اقرأ الحساب تحت الباركود على سياج الساحة الشرقية', 'لوحة داخل زجاج السيارة');
// باركود على سياج الساحة الشرقي
function makeBarcodeTex() {
  const img = new Image();
  img.src = QR_IMG;
  const t = new THREE.Texture();
  t.colorSpace = THREE.SRGBColorSpace;
  img.onload = () => { t.image = img; t.needsUpdate = true; };
  return t;
}
const barcodeMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.9 * 487 / 480),
  new THREE.MeshStandardMaterial({ map: makeBarcodeTex(), roughness: 0.5 }));
barcodeMesh.position.set(13.38, 1.5, 2);
barcodeMesh.rotation.y = -Math.PI / 2;
scene.add(barcodeMesh);
barcodeMesh.userData.ia = { type: 'barcode' };
extraTargets.push(barcodeMesh);

// ---------- أشكال واقعية لأدوات الحجرة الخفية ----------
function makeRecorderFaceTex() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 160;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 160);
  grad.addColorStop(0, '#3a3f47'); grad.addColorStop(1, '#23262c');
  g.fillStyle = grad; g.fillRect(0, 0, 512, 160);
  // شبكة السماعة على اليمين
  g.fillStyle = '#0c0d10';
  for (let y = 14; y < 150; y += 10) for (let x = 330; x < 500; x += 10) { g.beginPath(); g.arc(x, y, 2.4, 0, Math.PI * 2); g.fill(); }
  // مؤشر مستوى الصوت (VU) على اليسار
  g.fillStyle = '#e8dcb8'; g.fillRect(150, 26, 110, 52);
  g.strokeStyle = '#3a2a18'; g.lineWidth = 2; g.strokeRect(150, 26, 110, 52);
  g.strokeStyle = '#7a1f14'; g.lineWidth = 2; g.beginPath(); g.arc(205, 96, 40, Math.PI * 1.2, Math.PI * 1.8); g.stroke();
  g.fillStyle = '#3a2a18'; g.font = 'bold 12px Arial'; g.textAlign = 'center'; g.fillText('VU', 205, 60);
  g.strokeStyle = '#1b1b1b'; g.lineWidth = 2; g.beginPath(); g.moveTo(205, 96); g.lineTo(224, 52); g.stroke();
  // أزرار التحكم أسفل المؤشر
  const labels = ['تسجيل', 'تشغيل', 'إيقاف', 'إرجاع', 'تقديم'];
  const colors = ['#b3261e', '#2f7d3b', '#d6d0bf', '#d6d0bf', '#d6d0bf'];
  labels.forEach((t, k) => {
    const x = 20 + k * 27, y = 118;
    g.fillStyle = colors[k]; g.fillRect(x, y, 22, 20);
    g.strokeStyle = '#111'; g.lineWidth = 1.5; g.strokeRect(x, y, 22, 20);
  });
  g.fillStyle = '#c8c2b0'; g.font = '12px Tahoma, Arial'; g.textAlign = 'center';
  labels.forEach((t, k) => g.fillText(t, 31 + k * 27, 150));
  // اسم الجهاز على الجانب
  g.fillStyle = '#d6c08a'; g.font = 'bold 18px Tahoma, Arial'; g.textAlign = 'left';
  g.fillText('SL-9', 280, 40);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makePaperTex(lines) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 320;
  const g = c.getContext('2d');
  g.fillStyle = '#e6dcc2'; g.fillRect(0, 0, 256, 320);
  g.strokeStyle = 'rgba(60,60,80,0.45)'; g.lineWidth = 1.5;
  for (let y = 40; y < 300; y += 18) { g.beginPath(); g.moveTo(20, y); g.lineTo(236, y); g.stroke(); }
  g.fillStyle = '#2a2033'; g.font = '16px Tahoma, Arial'; g.textAlign = 'right';
  lines.forEach((ln, k) => g.fillText(ln, 236, 34 + k * 36));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeCassette(color, label) {
  const g = new THREE.Group();
  gm(new THREE.BoxGeometry(0.1, 0.012, 0.066), new THREE.MeshStandardMaterial({ color, roughness: 0.5 }), 0, 0.006, 0, g);
  const lc = document.createElement('canvas'); lc.width = 128; lc.height = 64;
  const lg = lc.getContext('2d');
  lg.fillStyle = '#f2ecd8'; lg.fillRect(0, 0, 128, 64);
  lg.fillStyle = '#2a2033'; lg.font = 'bold 26px Tahoma, Arial'; lg.textAlign = 'center'; lg.textBaseline = 'middle';
  lg.fillText(label, 64, 34);
  const lt = new THREE.CanvasTexture(lc); lt.colorSpace = THREE.SRGBColorSpace;
  const lab = new THREE.Mesh(new THREE.PlaneGeometry(0.08, 0.03), new THREE.MeshStandardMaterial({ map: lt, roughness: 0.8 }));
  lab.rotation.x = -Math.PI / 2; lab.position.set(0, 0.0125, -0.018); g.add(lab);
  const win = new THREE.Mesh(new THREE.PlaneGeometry(0.06, 0.03), new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.2 }));
  win.rotation.x = -Math.PI / 2; win.position.set(0, 0.0125, 0.012); g.add(win);
  for (const rx of [-0.018, 0.018]) {
    const hub = new THREE.Mesh(new THREE.CircleGeometry(0.009, 16), new THREE.MeshStandardMaterial({ color: 0xd8d8d8, roughness: 0.4 }));
    hub.rotation.x = -Math.PI / 2; hub.position.set(rx, 0.0126, 0.012); g.add(hub);
  }
  return g;
}

// ---------- حجر وطاولة قديمة ----------
function makeStoneTex() {
  const size = 256, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = '#2e3138'; g.fillRect(0, 0, size, size);
  for (let r = 0; r < 4; r++) {
    const y = r * 64, off = (r % 2) * 64;
    for (let k = -1; k < 3; k++) {
      const x = k * 128 + off;
      g.fillStyle = `rgb(${70 + Math.random() * 30 | 0},${72 + Math.random() * 30 | 0},${78 + Math.random() * 30 | 0})`;
      g.fillRect(x + 3, y + 3, 122, 58);
    }
  }
  for (let i = 0; i < 300; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.3})`;
    g.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeOldTable(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  gm(new THREE.BoxGeometry(0.8, 0.05, 0.5), RM.woodDark, 0, 0.775, 0, g);
  gm(new THREE.BoxGeometry(0.78, 0.02, 0.1), RM.woodLight, 0, 0.73, 0.2, g);
  for (const lx of [-0.34, 0.34]) for (const lz of [-0.18, 0.18]) gm(new THREE.BoxGeometry(0.06, 0.75, 0.06), RM.woodDark, lx, 0.375, lz, g);
  return g;
}

// ---------- إطار الباب وصندوق العدة ----------
function addDoorFrame(hx, hz) {
  const fw = 0.12;
  const mk2 = (w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), RM.woodDark);
    m.position.set(x, y, z);
    m.castShadow = true;
    scene.add(m);
    return m;
  };
  mk2(fw, 2.7, 0.24, hx - fw / 2, 1.35, hz);
  mk2(fw, 2.7, 0.24, hx + 2.4 + fw / 2, 1.35, hz);
  mk2(2.4 + fw * 2, fw, 0.24, hx + 1.2, 2.66, hz);
}
function makeToolbox(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  const red = new THREE.MeshStandardMaterial({ color: 0xa3261d, roughness: 0.45, metalness: 0.2 });
  gm(new THREE.BoxGeometry(0.42, 0.16, 0.22), red, 0, 0.08, 0, g);
  gm(new THREE.BoxGeometry(0.43, 0.02, 0.23), RM.plastic, 0, 0.16, 0, g);
  gm(new THREE.BoxGeometry(0.2, 0.025, 0.02), RM.steelDark, 0, 0.19, 0, g);
  gm(new THREE.BoxGeometry(0.02, 0.05, 0.02), RM.steelDark, -0.09, 0.17, 0, g);
  gm(new THREE.BoxGeometry(0.02, 0.05, 0.02), RM.steelDark, 0.09, 0.17, 0, g);
  for (const lx of [-0.19, 0.19]) gm(new THREE.BoxGeometry(0.03, 0.16, 0.23), RM.steel, lx, 0.08, 0, g);
  return g;
}

// ---------- شبك السياج وتفاصيل إضافية ----------
function makeFenceTex() {
  const size = 256, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  g.strokeStyle = '#8a929c'; g.lineWidth = 6;
  g.beginPath();
  for (let k = -size; k <= size * 2; k += 64) { g.moveTo(k, 0); g.lineTo(k + size, size); g.moveTo(k + size, 0); g.lineTo(k, size); }
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(8, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- مواد صدئة مولّدة من الكود ----------
function makeRustTex(base) {
  const size = 256, c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, size, size);
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * size, y = Math.random() * size, r = 4 + Math.random() * 20;
    const grd = g.createRadialGradient(x, y, 1, x, y, r);
    grd.addColorStop(0, 'rgba(120,58,22,0.55)');
    grd.addColorStop(1, 'rgba(120,58,22,0)');
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 220; i++) {
    g.fillStyle = `rgba(0,0,0,${Math.random() * 0.25})`;
    g.fillRect(Math.random() * size, Math.random() * size, 1 + Math.random() * 2, 1 + Math.random() * 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ---------- السيارة القديمة: هيكل، زجاج، أضواء، عجلات، لوحة ----------
function makeCar(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeRustTex('#5d6f80'), roughness: 0.5, metalness: 0.35 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2a33, roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide });
  const headMat = new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffe9a0, emissiveIntensity: 0.9 });
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x551010, emissive: 0xff2222, emissiveIntensity: 0.7 });
  const plateMat = new THREE.MeshStandardMaterial({ map: makeStencilTex('٧٤٢٨ ب', '#e8e4d4', '#111'), roughness: 0.6 });

  // الهيكل والغطاء والمقصورة
  gm(new THREE.BoxGeometry(2.1, 0.62, 4.4), paint, 0, 0.6, 0, g);
  gm(new THREE.BoxGeometry(2.0, 0.1, 1.3), paint, 0, 0.96, -1.5, g);
  gm(new THREE.BoxGeometry(1.8, 0.62, 2.0), paint, 0, 1.23, -0.1, g);

  // الزجاج: أمامي وخلفي وجانبي
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.55), glass);
  ws.position.set(0, 1.3, -1.11); ws.rotation.x = -0.45; g.add(ws);
  const rw = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.45), glass);
  rw.position.set(0, 1.3, 0.91); rw.rotation.y = Math.PI; g.add(rw);
  for (const sx of [-1, 1]) {
    const sw = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 0.45), glass);
    sw.position.set(sx * 0.905, 1.3, -0.1); sw.rotation.y = sx * Math.PI / 2; g.add(sw);
  }

  // الصدام والشبك والمصابيح والضوء الخلفي
  gm(new THREE.BoxGeometry(2.2, 0.22, 0.14), RM.plastic, 0, 0.36, -2.25, g);
  gm(new THREE.BoxGeometry(2.2, 0.22, 0.14), RM.plastic, 0, 0.36, 2.25, g);
  gm(new THREE.BoxGeometry(1.0, 0.2, 0.05), RM.plastic, 0, 0.72, -2.22, g);
  for (const sx of [-0.7, 0.7]) {
    const hl = gm(new THREE.CylinderGeometry(0.14, 0.14, 0.05, 20), headMat, sx, 0.8, -2.2, g);
    hl.rotation.x = Math.PI / 2;
    gm(new THREE.BoxGeometry(0.3, 0.14, 0.05), tailMat, sx * 1.05, 0.82, 2.22, g);
  }

  // لوحة الترخيص أمامية وخلفية
  const pf = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), plateMat);
  pf.position.set(0, 0.5, -2.3); pf.rotation.y = Math.PI; g.add(pf);
  const pb = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.16), plateMat);
  pb.position.set(0, 0.5, 2.3); g.add(pb);

  // مرايا وحاملات سقف
  for (const sx of [-1, 1]) gm(new THREE.BoxGeometry(0.14, 0.1, 0.2), paint, sx * 1.12, 1.1, -0.8, g);
  for (const sx of [-0.7, 0.7]) gm(new THREE.BoxGeometry(0.04, 0.04, 2.0), RM.steelDark, sx, 1.6, -0.1, g);

  // فواصل الأبواب والمقابض
  for (const sx of [-1, 1]) {
    gm(new THREE.BoxGeometry(0.01, 0.5, 0.01), RM.plastic, sx * 1.06, 0.72, -0.6, g);
    gm(new THREE.BoxGeometry(0.01, 0.5, 0.01), RM.plastic, sx * 1.06, 0.72, 0.6, g);
    gm(new THREE.BoxGeometry(0.02, 0.04, 0.12), RM.steel, sx * 1.07, 0.82, 0.15, g);
  }

  // العادم
  const ex = gm(new THREE.CylinderGeometry(0.05, 0.05, 0.3, 14), RM.steelDark, 0.6, 0.25, 2.35, g);
  ex.rotation.x = Math.PI / 2;

  // العجلات: إطار وجنط ومحور
  for (const sx of [-1, 1]) for (const sz of [-1.45, 1.45]) {
    const tire = gm(new THREE.CylinderGeometry(0.36, 0.36, 0.26, 24), M.rubber, sx * 1.02, 0.36, sz, g);
    tire.rotation.z = Math.PI / 2;
    const rim = gm(new THREE.CylinderGeometry(0.2, 0.2, 0.27, 18), RM.steel, sx * 1.02, 0.36, sz, g);
    rim.rotation.z = Math.PI / 2;
    const hub = gm(new THREE.CylinderGeometry(0.06, 0.06, 0.29, 10), RM.steelDark, sx * 1.02, 0.36, sz, g);
    hub.rotation.z = Math.PI / 2;
  }
  return g;
}

// ---------- خزانة معدنية بأربعة أدراج ----------
function makeCabinet(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  const cabMat = new THREE.MeshStandardMaterial({ color: 0xffffff, map: makeRustTex('#5d6470'), roughness: 0.6, metalness: 0.5 });
  gm(new THREE.BoxGeometry(0.9, 1.6, 0.6), cabMat, 0, 0.8, 0, g);
  gm(new THREE.BoxGeometry(0.92, 0.06, 0.62), RM.plastic, 0, 0.03, 0, g);
  gm(new THREE.BoxGeometry(0.92, 0.04, 0.62), RM.steelDark, 0, 1.62, 0, g);
  for (let k = 0; k < 4; k++) {
    const yc = 0.2 + k * 0.34 + 0.17;
    gm(new THREE.BoxGeometry(0.86, 0.012, 0.01), RM.plastic, 0, yc + 0.165, 0.305, g);
    gm(new THREE.BoxGeometry(0.22, 0.025, 0.03), RM.steel, 0, yc + 0.06, 0.33, g);
    gm(new THREE.BoxGeometry(0.02, 0.1, 0.02), RM.steelDark, -0.3, yc, 0.31, g);
    gm(new THREE.BoxGeometry(0.02, 0.1, 0.02), RM.steelDark, 0.3, yc, 0.31, g);
  }
  const lock = gm(new THREE.CylinderGeometry(0.02, 0.02, 0.02, 12), RM.steel, 0.3, 1.36, 0.315, g);
  lock.rotation.x = Math.PI / 2;
  return g;
}

// ---------- رف معدني بأغراض على الأرفف ----------
function makeShelfRack(x, z) {
  const g = new THREE.Group(); g.position.set(x, 0, z);
  for (const sx of [-0.45, 0.45]) for (const sz of [-0.28, 0.28]) gm(new THREE.BoxGeometry(0.05, 2.0, 0.05), RM.steelDark, sx, 1.0, sz, g);
  for (const y of [0.04, 0.7, 1.35]) gm(new THREE.BoxGeometry(0.98, 0.03, 0.62), RM.steel, 0, y, 0, g);
  // الرف السفلي: صناديق كرتون
  gm(new THREE.BoxGeometry(0.3, 0.24, 0.25), RM.woodLight, -0.2, 0.175, 0, g);
  gm(new THREE.BoxGeometry(0.26, 0.2, 0.22), RM.woodDark, 0.18, 0.165, 0.05, g);
  // الرف الأوسط: علب معدنية وزجاجات
  for (let k = 0; k < 3; k++) {
    const can = gm(new THREE.CylinderGeometry(0.05, 0.05, 0.14, 18), RM.steel, -0.3 + k * 0.12, 0.785, 0.05, g);
    if (k === 1) can.material = RM.redPaint;
  }
  for (const bx of [0.2, 0.34]) {
    const b = makeBottle();
    b.position.set(bx, 0.815, -0.05);
    g.add(b);
  }
  // الرف العلوي: صندوق صغير
  const c = makeCrate();
  c.scale.setScalar(0.6);
  c.position.set(0, 1.53, 0);
  g.add(c);
  return g;
}

// ---------- المطر ----------
const RAIN_N = 800;
const rainGeo = new THREE.BufferGeometry();
const rainPos = new Float32Array(RAIN_N * 6);
const rainX = new Float32Array(RAIN_N), rainY = new Float32Array(RAIN_N), rainZ = new Float32Array(RAIN_N), rainSp = new Float32Array(RAIN_N);
for (let i = 0; i < RAIN_N; i++) {
  rainX[i] = (Math.random() - 0.5) * 40;
  rainZ[i] = (Math.random() - 0.5) * 40;
  rainY[i] = Math.random() * 20;
  rainSp[i] = Math.random() * 6;
}
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({ color: 0xa9c4ff, transparent: true, opacity: 0.45 }));
rain.frustumCulled = false;
scene.add(rain);
function updateRain(dt) {
  rain.position.set(player.pos.x, 0, player.pos.z);
  for (let i = 0; i < RAIN_N; i++) {
    let y = rainY[i] - dt * (12 + rainSp[i]);
    if (y < 0) y += 20;
    rainY[i] = y;
    const x = rainX[i], z = rainZ[i];
    rainPos[i * 6] = x;     rainPos[i * 6 + 1] = y;       rainPos[i * 6 + 2] = z;
    rainPos[i * 6 + 3] = x; rainPos[i * 6 + 4] = y - 0.5; rainPos[i * 6 + 5] = z;
  }
  rainGeo.attributes.position.needsUpdate = true;
}

// ---------- الخريطة المصغّرة ----------
const mmCanvas = document.getElementById('mm');
const mm = mmCanvas.getContext('2d');
const mmBase = document.createElement('canvas');
mmBase.width = 130; mmBase.height = 130;
const mb = mmBase.getContext('2d');
const MM = 130;
const mapX = x => (x + 14) / 28 * MM;
const mapY = z => (z + 17) / 32 * MM;
function buildMinimapBase() {
  mb.fillStyle = 'rgba(10,14,20,0.9)';
  mb.fillRect(0, 0, MM, MM);
  mb.fillStyle = '#4b5563';
  for (const o of obstacles) {
    mb.fillRect(mapX(o.minX), mapY(o.minZ), (o.maxX - o.minX) / 28 * MM, (o.maxZ - o.minZ) / 32 * MM);
  }
}
function drawMinimap() {
  mm.clearRect(0, 0, MM, MM);
  mm.drawImage(mmBase, 0, 0);
  mm.fillStyle = '#facc15';
  for (const p of pickups) {
    mm.beginPath(); mm.arc(mapX(p.mesh.position.x), mapY(p.mesh.position.z), 2.5, 0, Math.PI * 2); mm.fill();
  }
  const px = mapX(player.pos.x), py = mapY(player.pos.z);
  const fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
  const perpX = -fz, perpY = fx;
  mm.fillStyle = '#e5e7eb';
  mm.beginPath();
  mm.moveTo(px + fx * 7, py + fz * 7);
  mm.lineTo(px - fx * 4 + perpX * 4, py - fz * 4 + perpY * 4);
  mm.lineTo(px - fx * 4 - perpX * 4, py - fz * 4 - perpY * 4);
  mm.closePath(); mm.fill();
}

// ---------- الواجهة ----------
const el = id => document.getElementById(id);
let toastTimer = null;
function toast(msg, ms = 2200) {
  const t = el('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
let lastPrompt = '';
function updatePrompt() {
  let txt = '';
  if (currentTarget) txt = labelFor(currentTarget);
  else if (player.hand) txt = 'اضغط التفاعل لإسقاط ' + player.hand.name;
  if (txt !== lastPrompt) { el('prompt').textContent = txt; lastPrompt = txt; }
  el('crosshair').style.opacity = currentTarget ? '1' : '0.5';
}
function updateHud() {
  el('stFill').style.width = player.stamina.toFixed(0) + '%';
  el('hpFill').style.width = Math.max(0, player.hp).toFixed(0) + '%';
  const m = MISSIONS[missionIdx];
  el('mText').textContent = m ? m.text : 'انتهت المهمات المتاحة في هذا الإصدار';
  el('mBox').textContent = m ? '' : '✓';
  renderSlots();
  el('flashState').textContent = flash.visible ? 'تشغيل' : 'إطفاء';
}
function renderBag() {
  const list = el('bagList');
  list.innerHTML = '';
  const rows = player.slots.map((it, i) => (i + 1) + '. ' + (it ? it.name : 'فارغة') + (i === player.sel ? '  (في اليد)' : ''));
  for (const r of rows) {
    const d = document.createElement('div');
    d.className = 'row';
    d.textContent = r;
    list.appendChild(d);
  }
}
function openOverlay(id) {
  state.paused = true;
  el(id).classList.remove('hidden');
  if (id === 'bag') renderBag();
}
function closeOverlays() {
  el('pause').classList.add('hidden');
  el('bag').classList.add('hidden');
  state.paused = !!activeScene;
}

// ---------- الإدخال ----------
// العصا الافتراضية
const JOY_R = 55;
const joyEl = el('joy'), knob = el('knob');
function moveJoy(e) {
  let dx = e.clientX - joy.cx, dy = e.clientY - joy.cy;
  const len = Math.hypot(dx, dy);
  const k = len > JOY_R ? JOY_R / len : 1;
  dx *= k; dy *= k;
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
  joy.x = dx / JOY_R;
  joy.y = -dy / JOY_R;
}
joyEl.addEventListener('pointerdown', e => {
  joy.id = e.pointerId;
  const r = joyEl.getBoundingClientRect();
  joy.cx = r.left + r.width / 2; joy.cy = r.top + r.height / 2;
  joyEl.setPointerCapture(e.pointerId);
  moveJoy(e);
});
joyEl.addEventListener('pointermove', e => { if (e.pointerId === joy.id) moveJoy(e); });
const endJoy = e => {
  if (e.pointerId !== joy.id) return;
  joy.id = null; joy.x = 0; joy.y = 0;
  knob.style.transform = 'translate(0px, 0px)';
};
joyEl.addEventListener('pointerup', endJoy);
joyEl.addEventListener('pointercancel', endJoy);

// سحب الشاشة لتدوير النظر
let lookId = null, lastX = 0, lastY = 0;
canvas.addEventListener('pointerdown', e => {
  if (state.paused) return;
  lookId = e.pointerId; lastX = e.clientX; lastY = e.clientY;
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  if (e.pointerId !== lookId) return;
  const dx = e.clientX - lastX, dy = e.clientY - lastY;
  lastX = e.clientX; lastY = e.clientY;
  player.yaw -= dx * 0.0055 * settings.sens;
  player.pitch = clamp(player.pitch - dy * 0.0045 * settings.sens, -1.2, 1.2);
});
const endLook = e => { if (e.pointerId === lookId) lookId = null; };
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);

// الأزرار
document.querySelectorAll('[data-action]').forEach(btn => {
  const a = btn.dataset.action;
  btn.addEventListener('pointerdown', e => {
    e.preventDefault();
    if (a === 'run') runHeld = true;
    else if (a === 'interact') { if (!state.paused) interact(); }
    else if (a === 'throw') { if (!state.paused) throwHand(); }
    else if (a === 'crouch') { if (!state.paused) toggleCrouch(); }
    else if (a === 'flash') { if (!state.paused) toggleFlash(); }
    else if (a === 'bag') { if (!activeScene) openOverlay('bag'); }
    else if (a === 'pause') { if (!activeScene) openOverlay('pause'); }
    else if (a === 'resume') closeOverlays();
    else if (a === 'shot') requestShot();
  });
  if (a === 'run') {
    const off = () => { runHeld = false; };
    btn.addEventListener('pointerup', off);
    btn.addEventListener('pointercancel', off);
    btn.addEventListener('pointerleave', off);
  }
});

// ---------- تخصيص أماكن الأزرار ----------
const LAYOUT_IDS = ['joy', 'btnRun', 'btnInteract', 'btnThrow', 'btnCrouch'];
let layoutEdit = false, layoutDrag = null;
function layoutKey() { return 'dw_layout_' + (innerWidth > innerHeight ? 'L' : 'P'); }
function applyLayout() {
  let d = {};
  try { d = JSON.parse(localStorage.getItem(layoutKey()) || '{}'); } catch (err) { d = {}; }
  LAYOUT_IDS.forEach(id => {
    const node = document.getElementById(id);
    if (!node) return;
    if (d[id]) {
      node.style.left = d[id].x + 'px'; node.style.top = d[id].y + 'px';
      node.style.right = 'auto'; node.style.bottom = 'auto';
    } else {
      node.style.left = ''; node.style.top = ''; node.style.right = ''; node.style.bottom = '';
    }
  });
}
function saveLayout() {
  const d = {};
  LAYOUT_IDS.forEach(id => {
    const node = document.getElementById(id);
    if (!node) return;
    const r = node.getBoundingClientRect();
    d[id] = { x: Math.round(r.left), y: Math.round(r.top) };
  });
  try { localStorage.setItem(layoutKey(), JSON.stringify(d)); } catch (err) { /* التخزين غير متاح */ }
}
function setLayoutEdit(on) {
  layoutEdit = on;
  document.body.classList.toggle('layout-edit', on);
  document.getElementById('layoutDone').classList.toggle('hidden', !on);
  if (on) {
    closeOverlays();
    state.paused = true;
    toast('اسحب الأزرار لمكانها الجديد ثم اضغط تم');
  } else {
    state.paused = !!activeScene;
  }
}
const DRAG_SEL = '#joy, #btnRun, #btnInteract, #btnThrow, #btnCrouch';
window.addEventListener('pointerdown', e => {
  if (!layoutEdit || !e.target.closest) return;
  const node = e.target.closest(DRAG_SEL);
  if (!node) return;
  e.preventDefault(); e.stopPropagation();
  const r = node.getBoundingClientRect();
  layoutDrag = { node, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top };
}, true);
window.addEventListener('pointermove', e => {
  if (!layoutDrag || e.pointerId !== layoutDrag.id) return;
  e.stopPropagation();
  const n = layoutDrag.node;
  const x = clamp(e.clientX - layoutDrag.dx, 0, innerWidth - n.offsetWidth);
  const y = clamp(e.clientY - layoutDrag.dy, 0, innerHeight - n.offsetHeight);
  n.style.left = x + 'px'; n.style.top = y + 'px';
  n.style.right = 'auto'; n.style.bottom = 'auto';
}, true);
const endLayoutDrag = e => {
  if (!layoutDrag || e.pointerId !== layoutDrag.id) return;
  layoutDrag = null;
  saveLayout();
};
window.addEventListener('pointerup', endLayoutDrag, true);
window.addEventListener('pointercancel', endLayoutDrag, true);
document.getElementById('btnLayout').addEventListener('click', () => setLayoutEdit(true));
document.getElementById('layoutDone').addEventListener('click', () => setLayoutEdit(false));
document.getElementById('btnLayoutReset').addEventListener('click', () => {
  try { localStorage.removeItem('dw_layout_P'); localStorage.removeItem('dw_layout_L'); } catch (err) { /* */ }
  applyLayout();
  toast('رجعت الأزرار لمكانها الأصلي');
});
window.addEventListener('resize', applyLayout);

// ---------- التقاط الشاشة ----------
let shotReq = false;
function requestShot() { shotReq = true; }
document.getElementById('btnShotMenu').addEventListener('click', requestShot);

// لوحة المفاتيح (للتجربة على الحاسوب)
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (state.paused) {
    if (activeScene || !el('ending').classList.contains('hidden')) return;
    if (e.code === 'Escape' && !el('start').classList.contains('hidden')) return;
    if (e.code === 'Escape') closeOverlays();
    return;
  }
  if (e.code === 'KeyE') interact();
  else if (e.code === 'KeyG') throwHand();
  else if (e.code === 'KeyF') toggleFlash();
  else if (e.code === 'KeyC') toggleCrouch();
  else if (e.code === 'Escape') openOverlay('pause');
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// الإعدادات
el('btnSound').addEventListener('click', e => {
  settings.sound = !settings.sound;
  if (master) master.gain.value = settings.sound ? 0.7 : 0;
  e.currentTarget.textContent = 'الصوت: ' + (settings.sound ? 'تشغيل' : 'إيقاف');
});
el('btnQuality').addEventListener('click', e => {
  settings.quality = settings.quality === 'high' ? 'low' : 'high';
  applyQuality();
  e.currentTarget.textContent = 'الجودة: ' + (settings.quality === 'high' ? 'عالية' : 'منخفضة');
});
el('sens').addEventListener('input', e => { settings.sens = parseFloat(e.target.value); });

// البداية
function checkOrientation() {
  const portrait = window.innerHeight > window.innerWidth;
  const show = gameStarted && portrait && !keepPortrait;
  el('rotate').classList.toggle('hidden', !show);
  state.rotPaused = show;
}
window.addEventListener('resize', checkOrientation);
window.addEventListener('orientationchange', checkOrientation);
el('btnKeepPortrait').addEventListener('click', () => { keepPortrait = true; checkOrientation(); });

function startGame() {
  if (gameStarted) return;
  gameStarted = true;
  const step = (fn) => { try { fn(); } catch (err) { console.warn(err); } };
  step(() => { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); });
  step(() => { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); });
  step(checkOrientation);
  step(initAudio);
  step(() => {
    el('start').classList.add('hidden');
    el('hud').classList.remove('hidden');
  });
  step(() => showDialog(INTRO, () => toast('ابحث عن باب الورشة وادخل. اضغط التفاعل قرب الأغراض.')));
}
el('btnStart').addEventListener('click', startGame);
el('btnStart').addEventListener('touchend', (e) => { e.preventDefault(); startGame(); }, { passive: false });

for (let i = 0; i < 4; i++) {
  el('sl' + i).addEventListener('pointerdown', e => {
    e.preventDefault();
    if (!state.paused && !activeScene) selectSlot(i);
  });
}

// ---------- الحلقة الرئيسية ----------
let hudTimer = 0;
function update(dt) {
  updatePlayer(dt);
  updateCamera(dt);
  updateTweens(dt);
  updateDoors(dt);
  updateBodies(dt);
  updateLights(dt);
  updateGenerator(dt);
  updateRain(dt);
  updateHorror(dt);
  updateShadow(dt);
  player.hitT = Math.max(0, player.hitT - dt);
  if (player.hitT <= 0) player.hp = Math.min(100, player.hp + 5 * dt);
  currentTarget = findTarget();
  updatePrompt();
  checkMissions();
  hudTimer += dt;
  if (hudTimer > 0.2) { hudTimer = 0; updateHud(); drawMinimap(); }
}
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!state.paused && !state.rotPaused) update(dt);
  renderer.render(scene, camera);
  if (shotReq) {
    shotReq = false;
    try {
      const a = document.createElement('a');
      a.href = canvas.toDataURL('image/png');
      a.download = 'dark-workshop-shot.png';
      document.body.appendChild(a); a.click(); a.remove();
      toast('تم التقاط الشاشة');
    } catch (err) { toast('ما قدر يحفظ الصورة بهذا المتصفح'); }
  }
  requestAnimationFrame(frame);
}

applyLayout();
resize();
applyQuality();
buildMinimapBase();
updateHud();
updateCamera(0);
requestAnimationFrame(frame);
