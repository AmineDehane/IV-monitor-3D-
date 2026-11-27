// ─────────────────────────────────────────────────────────────
//  MAIN — renderer, camera controller, interaction and the loop.
// ─────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { CONFIG } from './config.js';
import * as data from './data.js';
import { buildBuilding, applyFloorAlpha, updateBedVisual, updateRoomTints, DIM } from './building.js';
import * as ui from './ui.js';
import * as plan from './plan.js';

const L = CONFIG.LAYOUT;

// ── data ──
data.buildRegistry();
if (CONFIG.USE_SIMULATION) data.startSimulation();
else if (CONFIG.WEBSOCKET_URL) data.connectSensorSocket(CONFIG.WEBSOCKET_URL);

// ── renderer / scene ──
const stage = document.getElementById('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const labels = new CSS2DRenderer();
labels.setSize(innerWidth, innerHeight);
labels.domElement.className = 'labels';
stage.appendChild(labels.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(42, innerWidth / innerHeight, 0.5, 400);

scene.add(new THREE.HemisphereLight(0xe0ecff, 0x1e293b, 1.15));
const sun = new THREE.DirectionalLight(0xffffff, 1.5); sun.position.set(14, 30, 18); scene.add(sun);
const fill = new THREE.DirectionalLight(0xbcd4ff, 0.45); fill.position.set(-20, 10, -14); scene.add(fill);

// soft ground glow
{
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), grd = g.createRadialGradient(128, 128, 10, 128, 128, 128);
  grd.addColorStop(0, 'rgba(56,97,160,0.35)'); grd.addColorStop(0.5, 'rgba(30,58,110,0.15)'); grd.addColorStop(1, 'rgba(15,23,42,0)');
  g.fillStyle = grd; g.fillRect(0, 0, 256, 256);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }));
  ground.position.y = -L.SLAB_T - 0.05; scene.add(ground);
}

const B = buildBuilding(scene);
const N = B.floors.length;

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true; controls.dampingFactor = 0.08;
controls.minDistance = 3; controls.maxDistance = 140;
controls.maxPolarAngle = Math.PI * 0.495;
controls.screenSpacePanning = true;

// ── app state ──
const S = {
  view: 'building', floor: null, room: null, focusBed: null,
  gap: L.FLOOR_GAP, gapTarget: L.FLOOR_GAP,
  explode: false, hideOthers: false, labels: true, nurse: CONFIG.NURSE_RESPONSE.enabled,
  tour: null,
  mode: '3d',            // '3d' | 'plan'
};

// ── camera controller ──
let tween = null;
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function flyTo(pos, target, ms = CONFIG.CAMERA_MS) {
  if (tween) tween.resolve();
  controls.enableDamping = false; controls.update(); // flush any inertia
  controls.enabled = false;
  return new Promise((resolve) => {
    tween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, start: performance.now(), ms, resolve };
  });
}
function stepTween(now) {
  if (!tween) return;
  const k = Math.min(1, (now - tween.start) / tween.ms), e = ease(k);
  camera.position.lerpVectors(tween.p0, tween.p1, e);
  controls.target.lerpVectors(tween.t0, tween.t1, e);
  camera.lookAt(controls.target);
  if (k >= 1) {
    const r = tween.resolve; tween = null;
    controls.enabled = true; controls.enableDamping = true; controls.update(); r();
  }
}

const floorY = (i, gap = S.gapTarget) => i * gap;
const vHalf = () => THREE.MathUtils.degToRad(camera.fov / 2);

// shift camera+target so the subject is centred in the area not covered by panels
function compensate(pos, tgt, dist) {
  const ins = ui.insets();
  const wpp = (2 * dist * Math.tan(vHalf())) / innerHeight;
  const fwd = tgt.clone().sub(pos).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, camera.up).normalize();
  const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const dx = (ins.left - ins.right) / 2, dy = (ins.top - ins.bottom) / 2;
  const shift = right.multiplyScalar(-dx * wpp).add(up.multiplyScalar(dy * wpp));
  return { pos: pos.add(shift), tgt: tgt.add(shift) };
}
function fitDistance(halfW, halfH) {
  const ins = ui.insets();
  const w = Math.max(200, innerWidth - ins.left - ins.right), h = Math.max(200, innerHeight - ins.top - ins.bottom);
  const tv = Math.tan(vHalf()) * (h / innerHeight);
  const th = Math.tan(vHalf()) * (w / innerHeight);
  return Math.max(halfH / tv, halfW / th);
}

