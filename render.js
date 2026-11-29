import { inverterSize, ELEC_DEFAULT } from './design.js';
// Dibujo: fondo (ortofoto), plano técnico, gráficos y informe.
import { frameFor, D2R, polyArea, polyCentroid, bbox, dist, panelGeom, planeMeasures, roofZ, rectCorners, azVec, localAz } from './geo.js';

export const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const loadImg = (src) => new Promise((res, rej) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('img ' + src)); i.src = src; });
export const llOf = (S, p) => ({ lat: S.origin.lat + p.y / 111320, lon: S.origin.lon + p.x / (111320 * Math.cos(S.origin.lat * D2R)) });
export const tileUrl = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;

// Devuelve un canvas wpx x hpx con la imagen de fondo para los límites b (metros locales). hpx se calcula.
export async function makeBackdrop(S, b, wpx) {
  const wm = b.maxx - b.minx, hm = b.maxy - b.miny, hpx = Math.round(wpx * hm / wm), mpp = wm / wpx;
  const cv = document.createElement('canvas'); cv.width = wpx; cv.height = hpx; const ctx = cv.getContext('2d');
  ctx.fillStyle = '#d9dde0'; ctx.fillRect(0, 0, wpx, hpx);
  const X = (x) => (x - b.minx) / mpp, Y = (y) => (b.maxy - y) / mpp;
  if (S.mode === 'photo' && S.photo) {
    const img = await loadImg(S.photo.dataUrl), s = S.photo.scale;
    ctx.drawImage(img, X(0), Y(img.height * s), img.width * s / mpp, img.height * s / mpp);
    return cv;
  }
  const lat = S.origin.lat; let z = 19; while (z > 15 && 156543.03 * Math.cos(lat * D2R) / 2 ** z < mpp * 0.7) z--; z = Math.min(z, 19);
  const c1 = llOf(S, { x: b.minx, y: b.miny }), c2 = llOf(S, { x: b.maxx, y: b.maxy });
  const n = 2 ** z, tx = (lon) => Math.floor((lon + 180) / 360 * n), tyf = (la) => { const r = la * D2R; return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n; };
  const x0 = tx(c1.lon), x1 = tx(c2.lon), y0 = Math.floor(tyf(c2.lat)), y1 = Math.floor(tyf(c1.lat));
  const jobs = [];
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) jobs.push((async () => {
    try {
      const img = await loadImg(tileUrl(z, x, y));
      const lonA = x / n * 360 - 180, lonB = (x + 1) / n * 360 - 180, latOf = (yy) => Math.atan(Math.sinh(Math.PI * (1 - 2 * yy / n))) / D2R;
      const latA = latOf(y), latB = latOf(y + 1);
      const mx = (lon) => (lon - S.origin.lon) * 111320 * Math.cos(lat * D2R), my = (la) => (la - S.origin.lat) * 111320;
      const px0 = X(mx(lonA)), px1 = X(mx(lonB)), py0 = Y(my(latA)), py1 = Y(my(latB));
      ctx.drawImage(img, px0, py0, px1 - px0 + 0.6, py1 - py0 + 0.6);
    } catch { }
  })());
  await Promise.all(jobs);
  return cv;
}
export function sceneBounds(S, margin = 25) {
  const pts = S.planes.flatMap(p => p.pts); if (!pts.length) return { minx: -50, miny: -50, maxx: 50, maxy: 50 };
  const b = bbox(pts); const w = b.maxx - b.minx, h = b.maxy - b.miny, m = Math.max(margin, Math.max(w, h) * 0.15);
  return { minx: b.minx - m, miny: b.miny - m, maxx: b.maxx + m, maxy: b.maxy + m };
}
const PCOL = ['#e67e22', '#2980b9', '#27ae60', '#8e44ad', '#c0392b', '#16a085', '#f1c40f', '#7f8c8d'];
export const planeColor = (S, id) => PCOL[Math.max(0, S.planes.findIndex(p => p.id === id)) % PCOL.length];
export function shadeColor(f) { const t = Math.min(1, f / 0.3), r = Math.round(60 + 195 * t), g = Math.round(190 - 130 * t); return `rgb(${r},${g},60)`; }

