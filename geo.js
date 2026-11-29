// Geometría, sol, colocación de placas y sombras. Coordenadas locales en metros: x=este, y=norte.
export const D2R = Math.PI / 180;
export const polyArea = (p) => { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; } return Math.abs(a) / 2; };
export const polyCentroid = (p) => { let x = 0, y = 0; p.forEach(o => { x += o.x; y += o.y; }); return { x: x / p.length, y: y / p.length }; };
export const bbox = (pts) => { let a = 1e18, b = 1e18, c = -1e18, d = -1e18; pts.forEach(p => { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x); d = Math.max(d, p.y); }); return { minx: a, miny: b, maxx: c, maxy: d }; };
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function pointInPoly(pt, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < (b.x - a.x) * (pt.y - a.y) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
export function distPtSeg(p, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  let t = l2 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}
export const distPtPoly = (p, poly) => { let m = 1e18; for (let i = 0; i < poly.length; i++) m = Math.min(m, distPtSeg(p, poly[i], poly[(i + 1) % poly.length])); return m; };
function segInt(a, b, c, d) {
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
}
export function polysIntersect(A, B) {
  for (let i = 0; i < A.length; i++) for (let j = 0; j < B.length; j++) if (segInt(A[i], A[(i + 1) % A.length], B[j], B[(j + 1) % B.length])) return true;
  return pointInPoly(A[0], B) || pointInPoly(B[0], A);
}
export function rectCorners(cx, cy, rotDeg, du, dv) {
  const r = rotDeg * D2R, ux = Math.cos(r), uy = Math.sin(r), vx = -uy, vy = ux, a = du / 2, b = dv / 2;
  return [[-a, -b], [a, -b], [a, b], [-a, b]].map(([s, t]) => ({ x: cx + s * ux + t * vx, y: cy + s * uy + t * vy }));
}
// az: acimut brújula (0=N, 90=E, 180=S) -> vector local
export const azVec = (az) => ({ x: Math.sin(az * D2R), y: Math.cos(az * D2R) });

// ---- Cubiertas ----
export const localAz = (S, az) => az - (S.northOffset || 0);
export function planeFacingLocal(S, pl) { return pl.flat ? localAz(S, pl.mountAz ?? 180) : localAz(S, pl.az); }
export function planeTilt(pl) { return pl.flat ? 0 : pl.tilt; }
export function roofZ(S, pl, p) {
  if (pl.flat || !pl.tilt) return pl.eave;
  const f = azVec(localAz(S, pl.az));
  const t = (q) => -(q.x * f.x + q.y * f.y);
  let mn = 1e18; pl.pts.forEach(q => mn = Math.min(mn, t(q)));
  return pl.eave + (t(p) - mn) * Math.tan(pl.tilt * D2R);
}
export const planeMeasures = (S, pl) => {
  const plan = polyArea(pl.pts), real = plan / Math.cos(planeTilt(pl) * D2R);
  const edges = pl.pts.map((p, i) => dist(p, pl.pts[(i + 1) % pl.pts.length]));
  return { plan, real, edges, perimeter: edges.reduce((a, b) => a + b, 0) };
};
// Sugerencia de acimut: perpendicular al lado más largo, el de cara más cercana al sur
export function suggestAzimuth(S, pl) {
  let best = 0, bl = 0;
  pl.pts.forEach((p, i) => { const q = pl.pts[(i + 1) % pl.pts.length], l = dist(p, q); if (l > bl) { bl = l; best = Math.atan2(q.x - p.x, q.y - p.y) / D2R; } }); // acimut local del lado
  const c = [best + 90, best - 90].map(a => ((a + (S.northOffset || 0)) % 360 + 360) % 360);
  const dS = (a) => Math.abs(((a - 180 + 540) % 360) - 180);
  return Math.round(dS(c[0]) <= dS(c[1]) ? c[0] : c[1]);
}

// ---- Sol (NOAA simplificado). date: Date UTC. Devuelve {el, az} en grados, az brújula ----
export function sunPos(lat, lon, date) {
  const jd = date.getTime() / 86400000 + 2440587.5, n = jd - 2451545.0;
  const L = (280.460 + 0.9856474 * n) % 360, g = ((357.528 + 0.9856003 * n) % 360) * D2R;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * D2R;
  const eps = (23.439 - 0.0000004 * n) * D2R;
  const ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam)), dec = Math.asin(Math.sin(eps) * Math.sin(lam));
  const gmst = (280.46061837 + 360.98564736629 * n) % 360;
  const H = (((gmst + lon) * D2R - ra) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI;
  const la = lat * D2R;
  const el = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(-Math.sin(H), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(H));
  return { el: el / D2R, az: ((az / D2R) % 360 + 360) % 360 };
}

