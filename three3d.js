// Escena 3D (Three.js): edificio con placas, sol con sombras, vídeo de dron y visor exportable.
// buildScene NO debe usar nada externo: se incluye tal cual en el visor autónomo.
export function buildScene(THREE, D, tex) {
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xbfd9f2); scene.fog = new THREE.Fog(0xbfd9f2, 400, 1500);
  const b = D.bounds, W = b.maxx - b.minx, H = b.maxy - b.miny, cx = (b.minx + b.maxx) / 2, cy = (b.miny + b.maxy) / 2;
  const P = (x, y, z) => new THREE.Vector3(x - cx, z, -(y - cy));
  const radius = Math.max(W, H) * 0.7;
  const root = new THREE.Group(); scene.add(root);
  // terreno
  const far = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), new THREE.MeshLambertMaterial({ color: 0x9aa58f })); far.rotation.x = -Math.PI / 2; far.position.y = -0.08; far.receiveShadow = true; root.add(far);
  const gm = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshStandardMaterial({ map: tex, roughness: 1 })); gm.rotation.x = -Math.PI / 2; gm.receiveShadow = true; root.add(gm);
  const uvOf = (x, y) => [(x - b.minx) / W, (y - b.miny) / H];
  // cubiertas y muros
  D.planes.forEach(pl => {
    const n = pl.pts.length, pos = [], uv = [];
    pl.pts.forEach((p, i) => { const v = P(p.x, p.y, pl.zs[i]); pos.push(v.x, v.y, v.z); uv.push(...uvOf(p.x, p.y)); });
    const idx = THREE.ShapeUtils.triangulateShape(pl.pts.map(p => new THREE.Vector2(p.x, p.y)), []).flat();
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, side: THREE.DoubleSide })); m.castShadow = true; m.receiveShadow = true; root.add(m);
    const wp = [], wi = [];
    for (let i = 0; i < n; i++) {
      const a = pl.pts[i], c = pl.pts[(i + 1) % n], k = wp.length / 3;
      [P(a.x, a.y, 0), P(c.x, c.y, 0), P(c.x, c.y, pl.zs[(i + 1) % n]), P(a.x, a.y, pl.zs[i])].forEach(v => wp.push(v.x, v.y, v.z)); wi.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wp, 3)); wg.setIndex(wi); wg.computeVertexNormals();
    const wm = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0xe3dfd6, roughness: 1, side: THREE.DoubleSide })); wm.castShadow = true; wm.receiveShadow = true; root.add(wm);
  });
  const extrude = (pts, base, h, color) => {
    const sh = new THREE.Shape(pts.map(p => new THREE.Vector2(p.x - cx, p.y - cy)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, base, 0);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color, roughness: 0.9 })); m.castShadow = true; m.receiveShadow = true; root.add(m); return m;
  };
  D.obstacles.forEach(o => extrude(o.pts, o.base, o.h, 0x8a8f94));
  (D.neighbors || []).forEach(nb => extrude(nb.pts, 0, nb.h, 0xcfc9bd));
  // placas
  const cvs = document.createElement('canvas'); cvs.width = 128; cvs.height = 256; const c = cvs.getContext('2d');
  c.fillStyle = '#10264d'; c.fillRect(0, 0, 128, 256); c.strokeStyle = '#4b6fa8'; c.lineWidth = 2;
  for (let i = 0; i <= 6; i++) { c.beginPath(); c.moveTo(i * 128 / 6, 0); c.lineTo(i * 128 / 6, 256); c.stroke(); } for (let j = 0; j <= 10; j++) { c.beginPath(); c.moveTo(0, j * 25.6); c.lineTo(128, j * 25.6); c.stroke(); }
  c.strokeStyle = '#cfd8e6'; c.lineWidth = 6; c.strokeRect(0, 0, 128, 256);
  const ptex = new THREE.CanvasTexture(cvs);
  const pm = new THREE.MeshStandardMaterial({ map: ptex, metalness: 0.5, roughness: 0.35 });
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pm, Math.max(1, D.panels.length)); inst.castShadow = true; inst.receiveShadow = true; inst.count = D.panels.length;
  const mt = new THREE.Matrix4(), col = new THREE.Color();
  D.panels.forEach((p, i) => {
    const fx = p.fx, fy = p.fy, bt = p.tilt * Math.PI / 180, sb = Math.sin(bt), cb = Math.cos(bt);
    const u = new THREE.Vector3(-p.ux, 0, p.uy), s = new THREE.Vector3(-fx * cb, sb, fy * cb), n = new THREE.Vector3(fx * sb, cb, -fy * sb);
    mt.makeBasis(u.multiplyScalar(p.wid), s.multiplyScalar(p.len), n.multiplyScalar(0.04)); const v = P(p.cx, p.cy, p.cz); mt.setPosition(v.x, v.y, v.z); inst.setMatrixAt(i, mt); inst.setColorAt(i, col.set(0xffffff));
  });
  root.add(inst);
  // luces
  scene.add(new THREE.HemisphereLight(0xdfeeff, 0x8d8a70, 0.55));
  const sun = new THREE.DirectionalLight(0xfff3dd, 2.4); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const ext = radius * 1.3; Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: radius * 8 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  function setSun(el, azTrue) {
    const az = (azTrue - (D.northOffset || 0)) * Math.PI / 180, e = Math.max(el, 0.5) * Math.PI / 180;
    const d = new THREE.Vector3(Math.sin(az) * Math.cos(e), Math.sin(e), -Math.cos(az) * Math.cos(e)); // ENU->three
    sun.position.copy(d.multiplyScalar(radius * 4)); sun.intensity = el > 1 ? 0.6 + Math.min(1.8, el / 25) : 0.05;
    scene.background.setHex(el > 3 ? 0xbfd9f2 : 0x24304a); scene.fog.color.copy(scene.background);
  }
  setSun(60, 180);
  function setHeat(on) {
    D.panels.forEach((p, i) => { const t = Math.min(1, (p.shade || 0) / 0.3); inst.setColorAt(i, on ? col.setRGB((60 + 195 * t) / 255, (190 - 130 * t) / 255, 60 / 255) : col.set(0xffffff)); }); inst.instanceColor.needsUpdate = true;
  }
  return { scene, setSun, setHeat, radius, target: new THREE.Vector3(0, 3, 0), inst };
}

