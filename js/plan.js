// ─────────────────────────────────────────────────────────────
//  FLOOR PLAN VIEW — simple 2D top view of each floor with every
//  IV bag's live level. Toggle with the "3D / Floor plan" switch (V).
// ─────────────────────────────────────────────────────────────
import { CONFIG } from './config.js';
import { floors, getBed, floorSummary, roomWorst } from './data.js';
import * as ui from './ui.js';

// plan geometry (SVG units)
const RW = 230, RH = 270, HW = 70, M = 18;
const N = CONFIG.ROOMS_PER_SIDE;
const VW = M * 2 + N * RW, VH = M * 2 + RH * 2 + HW;
const BED_W = 58, BED_H = 120, BAG_W = 26, BAG_H = 46, GROUP_W = 94;

let H = {};
let root, grid, tabs;
let selected = 'all';
let openRoom = null, focusBed = null;
const bedRefs = new Map();   // bedId → { g, liq, pct, ml, eta, last }
const roomEls = new Map();   // roomId → <g>
const cards = [];            // per floor → { el, sub, badge }
const tabRefs = [];

const fmtShortEta = (min) => {
  if (!isFinite(min)) return '—';
  if (min < 0.5) return 'empty';
  if (min < 60) return `${Math.max(1, Math.round(min))} min left`;
  return `${Math.floor(min / 60)}h ${String(Math.round(min % 60)).padStart(2, '0')}m left`;
};

function bedSVG(id, i, n, top) {
  const zw = (RW - 24) / n, x0 = 12 + i * zw;
  const bx = x0 + (zw - GROUP_W) / 2;
  const by = top ? 38 : RH - 38 - BED_H;
  const pillowY = top ? by + 6 : by + BED_H - 24;
  const blanketY = top ? by + 60 : by + 4;
  const bagX = bx + BED_W + 10, bagY = top ? by + 6 : by + BED_H - 6 - BAG_H;
  const cx = bx + GROUP_W / 2;
  const t1 = top ? by + BED_H + 34 : by - 62;
  return `
  <g class="bed-g" data-bed="${id}">
    <rect class="bed-hit" x="${x0 + 2}" y="${top ? by - 6 : t1 - 26}" width="${zw - 4}" height="${BED_H + 98}" rx="10"/>
    <rect class="bed" x="${bx}" y="${by}" width="${BED_W}" height="${BED_H}" rx="9"/>
    <rect class="pillow" x="${bx + 7}" y="${pillowY}" width="${BED_W - 14}" height="18" rx="5"/>
    <rect class="blanket" x="${bx + 2}" y="${blanketY}" width="${BED_W - 4}" height="56" rx="6"/>
    <text class="bed-letter" x="${bx + BED_W / 2}" y="${top ? by + 98 : by + 42}">${id.slice(-1)}</text>
    <line class="hook" x1="${bagX + BAG_W / 2}" y1="${bagY - 7}" x2="${bagX + BAG_W / 2}" y2="${bagY}"/>
    <rect class="bag" x="${bagX}" y="${bagY}" width="${BAG_W}" height="${BAG_H}" rx="7"/>
    <rect class="liq" x="${bagX + 3}" y="${bagY + 3}" width="${BAG_W - 6}" height="${BAG_H - 6}" rx="4"/>
    <rect class="port" x="${bagX + BAG_W / 2 - 3}" y="${bagY + BAG_H}" width="6" height="7" rx="1.5"/>
    <text class="pct" x="${cx}" y="${t1}">--%</text>
    <text class="ml" x="${cx}" y="${t1 + 19}"></text>
    <text class="eta" x="${cx}" y="${t1 + 36}"></text>
  </g>`;
}

function floorSVG(f) {
  let rooms = '', walls = '';
  f.rooms.forEach((room) => {
    const top = room.side === 0;
    const x = M + room.slot * RW, y = top ? M : M + RH + HW;
    rooms += `
    <g class="room" data-room="${room.id}" transform="translate(${x},${y})">
      <rect class="room-fill" width="${RW}" height="${RH}"/>
      <text class="room-num" x="12" y="${top ? RH - 14 : 26}">${room.id}</text>
      ${room.bedIds.map((id, i) => bedSVG(id, i, room.bedIds.length, top)).join('')}
    </g>`;
  });
  // partitions
  for (let k = 1; k < N; k++) {
    const x = M + k * RW;
    walls += `<line x1="${x}" y1="${M}" x2="${x}" y2="${M + RH}"/><line x1="${x}" y1="${M + RH + HW}" x2="${x}" y2="${VH - M}"/>`;
  }
  // hallway walls with door gaps
  for (const y of [M + RH, M + RH + HW]) {
    for (let i = 0; i < N; i++) {
      const x0 = M + i * RW, xc = x0 + RW / 2;
      walls += `<line x1="${x0}" y1="${y}" x2="${xc - 30}" y2="${y}"/><line x1="${xc + 30}" y1="${y}" x2="${x0 + RW}" y2="${y}"/>`;
    }
  }
  return `
  <svg viewBox="0 0 ${VW} ${VH}" class="plan-svg" role="img" aria-label="Floor ${f.number} plan">
    <rect class="hall" x="${M}" y="${M + RH}" width="${N * RW}" height="${HW}"/>
    <line class="hall-line" x1="${M + 30}" y1="${M + RH + HW / 2}" x2="${VW - M - 30}" y2="${M + RH + HW / 2}"/>
    <text class="hall-label" x="${VW / 2}" y="${M + RH + HW / 2 + 5}">HALLWAY</text>
    ${rooms}
    <g class="walls">${walls}</g>
    <rect class="outline" x="${M}" y="${M}" width="${N * RW}" height="${RH * 2 + HW}" rx="4"/>
  </svg>`;
}

