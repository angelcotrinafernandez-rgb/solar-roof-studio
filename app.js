import * as THREE from './lib/three.module.js';
import { OrbitControls } from './lib/OrbitControls.js';
import * as G from './geo.js';
import * as PR from './prod.js';
import * as R from './render.js';
import * as T from './three3d.js';
import * as DS from './design.js';
const { D2R, uid } = G; const { fmt } = R;
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ============ Estado ============
const DEFAULT_CATALOG = [
  { name: 'Panel 450 W (1,762 × 1,134 m)', w: 1.134, l: 1.762, wp: 450, eff: 22.5, price: 120 },
  { name: 'Panel 550 W (2,278 × 1,134 m)', w: 1.134, l: 2.278, wp: 550, eff: 21.3, price: 150 },
  { name: 'Panel 410 W (1,722 × 1,134 m)', w: 1.134, l: 1.722, wp: 410, eff: 21.0, price: 105 },
];
function newProject(name = 'Edificio 1', client = 'Cliente 1') {
  return {
    id: uid(), name, client, clientId: null, mode: 'map', origin: { lat: 40.4168, lon: -3.7038 }, northOffset: 0, photo: null, baseHeight: 6,
    planes: [], obstacles: [], panels: [], neighbors: [], address: '', bos: {}, catalog: JSON.parse(JSON.stringify(DEFAULT_CATALOG)), panelIdx: 0,
    settings: { ewGap: 0.3, setback: 0.5, obsMargin: 0.4, gapH: 0.02, gapV: 0.02, aisleEvery: 0, aisleW: 0.6, losses: 12, tempCoef: -0.35, noct: 45, albedo: 0.2, modsPerString: 16, defaultNeighborH: 7, bom: { inverterPerKw: 140, structure: 28, cablePerString: 60, protectionsPerKwp: 70 } },
    econ: { consumption: 20000, profile: 'oficina', buy: 0.16, sell: 0.06, pricePerWp: 0.95, priceBattery: 380, degradation: 0.5, inflation: 2, maintenance: 0.8, co2: 0.15, tariff: 'plana', p_punta: 0.22, p_llano: 0.15, p_valle: 0.10, subsidy: 0, irpfPct: 0, icioBonus: 0, discount: 3, excedentes: true },
    offers: [],
    scen: [{ name: 'A · 100 % placas, sin batería', pct: 100, battery: 0 }, { name: 'B · 100 % placas + batería 10 kWh', pct: 100, battery: 10 }, { name: 'C · 60 % de las placas', pct: 60, battery: 0 }],
    brand: { company: '', color: '#0b5ed7', logo: '' },
  };
}
let S = newProject();
let step = 1, tool = null, sel = null, draft = [], undoSt = [], redoSt = [], prod = null, scen = null, climate = null, lastVideo = null, heat = false, V = null, v3dDirty = true, sunPrev = { month: 6, hour: 14, on: false };
const PERSIST = ['name', 'client', 'clientId', 'mode', 'origin', 'northOffset', 'photo', 'baseHeight', 'planes', 'obstacles', 'panels', 'neighbors', 'catalog', 'panelIdx', 'settings', 'econ', 'scen', 'brand', 'offers', 'address', 'bos'];
const snap = () => JSON.stringify(Object.fromEntries(PERSIST.map(k => [k, S[k]])));
function hydrate(j) { const o = typeof j === 'string' ? JSON.parse(j) : j, d = newProject(); const t = { ...d, ...o }; t.econ = { ...d.econ, ...o.econ }; t.settings = { ...d.settings, ...o.settings, bom: { ...d.settings.bom, ...(o.settings?.bom || {}) } }; t.offers = o.offers || []; return t; }
function applySnap(j) { const o = JSON.parse(j), d = newProject(); Object.assign(S, o); S.econ = { ...d.econ, ...o.econ }; S.settings = { ...d.settings, ...o.settings, bom: { ...d.settings.bom, ...(o.settings?.bom || {}) } }; S.offers = o.offers || []; }
function status(t) { $('#status').textContent = t || ''; $('#status').title = t || ''; }
function mutate(fn, { quiet = false } = {}) {
  undoSt.push(snap()); if (undoSt.length > 60) undoSt.shift(); redoSt = []; fn(); afterChange(quiet);
}
function afterChange(quiet) { prod = null; scen = null; v3dDirty = true; redraw(); if (!quiet) renderSide(); updUndo(); scheduleSave(); }
function updUndo() { $('#undo').disabled = !undoSt.length; $('#redo').disabled = !redoSt.length; }
$('#undo').onclick = () => { if (!undoSt.length) return; redoSt.push(snap()); applySnap(undoSt.pop()); sel = null; afterChange(); };
$('#redo').onclick = () => { if (!redoSt.length) return; undoSt.push(snap()); applySnap(redoSt.pop()); sel = null; afterChange(); };
$('#pname').onchange = (e) => mutate(() => S.name = e.target.value, { quiet: true });

// ============ Base de datos de proyectos (IndexedDB) ============
const DB = {
  db: null,
  async open() { if (this.db) return this.db; return this.db = await new Promise((res, rej) => { const r = indexedDB.open('srs-db', 1); r.onupgradeneeded = () => { r.result.createObjectStore('clients', { keyPath: 'id' }); r.result.createObjectStore('projects', { keyPath: 'id' }); }; r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async all(st) { const db = await this.open(); return new Promise(r => { const q = db.transaction(st).objectStore(st).getAll(); q.onsuccess = () => r(q.result); }); },
  async get(st, id) { const db = await this.open(); return new Promise(r => { const q = db.transaction(st).objectStore(st).get(id); q.onsuccess = () => r(q.result); }); },
  async put(st, v) { const db = await this.open(); return new Promise(r => { const t = db.transaction(st, 'readwrite'); t.objectStore(st).put(v); t.oncomplete = r; }); },
  async del(st, id) { const db = await this.open(); return new Promise(r => { const t = db.transaction(st, 'readwrite'); t.objectStore(st).delete(id); t.oncomplete = r; }); },
};
let saveT = null;
function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(saveNow, 700); }
async function saveNow() {
  try {
    if (!S.clientId) { const cl = (await DB.all('clients')).find(c => c.name === S.client) || { id: uid(), name: S.client }; await DB.put('clients', cl); S.clientId = cl.id; }
    const old = await DB.get('projects', S.id);
    await DB.put('projects', { id: S.id, clientId: S.clientId, name: S.name, updated: Date.now(), data: snap(), versions: old?.versions || [] });
    localStorage.setItem('srs-last', S.id); status('Guardado ✓ ' + new Date().toLocaleTimeString('es-ES'));
  } catch (e) { status('No se pudo guardar: ' + e.message); }
}
async function loadProject(id) {
  const p = await DB.get('projects', id); if (!p) return false;
  S = newProject(); S.id = p.id; applySnap(p.data); S.clientId = p.clientId; undoSt = []; redoSt = []; sel = null; prod = null; scen = null; v3dDirty = true;
  buildMap(); renderAll(); return true;
}

// ============ Mapa ============
let map = null, L_ = window.L, grp = null, handles = null, shadowGrp = null, base = {}, dragging = null, cursorLL = null;
const ll = (p) => S.mode === 'map' ? L_.latLng(S.origin.lat + p.y / 111320, S.origin.lon + p.x / (111320 * Math.cos(S.origin.lat * D2R))) : L_.latLng(p.y, p.x);
const pt = (q) => S.mode === 'map' ? { x: (q.lng - S.origin.lon) * 111320 * Math.cos(S.origin.lat * D2R), y: (q.lat - S.origin.lat) * 111320 } : { x: q.lng, y: q.lat };
function buildMap(center) {
  if (map) { map.remove(); map = null; }
  const opts = { preferCanvas: true, doubleClickZoom: false, maxZoom: 22, zoomSnap: 0.5, attributionControl: true };
  if (S.mode === 'photo') {
    map = L_.map('map', { ...opts, crs: L_.CRS.Simple, minZoom: -6 });
    if (S.photo) { const w = S.photo.w * S.photo.scale, h = S.photo.h * S.photo.scale; L_.imageOverlay(S.photo.dataUrl, [[0, 0], [h, w]]).addTo(map); map.fitBounds([[0, 0], [h, w]]); } else map.setView([0, 0], 0);
  } else {
    map = L_.map('map', opts); const c = center || [S.origin.lat, S.origin.lon];
    base.esri = L_.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxNativeZoom: 19, maxZoom: 22, crossOrigin: 'anonymous', attribution: 'Imagen © Esri, Maxar, Earthstar Geographics' }).addTo(map);
    base.pnoa = L_.tileLayer.wms('https://www.ign.es/wms-inspire/pnoa-ma', { layers: 'OI.OrthoimageCoverage', format: 'image/jpeg', maxZoom: 22, attribution: 'PNOA © IGN España' });
    base.osm = L_.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxNativeZoom: 19, maxZoom: 22, attribution: '© OpenStreetMap' });
    L_.control.layers({ 'Ortofoto Esri': base.esri, 'Ortofoto PNOA (IGN)': base.pnoa, 'Mapa OSM': base.osm }, null, { position: 'topright' }).addTo(map);
    map.setView(c, 19);
  }
  L_.control.scale({ imperial: false }).addTo(map);
  grp = L_.layerGroup().addTo(map); handles = L_.layerGroup().addTo(map); shadowGrp = L_.layerGroup().addTo(map);
  map.on('click', onMapClick); map.on('dblclick', () => { if (tool === 'plane' || tool === 'obstacle') finishDraft(); });
  map.on('mousemove', onMapMove); map.on('mouseup', endDrag); map.on('mouseout', () => { });
  redraw();
}
function hint(t) { $('#maphint').textContent = t || ''; }
function setTool(t) { tool = tool === t ? null : t; draft = []; if (tool === 'calib') S._cal = []; hint(HINTS[tool] || ''); redraw(); renderTools(); if (map) map.getContainer().style.cursor = tool ? 'crosshair' : ''; }
const HINTS = { 'bos-inv': 'Clic donde irá el inversor', 'bos-cuadro': 'Clic donde está el cuadro general', 'bos-contador': 'Clic donde está el contador', 'bos-conex': 'Clic en el punto de conexión a la red', 'bos-via': 'Clic para añadir un punto intermedio del cable (entre cubierta e inversor)', plane: 'Clic en cada esquina del faldón · doble clic o Enter para cerrar · Esc cancela', obstacle: 'Clic en las esquinas del obstáculo · doble clic para cerrar', calib: 'Clic en dos puntos de una medida conocida', panel: 'Clic dentro de una cubierta para añadir una placa', osm: 'Clic sobre un edificio para importar su contorno (OpenStreetMap)' };
function proposeBos(force) { // propone inversor, cuadro, contador, conexión y recorrido (editable en el mapa)
  if (!S.planes.length || (!force && S.bos?.inv)) return;
  const pl = S.planes.slice().sort((x, y) => G.polyArea(y.pts) - G.polyArea(x.pts))[0], c = G.polyCentroid(pl.pts);
  let best = null; pl.pts.forEach((p, i) => { const q = pl.pts[(i + 1) % pl.pts.length], l = G.dist(p, q); if (!best || l > best.l) best = { p, q, l }; });
  const m = { x: (best.p.x + best.q.x) / 2, y: (best.p.y + best.q.y) / 2 }, t = { x: (best.q.x - best.p.x) / best.l, y: (best.q.y - best.p.y) / best.l };
  let n = { x: -t.y, y: t.x }; if ((m.x - c.x) * n.x + (m.y - c.y) * n.y < 0) n = { x: -n.x, y: -n.y };
  const at = (a_, b_) => ({ x: m.x + n.x * a_ + t.x * b_, y: m.y + n.y * a_ + t.y * b_ });
  S.bos = { inv: at(2.5, 0), cuadro: at(2.5, 4), contador: at(2.5, 8), conex: at(10, 8), via: [], auto: true };
}
function relayout(pl) { // coloca placas automáticamente en el faldón (no toca las colocadas a mano)
  if (!pl || S.panels.some(p => p.plane === pl.id && p.manual)) return;
  S.panels = S.panels.filter(p => p.plane !== pl.id); S.panels.push(...G.layoutPlane(S, pl)); proposeBos();
}
function planeAt(p) { return S.planes.find(pl => G.pointInPoly(p, pl.pts)); }
function onMapClick(e) {
  const p = pt(e.latlng);
  if (tool === 'plane' || tool === 'obstacle') {
    if (draft.length >= 3 && map.latLngToContainerPoint(ll(draft[0])).distanceTo(e.containerPoint) < 12) return finishDraft();
    draft.push(p); redraw(); return;
  }
  if (tool === 'calib') { S._cal.push(p); if (S._cal.length === 2) { const d = G.dist(S._cal[0], S._cal[1]); S._calDist = d; hint(''); tool = null; renderSide(); renderTools(); } redraw(); return; }
  if (tool === 'panel') {
    const pl = planeAt(p); if (!pl) { hint('Haz clic DENTRO de una cubierta'); return; }
    mutate(() => { const orient = S._orient || 'V'; S.panels.push({ id: uid(), plane: pl.id, cx: p.x, cy: p.y, orient, model: S.panelIdx, manual: true }); }, { quiet: true }); renderSide(); return;
  }
  if (tool === 'osm') { importOsmAt(p); return; }
  if (tool?.startsWith('bos-')) { const k = tool.slice(4); mutate(() => { S.bos = S.bos || {}; S.bos.auto = false; if (k === 'via') (S.bos.via ||= []).push(p); else S.bos[k] = p; }, { quiet: true }); return; }
}
function onMapMove(e) {
  cursorLL = e.latlng;
  if (dragging) {
    const p = pt(e.latlng), pn = S.panels.find(x => x.id === dragging.id); if (!pn) return;
    pn.cx = dragging.cx0 + (p.x - dragging.p0.x); pn.cy = dragging.cy0 + (p.y - dragging.p0.y); dragging.moved = true; redrawPanelsOnly(); return;
  }
  if (draft.length && (tool === 'plane' || tool === 'obstacle')) redraw(e.latlng);
}
function endDrag() { if (!dragging) return; map.dragging.enable(); if (dragging.moved) { const after = JSON.stringify(S.panels); const pn = S.panels.find(x => x.id === dragging.id); pn.cx = dragging.cx0; pn.cy = dragging.cy0; mutate(() => { const q = S.panels.find(x => x.id === dragging.id); const a = JSON.parse(after).find(x => x.id === dragging.id); q.cx = a.cx; q.cy = a.cy; q.manual = true; }, { quiet: true }); } dragging = null; }
function finishDraft() {
  if (draft.length < 3) { draft = []; redraw(); return; }
  const pts = draft.slice(); draft = [];
  mutate(() => {
    if (tool === 'plane') {
      const pl = { id: uid(), name: 'Faldón ' + (S.planes.length + 1), pts, tilt: 20, az: 180, flat: false, eave: S.baseHeight, panelTilt: 15, mountAz: 180, tiltSource: 'estimado' };
      pl.az = G.suggestAzimuth(S, pl); S.planes.push(pl); sel = { type: 'plane', id: pl.id }; relayout(pl);
    } else { S.obstacles.push({ id: uid(), name: 'Obstáculo ' + (S.obstacles.length + 1), pts, h: 1.0, kind: 'chimenea' }); sel = { type: 'obstacle', id: S.obstacles[S.obstacles.length - 1].id }; }
  });
  tool = null; hint(''); renderTools();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'addr') { e.preventDefault(); ACT.geo(); return; }
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === 'Enter' && draft.length) finishDraft();
  if (e.key === 'Escape') { draft = []; tool = null; hint(''); redraw(); renderTools(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && sel) delSel();
  if (e.key.toLowerCase() === 'r' && sel?.type === 'panel') rotSel();
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); $('#undo').click(); }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); $('#redo').click(); }
});
function delSel() {
  if (!sel) return; mutate(() => {
    if (sel.type === 'panel') S.panels = S.panels.filter(p => p.id !== sel.id);
    if (sel.type === 'plane') { S.panels = S.panels.filter(p => p.plane !== sel.id); S.planes = S.planes.filter(p => p.id !== sel.id); }
    if (sel.type === 'obstacle') S.obstacles = S.obstacles.filter(p => p.id !== sel.id);
    sel = null;
  });
}
function rotSel() { mutate(() => { const p = S.panels.find(x => x.id === sel.id); if (p) { p.orient = p.orient === 'V' ? 'H' : 'V'; p.manual = true; } }); }