// ---- Colocación de placas ----
export function frameFor(S, pl) {
  const fa = planeFacingLocal(S, pl), f = azVec(fa);
  return { fa, f, u: { x: f.y, y: -f.x }, rot: Math.atan2(-f.x, f.y) / D2R }; // rot: ángulo del eje u (a derecha mirando a la fachada)
}
export function frameAz(S, azTrue) { const fa = localAz(S, azTrue), f = azVec(fa); return { fa, f, u: { x: f.y, y: -f.x }, rot: Math.atan2(-f.x, f.y) / D2R }; }
export function panelDims(S, pl, model, orient) {
  // devuelve du (a lo ancho), dv (en planta, hacia la pendiente), len (largo real), wid (ancho real), tilt
  const wid = orient === 'H' ? model.l : model.w, len = orient === 'H' ? model.w : model.l;
  let tilt, dv;
  if (pl.flat) { tilt = pl.panelTilt ?? 15; dv = len * Math.cos(tilt * D2R); } else { tilt = pl.tilt; dv = len * Math.cos(tilt * D2R); }
  return { du: wid, dv, len, wid, tilt };
}
export function rowPitch(S, pl, dv, len, tilt) {
  if (!pl.flat) return dv + S.settings.gapV;
  const hmin = Math.max(8, 90 - Math.abs(S.origin.lat) - 23.44); // sol de mediodía en el solsticio de invierno
  const p = dv + len * Math.sin(tilt * D2R) / Math.tan(hmin * D2R);
  return Math.max(dv + 0.15, p);
}
function rectOk(poly, obstaclesPolys, rect, margin, obsMargin) {
  const c = polyCentroid(rect);
  if (!pointInPoly(c, poly)) return false;
  for (const q of rect) { if (!pointInPoly(q, poly) || distPtPoly(q, poly) < margin - 1e-6) return false; }
  for (let i = 0; i < 4; i++) { const m = { x: (rect[i].x + rect[(i + 1) % 4].x) / 2, y: (rect[i].y + rect[(i + 1) % 4].y) / 2 }; if (!pointInPoly(m, poly) || distPtPoly(m, poly) < margin - 1e-6) return false; }
  for (const v of poly) if (pointInPoly(v, rect)) return false;
  for (const ob of obstaclesPolys) {
    if (polysIntersect(rect, ob)) return false;
    for (const q of rect) if (distPtPoly(q, ob) < obsMargin) return false;
    for (const v of ob) if (distPtPoly(v, rect) < obsMargin) return false;
  }
  return true;
}
export function layoutPlane(S, pl, opts = {}) {
  const model = S.catalog[S.panelIdx] || S.catalog[0];
  if (pl.flat && pl.mount === 'ew') return layoutEW(S, pl, model);
  const { rot, fa, f, u } = frameFor(S, pl);
  const obs = S.obstacles.filter(o => pointInPoly(polyCentroid(o.pts), pl.pts) || o.pts.some(p => pointInPoly(p, pl.pts)) || polysIntersect(o.pts, pl.pts)).map(o => o.pts);
  const mg = S.settings.setback, om = S.settings.obsMargin;
  // coordenadas (a,b): a a lo largo de u, b a lo largo de f
  const toLocal = (a, b) => ({ x: a * u.x + b * f.x, y: a * u.y + b * f.y });
  const pts = pl.pts.map(p => ({ a: p.x * u.x + p.y * u.y, b: p.x * f.x + p.y * f.y }));
  let amin = 1e18, amax = -1e18, bmin = 1e18, bmax = -1e18; pts.forEach(p => { amin = Math.min(amin, p.a); amax = Math.max(amax, p.a); bmin = Math.min(bmin, p.b); bmax = Math.max(bmax, p.b); });
  const orients = opts.orient ? [opts.orient] : ['V', 'H'];
  let best = null;
  for (const orient of orients) {
    const d = panelDims(S, pl, model, orient), pitchB = rowPitch(S, pl, d.dv, d.len, d.tilt);
    const pitchA = d.du + S.settings.gapH;
    for (const oa of [0, 0.5]) for (const ob of [0, 0.34, 0.67]) {
      const res = []; let row = 0;
      for (let b = bmin + mg + d.dv / 2 + ob * pitchB; b <= bmax - mg - d.dv / 2 + 1e-6; b += pitchB, row++) {
        if (S.settings.aisleEvery > 0 && row > 0 && row % S.settings.aisleEvery === 0) b += S.settings.aisleW;
        if (b > bmax - mg - d.dv / 2 + 1e-6) break;
        for (let a = amin + mg + d.du / 2 + oa * pitchA * 0.5; a <= amax - mg - d.du / 2 + 1e-6;) {
          const c = toLocal(a, b), rect = rectCorners(c.x, c.y, rot, d.du, d.dv);
          if (rectOk(pl.pts, obs, rect, mg, om)) { res.push({ cx: c.x, cy: c.y, orient }); a += pitchA; } else a += 0.1;
        }
      }
      if (!best || res.length > best.res.length) best = { res, orient, d };
    }
  }
  return (best?.res || []).map(r => ({ id: uid(), plane: pl.id, cx: r.cx, cy: r.cy, orient: r.orient, model: S.panelIdx, manual: false }));
}
export const uid = () => Math.random().toString(36).slice(2, 9);
export function panelGeom(S, panel) {
  const pl = S.planes.find(p => p.id === panel.plane); if (!pl) return null;
  const model = S.catalog[panel.model ?? S.panelIdx] || S.catalog[0];
  const d = panelDims(S, pl, model, panel.orient), fr = panel.az != null ? frameAz(S, panel.az) : frameFor(S, pl);
  return { pl, model, d, fr, corners: rectCorners(panel.cx, panel.cy, fr.rot, d.du, d.dv), tilt: d.tilt, facing: fr.f };
}
export function panelValid(S, panel) {
  const g = panelGeom(S, panel); if (!g) return false;
  const c = polyCentroid(g.corners);
  if (!g.corners.every(q => pointInPoly(q, g.pl.pts)) || !pointInPoly(c, g.pl.pts)) return false;
  return !S.obstacles.some(o => polysIntersect(g.corners, o.pts));
}