export function stringsOf(S) {
  const n = S.settings.modsPerString || 16, out = []; let cur = null;
  const byPlane = {}; S.panels.forEach(p => (byPlane[p.plane] ||= []).push(p));
  Object.entries(byPlane).forEach(([pid, arr]) => {
    const pl = S.planes.find(p => p.id === pid); if (!pl) return;
    const fr = frameFor(S, pl), A = (p) => p.cx * fr.u.x + p.cy * fr.u.y, B = (p) => p.cx * fr.f.x + p.cy * fr.f.y;
    arr = arr.slice().sort((a, b) => (Math.round(B(a) * 5) - Math.round(B(b) * 5)) || (A(a) - A(b)));
    for (let i = 0; i < arr.length; i += n) { const chunk = arr.slice(i, i + n); out.push({ id: out.length + 1, plane: pl.name, planeId: pid, panels: chunk, n: chunk.length, kwp: chunk.reduce((a, p) => a + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000 }); }
  });
  return out;
}
export function bomOf(S) {
  const kwp = S.panels.reduce((a, p) => a + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000;
  const counts = {}; S.panels.forEach(p => { const m = S.catalog[p.model ?? S.panelIdx]; counts[m.name] = (counts[m.name] || 0) + 1; });
  const rows = Object.entries(counts).map(([name, n]) => ({ item: name, qty: n, unit: 'ud', price: S.catalog.find(m => m.name === name).price }));
  const iv = inverterSize(kwp, { ...ELEC_DEFAULT, ...(S.settings.elec || {}) }), ns = stringsOf(S).length, B = S.settings.bom;
  rows.push({ item: `Inversor ${iv.kw} kW (relación DC/AC ${iv.ratio.toFixed(2).replace('.', ',')})`, qty: iv.n, unit: 'ud', price: Math.round(iv.kw * B.inverterPerKw) });
  rows.push({ item: 'Estructura de montaje (por panel)', qty: S.panels.length, unit: 'ud', price: B.structure });
  rows.push({ item: 'Cable solar 6 mm² + conectores (por string)', qty: ns, unit: 'ud', price: B.cablePerString });
  rows.push({ item: 'Protecciones DC/AC y cuadro', qty: 1, unit: 'ud', price: Math.round(B.protectionsPerKwp * kwp) });
  return rows;
}
const fmt = (n, d = 0) => Number(n).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
export { fmt };

export async function drawPlano(S, prod, opts = {}) {
  const W = 3508, H = 2480, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  const area = { x: 60, y: 200, w: 2330, h: 2130 };
  const b0 = sceneBounds(S, 8); let bw = b0.maxx - b0.minx, bh = b0.maxy - b0.miny;
  const sc = Math.min(area.w / bw, area.h / bh), ox = area.x + (area.w - bw * sc) / 2, oy = area.y + (area.h - bh * sc) / 2;
  const P = (p) => ({ x: ox + (p.x - b0.minx) * sc, y: oy + (b0.maxy - p.y) * sc });
  // fondo
  try { const bd = await makeBackdrop(S, b0, Math.min(2600, Math.round(bw * sc))); ctx.globalAlpha = opts.noImage ? 0 : 0.55; ctx.drawImage(bd, ox, oy, bw * sc, bh * sc); ctx.globalAlpha = 1; } catch { }
  ctx.strokeStyle = '#222'; ctx.lineWidth = 3; ctx.strokeRect(ox, oy, bw * sc, bh * sc);
  // cabecera
  ctx.fillStyle = S.brand.color || '#0b5ed7'; ctx.fillRect(0, 0, W, 150);
  ctx.fillStyle = '#fff'; ctx.font = 'bold 64px sans-serif'; ctx.fillText('PLANO DE INSTALACIÓN FOTOVOLTAICA · ' + (S.name || 'Proyecto'), 60, 95);
  ctx.font = '34px sans-serif'; ctx.fillText((S.brand.company || '') + (S.client ? '   Cliente: ' + S.client : '') + '   ' + new Date().toLocaleDateString('es-ES'), 60, 135);
  // obstáculos
  S.obstacles.forEach(o => { ctx.beginPath(); o.pts.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fillStyle = 'rgba(120,120,120,.55)'; ctx.fill(); ctx.strokeStyle = '#444'; ctx.lineWidth = 3; ctx.stroke(); });
  // cubiertas
  S.planes.forEach(pl => {
    ctx.beginPath(); pl.pts.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath();
    ctx.fillStyle = planeColor(S, pl.id) + '33'; ctx.fill(); ctx.strokeStyle = planeColor(S, pl.id); ctx.lineWidth = 6; ctx.stroke();
  });
  // placas
  const st = stringsOf(S), strOf = new Map(); st.forEach(s => s.panels.forEach(p => strOf.set(p.id, s.id)));
  const SCOL = ['#1f4e9c', '#0e7c7b', '#6a3d9a', '#b15928', '#2c7a3f', '#a6192e'];
  S.panels.forEach(p => {
    const g = panelGeom(S, p); if (!g) return; ctx.beginPath(); g.corners.forEach((q, i) => { const z = P(q); i ? ctx.lineTo(z.x, z.y) : ctx.moveTo(z.x, z.y); }); ctx.closePath();
    ctx.fillStyle = opts.heat ? shadeColor(p.shade || 0) : SCOL[(strOf.get(p.id) || 1) % SCOL.length]; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
  });
  // etiquetas de strings
  ctx.textAlign = 'center'; ctx.font = 'bold 26px sans-serif';
  if (!opts.heat && st.length <= 40) st.forEach(s => { const c = polyCentroid(s.panels.map(p => ({ x: p.cx, y: p.cy }))), q = P(c); ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(q.x - 30, q.y - 18, 60, 34); ctx.fillStyle = '#111'; ctx.fillText('S' + s.id, q.x, q.y + 9); });
  // cableado de strings sobre el tejado (orden real de conexión) y salida hacia el inversor
  if (!opts.heat) { const exit = bosChain(S).exit; st.forEach((s, i) => { const col = SCOL[s.id % SCOL.length], pp = s.panels.map(p => P({ x: p.cx, y: p.cy })); if (!pp.length) return;
    ctx.strokeStyle = '#ffd400'; ctx.lineWidth = 7; ctx.beginPath(); pp.forEach((q, k) => k ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)); ctx.stroke();
    if (exit) { const e = P(exit), l = pp[pp.length - 1]; ctx.setLineDash([16, 10]); ctx.strokeStyle = '#e74c3c'; ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(l.x, l.y); ctx.lineTo(e.x, e.y); ctx.stroke(); ctx.setLineDash([]); }
    ctx.font = 'bold 22px sans-serif'; ctx.textAlign = 'center'; ctx.fillStyle = '#c0392b'; ctx.fillText('+', pp[0].x, pp[0].y - 8); ctx.fillStyle = '#111'; ctx.fillText('−', pp[pp.length - 1].x, pp[pp.length - 1].y - 8); ctx.textAlign = 'left'; }); }
  // cotas
  ctx.font = 'bold 28px sans-serif';
  S.planes.forEach(pl => {
    const m = planeMeasures(S, pl);
    pl.pts.forEach((p, i) => {
      const q = pl.pts[(i + 1) % pl.pts.length], a = P(p), c = P(q), l = m.edges[i]; if (l < 1.5) return;
      const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2; let ang = Math.atan2(c.y - a.y, c.x - a.x); if (ang > Math.PI / 2 || ang < -Math.PI / 2) ang += Math.PI;
      ctx.save(); ctx.translate(mx, my); ctx.rotate(ang); ctx.fillStyle = '#000'; ctx.fillText(fmt(l, 1) + ' m', 0, -12); ctx.restore();
    });
    const c = P(polyCentroid(pl.pts)); ctx.fillStyle = 'rgba(255,255,255,.88)'; ctx.fillRect(c.x - 230, c.y - 78, 460, 92); ctx.fillStyle = '#000'; ctx.font = 'bold 34px sans-serif'; ctx.fillText(pl.name, c.x, c.y - 40); ctx.font = '28px sans-serif';
    ctx.fillText(pl.flat ? `cubierta plana · placas ${pl.panelTilt}° · orient. ${pl.mountAz}°` : `inclin. ${pl.tilt}° · acimut ${pl.az}°`, c.x, c.y - 4);
  });
  ctx.textAlign = 'left';
  // norte
  const nx = ox + bw * sc - 90, ny = oy + 120, na = -(S.northOffset || 0) * D2R;
  ctx.save(); ctx.translate(nx, ny); ctx.rotate(na); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, 0, 70, 0, 7); ctx.fill(); ctx.fillStyle = '#c00'; ctx.beginPath(); ctx.moveTo(0, -60); ctx.lineTo(18, 10); ctx.lineTo(-18, 10); ctx.fill(); ctx.fillStyle = '#000'; ctx.font = 'bold 34px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('N', 0, 52); ctx.restore(); ctx.textAlign = 'left';
  // escala
  let sm = [1, 2, 5, 10, 20, 50, 100].find(v => v * sc > 250) || 100; const sx = ox + 30, sy = oy + bh * sc - 40;
  ctx.fillStyle = '#fff'; ctx.fillRect(sx - 15, sy - 55, sm * sc + 140, 85); ctx.fillStyle = '#000'; ctx.fillRect(sx, sy, sm * sc, 10); ctx.font = '28px sans-serif'; ctx.fillText(`0        ${sm} m`, sx, sy - 12);
  // panel derecho
  const rx = 2440, rw = W - rx - 60; let y = 200;
  const line = (t, f = '30px sans-serif', col = '#111', dy = 44) => { ctx.font = f; ctx.fillStyle = col; ctx.fillText(t, rx, y); y += dy; };
  line('CUADRO DE MÉTRICAS', 'bold 40px sans-serif', S.brand.color || '#0b5ed7', 60);
  const totalArea = S.planes.reduce((a, p) => a + planeMeasures(S, p).real, 0), panelArea = S.panels.reduce((a, p) => { const g = panelGeom(S, p); return a + (g ? g.d.len * g.d.wid : 0); }, 0);
  const rows = [['Potencia pico', fmt(prod?.kwp || 0, 2) + ' kWp'], ['Nº de placas', S.panels.length + ' ud'], ['Superficie cubiertas (real)', fmt(totalArea, 1) + ' m²'], ['Superficie de placas', fmt(panelArea, 1) + ' m²'], ['Ocupación de cubierta', fmt(totalArea ? panelArea / totalArea * 100 : 0, 0) + ' %']];
  S.planes.forEach(pl => { const m = planeMeasures(S, pl); rows.push([pl.name, `${fmt(m.real, 1)} m² · ${pl.flat ? 'plana' : pl.tilt + '°'} · ${pl.flat ? pl.mountAz : pl.az}°`]); });
  if (prod) { rows.push(['Producción anual', fmt(prod.total, 0) + ' kWh' + (prod.estimate ? ' (estim.)' : '')], ['Producción específica', fmt(prod.specific, 0) + ' kWh/kWp'], ['Pérdida media por sombras', fmt(prod.shadeLoss * 100, 1) + ' %'], ['Pérdidas del sistema', S.settings.losses + ' %']); }
  rows.forEach(([a, b]) => { ctx.font = '29px sans-serif'; ctx.fillStyle = '#444'; ctx.fillText(a, rx, y); ctx.fillStyle = '#000'; ctx.font = 'bold 29px sans-serif'; ctx.textAlign = 'right'; ctx.fillText(b, rx + rw, y); ctx.textAlign = 'left'; ctx.strokeStyle = '#ddd'; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(rx, y + 10); ctx.lineTo(rx + rw, y + 10); ctx.stroke(); y += 46; });
  y += 20; line('ESQUEMA DE STRINGS', 'bold 40px sans-serif', S.brand.color || '#0b5ed7', 56);
  st.slice(0, 14).forEach(s => line(`S${s.id}: ${s.n} placas · ${fmt(s.kwp, 2)} kWp · ${s.plane}`, '27px sans-serif', '#111', 38));
  if (st.length > 14) line(`… y ${st.length - 14} strings más`, '27px sans-serif', '#555', 38);
  line(`Inversor sugerido ≈ ${Math.max(0.5, Math.ceil((prod?.kwp || 0) / 1.15 * 2) / 2)} kW (DC/AC 1,15)`, '27px sans-serif', '#111', 44);
  y += 16; line('LEYENDA', 'bold 40px sans-serif', S.brand.color || '#0b5ed7', 56);
  [['rgba(120,120,120,.8)', 'Obstáculo / chimenea / claraboya'], ['#1f4e9c', 'Placa fotovoltaica (color = string)'], ['#e67e22', 'Contorno de faldón / cubierta']].forEach(([c, t]) => { ctx.fillStyle = c; ctx.fillRect(rx, y - 24, 44, 28); ctx.font = '27px sans-serif'; ctx.fillStyle = '#111'; ctx.fillText(t, rx + 60, y); y += 40; (()=>{})( '27px sans-serif', '#111', 40); y += 0; });
  line(`Retranqueo ${S.settings.setback} m · separación a obstáculos ${S.settings.obsMargin} m`, '26px sans-serif', '#333', 38);
  // pie
  ctx.fillStyle = '#555'; ctx.font = '24px sans-serif';
  const srcTxt = S.mode === 'photo' ? 'Fuente: foto aportada por el usuario, escala calibrada manualmente.' : 'Fuente de imagen: Esri World Imagery (Esri, Maxar, Earthstar Geographics y comunidad GIS). Ortofoto solo orientativa. Mediciones sobre la imagen: precisión típica ±0,5 m.';
  ctx.fillText(srcTxt, 60, 2420); ctx.fillText('Plano generado con Solar Roof Studio. Inclinación y acimut introducidos o sugeridos por el usuario: verificar in situ antes de ejecutar.', 60, 2452);
  return cv;
}

