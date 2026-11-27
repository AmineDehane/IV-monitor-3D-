// ─────────────────────────────────────────────────────────────
//  SCENE BUILDER — floors, rooms, beds, IV poles and bags.
//  Static parts are instanced/merged per floor to keep draw calls low;
//  only bags, liquid, rings and labels are per-bed objects.
// ─────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CONFIG, STATUS_META } from './config.js';
import { floors as floorData, beds as bedData, roomWorst } from './data.js';

const L = CONFIG.LAYOUT;
const W = CONFIG.ROOMS_PER_SIDE * L.ROOM_W;          // interior length
const D = 2 * L.ROOM_D + L.HALL_W;                     // interior depth
export const DIM = { W, D, SW: W + 2 * L.MARGIN, SD: D + 2 * L.MARGIN };

// bag geometry constants (bed-local, head of bed toward −z)
const POLE = new THREE.Vector3(0.72, 0, -0.75);
const BAG = { x: 0.56, cy: 1.72, h: 0.42, w: 0.26, d: 0.07 };

const statusColor = Object.fromEntries(Object.entries(STATUS_META).map(([k, v]) => [k, new THREE.Color(v.color)]));
const ROOM_TINT = {
  normal: new THREE.Color('#e9eef4'), low: new THREE.Color('#f7ecd2'),
  critical: new THREE.Color('#f6d9da'), alarm: new THREE.Color('#f6d2d6'),
};

function boxG(w, h, d, x, y, z) { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; }
function cylG(r, h, x, y, z, seg = 14) { const g = new THREE.CylinderGeometry(r, r, h, seg); g.translate(x, y, z); return g; }

function radialTexture(inner, outer) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner); g.addColorStop(1, outer);
  ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const shadowTex = radialTexture('rgba(15,23,42,0.42)', 'rgba(15,23,42,0)');

// Shared bed-part geometries (bed-local)
const BED_PARTS = {
  frame:    boxG(0.95, 0.3, 2.05, 0, 0.35, 0),
  mattress: boxG(0.9, 0.16, 1.95, 0, 0.58, 0),
  pillow:   boxG(0.62, 0.1, 0.34, 0, 0.71, -0.72),
  blanket:  boxG(0.94, 0.07, 1.15, 0, 0.69, 0.36),
  board:    mergeGeometries([boxG(0.98, 0.55, 0.06, 0, 0.62, -1.04), boxG(0.98, 0.32, 0.05, 0, 0.5, 1.04)]),
  pole:     mergeGeometries([cylG(0.022, 2.0, POLE.x, 1.0, POLE.z, 10), boxG(0.32, 0.025, 0.025, POLE.x - 0.1, 1.97, POLE.z)]),
  poleBase: cylG(0.2, 0.04, POLE.x, 0.02, POLE.z, 20),
};

function makeMaterials() {
  return {
    slab: new THREE.MeshStandardMaterial({ color: 0x7f8b9d, roughness: 0.85 }),
    hall: new THREE.MeshStandardMaterial({ color: 0xd4dbe4, roughness: 0.9 }),
    stripe: new THREE.MeshStandardMaterial({ color: 0x9fb0c4, roughness: 0.9 }),
    wall: new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.75 }),
    wallCap: new THREE.MeshStandardMaterial({ color: 0x5b6b80, roughness: 0.6 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x9aa6b6, metalness: 0.35, roughness: 0.45 }),
    mattress: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9 }),
    pillow: new THREE.MeshStandardMaterial({ color: 0xeef2f7, roughness: 0.95 }),
    blanket: new THREE.MeshStandardMaterial({ color: 0x86b7e8, roughness: 0.95 }),
    board: new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.6 }),
    pole: new THREE.MeshStandardMaterial({ color: 0xd0d7e1, metalness: 0.8, roughness: 0.25 }),
    poleBase: new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.4, roughness: 0.5 }),
    bag: new THREE.MeshPhysicalMaterial({ color: 0xeaf4ff, roughness: 0.12, transparent: true, opacity: 0.36, depthWrite: false }),
    tube: new THREE.MeshStandardMaterial({ color: 0xdbeafe, transparent: true, opacity: 0.8, roughness: 0.3 }),
    shadow: new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
  };
}