export function makeViewer(THREE, OrbitControls, container, D, tex) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); container.appendChild(renderer.domElement);
  const api = buildScene(THREE, D, tex); const cam = new THREE.PerspectiveCamera(45, 1, 1, 5000);
  const ctl = new OrbitControls(cam, renderer.domElement); ctl.maxPolarAngle = Math.PI / 2 - 0.02; ctl.enableDamping = true;
  const view = (kind) => {
    const R = api.radius, t = api.target; ctl.target.copy(t);
    const set = (az, el, d) => { cam.position.set(t.x + d * Math.cos(el) * Math.sin(az), t.y + d * Math.sin(el), t.z + d * Math.cos(el) * Math.cos(az)); };
    if (kind === 'planta') set(0.0001, 1.5, R * 2.3); else if (kind === 'sur') set(0, 0.45, R * 2.1); else if (kind === 'norte') set(Math.PI, 0.45, R * 2.1); else if (kind === 'este') set(Math.PI / 2, 0.45, R * 2.1); else if (kind === 'oeste') set(-Math.PI / 2, 0.45, R * 2.1); else set(-0.7, 0.62, R * 2.4);
    ctl.update();
  };
  const resize = () => { const w = container.clientWidth || 800, h = container.clientHeight || 500; renderer.setSize(w, h, false); renderer.domElement.style.width = '100%'; renderer.domElement.style.height = '100%'; cam.aspect = w / h; cam.updateProjectionMatrix(); };
  resize(); view('iso');
  let stop = false, hook = null;
  (function loop() { if (stop) return; requestAnimationFrame(loop); if (hook) hook(); ctl.update(); renderer.render(api.scene, cam); })();
  new ResizeObserver(resize).observe(container);
  return { renderer, cam, ctl, api, view, resize, dispose() { stop = true; renderer.dispose(); renderer.domElement.remove(); }, setHook(f) { hook = f; } };
}

// Vídeo de dron: aproximación + órbita + acercamiento, con el sol animado.
export async function recordDrone(THREE, V, { seconds = 20, w = 1920, h = 1080, sunAt, onProgress }) {
  const { renderer, cam, ctl, api } = V; const R = api.radius, t = api.target;
  const mimes = ['video/mp4;codecs=avc1.640028', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'];
  const mime = mimes.find(m => window.MediaRecorder && MediaRecorder.isTypeSupported(m)); if (!mime) throw new Error('Este navegador no puede grabar vídeo');
  const el = renderer.domElement; const old = { w: el.width, h: el.height, asp: cam.aspect }; ctl.enabled = false;
  renderer.setPixelRatio(1); renderer.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix();
  const stream = el.captureStream(30), rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 14e6 }), chunks = [];
  rec.ondataavailable = e => e.data.size && chunks.push(e.data);
  const done = new Promise(r => rec.onstop = r); rec.start(500);
  const ease = x => x * x * (3 - 2 * x), lerp = (a, b, k) => a + (b - a) * k;
  const t0 = performance.now();
  await new Promise(res => {
    V.setHook(() => {
      const k = Math.min(1, (performance.now() - t0) / (seconds * 1000));
      const th = -0.8 + Math.PI * 2 * 0.95 * ease(k), dist = k < 0.7 ? lerp(R * 3.0, R * 1.7, ease(k / 0.7)) : lerp(R * 1.7, R * 1.05, ease((k - 0.7) / 0.3));
      const e = k < 0.7 ? lerp(0.95, 0.55, ease(k / 0.7)) : lerp(0.55, 0.3, ease((k - 0.7) / 0.3));
      cam.position.set(t.x + dist * Math.cos(e) * Math.sin(th), t.y + dist * Math.sin(e), t.z + dist * Math.cos(e) * Math.cos(th)); cam.lookAt(t.x, t.y + R * 0.05, t.z);
      const s = sunAt(lerp(10, 18.5, k)); api.setSun(s.el, s.az);
      onProgress && onProgress(k); if (k >= 1) res();
    });
  });
  V.setHook(null); await new Promise(r => setTimeout(r, 300)); rec.stop(); await done; stream.getTracks().forEach(tr => tr.stop());
  ctl.enabled = true; V.resize(); V.setHook(null);
  return { blob: new Blob(chunks, { type: mime.split(';')[0] }), mime: mime.split(';')[0] };
}