// ---- Sombras ----
export function buildCasters(S) {
  const c = [];
  S.planes.forEach(pl => c.push({ poly: pl.pts, plane: pl.id, top: (x, y) => roofZ(S, pl, { x, y }), bb: bbox(pl.pts), kind: 'cubierta' }));
  S.obstacles.forEach(o => {
    const cc = polyCentroid(o.pts), pl = S.planes.find(p => pointInPoly(cc, p.pts)); const base = pl ? roofZ(S, pl, cc) : S.baseHeight;
    c.push({ poly: o.pts, plane: pl?.id, top: () => base + o.h, bb: bbox(o.pts), kind: 'obstaculo' });
  });
  (S.neighbors || []).forEach(n => c.push({ poly: n.pts, top: () => n.h, bb: bbox(n.pts), kind: 'vecino' }));
  return c;
}
export function sunSamples(S) {
  // 12 días representativos (día 15) x cada 30 min
  const out = [];
  for (let m = 0; m < 12; m++) {
    for (let h = 4; h <= 20; h += 0.5) {
      // hora solar aproximada -> UTC: usar longitud
      const utcH = h - S.origin.lon / 15;
      const dt = new Date(Date.UTC(2023, m, 15, 0, 0, 0) + utcH * 3600000);
      const sp = sunPos(S.origin.lat, S.origin.lon, dt);
      if (sp.el > 2) out.push({ m, el: sp.el, az: sp.az });
    }
  }
  return out;
}
function shadedAt(S, casters, own, x, y, z, el, azLocal) {
  const dx = Math.sin(azLocal * D2R) * Math.cos(el * D2R), dy = Math.cos(azLocal * D2R) * Math.cos(el * D2R), dz = Math.sin(el * D2R);
  const hmax = 60, maxd = Math.min(200, hmax / Math.tan(el * D2R));
  for (let t = 0.4; t <= maxd; t += 0.75) {
    const px = x + dx / Math.cos(el * D2R) * t, py = y + dy / Math.cos(el * D2R) * t, pz = z + dz / Math.cos(el * D2R) * t;
    for (const c of casters) {
      if (c.plane === own) continue;
      const b = c.bb; if (px < b.minx || px > b.maxx || py < b.miny || py > b.maxy) continue;
      if (pz < c.top(px, py) && pointInPoly({ x: px, y: py }, c.poly)) return true;
    }
  }
  return false;
}
// Calcula pérdida por sombra de cada panel (y por mes). Devuelve resumen. Llama a progress(f) y cede el hilo.
export async function computeShading(S, progress) {
  const casters = buildCasters(S), samples = sunSamples(S);
  let k = 0; const big = S.panels.length > 400, cache = new Map(), cell = 3;
  for (const p of S.panels) {
    const ck = p.plane + '|' + Math.round(p.cx / cell) + '|' + Math.round(p.cy / cell);
    if (big && cache.has(ck)) { const c0 = cache.get(ck); p.shadeM = c0.shadeM; p.shade = c0.shade; continue; }
    const g = panelGeom(S, p); if (!g) continue;
    const c = polyCentroid(g.corners); const z = roofZ(S, g.pl, c) + 0.15 + (g.pl.flat ? g.d.len * Math.sin(g.tilt * D2R) * 0.5 : 0);
    const nrm = { x: g.facing.x * Math.sin(g.tilt * D2R), y: g.facing.y * Math.sin(g.tilt * D2R), z: Math.cos(g.tilt * D2R) };
    const num = new Array(12).fill(0), den = new Array(12).fill(0);
    for (const s of samples) {
      const az = localAz(S, s.az), sv = { x: Math.sin(az * D2R) * Math.cos(s.el * D2R), y: Math.cos(az * D2R) * Math.cos(s.el * D2R), z: Math.sin(s.el * D2R) };
      const cosI = sv.x * nrm.x + sv.y * nrm.y + sv.z * nrm.z; if (cosI <= 0.02) continue;
      const w = cosI; den[s.m] += w;
      if (shadedAt(S, casters, g.pl.id, c.x, c.y, z, s.el, az)) num[s.m] += w;
    }
    p.shadeM = num.map((n, i) => den[i] ? n / den[i] : 0);
    const tn = num.reduce((a, b) => a + b, 0), td = den.reduce((a, b) => a + b, 0);
    p.shade = td ? tn / td : 0;
    if (big) cache.set(ck, p);
    if (++k % 40 === 0) { progress && progress(k / S.panels.length); await new Promise(r => setTimeout(r)); }
  }
  progress && progress(1);
}