function label(className, html, center = [0.5, 0.5]) {
  // CSS2DRenderer drives the wrapper's transform; animations live on the inner element
  const wrap = document.createElement('div');
  wrap.className = `l2d ${className}-wrap`;
  const el = document.createElement('div');
  el.className = className;
  el.innerHTML = html;
  wrap.appendChild(el);
  const obj = new CSS2DObject(wrap);
  obj.center.set(center[0], center[1]);
  return { obj, el };
}

// Room centre + orientation in floor-local coords
export function roomLayout(room) {
  const x = -W / 2 + L.ROOM_W * (room.slot + 0.5);
  const sign = room.side === 0 ? -1 : 1;                // north rooms at −z, south at +z
  const z = sign * (L.HALL_W / 2 + L.ROOM_D / 2);
  return { x, z, sign };
}

function bedTransform(room, b) {
  const { x, sign } = roomLayout(room);
  const n = room.bedIds.length;
  const off = n === 1 ? 0 : (b - (n - 1) / 2) * 2.0;
  const outer = sign * (L.HALL_W / 2 + L.ROOM_D);
  const bz = outer - sign * (L.WALL_T / 2 + 1.12);
  return { pos: new THREE.Vector3(x + off, 0, bz), rotY: sign < 0 ? 0 : Math.PI };
}

