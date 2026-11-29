import { applyMonthly } from './design.js';
// Producción (irradiancia real ERA5 vía Open-Meteo), economía y escenarios.
import { D2R, sunPos, panelGeom, azVec, localAz } from './geo.js';

const DB_NAME = 'srs-cache';
function idb() { return new Promise((res, rej) => { const r = indexedDB.open(DB_NAME, 1); r.onupgradeneeded = () => r.result.createObjectStore('c'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function cget(k) { try { const db = await idb(); return await new Promise(r => { const q = db.transaction('c').objectStore('c').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }); } catch { return null; } }
async function cput(k, v) { try { const db = await idb(); db.transaction('c', 'readwrite').objectStore('c').put(v, k); } catch { } }

// Devuelve series horarias medias de 2021-2023 por (mes,día,hora UTC): arrays de 8760
export async function loadClimate(lat, lon, status) {
  const key = `om:${lat.toFixed(2)}:${lon.toFixed(2)}`;
  let c = await cget(key);
  if (c) return { ...c, source: c.source + ' (caché)' };
  status && status('Descargando irradiancia horaria 2021-2023 (ERA5, Open-Meteo)…');
  const url = `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&start_date=2021-01-01&end_date=2023-12-31&hourly=shortwave_radiation,direct_normal_irradiance,diffuse_radiation,temperature_2m&timezone=UTC`;
  const r = await fetch(url); if (!r.ok) throw new Error('Open-Meteo HTTP ' + r.status);
  const j = await r.json(), h = j.hourly, N = 8760;
  const ghi = new Float32Array(N), dni = new Float32Array(N), dhi = new Float32Array(N), ta = new Float32Array(N), cnt = new Float32Array(N);
  const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  h.time.forEach((t, i) => {
    const m = +t.slice(5, 7) - 1, d = +t.slice(8, 10) - 1, hh = +t.slice(11, 13);
    if (m === 1 && d === 28) return;
    const idx = (cum[m] + d) * 24 + hh; if (idx >= N) return;
    const g = h.shortwave_radiation[i]; if (g == null) return;
    ghi[idx] += g; dni[idx] += h.direct_normal_irradiance[i] ?? 0; dhi[idx] += h.diffuse_radiation[i] ?? 0; ta[idx] += h.temperature_2m[i] ?? 15; cnt[idx]++;
  });
  for (let i = 0; i < N; i++) { const n = cnt[i] || 1; ghi[i] /= n; dni[i] /= n; dhi[i] /= n; ta[i] /= n; }
  c = { ghi: Array.from(ghi, v => +v.toFixed(1)), dni: Array.from(dni, v => +v.toFixed(1)), dhi: Array.from(dhi, v => +v.toFixed(1)), ta: Array.from(ta, v => +v.toFixed(1)), source: 'Irradiancia horaria real, media 2021-2023, reanálisis ERA5 (Open-Meteo)', estimate: false };
  await cput(key, c);
  return c;
}
// Si no hay red: cielo claro con factor de nubosidad (ESTIMACIÓN, ±20 %)
export function clearSkyClimate(lat, lon) {
  const N = 8760, ghi = [], dni = [], dhi = [], ta = []; const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  for (let i = 0; i < N; i++) {
    const m = cum.findLastIndex(c => i / 24 >= c), d = Math.floor(i / 24) - cum[m], hh = i % 24;
    const sp = sunPos(lat, lon, new Date(Date.UTC(2023, m, d + 1, hh, 30)));
    const s = Math.sin(Math.max(0, sp.el) * D2R);
    const g = sp.el > 0 ? 1098 * s * Math.exp(-0.057 / Math.max(s, 0.05)) * 0.78 : 0;
    ghi.push(g); dhi.push(g * 0.3); dni.push(sp.el > 2 ? g * 0.7 / s : 0); ta.push(15 + 10 * Math.sin((m - 3) / 12 * 2 * Math.PI) + 5 * Math.sin((hh - 9) / 24 * 2 * Math.PI));
  }
  return { ghi, dni, dhi, ta, source: 'ESTIMACIÓN de cielo claro con factor de nubes 0,78 (sin conexión a datos reales), margen ±20 %', estimate: true };
}
const CUM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
const monthOf = (i) => CUM.findLastIndex(c => i / 24 >= c);

// Producción horaria (kWh) del conjunto de paneles
export function simulateProduction(S, clim) {
  const N = 8760, hourly = new Float64Array(N), groups = new Map();
  S.panels.forEach(p => {
    const g = panelGeom(S, p); if (!g) return;
    const fAz = p.az ?? (g.pl.flat ? (g.pl.mountAz ?? 180) : g.pl.az); const key = g.pl.id + '|' + p.model + '|' + g.tilt.toFixed(1) + '|' + fAz;
    let o = groups.get(key); if (!o) { o = { tilt: g.tilt, facing: fAz, wp: 0, shade: new Array(12).fill(0), n: 0, plane: g.pl.name }; groups.set(key, o); }
    const wp = g.model.wp; o.wp += wp; o.n++; (p.shadeM || new Array(12).fill(0)).forEach((v, i) => o.shade[i] += v * wp);
  });
  const loss = (S.settings.losses) / 100, gam = S.settings.tempCoef / 100, noct = S.settings.noct, alb = S.settings.albedo;
  const lat = S.origin.lat, lon = S.origin.lon;
  const sunTab = new Array(N);
  for (let i = 0; i < N; i++) { const m = monthOf(i), d = Math.floor(i / 24) - CUM[m], hh = i % 24; sunTab[i] = sunPos(lat, lon, new Date(Date.UTC(2023, m, d + 1, hh, 30))); }
  const perGroup = [];
  groups.forEach(o => {
    const kwp = o.wp / 1000, bt = o.tilt * D2R, pa = o.facing; let tot = 0, poaTot = 0; const mon = new Array(12).fill(0);
    for (let i = 0; i < N; i++) {
      const s = sunTab[i]; if (s.el <= 0 || clim.ghi[i] <= 0) continue;
      const m = monthOf(i), sh = o.shade[m] / o.wp;
      const cosI = Math.sin(s.el * D2R) * Math.cos(bt) + Math.cos(s.el * D2R) * Math.sin(bt) * Math.cos((s.az - pa) * D2R);
      const beam = Math.max(0, cosI) * clim.dni[i] * (1 - sh), dif = clim.dhi[i] * (1 + Math.cos(bt)) / 2, gr = clim.ghi[i] * alb * (1 - Math.cos(bt)) / 2;
      const poa = beam + dif + gr; if (poa <= 0) continue;
      const tc = clim.ta[i] + poa * (noct - 20) / 800;
      const e = kwp * poa / 1000 * (1 + gam * (tc - 25)) * (1 - loss);
      hourly[i] += e; tot += e; mon[m] += e; poaTot += poa / 1000;
    }
    perGroup.push({ name: o.plane, n: o.n, kwp, tilt: o.tilt, az: pa, kwh: tot, mon, poa: poaTot, specific: kwp ? tot / kwp : 0 });
  });
  const monthly = new Array(12).fill(0); hourly.forEach((v, i) => monthly[monthOf(i)] += v);
  const kwp = S.panels.reduce((a, p) => a + (S.catalog[p.model ?? S.panelIdx]?.wp || 0), 0) / 1000;
  const total = monthly.reduce((a, b) => a + b, 0);
  const shadeLoss = S.panels.length ? S.panels.reduce((a, p) => a + (p.shade || 0), 0) / S.panels.length : 0;
  return { hourly: Array.from(hourly), monthly, total, kwp, specific: kwp ? total / kwp : 0, groups: perGroup, shadeLoss, source: clim.source, estimate: clim.estimate };
}

// Hora local aproximada (UTC+1 en invierno, +2 de abril a septiembre) y día de la semana locales de la hora i (UTC)
export function localTime(i) { const m = monthOf(i), off = (m >= 3 && m <= 8) ? 2 : 1; const t = i + off; return { hh: t % 24, dow: (Math.floor(t / 24) + 6) % 7, m }; }
export function period(i) { const { hh, dow } = localTime(i); if (dow === 0 || dow === 6) return 'valle'; if (hh < 8) return 'valle'; if ((hh >= 10 && hh < 14) || (hh >= 18 && hh < 22)) return 'punta'; return 'llano'; }
// ---- Consumo horario ----
export function loadProfile(kind, annual) {
  const w = new Float64Array(8760);
  for (let i = 0; i < 8760; i++) {
    const { hh, dow } = localTime(i); // 1-ene-2023 = domingo (0)
    const wk = dow >= 1 && dow <= 5, sat = dow === 6;
    let v = 1;
    if (kind === 'vivienda') v = 0.35 + (hh >= 7 && hh <= 9 ? 0.8 : 0) + (hh >= 14 && hh <= 15 ? 0.4 : 0) + (hh >= 20 && hh <= 23 ? 1.2 : 0) + (wk ? 0 : 0.2);
    else if (kind === 'oficina') v = wk && hh >= 8 && hh < 19 ? 1 : 0.12;
    else if (kind === 'industria') v = ((wk || sat) && hh >= 7 && hh < 22) ? 1 : 0.2;
    w[i] = v;
  }
  const s = w.reduce((a, b) => a + b, 0);
  return Array.from(w, v => v / s * annual);
}
export function buyPrice(S, i) { const e = S.econ; if (e.tariff !== '2.0TD') return e.buy; return e['p_' + period(i)]; }
export function irr(flows) { let lo = -0.9, hi = 1.5; const npv = (r) => flows.reduce((a, f, t) => a + f / Math.pow(1 + r, t), 0); if (npv(lo) * npv(hi) > 0) return null; for (let k = 0; k < 80; k++) { const mid = (lo + hi) / 2; if (npv(lo) * npv(mid) <= 0) hi = mid; else lo = mid; } return (lo + hi) / 2; }
export function runScenario(S, prod, sc, costOverride) {
  const load = applyMonthly(loadProfile(S.econ.profile, S.econ.consumption), S.econ.monthly), k = sc.pct / 100, cap = sc.battery, pmax = cap / 2, eff = Math.sqrt(0.9);
  let soc = 0, self = 0, exp = 0, imp = 0, savBuy = 0, base = 0; const e = S.econ;
  for (let i = 0; i < 8760; i++) {
    const pv = prod.hourly[i] * k, l = load[i], pr = buyPrice(S, i);
    let direct = Math.min(pv, l), sur = pv - direct, def = l - direct, s = direct;
    if (cap > 0) {
      if (sur > 0) { const ch = Math.min(sur, pmax, (cap - soc) / eff); soc += ch * eff; sur -= ch; }
      else if (def > 0) { const dis = Math.min(def, pmax, soc * eff); soc -= dis / eff; def -= dis; s += dis; }
    }
    self += s; savBuy += s * pr; base += l * pr; exp += sur; imp += def;
  }
  const kwp = prod.kwp * k;
  const gross = costOverride ?? (kwp * 1000 * e.pricePerWp + cap * e.priceBattery);
  const irpf = Math.min(gross - (e.subsidy || 0), 5000) * ((e.irpfPct || 0) / 100), net = Math.max(0, gross - (e.subsidy || 0) - Math.max(0, irpf) - (e.icioBonus || 0));
  const saving = savBuy + exp * e.sell;
  let cum = -net, payback = null; const flow = [], cf = [-net], dr = (e.discount ?? 3) / 100; let pvProd = 0, pvCost = net; 
  for (let y = 1; y <= 25; y++) {
    const f = saving * Math.pow(1 - e.degradation / 100, y - 1) * Math.pow(1 + e.inflation / 100, y - 1) - (gross * e.maintenance / 100);
    const prev = cum; cum += f; flow.push(cum); cf.push(f);
    if (payback === null && cum >= 0) payback = y - 1 + (-prev) / f;
    pvProd += prod.total * k * Math.pow(1 - e.degradation / 100, y - 1) / Math.pow(1 + dr, y); pvCost += gross * e.maintenance / 100 / Math.pow(1 + dr, y);
  }
  const npv = cf.reduce((a, f, t) => a + f / Math.pow(1 + dr, t), 0), prodK = prod.total * k;
  return { ...sc, kwp, production: prodK, selfConsumed: self, exported: exp, imported: imp, selfPct: prodK ? self / prodK * 100 : 0, coverPct: e.consumption ? self / e.consumption * 100 : 0, gross, cost: net, irpf: Math.max(0, irpf), saving, billBefore: base, payback, net25: cum, flow, cf, npv, irr: irr(cf), lcoe: pvProd ? pvCost / pvProd : null, co2: prodK * e.co2 / 1000 };
}
export function dayProfile(S, prod, month, kScale = 1) { const load = applyMonthly(loadProfile(S.econ.profile, S.econ.consumption), S.econ.monthly), CUMM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334], d0 = (CUMM[month] + 14) * 24; const out = []; for (let h = 0; h < 24; h++) out.push({ pv: prod.hourly[d0 + h] * kScale, load: load[d0 + h], hh: localTime(d0 + h).hh }); return out.sort((a, b) => a.hh - b.hh); }
export async function pvgisCheck(S, prod) {
  // Comprobación cruzada con PVGIS (Comisión Europea). El navegador no puede llamarlo directamente (sin CORS): se usa un proxy público opcional.
  const g = prod.groups[0]; if (!g) return null;
  const q = `lat=${S.origin.lat.toFixed(4)}&lon=${S.origin.lon.toFixed(4)}&peakpower=${g.kwp.toFixed(3)}&loss=${S.settings.losses}&angle=${g.tilt.toFixed(0)}&aspect=${(g.az - 180).toFixed(0)}&outputformat=json`;
  const base = 'https://re.jrc.ec.europa.eu/api/v5_2/PVcalc?' + q;
  const tries = [base, 'https://api.allorigins.win/raw?url=' + encodeURIComponent(base)];
  for (const u of tries) { try { const r = await fetch(u); if (!r.ok) continue; const j = await r.json(); return { kwh: j.outputs.totals.fixed.E_y, via: u === base ? 'directo' : 'proxy público', group: g }; } catch { } }
  return null;
}

// Sensibilidad: cómo cambian amortización y TIR si varían precio de la instalación, precio de la luz y consumo
export function sensitivity(S, prod, sc) {
  const cases = [['Precio de la instalación −20 %', { pricePerWp: S.econ.pricePerWp * 0.8 }], ['Caso base', {}], ['Precio de la instalación +20 %', { pricePerWp: S.econ.pricePerWp * 1.2 }],
    ['Precio de la luz −20 %', { buy: S.econ.buy * 0.8, p_punta: S.econ.p_punta * 0.8, p_llano: S.econ.p_llano * 0.8, p_valle: S.econ.p_valle * 0.8 }],
    ['Precio de la luz +20 %', { buy: S.econ.buy * 1.2, p_punta: S.econ.p_punta * 1.2, p_llano: S.econ.p_llano * 1.2, p_valle: S.econ.p_valle * 1.2 }],
    ['Consumo −20 %', { consumption: S.econ.consumption * 0.8, monthly: null }], ['Consumo +20 %', { consumption: S.econ.consumption * 1.2, monthly: null }],
    ['Producción −10 % (mal año)', null]];
  return cases.map(([name, ch]) => {
    if (ch === null) { const p2 = { ...prod, hourly: prod.hourly.map(v => v * 0.9) }; const r = runScenario(S, p2, sc); return { name, payback: r.payback, irr: r.irr, saving: r.saving, net25: r.net25 }; }
    const r = runScenario({ ...S, econ: { ...S.econ, ...ch } }, prod, sc); return { name, payback: r.payback, irr: r.irr, saving: r.saving, net25: r.net25 };
  });
}
