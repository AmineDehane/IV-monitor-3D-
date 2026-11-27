// ─────────────────────────────────────────────────────────────
//  UI / ALERTS — header, sidebar, notification stack, room panel,
//  tooltips, toasts and floor badges. Pure DOM; no Three.js here.
// ─────────────────────────────────────────────────────────────
import { CONFIG, STATUS_META, STATUS_ORDER } from './config.js';
import { floors, getBed, getRoom, floorSummary, totals, alertsForFloor, rank, getSpeed } from './data.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export function fmtEta(min) {
  if (!isFinite(min)) return '—';
  if (min < 0.5) return 'Empty';
  if (min < 1) return '<1 min';
  if (min < 60) return `${Math.round(min)} min`;
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return `${h} h ${m} min`;
}
const chip = (st, acked) => `<span class="chip s-${st}">${STATUS_META[st].label}${acked ? ' · ACK' : ''}</span>`;

const BELL = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M12 22a2.5 2.5 0 0 0 2.45-2h-4.9A2.5 2.5 0 0 0 12 22Zm7-6V11a7 7 0 0 0-5.5-6.84V3.5a1.5 1.5 0 0 0-3 0v.66A7 7 0 0 0 5 11v5l-2 2v1h18v-1l-2-2Z"/></svg>';
const CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3"><path d="M5 12l5 5L20 7"/></svg>';

let H = {};          // handlers from main.js
let state = { view: 'building', floor: null, room: null, focusBed: null };
const sideRefs = [];
let roomRefs = null;

export function initUI(handlers) {
  H = handlers;

  // sidebar floor list (top floor first)
  const list = $('#floorList');
  [...floors].reverse().forEach((f) => {
    const el = document.createElement('button');
    el.className = 'floor-item';
    el.innerHTML = `
      <div class="fi-top"><span class="fi-name">Floor ${f.number}</span><span class="fi-count"></span></div>
      <div class="fi-bar">${STATUS_ORDER.map((s) => `<span class="seg s-${s}"></span>`).join('')}</div>
      <div class="fi-sub"></div>`;
    el.addEventListener('click', () => H.onFloor(f.index));
    list.appendChild(el);
    sideRefs[f.index] = { el, count: $('.fi-count', el), segs: [...el.querySelectorAll('.seg')], sub: $('.fi-sub', el) };
  });

  // toggles
  document.querySelectorAll('[data-toggle]').forEach((inp) => inp.addEventListener('change', () => H.onToggle(inp.dataset.toggle, inp.checked)));
  // speed
  const sp = $('#speed');
  CONFIG.SPEEDS.forEach((s) => {
    const b = document.createElement('button');
    b.textContent = `${s}×`; b.dataset.speed = s;
    if (s === getSpeed()) b.classList.add('on');
    b.addEventListener('click', () => { H.onSpeed(s); sp.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); });
    sp.appendChild(b);
  });
  if (!CONFIG.USE_SIMULATION) $('#simBox').style.display = 'none';

  $('#btnOverview').addEventListener('click', () => H.onBuilding());
  $('#btnTour').addEventListener('click', () => H.onTour());
  $('#tourStop').addEventListener('click', () => H.onTour(false));
  $('#btnBack').addEventListener('click', () => H.onBack());
  $('#btnMenu').addEventListener('click', () => document.body.classList.toggle('menu-open'));
  $('#roomClose').addEventListener('click', () => H.onCloseRoom());
  document.querySelectorAll('#modeToggle [data-mode]').forEach((b) => b.addEventListener('click', () => H.onMode(b.dataset.mode)));

  // breadcrumb
  $('#crumbs').addEventListener('click', (e) => {
    const c = e.target.closest('[data-crumb]'); if (!c) return;
    if (c.dataset.crumb === 'building') H.onBuilding();
    if (c.dataset.crumb === 'floor') H.onFloor(state.floor);
  });

  // notification list — pointerdown so live re-renders never swallow a click
  $('#notifList').addEventListener('pointerdown', (e) => {
    const it = e.target.closest('[data-bed]'); if (!it) return;
    const b = getBed(it.dataset.bed); H.onRoom(b.roomId, b.id);
  });
  // legend
  const T = CONFIG.THRESHOLDS;
  $('#legend').innerHTML = [
    ['normal', `≥ ${T.LOW}%`], ['low', `${T.CRITICAL}–${T.LOW}%`], ['critical', `${T.ALARM}–${T.CRITICAL}%`], ['alarm', `< ${T.ALARM}% · flashing`],
  ].map(([s, t]) => `<div><span class="dot s-${s}"></span>${STATUS_META[s].label}<em>${t}</em></div>`).join('');

  setInterval(() => { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }, 1000);
}