function redrawPanelsOnly() { drawPanels(); }
let panelLayer = null;
let bosLayer = null, extCv = null;
function drawBos() {
  if (bosLayer) grp.removeLayer(bosLayer); bosLayer = L_.layerGroup().addTo(grp); if (step > 5) return;
  const ch = R.bosChain(S); ch.segs.forEach(s => L_.polyline([ll(s.a), ll(s.b)], { color: s.kind === 'CC' ? '#e74c3c' : '#111', weight: 4, dashArray: s.kind === 'CC' ? null : '8 6' }).bindTooltip(`${s.a.label} → ${s.b.label}: ${fmt(s.len, 1)} m (${s.kind})`, { permanent: true, direction: 'center', className: 'dlab' }).addTo(bosLayer));
  ch.pts.filter(p => p.key !== 'roof').forEach(p => L_.marker(ll(p), { icon: L_.divIcon({ className: '', html: `<div class="bosm">${{ via: '·', inv: 'I', cuadro: 'Q', contador: 'C', conex: 'R' }[p.key]}</div>`, iconSize: [26, 26], iconAnchor: [13, 13] }) }).bindTooltip(p.label).addTo(bosLayer));
}
function drawPanels() {
  if (panelLayer) grp.removeLayer(panelLayer); panelLayer = L_.layerGroup().addTo(grp);
  S.panels.forEach(p => {
    const g = G.panelGeom(S, p); if (!g) return;
    const valid = !p.manual || G.panelValid(S, p), isSel = sel?.type === 'panel' && sel.id === p.id;
    const fill = !valid ? '#e74c3c' : (heat || step === 5) && p.shade != null ? R.shadeColor(p.shade) : '#1f4e9c';
    const poly = L_.polygon(g.corners.map(ll), { color: isSel ? '#ffeb3b' : '#fff', weight: isSel ? 3 : 1, fillColor: fill, fillOpacity: 0.85 }).addTo(panelLayer);
    poly.on('mousedown', (e) => {
      if (tool) return; L_.DomEvent.stopPropagation(e); sel = { type: 'panel', id: p.id }; map.dragging.disable(); dragging = { id: p.id, p0: pt(e.latlng), cx0: p.cx, cy0: p.cy, moved: false }; drawPanels(); renderSide();
    });
    if (p.shade != null && (heat || step === 5)) poly.bindTooltip(`Pérdida por sombra ${fmt(p.shade * 100, 1)} %`);
  });
  drawBos();
}
function redraw(cur) {
  if (!map) return; grp.clearLayers(); handles.clearLayers(); panelLayer = null;
  S.planes.forEach(pl => {
    const isSel = sel?.type === 'plane' && sel.id === pl.id, col = R.planeColor(S, pl.id);
    const poly = L_.polygon(pl.pts.map(ll), { color: col, weight: isSel ? 4 : 2, fillColor: col, fillOpacity: 0.18 }).addTo(grp);
    const m = G.planeMeasures(S, pl); poly.bindTooltip(`${pl.name}: ${fmt(m.real, 1)} m² reales`, { sticky: true });
    poly.on('click', (e) => { if (tool) return; L_.DomEvent.stopPropagation(e); sel = { type: 'plane', id: pl.id }; redraw(); renderSide(); });
    if (step <= 2 || isSel) pl.pts.forEach((p, i) => { const q = pl.pts[(i + 1) % pl.pts.length], l = m.edges[i]; if (l > 2 && (step === 2)) L_.marker(ll({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }), { icon: L_.divIcon({ className: '', html: `<div style="background:#000a;color:#fff;border-radius:4px;padding:0 4px;font-size:11px;white-space:nowrap;transform:translate(-50%,-50%)">${fmt(l, 1)} m</div>` }), interactive: false }).addTo(grp); });
    // flecha de pendiente
    const c = G.polyCentroid(pl.pts), f = G.azVec(G.localAz(S, pl.flat ? pl.mountAz : pl.az)), len = Math.min(8, Math.sqrt(m.plan) / 3);
    L_.polyline([ll(c), ll({ x: c.x + f.x * len, y: c.y + f.y * len })], { color: '#fff', weight: 3 }).addTo(grp);
    L_.circleMarker(ll({ x: c.x + f.x * len, y: c.y + f.y * len }), { radius: 4, color: '#fff', fillColor: col, fillOpacity: 1 }).addTo(grp);
    if (isSel && (tool === null)) pl.pts.forEach((p, i) => {
      const mk = L_.marker(ll(p), { draggable: true, icon: L_.divIcon({ className: '', html: '<div class="vert"></div>', iconSize: [14, 14], iconAnchor: [7, 7] }) }).addTo(handles);
      mk.on('drag', (e) => { const q = pt(e.target.getLatLng()); pl.pts[i] = q; poly.setLatLngs(pl.pts.map(ll)); });
      mk.on('dragend', () => { undoSt.push(undoSnapPts); redoSt = []; afterChange(); });
      mk.on('dragstart', () => { undoSnapPts = snap(); });
      mk.on('contextmenu', () => { if (pl.pts.length > 3) mutate(() => pl.pts.splice(i, 1)); });
    });
  });
  S.obstacles.forEach(o => {
    const isSel = sel?.type === 'obstacle' && sel.id === o.id;
    const poly = L_.polygon(o.pts.map(ll), { color: '#444', weight: isSel ? 4 : 2, fillColor: '#888', fillOpacity: 0.7 }).addTo(grp); poly.bindTooltip(`${o.name} · ${o.h} m`, { sticky: true });
    poly.on('click', (e) => { if (tool) return; L_.DomEvent.stopPropagation(e); sel = { type: 'obstacle', id: o.id }; redraw(); renderSide(); });
  });
  (S.neighbors || []).forEach(n => L_.polygon(n.pts.map(ll), { color: '#7a5', weight: 1, fillColor: '#7a5', fillOpacity: 0.25, interactive: false }).addTo(grp));
  drawPanels();
  if (draft.length) { const pts = draft.map(ll); if (cur) pts.push(cur); L_.polyline(pts, { color: '#ffeb3b', weight: 3, dashArray: '6 4' }).addTo(grp); draft.forEach(p => L_.circleMarker(ll(p), { radius: 5, color: '#ffeb3b', fillOpacity: 1 }).addTo(grp)); }
  if (S._cal?.length) { S._cal.forEach(p => L_.circleMarker(ll(p), { radius: 6, color: '#f0f', fillOpacity: 1 }).addTo(grp)); if (S._cal.length === 2) L_.polyline(S._cal.map(ll), { color: '#f0f', weight: 3 }).addTo(grp); }
  drawShadowPreview();
}
let undoSnapPts = null;
// Sombra proyectada de obstáculos y vecinos a la hora elegida
function drawShadowPreview() {
  shadowGrp.clearLayers(); if (!sunPrev.on || step !== 5) return;
  const dt = new Date(Date.UTC(2023, sunPrev.month, 15, 0, 0, 0) + (sunPrev.hour - S.origin.lon / 15) * 3600000), sp = G.sunPos(S.origin.lat, S.origin.lon, dt);
  if (sp.el <= 1) return; const az = G.localAz(S, sp.az), dir = G.azVec((az + 180) % 360), k = 1 / Math.tan(sp.el * D2R);
  const casters = G.buildCasters(S).filter(c => c.kind !== 'cubierta');
  casters.forEach(c => {
    const h = c.top(c.poly[0].x, c.poly[0].y) - (c.kind === 'obstaculo' ? (c.top(c.poly[0].x, c.poly[0].y) - 0) * 0 : 0); const hh = c.kind === 'vecino' ? c.top(0, 0) : c.top(0, 0) - (S.planes.find(p => p.id === c.plane) ? G.roofZ(S, S.planes.find(p => p.id === c.plane), G.polyCentroid(c.poly)) : 0);
    const sh = { x: dir.x * hh * k, y: dir.y * hh * k };
    c.poly.forEach((p, i) => { const q = c.poly[(i + 1) % c.poly.length]; L_.polygon([p, q, { x: q.x + sh.x, y: q.y + sh.y }, { x: p.x + sh.x, y: p.y + sh.y }].map(ll), { stroke: false, fillColor: '#000', fillOpacity: 0.35, interactive: false }).addTo(shadowGrp); });
    L_.polygon(c.poly.map(p => ll({ x: p.x + sh.x, y: p.y + sh.y })), { stroke: false, fillColor: '#000', fillOpacity: 0.35, interactive: false }).addTo(shadowGrp);
  });
}
async function revAddr(lat, lon) {
  try { const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&accept-language=es&lat=${lat}&lon=${lon}`); const j = await r.json(); S.address = j.display_name || ''; } catch { S.address = ''; }
  scheduleSave();
}
async function geocode(q) {
  const r = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=5&q=' + encodeURIComponent(q)); return r.json();
}
async function overpass(lat, lon, rad) {
  const q = `[out:json][timeout:40];way["building"](around:${rad},${lat},${lon});out geom tags;`;
  const eps = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
  let err; for (let round = 0; round < 2; round++) for (const u of eps) { try { const r = await fetch(u + '?data=' + encodeURIComponent(q), { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); try { localStorage.setItem('srs-ovp-' + lat.toFixed(3) + ',' + lon.toFixed(3) + ',' + rad, JSON.stringify(j.elements)); } catch { } return j.elements; } catch (e) { err = e; } }
  const c = localStorage.getItem('srs-ovp-' + lat.toFixed(3) + ',' + lon.toFixed(3) + ',' + rad); if (c) { status('Servidores OSM sin respuesta: uso la última descarga real guardada en este navegador'); return JSON.parse(c); }
  throw err;
}
function osmToLocal(el) { return el.geometry.slice(0, -1).map(g => pt({ lat: g.lat, lng: g.lon })); }
let osmCache = null;
function applyOsmTags(pl, t = {}) {
  if (t['roof:shape'] === 'flat') { pl.flat = true; pl.tiltSource = 'OSM'; }
  const ang = parseFloat(t['roof:angle']); if (ang >= 0 && ang <= 60) { pl.tilt = ang; pl.tiltSource = 'OSM'; }
  const dir = parseFloat(t['roof:direction'] ?? t['roof:slope:direction']); if (dir >= 0 && dir <= 360) pl.az = Math.round(dir);
  const h = parseFloat(t.height); if (h > 2 && !pl.flat) { /* altura total: solo informativa */ }
}
async function importOsmAt(p) {
  hint('Buscando contornos en OpenStreetMap…');
  try {
    const c = ll(p); if (!osmCache || osmCache.at < Date.now() - 600000) osmCache = { at: Date.now(), els: await overpass(c.lat, c.lng, 250) };
    const el = osmCache.els.find(e => G.pointInPoly(p, osmToLocal(e)));
    if (!el) { hint('No hay edificio de OSM en ese punto'); return; }
    const pts = osmToLocal(el); mutate(() => { const pl = { id: uid(), name: 'Faldón ' + (S.planes.length + 1), pts, tilt: 15, az: 180, flat: false, eave: S.baseHeight, panelTilt: 15, mountAz: 180, tiltSource: 'estimado', osm: el.id }; pl.az = G.suggestAzimuth(S, pl); applyOsmTags(pl, el.tags); S.planes.push(pl); sel = { type: 'plane', id: pl.id }; relayout(pl); });
    hint('Contorno importado. Revisa inclinación y acimut.'); setTimeout(() => hint(HINTS[tool] || ''), 2500);
  } catch (e) { hint('OpenStreetMap no responde: ' + e.message); }
}
async function loadNeighbors() {
  status('Cargando edificios vecinos (OSM)…');
  const els = await overpass(S.origin.lat, S.origin.lon, 160);
  const out = [];
  els.forEach(el => {
    const pts = osmToLocal(el); const c = G.polyCentroid(pts);
    if (S.planes.some(pl => G.pointInPoly(c, pl.pts) || G.pointInPoly(G.polyCentroid(pl.pts), pts))) return;
    const t = el.tags || {}; let h = parseFloat(t.height), src = 'OSM'; if (!h && t['building:levels']) h = parseFloat(t['building:levels']) * 3; if (!h) { h = S.settings.defaultNeighborH; src = 'supuesta'; }
    out.push({ id: el.id, pts, h, src });
  });
  mutate(() => S.neighbors = out); status(`${out.length} edificios vecinos cargados (${out.filter(o => o.src === 'supuesta').length} con altura supuesta de ${S.settings.defaultNeighborH} m)`);
}

// ============ Pasos / pestañas ============
const STEPS = ['Ubicación', 'Medición', 'Obstáculos', 'Placas', 'Sombras', 'Producción', 'Plano', 'Presentación', '3D y vídeo', 'Proyectos'];
function renderSteps() { $('#steps').innerHTML = STEPS.map((s, i) => `<button data-act="step" data-i="${i + 1}" class="${step === i + 1 ? 'on' : ''}"><b>${i + 1}</b>${s}</button>`).join(''); }
function setStep(n) {
  step = n; renderSteps(); tool = null; draft = []; hint('');
  const mapSteps = [1, 2, 3, 4, 5]; $('#mapbox').classList.toggle('hidden', !mapSteps.includes(n)); $('#view').classList.toggle('hidden', mapSteps.includes(n));
  if (mapSteps.includes(n) && map) setTimeout(() => { map.invalidateSize(); redraw(); }, 50);
  renderSide(); renderTools(); renderView();
}
function renderAll() { $('#pname').value = S.name; $('#clientlbl').textContent = 'Cliente: ' + S.client; renderSteps(); renderSide(); renderTools(); renderView(); updUndo(); redraw(); }
function renderTools() {
  const b = (t, label, extra = '') => `<button class="b ${tool === t ? 'on' : ''}" data-act="tool" data-t="${t}" ${extra}>${label}</button>`;
  let h = '';
  if (step === 2) h = b('plane', '✏️ Dibujar faldón') + b('osm', '🏢 Contorno OSM') + (S.mode === 'photo' ? b('calib', '📏 Calibrar escala') : '');
  if (step === 3) h = b('obstacle', '✏️ Dibujar obstáculo');
  if (step === 4) h = b('panel', '➕ Añadir placa') + `<button class="b alt" data-act="delsel" ${sel ? '' : 'disabled'}>🗑 Borrar</button><button class="b alt" data-act="rotsel" ${sel?.type === 'panel' ? '' : 'disabled'}>⟳ Girar V/H</button>`;
  if ((step === 4 || step === 5) && S.mode === 'map') h += '<span class="note" style="align-self:center">Instalación exterior:</span>' + b('bos-inv', '⚡ Inversor') + b('bos-cuadro', '🔌 Cuadro') + b('bos-contador', '📟 Contador') + b('bos-conex', '🏭 Conexión red') + b('bos-via', '↪ Punto intermedio') + '<button class="b alt" data-act="bosclear">Borrar recorrido</button>';
  if (step <= 5 && S.mode === 'map') h += `<button class="b alt" data-act="gps">📍 Mi ubicación</button>`;
  $('#maptools').innerHTML = h;
}
function planeCard(pl) {
  const m = G.planeMeasures(S, pl), isSel = sel?.type === 'plane' && sel.id === pl.id;
  const n = S.panels.filter(p => p.plane === pl.id).length;
  return `<div class="card ${isSel ? 'sel' : ''}" data-act="selplane" data-id="${pl.id}">
  <div class="row"><input data-pk="name" data-id="${pl.id}" value="${esc(pl.name)}" class="grow"><button class="b red" data-act="delplane" data-id="${pl.id}">✕</button></div>
  <div class="note">Planta ${fmt(m.plan, 1)} m² · <b>real ${fmt(m.real, 1)} m²</b> · perímetro ${fmt(m.perimeter, 1)} m · ${n} placas</div>
  <div class="row"><label><input type="checkbox" data-pk="flat" data-id="${pl.id}" ${pl.flat ? 'checked' : ''}> Cubierta plana</label></div>
  ${pl.flat ? `<div class="row"><label>Montaje <select data-pk="mount" data-id="${pl.id}"><option value="sur" ${pl.mount !== 'ew' ? 'selected' : ''}>Sur (triángulo)</option><option value="ew" ${pl.mount === 'ew' ? 'selected' : ''}>Este-Oeste (tienda)</option></select></label></div>${pl.mount === 'ew' ? '<div class="note">Este-oeste: placas a 10° en parejas espalda con espalda, sin sombra entre filas y más kWp por m² (menos kWh por kWp, curva de producción más plana).</div>' : ''}<div class="row"><label>Inclinación placas <input type="number" data-pk="panelTilt" data-id="${pl.id}" value="${pl.panelTilt}" min="5" max="40"> °</label>${pl.mount === 'ew' ? '' : `<label>Orientación <input type="number" data-pk="mountAz" data-id="${pl.id}" value="${pl.mountAz}" min="0" max="360"> °</label>`}</div>`
      : `<div class="row"><label>Inclinación <input type="number" data-pk="tilt" data-id="${pl.id}" value="${pl.tilt}" min="0" max="60" step="0.5"> °</label><label>Acimut <input type="number" data-pk="az" data-id="${pl.id}" value="${pl.az}" min="0" max="360"> °</label><button class="b alt" data-act="suggaz" data-id="${pl.id}" title="Perpendicular al lado más largo, cara al sur">sugerir acimut</button></div>`}
  <details><summary>📐 Medir / calcular inclinación (gratis)</summary>
   <div class="row"><label>Pendiente <input type="number" id="slp-${pl.id}" value="10" step="1" style="width:60px"> %</label><button class="b alt" data-act="tiltslope" data-id="${pl.id}">Aplicar</button></div>
   <div class="row"><label>Cumbrera <input type="number" id="rh-${pl.id}" step="0.1" style="width:56px"> m</label><label>alero <input type="number" id="eh-${pl.id}" step="0.1" style="width:56px"> m</label><label>distancia horizontal <input type="number" id="rd-${pl.id}" step="0.1" style="width:56px"> m</label><button class="b alt" data-act="tiltheights" data-id="${pl.id}">Aplicar</button></div>
   <div class="row"><button class="b alt" data-act="phone" data-id="${pl.id}">📱 Medir con el móvil</button></div>
   <div class="row"><select id="pre-${pl.id}"><option value="10">Chapa / panel sándwich (≈ 10 %)</option><option value="15">Chapa con más pendiente (≈ 15 %)</option><option value="30">Teja (≈ 30 %)</option><option value="40">Teja (≈ 40 %)</option></select><button class="b alt" data-act="tilttypical" data-id="${pl.id}">Valor típico</button></div>
   <div class="note">Los valores típicos son estimaciones, no medidas. Con el móvil: apoya el teléfono plano sobre el faldón con la parte SUPERIOR hacia el alero (cuesta abajo).</div></details>
  <div class="row"><label>Altura del alero <input type="number" data-pk="eave" data-id="${pl.id}" value="${pl.eave}" min="2" max="40" step="0.5"> m</label></div>
  <div class="note">Acimut: 0 = N, 90 = E, 180 = S, 270 = O (hacia donde mira el faldón, cuesta abajo). ${pl.tiltSource === 'estimado' ? '<span style="color:#b06">⚠ Inclinación estimada, no medida: verifícala.</span>' : ''}</div></div>`;
}
function renderSide() {
  const el = $('#side'); const keepScroll = el.scrollTop; let h = '';
  if (step === 1) {
    h = `<h3>1 · Ubicación e imagen</h3>
    <div class="row"><button class="b ${S.mode === 'map' ? '' : 'alt'}" data-act="mode" data-m="map">🛰 Ortofoto (mapa)</button><button class="b ${S.mode === 'photo' ? '' : 'alt'}" data-act="mode" data-m="photo">🖼 Foto / captura</button></div>`;
    if (S.mode === 'map') h += `<div class="row"><input id="addr" placeholder="Dirección, p. ej. Calle Mayor 1, Linares" class="grow" type="search" enterkeyhint="search" autocomplete="street-address" autocapitalize="words" autocorrect="off"><button class="b" data-act="geo">Buscar</button></div><div id="geores"></div>
      <div class="note">Origen del proyecto: ${S.origin.lat.toFixed(5)}, ${S.origin.lon.toFixed(5)}. Ortofoto Esri (zoom hasta 19 con datos reales) o PNOA del IGN (capa en el selector del mapa). Google Earth no permite medir ni exportar por programa: haz una captura y súbela con «Foto / captura».</div>
      <div class="row"><button class="b alt" data-act="setorigin">Fijar origen en el centro del mapa</button></div>
`;
    else h += `<div class="row"><label class="b" data-act="pickphoto">Subir foto o captura</label><label class="b alt" data-act="pickcam">📷 Hacer foto</label></div>
      ${S.photo ? `<div class="ok">Foto cargada ${S.photo.w}×${S.photo.h}px · escala ${(S.photo.scale).toFixed(4)} m/px ${S.photo.calibrated ? '(calibrada ✓)' : '<b>(sin calibrar)</b>'}</div>
      <div class="row"><label>Norte en la foto: <input type="number" id="northoff" value="${S.northOffset}" min="-180" max="180"> ° (0 = arriba; positivo = el norte apunta a la derecha)</label></div>
      <div class="row"><label>Latitud <input type="number" id="plat" value="${S.origin.lat}" step="0.0001"></label><label>Longitud <input type="number" id="plon" value="${S.origin.lon}" step="0.0001"></label></div>
      <div class="note">La latitud/longitud se usan para el sol y el clima. Calibra la escala en el paso 2 (📏) con una medida conocida; hasta entonces las medidas no valen.</div>` : '<div class="note">Sube una foto cenital (de arriba) para medir. Si no es cenital, las medidas tendrán error.</div>'}`;
    h += `<h3>Visita a la cubierta</h3><button class="b alt" data-act="visita">📋 Hoja de visita (imprimir)</button><div class="note">Lista de comprobaciones para llevar al tejado.</div>`;
    if (S.mode === 'photo' && S._calDist) h += '';
  }
  if (step === 2) {
    h = `<h3>2 · Medición de faldones</h3><div class="note">Dibuja cada faldón sobre la imagen (clic en las esquinas). Arrastra los puntos para ajustar; clic derecho en un punto lo borra.</div>`;
    if (S.mode === 'photo' && S._calDist != null) h += `<div class="warn"><b>Medida marcada: ${fmt(S._calDist, 3)} (unidades actuales)</b><div class="row"><label>Longitud real: <input type="number" id="calreal" step="0.01" min="0.01"> m</label><button class="b" data-act="applycal">Aplicar escala</button></div></div>`;
    if (S.mode === 'photo' && !S.photo?.calibrated) h += '<div class="warn">Antes de medir, calibra la escala (botón 📏 del mapa).</div>';
    h += S.planes.map(planeCard).join('') || '<div class="note">Aún no hay faldones. Pulsa ✏️ Dibujar faldón o 🏢 Contorno OSM.</div>';
    h += `<div class="row"><label>Altura de la cubierta/alero por defecto <input type="number" id="baseh" value="${S.baseHeight}" step="0.5"> m</label></div>
    <div class="row"><label>Google Solar API (opcional) <input id="gkey" placeholder="clave API (desactivada)" value="${esc(S.gkey || '')}"></label></div><button class="b alt" data-act="gsolar" ${S.gkey ? '' : 'disabled'}>Pedir inclinación/acimut a Google Solar</button><div class="note">Desactivada por defecto: puede tener coste. Cobertura limitada. Función sin probar con clave real.</div>`;
  }
  if (step === 3) {
    h = `<h3>3 · Obstáculos y zonas</h3><div class="note">Chimeneas, claraboyas, antenas, equipos. Las placas no se colocan encima ni a menos de la distancia de seguridad.</div>
    <div class="row"><label>Retranqueo al borde <input type="number" data-sk="setback" value="${S.settings.setback}" step="0.1" min="0"> m</label></div>
    <div class="row"><label>Distancia a obstáculos <input type="number" data-sk="obsMargin" value="${S.settings.obsMargin}" step="0.1" min="0"> m</label></div>
    <div class="row"><label>Pasillo de mantenimiento cada <input type="number" data-sk="aisleEvery" value="${S.settings.aisleEvery}" min="0" step="1"> filas (0 = sin)</label><label>ancho <input type="number" data-sk="aisleW" value="${S.settings.aisleW}" step="0.1"> m</label></div>`;
    h += S.obstacles.map(o => `<div class="card ${sel?.type === 'obstacle' && sel.id === o.id ? 'sel' : ''}" data-act="selobs" data-id="${o.id}"><div class="row"><input data-ok="name" data-id="${o.id}" value="${esc(o.name)}" class="grow"><button class="b red" data-act="delobs" data-id="${o.id}">✕</button></div><div class="row"><label>Tipo <select data-ok="kind" data-id="${o.id}">${['chimenea', 'claraboya', 'antena', 'equipo', 'zona de paso', 'otro'].map(k => `<option ${o.kind === k ? 'selected' : ''}>${k}</option>`).join('')}</select></label><label>Altura <input type="number" data-ok="h" data-id="${o.id}" value="${o.h}" step="0.1" min="0"> m</label></div><div class="note">Área ${fmt(G.polyArea(o.pts), 2)} m²</div></div>`).join('') || '<div class="note">Sin obstáculos.</div>';
  }
  if (step === 4) {
    const m = S.catalog[S.panelIdx], kwp = S.panels.reduce((a, p) => a + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000;
    h = `<h3>4 · Placas</h3><div class="row"><label>Modelo <select id="pmodel">${S.catalog.map((c, i) => `<option value="${i}" ${i === S.panelIdx ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label></div>
    <div class="row"><button class="b" data-act="autolay">⚡ Colocar todas las placas (aprovecha toda la cubierta)</button></div>
    <div class="row"><button class="b alt" data-act="autobos">🔌 Proponer inversor, cuadro, contador y recorrido</button></div><div class="note">Se proponen solos al colocar las placas. Puedes moverlos con los botones del mapa.</div>
    <div class="row"><button class="b alt" data-act="autolay1" ${sel?.type === 'plane' ? '' : 'disabled'}>Solo la cubierta seleccionada</button><button class="b alt red" data-act="clearpanels">Quitar todas</button></div>
    <div class="row"><label>Orientación al añadir a mano <select id="orient"><option value="V" ${S._orient !== 'H' ? 'selected' : ''}>Vertical</option><option value="H" ${S._orient === 'H' ? 'selected' : ''}>Horizontal</option></select></label></div>
    <div class="row"><label>Separación entre placas <input type="number" data-sk="gapH" value="${S.settings.gapH}" step="0.01" min="0"> m</label></div>
    <div class="kpis"><div class="kpi"><b>${S.panels.length}</b><small>placas</small></div><div class="kpi"><b>${fmt(kwp, 2)} kWp</b><small>potencia pico</small></div></div>
    <div class="note">Arrastra una placa para moverla · R o ⟳ la gira · Supr la borra. Rojo = fuera de cubierta o sobre un obstáculo. En cubierta plana la separación entre filas se calcula con el sol del mediodía del solsticio de invierno para que no se sombreen.</div>
    <div class="note">Voc, Vmp, Isc, Imp y kg vienen con valores típicos: copia los de la ficha técnica de tu panel para que el diseño eléctrico (paso 7) sea fiable.</div><h3>Catálogo editable</h3><table><tr><th>Nombre</th><th>Ancho m</th><th>Largo m</th><th>W</th><th>Efic. %</th><th>€</th><th>Voc V</th><th>Vmp V</th><th>Isc A</th><th>Imp A</th><th>kg</th></tr>${S.catalog.map((c, i) => `<tr><td><input data-ck="name" data-i="${i}" value="${esc(c.name)}"></td>${['w', 'l', 'wp', 'eff', 'price', 'voc', 'vmp', 'isc', 'imp', 'kg'].map(k => `<td><input type="number" data-ck="${k}" data-i="${i}" value="${c[k] ?? DS.MODEL_DEFAULT[k]}" step="any" style="width:62px"></td>`).join('')}</tr>`).join('')}</table>
    <button class="b alt" data-act="addmodel">+ Añadir modelo</button>`;
  }
  if (step === 5) {
    const withShade = S.panels.filter(p => p.shade != null);
    h = `<h3>5 · Sombras</h3><div class="note">Se calcula si cada placa recibe sol directo en 12 días representativos (uno por mes) cada 30 minutos, con obstáculos, otras cubiertas y edificios vecinos.</div>
    <div class="row"><button class="b alt" data-act="neigh">Cargar edificios vecinos (OSM)</button><span class="note">${S.neighbors?.length || 0} cargados</span></div>
    <div class="row"><button class="b" data-act="shade" ${S.panels.length ? '' : 'disabled'}>☀ Calcular sombras</button></div><progress id="shprog" value="0" max="1" class="hidden"></progress>
    <h3>Vista de sombras a una hora</h3>
    <div class="row"><label><input type="checkbox" id="spon" ${sunPrev.on ? 'checked' : ''}> Mostrar sombras proyectadas en el mapa</label></div>
    <div class="row"><label>Mes <select id="spm">${R.MONTHS.map((m, i) => `<option value="${i}" ${i === sunPrev.month ? 'selected' : ''}>${m}</option>`).join('')}</select></label><label>Hora solar <input type="range" id="sph" min="6" max="20" step="0.25" value="${sunPrev.hour}"> <span id="sphv">${sunPrev.hour}</span></label></div>
    <div id="sunchart"></div>`;
    if (withShade.length) {
      const avg = withShade.reduce((a, p) => a + p.shade, 0) / withShade.length, worst = Math.max(...withShade.map(p => p.shade));
      h += `<div class="ok">Pérdida media por sombras (ponderada): <b>${fmt(avg * 100, 1)} %</b> · peor placa ${fmt(worst * 100, 1)} %</div><div class="row"><label><input type="checkbox" id="heat" ${heat ? 'checked' : ''}> Mapa de calor sobre las placas (verde = sin sombra, rojo ≥ 30 %)</label></div>
      <table><tr><th>Cubierta</th><th>Placas</th><th>Pérdida media</th></tr>${S.planes.map(pl => { const ps = withShade.filter(p => p.plane === pl.id); return ps.length ? `<tr><td>${esc(pl.name)}</td><td>${ps.length}</td><td>${fmt(ps.reduce((a, p) => a + p.shade, 0) / ps.length * 100, 1)} %</td></tr>` : ''; }).join('')}</table>`;
    }
    h += `<div class="note">No incluye árboles ni autosombreado entre filas minuto a minuto (la separación en cubierta plana se diseña para el solsticio de invierno).</div>`;
  }
  if (step === 6) h = prodSide();
  if (step === 7) h = planoSide();
  if (step === 8) h = presSide();
  if (step === 9) h = v3Side();
  if (step === 10) h = projSide();
  el.innerHTML = h; el.scrollTop = keepScroll;
  if (step === 5) drawSunChart();
  if (step === 10) fillProjects();
}
function drawSunChart() {
  const c = document.createElement('canvas'); c.width = 340; c.height = 190; const x = c.getContext('2d'); x.fillStyle = '#f7f9fc'; x.fillRect(0, 0, 340, 190); x.strokeStyle = '#ccd'; x.fillStyle = '#556'; x.font = '10px sans-serif';
  for (let a = 0; a <= 360; a += 60) { x.beginPath(); x.moveTo(20 + a / 360 * 310, 10); x.lineTo(20 + a / 360 * 310, 170); x.stroke(); x.fillText(a + '°', 10 + a / 360 * 310, 184); }
  for (let e = 0; e <= 90; e += 30) { x.beginPath(); x.moveTo(20, 170 - e / 90 * 160); x.lineTo(330, 170 - e / 90 * 160); x.stroke(); x.fillText(e + '°', 0, 173 - e / 90 * 160); }
  [[5, '#2980b9', 'jun'], [11, '#c0392b', 'dic'], [2, '#27ae60', 'mar/sep']].forEach(([m, col, nm], k) => { x.strokeStyle = col; x.lineWidth = 2; x.beginPath(); let st = false; for (let h = 3; h <= 21; h += 0.25) { const s = G.sunPos(S.origin.lat, S.origin.lon, new Date(Date.UTC(2023, m, m === 2 ? 20 : 21) + (h - S.origin.lon / 15) * 3600000)); if (s.el < 0) continue; const X = 20 + s.az / 360 * 310, Y = 170 - s.el / 90 * 160; st ? x.lineTo(X, Y) : x.moveTo(X, Y); st = true; } x.stroke(); x.fillStyle = col; x.fillText(nm, 240 + k * 36, 14); });
  const d = $('#sunchart'); if (d) { d.innerHTML = '<div class="note">Trayectoria solar (altura vs acimut) en los solsticios y equinoccio:</div>'; d.appendChild(c); }
}

// ----- Producción -----
function prodSide() {
  const e = S.econ, st = S.settings;
  return `<h3>6 · Producción y economía</h3>
  <div class="row"><button class="b" data-act="calc" ${S.panels.length ? '' : 'disabled'}>▶ Calcular producción y economía</button></div>${S.panels.length ? '' : '<div class="warn">Primero coloca placas (paso 4).</div>'}
  <h3>Sistema</h3>
  <div class="row"><label>Pérdidas del sistema <input type="number" data-sk="losses" value="${st.losses}" step="0.5"> %</label><label>Coef. temperatura <input type="number" data-sk="tempCoef" value="${st.tempCoef}" step="0.01"> %/°C</label></div>
  <div class="row"><label>NOCT <input type="number" data-sk="noct" value="${st.noct}"> °C</label><label>Albedo <input type="number" data-sk="albedo" value="${st.albedo}" step="0.05"></label></div>
  <h3>Consumo y precios</h3>
  <div class="row"><label>Consumo anual <input type="number" data-ek="consumption" value="${e.consumption}" step="500"> kWh</label><label>Perfil <select data-ek="profile">${[['vivienda', 'Vivienda'], ['oficina', 'Oficina (L-V 8-19 h)'], ['industria', 'Industria (L-S 7-22 h)'], ['continuo', 'Continuo 24 h']].map(([v, n]) => `<option value="${v}" ${e.profile === v ? 'selected' : ''}>${n}</option>`).join('')}</select></label></div>
  <details><summary>🧾 Consumo mensual de mi factura (opcional)</summary><div class="grid2">${R.MONTHS.map((m, i) => `<label>${m} <input type="number" data-mon="${i}" value="${S.econ.monthly?.[i] ?? ''}" placeholder="kWh" style="width:64px"></label>`).join('')}</div><div class="row"><button class="b alt" data-act="clearmon">Borrar</button><button class="b alt" data-act="summon">Usar suma como consumo anual</button></div><div class="note">Si lo rellenas, el consumo de cada mes se reparte por horas con el perfil elegido y sale un autoconsumo más realista.</div></details>
  <div class="row"><label>Tarifa <select data-ek="tariff"><option value="plana" ${e.tariff !== '2.0TD' ? 'selected' : ''}>Precio único</option><option value="2.0TD" ${e.tariff === '2.0TD' ? 'selected' : ''}>2.0TD por periodos (punta/llano/valle)</option></select></label></div>
  ${e.tariff === '2.0TD' ? `<div class="row"><label>Punta <input type="number" data-ek="p_punta" value="${e.p_punta}" step="0.01" style="width:64px"></label><label>Llano <input type="number" data-ek="p_llano" value="${e.p_llano}" step="0.01" style="width:64px"></label><label>Valle <input type="number" data-ek="p_valle" value="${e.p_valle}" step="0.01" style="width:64px"></label> €/kWh</div><div class="note">Punta 10-14 y 18-22 h, llano 8-10, 14-18 y 22-24 h, valle 0-8 h (L-V); fines de semana todo valle (festivos nacionales no incluidos). Pon los precios de TU factura: los de aquí son ejemplos.</div>` : `<div class="row"><label>Compra <input type="number" data-ek="buy" value="${e.buy}" step="0.01"> €/kWh</label></div>`}
  <div class="row"><label>Excedentes <input type="number" data-ek="sell" value="${e.sell}" step="0.01"> €/kWh</label></div>
  <div class="row"><label>Coste instalación <input type="number" data-ek="pricePerWp" value="${e.pricePerWp}" step="0.05"> €/Wp</label><label>Batería <input type="number" data-ek="priceBattery" value="${e.priceBattery}" step="10"> €/kWh</label></div>
  <div class="row"><label>Degradación <input type="number" data-ek="degradation" value="${e.degradation}" step="0.1"> %/año</label><label>Subida tarifa <input type="number" data-ek="inflation" value="${e.inflation}" step="0.5"> %/año</label></div>
  <div class="row"><label>Mantenimiento <input type="number" data-ek="maintenance" value="${e.maintenance}" step="0.1"> %/año</label><label>CO₂ red <input type="number" data-ek="co2" value="${e.co2}" step="0.01"> kg/kWh</label></div>
  <div class="row"><button class="b alt" data-act="fitscen">🎯 Ajustar escenario C a mi consumo</button></div><div class="note">Pone el escenario C con las placas necesarias para producir lo que consumes y recalcula.</div>
  <h3>Ayudas fiscales</h3>
  <div class="row"><label>Subvención directa <input type="number" data-ek="subsidy" value="${e.subsidy}" step="100"> €</label><label>Bonificación ICIO <input type="number" data-ek="icioBonus" value="${e.icioBonus}" step="50"> €</label></div>
  <div class="row"><label>Deducción IRPF <select data-ek="irpfPct"><option value="0" ${!e.irpfPct ? 'selected' : ''}>No aplica / empresa</option><option value="10" ${e.irpfPct == 10 ? 'selected' : ''}>10 % (inmueble propio)</option><option value="20" ${e.irpfPct == 20 ? 'selected' : ''}>20 % (vivienda en edificio residencial)</option></select></label></div>
  <div class="note">IRPF autoconsumo desde 1-1-2026: 10 % o 20 %, base máxima 5.000 €/año (AEAT). Las subvenciones autonómicas se abren y cierran a menudo: confirma la vigencia antes de contarlas. Inversión neta = coste − subvención − IRPF − ICIO.</div>
  <div class="row"><label><input type="checkbox" data-ek="excedentes" ${e.excedentes !== false ? 'checked' : ''}> Con vertido de excedentes (para trámites)</label><label>Tasa de descuento <input type="number" data-ek="discount" value="${e.discount}" step="0.5" style="width:60px"> %</label></div>
  <h3>Comparar ofertas</h3><table><tr><th>Oferta</th><th>kWp</th><th>Precio €</th><th></th></tr>${(S.offers || []).map((o, i) => `<tr><td><input data-of="name" data-i="${i}" value="${esc(o.name)}"></td><td><input type="number" data-of="kwp" data-i="${i}" value="${o.kwp}" step="0.1" style="width:56px"></td><td><input type="number" data-of="price" data-i="${i}" value="${o.price}" style="width:70px"></td><td><button class="b red" data-act="deloffer" data-i="${i}">✕</button></td></tr>`).join('')}</table><button class="b alt" data-act="addoffer">+ Añadir oferta recibida</button>
  <div class="note">Mete el precio final con IVA y los kWp de cada presupuesto: se calcula €/Wp, amortización y TIR con tu consumo y tu producción.</div>
  <h3>Escenarios</h3><table><tr><th>Nombre</th><th>% placas</th><th>Batería kWh</th></tr>${S.scen.map((s, i) => `<tr><td><input data-sc="name" data-i="${i}" value="${esc(s.name)}"></td><td><input type="number" data-sc="pct" data-i="${i}" value="${s.pct}" style="width:56px"></td><td><input type="number" data-sc="battery" data-i="${i}" value="${s.battery}" style="width:56px"></td></tr>`).join('')}</table>
  <div class="note">Producción: irradiancia horaria real (ERA5, media 2021-2023) vía Open-Meteo + modelo propio de plano inclinado y temperatura de célula. Autoconsumo: simulación hora a hora con el perfil elegido; batería con rendimiento ida y vuelta del 90 %.</div>`;
}
async function ensureShade(prog) { if (S.panels.some(p => p.shade == null)) await G.computeShading(S, prog); }
async function doCalc() {
  const v = $('#view'); v.innerHTML = '<div class="panelbox"><progress id="cprog" max="1" value="0"></progress><div id="cmsg">Calculando sombras…</div></div>';
  try {
    await ensureShade((f) => { const p = $('#cprog'); if (p) p.value = f * 0.5; });
    $('#cmsg') && ($('#cmsg').textContent = 'Obteniendo irradiancia real…');
    try { climate = await PR.loadClimate(S.origin.lat, S.origin.lon, (t) => $('#cmsg') && ($('#cmsg').textContent = t)); } catch (e) { climate = PR.clearSkyClimate(S.origin.lat, S.origin.lon); status('Sin datos de irradiancia reales (' + e.message + '): usando ESTIMACIÓN'); }
    prod = PR.simulateProduction(S, climate); scen = S.scen.map(sc => PR.runScenario(S, prod, sc)); prod.pvgis = null; renderView();
    PR.pvgisCheck(S, prod).then(r => { prod.pvgis = r || false; if (step === 6) renderView(); });
  } catch (e) { v.innerHTML = `<div class="warn">Error: ${esc(e.message)}</div>`; }
}
function prodView() {
  if (!S.panels.length) return '<div class="panelbox">Coloca placas en el paso 4 para calcular la producción.</div>';
  if (!prod) return '<div class="panelbox">Pulsa «Calcular producción y economía» en el panel de la izquierda.</div>';
  if (!scen) scen = S.scen.map(sc => PR.runScenario(S, prod, sc));
  const mc = R.chartMonthly(prod).toDataURL(), pc = R.chartPayback(scen).toDataURL();
  return `<div class="panelbox"><div class="kpis"><div class="kpi"><b>${fmt(prod.kwp, 2)} kWp</b><small>${S.panels.length} placas</small></div><div class="kpi"><b>${fmt(prod.total, 0)} kWh/año</b><small>${prod.estimate ? '<span style="color:#b06">ESTIMACIÓN ±20 %</span>' : 'producción anual'}</small></div><div class="kpi"><b>${fmt(prod.specific, 0)}</b><small>kWh/kWp·año</small></div><div class="kpi"><b>${fmt(prod.shadeLoss * 100, 1)} %</b><small>pérdida media por sombras</small></div></div>
  <div class="note">Fuente: ${esc(prod.source)}. Incertidumbre típica ±8 % con datos reales.</div>
  ${prod.pvgis ? `<div class="ok">Comprobación con PVGIS (Comisión Europea, ${prod.pvgis.via}), ${esc(prod.pvgis.group.name)} (${fmt(prod.pvgis.group.kwp, 2)} kWp, ${prod.pvgis.group.tilt.toFixed(0)}°): ${fmt(prod.pvgis.kwh, 0)} kWh/año frente a ${fmt(prod.groups[0].kwh, 0)} de esta app (sin sombras en PVGIS).</div>` : prod.pvgis === false ? '<div class="note">PVGIS no se pudo consultar desde el navegador (el servidor no admite CORS y el proxy público no respondió). El cálculo no depende de él.</div>' : '<div class="note">Consultando PVGIS para comparar…</div>'}
  <img src="${mc}" style="width:100%;max-width:900px"></div>
  <div class="panelbox"><h3>Por cubierta</h3><table><tr><th>Cubierta</th><th>Placas</th><th>kWp</th><th>Inclin.</th><th>Acimut</th><th>kWh/año</th><th>kWh/kWp</th></tr>${prod.groups.map(g => `<tr><td>${esc(g.name)}</td><td>${g.n}</td><td>${fmt(g.kwp, 2)}</td><td>${g.tilt.toFixed(0)}°</td><td>${g.az}°</td><td>${fmt(g.kwh, 0)}</td><td>${fmt(g.specific, 0)}</td></tr>`).join('')}</table></div>
  <div class="panelbox"><h3>Escenarios</h3><table><tr><th>Escenario</th><th>kWp</th><th>Producción</th><th>Autoconsumo</th><th>Cubre consumo</th><th>Ahorro €/año</th><th>Inversión €</th><th>Amortización</th><th>TIR</th><th>VAN €</th><th>€/kWh</th><th>Beneficio 25 a</th><th>CO₂ t/año</th></tr>${scen.map(r => `<tr><td>${esc(r.name)}</td><td>${fmt(r.kwp, 2)}</td><td>${fmt(r.production, 0)}</td><td>${fmt(r.selfPct, 0)} %</td><td>${fmt(r.coverPct, 0)} %</td><td>${fmt(r.saving, 0)}</td><td>${fmt(r.cost, 0)}</td><td><b>${r.payback ? fmt(r.payback, 1) + ' años' : '> 25 años'}</b></td><td>${r.irr == null ? '-' : fmt(r.irr * 100, 1) + ' %'}</td><td>${fmt(r.npv, 0)}</td><td>${r.lcoe ? fmt(r.lcoe, 3) : '-'}</td><td>${fmt(r.net25, 0)} €</td><td>${fmt(r.co2, 1)}</td></tr>`).join('')}</table><div class="note">Inversión = neta tras ayudas. TIR y VAN a 25 años (tasa de descuento ${S.econ.discount} %); coste €/kWh = coste nivelado de la energía.</div><img src="${pc}" style="width:100%;max-width:900px"></div>
  <div class="panelbox"><h3>Día típico (escenario A)</h3><img src="${dayChart().toDataURL()}" style="width:100%;max-width:900px"></div>
  <div class="panelbox"><h3>Sensibilidad (escenario A)</h3>${sensHTML()}<div class="row"><button class="b alt" data-act="dlcash">Flujo de caja 25 años (CSV)</button></div></div>
  ${offersHTML() ? `<div class="panelbox"><h3>Comparación de ofertas</h3>${offersHTML()}</div>` : ''}
  <div class="panelbox"><h3>Trámites y normativa (España)</h3><ul>${R.tramites(S, prod.kwp, S.econ.excedentes !== false).map(t => `<li>${esc(t)}</li>`).join('')}</ul><div class="note">Orientativo, no es asesoramiento jurídico. Fuentes: ${R.TRAMITES_FUENTES.map(([n, u]) => `<a href="${u}" target="_blank" rel="noopener">${esc(n)}</a>`).join(' · ')}</div></div>`;
}
function sensHTML() {
  const rows = PR.sensitivity(S, prod, S.scen[0]);
  return `<table><tr><th>Caso</th><th>Ahorro €/año</th><th>Amortización</th><th>TIR</th><th>Beneficio 25 a</th></tr>${rows.map(r => `<tr><td>${esc(r.name)}</td><td>${fmt(r.saving, 0)}</td><td>${r.payback ? fmt(r.payback, 1) + ' años' : '> 25'}</td><td>${r.irr == null ? '-' : fmt(r.irr * 100, 1) + ' %'}</td><td>${fmt(r.net25, 0)} €</td></tr>`).join('')}</table><div class="note">Muestra cuánto se mueve el resultado si el presupuesto, la tarifa o el consumo no son los esperados.</div>`;
}
function dayChart() { const s0 = scen?.[0]; const k = s0 ? s0.pct / 100 : 1; return R.chartDay([{ title: 'Día de junio', data: PR.dayProfile(S, prod, 5, k) }, { title: 'Día de diciembre', data: PR.dayProfile(S, prod, 11, k) }]); }
function offersHTML() {
  if (!prod || !S.offers?.length) return '';
  const rows = S.offers.map(o => { const r = PR.runScenario(S, prod, { name: o.name, pct: o.kwp / prod.kwp * 100, battery: 0 }, o.price); return { o, r, perWp: o.price / (o.kwp * 1000) }; });
  return `<table><tr><th>Oferta</th><th>kWp</th><th>Precio €</th><th>€/Wp</th><th>Ahorro €/año</th><th>Amortización</th><th>TIR</th><th>Beneficio 25 a</th></tr>${rows.map(({ o, r, perWp }) => `<tr><td>${esc(o.name)}</td><td>${fmt(o.kwp, 1)}</td><td>${fmt(o.price, 0)}</td><td>${fmt(perWp, 2)}</td><td>${fmt(r.saving, 0)}</td><td>${r.payback ? fmt(r.payback, 1) + ' años' : '> 25'}</td><td>${r.irr == null ? '-' : fmt(r.irr * 100, 1) + ' %'}</td><td>${fmt(r.net25, 0)} €</td></tr>`).join('')}</table><div class="note">Se estima el ahorro de cada oferta escalando la producción de tu tejado a sus kWp (sin batería), con el precio de la oferta como inversión (ayudas incluidas si las has puesto).</div>`;
}
function checks() {
  const L = [], w = (t) => L.push({ lvl: 'warn', t }), ok = (t) => L.push({ lvl: 'ok', t });
  if (!S.panels.length) { w('Aún no hay placas colocadas.'); return L; }
  if (S.mode === 'photo' && !S.photo?.calibrated) w('La foto no está calibrada: las medidas no valen hasta calibrar la escala (paso 2).');
  const est = S.planes.filter(p => !p.flat && /estimad|típic/.test(p.tiltSource || 'estimado')).map(p => p.name);
  if (est.length) w(`Inclinación solo estimada en: ${est.join(', ')}. Mídela (paso 2, "Medir / calcular inclinación") o verifícala in situ.`); else ok('Todas las inclinaciones tienen origen medido o calculado.');
  if (S.panels.some(p => p.shade == null)) w('Las sombras no están calculadas (paso 5): la producción ignora obstáculos y vecinos.'); else ok('Sombras calculadas.');
  if (S.econ.consumption === 20000 && !S.econ.monthly) w('El consumo anual es el valor por defecto (20.000 kWh). Pon el real o los 12 meses de la factura.');
  if (S.econ.tariff !== '2.0TD' && S.econ.buy === 0.16) w('El precio de la luz es el de ejemplo (0,16 €/kWh). Pon el de la factura.');
  if (S.econ.tariff === '2.0TD' && S.econ.p_punta === 0.22 && S.econ.p_llano === 0.15 && S.econ.p_valle === 0.10) w('Los precios punta/llano/valle son los de ejemplo. Pon los de la factura.');
  if (!S.settings.elec) w('Los datos del inversor del diseño eléctrico (paso 7) son de ejemplo.');
  if (S.catalog[S.panelIdx] && S.catalog[S.panelIdx].voc == null) w('Los datos eléctricos del panel (Voc, Vmp, Isc) son típicos: copia los de la ficha (paso 4).');
  if (scen?.[0] && scen[0].selfPct < 60) w(`Solo se autoconsume el ${fmt(scen[0].selfPct, 0)} % de lo producido: instalación grande para ese consumo. Prueba el escenario "ajustado al consumo".`);
  if (!S.brand.company) w('Falta el nombre de la empresa instaladora (portada del informe).');
  if (!S.brand.contact) w('Falta el contacto para el cliente (teléfono o correo).');
  if (!prod) w('Todavía no has calculado la producción (paso 6).');
  return L;
}
function summaryText() {
  if (!prod || !scen?.[0]) return '';
  const a = scen[0], p = a.payback ? fmt(a.payback, 1) + ' años' : 'más de 25 años';
  return `${S.name}${S.client ? ' · ' + S.client : ''}\nInstalación solar de ${fmt(a.kwp, 2)} kWp (${S.panels.length} placas)\nProducción estimada: ${fmt(a.production, 0)} kWh/año\nAutoconsumo: ${fmt(a.selfPct, 0)} % de lo producido; cubre el ${fmt(a.coverPct, 0)} % de un consumo de ${fmt(S.econ.consumption, 0)} kWh/año\nAhorro estimado: ${fmt(a.saving, 0)} €/año\nInversión neta estimada: ${fmt(a.cost, 0)} €\nAmortización: ${p}${a.irr != null ? ' · TIR ' + fmt(a.irr * 100, 1) + ' %' : ''}\nEstimación orientativa; se confirma tras la visita técnica.${S.brand.company ? '\n' + S.brand.company : ''}${S.brand.contact ? ' · ' + S.brand.contact : ''}`;
}
function visitSheet() {
  const items = ['Acceso a cubierta seguro (escalera, línea de vida, permiso del propietario)', 'Tipo de cubierta y material (teja, chapa, panel sándwich, plana)', 'Estado de la cubierta y fugas', 'Pendiente medida (móvil o plantilla) ____ °', 'Orientación medida con brújula ____ °', 'Medidas de cada faldón (largo × ancho) ____', 'Altura de alero y cumbrera ____ m', 'Obstáculos: chimeneas, claraboyas, antenas, equipos de climatización', 'Sombras de edificios o árboles (hora y época)', 'Separación a bordes/petos y pasillos de mantenimiento', 'Tipo de fijación posible (gancho, tornillo a correa, lastre)', 'Cuadro eléctrico: potencia contratada ____ kW, fases, ubicación', 'Distancia cubierta ↔ inversor ↔ cuadro ____ m', 'Espacio para inversor / baterías y ventilación', 'Contador y distribuidora; última factura (consumo mensual)', 'Tarifa y precios de la factura (punta / llano / valle)', 'Fotos: cubierta, cuadro, contador, accesos, obstáculos', 'Normativa local: ICIO / IBI, licencia, comunidad de vecinos'];
  const h = `<!doctype html><meta charset="utf-8"><title>Hoja de visita</title><style>body{font:14px system-ui;margin:24px;max-width:780px}h1{font-size:20px}li{margin:7px 0}.l{border-bottom:1px solid #999;display:inline-block;width:260px}</style><h1>Hoja de visita técnica · ${esc(S.name)}</h1><p>Cliente: ${esc(S.client)} · ${S.address ? 'Dirección: ' + esc(S.address) + ' · ' : ''}Ubicación: ${S.origin.lat.toFixed(5)}, ${S.origin.lon.toFixed(5)} · Fecha: <span class="l"></span></p><ul style="list-style:none;padding:0">${items.map(i => `<li>☐ ${esc(i)}</li>`).join('')}</ul><p>Notas:</p><div style="height:160px;border:1px solid #999"></div>`;
  download(new Blob([h], { type: 'text/html' }), S.name + '-hoja-visita.html');
}
// ----- Plano -----
let planoCv = null;
function planoSide() {
  return `<h3>7 · Plano técnico</h3><div class="row"><button class="b" data-act="plano">🔄 Generar / actualizar plano</button></div>
  <div class="row"><label><input type="checkbox" id="pimg" checked> Incluir ortofoto de fondo</label><label><input type="checkbox" id="pheat"> Mapa de calor de sombras</label></div>
  <div class="row"><label>Placas por string <input type="number" data-sk="modsPerString" value="${S.settings.modsPerString}" min="1" max="30"></label></div>
  <div class="row"><button class="b alt" data-act="dlpng">Descargar PNG</button><button class="b alt" data-act="dlpdf">Descargar PDF</button><button class="b alt" data-act="dlcsv">Lista de materiales CSV</button></div>
  <div class="row"><button class="b alt" data-act="dlext">Plano exterior (PNG)</button><button class="b alt" data-act="dlunif">Esquema unifilar (SVG)</button><button class="b alt" data-act="applyd">Usar distancias del recorrido en el cálculo</button></div><div class="note">El recorrido exterior se marca en el mapa (pasos 4-5: Inversor, Cuadro, Contador, Conexión red).</div>
  <h3>Diseño eléctrico (datos del inversor)</h3>${elecInputs()}
  <h3>Precios de materiales (editables)</h3>
  <div class="row"><label>Inversor <input type="number" data-bk="inverterPerKw" value="${S.settings.bom.inverterPerKw}" style="width:70px"> €/kW</label><label>Estructura <input type="number" data-bk="structure" value="${S.settings.bom.structure}" style="width:70px"> €/placa</label></div>
  <div class="row"><label>Cable <input type="number" data-bk="cablePerString" value="${S.settings.bom.cablePerString}" style="width:70px"> €/string</label><label>Protecciones <input type="number" data-bk="protectionsPerKwp" value="${S.settings.bom.protectionsPerKwp}" style="width:70px"> €/kWp</label></div>
  <div class="note">Los precios del catálogo de placas se editan en el paso 4. Precios orientativos; sin mano de obra ni permisos.</div>`;
}
async function doPlano() {
  if (!S.planes.length) { $('#view').innerHTML = '<div class="panelbox">Dibuja al menos un faldón.</div>'; return; }
  $('#view').innerHTML = '<div class="panelbox">Generando plano…</div>';
  if (!prod && S.panels.length) { try { await ensureShade(); climate = climate || await PR.loadClimate(S.origin.lat, S.origin.lon).catch(() => PR.clearSkyClimate(S.origin.lat, S.origin.lon)); prod = PR.simulateProduction(S, climate); } catch (e) { } }
  planoCv = await R.drawPlano(S, prod, { noImage: $('#pimg') && !$('#pimg').checked, heat: $('#pheat')?.checked });
  extCv = await R.drawExterior(S, prod).catch(() => null);
  renderView();
}
const EL_FIELDS = [['invKw', 'Inversor kW (0 = auto)', 1], ['ratio', 'Relación DC/AC objetivo', 0.05], ['vmax', 'Vdc máx inversor V', 10], ['mpptMin', 'MPPT mín V', 10], ['mpptMax', 'MPPT máx V', 10], ['nMppt', 'Entradas MPPT', 1], ['impptMax', 'Isc máx por MPPT A', 1], ['tmin', 'Tª mínima °C', 1], ['tcell', 'Tª célula caliente °C', 1], ['lenDC', 'Cable CC m (ida)', 1], ['secDC', 'Sección CC mm²', 1], ['lenAC', 'Cable CA m', 1], ['secAC', 'Sección CA mm²', 1], ['vac', 'Tensión CA V', 10], ['phases', 'Fases (1 o 3)', 2]];
function elecInputs() {
  const el = { ...DS.ELEC_DEFAULT, ...(S.settings.elec || {}) };
  return `<div class="grid2">${EL_FIELDS.map(([k, l, st]) => `<label>${l} <input type="number" data-el="${k}" value="${el[k]}" step="${st}" style="width:70px"></label>`).join('')}</div><div class="note">Valores de ejemplo: copia los de la ficha de tu inversor. Es una comprobación de diseño, no sustituye a la memoria técnica firmada.</div>`;
}
function unifilar() {
  if (!S.panels.length) return null;
  const kwp = S.panels.reduce((q, p) => q + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000;
  return DS.unifilarSVG(S, DS.design(S, S.catalog[S.panelIdx], kwp), kwp);
}
function designHTML() {
  if (!S.panels.length) return '';
  const kwp = S.panels.reduce((q, p) => q + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000, r = DS.design(S, S.catalog[S.panelIdx], kwp);
  return `<div class="panelbox" style="overflow:auto"><h3>Esquema unifilar</h3>${unifilar()}<div class="row"><button class="b alt" data-act="dlunif">Descargar esquema unifilar (SVG)</button></div></div><div class="panelbox"><h3>Lista de comprobación normativa (España, orientativa)</h3><ul class="note" style="line-height:1.5"><li>Autoconsumo: RD 244/2019. Hasta 100 kW hay trámite simplificado y compensación de excedentes si se cumplen sus condiciones; confirmar con la distribuidora.</li><li>Instalación de baja tensión: REBT (RD 842/2002), ITC-BT-40 generadores y ITC-BT-18 puesta a tierra. Boletín/certificado de instalador autorizado.</li><li>Protecciones: seccionador CC, DPS en CC y CA, magnetotérmico y diferencial en CA, puesta a tierra de estructura y marcos.</li><li>Estructura y cubierta: comprobar carga de viento y nieve (CTE DB-SE-AE) y la capacidad de la cubierta con un técnico.</li><li>Licencia/ICIO, IBI y comunidad de vecinos según el ayuntamiento (el municipio decide bonificaciones y trámites).</li><li>Este programa calcula y dibuja con datos reales y de ejemplo marcados. No sustituye la memoria técnica firmada.</li></ul></div><table><tr><th>Dato</th><th>Valor</th></tr>
  <tr><td>Potencia pico</td><td>${fmt(kwp, 2)} kWp (${r.nMod} placas)</td></tr>
  <tr><td>Inversor${r.inv.auto ? ' (sugerido)' : ''}</td><td>${r.inv.n} × ${fmt(r.inv.kw, 1)} kW · relación DC/AC ${fmt(r.inv.ratio, 2)}</td></tr>
  <tr><td>Placas por string permitidas</td><td>de ${r.sr.nMin} a ${r.sr.nMax} (Voc en frío ${fmt(r.sr.vocCold, 1)} V/placa, Vmp en caliente ${fmt(r.sr.vmpHot, 1)} V/placa)</td></tr>
  <tr><td>Strings con ${r.n} placas</td><td>${r.strings} en total (${r.perInv} por inversor) · ${fmt(r.vocColdStr, 0)} V en frío · ${fmt(r.vmpHotStr, 0)} V en caliente</td></tr>
  <tr><td>Caída de tensión CC</td><td>${fmt(r.dc.pct, 2)} % (${S.settings.elec?.secDC ?? DS.ELEC_DEFAULT.secDC} mm², ${S.settings.elec?.lenDC ?? DS.ELEC_DEFAULT.lenDC} m)</td></tr>
  <tr><td>Corriente CA por inversor</td><td>${fmt(r.iAC, 1)} A · protección sugerida ${r.brk ?? 'revisar'} A</td></tr>
  <tr><td>Caída de tensión CA</td><td>${fmt(r.ac.pct, 2)} %</td></tr>
  <tr><td>Peso de las placas</td><td>${fmt(r.weight, 0)} kg · ${fmt(r.kgm2, 1)} kg/m² de placa (más estructura: pide al técnico comprobar la cubierta)</td></tr></table>
  ${r.warns.length ? `<div class="warn">${r.warns.map(w => '⚠ ' + esc(w)).join('<br>')}</div>` : '<div class="ok">Sin avisos: strings, tensiones, corrientes y caídas dentro de límites con estos datos.</div>'}
  <div class="note">Cálculo simplificado: Voc en frío y Vmp en caliente con el coeficiente de tensión (−0,27 %/°C por defecto), cobre a 90 °C para la caída de tensión.</div>`;
}
function planoView() {
  if (!planoCv) return '<div class="panelbox">Pulsa «Generar / actualizar plano».</div>';
  const bom = R.bomOf(S), tot = bom.reduce((a, r) => a + r.qty * r.price, 0);
  return `<div class="panelbox"><h3>Plano de cubierta (strings y cableado)</h3><img src="${planoCv.toDataURL('image/jpeg', 0.85)}" style="width:100%"></div>${extCv ? `<div class="panelbox"><h3>Plano exterior: recorrido de cables</h3><img id="extimg" src="${extCv.toDataURL('image/jpeg', 0.85)}" style="width:100%"></div>` : ''}<div class="panelbox"><h3>Lista de materiales</h3><table><tr><th>Concepto</th><th>Cant.</th><th>Precio €</th><th>Importe €</th></tr>${bom.map(r => `<tr><td>${esc(r.item)}</td><td>${r.qty}</td><td>${fmt(r.price, 0)}</td><td>${fmt(r.qty * r.price, 0)}</td></tr>`).join('')}<tr><th colspan="3">Total materiales</th><th>${fmt(tot, 0)} €</th></tr></table></div><div class="panelbox"><h3>Diseño eléctrico</h3>${designHTML()}</div>`;
}
// ----- Presentación -----
function presSide() {
  return `<h3>8 · Presentación</h3><div class="row"><label>Empresa instaladora <input data-bk2="company" value="${esc(S.brand.company)}"></label></div>
  <div class="row"><label>Color <input type="color" data-bk2="color" value="${S.brand.color}"></label><label class="b alt" data-act="picklogo">Subir logo</label>${S.brand.logo ? '<button class="b alt red" data-act="nologo">Quitar logo</button>' : ''}</div>
  <div class="row"><label>Cliente <input data-bk2="client" value="${esc(S.client)}"></label></div>
  <div class="row"><label>Contacto (teléfono / correo) <input data-bk2="contact" value="${esc(S.brand.contact || '')}"></label></div>
  <div class="row"><label>Válida hasta <input data-bk2="validity" value="${esc(S.brand.validity || '')}" placeholder="30/12/2026"></label></div>
  <div class="row"><button class="b" data-act="report">📄 Generar informe</button><button class="b alt" data-act="copysum">📋 Copiar resumen (WhatsApp/correo)</button></div>
  <h3>Revisión antes de enseñarlo al cliente</h3>${checks().map(c => `<div class="${c.lvl === 'ok' ? 'ok' : 'warn'}">${c.lvl === 'ok' ? '✓' : '⚠'} ${esc(c.t)}</div>`).join('')}<div class="row"><button class="b alt" data-act="present" ${repHTML ? '' : 'disabled'}>🖥 Modo presentación (pantalla completa)</button><button class="b alt" data-act="dlreport" ${repHTML ? '' : 'disabled'}>Descargar informe HTML</button></div>
  <div class="note">El informe incluye portada, resumen para el cliente, tejado, plano, vista 3D, producción, economía, materiales y límites. En el HTML se pasa de diapositiva con las flechas. Imprimir → «Guardar como PDF» da el informe en PDF. El visor 3D interactivo se descarga en la pestaña 3D y vídeo.</div>`;
}
let repHTML = null;
async function snap3D() {
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:-9999px;top:0;width:1280px;height:720px'; document.body.appendChild(box);
  try { const tex = await sceneTexture(); const vw = T.makeViewer(THREE, OrbitControls, box, sceneData(), tex); vw.api.setSun(...sunFor(5, 15)); vw.view('iso'); await new Promise(r => setTimeout(r, 400)); vw.renderer.render(vw.api.scene, vw.cam); const url = vw.renderer.domElement.toDataURL('image/jpeg', 0.9); vw.dispose(); return url; } catch (e) { console.warn(e); return null; } finally { box.remove(); }
}
async function overviewImg() {
  const b = R.sceneBounds(S, 15); const w = 1600; const bd = await R.makeBackdrop(S, b, w), c = bd.getContext('2d'), k = w / (b.maxx - b.minx), P = (p) => ({ x: (p.x - b.minx) * k, y: (b.maxy - p.y) * k });
  S.planes.forEach(pl => { c.beginPath(); pl.pts.forEach((p, i) => { const q = P(p); i ? c.lineTo(q.x, q.y) : c.moveTo(q.x, q.y); }); c.closePath(); c.fillStyle = R.planeColor(S, pl.id) + '30'; c.fill(); c.strokeStyle = R.planeColor(S, pl.id); c.lineWidth = 4; c.stroke(); });
  S.panels.forEach(p => { const g = G.panelGeom(S, p); if (!g) return; c.beginPath(); g.corners.forEach((q, i) => { const z = P(q); i ? c.lineTo(z.x, z.y) : c.moveTo(z.x, z.y); }); c.closePath(); c.fillStyle = '#1f4e9cdd'; c.fill(); c.strokeStyle = '#fff'; c.lineWidth = 1; c.stroke(); });
  return bd.toDataURL('image/jpeg', 0.88);
}
async function doReport() {
  status('Generando informe…'); $('#view').innerHTML = '<div class="panelbox">Generando informe (plano, vista 3D, gráficos)…</div>';
  if (S.panels.length && (!prod || !scen)) { await ensureShade(); climate = climate || await PR.loadClimate(S.origin.lat, S.origin.lon).catch(() => PR.clearSkyClimate(S.origin.lat, S.origin.lon)); prod = PR.simulateProduction(S, climate); scen = S.scen.map(sc => PR.runScenario(S, prod, sc)); }
  planoCv = await R.drawPlano(S, prod);
  const imgs = { plano: planoCv.toDataURL('image/jpeg', 0.88), overview: await overviewImg() };
  if (prod) { imgs.monthly = R.chartMonthly(prod, S.brand.color).toDataURL(); imgs.payback = R.chartPayback(scen).toDataURL(); imgs.day = dayChart().toDataURL(); imgs.offersHTML = offersHTML(); imgs.sensHTML = sensHTML(); imgs.designHTML = designHTML(); }
  imgs.v3d = await snap3D();
  repHTML = R.buildReportHTML(S, prod, scen, imgs); status('Informe listo'); renderSide(); renderView();
}
function presView() {
  if (!repHTML) return '<div class="panelbox">Pulsa «Generar informe».</div>';
  return `<div class="panelbox" style="padding:0;height:calc(100vh - 140px)"><iframe id="repframe" style="width:100%;height:100%;border:0"></iframe></div>`;
}
// ----- 3D -----
function sunFor(month, hour) { const s = G.sunPos(S.origin.lat, S.origin.lon, new Date(Date.UTC(2023, month, 15, 0, 0, 0) + (hour - S.origin.lon / 15) * 3600000)); return [s.el, s.az]; }
function sceneData() {
  const planes = S.planes.map(pl => ({ id: pl.id, pts: pl.pts, zs: pl.pts.map(p => G.roofZ(S, pl, p)) }));
  const panels = S.panels.map(p => { const g = G.panelGeom(S, p); if (!g) return null; const c = { x: p.cx, y: p.cy }, rz = G.roofZ(S, g.pl, c), flat = g.pl.flat; return { cx: p.cx, cy: p.cy, roofz: rz, cz: rz + (flat ? 0.1 + g.d.len * Math.sin(g.tilt * D2R) / 2 : 0.1), ux: g.fr.u.x, uy: g.fr.u.y, fx: g.facing.x, fy: g.facing.y, tilt: g.tilt, wid: g.d.wid, len: g.d.len, shade: p.shade || 0, flat }; }).filter(Boolean);
  const obstacles = S.obstacles.map(o => { const cc = G.polyCentroid(o.pts), pl = S.planes.find(p => G.pointInPoly(cc, p.pts)); return { pts: o.pts, h: o.h, base: pl ? G.roofZ(S, pl, cc) : S.baseHeight }; });
  return { planes, panels, obstacles, neighbors: S.neighbors || [], bounds: R.sceneBounds(S, 90), northOffset: S.northOffset || 0, lat: S.origin.lat, lon: S.origin.lon };
}
async function sceneTexture() { const b = R.sceneBounds(S, 90), cv = await R.makeBackdrop(S, b, 2048); const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function v3Side() {
  return `<h3>9 · 3D y vídeo de dron</h3><div class="row"><button class="b" data-act="build3d">🧱 Construir / actualizar 3D</button></div>
  <div class="row">${['iso:3D', 'planta:Planta', 'sur:Sur', 'norte:Norte', 'este:Este', 'oeste:Oeste'].map(x => { const [k, n] = x.split(':'); return `<button class="b alt" data-act="view3" data-v="${k}">${n}</button>`; }).join('')}</div>
  <div class="row"><label>Mes <select id="v3m">${R.MONTHS.map((m, i) => `<option value="${i}" ${i === 5 ? 'selected' : ''}>${m}</option>`).join('')}</select></label><label>Hora solar <input type="range" id="v3h" min="6" max="20" step="0.25" value="14"> <span id="v3hv">14</span></label></div>
  <div class="row"><button class="b alt" data-act="sunanim">▶ Animar sol</button><label><input type="checkbox" id="v3heat"> Pérdidas por sombra</label><button class="b alt" data-act="png3">📷 Captura PNG</button></div>
  <h3>Vídeo de dron (MP4)</h3><div class="row"><label>Duración <select id="vdur"><option>10</option><option selected>20</option><option>30</option></select> s</label><label>Resolución <select id="vres"><option value="1920x1080">1080p</option><option value="1280x720">720p</option></select></label></div>
  <div class="row"><button class="b" data-act="video">🎬 Grabar vídeo</button><button class="b alt" data-act="dlvideo" ${lastVideo ? '' : 'disabled'}>⬇ Descargar vídeo</button></div><progress id="vprog" class="hidden" value="0" max="1"></progress>
  <div class="note">El vídeo se graba en tiempo real desde tu navegador (aproximación + órbita + acercamiento, con el sol moviéndose y sombras). Mantén la pestaña abierta mientras graba. Si el navegador no soporta MP4 se guarda en WebM.</div>
  <h3>Visor 3D interactivo</h3><button class="b" data-act="dlviewer">⬇ Descargar visor 3D (un solo .html)</button><div class="note">Archivo autónomo: el cliente puede rotar, ampliar y mover el sol. Se puede enviar por correo o subir a cualquier web.</div>`;
}
async function build3D() {
  const v = $('#view'); if (!v.querySelector('#v3box')) v.innerHTML = '<div class="panelbox" style="padding:6px"><div id="v3box"></div></div>';
  if (V) { V.dispose(); V = null; } const box = $('#v3box'); box.innerHTML = '<div style="padding:20px">Cargando ortofoto y construyendo modelo…</div>';
  if (!S.planes.length) { box.innerHTML = '<div style="padding:20px">Dibuja al menos un faldón.</div>'; return; }
  await ensureShade(); const tex = await sceneTexture(); box.innerHTML = ''; V = T.makeViewer(THREE, OrbitControls, box, sceneData(), tex); v3dDirty = false; v3Sun();
}
function v3Sun() { if (!V) return; const m = +($('#v3m')?.value ?? 5), h = +($('#v3h')?.value ?? 14); V.api.setSun(...sunFor(m, h)); $('#v3hv') && ($('#v3hv').textContent = h); }
async function doVideo() {
  if (!V) await build3D(); if (!V) return; const [w, h] = $('#vres').value.split('x').map(Number), secs = +$('#vdur').value, m = +$('#v3m').value;
  const pr = $('#vprog'); pr.classList.remove('hidden'); status('Grabando vídeo… no cambies de pestaña');
  try {
    const r = await T.recordDrone(THREE, V, { seconds: secs, w, h, sunAt: (hr) => { const [el, az] = sunFor(m, hr); return { el, az }; }, onProgress: (k) => { pr.value = k; } });
    lastVideo = r; status(`Vídeo listo (${(r.blob.size / 1e6).toFixed(1)} MB, ${r.mime})`); renderSide(); v3Sun();
  } catch (e) { status('Error de vídeo: ' + e.message); }
  pr.classList.add('hidden');
}
async function viewerHTML() {
  const [t3, oc] = await Promise.all([fetch('./lib/three.module.js').then(r => r.text()), fetch('./lib/OrbitControls.js').then(r => r.text())]);
  await ensureShade(); const b = R.sceneBounds(S, 90), cv = await R.makeBackdrop(S, b, 2048);
  return T.exportViewerHTML(sceneData(), cv.toDataURL('image/jpeg', 0.85), t3, oc, S.name, S.brand.color);
}
// ----- Proyectos -----
function projSide() {
  return `<h3>10 · Proyectos</h3><div class="row"><button class="b" data-act="newclient">+ Nuevo cliente</button><button class="b alt" data-act="newbuilding">+ Nuevo edificio (cliente actual)</button></div>
  <div class="row"><button class="b" data-act="clientreport">📑 Informe conjunto del cliente (todos sus edificios)</button></div>
  <div class="row"><button class="b alt" data-act="dup">Duplicar este proyecto</button><button class="b alt" data-act="savever">Guardar versión</button></div>
  <div class="row"><button class="b" data-act="zip">📦 Exportar todo (ZIP)</button><button class="b alt" data-act="exportjson">Exportar .json</button></div><div class="row"><label class="b alt" data-act="pickimport">Importar .json</label><button class="b alt" data-act="share">Compartir…</button></div>
  <div class="note">Los proyectos se guardan automáticamente en este navegador (IndexedDB), por cliente y edificio. Compartir = enviar el archivo ZIP/JSON (no hay servidor).</div>`;
}
async function fillProjects() {
  const cls = await DB.all('clients'), prs = await DB.all('projects'); const v = $('#view');
  v.innerHTML = `<div class="panelbox"><h3>Clientes y edificios</h3>${cls.length ? cls.map(c => `<div class="card"><b>${esc(c.name)}</b>${prs.filter(p => p.clientId === c.id).sort((a, b) => b.updated - a.updated).map(p => `<div class="row"><span class="grow">${p.id === S.id ? '▶ ' : ''}${esc(p.name)} <small class="note">${new Date(p.updated).toLocaleString('es-ES')}</small></span><button class="b alt" data-act="openp" data-id="${p.id}">Abrir</button><button class="b alt red" data-act="delp" data-id="${p.id}">Borrar</button></div>${(p.versions || []).length ? `<div class="note">Versiones: ${(p.versions).map((vv, i) => `<a href="#" data-act="restver" data-id="${p.id}" data-i="${i}">${esc(vv.label)}</a>`).join(' · ')}</div>` : ''}`).join('')}</div>`).join('') : '<div class="note">Todavía no hay proyectos guardados (se guarda solo al editar).</div>'}</div>`;
}
async function zipAll() {
  status('Preparando ZIP…'); const z = new JSZip(); const safe = S.name.replace(/[^\w\- ]+/g, '_');
  z.file('proyecto.json', JSON.stringify({ app: 'Solar Roof Studio', data: JSON.parse(snap()) }));
  if (S.panels.length) { await ensureShade(); climate = climate || await PR.loadClimate(S.origin.lat, S.origin.lon).catch(() => PR.clearSkyClimate(S.origin.lat, S.origin.lon)); prod = PR.simulateProduction(S, climate); scen = S.scen.map(sc => PR.runScenario(S, prod, sc)); }
  planoCv = await R.drawPlano(S, prod);
  const pngB = await new Promise(r => planoCv.toBlob(r, 'image/png')); z.file('plano.png', pngB); z.file('plano.pdf', makePdf().output('arraybuffer'));
  z.file('materiales.csv', bomCsv()); { const u = unifilar(); if (u) z.file('esquema-unifilar.svg', u); if (S.bos?.inv) z.file('plano-exterior.png', await new Promise(r => R.drawExterior(S, prod).then(c => c.toBlob(r, 'image/png')))); }
  if (prod) z.file('produccion_mensual.csv', 'mes;kWh\n' + prod.monthly.map((v, i) => `${R.MONTHS[i]};${v.toFixed(0)}`).join('\n'));
  const imgs = { plano: planoCv.toDataURL('image/jpeg', 0.88), overview: await overviewImg() }; if (prod) { imgs.monthly = R.chartMonthly(prod, S.brand.color).toDataURL(); imgs.payback = R.chartPayback(scen).toDataURL(); imgs.day = dayChart().toDataURL(); imgs.offersHTML = offersHTML(); imgs.sensHTML = sensHTML(); imgs.designHTML = designHTML(); } imgs.v3d = await snap3D();
  z.file('informe.html', R.buildReportHTML(S, prod, scen, imgs)); z.file('visor3d.html', await viewerHTML());
  if (lastVideo) z.file('video-dron.' + (lastVideo.mime.includes('mp4') ? 'mp4' : 'webm'), lastVideo.blob);
  const blob = await z.generateAsync({ type: 'blob' }); status('ZIP listo'); return { blob, name: safe + '.zip' };
}
function makePdf() { const { jsPDF } = window.jspdf; const d = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' }); d.addImage(planoCv.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 420, 297); return d; }
function bomCsv() { const b = R.bomOf(S); return 'concepto;cantidad;precio_eur;importe_eur\n' + b.map(r => `"${r.item}";${r.qty};${r.price};${r.qty * r.price}`).join('\n') + `\n"TOTAL";;;${b.reduce((a, r) => a + r.qty * r.price, 0)}`; }
function download(blob, name) { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000); }

// ============ Vista principal ============
function renderView() {
  const v = $('#view'); if (step <= 5) return;
  if (step === 6) v.innerHTML = prodView();
  if (step === 7) v.innerHTML = planoView();
  if (step === 8) { v.innerHTML = presView(); const f = $('#repframe'); if (f && repHTML) f.srcdoc = repHTML; }
  if (step === 9) { v.innerHTML = '<div class="panelbox" style="padding:6px"><div id="v3box"></div></div>'; if (V) { V.dispose(); V = null; } if (S.planes.length) build3D(); else $('#v3box').innerHTML = '<div style="padding:20px">Dibuja al menos un faldón.</div>'; }
  if (step === 10) fillProjects();
}

// ============ Eventos ============
const setTilt = (id, tilt, src) => mutate(() => { const pl = S.planes.find(p => p.id === id); pl.tilt = Math.round(tilt * 10) / 10; pl.flat = false; pl.tiltSource = src; });
let phoneStop = null;
async function startPhone(id) {
  if (phoneStop) phoneStop();
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) { try { if ((await DeviceOrientationEvent.requestPermission()) !== 'granted') return status('Permiso de sensores denegado'); } catch { return status('No se pudo pedir permiso de sensores'); } }
  if (typeof DeviceOrientationEvent === 'undefined') return status('Este dispositivo no tiene sensores de orientación');
  const box = document.createElement('div'); box.style.cssText = 'position:fixed;left:50%;top:70px;transform:translateX(-50%);z-index:5000;background:#102a43;color:#fff;border-radius:12px;padding:14px 18px;text-align:center;box-shadow:0 4px 20px #0008;min-width:260px';
  box.innerHTML = '<div style="font-size:13px">Apoya el móvil PLANO sobre el faldón, parte superior hacia el alero</div><div id="ph-t" style="font-size:40px;font-weight:700">--°</div><div id="ph-a" style="font-size:18px">acimut --°</div><div style="margin-top:8px"><button class="b" id="ph-ok">Usar esta medida</button> <button class="b alt" id="ph-x">Cerrar</button></div><div style="font-size:11px;opacity:.8;margin-top:6px">Precisión típica ±2° (inclinación) y ±10° (brújula). Verifica con brújula.</div>';
  document.body.appendChild(box); let cur = { t: null, a: null };
  const h = (e) => {
    if (e.beta == null) return; const b = e.beta * D2R, g = e.gamma * D2R; cur.t = Math.acos(Math.max(-1, Math.min(1, Math.cos(b) * Math.cos(g)))) / D2R;
    const hd = e.webkitCompassHeading ?? (e.alpha != null ? (360 - e.alpha) % 360 : null); cur.a = hd == null ? null : Math.round(hd);
    $('#ph-t').textContent = cur.t.toFixed(1) + '°'; $('#ph-a').textContent = cur.a == null ? 'acimut no disponible' : 'acimut ' + cur.a + '°';
  };
  const ev = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'; window.addEventListener(ev, h, true);
  phoneStop = () => { window.removeEventListener(ev, h, true); box.remove(); phoneStop = null; };
  $('#ph-x').onclick = phoneStop; $('#ph-ok').onclick = () => { if (cur.t == null) return; mutate(() => { const pl = S.planes.find(p => p.id === id); pl.tilt = Math.round(cur.t * 10) / 10; pl.flat = false; pl.tiltSource = 'medida con móvil'; if (cur.a != null) pl.az = cur.a; }); phoneStop(); };
}
let gpsLayer = null;
const ACT = {
  tiltslope: (a) => { const v = +$('#slp-' + a.dataset.id).value; if (v >= 0) setTilt(a.dataset.id, Math.atan(v / 100) / D2R, 'calculada desde pendiente'); },
  tiltheights: (a) => { const id = a.dataset.id, h = +$('#rh-' + id).value, e = +$('#eh-' + id).value, d = +$('#rd-' + id).value; if (d > 0 && h > e) setTilt(id, Math.atan((h - e) / d) / D2R, 'calculada desde alturas'); else status('Pon cumbrera > alero y una distancia horizontal > 0'); },
  tilttypical: (a) => setTilt(a.dataset.id, Math.atan(+$('#pre-' + a.dataset.id).value / 100) / D2R, 'estimado'),
  phone: (a) => startPhone(a.dataset.id),
  gps: () => { if (!navigator.geolocation) return status('Sin geolocalización en este dispositivo'); status('Buscando tu posición…'); navigator.geolocation.getCurrentPosition((p) => { const q = [p.coords.latitude, p.coords.longitude]; if (gpsLayer) map.removeLayer(gpsLayer); gpsLayer = L_.layerGroup([L_.circle(q, { radius: p.coords.accuracy, color: '#09f', fillOpacity: 0.1 }), L_.circleMarker(q, { radius: 6, color: '#fff', fillColor: '#09f', fillOpacity: 1 })]).addTo(map); if (!S.planes.length) mutate(() => S.origin = { lat: q[0], lon: q[1] }, { quiet: true }); map.setView(q, 20); status(`Ubicación ±${Math.round(p.coords.accuracy)} m`); }, (e) => status('No se pudo obtener la ubicación: ' + e.message), { enableHighAccuracy: true, timeout: 15000 }); },
  pickcam: () => $('#filecam').click(),
  fitscen: async () => { if (!prod) return status('Calcula primero la producción'); const pct = Math.max(5, Math.min(100, Math.round(S.econ.consumption / prod.total * 100 * 100 / 100))); mutate(() => { S.scen[2] = { name: `C · ajustada al consumo (${pct} % de las placas)`, pct, battery: 0 }; }); await doCalc(); },
  copysum: async () => { const t = summaryText(); if (!t) return status('Calcula primero la producción'); try { await navigator.clipboard.writeText(t); status('Resumen copiado'); } catch { download(new Blob([t], { type: 'text/plain' }), S.name + '-resumen.txt'); status('Resumen descargado como .txt'); } },
  clientreport: async () => {
    await saveNow(); const prs = (await DB.all('projects')).filter(p => p.clientId === S.clientId).sort((a, b) => a.updated - b.updated);
    const rows = [], notes = [], cl = {}; let cf = null;
    for (let i = 0; i < prs.length; i++) {
      const p = prs[i]; status(`Informe conjunto: calculando ${p.name} (${i + 1}/${prs.length})…`);
      const t = hydrate(p.data); t.name = p.name;
      if (!t.panels.length) { notes.push(`${p.name}: sin placas colocadas.`); continue; }
      try {
        if (t.panels.some(q => q.shade == null)) await G.computeShading(t);
        const key = t.origin.lat.toFixed(2) + ',' + t.origin.lon.toFixed(2); cl[key] = cl[key] || await PR.loadClimate(t.origin.lat, t.origin.lon).catch(() => PR.clearSkyClimate(t.origin.lat, t.origin.lon));
        const pr = PR.simulateProduction(t, cl[key]), r = PR.runScenario(t, pr, t.scen[0]);
        rows.push({ name: p.name, kwp: r.kwp, panels: t.panels.length, production: r.production, saving: r.saving, cost: r.cost, payback: r.payback, irr: r.irr, selfPct: r.selfPct, coverPct: r.coverPct, consumption: t.econ.consumption, scenName: t.scen[0].name, img: R.chartMonthly(pr, S.brand.color).toDataURL() });
        cf = cf ? cf.map((v, k) => v + (r.cf[k] || 0)) : r.cf.slice();
      } catch (e) { notes.push(`${p.name}: no se pudo calcular (${e.message}).`); }
    }
    if (!rows.length) { status('Ningún edificio del cliente tiene placas colocadas'); return; }
    const sum = (k) => rows.reduce((q, r) => q + r[k], 0); let cum = 0, payback = null; cf.forEach((v, k) => { const prev = cum; cum += v; if (payback == null && k > 0 && prev < 0 && cum >= 0) payback = k - 1 + (-prev) / v; });
    const tot = { kwp: sum('kwp'), panels: sum('panels'), production: sum('production'), saving: sum('saving'), cost: sum('cost'), payback, irr: PR.irr(cf) };
    repHTML = R.buildClientReportHTML(S.client, S.brand, rows, tot, notes); setStep(8); status(`Informe conjunto listo (${rows.length} edificios)`);
  },
  clearmon: () => mutate(() => { S.econ.monthly = null; }),
  summon: () => mutate(() => { const m = S.econ.monthly; if (m) S.econ.consumption = Math.round(m.reduce((q, v) => q + (+v || 0), 0)); }),
  dlcash: () => { if (!scen) return; download(new Blob(['\ufeff' + DS.cashflowCsv(scen[0])], { type: 'text/csv' }), S.name + '-flujo-caja.csv'); },
  visita: () => visitSheet(),
  addoffer: () => mutate(() => S.offers.push({ name: 'Oferta ' + (S.offers.length + 1), kwp: Math.round((prod?.kwp || 10) * 10) / 10, price: 10000 })),
  deloffer: (a) => mutate(() => S.offers.splice(+a.dataset.i, 1)),
  step: (a) => setStep(+a.dataset.i),
  tool: (a) => setTool(a.dataset.t),
  mode: (a) => { if (S.mode === a.dataset.m) return; mutate(() => { S.mode = a.dataset.m; if (S.mode === 'photo') { S.origin = { lat: S.origin.lat, lon: S.origin.lon }; } }); buildMap(); },
  geo: async () => { const q = $('#addr').value.trim(); if (!q) return; $('#geores').innerHTML = 'Buscando…'; try { const r = await geocode(q); $('#geores').innerHTML = r.length ? r.map((x, i) => `<div class="card" data-act="gopl" data-lat="${x.lat}" data-lon="${x.lon}" style="cursor:pointer">${esc(x.display_name)}</div>`).join('') : '<div class="note">Sin resultados</div>'; } catch (e) { $('#geores').innerHTML = '<div class="warn">No se pudo buscar: ' + esc(e.message) + '</div>'; } },
  gopl: (a) => { const lat = +a.dataset.lat, lon = +a.dataset.lon; const adr = a.textContent.trim(); if (!S.planes.length) mutate(() => { S.origin = { lat, lon }; S.address = adr; }, { quiet: true }); else status('Mapa movido. Este proyecto ya tiene faldones: para trabajar en esta dirección crea un edificio nuevo (paso 10) o pulsa «Fijar origen en el centro del mapa» si quieres cambiar el origen.'); map.setView([lat, lon], 19); redraw(); },
  setorigin: () => { const c = map.getCenter(); if (S.planes.length && !confirm('Hay cubiertas dibujadas; cambiar el origen las moverá. ¿Continuar?')) return; mutate(() => { const old = S.origin; S.origin = { lat: c.lat, lon: c.lng }; S.planes.forEach(pl => pl.pts = pl.pts.map(p => ({ x: p.x + (old.lon - S.origin.lon) * 111320 * Math.cos(S.origin.lat * D2R), y: p.y + (old.lat - S.origin.lat) * 111320 }))); }); buildMap([c.lat, c.lng]); revAddr(c.lat, c.lng); },
  demo: async () => {
    status('Cargando Santana…'); const c = { lat: 38.1069, lng: -3.6205 };
    try {
      const els = await overpass(c.lat, c.lng, 200);
      await saveNow(); { const cl = S.client, cid = S.clientId; S = newProject('Parque Empresarial Santana (Linares)', cl); S.clientId = cid; undoSt = []; redoSt = []; sel = null; prod = null; scen = null; }
      mutate(() => {
        S.address = 'Parque Empresarial Santana, Linares (Jaén)'; S.mode = 'map'; S.origin = { lat: c.lat, lon: c.lng }; S.name = 'Parque Empresarial Santana (Linares)'; S.planes = []; S.panels = []; S.obstacles = []; S.neighbors = []; S.baseHeight = 7;
        els.filter(e => ['industrial', 'warehouse', 'yes'].includes(e.tags?.building)).map(e => ({ e, pts: osmToLocal(e) })).filter(o => G.polyArea(o.pts) > 500).slice(0, 6).forEach(({ e, pts }, i) => { const pl = { id: uid(), name: 'Nave ' + (i + 1), pts, tilt: 10, az: 180, flat: false, eave: 7, panelTilt: 15, mountAz: 180, tiltSource: 'estimado', osm: e.id }; pl.az = G.suggestAzimuth(S, pl); applyOsmTags(pl, e.tags); S.planes.push(pl); });
      }); buildMap(); setStep(2); map.setView([c.lat, c.lng], 18); status(`${S.planes.length} naves importadas de OSM. Ajusta inclinación y acimut.`);
    } catch (e) { status('OSM no responde: ' + e.message); }
  },
  pickphoto: () => $('#filephoto').click(),
  applycal: () => { const real = +$('#calreal').value; if (!(real > 0)) return; mutate(() => { const f = real / S._calDist; S.photo.scale *= f; S.photo.calibrated = true; S.planes.forEach(p => p.pts = p.pts.map(q => ({ x: q.x * f, y: q.y * f }))); S.obstacles.forEach(p => p.pts = p.pts.map(q => ({ x: q.x * f, y: q.y * f }))); S.panels.forEach(p => { p.cx *= f; p.cy *= f; }); S._cal = []; S._calDist = null; }); buildMap(); },
  selplane: (a, e) => { if (e.target.closest('input,button,select,label')) return; sel = { type: 'plane', id: a.dataset.id }; redraw(); renderSide(); },
  selobs: (a, e) => { if (e.target.closest('input,button,select')) return; sel = { type: 'obstacle', id: a.dataset.id }; redraw(); renderSide(); },
  delplane: (a) => { sel = { type: 'plane', id: a.dataset.id }; delSel(); },
  delobs: (a) => { sel = { type: 'obstacle', id: a.dataset.id }; delSel(); },
  suggaz: (a) => mutate(() => { const pl = S.planes.find(p => p.id === a.dataset.id); pl.az = G.suggestAzimuth(S, pl); }),
  delsel: delSel, rotsel: rotSel,
  autolay: () => mutate(() => { S.panels = []; S.planes.forEach(pl => S.panels.push(...G.layoutPlane(S, pl))); proposeBos(); }),
  autobos: () => mutate(() => proposeBos(true)),
  autolay1: () => mutate(() => { S.panels = S.panels.filter(p => p.plane !== sel.id); S.panels.push(...G.layoutPlane(S, S.planes.find(p => p.id === sel.id))); }),
  clearpanels: () => mutate(() => S.panels = []),
  addmodel: () => mutate(() => S.catalog.push({ name: 'Nuevo modelo', w: 1.134, l: 1.762, wp: 450, eff: 21, price: 120 })),
  neigh: async () => { try { await loadNeighbors(); } catch (e) { status('OSM no responde: ' + e.message); } },
  shade: async () => { const pr = $('#shprog'); pr.classList.remove('hidden'); S.panels.forEach(p => p.shade = null); await G.computeShading(S, (f) => pr.value = f); pr.classList.add('hidden'); prod = null; v3dDirty = true; heat = true; scheduleSave(); redraw(); renderSide(); },
  calc: doCalc, plano: doPlano,
  dlpng: async () => { if (!planoCv) await doPlano(); planoCv.toBlob(b => download(b, S.name + '-plano.png')); },
  dlpdf: async () => { if (!planoCv) await doPlano(); makePdf().save(S.name + '-plano.pdf'); },
  bosclear: () => { if (!Object.keys(S.bos || {}).length) return; mutate(() => { S.bos = {}; }); },
  applyd: () => { const ch = R.bosChain(S); if (!ch.segs.length) return status('Marca el inversor y el resto de puntos en el mapa (pasos 4-5)'); mutate(() => { S.settings.elec = { ...(S.settings.elec || {}), lenDC: Math.max(1, Math.round(ch.dc)), ...(ch.ac > 0 ? { lenAC: Math.max(1, Math.round(ch.ac)) } : {}) }; }, { quiet: true }); status(`Distancias aplicadas al cálculo: CC ${Math.round(ch.dc)} m, CA ${Math.round(ch.ac)} m`); doPlano(); },
  dlext: async () => { const cv = await R.drawExterior(S, prod); cv.toBlob(b => download(b, S.name + '-plano-exterior.png')); },
  dlunif: () => { const s = unifilar(); if (!s) return status('Coloca placas primero'); download(new Blob([s], { type: 'image/svg+xml' }), S.name + '-unifilar.svg'); },
  dlcsv: () => download(new Blob(['\ufeff' + bomCsv()], { type: 'text/csv' }), S.name + '-materiales.csv'),
  picklogo: () => $('#filelogo').click(), nologo: () => mutate(() => S.brand.logo = ''),
  report: doReport, present: () => { const f = $('#repframe'); (f || $('#view')).requestFullscreen?.(); }, dlreport: () => download(new Blob([repHTML], { type: 'text/html' }), S.name + '-informe.html'),
  build3d: build3D, view3: (a) => V && V.view(a.dataset.v),
  sunanim: () => { if (!V) return; const m = $('#v3m'), h = $('#v3h'); let hr = 6; const iv = setInterval(() => { hr += 0.1; if (hr > 20) { clearInterval(iv); return; } h.value = hr; v3Sun(); }, 40); },
  png3: () => { if (!V) return; V.renderer.render(V.api.scene, V.cam); V.renderer.domElement.toBlob(b => download(b, S.name + '-3d.png')); },
  video: doVideo, dlvideo: () => lastVideo && download(lastVideo.blob, S.name + '-dron.' + (lastVideo.mime.includes('mp4') ? 'mp4' : 'webm')),
  dlviewer: async () => { status('Generando visor…'); download(new Blob([await viewerHTML()], { type: 'text/html' }), S.name + '-visor3d.html'); status('Visor descargado'); },
  newclient: async () => { const n = prompt('Nombre del cliente'); if (!n) return; await saveNow(); const cl = { id: uid(), name: n }; await DB.put('clients', cl); const p = newProject('Edificio 1', n); p.clientId = cl.id; S = p; undoSt = []; await saveNow(); buildMap(); renderAll(); },
  newbuilding: async () => { const n = prompt('Nombre del edificio', 'Edificio ' + ((await DB.all('projects')).filter(p => p.clientId === S.clientId).length + 1)); if (!n) return; await saveNow(); const p = newProject(n, S.client); p.clientId = S.clientId; p.origin = S.origin; S = p; undoSt = []; await saveNow(); buildMap(); renderAll(); },
  dup: async () => { await saveNow(); const d = JSON.parse(snap()); S = Object.assign(newProject(), d, { id: uid(), name: S.name + ' (copia)' }); await saveNow(); buildMap(); renderAll(); },
  savever: async () => { const l = prompt('Nombre de la versión', 'v' + new Date().toLocaleString('es-ES')); if (!l) return; await saveNow(); const p = await DB.get('projects', S.id); p.versions = [...(p.versions || []), { label: l, ts: Date.now(), data: snap() }]; await DB.put('projects', p); fillProjects(); status('Versión guardada'); },
  openp: async (a) => { await saveNow(); await loadProject(a.dataset.id); },
  delp: async (a) => { if (!confirm('¿Borrar este proyecto?')) return; await DB.del('projects', a.dataset.id); if (a.dataset.id === S.id) { S = newProject(); S.clientId = null; buildMap(); renderAll(); } fillProjects(); },
  restver: async (a, e) => { e.preventDefault(); const p = await DB.get('projects', a.dataset.id); const v = p.versions[+a.dataset.i]; if (!confirm('Restaurar la versión «' + v.label + '» como proyecto activo (se guarda el estado actual antes)?')) return; await saveNow(); S.id === p.id || (await loadProject(p.id)); undoSt.push(snap()); applySnap(v.data); afterChange(); buildMap(); renderAll(); },
  zip: async () => { const r = await zipAll(); download(r.blob, r.name); },
  exportjson: () => download(new Blob([JSON.stringify({ app: 'Solar Roof Studio', data: JSON.parse(snap()) })], { type: 'application/json' }), S.name + '.json'),
  pickimport: () => $('#fileimport').click(),
  share: async () => { const r = await zipAll(); const f = new File([r.blob], r.name, { type: 'application/zip' }); if (navigator.canShare?.({ files: [f] })) navigator.share({ files: [f], title: S.name }); else { download(r.blob, r.name); status('Este navegador no tiene «Compartir»: se descargó el ZIP para enviarlo.'); } },
  gsolar: async () => {
    const c = S.planes.length ? G.polyCentroid(S.planes[0].pts) : { x: 0, y: 0 }, q = ll(c); status('Consultando Google Solar…');
    try {
      const r = await fetch(`https://solar.googleapis.com/v1/buildingInsights:findClosest?location.latitude=${q.lat}&location.longitude=${q.lng}&requiredQuality=LOW&key=${S.gkey}`); if (!r.ok) throw new Error('HTTP ' + r.status); const j = await r.json(); const segs = j.solarPotential.roofSegmentStats;
      mutate(() => S.planes.forEach(pl => { const cc = G.polyCentroid(pl.pts); const best = segs.map(s => ({ s, d: G.dist(cc, pt({ lat: s.center.latitude, lng: s.center.longitude })) })).sort((a, b) => a.d - b.d)[0]; if (best && best.d < 25) { pl.tilt = Math.round(best.s.pitchDegrees * 10) / 10; pl.az = Math.round(best.s.azimuthDegrees); pl.tiltSource = 'Google Solar'; } })); status('Inclinación/acimut actualizados desde Google Solar');
    } catch (e) { status('Google Solar: ' + e.message); }
  },
};
document.addEventListener('click', (e) => { const a = e.target.closest('[data-act]'); if (!a) return; const f = ACT[a.dataset.act]; if (f) { if (a.tagName === 'A') e.preventDefault(); f(a, e); } });
document.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset;
  if (d.pk) { const pl = S.planes.find(p => p.id === d.id); if (d.pk === 'mount') { mutate(() => { pl.mount = t.value; pl.panelTilt = t.value === 'ew' ? 10 : 15; relayout(pl); }); return; } const v = t.type === 'checkbox' ? t.checked : (t.type === 'number' ? +t.value : t.value); mutate(() => { pl[d.pk] = v; if (d.pk === 'tilt') pl.tiltSource = 'manual'; if (d.pk === 'flat' || d.pk === 'tilt' || d.pk === 'az' || d.pk === 'panelTilt' || d.pk === 'mountAz') relayout(pl); }); return; }
  if (d.ok) { const o = S.obstacles.find(p => p.id === d.id); mutate(() => o[d.ok] = d.ok === 'h' ? +t.value : t.value); return; }
  if (d.sk) { mutate(() => S.settings[d.sk] = +t.value); return; }
  if (d.ek) { mutate(() => S.econ[d.ek] = t.type === 'checkbox' ? t.checked : (isNaN(+t.value) || t.tagName === 'SELECT' && ['profile', 'tariff'].includes(d.ek) ? t.value : +t.value)); return; }
  if (d.bk) { mutate(() => S.settings.bom[d.bk] = +t.value); return; }
  if (d.el) { mutate(() => { S.settings.elec = { ...(S.settings.elec || {}), [d.el]: +t.value }; }, { quiet: true }); if (step === 7) renderView(); return; }
  if (d.mon !== undefined) { mutate(() => { const m = S.econ.monthly || new Array(12).fill(0); m[+d.mon] = +t.value || 0; S.econ.monthly = m; }, { quiet: true }); return; }
  if (d.ck) { mutate(() => S.catalog[+d.i][d.ck] = d.ck === 'name' ? t.value : +t.value); return; }
  if (d.of) { mutate(() => S.offers[+d.i][d.of] = d.of === 'name' ? t.value : +t.value); return; }
  if (d.sc) { mutate(() => S.scen[+d.i][d.sc] = d.sc === 'name' ? t.value : +t.value); return; }
  if (d.bk2) { mutate(() => { if (d.bk2 === 'client') { S.client = t.value; S.clientId = null; $('#clientlbl').textContent = 'Cliente: ' + t.value; } else S.brand[d.bk2] = t.value; }, { quiet: true }); return; }
  if (t.id === 'pmodel') mutate(() => S.panelIdx = +t.value);
  if (t.id === 'orient') S._orient = t.value;
  if (t.id === 'baseh') mutate(() => S.baseHeight = +t.value);
  if (t.id === 'gkey') { S.gkey = t.value; renderSide(); }
  if (t.id === 'northoff') mutate(() => S.northOffset = +t.value);
  if (t.id === 'plat' || t.id === 'plon') mutate(() => S.origin = { lat: +$('#plat').value, lon: +$('#plon').value }, { quiet: true });
  if (t.id === 'heat') { heat = t.checked; redraw(); }
  if (t.id === 'spon' || t.id === 'spm') { sunPrev.on = $('#spon').checked; sunPrev.month = +$('#spm').value; redraw(); }
  if (t.id === 'v3heat') V && V.api.setHeat(t.checked);
  if (t.id === 'v3m') v3Sun();
});
document.addEventListener('input', (e) => { const t = e.target; if (t.id === 'sph') { sunPrev.hour = +t.value; $('#sphv').textContent = t.value; drawShadowPreview(); } if (t.id === 'v3h') v3Sun(); });
const onPhoto = async (e) => {
  const f = e.target.files[0]; if (!f) return; const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); });
  const im = await new Promise(r => { const i = new Image(); i.onload = () => r(i); i.src = url; });
  // reducir si es enorme
  let du = url, w = im.width, h = im.height; if (Math.max(w, h) > 4000) { const k = 4000 / Math.max(w, h), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); du = c.toDataURL('image/jpeg', 0.9); w = c.width; h = c.height; }
  mutate(() => { S.mode = 'photo'; S.photo = { dataUrl: du, w, h, scale: 0.05, calibrated: false }; S.planes = []; S.panels = []; S.obstacles = []; }); buildMap(); e.target.value = '';
};
$('#filephoto').onchange = onPhoto; $('#filecam').onchange = onPhoto;
$('#filelogo').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; const url = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(f); }); mutate(() => S.brand.logo = url); e.target.value = ''; };
$('#fileimport').onchange = async (e) => { const f = e.target.files[0]; if (!f) return; try { const j = JSON.parse(await f.text()); const d = j.data || j; S = Object.assign(newProject(), d, { id: uid(), clientId: null }); undoSt = []; await saveNow(); buildMap(); renderAll(); status('Proyecto importado'); } catch (er) { status('Archivo no válido'); } e.target.value = ''; };

// ============ Arranque ============
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { });
(async () => {
  try { const last = localStorage.getItem('srs-last'); if (last && await loadProject(last)) { setStep(1); return; } } catch { }
  buildMap(); renderAll(); setStep(1);
})();
window.__srs = { checks: () => checks(), summaryText: () => summaryText(), get S() { return S; }, ACT, setStep, G, PR, R, T, THREE, get V() { return V; }, get prod() { return prod; }, get scen() { return scen; }, get planoCv() { return planoCv; }, get lastVideo() { return lastVideo; }, get map() { return map; }, sel: () => sel, setSel: (s) => { sel = s; redraw(); renderSide(); } };
