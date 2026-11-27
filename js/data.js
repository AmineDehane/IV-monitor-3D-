// ─────────────────────────────────────────────────────────────
//  DATA LAYER — bed registry, load cell → volume maths, alerts,
//  and the simulation. The UI only ever reads from here.
//
//  Real sensors: call updateBagReading(bedId, weight_g) for each
//  reading (see connectSensorSocket at the bottom) and set
//  CONFIG.USE_SIMULATION = false.
// ─────────────────────────────────────────────────────────────
import { CONFIG, STATUS_META } from './config.js';

const T = CONFIG.THRESHOLDS;

// Seeded PRNG so the demo ward looks the same on every load
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = mulberry32(CONFIG.SEED);
const between = (a, b) => a + rand() * (b - a);

export const beds = new Map();   // bedId → bed record
export const floors = [];        // [{ index, number, rooms: [{ id, index, side, slot, bedIds }] }]

// ── tiny event bus ──
const handlers = { tick: new Set(), alert: new Set(), change: new Set(), replaced: new Set() };
export function on(evt, fn) { handlers[evt].add(fn); return () => handlers[evt].delete(fn); }
function emit(evt, ...args) { handlers[evt].forEach((fn) => fn(...args)); }

export const rank = (s) => STATUS_META[s].rank;

export function statusFromPct(p) {
  if (p < T.ALARM) return 'alarm';
  if (p < T.CRITICAL) return 'critical';
  if (p < T.LOW) return 'low';
  return 'normal';
}
const leaveThreshold = { alarm: T.ALARM, critical: T.CRITICAL, low: T.LOW };

// ── registry ──
export function buildRegistry() {
  const letters = 'ABCD';
  for (let f = 0; f < CONFIG.FLOORS; f++) {
    const floor = { index: f, number: f + 1, rooms: [] };
    for (let side = 0; side < 2; side++) {
      for (let slot = 0; slot < CONFIG.ROOMS_PER_SIDE; slot++) {
        const index = side * CONFIG.ROOMS_PER_SIDE + slot;
        const id = String((f + 1) * 100 + index + 1);
        const room = { id, index, side, slot, floorIndex: f, bedIds: [] };
        for (let b = 0; b < CONFIG.BEDS_PER_ROOM; b++) {
          const bedId = `${id}-${letters[b]}`;
          room.bedIds.push(bedId);
          beds.set(bedId, {
            id: bedId, floorIndex: f, floorNum: f + 1, roomId: id, letter: letters[b], bedIndex: b,
            capacity: CONFIG.BAG_CAPACITY_ML,
            weight: 0, volume: 0, pct: 0, dripRate: 0, etaMin: Infinity,
            status: 'normal', acked: false, alarmSince: null, updatedAt: 0, history: [],
          });
        }
        floor.rooms.push(room);
      }
    }
    floors.push(floor);
  }
}

export const getBed = (id) => beds.get(id);
export const getRoom = (roomId) => {
  for (const f of floors) for (const r of f.rooms) if (r.id === roomId) return r;
  return null;
};

// ── core: one load cell reading in, derived state out ──
//  opts.dripRate  — optional pump-reported rate (mL/hr); otherwise estimated from the weight trend
//  opts.time      — reading timestamp in ms (sim time or Date.now())
//  opts.silent    — don't raise alerts (used for initial load)
export function updateBagReading(bedId, weight_g, opts = {}) {
  const bed = beds.get(bedId);
  if (!bed) return null;
  const t = opts.time ?? Date.now();

  const vol = Math.max(0, Math.min(bed.capacity, (weight_g - CONFIG.EMPTY_BAG_G) / CONFIG.SALINE_DENSITY));
  bed.weight = weight_g;
  bed.volume = vol;
  bed.pct = (vol / bed.capacity) * 100;
  bed.updatedAt = t;

  if (opts.dripRate != null) {
    bed.dripRate = opts.dripRate;
  } else {
    // least-squares slope over the last 30 readings
    bed.history.push([t, vol]);
    if (bed.history.length > 30) bed.history.shift();
    const n = bed.history.length;
    if (n >= 5) {
      let st = 0, sv = 0, stt = 0, stv = 0;
      for (const [ti, vi] of bed.history) { const x = (ti - bed.history[0][0]) / 3.6e6; st += x; sv += vi; stt += x * x; stv += x * vi; }
      const slope = (n * stv - st * sv) / (n * stt - st * st || 1);
      const est = Math.max(0, -slope);
      bed.dripRate = bed.dripRate ? bed.dripRate * 0.8 + est * 0.2 : est;
    }
  }
  bed.etaMin = bed.dripRate > 0.1 ? (vol / bed.dripRate) * 60 : Infinity;

  // status with hysteresis
  const prev = bed.status;
  let next = statusFromPct(bed.pct);
  if (rank(next) < rank(prev) && bed.pct < leaveThreshold[prev] + CONFIG.HYSTERESIS_PCT) next = prev;

  if (next !== prev) {
    bed.status = next;
    if (rank(next) > rank(prev)) {
      bed.acked = false;
      if (!opts.silent && rank(next) >= 2) emit('alert', bed, prev);
    }
    if (next === 'normal') bed.acked = false;
    bed.alarmSince = next === 'alarm' ? t : null;
  }
  return bed;
}