export function setTogglesFromState(t) {
  document.querySelectorAll('[data-toggle]').forEach((inp) => { inp.checked = !!t[inp.dataset.toggle]; });
}

// ── view state → breadcrumb + panels ──
export function setView(view, floorIndex, roomId, focusBed) {
  state = { view, floor: floorIndex, room: roomId, focusBed };
  document.body.dataset.view = view;
  const c = $('#crumbs');
  let html = `<span data-crumb="building" class="${view === 'building' ? 'cur' : ''}">Building</span>`;
  if (view !== 'building') html += `<i>›</i><span data-crumb="floor" class="${view === 'floor' ? 'cur' : ''}">Floor ${floorIndex + 1}</span>`;
  if (view === 'room') html += `<i>›</i><span class="cur">Room ${roomId}</span>`;
  c.innerHTML = html;
  $('#btnBack').disabled = view === 'building';
  sideRefs.forEach((r, i) => r.el.classList.toggle('active', view !== 'building' && i === floorIndex));
  $('#hint').textContent = view === 'building'
    ? 'Drag to orbit · Scroll to zoom · Click a floor or its badge'
    : view === 'floor' ? 'Click a room to zoom in · Esc to go back' : 'Click a bed for details · Esc to go back';

  const right = $('#right');
  right.classList.toggle('show', view !== 'building');
  $('#roomPanel').classList.toggle('show', view === 'room');
  if (view === 'room') buildRoomPanel(roomId); else roomRefs = null;
  refresh();
}

const isPlan = () => document.body.classList.contains('plan');