function fitSphere(r) {
  const ins = ui.insets();
  const w = Math.max(200, innerWidth - ins.left - ins.right), h = Math.max(200, innerHeight - ins.top - ins.bottom);
  const a = Math.min(Math.atan(Math.tan(vHalf()) * (h / innerHeight)), Math.atan(Math.tan(vHalf()) * (w / innerHeight)));
  return r / Math.sin(a);
}
function buildingFrame() {
  const h = (N - 1) * S.gapTarget + 2.2;
  const tgt = new THREE.Vector3(0, h / 2 - 0.6, 0);
  const r = Math.sqrt((DIM.SW / 2) ** 2 + (h / 2) ** 2 + (DIM.SD / 2) ** 2);
  const dist = fitSphere(r) * 1.0;
  const dir = new THREE.Vector3(0.62, 0.52, 0.78).normalize();
  return compensate(tgt.clone().add(dir.multiplyScalar(dist)), tgt, dist);
}
function floorFrame(i) {
  const tgt = new THREE.Vector3(0, floorY(i) + 0.4, 0);
  const dist = fitDistance(DIM.SW / 2 + 0.6, DIM.SD / 2 + 1.4) * 1.04;
  const dir = new THREE.Vector3(0, 1, 0.2).normalize();
  return compensate(tgt.clone().add(dir.multiplyScalar(dist)), tgt, dist);
}
function roomFrame(roomId) {
  const fl = B.floors.find((f) => f.rooms.some((r) => r.id === roomId));
  const r = fl.rooms.find((x) => x.id === roomId);
  const tgt = new THREE.Vector3(r.x, floorY(fl.index) + 0.9, r.z - r.sign * 0.4);
  const dist = Math.max(8.5, fitDistance(L.ROOM_W / 2 + 0.8, L.ROOM_D / 2 + 0.6) * 1.2);
  const dir = new THREE.Vector3(0.38, 0.82, -r.sign * 0.95).normalize();
  return compensate(tgt.clone().add(dir.multiplyScalar(dist)), tgt, dist);
}

// ── views ──
function setAlphaTargets() {
  B.floors.forEach((f) => {
    let a = 1;
    if (S.view !== 'building') {
      if (f.index > S.floor) a = 0;
      else if (f.index !== S.floor && S.hideOthers) a = 0;
    }
    f.alphaTarget = a;
  });
}
function refreshLabelVisibility() {
  B.floors.forEach((f) => {
    const active = S.view !== 'building' && f.index === S.floor;
    const shown = f.alphaTarget > 0.5;
    f.badge.visible = shown && (S.view === 'building' || active);
    f.rooms.forEach((r) => { r.labelObj.visible = active && S.labels; });
  });
  B.beds.forEach((v) => {
    const f = B.floors[v.floorIndex];
    const active = S.view !== 'building' && v.floorIndex === S.floor;
    const bed = data.getBed(v.id);
    v.label.visible = active && S.labels;
    v.marker.visible = f.alphaTarget > 0.5 && (S.view === 'building' || active) && data.rank(bed.status) >= 2;
  });
}
function placeOutline(mesh, roomId) {
  if (!roomId) { mesh.visible = false; return; }
  const fl = B.floors.find((f) => f.rooms.some((r) => r.id === roomId));
  const r = fl.rooms.find((x) => x.id === roomId);
  fl.group.add(mesh);
  mesh.position.set(r.x, 0.045, r.z);
  mesh.visible = true;
}
function placeBedSelect(bedId) {
  const v = bedId && B.beds.get(bedId);
  if (!v) { B.bedSelect.visible = false; return; }
  v.group.add(B.bedSelect); B.bedSelect.visible = true;
}

