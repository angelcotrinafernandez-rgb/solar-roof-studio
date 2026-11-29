// Cálculos de diseño eléctrico y utilidades (funciones puras, comprobables en node)
export const ELEC_DEFAULT = { invKw: 0, ratio: 1.15, vmax: 1000, mpptMin: 200, mpptMax: 800, nMppt: 4, impptMax: 30, tmin: -5, tcell: 70, lenDC: 30, secDC: 6, lenAC: 20, secAC: 10, vac: 400, phases: 3, cosphi: 1 };
export const MODEL_DEFAULT = { voc: 49.5, vmp: 41.5, isc: 13.9, imp: 13.0, kg: 25, tcVoc: -0.27 };
const R_CU = 1 / 56; // ohm·mm²/m a 20 °C
const R_CU90 = 1 / 44; // a 90 °C
const STD_SEC = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120];
const STD_BRK = [6, 10, 16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250];
export function modelOf(m) { return { ...MODEL_DEFAULT, ...Object.fromEntries(Object.entries(m || {}).filter(([k, v]) => k in MODEL_DEFAULT && v > 0 || k === 'tcVoc' && v != null)) }; }
// Número de módulos por string: mínimo (MPPT a calor) y máximo (Voc en frío ≤ Vmax)
export function stringRange(mod, el) {
  const m = modelOf(mod), tc = m.tcVoc / 100, tcP = -0.35 / 100;
  const vocCold = m.voc * (1 + tc * (el.tmin - 25)); // la tensión sube con el frío (tc negativo)
  const vmpHot = m.vmp * (1 + (tc * 1.1) * (el.tcell - 25)); // Vmp cae algo más rápido que Voc con el calor
  const nMax = Math.floor(el.vmax / vocCold), nMaxMppt = Math.floor(el.mpptMax / (m.vmp * (1 + tc * 1.1 * (el.tmin - 25))));
  const nMin = Math.ceil(el.mpptMin / vmpHot);
  return { vocCold, vmpHot, nMin, nMax: Math.min(nMax, nMaxMppt || nMax), nMaxVoc: nMax };
}
export function inverterSize(kwp, el) {
  const target = el.invKw > 0 ? el.invKw : kwp / el.ratio;
  const STD = [2, 3, 3.6, 4, 5, 6, 8, 10, 12, 15, 17, 20, 25, 30, 33, 40, 50, 60, 80, 100, 110, 125, 150];
  let n = 1, unit = target; if (el.invKw <= 0 && target > 50) { n = Math.ceil(target / 50); unit = target / n; }
  const kw = el.invKw > 0 ? el.invKw : (STD.find(v => v >= unit * 0.98) ?? Math.ceil(unit));
  if (el.invKw > 0) n = Math.max(1, Math.round(kwp / el.ratio / el.invKw));
  return { kw, n, total: kw * n, ratio: kwp / (kw * n), auto: !(el.invKw > 0) };
}
// caída de tensión (%) de un tramo: monofásico 2·L·I / (κ·S), trifásico √3·L·I·cosφ / (κ·S)
export function voltageDrop(I, L, S, V, phases, cosphi = 1, hot = true) {
  const rho = hot ? R_CU90 : R_CU, k = phases === 3 ? Math.sqrt(3) * cosphi : 2;
  const dv = k * rho * L * I / S; return { dv, pct: dv / V * 100 };
}
export function minSection(I, L, V, phases, maxPct, cosphi = 1) { return STD_SEC.find(s => voltageDrop(I, L, s, V, phases, cosphi).pct <= maxPct) ?? null; }
export function design(S, mod, kwp) {
  const el = { ...ELEC_DEFAULT, ...(S.settings.elec || {}) }, m = modelOf(mod), inv = inverterSize(kwp, el), sr = stringRange(mod, el);
  const nMod = S.panels.length, warns = [], out = [];
  // strings: tantos como placas / placas por string elegido (S.settings.modsPerString), se comprueban los límites
  const n = Math.max(1, S.settings.modsPerString || 1), strings = Math.ceil(nMod / n), perInv = Math.ceil(strings / inv.n);
  const vocColdStr = sr.vocCold * n, vmpHotStr = sr.vmpHot * n;
  if (n > sr.nMax) warns.push(`Con ${n} placas por string la tensión en frío (${vocColdStr.toFixed(0)} V a ${el.tmin} °C) supera el máximo del inversor o del MPPT. Máximo ${sr.nMax}.`);
  if (n < sr.nMin) warns.push(`Con ${n} placas por string la tensión a ${el.tcell} °C (${vmpHotStr.toFixed(0)} V) queda por debajo del MPPT mínimo (${el.mpptMin} V). Mínimo ${sr.nMin}.`);
  const iscMppt = m.isc * Math.ceil(perInv / el.nMppt); if (iscMppt > el.impptMax * 1.0 && Math.ceil(perInv / el.nMppt) > 1) warns.push(`Con ${Math.ceil(perInv / el.nMppt)} strings en paralelo por MPPT, la corriente Isc (${iscMppt.toFixed(1)} A) supera el máximo de entrada (${el.impptMax} A). Usa más MPPT o más inversores.`);
  if (inv.ratio > 1.4) warns.push(`Relación DC/AC ${inv.ratio.toFixed(2)}: recorte frecuente en las horas centrales.`);
  if (inv.ratio < 0.95) warns.push(`Relación DC/AC ${inv.ratio.toFixed(2)}: inversor sobredimensionado.`);
  const dcV = vmpHotStr || 1, dcI = m.imp, dc = voltageDrop(dcI, el.lenDC, el.secDC, m.vmp * n, 2);
  const iAC = inv.kw * 1000 / (el.phases === 3 ? Math.sqrt(3) * el.vac * el.cosphi : el.vac * el.cosphi);
  const ac = voltageDrop(iAC, el.lenAC, el.secAC, el.phases === 3 ? el.vac : el.vac, el.phases, el.cosphi);
  if (dc.pct > 1.5) warns.push(`Caída de tensión en continua ${dc.pct.toFixed(2)} % (> 1,5 %): sube la sección o acorta el cable.`);
  if (ac.pct > 1.5) warns.push(`Caída de tensión en alterna ${ac.pct.toFixed(2)} % (> 1,5 %): sube la sección. Mínima recomendada ${minSection(iAC, el.lenAC, el.vac, el.phases, 1.5, el.cosphi) ?? '> 120'} mm².`);
  const brk = STD_BRK.find(b => b >= iAC * 1.25) ?? null;
  const weight = (nMod * m.kg); const area = S.panels.reduce((a, p) => a + (S.catalog[p.model ?? S.panelIdx]?.w || 0) * (S.catalog[p.model ?? S.panelIdx]?.l || 0), 0);
  const kgm2 = area > 0 ? weight / area : 0;
  return { el, inv, perInv, sr, n, strings, vocColdStr, vmpHotStr, dc, ac, iAC, brk, weight, kgm2, warns, nMod };
}
// consumo mensual: reparte las horas dentro de cada mes para que sumen el consumo indicado en la factura
const CUMM = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334, 365];
export function monthOfHour(i) { const d = Math.floor(i / 24); for (let m = 0; m < 12; m++) if (d < CUMM[m + 1]) return m; return 11; }
export function applyMonthly(load, monthly) {
  if (!monthly || monthly.length !== 12 || !monthly.some(v => v > 0)) return load;
  const sums = new Float64Array(12); load.forEach((v, i) => sums[monthOfHour(i)] += v);
  return load.map((v, i) => { const m = monthOfHour(i); return sums[m] > 0 ? v / sums[m] * (+monthly[m] || 0) : 0; });
}
// flujo de caja a CSV
export function cashflowCsv(r) { let cum = 0; return 'año;flujo_anual_eur;acumulado_eur\n' + r.cf.map((f, i) => { cum += f; return `${i};${f.toFixed(0)};${cum.toFixed(0)}`; }).join('\n'); }