export function chartMonthly(prod, color = '#0b5ed7') {
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 520; const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, 1200, 520); const mx = Math.max(...prod.monthly, 1), x0 = 90, w = 1060, h = 380, y0 = 440;
  c.font = '22px sans-serif'; c.strokeStyle = '#ddd'; c.fillStyle = '#555';
  for (let i = 0; i <= 4; i++) { const y = y0 - h * i / 4; c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); c.textAlign = 'right'; c.fillText(fmt(mx * i / 4 / 1, 0), x0 - 10, y + 7); }
  prod.monthly.forEach((v, i) => { const bw = w / 12 * 0.62, x = x0 + w / 12 * i + (w / 12 - bw) / 2, bh = v / mx * h; c.fillStyle = color; c.fillRect(x, y0 - bh, bw, bh); c.fillStyle = '#222'; c.textAlign = 'center'; c.fillText(fmt(v, 0), x + bw / 2, y0 - bh - 8); c.fillStyle = '#555'; c.fillText(MONTHS[i], x + bw / 2, y0 + 30); });
  c.textAlign = 'left'; c.font = 'bold 26px sans-serif'; c.fillStyle = '#111'; c.fillText('Producción mensual (kWh)', 90, 38);
  return cv;
}
export function chartPayback(results) {
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 520; const c = cv.getContext('2d');
  c.fillStyle = '#fff'; c.fillRect(0, 0, 1200, 520);
  const all = results.flatMap(r => r.flow), mn = Math.min(0, ...results.map(r => -r.cost), ...all), mx = Math.max(1, ...all), x0 = 110, w = 1040, h = 380, y0 = 450;
  const Y = (v) => y0 - (v - mn) / (mx - mn) * h, X = (y) => x0 + w * y / 25;
  c.font = '22px sans-serif'; c.strokeStyle = '#ddd'; c.fillStyle = '#555'; c.textAlign = 'right';
  for (let i = 0; i <= 4; i++) { const v = mn + (mx - mn) * i / 4, y = Y(v); c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); c.fillText(fmt(v, 0) + ' €', x0 - 10, y + 7); }
  c.strokeStyle = '#000'; c.beginPath(); c.moveTo(x0, Y(0)); c.lineTo(x0 + w, Y(0)); c.stroke(); c.textAlign = 'center';
  [0, 5, 10, 15, 20, 25].forEach(y => c.fillText(y + ' a', X(y), y0 + 32));
  const COL = ['#0b5ed7', '#e67e22', '#27ae60', '#8e44ad'];
  results.forEach((r, k) => { c.strokeStyle = COL[k % 4]; c.lineWidth = 4; c.beginPath(); c.moveTo(X(0), Y(-r.cost)); r.flow.forEach((v, i) => c.lineTo(X(i + 1), Y(v))); c.stroke(); c.fillStyle = COL[k % 4]; c.textAlign = 'left'; c.fillRect(x0 + 20, 62 + k * 26, 24, 14); c.font = '19px sans-serif'; c.fillText(r.name, x0 + 52, 75 + k * 26); });
  c.fillStyle = '#111'; c.font = 'bold 26px sans-serif'; c.textAlign = 'left'; c.fillText('Flujo de caja acumulado (€, 25 años)', 110, 36);
  return cv;
}