function goBuilding() {
  S.view = 'building'; S.floor = null; S.room = null; S.focusBed = null;
  setAlphaTargets(); refreshLabelVisibility();
  placeOutline(B.selectOutline, null); placeBedSelect(null);
  ui.setView('building');
  const f = buildingFrame();
  return flyTo(f.pos, f.tgt);
}
function enterFloor(i) {
  S.view = 'floor'; S.floor = i; S.room = null; S.focusBed = null;
  setAlphaTargets(); refreshLabelVisibility();
  placeOutline(B.selectOutline, null); placeBedSelect(null);
  ui.setView('floor', i);
  const f = floorFrame(i);
  return flyTo(f.pos, f.tgt);
}
function enterRoom(roomId, bedId = null) {
  const room = data.getRoom(roomId);
  const same = S.view === 'room' && S.room === roomId;
  S.view = 'room'; S.floor = room.floorIndex; S.room = roomId; S.focusBed = bedId;
  setAlphaTargets(); refreshLabelVisibility();
  placeOutline(B.selectOutline, roomId); placeBedSelect(bedId);
  if (!same) ui.setView('room', room.floorIndex, roomId, bedId);
  ui.focusBedCard(bedId);
  if (same) return Promise.resolve();
  const f = roomFrame(roomId);
  return flyTo(f.pos, f.tgt);
}
function focusBed(bedId) {
  S.focusBed = bedId; placeBedSelect(bedId); ui.focusBedCard(bedId); ui.refresh();
}
function back() {
  if (S.view === 'room') enterFloor(S.floor);
  else if (S.view === 'floor') goBuilding();
}
function reframe() {
  const f = S.view === 'building' ? buildingFrame() : S.view === 'floor' ? floorFrame(S.floor) : roomFrame(S.room);
  flyTo(f.pos, f.tgt, 700);
}

// ── fly-through tour ──
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function startTour() {
  if (S.tour) return stopTour();
  const tok = (S.tour = { cancelled: false });
  ui.setTour(true, 0);
  if (S.view !== 'building') { await goBuilding(); await sleep(500); }
  for (let i = 0; i < N; i++) {
    if (tok.cancelled) return;
    ui.setTour(true, i);
    await enterFloor(i);
    await sleep(CONFIG.TOUR_PAUSE_MS);
  }
  if (tok.cancelled) return;
  ui.setTour(true, -1);
  await goBuilding();
  stopTour();
}
function stopTour() { if (S.tour) S.tour.cancelled = true; S.tour = null; ui.setTour(false); }

// ── 3D ⇄ floor plan ──
function setMode(mode) {
  if (mode === S.mode) return;
  stopTour();
  S.mode = mode;
  ui.setMode(mode);
  if (mode === 'plan') {
    plan.select(S.view !== 'building' && S.floor != null ? S.floor : 'all');
    closePlanRoom();
    plan.update();
  } else {
    ui.closePlanRoom();
    plan.setOpenRoom(null, null);
    ui.setView(S.view, S.floor, S.room, S.focusBed);
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
  }
}
function openPlanRoom(roomId, bedId = null) {
  const room = data.getRoom(roomId);
  if (plan.getSelected() !== 'all' && plan.getSelected() !== room.floorIndex) plan.select(room.floorIndex);
  plan.setOpenRoom(roomId, bedId);
  ui.openPlanRoom(roomId, bedId);
}
function closePlanRoom() { ui.closePlanRoom(); plan.setOpenRoom(null, null); }
const isPlan = () => S.mode === 'plan';