// Visor 3D autónomo (un solo .html, sin servidor): recibe fuentes de three y OrbitControls.
export function exportViewerHTML(D, texDataUrl, threeSrc, ocSrc, title, color) {
  const b64 = (s) => btoa(unescape(encodeURIComponent(s)));
  const js = `
const dec=(b)=>decodeURIComponent(escape(atob(b)));
const u3=URL.createObjectURL(new Blob([dec(window.__T)],{type:'text/javascript'}));
const THREE=await import(u3);
const uo=URL.createObjectURL(new Blob([dec(window.__O).replace("'./three.module.js'",JSON.stringify(u3))],{type:'text/javascript'}));
const {OrbitControls}=await import(uo);
const D=JSON.parse(document.getElementById('d').textContent);
const buildScene=${buildScene.toString()};
const makeViewer=${makeViewer.toString().replace('export ', '')};
const tex=await new THREE.TextureLoader().loadAsync(D.tex);tex.colorSpace=THREE.SRGBColorSpace;
const V=makeViewer(THREE,OrbitControls,document.getElementById('c'),D,tex);
const sp=${sunPosSrc()};
let hour=13,month=6;const lab=document.getElementById('lab');
function upd(){const dt=new Date(Date.UTC(2023,month,15,0,0,0)+(hour-D.lon/15)*3600000);const s=sp(D.lat,D.lon,dt);V.api.setSun(s.el,s.az);lab.textContent=['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][month]+' · '+Math.floor(hour)+':'+String(Math.round((hour%1)*60)).padStart(2,'0')+' (hora solar)';}
document.getElementById('h').oninput=e=>{hour=+e.target.value;upd()};document.getElementById('m').oninput=e=>{month=+e.target.value;upd()};
document.querySelectorAll('[data-v]').forEach(b=>b.onclick=()=>V.view(b.dataset.v));document.getElementById('heat').onchange=e=>V.api.setHeat(e.target.checked);upd();`;
  const data = JSON.stringify({ ...D, tex: texDataUrl }).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · visor 3D</title>
<style>html,body{margin:0;height:100%;font-family:system-ui,sans-serif}#c{position:absolute;inset:0}#bar{position:absolute;left:0;right:0;top:0;background:${color};color:#fff;padding:8px 12px;display:flex;gap:10px;flex-wrap:wrap;align-items:center;z-index:2}button{border:0;border-radius:6px;padding:6px 10px;cursor:pointer}input[type=range]{width:140px}small{position:absolute;bottom:6px;left:8px;z-index:2;background:#fffc;padding:2px 6px;border-radius:4px}</style></head><body>
<div id="c"></div><div id="bar"><b>${title}</b><button data-v="iso">3D</button><button data-v="planta">Planta</button><button data-v="sur">Sur</button><button data-v="norte">Norte</button><button data-v="este">Este</button><button data-v="oeste">Oeste</button>
<label>Hora <input id="h" type="range" min="6" max="20" step="0.25" value="13"></label><label>Mes <input id="m" type="range" min="0" max="11" value="6"></label><span id="lab"></span><label><input id="heat" type="checkbox"> pérdidas por sombra</label></div>
<small>Arrastra para rotar · rueda o pellizco para ampliar · Solar Roof Studio</small>
<script id="d" type="application/json">${data}</script>
<script>window.__T="${b64(threeSrc)}";window.__O="${b64(ocSrc)}";</script>
<script type="module">${js}</script></body></html>`;
}
import { sunPos } from './geo.js';
function sunPosSrc() { return sunPos.toString().replace(/D2R/g, '(Math.PI/180)'); }