export function buildReportHTML(S, prod, scen, imgs) {
  const B = S.brand.color || '#0b5ed7', sec = (t, body) => `<section><h2>${t}</h2>${body}</section>`;
  const totalArea = S.planes.reduce((a, p) => a + planeMeasures(S, p).real, 0);
  const tbl = (head, rows) => `<table><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</table>`;
  const planes = tbl(['Cubierta', 'Superficie planta', 'Superficie real', 'Inclinación', 'Acimut'], S.planes.map(pl => { const m = planeMeasures(S, pl); return [pl.name, fmt(m.plan, 1) + ' m²', fmt(m.real, 1) + ' m²', pl.flat ? `plana (placas ${pl.panelTilt}°)` : pl.tilt + '°', (pl.flat ? pl.mountAz : pl.az) + '°']; }));
  const sc = scen && scen.length ? tbl(['Escenario', 'kWp', 'Producción kWh/año', 'Autoconsumo', 'Ahorro €/año', 'Inversión neta €', 'Amortización', 'TIR', 'VAN €', 'Coste €/kWh', 'Beneficio 25 años', 'CO₂ t/año'], scen.map(r => [r.name, fmt(r.kwp, 2), fmt(r.production, 0), fmt(r.selfPct, 0) + ' %', fmt(r.saving, 0), fmt(r.cost, 0), r.payback ? fmt(r.payback, 1) + ' años' : '> 25 años', r.irr == null ? '-' : fmt(r.irr * 100, 1) + ' %', fmt(r.npv, 0), r.lcoe ? fmt(r.lcoe, 3) : '-', fmt(r.net25, 0) + ' €', fmt(r.co2, 1)])) : '';
  const bom = tbl(['Concepto', 'Cantidad', 'Precio ud €', 'Importe €'], bomOf(S).map(r => [r.item, r.qty, fmt(r.price, 0), fmt(r.qty * r.price, 0)]));
  const im = (k, t) => imgs[k] ? `<img src="${imgs[k]}" alt="${t}">` : '';
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Informe solar · ${S.name}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#1b2430;background:#f3f5f8;scroll-snap-type:y proximity}
section{min-height:100vh;padding:5vh 6vw;background:#fff;border-bottom:8px solid ${B};scroll-snap-align:start;display:flex;flex-direction:column;justify-content:center}
h1{font-size:clamp(32px,5vw,64px);margin:.2em 0;color:${B}}h2{color:${B};font-size:clamp(24px,3vw,40px);margin:0 0 .6em}img{max-width:100%;max-height:68vh;object-fit:contain;border:1px solid #dde;border-radius:8px;align-self:center}
table{border-collapse:collapse;width:100%;font-size:clamp(13px,1.5vw,18px);margin:.6em 0}th,td{border-bottom:1px solid #dde;padding:8px 10px;text-align:left}th{background:${B};color:#fff}
.kpis{display:flex;gap:16px;flex-wrap:wrap}.kpi{flex:1;min-width:160px;background:#f3f5f8;border-radius:12px;padding:18px}.kpi b{display:block;font-size:clamp(22px,3vw,40px);color:${B}}small{color:#667}
.logo{max-height:90px;max-width:260px;border:0;align-self:flex-start}.note{font-size:14px;color:#556}@media print{section{min-height:auto;page-break-after:always}}
.hint{position:fixed;right:12px;bottom:8px;font-size:12px;color:#889}
</style></head><body>
<section>${S.brand.logo ? `<img class="logo" src="${S.brand.logo}">` : ''}<small>${S.brand.company || ''}</small><h1>Propuesta de instalación solar</h1><p style="font-size:1.6em;margin:0">${S.name}</p><p>${S.client ? 'Cliente: ' + S.client : ''}${S.address ? '<br>' + S.address : ''}<br>${new Date().toLocaleDateString('es-ES')}</p>
<div class="kpis"><div class="kpi"><b>${fmt(prod?.kwp || 0, 2)} kWp</b>potencia</div><div class="kpi"><b>${S.panels.length}</b>placas</div><div class="kpi"><b>${fmt(prod?.total || 0, 0)} kWh</b>producción anual${prod?.estimate ? ' (estimación)' : ''}</div>${scen?.[0] ? `<div class="kpi"><b>${scen[0].payback ? fmt(scen[0].payback, 1) + ' años' : '> 25'}</b>amortización</div>` : ''}</div></section>
${scen && scen.length ? (() => { const a = scen[0], e = S.econ; return sec('Resumen para el cliente', `<div class="kpis"><div class="kpi"><b>${fmt(a.production, 0)} kWh/año</b>energía solar producida</div><div class="kpi"><b>${fmt(a.coverPct, 0)} %</b>de tu consumo (${fmt(e.consumption, 0)} kWh/año) cubierto con sol</div><div class="kpi"><b>${fmt(a.saving, 0)} €/año</b>de ahorro estimado</div><div class="kpi"><b>${a.payback ? fmt(a.payback, 1) + ' años' : 'más de 25 años'}</b>de amortización</div></div>
<p style="font-size:clamp(16px,2vw,24px)">Inversión estimada ${fmt(a.cost, 0)} €${(a.gross - a.cost) > 1 ? ' (' + fmt(a.gross, 0) + ' € menos ' + fmt(a.gross - a.cost, 0) + ' € de ayudas)' : ''}. En 25 años, beneficio acumulado de ${fmt(a.net25, 0)} €${a.irr != null ? ' (rentabilidad TIR ' + fmt(a.irr * 100, 1) + ' %)' : ''}. Evita unas ${fmt(a.co2, 1)} t de CO₂ al año.</p>${a.selfPct < 60 ? `<p class="warn" style="background:#fff6e0;padding:10px;border-radius:8px"><b>Atención:</b> solo se autoconsume el ${fmt(a.selfPct, 0)} % de lo producido; ${fmt(a.exported, 0)} kWh/año (${fmt(100 - a.selfPct, 0)} %) se verterían a la red a ${e.sell} €/kWh, de ahí ${fmt(a.exported * e.sell, 0)} € de los ${fmt(a.saving, 0)} € anuales. La instalación es grande para el consumo indicado: el resultado depende del precio y de la posibilidad real de vender excedentes.</p>` : ''}<p class="note">Escenario: ${a.name}. Cifras estimadas con datos reales de irradiación y un perfil de consumo supuesto; el ahorro real depende de tus hábitos y de las tarifas futuras.</p>`); })() : ''}
${sec('El tejado', im('overview', 'Vista del tejado con placas') + planes + `<p class="note">Superficie total real de cubiertas: ${fmt(totalArea, 1)} m². Mediciones sobre imagen aérea: precisión típica ±0,5 m.</p>`)}
${sec('Plano técnico', im('plano', 'Plano técnico'))}
${imgs.v3d ? sec('Vista 3D', im('v3d', 'Vista 3D') + (imgs.v3dLink ? `<p class="note">Visor 3D interactivo incluido: ${imgs.v3dLink}</p>` : '')) : ''}
${prod ? sec('Producción', im('monthly', 'Producción mensual') + `<p class="note">${prod.source}. Pérdida media por sombras ${fmt(prod.shadeLoss * 100, 1)} %. Pérdidas del sistema ${S.settings.losses} %.</p>`) : ''}
${scen && scen.length ? sec('Economía y escenarios', sc + im('payback', 'Amortización') + `<p class="note">Consumo anual ${fmt(S.econ.consumption, 0)} kWh (perfil ${S.econ.profile}); compra ${S.econ.buy} €/kWh, excedentes ${S.econ.sell} €/kWh; degradación ${S.econ.degradation} %/año; subida de tarifa ${S.econ.inflation} %/año. Cifras orientativas, no una oferta.</p>`) : ''}
${imgs.day ? sec('Día típico: producción frente a consumo', im('day', 'Día típico')) : ''}
${imgs.sensHTML ? sec('Sensibilidad', imgs.sensHTML) : ''}
${imgs.designHTML ? sec('Diseño eléctrico (comprobación)', imgs.designHTML) : ''}
${S.offers && S.offers.length && imgs.offersHTML ? sec('Comparación de ofertas', imgs.offersHTML) : ''}
${sec('Trámites y normativa (España)', '<ul>' + tramites(S, prod?.kwp || 0, S.econ.excedentes !== false).map(t => '<li>' + t + '</li>').join('') + '</ul><p class="note">Orientativo, no es asesoramiento jurídico. Fuentes: ' + TRAMITES_FUENTES.map(([n, u]) => '<a href="' + u + '">' + n + '</a>').join(' · ') + '</p>' + (S.econ.irpfPct || S.econ.subsidy || S.econ.icioBonus ? '<p class="note">Inversión neta tras ayudas: subvención ' + fmt(S.econ.subsidy || 0, 0) + ' €, deducción IRPF ' + (S.econ.irpfPct || 0) + ' % (base máx. 5.000 €), bonificación ICIO ' + fmt(S.econ.icioBonus || 0, 0) + ' €. Las ayudas cambian a menudo: confirmar vigencia.</p>' : ''))}
${sec('Lista de materiales (orientativa)', bom + '<p class="note">Precios editables; no incluyen mano de obra ni permisos.</p>')}
${scen && scen.length ? sec('Supuestos del cálculo', '<ul><li>Producción: irradiación horaria real (media 2021-2023, reanálisis ERA5), pérdidas del sistema ' + S.settings.losses + ' %, coeficiente de temperatura ' + S.settings.tempCoef + ' %/°C.</li><li>Consumo anual ' + fmt(S.econ.consumption, 0) + ' kWh' + (S.econ.monthly ? ' repartido según la factura mensual' : '') + ', perfil ' + S.econ.profile + '.</li><li>Precio de la energía: ' + (S.econ.tariff === '2.0TD' ? 'tarifa 2.0TD (punta ' + S.econ.p_punta + ', llano ' + S.econ.p_llano + ', valle ' + S.econ.p_valle + ' €/kWh)' : S.econ.buy + ' €/kWh') + '; excedentes a ' + S.econ.sell + ' €/kWh.</li><li>Subida anual de la tarifa ' + S.econ.inflation + ' %, degradación de las placas ' + S.econ.degradation + ' %/año, mantenimiento ' + S.econ.maintenance + ' % de la inversión al año, tasa de descuento ' + (S.econ.discount ?? 3) + ' %.</li><li>Coste de instalación ' + S.econ.pricePerWp + ' €/Wp (editable).</li></ul>') : ''}
${sec('Próximos pasos', '<ol><li>Visita técnica para confirmar medidas, estado de la cubierta y cuadro eléctrico.</li><li>Presupuesto cerrado y proyecto o memoria técnica según la potencia.</li><li>Solicitud a la distribuidora (acceso y conexión) y trámites municipales.</li><li>Instalación, puesta en servicio y legalización.</li><li>Contrato de autoconsumo y, si procede, compensación de excedentes.</li></ol>' + (S.brand.contact ? '<p style="font-size:1.3em"><b>Contacto:</b> ' + S.brand.contact + '</p>' : '') + (S.brand.validity ? '<p class="note">Propuesta válida hasta ' + S.brand.validity + '.</p>' : '') + '<p class="note">Esta propuesta es orientativa y no es una oferta vinculante hasta la visita técnica.</p>')}
${sec('Límites de precisión', '<ul><li>Medidas tomadas sobre ortofoto o foto calibrada: ±0,5 m (peor si la foto no es cenital).</li><li>Inclinación y acimut: introducidos o sugeridos, no medidos con LiDAR; verificar in situ.</li><li>Sombras: obstáculos, cubiertas y edificios vecinos de OpenStreetMap (alturas aproximadas); no incluye árboles ni autosombreado entre filas minuto a minuto.</li><li>Producción: irradiancia real ERA5 (media 2021-2023), modelo propio de plano inclinado y temperatura; incertidumbre típica ±8 %.</li><li>Economía: hipótesis editables; no es oferta ni estudio de ingeniería.</li></ul>')}
<div class="hint">Flechas ↑↓ / Espacio para pasar de diapositiva · F11 pantalla completa</div>
<script>addEventListener('keydown',e=>{const h=innerHeight;if(['ArrowDown','ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();scrollBy({top:h,behavior:'smooth'})}if(['ArrowUp','ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();scrollBy({top:-h,behavior:'smooth'})}})<\/script>
</body></html>`;
}

export function chartDay(days) {
  // days: [{title, data:[{pv,load,hh}]}]
  const cv = document.createElement('canvas'); cv.width = 1200; cv.height = 460; const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, 1200, 460);
  const mx = Math.max(1, ...days.flatMap(d => d.data.flatMap(x => [x.pv, x.load])));
  days.forEach((d, k) => {
    const x0 = 70 + k * 600, w = 500, y0 = 380, h = 280; c.font = 'bold 22px sans-serif'; c.fillStyle = '#111'; c.textAlign = 'left'; c.fillText(d.title, x0, 40);
    c.strokeStyle = '#ddd'; c.font = '16px sans-serif'; c.fillStyle = '#555';
    for (let i = 0; i <= 4; i++) { const y = y0 - h * i / 4; c.beginPath(); c.moveTo(x0, y); c.lineTo(x0 + w, y); c.stroke(); c.textAlign = 'right'; c.fillText(fmt(mx * i / 4, mx < 10 ? 1 : 0), x0 - 6, y + 5); }
    d.data.forEach((p, i) => { const bw = w / 24; c.fillStyle = '#f5b301cc'; const ph = p.pv / mx * h; c.fillRect(x0 + i * bw + 2, y0 - ph, bw - 4, ph); });
    c.strokeStyle = '#c0392b'; c.lineWidth = 3; c.beginPath(); d.data.forEach((p, i) => { const X = x0 + (i + 0.5) * w / 24, Y = y0 - p.load / mx * h; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.stroke(); c.lineWidth = 1;
    c.fillStyle = '#555'; c.textAlign = 'center'; [0, 6, 12, 18, 23].forEach(hh => c.fillText(hh + ' h', x0 + (hh + 0.5) * w / 24, y0 + 24));
  });
  c.textAlign = 'left'; c.font = '18px sans-serif'; c.fillStyle = '#f5b301'; c.fillRect(70, 420, 24, 14); c.fillStyle = '#111'; c.fillText('Producción FV (kWh/h)', 100, 433); c.fillStyle = '#c0392b'; c.fillRect(340, 420, 24, 14); c.fillStyle = '#111'; c.fillText('Consumo (kWh/h)', 370, 433);
  return cv;
}
// Trámites y normativa en España según potencia (fuentes: BOE RD 244/2019, guía IDAE, manual Junta de Andalucía nov-2025)
export function tramites(S, kwp, excedentes) {
  const out = []; const k = kwp;
  out.push(k <= 10 ? 'Documentación técnica: Memoria Técnica de Diseño (MTD) firmada por la empresa instaladora (ITC-BT-04 del REBT, baja tensión ≤ 10 kW).' : 'Documentación técnica: proyecto firmado por técnico competente (potencia > 10 kW) y certificado de instalación eléctrica.');
  if (!excedentes) { out.push('Modalidad sin excedentes: se necesita sistema antivertido. No requiere punto de acceso y conexión ni depósito de garantía (hasta 500 kW).'); }
  else if (k <= 100) { out.push('Modalidad con excedentes ≤ 100 kW: puede acogerse a compensación simplificada (acuerdo de compensación con la comercializadora). Sin depósito de garantía; contrato de acceso gestionado por la distribuidora.'); }
  else if (k <= 500) { out.push('Con excedentes > 100 kW: NO puede acogerse a compensación simplificada (vende excedentes en mercado). Requiere depósito de garantía y punto de acceso y conexión.'); }
  else out.push('Potencia > 500 kW: requiere autorización administrativa (AAP + AAC), más allá de la comunicación sencilla.');
  if (k <= 500) out.push('Andalucía (potencia ≤ 500 kW): 1) pedir código CAU a la distribuidora; 2) comunicar la puesta en servicio por el aplicativo PUES con la documentación; 3) tras la comunicación A1/D1 de la distribuidora y la comercializadora, firmar el contrato de autoconsumo con la comercializadora. Otras comunidades: mismo esquema con su propio aplicativo.');
  out.push('Licencia/ICIO municipal: depende del ayuntamiento (suele bastar declaración responsable o comunicación para cubierta de edificios). Consultar ordenanza local y posible bonificación del ICIO.');
  out.push('Cargas en cubierta: viento y nieve según CTE DB-SE-AE; en cubierta plana lastrada el cálculo de lastre y la capacidad de la cubierta los debe verificar un técnico (esta app no los calcula).');
  return out;
}
export const TRAMITES_FUENTES = [['BOE · Real Decreto 244/2019', 'https://www.boe.es/buscar/act.php?id=BOE-A-2019-5089'], ['IDAE · Guía profesional de tramitación del autoconsumo', 'https://www.idae.es/publicaciones/guia-profesional-de-tramitacion-del-autoconsumo'], ['Junta de Andalucía · Manual de tramitación del autoconsumo (nov. 2025)', 'https://www.juntadeandalucia.es/sites/default/files/inline-files/2025/11/MANUAL_tramitacion_autoconsumo_noviembre_2025.pdf'], ['AEAT · Deducción IRPF por autoconsumo renovable 2026', 'https://sede.agenciatributaria.gob.es/Sede/irpf/novedades-impuesto/novedades-publicadas-informa-2026/novedades-publicadas-informa-mes-marzo.html'], ['AEAT · IVA en obras de construcción o rehabilitación', 'https://sede.agenciatributaria.gob.es/Sede/iva/iva-operaciones-inmobiliarias/que-tipo-se-aplica-obras-viviendas/obras-construccion-rehabilitacion.html'], ['Endesa · Periodos horarios 2.0TD', 'https://www.endesa.com/es/comunicacion/cartera/peajes-empresas-asesoramiento/periodos-horarios/peninsula-baleares-canarias']];

// Informe conjunto de varios edificios del mismo cliente
export function buildClientReportHTML(client, brand, rows, tot, notes) {
  const B = brand.color || '#0b5ed7', sec = (t, b) => `<section><h2>${t}</h2>${b}</section>`;
  const e = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pb = (v) => v ? fmt(v, 1) + ' años' : 'más de 25 años';
  const irr = (v) => v == null ? '-' : fmt(v * 100, 1) + ' %';
  const kp = (b, l) => `<div class="kpi"><b>${b}</b>${l}</div>`;
  const tbl = `<table><tr><th>Edificio</th><th>kWp</th><th>Placas</th><th>kWh/año</th><th>Ahorro €/año</th><th>Inversión neta €</th><th>Amortización</th><th>TIR</th></tr>${rows.map(r => `<tr><td>${e(r.name)}</td><td>${fmt(r.kwp, 2)}</td><td>${r.panels}</td><td>${fmt(r.production, 0)}</td><td>${fmt(r.saving, 0)}</td><td>${fmt(r.cost, 0)}</td><td>${pb(r.payback)}</td><td>${irr(r.irr)}</td></tr>`).join('')}<tr style="font-weight:700"><td>TOTAL</td><td>${fmt(tot.kwp, 2)}</td><td>${tot.panels}</td><td>${fmt(tot.production, 0)}</td><td>${fmt(tot.saving, 0)}</td><td>${fmt(tot.cost, 0)}</td><td>${pb(tot.payback)}</td><td>${irr(tot.irr)}</td></tr></table>`;
  const bl = rows.map(r => sec(e(r.name), `<div class="kpis">${kp(fmt(r.kwp, 2) + ' kWp', r.panels + ' placas')}${kp(fmt(r.production, 0) + ' kWh/año', 'producción estimada')}${kp(fmt(r.saving, 0) + ' €/año', 'ahorro estimado')}${kp(pb(r.payback), 'amortización')}</div>${r.img ? `<img src="${r.img}" alt="Producción mensual">` : ''}<p class="note">Consumo considerado: ${fmt(r.consumption, 0)} kWh/año. Autoconsumo ${fmt(r.selfPct, 0)} % de lo producido, cubre ${fmt(r.coverPct, 0)} % del consumo. Escenario: ${e(r.scenName)}.${r.selfPct < 60 ? ' <b>Atención:</b> gran parte de la producción se vertería a la red.' : ''}</p>`)).join('\n');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Informe conjunto · ${e(client)}</title><style>
*{box-sizing:border-box}body{margin:0;font-family:system-ui,Segoe UI,Arial,sans-serif;color:#1b2430;background:#f3f5f8;scroll-snap-type:y proximity}
section{min-height:100vh;padding:5vh 6vw;background:#fff;border-bottom:8px solid ${B};scroll-snap-align:start;display:flex;flex-direction:column;justify-content:center}
h1{font-size:clamp(32px,5vw,64px);margin:.2em 0;color:${B}}h2{color:${B};font-size:clamp(24px,3vw,40px);margin:0 0 .6em}img{max-width:100%;max-height:60vh;object-fit:contain;border:1px solid #dde;border-radius:8px;align-self:center}
table{border-collapse:collapse;width:100%;font-size:clamp(12px,1.4vw,17px);margin:.6em 0}th,td{border-bottom:1px solid #dde;padding:8px 10px;text-align:left}th{background:${B};color:#fff}
.kpis{display:flex;gap:16px;flex-wrap:wrap}.kpi{flex:1;min-width:160px;background:#f3f5f8;border-radius:12px;padding:18px}.kpi b{display:block;font-size:clamp(22px,3vw,40px);color:${B}}
.logo{max-height:90px;max-width:260px;border:0;align-self:flex-start}.note{font-size:14px;color:#556}@media print{section{min-height:auto;page-break-after:always}}
</style></head><body>
<section>${brand.logo ? `<img class="logo" src="${brand.logo}">` : ''}<small>${e(brand.company || '')}</small><h1>Propuesta solar conjunta</h1><p style="font-size:1.6em;margin:0">Cliente: ${e(client)}</p><p>${rows.length} edificio${rows.length > 1 ? 's' : ''}</p>
<div class="kpis">${kp(fmt(tot.kwp, 2) + ' kWp', 'potencia total')}${kp(fmt(tot.production, 0) + ' kWh/año', 'producción total')}${kp(fmt(tot.saving, 0) + ' €/año', 'ahorro total estimado')}${kp(pb(tot.payback), 'amortización conjunta')}</div></section>
${sec('Resumen por edificio', tbl + `<p class="note">Inversión neta tras ayudas. Cifras estimadas con irradiación real y los supuestos de cada edificio (consumo, tarifa, precios). El total suma los flujos de caja de los edificios.</p>`)}
${bl}
${notes.length ? sec('Edificios no incluidos', '<ul>' + notes.map(n => `<li>${e(n)}</li>`).join('') + '</ul>') : ''}
${sec('Próximos pasos', '<ol><li>Visita técnica a cada edificio para confirmar medidas, cubierta y cuadro eléctrico.</li><li>Presupuesto cerrado y proyecto o memoria técnica según la potencia de cada instalación.</li><li>Trámites con la distribuidora y el ayuntamiento, instalación y legalización.</li></ol>' + (brand.contact ? `<p style="font-size:1.3em"><b>Contacto:</b> ${e(brand.contact)}</p>` : '') + (brand.validity ? `<p class="note">Propuesta válida hasta ${e(brand.validity)}.</p>` : '') + '<p class="note">Orientativa y no vinculante hasta las visitas técnicas.</p>')}
<script>addEventListener('keydown',e=>{const h=innerHeight;if(['ArrowDown','ArrowRight','PageDown',' '].includes(e.key)){e.preventDefault();scrollBy({top:h,behavior:'smooth'})}if(['ArrowUp','ArrowLeft','PageUp'].includes(e.key)){e.preventDefault();scrollBy({top:-h,behavior:'smooth'})}})</script>
</body></html>`;
}

// ====== Instalación exterior: recorrido de cables cubierta → inversor → cuadro → contador → punto de conexión ======
export const BOS_LABELS = { inv: 'Inversor', cuadro: 'Cuadro general', contador: 'Contador', conex: 'Punto de conexión' };
export function bosChain(S) {
  const b = S.bos || {}, pts = [], segs = [];
  if (!b.inv) return { pts, segs, dc: 0, ac: 0, total: 0, exit: null };
  let exit = null;
  if (S.panels.length) { let m = 1e18; S.panels.forEach(p => { const d = dist({ x: p.cx, y: p.cy }, b.inv); if (d < m) { m = d; exit = { x: p.cx, y: p.cy }; } }); }
  if (exit) pts.push({ key: 'roof', label: 'Salida de cubierta', ...exit });
  (b.via || []).forEach((v, i) => pts.push({ key: 'via', label: 'Punto ' + (i + 1), ...v }));
  ['inv', 'cuadro', 'contador', 'conex'].forEach(k => { if (b[k]) pts.push({ key: k, label: BOS_LABELS[k], x: b[k].x, y: b[k].y }); });
  let dc = 0, ac = 0, seenInv = false;
  for (let i = 1; i < pts.length; i++) {
    const len = dist(pts[i - 1], pts[i]), kind = seenInv ? 'CA' : 'CC'; if (pts[i].key === 'inv') seenInv = true;
    segs.push({ a: pts[i - 1], b: pts[i], len, kind }); if (kind === 'CC') dc += len; else ac += len;
  }
  return { pts, segs, dc, ac, total: dc + ac, exit };
}
const BOS_ICON = { roof: ['#1f4e9c', 'T'], via: ['#555', '·'], inv: ['#1e8449', 'I'], cuadro: ['#b9770e', 'Q'], contador: ['#7d3c98', 'C'], conex: ['#c0392b', 'R'] };
export async function drawExterior(S, prod) {
  const ch = bosChain(S), W = 2600, H = 1800, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
  const all = []; S.planes.forEach(p => all.push(...p.pts)); ch.pts.forEach(p => all.push(p));
  if (!all.length) all.push({ x: -20, y: -20 }, { x: 20, y: 20 });
  const bb = bbox(all), mg = 18; let b0 = { minx: bb.minx - mg, maxx: bb.maxx + mg, miny: bb.miny - mg, maxy: bb.maxy + mg };
  const area = { x: 40, y: 190, w: 1760, h: 1570 }; let bw = b0.maxx - b0.minx, bh = b0.maxy - b0.miny;
  // proporción del recuadro
  const ar = area.w / area.h; if (bw / bh < ar) { const nw = bh * ar, d = (nw - bw) / 2; b0.minx -= d; b0.maxx += d; } else { const nh = bw / ar, d = (nh - bh) / 2; b0.miny -= d; b0.maxy += d; }
  bw = b0.maxx - b0.minx; bh = b0.maxy - b0.miny;
  const sc = area.w / bw, P = (p) => ({ x: area.x + (p.x - b0.minx) * sc, y: area.y + (b0.maxy - p.y) * sc });
  try { const bd = await makeBackdrop(S, b0, 1760); ctx.drawImage(bd, area.x, area.y, area.w, area.h); } catch { }
  ctx.strokeStyle = '#222'; ctx.lineWidth = 3; ctx.strokeRect(area.x, area.y, area.w, area.h);
  ctx.fillStyle = S.brand.color || '#0b5ed7'; ctx.fillRect(0, 0, W, 150); ctx.fillStyle = '#fff'; ctx.font = 'bold 56px sans-serif';
  ctx.fillText('PLANO DE INSTALACIÓN EXTERIOR · ' + (S.name || 'Proyecto'), 40, 78);
  ctx.font = '30px sans-serif'; ctx.fillText((S.client ? 'Cliente: ' + S.client + '   ' : '') + (S.address ? S.address + '   ' : '') + S.origin.lat.toFixed(5) + ', ' + S.origin.lon.toFixed(5) + '   ' + new Date().toLocaleDateString('es-ES'), 40, 125);
  S.planes.forEach(pl => { ctx.beginPath(); pl.pts.forEach((p, i) => { const q = P(p); i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); }); ctx.closePath(); ctx.fillStyle = planeColor(S, pl.id) + '33'; ctx.fill(); ctx.strokeStyle = planeColor(S, pl.id); ctx.lineWidth = 4; ctx.stroke(); });
  S.panels.forEach(p => { const g = panelGeom(S, p); if (!g) return; ctx.beginPath(); g.corners.forEach((q, i) => { const z = P(q); i ? ctx.lineTo(z.x, z.y) : ctx.moveTo(z.x, z.y); }); ctx.closePath(); ctx.fillStyle = '#1f4e9ccc'; ctx.fill(); });
  // cables
  ch.segs.forEach(s => { const a = P(s.a), c = P(s.b); ctx.strokeStyle = s.kind === 'CC' ? '#e74c3c' : '#111'; ctx.lineWidth = 7; ctx.setLineDash(s.kind === 'CC' ? [] : [22, 12]); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(c.x, c.y); ctx.stroke(); ctx.setLineDash([]);
    const mx = (a.x + c.x) / 2, my = (a.y + c.y) / 2, t = fmt(s.len, 1) + ' m'; ctx.font = 'bold 30px sans-serif'; const w = ctx.measureText(t).width + 16; ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.fillRect(mx - w / 2, my - 22, w, 38); ctx.fillStyle = '#000'; ctx.textAlign = 'center'; ctx.fillText(t, mx, my + 8); ctx.textAlign = 'left'; });
  ch.pts.forEach(p => { const q = P(p), [col, ch1] = BOS_ICON[p.key]; ctx.beginPath(); ctx.arc(q.x, q.y, p.key === 'via' ? 9 : 22, 0, 7); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 4; ctx.stroke();
    if (p.key !== 'via') { ctx.fillStyle = '#fff'; ctx.font = 'bold 26px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(ch1, q.x, q.y + 9); ctx.textAlign = 'left'; ctx.font = 'bold 28px sans-serif'; ctx.fillStyle = '#fff'; const w = ctx.measureText(p.label).width; ctx.fillStyle = 'rgba(0,0,0,.7)'; ctx.fillRect(q.x + 28, q.y - 18, w + 14, 36); ctx.fillStyle = '#fff'; ctx.fillText(p.label, q.x + 35, q.y + 9); } });
  if (!ch.pts.length) { ctx.fillStyle = 'rgba(255,255,255,.9)'; ctx.fillRect(area.x + 60, area.y + 60, 1200, 90); ctx.fillStyle = '#b03a2e'; ctx.font = 'bold 32px sans-serif'; ctx.fillText('Falta marcar el inversor en el mapa (pasos 4 o 5: botón «Inversor»).', area.x + 80, area.y + 115); }
  // escala
  let sm = [1, 2, 5, 10, 20, 50, 100, 200].find(v => v * sc > 220) || 200; const sx = area.x + 30, sy = area.y + area.h - 40; ctx.fillStyle = '#fff'; ctx.fillRect(sx - 15, sy - 50, sm * sc + 100, 80); ctx.fillStyle = '#000'; ctx.fillRect(sx, sy, sm * sc, 10); ctx.font = '26px sans-serif'; ctx.fillText('0     ' + sm + ' m', sx, sy - 12);
  // panel derecho: leyenda y distancias
  const rx = 1840, rw = W - rx - 40; let y = 220; const line = (t, f = '28px sans-serif', col = '#111', dy = 40) => { ctx.font = f; ctx.fillStyle = col; ctx.fillText(t, rx, y); y += dy; };
  line('RECORRIDO DE CABLES', 'bold 38px sans-serif', S.brand.color || '#0b5ed7', 56);
  if (!ch.segs.length) line('Sin tramos todavía.', '28px sans-serif', '#555');
  ch.segs.forEach(s => { ctx.font = '27px sans-serif'; ctx.fillStyle = '#444'; ctx.fillText(`${s.a.label} → ${s.b.label} (${s.kind})`, rx, y); ctx.fillStyle = '#000'; ctx.font = 'bold 27px sans-serif'; ctx.textAlign = 'right'; ctx.fillText(fmt(s.len, 1) + ' m', rx + rw, y); ctx.textAlign = 'left'; y += 40; });
  y += 14; line(`Tramo en continua (CC): ${fmt(ch.dc, 1)} m`, 'bold 28px sans-serif'); line(`Tramo en alterna (CA): ${fmt(ch.ac, 1)} m`, 'bold 28px sans-serif'); line(`Total de cable exterior: ${fmt(ch.total, 1)} m`, 'bold 28px sans-serif', '#111', 56);
  const el = { ...ELEC_DEFAULT, ...(S.settings.elec || {}) }; line(`Cálculo eléctrico usa hoy: CC ${el.lenDC} m, CA ${el.lenAC} m`, '25px sans-serif', ch.segs.length && (Math.abs(el.lenDC - ch.dc) > 1 || Math.abs(el.lenAC - ch.ac) > 1) ? '#b03a2e' : '#555', 44);
  line('Leyenda', 'bold 30px sans-serif', '#111', 44); [['#e74c3c', 'Cable CC (placas → inversor)'], ['#111', 'Cable CA (inversor → red)']].forEach(([c, t]) => { ctx.fillStyle = c; ctx.fillRect(rx, y - 18, 60, 8); ctx.fillStyle = '#111'; ctx.font = '26px sans-serif'; ctx.fillText(t, rx + 76, y); y += 40; });
  y += 10; ctx.fillStyle = '#b03a2e'; ctx.font = '24px sans-serif'; ['Distancias medidas en línea recta sobre la ortofoto entre', 'los puntos marcados. Ajusta con puntos intermedios para', 'seguir el recorrido real (zanja, canal, fachada).', (S.bos && S.bos.auto ? 'Posiciones propuestas automáticamente: ajustar en obra.' : 'Medidas orientativas; confirmar en obra.')].forEach(t => { ctx.fillText(t, rx, y); y += 34; });
  return cv;
}