export function setMode(mode) {
  document.body.classList.toggle('plan', mode === 'plan');
  document.querySelectorAll('#modeToggle [data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  hideTooltip();
}

export function setActiveFloor(fi) {
  sideRefs.forEach((r, i) => r.el.classList.toggle('active', fi != null && i === fi));
}

// room panel used by the floor plan view
export function openPlanRoom(roomId, bedId) {
  state.focusBed = bedId;
  if (!roomRefs || roomRefs.roomId !== roomId) buildRoomPanel(roomId);
  $('#roomPanel').classList.add('show');
  document.body.classList.add('plan-room');
  focusBedCard(bedId);
}
export function closePlanRoom() {
  document.body.classList.remove('plan-room');
  if (isPlan()) roomRefs = null;
}

export function focusBedCard(bedId) {
  state.focusBed = bedId;
  if (!roomRefs) return;
  roomRefs.cards.forEach((c) => c.el.classList.toggle('focus', c.id === bedId));
  const c = roomRefs.cards.find((x) => x.id === bedId);
  if (c) c.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

// ── live refresh (called every tick) ──
export function refresh() {
  const t = totals();
  $('#stTotal').textContent = t.total;
  STATUS_ORDER.forEach((s) => { $(`#st-${s}`).textContent = t[s]; });
  $('#stAlarmChip').classList.toggle('hot', t.alarm > 0);

  floors.forEach((f) => {
    const s = floorSummary(f.index);
    const r = sideRefs[f.index];
    r.count.innerHTML = s.alerts ? `<span class="pill s-${s.worst}">${s.alerts}</span>` : `<span class="pill ok">${CHECK}</span>`;
    r.segs.forEach((seg, i) => { seg.style.flexGrow = s[STATUS_ORDER[i]]; });
    r.sub.textContent = `${s.normal} OK · ${s.low} Low · ${s.critical} Crit · ${s.alarm} Alarm`;
    r.el.classList.toggle('pulse', s.unacked > 0);
  });

  if (state.view !== 'building' && !isPlan()) renderNotifications(state.floor);
  if (roomRefs) updateRoomPanel();
}

export function renderBadge(el, fi) {
  const s = floorSummary(fi);
  const key = `${s.alerts}|${s.worst}|${s.unacked}`;
  if (el.dataset.key === key) return;
  el.dataset.key = key;
  el.className = `floor-badge sev-${s.alerts ? s.worst : 'clear'}${s.unacked ? ' pulse' : ''}`;
  el.innerHTML = `<span class="fb-name">FLOOR ${fi + 1}</span>` + (s.alerts
    ? `<span class="fb-bell">${BELL}<b>${s.alerts}</b></span>`
    : `<span class="fb-ok">${CHECK}</span>`);
}

const notifEls = new Map();
let notifFloor = null;
function renderNotifications(fi) {
  const list = alertsForFloor(fi);
  $('#notifTitle').textContent = `Floor ${fi + 1} alerts`;
  $('#notifCount').textContent = list.length;
  $('#notifCount').className = `pill s-${list.length ? list[0].status : 'ok'}`;
  const box = $('#notifList');
  if (notifFloor !== fi) { box.innerHTML = ''; notifEls.clear(); notifFloor = fi; }
  if (!list.length) { notifEls.clear(); box.innerHTML = `<div class="empty">${CHECK} All IV bags on Floor ${fi + 1} are OK</div>`; return; }
  box.querySelector('.empty')?.remove();

  // keyed update: only new alerts animate in; existing rows update in place (no flicker)
  const keep = new Set(list.map((b) => b.id));
  for (const [id, el] of notifEls) if (!keep.has(id)) { el.remove(); notifEls.delete(id); }
  list.forEach((b, i) => {
    let el = notifEls.get(b.id);
    if (!el) {
      el = document.createElement('div');
      el.dataset.bed = b.id;
      el.innerHTML = `<div class="n-main"><b>Room ${b.roomId} · Bed ${b.letter}</b><span class="n-chip"></span></div><div class="n-sub"></div>`;
      notifEls.set(b.id, el);
    }
    el.className = `notif s-${b.status}${b.acked ? ' acked' : ''}${state.focusBed === b.id ? ' focus' : ''}`;
    const chipHtml = chip(b.status, b.acked);
    const chipEl = el.querySelector('.n-chip');
    if (chipEl.innerHTML !== chipHtml) chipEl.innerHTML = chipHtml;
    el.querySelector('.n-sub').textContent = `${b.pct.toFixed(1)}% · ${Math.round(b.volume)} mL · ${b.volume < 3 && b.status === 'alarm' ? 'empty' : '~' + fmtEta(b.etaMin) + ' left'}`;
    if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null);
  });
}

// ── room panel ──
function buildRoomPanel(roomId) {
  const room = getRoom(roomId);
  $('#roomTitle').textContent = `Room ${roomId}`;
  $('#roomSub').textContent = `Floor ${room.floorIndex + 1} · ${room.bedIds.length} bed${room.bedIds.length > 1 ? 's' : ''}`;
  const box = $('#roomBeds');
  box.innerHTML = '';
  const cards = room.bedIds.map((id) => {
    const el = document.createElement('div');
    el.className = 'bed-card';
    el.innerHTML = `
      <div class="bc-top"><b>Bed ${id.slice(-1)}</b><span class="bc-chip"></span></div>
      <div class="bc-pct"><span class="big"></span><div class="bar"><span></span></div></div>
      <div class="bc-grid">
        <span>Volume</span><b class="v-vol"></b>
        <span>Load cell</span><b class="v-w"></b>
        <span>Drip rate</span><b class="v-rate"></b>
        <span>Empty in</span><b class="v-eta"></b>
      </div>
      <div class="bc-actions"><button class="ack">Acknowledge</button><button class="rep">Replace bag</button></div>`;
    el.addEventListener('click', (e) => { if (!e.target.closest('button')) H.onBed(id); });
    $('.ack', el).addEventListener('click', () => H.onAck(id));
    $('.rep', el).addEventListener('click', () => H.onReplace(id));
    box.appendChild(el);
    return {
      id, el, chip: $('.bc-chip', el), big: $('.big', el), bar: $('.bar span', el),
      vol: $('.v-vol', el), w: $('.v-w', el), rate: $('.v-rate', el), eta: $('.v-eta', el), ack: $('.ack', el),
    };
  });
  roomRefs = { roomId, cards };
  updateRoomPanel();
  if (state.focusBed) focusBedCard(state.focusBed);
}

function updateRoomPanel() {
  if (!roomRefs) return;
  roomRefs.cards.forEach((c) => {
    const b = getBed(c.id);
    c.el.dataset.status = b.status;
    c.chip.innerHTML = chip(b.status, b.acked);
    c.big.textContent = `${b.pct.toFixed(1)}%`;
    c.bar.style.width = `${Math.min(100, b.pct)}%`;
    c.vol.textContent = `${Math.round(b.volume)} / ${b.capacity} mL`;
    c.w.textContent = `${b.weight.toFixed(1)} g`;
    c.rate.textContent = `${Math.round(b.dripRate)} mL/hr`;
    c.eta.textContent = fmtEta(b.etaMin);
    c.ack.disabled = b.status === 'normal' || b.acked;
  });
}

// ── tooltip ──
const tip = () => $('#tooltip');
export function showBedTooltip(bed, x, y) {
  tip().innerHTML = `
    <div class="tt-top"><b>${bed.id}</b>${chip(bed.status, bed.acked)}</div>
    <div class="tt-sub">Room ${bed.roomId} · Floor ${bed.floorNum}</div>
    <div class="tt-grid">
      <span>Remaining</span><b>${Math.round(bed.volume)} mL (${bed.pct.toFixed(1)}%)</b>
      <span>Load cell</span><b>${bed.weight.toFixed(1)} g</b>
      <span>Drip rate</span><b>${Math.round(bed.dripRate)} mL/hr</b>
      <span>Empty in</span><b>${fmtEta(bed.etaMin)}</b>
    </div>`;
  placeTip(x, y);
}
export function showFloorTooltip(fi, x, y) {
  const s = floorSummary(fi);
  tip().innerHTML = `<div class="tt-top"><b>Floor ${fi + 1}</b>${s.alerts ? chip(s.worst) : '<span class="chip s-normal">All OK</span>'}</div>
    <div class="tt-sub">${s.total} beds · ${s.alerts} alert${s.alerts === 1 ? '' : 's'} · click to enter</div>`;
  placeTip(x, y);
}
export function showRoomTooltip(room, x, y) {
  const n = room.bedIds.map(getBed).filter((b) => b.status !== 'normal').length;
  tip().innerHTML = `<div class="tt-top"><b>Room ${room.id}</b></div><div class="tt-sub">${n ? `${n} bed${n > 1 ? 's' : ''} need attention` : 'All bags OK'} · click to zoom in</div>`;
  placeTip(x, y);
}
function placeTip(x, y) {
  const t = tip();
  t.classList.add('show');
  const r = t.getBoundingClientRect();
  const nx = x + 16 + r.width > innerWidth ? x - r.width - 16 : x + 16;
  const ny = y + 16 + r.height > innerHeight ? y - r.height - 12 : y + 16;
  t.style.transform = `translate(${nx}px, ${ny}px)`;
}
export function hideTooltip() { tip().classList.remove('show'); }

// ── toasts ──
export function toast(bed, onClick) {
  const box = $('#toasts');
  while (box.children.length >= 4) box.firstChild.remove();
  const el = document.createElement('div');
  el.className = `toast s-${bed.status}`;
  const msg = bed.status === 'alarm'
    ? `<b>${esc(bed.id)} ALARM</b> — bag nearly empty (${(Math.floor(bed.pct * 10) / 10).toFixed(1)}%)`
    : `<b>${esc(bed.id)} Critical</b> — ${(Math.floor(bed.pct * 10) / 10).toFixed(1)}% left (~${fmtEta(bed.etaMin)})`;
  el.innerHTML = `<span class="t-icon">!</span><div>${msg}<small>Floor ${bed.floorNum} · Room ${bed.roomId} · click to view</small></div>`;
  el.addEventListener('click', () => { onClick(); el.remove(); });
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 400); }, 6500);
}

export function info(text) {
  const box = $('#toasts');
  const el = document.createElement('div');
  el.className = 'toast s-info';
  el.innerHTML = `<span class="t-icon">✓</span><div>${esc(text)}</div>`;
  box.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  setTimeout(() => { el.classList.remove('in'); setTimeout(() => el.remove(), 400); }, 2500);
}

// ── tour chip ──
export function setTour(active, step) {
  $('#tour').classList.toggle('show', active);
  $('#btnTour').classList.toggle('on', active);
  if (active && step != null) $('#tourText').textContent = step < 0 ? 'Fly-through · returning to overview' : `Fly-through · Floor ${step + 1} of ${floors.length}`;
}

// insets used by the camera so the 3D content is centred in the free space
export function insets() {
  if (innerWidth < 820) return { left: 0, right: 0, top: 56, bottom: document.body.dataset.view === 'building' ? 0 : innerHeight * 0.38 };
  const right = document.body.dataset.view === 'building' ? 0 : 352;
  return { left: 276, right, top: 64, bottom: 20 };
}