export function acknowledge(bedId) {
  const bed = beds.get(bedId);
  if (!bed || bed.status === 'normal') return;
  bed.acked = true;
  emit('change', bed);
}

export function replaceBag(bedId, { auto = false } = {}) {
  const bed = beds.get(bedId);
  if (!bed) return;
  bed.history = [];
  bed.acked = false;
  if (CONFIG.USE_SIMULATION) {
    const s = sim.get(bedId);
    s.vol = bed.capacity;
    s.rate = between(...CONFIG.DRIP_RATE_ML_HR);
    s.responseMin = between(CONFIG.NURSE_RESPONSE.minMinutes, CONFIG.NURSE_RESPONSE.maxMinutes);
    updateBagReading(bedId, CONFIG.EMPTY_BAG_G + s.vol * CONFIG.SALINE_DENSITY, { dripRate: s.rate, time: simTime, silent: true });
  }
  emit('replaced', bed, auto);
  emit('change', bed);
}

// ── summaries for the UI ──
export function floorSummary(fi) {
  const s = { normal: 0, low: 0, critical: 0, alarm: 0, total: 0, alerts: 0, unacked: 0, worst: 'normal' };
  for (const r of floors[fi].rooms) for (const id of r.bedIds) {
    const b = beds.get(id);
    s[b.status]++; s.total++;
    if (b.status !== 'normal') { s.alerts++; if (!b.acked && rank(b.status) >= 2) s.unacked++; }
    if (rank(b.status) > rank(s.worst)) s.worst = b.status;
  }
  return s;
}

export function totals() {
  const s = { normal: 0, low: 0, critical: 0, alarm: 0, total: 0 };
  beds.forEach((b) => { s[b.status]++; s.total++; });
  return s;
}

export function roomWorst(room) {
  let w = 'normal';
  for (const id of room.bedIds) { const st = beds.get(id).status; if (rank(st) > rank(w)) w = st; }
  return w;
}

export function alertsForFloor(fi) {
  const list = [];
  for (const r of floors[fi].rooms) for (const id of r.bedIds) {
    const b = beds.get(id);
    if (b.status !== 'normal') list.push(b);
  }
  return list.sort((a, b) => rank(b.status) - rank(a.status) || a.pct - b.pct);
}

// ── simulation ──
const sim = new Map(); // bedId → { vol, rate, responseMin }
let simTime = 0;
let speed = CONFIG.DEFAULT_SPEED;
let timer = null;
export const setSpeed = (x) => { speed = x; };
export const getSpeed = () => speed;

function initialPct() {
  const r = rand();
  if (r < 0.66) return between(25, 100);
  if (r < 0.82) return between(10.5, 19.5);
  if (r < 0.94) return between(2.5, 9.5);
  return between(0.2, 1.8);
}
const noise = () => (rand() + rand() + rand() - 1.5) * CONFIG.SENSOR_NOISE_G;

export function startSimulation() {
  beds.forEach((bed, id) => {
    const s = {
      vol: (initialPct() / 100) * bed.capacity,
      rate: between(...CONFIG.DRIP_RATE_ML_HR),
      responseMin: between(CONFIG.NURSE_RESPONSE.minMinutes, CONFIG.NURSE_RESPONSE.maxMinutes),
    };
    sim.set(id, s);
    bed.status = statusFromPct((s.vol / bed.capacity) * 100);
    updateBagReading(id, CONFIG.EMPTY_BAG_G + s.vol * CONFIG.SALINE_DENSITY, { dripRate: s.rate, time: 0, silent: true });
    if (bed.status === 'alarm') bed.alarmSince = -rand() * 3 * 60000; // stagger nurse responses
  });
  emit('tick');
  clearInterval(timer);
  timer = setInterval(simTick, CONFIG.TICK_MS);
}

function simTick() {
  const dt = CONFIG.TICK_MS * speed; // sim ms
  simTime += dt;
  beds.forEach((bed, id) => {
    const s = sim.get(id);
    s.vol = Math.max(0, s.vol - (s.rate * dt) / 3.6e6);
    updateBagReading(id, CONFIG.EMPTY_BAG_G + s.vol * CONFIG.SALINE_DENSITY + noise(), {
      dripRate: s.vol > 0 ? s.rate : 0, time: simTime,
    });
    const N = CONFIG.NURSE_RESPONSE;
    if (N.enabled && bed.status === 'alarm' && bed.alarmSince != null && simTime - bed.alarmSince > s.responseMin * 60000) {
      replaceBag(id, { auto: true });
    }
  });
  emit('tick');
}

// ── real sensors (ESP32 + HX711 load cell over WebSocket) ──
//  Expected message: {"bedId":"302-A","weight_g":212.4}  or an array of them.
//  An MQTT bridge works the same way: call updateBagReading() per message.
export function connectSensorSocket(url) {
  const ws = new WebSocket(url);
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      (Array.isArray(msg) ? msg : [msg]).forEach((m) => updateBagReading(m.bedId, m.weight_g, { time: Date.now() }));
      emit('tick');
    } catch (e) { console.warn('Bad sensor message', ev.data, e); }
  };
  ws.onclose = () => setTimeout(() => connectSensorSocket(url), 3000);
  return ws;
}