// Montaje este-oeste en cubierta plana: parejas de placas en tienda (oeste | este), muy juntas, sin sombra entre filas.
function layoutEW(S, pl, model) {
  const obs = S.obstacles.filter(o => polysIntersect(o.pts, pl.pts) || pointInPoly(polyCentroid(o.pts), pl.pts)).map(o => o.pts);
  const mg = S.settings.setback, om = S.settings.obsMargin, gap = S.settings.ewGap ?? 0.3;
  const east = frameAz(S, 90), f = east.f, u = east.u, rot = east.rot;
  const toLocal = (a, b) => ({ x: a * u.x + b * f.x, y: a * u.y + b * f.y });
  let amin = 1e18, amax = -1e18, bmin = 1e18, bmax = -1e18;
  pl.pts.forEach(p => { const a = p.x * u.x + p.y * u.y, b = p.x * f.x + p.y * f.y; amin = Math.min(amin, a); amax = Math.max(amax, a); bmin = Math.min(bmin, b); bmax = Math.max(bmax, b); });
  let best = null;
  for (const orient of ['V', 'H']) {
    const d = panelDims(S, pl, model, orient), pitchA = d.du + S.settings.gapH, pair = 2 * d.dv + 0.02, res = [];
    for (let b0 = bmin + mg; b0 + pair <= bmax - mg + 1e-6; b0 += pair + gap) {
      for (let a = amin + mg + d.du / 2; a <= amax - mg - d.du / 2 + 1e-6;) {
        const cw = toLocal(a, b0 + d.dv / 2), ce = toLocal(a, b0 + d.dv * 1.5 + 0.02);
        const rw = rectCorners(cw.x, cw.y, rot, d.du, d.dv), re = rectCorners(ce.x, ce.y, rot, d.du, d.dv);
        if (rectOk(pl.pts, obs, rw, mg, om) && rectOk(pl.pts, obs, re, mg, om)) { res.push({ cx: cw.x, cy: cw.y, orient, az: 270 }, { cx: ce.x, cy: ce.y, orient, az: 90 }); a += pitchA; } else a += 0.1;
      }
    }
    if (!best || res.length > best.length) best = res;
  }
  return (best || []).map(r => ({ id: uid(), plane: pl.id, cx: r.cx, cy: r.cy, orient: r.orient, az: r.az, model: S.panelIdx, manual: false }));
}