export function initPlan(handlers) {
  H = handlers;
  root = document.getElementById('plan');
  root.innerHTML = `
    <div class="plan-bar">
      <div class="plan-tabs" role="tablist"></div>
      <span class="plan-hint">Live · click a room or bed for details</span>
    </div>
    <div class="plan-grid"></div>`;
  tabs = root.querySelector('.plan-tabs');
  grid = root.querySelector('.plan-grid');

  // tabs: All + each floor
  const mkTab = (key, text) => {
    const b = document.createElement('button');
    b.className = 'plan-tab'; b.dataset.key = key;
    b.innerHTML = `<span>${text}</span><i class="pill"></i>`;
    b.addEventListener('click', () => select(key === 'all' ? 'all' : +key));
    tabs.appendChild(b);
    tabRefs.push({ key, el: b, pill: b.querySelector('.pill') });
  };
  mkTab('all', 'All floors');
  floors.forEach((f) => mkTab(String(f.index), `Floor ${f.number}`));

  // floor cards, top floor first (matches the building)
  [...floors].reverse().forEach((f) => {
    const el = document.createElement('section');
    el.className = 'plan-card glass';
    el.dataset.floor = f.index;
    el.innerHTML = `
      <div class="pc-head">
        <button class="pc-title">Floor ${f.number}</button>
        <span class="pc-sub"></span>
        <span class="pc-badge"></span>
      </div>
      ${floorSVG(f)}`;
    el.querySelector('.pc-title').addEventListener('click', () => select(f.index));
    const badge = el.querySelector('.pc-badge');
    badge.addEventListener('click', () => select(f.index));
    grid.appendChild(el);
    cards[f.index] = { el, sub: el.querySelector('.pc-sub'), badge };
  });

  grid.querySelectorAll('.bed-g').forEach((g) => {
    bedRefs.set(g.dataset.bed, {
      g, liq: g.querySelector('.liq'), pct: g.querySelector('.pct'), ml: g.querySelector('.ml'), eta: g.querySelector('.eta'), last: '',
    });
  });
  grid.querySelectorAll('.room').forEach((r) => roomEls.set(r.dataset.room, r));

  // interaction (event delegation)
  grid.addEventListener('click', (e) => {
    const bedG = e.target.closest('.bed-g');
    const room = e.target.closest('.room');
    if (!room) return;
    H.onRoom(room.dataset.room, bedG ? bedG.dataset.bed : null);
  });
  grid.addEventListener('pointermove', (e) => {
    const bedG = e.target.closest('.bed-g');
    if (bedG) ui.showBedTooltip(getBed(bedG.dataset.bed), e.clientX, e.clientY);
    else ui.hideTooltip();
  });
  grid.addEventListener('pointerleave', () => ui.hideTooltip());

  select('all');
  update();
}

export function select(key) {
  selected = key;
  grid.classList.toggle('all', key === 'all');
  cards.forEach((c, i) => { c.el.hidden = key !== 'all' && i !== key; });
  tabRefs.forEach((t) => t.el.classList.toggle('on', String(key) === t.key));
  ui.setActiveFloor(key === 'all' ? null : key);
  grid.scrollTop = 0;
}
export const getSelected = () => selected;

export function setOpenRoom(roomId, bedId) {
  openRoom = roomId; focusBed = bedId;
  roomEls.forEach((el, id) => el.classList.toggle('sel', id === roomId));
  bedRefs.forEach((r, id) => r.g.classList.toggle('focus', id === bedId));
}

export function update() {
  bedRefs.forEach((r, id) => {
    const b = getBed(id);
    const p = Math.max(0, Math.min(100, b.pct)) / 100;
    r.liq.style.transform = `scaleY(${Math.max(0.001, p)})`;
    const cls = `bed-g s-${b.status}${b.acked ? ' acked' : ''}${focusBed === id ? ' focus' : ''}`;
    if (r.g.getAttribute('class') !== cls) r.g.setAttribute('class', cls);
    const pct = `${b.pct < 10 ? b.pct.toFixed(1) : Math.round(b.pct)}%`;
    if (pct !== r.last) { r.pct.textContent = pct; r.last = pct; }
    r.ml.textContent = `${Math.round(b.volume)} mL`;
    r.eta.textContent = b.volume < 1 ? 'empty' : fmtShortEta(b.etaMin);
  });
  floors.forEach((f) => {
    f.rooms.forEach((room) => {
      const el = roomEls.get(room.id);
      const cls = `room w-${roomWorst(room)}${openRoom === room.id ? ' sel' : ''}`;
      if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
    });
    const s = floorSummary(f.index);
    const c = cards[f.index];
    c.sub.textContent = `${s.normal} OK · ${s.low} Low · ${s.critical} Crit · ${s.alarm} Alarm`;
    ui.renderBadge(c.badge, f.index);
    const t = tabRefs.find((x) => x.key === String(f.index));
    t.pill.textContent = s.alerts || '';
    t.pill.className = `pill${s.alerts ? ` s-${s.worst}` : ''}`;
    t.el.classList.toggle('hot', s.unacked > 0);
  });
  const allAlerts = floors.reduce((n, f) => n + floorSummary(f.index).alerts, 0);
  const allTab = tabRefs[0];
  allTab.pill.textContent = allAlerts || '';
  allTab.pill.className = `pill${allAlerts ? ' s-critical' : ''}`;
}