// ── UI wiring ──
ui.initUI({
  onFloor: (i) => { stopTour(); isPlan() ? plan.select(i) : enterFloor(i); document.body.classList.remove('menu-open'); },
  onBuilding: () => { stopTour(); goBuilding(); },
  onRoom: (roomId, bedId) => { stopTour(); isPlan() ? openPlanRoom(roomId, bedId) : enterRoom(roomId, bedId); },
  onBed: (bedId) => { if (isPlan()) { plan.setOpenRoom(data.getBed(bedId).roomId, bedId); ui.focusBedCard(bedId); } else focusBed(bedId); },
  onCloseRoom: () => closePlanRoom(),
  onMode: (m) => setMode(m),
  onBack: () => { stopTour(); back(); },
  onTour: (start = true) => (start ? startTour() : stopTour()),
  onSpeed: (s) => data.setSpeed(s),
  onAck: (id) => { data.acknowledge(id); },
  onReplace: (id) => { data.replaceBag(id); ui.info(`Bag replaced on ${id} — 500 mL`); },
  onToggle: (key, on) => {
    if (key === 'explode') { S.explode = on; S.gapTarget = on ? L.FLOOR_GAP_EXPLODED : L.FLOOR_GAP; reframe(); }
    if (key === 'hideOthers') { S.hideOthers = on; setAlphaTargets(); refreshLabelVisibility(); }
    if (key === 'labels') { S.labels = on; refreshLabelVisibility(); }
    if (key === 'nurse') { CONFIG.NURSE_RESPONSE.enabled = on; }
  },
});
plan.initPlan({ onRoom: (roomId, bedId) => openPlanRoom(roomId, bedId) });
ui.setTogglesFromState({ explode: S.explode, hideOthers: S.hideOthers, labels: S.labels, nurse: S.nurse });

// floor badges are clickable
B.floors.forEach((f) => {
  f.badgeEl.addEventListener('click', (e) => { e.stopPropagation(); stopTour(); enterFloor(f.index); });
  ui.renderBadge(f.badgeEl, f.index);
});

data.on('tick', () => {
  ui.refresh();
  if (isPlan()) plan.update();
  B.floors.forEach((f) => ui.renderBadge(f.badgeEl, f.index));
  refreshLabelVisibility();
});
data.on('change', () => {
  ui.refresh();
  if (isPlan()) plan.update();
  B.floors.forEach((f) => ui.renderBadge(f.badgeEl, f.index));
  refreshLabelVisibility();
});
data.on('alert', (bed) => ui.toast(bed, () => { stopTour(); isPlan() ? openPlanRoom(bed.roomId, bed.id) : enterRoom(bed.roomId, bed.id); }));

// ── picking ──
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
function pick(clientX, clientY) {
  ndc.set((clientX / innerWidth) * 2 - 1, -(clientY / innerHeight) * 2 + 1);
  ray.setFromCamera(ndc, camera);
  const hits = ray.intersectObjects(B.pickables, false);
  for (const h of hits) {
    const ud = h.object.userData;
    const fl = B.floors[ud.floorIndex];
    if (!fl.group.visible || fl.alphaTarget < 0.5) continue;
    if (ud.type === 'bedInst') {
      const bedId = ud.bedIds[h.instanceId];
      return { type: 'bed', floorIndex: ud.floorIndex, bedId, roomId: data.getBed(bedId).roomId };
    }
    return { ...ud };
  }
  return null;
}

let down = null, hoverRoom = null, hoverFloor = null;
const el = renderer.domElement;
el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; if (S.tour) stopTour(); });
el.addEventListener('wheel', () => { if (S.tour) stopTour(); }, { passive: true });
el.addEventListener('pointerup', (e) => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || e.button !== 0) return;
  down = null;
  const h = pick(e.clientX, e.clientY);
  if (!h) return;
  if (S.view === 'building') return enterFloor(h.floorIndex);
  if (h.floorIndex !== S.floor) return enterFloor(h.floorIndex);
  if (S.view === 'floor') { if (h.roomId) enterRoom(h.roomId, h.bedId || null); return; }
  if (S.view === 'room') {
    if (h.roomId && h.roomId !== S.room) return enterRoom(h.roomId, h.bedId || null);
    if (h.bedId) focusBed(h.bedId);
  }
});
el.addEventListener('pointermove', (e) => {
  if (e.buttons) { ui.hideTooltip(); return; }
  const h = tween ? null : pick(e.clientX, e.clientY);
  setHover(h);
  if (!h) { ui.hideTooltip(); el.style.cursor = ''; return; }
  el.style.cursor = 'pointer';
  if (h.bedId && S.view !== 'building') ui.showBedTooltip(data.getBed(h.bedId), e.clientX, e.clientY);
  else if (S.view === 'building' || h.floorIndex !== S.floor) ui.showFloorTooltip(h.floorIndex, e.clientX, e.clientY);
  else if (h.roomId) ui.showRoomTooltip(data.getRoom(h.roomId), e.clientX, e.clientY);
  else ui.hideTooltip();
});
el.addEventListener('pointerleave', () => { setHover(null); ui.hideTooltip(); });