export function buildBuilding(scene) {
  const out = { floors: [], beds: new Map(), pickables: [] };

  // shared geometries for dynamic per-bed parts
  const bagGeo = new THREE.BoxGeometry(BAG.w, BAG.h, BAG.d);
  const liquidGeo = new THREE.BoxGeometry(BAG.w - 0.04, BAG.h - 0.05, BAG.d - 0.02); liquidGeo.translate(0, (BAG.h - 0.05) / 2, 0);
  const ringGeo = new THREE.RingGeometry(0.26, 0.37, 40); ringGeo.rotateX(-Math.PI / 2);
  const haloGeo = new THREE.RingGeometry(1.12, 1.32, 64); haloGeo.rotateX(-Math.PI / 2); haloGeo.scale(0.64, 1, 1);
  const roomFloorGeo = new THREE.PlaneGeometry(L.ROOM_W - L.WALL_T, L.ROOM_D - L.WALL_T); roomFloorGeo.rotateX(-Math.PI / 2);

  floorData.forEach((fd) => {
    const fi = fd.index;
    const group = new THREE.Group();
    group.name = `floor-${fd.number}`;
    scene.add(group);
    const M = makeMaterials();
    const fade = [];   // materials faded together when the floor hides
    Object.values(M).forEach((m) => fade.push(m));

    // slab
    const slab = new THREE.Mesh(new THREE.BoxGeometry(DIM.SW, L.SLAB_T, DIM.SD), M.slab);
    slab.position.y = -L.SLAB_T / 2;
    slab.userData = { type: 'floor', floorIndex: fi };
    group.add(slab);
    out.pickables.push(slab);

    // hallway + centre stripe
    const hall = new THREE.Mesh(new THREE.PlaneGeometry(W, L.HALL_W).rotateX(-Math.PI / 2), M.hall);
    hall.position.y = 0.01; hall.userData = { type: 'floor', floorIndex: fi };
    group.add(hall); out.pickables.push(hall);
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(W - 1, 0.08).rotateX(-Math.PI / 2), M.stripe);
    stripe.position.y = 0.02; group.add(stripe);

    // walls (merged) + dark caps so walls read clearly from above
    const wallGeos = [], capGeos = [];
    const addWall = (w, d, x, z) => {
      wallGeos.push(boxG(w, L.WALL_H, d, x, L.WALL_H / 2, z));
      capGeos.push(boxG(w + 0.002, 0.03, d + 0.002, x, L.WALL_H + 0.015, z));
    };
    for (const sign of [-1, 1]) {
      const outerZ = sign * (L.HALL_W / 2 + L.ROOM_D);
      addWall(W + L.WALL_T, L.WALL_T, 0, outerZ);                                     // exterior wall
      for (let k = 0; k <= CONFIG.ROOMS_PER_SIDE; k++) {                               // partitions
        addWall(L.WALL_T, L.ROOM_D, -W / 2 + k * L.ROOM_W, sign * (L.HALL_W / 2 + L.ROOM_D / 2));
      }
      for (let i = 0; i < CONFIG.ROOMS_PER_SIDE; i++) {                                // hallway wall with door
        const x0 = -W / 2 + i * L.ROOM_W, cx = x0 + L.ROOM_W / 2, door = 1.1;
        const seg = (L.ROOM_W - door) / 2;
        addWall(seg, L.WALL_T, x0 + seg / 2, sign * L.HALL_W / 2);
        addWall(seg, L.WALL_T, cx + door / 2 + seg / 2, sign * L.HALL_W / 2);
      }
    }
    group.add(new THREE.Mesh(mergeGeometries(wallGeos), M.wall));
    group.add(new THREE.Mesh(mergeGeometries(capGeos), M.wallCap));

    // instanced static bed parts
    const bedsHere = [];
    fd.rooms.forEach((room) => room.bedIds.forEach((id, b) => bedsHere.push({ room, id, b, ...bedTransform(room, b) })));
    const inst = {};
    const mat4 = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1);
    for (const [part, geo] of Object.entries(BED_PARTS)) {
      const im = new THREE.InstancedMesh(geo, M[part], bedsHere.length);
      bedsHere.forEach((bh, i) => {
        q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, bh.rotY);
        im.setMatrixAt(i, mat4.compose(bh.pos, q, one));
      });
      im.userData = { type: 'bedInst', floorIndex: fi, bedIds: bedsHere.map((b) => b.id) };
      group.add(im); inst[part] = im;
      if (part === 'frame' || part === 'mattress' || part === 'blanket' || part === 'pillow') out.pickables.push(im);
    }

    // merged: drip lines + contact shadows
    const tubeGeos = [], shadowGeos = [];
    bedsHere.forEach((bh) => {
      q.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, bh.rotY);
      mat4.compose(bh.pos, q, one);
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(BAG.x, BAG.cy - BAG.h / 2 - 0.12, POLE.z),
        new THREE.Vector3(BAG.x - 0.02, 1.05, POLE.z + 0.2),
        new THREE.Vector3(0.38, 0.8, -0.05),
        new THREE.Vector3(0.24, 0.73, 0.15),
      ]);
      const tube = new THREE.TubeGeometry(curve, 20, 0.009, 6); tube.applyMatrix4(mat4); tubeGeos.push(tube);
      const chamber = cylG(0.026, 0.1, BAG.x, BAG.cy - BAG.h / 2 - 0.06, POLE.z, 10); chamber.applyMatrix4(mat4); tubeGeos.push(chamber);
      const sh = new THREE.PlaneGeometry(1.5, 2.7).rotateX(-Math.PI / 2); sh.translate(0, 0.025, 0); sh.applyMatrix4(mat4); shadowGeos.push(sh);
      const sp = new THREE.PlaneGeometry(0.6, 0.6).rotateX(-Math.PI / 2); sp.translate(POLE.x, 0.026, POLE.z); sp.applyMatrix4(mat4); shadowGeos.push(sp);
    });
    group.add(new THREE.Mesh(mergeGeometries(tubeGeos), M.tube));
    const shadows = new THREE.Mesh(mergeGeometries(shadowGeos), M.shadow); shadows.renderOrder = -1; group.add(shadows);

    // rooms: floors (tinted by worst status), labels
    const rooms = fd.rooms.map((room) => {
      const { x, z, sign } = roomLayout(room);
      const mat = new THREE.MeshStandardMaterial({ color: ROOM_TINT.normal.clone(), roughness: 0.9 });
      fade.push(mat);
      const floorMesh = new THREE.Mesh(roomFloorGeo, mat);
      floorMesh.position.set(x, 0.01, z);
      floorMesh.userData = { type: 'room', floorIndex: fi, roomId: room.id };
      group.add(floorMesh); out.pickables.push(floorMesh);
      const rl = label('room-label', room.id);
      rl.obj.position.set(x, 0.06, sign * (L.HALL_W / 2 + 0.55));
      group.add(rl.obj);
      return { ...room, x, z, sign, floorMesh, mat, labelObj: rl.obj, tint: 'normal', hover: false };
    });

    // per-bed dynamic objects
    bedsHere.forEach((bh) => {
      const g = new THREE.Group();
      g.position.copy(bh.pos); g.rotation.y = bh.rotY;
      group.add(g);
      const ud = { type: 'bed', floorIndex: fi, roomId: bh.room.id, bedId: bh.id };

      const liquidMat = new THREE.MeshStandardMaterial({ color: statusColor.normal.clone(), emissive: statusColor.normal.clone(), emissiveIntensity: 0.2, roughness: 0.3 });
      fade.push(liquidMat);
      const liquid = new THREE.Mesh(liquidGeo, liquidMat);
      liquid.position.set(BAG.x, BAG.cy - BAG.h / 2 + 0.025, POLE.z);
      liquid.userData = ud;
      const bag = new THREE.Mesh(bagGeo, M.bag);
      bag.position.set(BAG.x, BAG.cy, POLE.z);
      bag.renderOrder = 2; bag.userData = ud;
      g.add(liquid, bag);
      out.pickables.push(bag, liquid);

      const ringMat = new THREE.MeshBasicMaterial({ color: statusColor.normal.clone(), transparent: true, opacity: 0.9, depthWrite: false });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(POLE.x, 0.03, POLE.z); ring.renderOrder = 1;
      const haloMat = new THREE.MeshBasicMaterial({ color: statusColor.alarm.clone(), transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
      const halo = new THREE.Mesh(haloGeo, haloMat);
      halo.position.y = 0.035; halo.renderOrder = 1; halo.visible = false;
      g.add(ring, halo);

      const mk = label('bed-marker', '!');
      mk.obj.position.set(BAG.x, 2.28, POLE.z); mk.obj.visible = false;
      const bl = label('bed-label', `<i></i><span class="bl-id">${bh.room.id}-${bh.id.slice(-1)}</span><b>--%</b>`);
      bl.obj.position.set(0, 0.95, 1.35); bl.obj.visible = false;
      g.add(mk.obj, bl.obj);

      out.beds.set(bh.id, {
        id: bh.id, floorIndex: fi, roomId: bh.room.id, group: g,
        liquid, liquidMat, bag, ring, ringMat, halo, haloMat,
        marker: mk.obj, markerEl: mk.el, label: bl.obj, labelEl: bl.el, labelPct: bl.el.querySelector('b'),
        shownPct: bedData.get(bh.id).pct, lastStatus: null, lastAck: null, lastPctText: '',
      });
    });

    // floor badge — anchored at the floor's top-right corner (+x, −z)
    const badge = label('floor-badge', '', [1, 1]);
    badge.obj.position.set(DIM.SW / 2, L.WALL_H + 0.25, -DIM.SD / 2);
    badge.el.dataset.floor = fi;
    group.add(badge.obj);

    // remember base opacities for fading
    fade.forEach((m) => { m.userData.base = { opacity: m.opacity, transparent: m.transparent, depthWrite: m.depthWrite }; });

    out.floors.push({ index: fi, number: fd.number, group, M, fade, slab, rooms, badge: badge.obj, badgeEl: badge.el, alpha: 1, alphaTarget: 1, appliedAlpha: 1 });
  });

  // shared selection / hover outlines (re-parented to whichever floor is active)
  const outline = (color, opacity) => {
    const t = 0.08, w = L.ROOM_W - 0.2, d = L.ROOM_D - 0.2;
    const g = mergeGeometries([
      boxG(w, 0.02, t, 0, 0, -d / 2), boxG(w, 0.02, t, 0, 0, d / 2),
      boxG(t, 0.02, d, -w / 2, 0, 0), boxG(t, 0.02, d, w / 2, 0, 0),
    ]);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }));
    m.visible = false; m.renderOrder = 3; return m;
  };
  out.hoverOutline = outline(0x60a5fa, 0.6);
  out.selectOutline = outline(0x3b82f6, 1);
  const selRingGeo = new THREE.RingGeometry(1.36, 1.46, 64); selRingGeo.rotateX(-Math.PI / 2); selRingGeo.scale(0.64, 1, 1);
  out.bedSelect = new THREE.Mesh(selRingGeo, new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.95, depthWrite: false }));
  out.bedSelect.position.y = 0.04; out.bedSelect.visible = false; out.bedSelect.renderOrder = 3;

  return out;
}

