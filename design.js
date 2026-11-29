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

// Esquema unifilar (SVG) generado con los datos reales del proyecto activo y del diseño eléctrico
export function unifilarSVG(S, r, kwp) {
  const x = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const el = r.el, f = (v, d = 1) => Number(v).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const nInv = r.inv.n || 1, shown = Math.min(r.strings, 6), more = r.strings > shown;
  const W = 1100, H = 560, tri = el.phases === 3 ? 'III' : 'I+N';
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui,Arial" font-size="13">
<rect width="${W}" height="${H}" fill="#fff"/><text x="20" y="28" font-size="18" font-weight="bold">Esquema unifilar · ${x(S.name)}</text>
<text x="20" y="48" fill="#444">Cliente: ${x(S.client)}${S.address ? ' · ' + x(S.address) : ''} · ${S.origin.lat.toFixed(5)}, ${S.origin.lon.toFixed(5)} · ${new Date().toLocaleDateString('es-ES')}</text>`;
  // strings
  for (let i = 0; i < shown; i++) {
    const y = 90 + i * 55;
    s += `<rect x="20" y="${y}" width="190" height="34" fill="#eef5ff" stroke="#2c6fbb"/><text x="28" y="${y + 21}">String ${i + 1}: ${r.n} × ${x(S.catalog[S.panelIdx]?.name?.split(' (')[0] || 'placa')}</text><line x1="210" y1="${y + 17}" x2="300" y2="${y + 17}" stroke="#c0392b" stroke-width="2"/>`;
  }
  if (more) s += `<text x="28" y="${90 + shown * 55 + 8}" fill="#555">… hasta ${r.strings} strings en total</text>`;
  const cy = 90 + (shown * 55) / 2 - 20;
  s += `<line x1="300" y1="95" x2="300" y2="${90 + (shown - 1) * 55 + 17}" stroke="#c0392b" stroke-width="2"/>
<text x="215" y="82" fill="#c0392b">CC: ${f(r.vocColdStr, 0)} V Voc frío · ${f(r.vmpHotStr, 0)} V Vmp calor</text>
<rect x="320" y="${cy}" width="150" height="70" fill="#fff7e6" stroke="#b9770e"/><text x="328" y="${cy + 22}">Seccionador CC +</text><text x="328" y="${cy + 40}">fusibles / DPS tipo 2</text><text x="328" y="${cy + 58}" fill="#555">cable ${el.secDC} mm² · ${el.lenDC} m</text>
<line x1="300" y1="${cy + 35}" x2="320" y2="${cy + 35}" stroke="#c0392b" stroke-width="2"/><line x1="470" y1="${cy + 35}" x2="520" y2="${cy + 35}" stroke="#c0392b" stroke-width="2"/>
<rect x="520" y="${cy - 25}" width="170" height="120" fill="#e8f8ee" stroke="#1e8449" stroke-width="2"/><text x="530" y="${cy}" font-weight="bold">Inversor${nInv > 1 ? ' ×' + nInv : ''}</text><text x="530" y="${cy + 20}">${f(r.inv.kw, 1)} kW ${tri === 'III' ? 'trifásico' : 'monofásico'}</text><text x="530" y="${cy + 40}">${el.nMppt} MPPT · ${el.mpptMin}-${el.mpptMax} V</text><text x="530" y="${cy + 60}">DC/AC ${f(r.inv.ratio, 2)}</text><text x="530" y="${cy + 80}" fill="#555">${f(kwp, 2)} kWp (${r.nMod} placas)</text>
<line x1="690" y1="${cy + 35}" x2="730" y2="${cy + 35}" stroke="#1f2d3d" stroke-width="2"/>
<rect x="730" y="${cy}" width="170" height="70" fill="#fff7e6" stroke="#b9770e"/><text x="738" y="${cy + 22}">Magnetotérmico ${tri} ${r.brk ?? '?'} A</text><text x="738" y="${cy + 40}">Diferencial 30 mA · DPS CA</text><text x="738" y="${cy + 58}" fill="#555">cable ${el.secAC} mm² · ${el.lenAC} m</text>
<line x1="900" y1="${cy + 35}" x2="940" y2="${cy + 35}" stroke="#1f2d3d" stroke-width="2"/>
<rect x="940" y="${cy}" width="140" height="70" fill="#f4ecf7" stroke="#7d3c98"/><text x="948" y="${cy + 24}">Cuadro general</text><text x="948" y="${cy + 44}">Contador · Red</text><text x="948" y="${cy + 60}" fill="#555">${el.vac} V</text>
<text x="20" y="${H - 70}" fill="#444">I CA = ${f(r.iAC, 1)} A · Caída CC ${f(r.dc.pct, 2)} % · Caída CA ${f(r.ac.pct, 2)} % (cálculo de este proyecto, paso 7)</text>
<text x="20" y="${H - 48}" fill="#b03a2e">Esquema de principio orientativo con protecciones tipo. Los datos del inversor son de ejemplo salvo que se hayan copiado de su ficha.</text>
<text x="20" y="${H - 28}" fill="#b03a2e">Debe validarlo un instalador autorizado (REBT) antes de ejecutarlo.</text></svg>`;
  return s;
}