function setHover(h) {
  const fi = h && (S.view === 'building' || h.floorIndex !== S.floor) ? h.floorIndex : null;
  if (fi !== hoverFloor) {
    if (hoverFloor != null) B.floors[hoverFloor].M.slab.emissive.setHex(0x000000);
    if (fi != null) { const m = B.floors[fi].M.slab; m.emissive.setHex(0x2563eb); m.emissiveIntensity = 0.35; }
    hoverFloor = fi;
  }
  const rid = h && S.view !== 'building' && h.floorIndex === S.floor && h.roomId && h.roomId !== S.room ? h.roomId : null;
  if (rid !== hoverRoom) {
    B.floors.forEach((f) => f.rooms.forEach((r) => { r.hover = r.id === rid; }));
    placeOutline(B.hoverOutline, rid);
    hoverRoom = rid;
  }
}

addEventListener('keydown', (e) => {
  if (e.target.closest?.('input, textarea')) return;
  if (e.key === 'v' || e.key === 'V') return setMode(isPlan() ? '3d' : 'plan');
  if (isPlan()) {
    if (e.key === 'Escape') { if (document.body.classList.contains('plan-room')) closePlanRoom(); else plan.select('all'); }
    else if (/^[1-9]$/.test(e.key) && +e.key <= N) plan.select(+e.key - 1);
    else if (e.key === '0' || e.key === 'a') plan.select('all');
    return;
  }
  if (S.tour && e.key !== 't') stopTour();
  if (e.key === 'Escape') back();
  else if (/^[1-9]$/.test(e.key) && +e.key <= N) enterFloor(+e.key - 1);
  else if (e.key === 'b') goBuilding();
  else if (e.key === 't') startTour();
  else if (e.key === 'e') { const inp = document.querySelector('[data-toggle="explode"]'); inp.checked = !inp.checked; inp.dispatchEvent(new Event('change')); }
  else if (e.key === 'h') { const inp = document.querySelector('[data-toggle="hideOthers"]'); inp.checked = !inp.checked; inp.dispatchEvent(new Event('change')); }
});

addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); labels.setSize(innerWidth, innerHeight);
});

// ── main loop ──
let last = performance.now(), t = 0, tintTimer = 0;
function frame(now) {
  const dt = Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now; t += dt;

  // explode animation
  S.gap += (S.gapTarget - S.gap) * (1 - Math.exp(-dt * 6));
  B.floors.forEach((f) => {
    f.group.position.y = f.index * S.gap;
    f.alpha += (f.alphaTarget - f.alpha) * (1 - Math.exp(-dt * 7));
    if (Math.abs(f.alpha - f.alphaTarget) < 0.003) f.alpha = f.alphaTarget;
    applyFloorAlpha(f);
  });

  stepTween(now);
  if (!tween) controls.update();

  B.beds.forEach((v) => {
    const f = B.floors[v.floorIndex];
    if (f.group.visible) updateBedVisual(v, data.getBed(v.id), t, dt, f.alpha);
  });
  tintTimer += dt;
  if (tintTimer > 0.05) { tintTimer = 0; B.floors.forEach((f) => f.group.visible && updateRoomTints(f)); }

  if (!isPlan()) {
    renderer.render(scene, camera);
    labels.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

ui.setView('building');
const f0 = buildingFrame();
camera.position.copy(f0.pos); controls.target.copy(f0.tgt); controls.update();
ui.refresh();
refreshLabelVisibility();
requestAnimationFrame(frame);

// expose for debugging / sensor tests in the console:  iv.updateBagReading('302-A', 45)
window.iv = { ...data, enterFloor, enterRoom, goBuilding, setMode, plan, S };