// ── per-frame visual updates ──
export function applyFloorAlpha(floor) {
  const a = floor.alpha;
  if (Math.abs(a - floor.appliedAlpha) < 0.002) return;
  const opaque = a > 0.999;
  floor.fade.forEach((m) => {
    const b = m.userData.base;
    const wantTransparent = opaque ? b.transparent : true;
    if (m.transparent !== wantTransparent) { m.transparent = wantTransparent; m.needsUpdate = true; }
    m.opacity = b.opacity * (opaque ? 1 : a);
    m.depthWrite = opaque ? b.depthWrite : false;
  });
  floor.appliedAlpha = opaque ? 1 : a;
  floor.group.visible = a > 0.02;
}

export function updateRoomTints(floor) {
  floor.rooms.forEach((r) => {
    const w = roomWorst(r);
    r.tint = w;
    const target = r.hover ? new THREE.Color('#d6e6fb') : ROOM_TINT[w];
    r.mat.color.lerp(target, 0.25);
  });
}

export function updateBedVisual(vis, bed, time, dt, floorAlpha) {
  // smooth level changes (incl. refill animation)
  vis.shownPct += (bed.pct - vis.shownPct) * Math.min(1, dt * 4);
  const p = Math.max(0, vis.shownPct) / 100;
  vis.liquid.scale.y = Math.max(0.002, p);
  vis.liquid.visible = p > 0.002;

  const st = bed.status;
  if (st !== vis.lastStatus) {
    vis.liquidMat.color.copy(statusColor[st]);
    vis.liquidMat.emissive.copy(statusColor[st]);
    vis.ringMat.color.copy(statusColor[st]);
    vis.labelEl.dataset.status = st;
    vis.markerEl.dataset.status = st;
    vis.lastStatus = st;
  }
  if (bed.acked !== vis.lastAck) { vis.markerEl.classList.toggle('acked', bed.acked); vis.labelEl.classList.toggle('acked', bed.acked); vis.lastAck = bed.acked; }

  const pulse = 0.5 + 0.5 * Math.sin(time * 7);
  let ei = 0.18, ringOp = 0.85, haloOp = 0;
  if (st === 'low') ei = 0.25;
  if (st === 'critical') { ei = 0.45; ringOp = 0.95; }
  if (st === 'alarm') {
    if (bed.acked) { ei = 0.5; haloOp = 0.35; }
    else { ei = 0.3 + 0.9 * pulse; ringOp = 0.5 + 0.5 * pulse; haloOp = 0.25 + 0.75 * pulse; }
  }
  vis.liquidMat.emissiveIntensity = ei;
  vis.ringMat.opacity = ringOp * floorAlpha;
  vis.halo.visible = haloOp > 0 && floorAlpha > 0.02;
  vis.haloMat.opacity = haloOp * floorAlpha;

  const txt = `${Math.round(bed.pct)}%`;
  if (txt !== vis.lastPctText) { vis.labelPct.textContent = txt; vis.lastPctText = txt; }
}
