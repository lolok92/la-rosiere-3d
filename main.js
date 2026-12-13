import * as THREE from 'three';

// ---------------------------------------------------------------- constants
const NR = 8000, NN = 2048;      // near heightmap: ±8 km, 2048 px (7.8 m)
const FR = 32000, FN = 512;      // far heightmap: ±32 km, 512 px (125 m)
const LAT0 = 45.665, LON0 = 6.885;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 110574;
const toXZ = (lat, lon) => [(lon - LON0) * KX, -(lat - LAT0) * KY];
const $ = id => document.getElementById(id);
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const angD = (a, b) => { let d = (a - b) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; };
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------------------------------------------------------- loading
const files = {
  hN: ['data/h_near.png', 3444741], hF: ['data/h_far.png', 463599],
  sN: ['data/sum_near.jpg', 0], sF: ['data/sum_far.jpg', 0],
  mN: ['data/mask_near.png', 0], mF: ['data/mask_far.png', 0],
  osm: ['data/osm.json', 217856], meta: ['photos/meta.json', 0],
  alp: ['tex/alparena.jpg', 0], alpE: ['tex/alparena_e.jpg', 0], accG: ['tex/acc_gable.jpg', 0], accS: ['tex/acc_stone.jpg', 0], accW: ['tex/acc_wood.jpg', 0], accSign: ['tex/acc_sign.jpg', 0], antF: ['tex/ant_front.jpg', 0], fw: ['tex/fort_wall.jpg', 0], fs: ['tex/fort_stone.jpg', 0],
};
let got = 0; const est = 7.6e6;
async function fetchP(url) {
  const r = await fetch(url); if (!r.ok) throw new Error(url + ' ' + r.status);
  const rd = r.body.getReader(); const parts = [];
  for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); got += value.length; $('bar').firstElementChild.style.width = Math.min(98, got / est * 100) + '%'; $('lmsg').textContent = `Chargement du relief et des images… ${(got / 1e6).toFixed(1)} Mo`; }
  return new Blob(parts);
}
const bmp = b => createImageBitmap(b, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
function pixels(bm) {
  const c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bm, 0, 0);
  return x.getImageData(0, 0, c.width, c.height).data;
}
const A = {};
await Promise.all(Object.entries(files).map(async ([k, [u]]) => { A[k] = await fetchP(u); }));
$('lmsg').textContent = 'Construction du monde…';
await new Promise(r => setTimeout(r, 30));

const B = {};
for (const k of ['hN', 'hF', 'sN', 'sF', 'mN', 'mF', 'alp', 'fw', 'fs', 'alpE', 'accG', 'accS', 'accW', 'accSign', 'antF']) B[k] = await bmp(A[k]);
const OSM = JSON.parse(await A.osm.text());
const META = JSON.parse(await A.meta.text());

function decodeH(bm, n) { const p = pixels(bm), h = new Float32Array(n * n); for (let i = 0; i < n * n; i++) h[i] = (p[i * 4] * 256 + p[i * 4 + 1]) / 10; return h; }
const HN = decodeH(B.hN, NN), HF = decodeH(B.hF, FN);
const MN = (() => { const p = pixels(B.mN), m = new Uint8Array(NN * NN * 2); for (let i = 0; i < NN * NN; i++) { m[i * 2] = p[i * 4]; m[i * 2 + 1] = p[i * 4 + 1]; } return m; })();

function bil(arr, n, R, x, z) {
  let u = (x + R) / (2 * R) * n - 0.5, v = (z + R) / (2 * R) * n - 0.5;
  u = clamp(u, 0, n - 1.001); v = clamp(v, 0, n - 1.001);
  const i = u | 0, j = v | 0, fu = u - i, fv = v - j, o = j * n + i;
  return (arr[o] * (1 - fu) + arr[o + 1] * fu) * (1 - fv) + (arr[o + n] * (1 - fu) + arr[o + n + 1] * fu) * fv;
}
const inNear = (x, z) => Math.abs(x) < NR - 12 && Math.abs(z) < NR - 12;
const H = (x, z) => inNear(x, z) ? bil(HN, NN, NR, x, z) : bil(HF, FN, FR, x, z);
function mask(x, z, ch) { if (!inNear(x, z)) return 0; const u = clamp(((x + NR) / (2 * NR) * NN) | 0, 0, NN - 1), v = clamp(((z + NR) / (2 * NR) * NN) | 0, 0, NN - 1); return MN[(v * NN + u) * 2 + ch] / 255; }
function gradH(x, z, e = 4) { return [(H(x + e, z) - H(x - e, z)) / (2 * e), (H(x, z + e) - H(x, z - e)) / (2 * e)]; }

// ---------------------------------------------------------------- renderer
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.82;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, 1, 0.3, 90000);
function resize() { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
const maxAniso = renderer.capabilities.getMaxAnisotropy();
function tex(bm, srgb = true, rep = false) {
  const t = new THREE.Texture(bm); t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = maxAniso; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}
const T = { sN: tex(B.sN), sF: tex(B.sF), mN: tex(B.mN, false), mF: tex(B.mF, false), alp: tex(B.alp, true, true), fw: tex(B.fw, true, true), fs: tex(B.fs, true, true), alpE: tex(B.alpE, true, true), accG: tex(B.accG), accS: tex(B.accS, true, true), accW: tex(B.accW, true, true), accSign: tex(B.accSign), antF: tex(B.antF) };

// ---------------------------------------------------------------- lighting state
const L = {
  sun: new THREE.Vector3(0, 1, 0), sunC: new THREE.Color(), sky: new THREE.Color(), gnd: new THREE.Color(),
  zen: new THREE.Color(), horA: new THREE.Color(), horT: new THREE.Color(), fog: new THREE.Color(), fogS: new THREE.Color(),
  glowH: -2000, night: 0, belt: 0, e: 1,
};
const sunLight = new THREE.DirectionalLight(0xffffff, 2); scene.add(sunLight, sunLight.target);
const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1); scene.add(hemi);
scene.fog = new THREE.FogExp2(0xaabbdd, 0.00004);

// ---------------------------------------------------------------- sky
const skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { uSun: { value: L.sun }, uZen: { value: L.zen }, uHorA: { value: L.horA }, uHorT: { value: L.horT }, uSunC: { value: L.sunC }, uNight: { value: 0 }, uBelt: { value: 0 } },
  vertexShader: `varying vec3 vD;
  #include <common>
  #include <logdepthbuf_pars_vertex>
  void main(){vD=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
  #include <logdepthbuf_vertex>
  }`,
  fragmentShader: `uniform vec3 uSun,uZen,uHorA,uHorT,uSunC;uniform float uNight,uBelt;varying vec3 vD;
  #include <common>
  #include <logdepthbuf_pars_fragment>
  float hs(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,45.164)))*43758.5453);}
  void main(){
  #include <logdepthbuf_fragment>
   vec3 d=normalize(vD);float h=max(d.y,0.);
   vec2 a=normalize(d.xz+1e-5),s=normalize(uSun.xz+1e-5);float cs=dot(a,s);
   vec3 hor=mix(uHorA,uHorT,smoothstep(-0.3,1.,cs));
   float band=smoothstep(0.0,0.05,h)*(1.-smoothstep(0.08,0.32,h))*smoothstep(0.2,-0.6,cs);
   hor+=vec3(0.55,0.18,0.38)*band*uBelt;
   float shadowE=(1.-smoothstep(0.,0.045,h))*smoothstep(0.1,-0.7,cs)*uBelt;
   hor=mix(hor,vec3(0.22,0.25,0.42),shadowE*0.7);
   vec3 c=mix(hor,uZen,pow(h,0.45));
   float sd=max(dot(d,normalize(uSun)),0.);
   c+=uSunC*(pow(sd,1800.)*30.+pow(sd,10.)*0.18+pow(sd,3.)*0.05);
   if(d.y<0.){c=mix(hor,hor*0.55,clamp(-d.y*8.,0.,1.));}
   vec3 g=floor(d*420.);float st=step(0.9975,hs(g));c+=vec3(st*uNight*(0.6+0.4*hs(g+1.)))*step(0.,d.y);
   gl_FragColor=vec4(c,1.);
   #include <tonemapping_fragment>
   #include <colorspace_fragment>
  }`
});
const sky = new THREE.Mesh(new THREE.SphereGeometry(80000, 48, 24), skyMat); sky.renderOrder = -1; sky.frustumCulled = false; scene.add(sky);

// ---------------------------------------------------------------- piste overlay (4096 px over ±8 km)
const PS = 4096, PC = { novice: '#22b04b', easy: '#1f6fe0', intermediate: '#e3262e', advanced: '#111111', expert: '#111111', freeride: '#f28c1b', '': '#7a7a7a' };
const decodeLine = s => { const a = s.split(',').map(Number), out = []; let x = 0, y = 0; for (let i = 0; i < a.length; i += 2) { x += a[i]; y += a[i + 1]; out.push([x, y]); } return out; };
const PISTES = OSM.pist.map(([type, diff, name, ref, area, g]) => ({ type, diff, name, ref, area: !!area, pts: decodeLine(g) })).filter(p => p.pts.length > 1);
const pCanvas = document.createElement('canvas'); pCanvas.width = pCanvas.height = PS;
const pcx = pCanvas.getContext('2d');
const toP = (x, z) => [(x + NR) / (2 * NR) * PS, (z + NR) / (2 * NR) * PS];
const mPx = PS / (2 * NR); // px per metre
const rgba = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${n >> 16},${n >> 8 & 255},${n & 255},${a})`; };
function drawPistes(ctx, k, s, alphaFill, alphaLine, center) {
  ctx.lineJoin = ctx.lineCap = 'round';
  for (const p of PISTES) {
    if (!['downhill', 'snow_park', 'sled', 'yes'].includes(p.type)) continue;
    const col = PC[p.diff] || PC[''];
    ctx.beginPath(); p.pts.forEach(([x, z], i) => { const X = (x + NR) * k, Y = (z + NR) * k; i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y); });
    if (p.area) { ctx.closePath(); ctx.fillStyle = rgba(col, alphaFill * 0.55); ctx.fill(); ctx.strokeStyle = rgba(col, alphaLine); ctx.lineWidth = s * 2.5; ctx.stroke(); }
    else { ctx.strokeStyle = rgba(col, alphaFill); ctx.lineWidth = s * 30; ctx.stroke(); if (center) { ctx.strokeStyle = rgba(col, alphaLine); ctx.lineWidth = s * 3; ctx.stroke(); } }
  }
}
drawPistes(pcx, mPx, mPx, 0.26, 0.7, true);
const T_P = new THREE.CanvasTexture(pCanvas); T_P.flipY = false; T_P.anisotropy = maxAniso; T_P.colorSpace = THREE.SRGBColorSpace;
// CPU piste occupancy (1024 px) to keep trees off the slopes
const occN = 1024, occ = (() => { const c = document.createElement('canvas'); c.width = c.height = occN; const x = c.getContext('2d', { willReadFrequently: true }); drawPistes(x, occN / (2 * NR), occN / (2 * NR) * 1.25, 1, 1, false); const d = x.getImageData(0, 0, occN, occN).data, o = new Uint8Array(occN * occN); for (let i = 0; i < o.length; i++) o[i] = d[i * 4 + 3]; return o; })();
const onPiste = (x, z) => { if (!inNear(x, z)) return 0; const u = ((x + NR) / (2 * NR) * occN) | 0, v = ((z + NR) / (2 * NR) * occN) | 0; return occ[v * occN + u] / 255; };

// ---------------------------------------------------------------- terrain
const tU = {
  tSN: { value: T.sN }, tSF: { value: T.sF }, tMN: { value: T.mN }, tMF: { value: T.mF }, tP: { value: T_P }, uPist: { value: 1 },
  uSeason: { value: 0 }, uGlowH: { value: -2000 }, uFogD: { value: 4e-5 }, uTime: { value: 0 },
  uSun: { value: L.sun }, uSunC: { value: L.sunC }, uSky: { value: L.sky }, uGnd: { value: L.gnd }, uCam: { value: new THREE.Vector3() },
  uFogC: { value: L.fog }, uFogS: { value: L.fogS }, uDet: { value: new THREE.Vector3(0, 0, 0) },
};
// ---- GPU terrain shadows: ray-march the heightmaps toward the sun into two visibility textures
const mkF = (a, n) => { const t = new THREE.DataTexture(a, n, n, THREE.RedFormat, THREE.FloatType); t.minFilter = t.magFilter = THREE.NearestFilter; t.needsUpdate = true; return t; };
const hTN = mkF(HN, NN), hTF = mkF(HF, FN);
const shRT = [new THREE.WebGLRenderTarget(1024, 1024, { depthBuffer: false }), new THREE.WebGLRenderTarget(512, 512, { depthBuffer: false })];
for (const r of shRT) { r.texture.minFilter = r.texture.magFilter = THREE.LinearFilter; r.texture.generateMipmaps = false; }
const shMat = new THREE.ShaderMaterial({
  uniforms: { hN: { value: hTN }, hF: { value: hTF }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uR: { value: NR } },
  vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}`,
  fragmentShader: `uniform sampler2D hN,hF;uniform vec3 uSun;uniform float uR;varying vec2 vUv;
  float hh(vec2 p){ if(max(abs(p.x),abs(p.y))<7990.) return texture2D(hN,(p+8000.)/16000.).r; return texture2D(hF,(p+32000.)/64000.).r; }
  void main(){
    vec2 p=(vUv*2.-1.)*uR; float h0=hh(p)+3.;
    vec2 dir=normalize(uSun.xz+1e-6); float te=max(uSun.y,0.)/max(length(uSun.xz),1e-3);
    float vis=1.;
    for(int i=1;i<150;i++){ float fi=float(i); float t=fi*14.+fi*fi*0.55; vec2 q=p+dir*t; if(max(abs(q.x),abs(q.y))>31000.) break;
      float d=h0+t*te-hh(q); vis=min(vis,smoothstep(-6.,6.+t*0.012,d)); if(vis<0.01) break; }
    gl_FragColor=vec4(vis,vis,vis,1.);
  }`, depthTest: false, depthWrite: false,
});
const shScene = new THREE.Scene(), shCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
shScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), shMat));
const lastSh = new THREE.Vector3(9, 9, 9);
function updateShadows(force) {
  if (!force && lastSh.distanceTo(L.sun) < 0.004) return; lastSh.copy(L.sun);
  shMat.uniforms.uSun.value.copy(L.sun);
  const tm = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
  [NR, FR].forEach((r, i) => { shMat.uniforms.uR.value = r; renderer.setRenderTarget(shRT[i]); renderer.render(shScene, shCam); });
  renderer.setRenderTarget(null); renderer.toneMapping = tm;
}
function cpuSun(x, z) { const s = L.sun, l = Math.hypot(s.x, s.z) || 1e-3, dx = s.x / l, dz = s.z / l, te = Math.max(s.y, 0) / l, h0 = H(x, z) + 3; let v = 1; for (let i = 1; i < 120; i++) { const t = i * 14 + i * i * 0.55, d = h0 + t * te - H(x + dx * t, z + dz * t); v = Math.min(v, ss(-6, 6 + t * 0.012, d)); if (v < 0.01) break; } return v; }
tU.tShN = { value: shRT[0].texture }; tU.tShF = { value: shRT[1].texture };

function terrMat(level) {
  return new THREE.ShaderMaterial({
    uniforms: { ...tU, uLevel: { value: level } },
    vertexShader: `uniform float uLevel;uniform vec3 uDet;varying vec3 vW;varying vec3 vN;
    #include <common>
    #include <logdepthbuf_pars_vertex>
    void main(){vec3 p=position;
     if(uLevel>1.5){float d=max(abs(p.x),abs(p.z));p.y-=90.*(1.-smoothstep(7500.,7950.,d));}
     else if(uLevel>0.5){float d=max(abs(p.x-uDet.x),abs(p.z-uDet.y));p.y-=45.*(1.-smoothstep(uDet.z-110.,uDet.z-40.,d));}
     vW=p;vN=normal;gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
     #include <logdepthbuf_vertex>
    }`,
    fragmentShader: `uniform sampler2D tSN,tSF,tMN,tMF,tP,tShN,tShF;uniform float uSeason,uGlowH,uFogD,uTime,uPist;
    uniform vec3 uSun,uSunC,uSky,uGnd,uCam,uFogC,uFogS;varying vec3 vW;varying vec3 vN;
    #include <common>
    #include <logdepthbuf_pars_fragment>
    float h2(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
    float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h2(i),h2(i+vec2(1,0)),f.x),mix(h2(i+vec2(0,1)),h2(i+vec2(1,1)),f.x),f.y);}
    void main(){
    #include <logdepthbuf_fragment>
     vec2 uvN=(vW.xz+8000.)/16000.;vec2 uvF=(vW.xz+32000.)/64000.;
     float inN=1.-step(7985.,max(abs(vW.x),abs(vW.z)));
     vec3 sm=mix(texture2D(tSF,uvF).rgb,texture2D(tSN,uvN).rgb,inN);
     vec2 mk=mix(texture2D(tMF,uvF).rg,texture2D(tMN,uvN).rg,inN);
     float dist=length(vW-uCam);
     vec3 n=normalize(vN);
     float fd=1.-smoothstep(40.,300.,dist);
     vec2 q=vW.xz*1.3;
     n=normalize(n+vec3(vn(q+vec2(.3,0.))-vn(q-vec2(.3,0.)),0.,vn(q+vec2(0.,.3))-vn(q-vec2(0.,.3)))*0.08*fd);
     float slope=1.-n.y;
     vec3 alb=sm*1.08;
     float snow=max(mk.r,smoothstep(1200.,1650.,vW.y));
     snow*=1.-smoothstep(0.42,0.66,slope);
     float nz=vn(vW.xz*0.07)*0.6+vn(vW.xz*0.6)*0.4;
     vec3 snowC=vec3(0.83,0.86,0.93)*(0.93+0.09*nz);
     vec3 win=mix(alb*0.92,snowC,snow);
     float fo=mk.g*(1.-smoothstep(2250.,2450.,vW.y));
     win=mix(win,vec3(0.03,0.05,0.035)+snowC*0.10,fo*0.82);
     vec3 col=mix(win,alb,uSeason);
     vec4 pp=texture2D(tP,uvN)*inN;
     float psat=max(pp.r,max(pp.g,pp.b))-min(pp.r,min(pp.g,pp.b)); pp.a*=mix(1.-smoothstep(0.06,0.16,psat),1.,uPist);
     col=mix(col,pp.rgb,pp.a*(1.-0.8*uSeason));
     float ndl=max(dot(n,uSun),0.);
     float glow=smoothstep(uGlowH-160.,uGlowH+160.,vW.y)*mix(texture2D(tShF,uvF).r,texture2D(tShN,uvN).r,inN);
     vec3 light=uSunC*ndl*glow+mix(uGnd,uSky,0.5+0.5*n.y);
     vec3 c=col*light;
     vec3 V=normalize(uCam-vW);vec3 Hh=normalize(V+uSun);
     float sw=snow*(1.-uSeason)*glow;
     c+=uSunC*pow(max(dot(n,Hh),0.),70.)*sw*0.18;
     c+=uSunC*step(0.9965,h2(floor(vW.xz*4.)))*fd*sw*ndl*0.7;
     float fa=1.-exp(-dist*uFogD);
     fa*=mix(1.,0.6,smoothstep(1600.,3200.,min(vW.y,uCam.y)));
     vec3 vd=normalize(vW-uCam);
     vec3 fc=uFogC+uFogS*pow(max(dot(vd,uSun),0.),5.);
     c=mix(c,fc,clamp(fa,0.,1.));
     gl_FragColor=vec4(c,1.);
     #include <tonemapping_fragment>
     #include <colorspace_fragment>
    }`
  });
}
function grid(n, x0, z0, step, level, skirt) {
  const nv = n * n + 4 * n, pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), idx = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * n + i; if (i < n - 1 && j < n - 1) idx.push(a, a + n, a + 1, a + 1, a + n, a + n + 1); }
  // skirts: 4 edges
  const edges = [[0, 1, 0], [n * (n - 1), 1, 0], [0, n, 1], [n - 1, n, 1]];
  edges.forEach(([s, d], e) => { for (let k = 0; k < n - 1; k++) { const a = s + k * d, b = a + d, A2 = n * n + e * n + k, B2 = A2 + 1; idx.push(a, A2, b, b, A2, B2, a, b, A2, b, B2, A2); } });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setIndex(nv > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  const m = new THREE.Mesh(g, terrMat(level)); m.frustumCulled = false;
  m.userData = { n, step, skirt, edges };
  fill(m, x0, z0); return m;
}
function fill(m, x0, z0) {
  const { n, step, skirt, edges } = m.userData, g = m.geometry, pos = g.attributes.position.array, nor = g.attributes.normal.array;
  const e = Math.max(step, 8);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x = x0 + i * step, z = z0 + j * step, o = (j * n + i) * 3;
    pos[o] = x; pos[o + 1] = H(x, z); pos[o + 2] = z;
    const dx = (H(x + e, z) - H(x - e, z)) / (2 * e), dz = (H(x, z + e) - H(x, z - e)) / (2 * e), l = Math.hypot(dx, 1, dz);
    nor[o] = -dx / l; nor[o + 1] = 1 / l; nor[o + 2] = -dz / l;
  }
  edges.forEach(([s, d], ei) => { for (let k = 0; k < n; k++) { const a = (s + k * d) * 3, b = (n * n + ei * n + k) * 3; pos[b] = pos[a]; pos[b + 1] = pos[a + 1] - skirt; pos[b + 2] = pos[a + 2]; nor[b] = nor[a]; nor[b + 1] = nor[a + 1]; nor[b + 2] = nor[a + 2]; } });
  g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
}
const farMesh = grid(257, -FR, -FR, 2 * FR / 256, 2, 0); scene.add(farMesh);
const midMesh = grid(513, -NR, -NR, 2 * NR / 512, 1, 120); scene.add(midMesh);
const DN = 321, DS = 2 * NR / NN, DH = (DN - 1) * DS / 2; // detail 2.5 km window at 7.8 m
const detMesh = grid(DN, 0, 0, DS, 0, 30); scene.add(detMesh);
let detC = [1e9, 1e9];
function updateDetail(px, pz, force) {
  const sx = Math.round(px / 250) * 250, sz = Math.round(pz / 250) * 250;
  if (!force && sx === detC[0] && sz === detC[1]) return;
  detC = [sx, sz]; fill(detMesh, sx - DH, sz - DH); tU.uDet.value.set(sx, sz, DH);
}

// ---------------------------------------------------------------- facade textures (procedural chalet)
function facade() {
  const W = 512, Hh = 768, c = document.createElement('canvas'), e = document.createElement('canvas'); c.width = e.width = W; c.height = e.height = Hh;
  const x = c.getContext('2d'), y = e.getContext('2d'); y.fillStyle = '#000'; y.fillRect(0, 0, W, Hh);
  let r = 7; const rnd = () => (r = (r * 16807) % 2147483647) / 2147483647;
  const fh = Hh / 4; // 4 floors, 3 m each, 8 m wide
  for (let f = 0; f < 4; f++) {
    const top = Hh - (f + 1) * fh;
    if (f === 0) { // stone ground floor
      x.fillStyle = '#7d7a74'; x.fillRect(0, top, W, fh);
      for (let k = 0; k < 160; k++) { const sw = 18 + rnd() * 30, sh = 10 + rnd() * 12; const g = 95 + rnd() * 60 | 0; x.fillStyle = `rgb(${g},${g - 4},${g - 10})`; x.fillRect(rnd() * W, top + rnd() * fh, sw, sh); }
    } else {
      x.fillStyle = '#6a4325'; x.fillRect(0, top, W, fh);
      for (let k = 0; k < W; k += 9) { const g = rnd() * 30 - 15; x.fillStyle = `rgb(${100 + g},${64 + g * 0.7},${36 + g * 0.5})`; x.fillRect(k, top, 8, fh); }
    }
    for (let w = 0; w < 3; w++) {
      const wx = 40 + w * 160, wy = top + fh * 0.22, ww = 80, wh = fh * (f === 0 ? 0.5 : 0.62);
      x.fillStyle = '#e9e2d4'; x.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
      x.fillStyle = '#2a3442'; x.fillRect(wx, wy, ww, wh); x.fillStyle = '#e9e2d4'; x.fillRect(wx + ww / 2 - 2, wy, 4, wh);
      if (rnd() < 0.45) { y.fillStyle = rnd() < 0.5 ? '#c8783a' : '#e0a060'; y.fillRect(wx + 4, wy + 4, ww - 8, wh - 8); }
    }
    if (f > 0) { // balcony
      const by = top + fh * 0.72; x.fillStyle = '#4a2d17'; x.fillRect(0, by, W, 6);
      for (let k = 0; k < W; k += 14) { x.fillStyle = '#8a5a32'; x.fillRect(k, by + 6, 7, fh * 0.26); }
      x.fillStyle = '#4a2d17'; x.fillRect(0, top + fh - 6, W, 6);
    }
  }
  const t1 = new THREE.CanvasTexture(c), t2 = new THREE.CanvasTexture(e);
  for (const t of [t1, t2]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso; }
  return [t1, t2];
}
const [facT, facE] = facade();
const matWall = new THREE.MeshStandardMaterial({ map: facT, emissiveMap: facE, emissive: 0xffb46a, emissiveIntensity: 0, roughness: 0.85 });
const matAlp = new THREE.MeshStandardMaterial({ map: T.alp, emissiveMap: T.alpE, emissive: 0xffc080, emissiveIntensity: 0, roughness: 0.8 });
const matStone = new THREE.MeshStandardMaterial({ map: T.fw, roughness: 0.95 });
const matRoof = new THREE.MeshStandardMaterial({ color: 0xf2f5fb, roughness: 0.9 });
for (const m of [matWall, matAlp, matStone, matRoof]) m.side = THREE.DoubleSide;

// ---------------------------------------------------------------- buildings
const BT = ['house', 'apartments', 'hotel', 'chalet', 'yes', 'roof', 'church', 'chapel', 'hut', 'garage', 'farm_auxiliary', 'commercial', 'restaurant', 'military', 'ruins', 'barn'];
const BN = new Map(OSM.bn.map(([i, n, t]) => [i, [n, t]]));
const BLD = (() => { const s = atob(OSM.blb), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); const v = new DataView(u.buffer), out = [];
  for (let i = 0; i < u.length / 8; i++) { const o = i * 8; out.push({ i, x: v.getInt16(o, true) * 2, z: v.getInt16(o + 2, true) * 2, w: v.getUint8(o + 4) / 2, d: v.getUint8(o + 5) / 2, a: v.getUint8(o + 6) / 255 * Math.PI, lv: v.getUint8(o + 7) & 15, t: BT[v.getUint8(o + 7) >> 4], name: BN.get(i)?.[0] || '' }); }
  return out; })();
const FORT = [-818, 884];
const SPECIAL = {};
for (const b of BLD) { if (/Alparena/i.test(b.name)) SPECIAL.alp = b; if (/Accroche/i.test(b.name)) SPECIAL.acc = b; }
SPECIAL.antigel = BLD.reduce((m, b) => { const d = Math.hypot(b.x + 2479, b.z - 3471); return d < m[0] && b.w * b.d > 200 ? [d, b] : m; }, [1e9, null])[1];
const bchunks = new Map();
function chunk(x, z, kind) { const k = `${Math.floor(x / 1000)},${Math.floor(z / 1000)},${kind}`; if (!bchunks.has(k)) bchunks.set(k, { p: [], u: [] }); return bchunks.get(k); }
function quad(c, a, b, cc, d, ua, ub, uc, ud) { c.p.push(...a, ...b, ...cc, ...a, ...cc, ...d); c.u.push(...ua, ...ub, ...uc, ...ua, ...uc, ...ud); }
function tri(c, a, b, cc, ua, ub, uc) { c.p.push(...a, ...b, ...cc); c.u.push(...ua, ...ub, ...uc); }
const BOX = []; // footprints for collision/avoid
function addBuilding(b) {
  if (b.w * b.d < 14 || b.w < 2.5 || b.d < 2.5 || b === SPECIAL.acc || b === SPECIAL.antigel || SKIPB.has(b)) return;
  const area = b.w * b.d, dF = Math.hypot(b.x - FORT[0], b.z - FORT[1]);
  const stone = dF < 260 || ['military', 'ruins'].includes(b.t);
  let fl = b.lv || (area > 900 ? 5 : area > 350 ? 4 : area > 120 ? 3 : 2);
  if (b === SPECIAL.alp) fl = 5; if (stone) fl = 1.2;
  const ca = Math.cos(b.a), sa = Math.sin(b.a), hw = b.w / 2, hd = b.d / 2;
  const corner = (u, v) => [b.x + u * ca - v * sa, b.z + u * sa + v * ca];
  const cs = [corner(-hw, -hd), corner(hw, -hd), corner(hw, hd), corner(-hw, hd)];
  const gs = cs.map(([x, z]) => H(x, z)); const g0 = Math.min(...gs), g1 = Math.max(...gs);
  const base = g0 - 3, eave = g0 + fl * 3 + (g1 - g0) * 0.6;
  const kind = b === SPECIAL.alp ? 'alp' : stone ? 'stone' : 'wall';
  const c = chunk(b.x, b.z, kind), rc = chunk(b.x, b.z, stone ? 'stone' : 'roof');
  const TU = kind === 'alp' ? 16 : kind === 'stone' ? 10 : 8, TV = kind === 'alp' ? 15 : kind === 'stone' ? 4 : 12;
  let per = 0;
  for (let k = 0; k < 4; k++) {
    const [x1, z1] = cs[k], [x2, z2] = cs[(k + 1) % 4], len = Math.hypot(x2 - x1, z2 - z1);
    const u1 = per / TU, u2 = (per + len) / TU; per += len;
    const vb = (base - g0) / TV, vt = (eave - g0) / TV;
    quad(c, [x1, base, z1], [x2, base, z2], [x2, eave, z2], [x1, eave, z1], [u1, -vb], [u2, -vb], [u2, -vt], [u1, -vt]);
  }
  BOX.push(b);
  if (stone) { quad(rc, [cs[0][0], eave, cs[0][1]], [cs[3][0], eave, cs[3][1]], [cs[2][0], eave, cs[2][1]], [cs[1][0], eave, cs[1][1]], [0, 0], [0, 1], [1, 1], [1, 0]); return; }
  // gable roof along the long side
  const long = b.w >= b.d, ov = 0.9, rise = (long ? hd : hw) * 0.5;
  const L2 = (long ? hw : hd) + ov, S2 = (long ? hd : hw) + ov;
  const P = (l, s, y) => { const [x, z] = long ? corner(l, s) : corner(s, l); return [x, y, z]; };
  const top = eave + rise;
  quad(rc, P(-L2, -S2, eave - 0.3), P(L2, -S2, eave - 0.3), P(L2, 0, top), P(-L2, 0, top), [0, 0], [1, 0], [1, 1], [0, 1]);
  quad(rc, P(L2, S2, eave - 0.3), P(-L2, S2, eave - 0.3), P(-L2, 0, top), P(L2, 0, top), [0, 0], [1, 0], [1, 1], [0, 1]);
  const vt = -(eave - g0) / TV, vr = -(top - g0) / TV, Lw = (long ? hw : hd) - 0.01, Sw = long ? hd : hw;
  tri(c, P(-Lw, Sw, eave), P(-Lw, -Sw, eave), P(-Lw, 0, top), [0, vt], [2 * Sw / TU, vt], [Sw / TU, vr]);
  tri(c, P(Lw, -Sw, eave), P(Lw, Sw, eave), P(Lw, 0, top), [0, vt], [2 * Sw / TU, vt], [Sw / TU, vr]);
}
// choose the front of the photo chalets: free space in front, then downhill
const SKIPB = new Set();
function frontOf(b, W, D, reach) {
  const [gx, gz] = gradH(b.x, b.z, 12), down = Math.atan2(-gx, -gz); let best = down, bs = 1e9;
  for (let k = 0; k < 8; k++) { const th = -b.a + k * Math.PI / 4, fx = Math.sin(th), fz = Math.cos(th);
    let obs = 0; for (const o of BLD) { if (o === b) continue; const dx = o.x - b.x, dz = o.z - b.z; if (Math.abs(dx) > 80 || Math.abs(dz) > 80) continue; const v = dx * fx + dz * fz, u = dx * fz - dz * fx, r = Math.max(o.w, o.d) / 2; if (v > D / 2 - r && v < D / 2 + reach + r && Math.abs(u) < W / 2 + 3 + r) obs += o.w * o.d; }
    const sc = obs + Math.abs(angD(th, down)) * 60; if (sc < bs) { bs = sc; best = th; } }
  const fx = Math.sin(best), fz = Math.cos(best);
  for (const o of BLD) { if (o === b) continue; const dx = o.x - b.x, dz = o.z - b.z, v = dx * fx + dz * fz, u = dx * fz - dz * fx, r = Math.min(o.w, o.d) / 2; if (v > -D / 2 - 2 - r && v < D / 2 + reach && Math.abs(u) < W / 2 + 2 + r) SKIPB.add(o); }
  return best;
}
if (SPECIAL.acc) SPECIAL.acc.th = frontOf(SPECIAL.acc, 14, 12, 14);
if (SPECIAL.antigel) SPECIAL.antigel.th = frontOf(SPECIAL.antigel, 22, 16, 13);
BLD.forEach(addBuilding);
// ---------------------------------------------------------------- photo-textured chalets: Antigel and Accroche-Cœur (photos by Laurent), Saint-Bernard
const PHOTO_MATS = [], FLOORS = [], SPOT = {};
function rtex(t, rx, ry) { const c = t.clone(); c.wrapS = c.wrapT = THREE.RepeatWrapping; c.repeat.set(rx, ry); c.needsUpdate = true; return c; }
function photoMat(t) { const m = new THREE.MeshStandardMaterial({ map: t, emissiveMap: t, emissive: 0xffd9a8, emissiveIntensity: 0, roughness: 0.85, side: THREE.DoubleSide }); PHOTO_MATS.push(m); return m; }
// pentagon front: BL, BR, right eave, ridge, left eave; uv given in texture pixels
function pentaGeo(W, y0, yE, yT, uvPx, tw, th) {
  const P = [[-W / 2, y0], [W / 2, y0], [W / 2, yE], [0, yT], [-W / 2, yE]], g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P.flatMap(([x, y]) => [x, y, 0]), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvPx.flatMap(([u, v]) => [u / tw, 1 - v / th]), 2));
  g.setIndex([0, 1, 2, 0, 2, 4, 4, 2, 3]); g.computeVertexNormals(); return g;
}
function snowRoof(grp, W, D, yE, rise, ov = 1.1) {
  const half = W / 2 + ov, ang = Math.atan2(rise, W / 2), L = half / Math.cos(ang);
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(L, 0.45, D + 2 * ov), matRoof);
    m.rotation.z = -s * ang; m.position.set(s * (L / 2) * Math.cos(ang) - s * 0.02, yE + rise - (L / 2) * Math.sin(ang) + 0.25, 0); grp.add(m);
    const e = new THREE.Mesh(new THREE.BoxGeometry(L, 0.22, D + 2 * ov + 0.05), new THREE.MeshStandardMaterial({ color: 0x5a3a20, roughness: 0.9 }));
    e.rotation.z = m.rotation.z; e.position.copy(m.position); e.position.y -= 0.3; grp.add(e);
  }
}
function placeChalet(b, W, D) {
  const th = b.th, fx = Math.sin(th), fz = Math.cos(th), rx = Math.cos(th), rz = -Math.sin(th);
  const gs = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => H(b.x + rx * u * W / 2 + fx * v * D / 2, b.z + rz * u * W / 2 + fz * v * D / 2));
  const y0 = Math.min(...gs), grp = new THREE.Group(); grp.position.set(b.x, y0, b.z); grp.rotation.y = th; scene.add(grp);
  BOX.push({ x: b.x, z: b.z, w: W, d: D, a: -th });
  const L = (u, v) => [b.x + rx * u + fx * v, b.z + rz * u + fz * v]; // local (right, front) -> world
  return { grp, th, y0, L, fx, fz, rx, rz };
}
function bodyBox(grp, W, D, yb, yt, sideMat, backMat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(W, yt - yb, D), [sideMat, sideMat, matRoof, matRoof, sideMat, backMat]);
  m.position.y = (yb + yt) / 2; grp.add(m); return m;
}
function gableBack(grp, W, D, yE, rise, mat) { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([-W / 2, yE, 0, W / 2, yE, 0, 0, yE + rise, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, W / 8, 0, W / 16, rise / 12], 2)); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.position.z = -D / 2; grp.add(m); }
const MAT = (c, r = 0.85, x = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...x });
function makeDog(c1, c2, s = 1, barrel = false) {
  const g = new THREE.Group(), m1 = MAT(c1, 0.95), m2 = MAT(c2, 0.95), dark = MAT(0x111111, 0.5);
  const bodyM = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.55, 4, 10), m1); bodyM.rotation.x = Math.PI / 2; bodyM.position.y = 0.58; g.add(bodyM);
  const chest = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), m2); chest.position.set(0, 0.55, 0.3); chest.scale.set(1, 1.1, 0.8); g.add(chest);
  const head = new THREE.Group(); head.position.set(0, 0.8, 0.45); g.add(head);
  const sk = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10), m1); head.add(sk);
  const blaze = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), m2); blaze.position.set(0, 0.04, 0.12); blaze.scale.set(0.6, 1.2, 0.6); head.add(blaze);
  const mu = new THREE.Mesh(new THREE.BoxGeometry(0.15, 0.12, 0.17), m2); mu.position.set(0, -0.05, 0.16); head.add(mu);
  const no = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 6), dark); no.position.set(0, -0.01, 0.255); head.add(no);
  for (const s2 of [-1, 1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 6), dark); e.position.set(s2 * 0.07, 0.05, 0.14); head.add(e);
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.17, 0.11), m1); ear.position.set(s2 * 0.16, -0.03, -0.01); ear.rotation.z = s2 * 0.2; head.add(ear); }
  const legsD = []; for (const [lx, lz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const l = new THREE.Group(); l.position.set(lx * 0.12, 0.5, lz * 0.27); const lm = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.055, 0.5, 6), m2); lm.position.y = -0.25; l.add(lm); g.add(l); legsD.push(l); }
  const tail = new THREE.Group(); tail.position.set(0, 0.66, -0.38); const tm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.06, 0.4, 6), m1); tm.position.y = -0.18; tail.add(tm); tail.rotation.x = 0.5; g.add(tail);
  if (barrel) { const br = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.2, 10), MAT(0x8b5a2b, 0.6)); br.rotation.z = Math.PI / 2; br.position.set(0, 0.55, 0.52); g.add(br); }
  g.scale.setScalar(s); return { g, head, tail, legs: legsD };
}
// --- Antigel: big chalet with photo front, red deer, terrace
if (SPECIAL.antigel) {
  const b = SPECIAL.antigel, W = 22, D = 16, yE = 7, rise = 6;
  const c = placeChalet(b, W, D), wood = MAT(0x6b4426, 0.9);
  bodyBox(c.grp, W, D, -4, yE, new THREE.MeshStandardMaterial({ map: rtex(facT, D / 8, yE / 12), emissiveMap: rtex(facE, D / 8, yE / 12), emissive: 0xffb46a, emissiveIntensity: 0, roughness: 0.85 }), MAT(0x6b4426));
  const fm = photoMat(T.antF); const front = new THREE.Mesh(pentaGeo(W, 0, yE, yE + rise, [[65, 666], [1024, 666], [1024, 248], [359, 9], [13, 451]], 1024, 672), fm); front.position.z = D / 2 + 0.05; c.grp.add(front);
  gableBack(c.grp, W, D, yE, rise, wood); snowRoof(c.grp, W, D, yE, rise);
  // terrace deck in front
  const TD = 11, deckY = 0.35, far = H(...c.L(0, D / 2 + TD)) - c.y0, drop = Math.max(0.6, deckY - far + 1);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(W + 2, drop, TD), MAT(0xb08458, 0.8)); deck.position.set(0, deckY - drop / 2, D / 2 + TD / 2); c.grp.add(deck);
  const rail = MAT(0x5a3a20); for (const sx of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1, TD), rail); r.position.set(sx * (W / 2 + 0.9), deckY + 0.5, D / 2 + TD / 2); c.grp.add(r); }
  { const r = new THREE.Mesh(new THREE.BoxGeometry(W + 2, 1, 0.12), rail); r.position.set(0, deckY + 0.5, D / 2 + TD); c.grp.add(r); }
  const red = MAT(0xc8202a, 0.7), tableM = MAT(0x7a5232, 0.7), seats = [];
  for (let i = 0; i < 6; i++) { const tx = -7.5 + (i % 3) * 7.5, tz = D / 2 + 3 + Math.floor(i / 3) * 4.8;
    const t = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.9), tableM); t.position.set(tx, deckY + 0.78, tz); c.grp.add(t);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.78, 0.1), tableM); leg.position.set(tx, deckY + 0.39, tz); c.grp.add(leg);
    for (const s of [-1, 1]) { const bn = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.08, 0.35), tableM); bn.position.set(tx, deckY + 0.45, tz + s * 0.8); c.grp.add(bn); }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.6), MAT(0xdddddd)); pole.position.set(tx, deckY + 1.3, tz); c.grp.add(pole);
    const um = new THREE.Mesh(new THREE.ConeGeometry(1.7, 0.6, 8, 1, true), red); um.material.side = THREE.DoubleSide; um.position.set(tx, deckY + 2.5, tz); c.grp.add(um);
    seats.push([tx, tz + 0.8]); }
  FLOORS.push({ x: b.x + c.fx * (D / 2 + TD / 2), z: b.z + c.fz * (D / 2 + TD / 2), a: -c.th, w: W + 2, d: TD, y: c.y0 + deckY });
  // cup and crêpe on the table where Claude sits
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.11, 10), MAT(0xffffff, 0.4)); cup.position.set(seats[1][0] + 0.3, deckY + 0.87, seats[1][1] - 0.55); c.grp.add(cup);
  const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 14), MAT(0xf3e3c0, 0.6)); plate.position.set(seats[1][0] - 0.2, deckY + 0.83, seats[1][1] - 0.55); c.grp.add(plate);
  // red deer statue on the left of the entrance
  const deer = new THREE.Group(), body2 = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.75, 1.7), red); body2.position.y = 1.55; deer.add(body2);
  const neck = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.95, 0.4), red); neck.position.set(0, 2.15, 0.75); neck.rotation.x = 0.45; deer.add(neck);
  const hd = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.36, 0.72), red); hd.position.set(0, 2.65, 1.12); deer.add(hd);
  for (const [lx, lz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const lg = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.2, 0.16), red); lg.position.set(lx * 0.24, 0.6, lz * 0.65); deer.add(lg); }
  for (const s of [-1, 1]) { const a1 = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 1.1, 5), red); a1.position.set(s * 0.32, 3.2, 0.95); a1.rotation.z = -s * 0.55; deer.add(a1);
    for (const k of [0.25, 0.55]) { const tine = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.035, 0.45, 5), red); tine.position.set(s * (0.25 + k * 0.5), 3 + k * 0.6, 1.15); tine.rotation.x = 0.7; deer.add(tine); } }
  deer.position.set(-W / 2 + 2.2, deckY, D / 2 + 1.6); deer.rotation.y = 0.5; deer.scale.setScalar(1.25); c.grp.add(deer);
  const seatW = c.L(seats[1][0], seats[1][1]);
  SPOT.ant = { door: c.L(2, D / 2 + 1.5), seat: [seatW[0], seatW[1], c.y0 + deckY, c.th + Math.PI], terrace: c.L(seats[1][0], D / 2 + TD + 3), x: b.x, z: b.z, th: c.th };
}
// --- Accroche-Cœur: stone base, wood upper floor, photo gable, portal with the sign, Saint-Bernard
let dogSB = null;
if (SPECIAL.acc) {
  const b = SPECIAL.acc, W = 14, D = 12, yS = 3.2, yE = 6.4, rise = 4.6;
  const c = placeChalet(b, W, D);
  bodyBox(c.grp, W, D, -4, yS, new THREE.MeshStandardMaterial({ map: rtex(T.accS, D / 8, 1), roughness: 0.95 }), new THREE.MeshStandardMaterial({ map: rtex(T.accS, W / 8, 1), roughness: 0.95 }));
  const fs = new THREE.Mesh(new THREE.PlaneGeometry(W, yS + 4), new THREE.MeshStandardMaterial({ map: rtex(T.accS, W / 8, (yS + 4) / 3.2), roughness: 0.95 })); fs.position.set(0, (yS - 4) / 2, D / 2 + 0.02); c.grp.add(fs);
  const wm = new THREE.MeshStandardMaterial({ map: rtex(T.accW, D / 4, (yE - yS) / 1.1), roughness: 0.9 });
  bodyBox(c.grp, W, D, yS, yE, wm, new THREE.MeshStandardMaterial({ map: rtex(T.accW, W / 4, (yE - yS) / 1.1), roughness: 0.9 }));
  const gm = photoMat(T.accG), front = new THREE.Mesh(pentaGeo(W, yS, yE, yE + rise, [[10, 251], [505, 251], [505, 161], [295, 10], [10, 128]], 512, 256), gm); front.position.z = D / 2 + 0.06; c.grp.add(front);
  gableBack(c.grp, W, D, yE, rise, MAT(0x6b4426)); snowRoof(c.grp, W, D, yE, rise, 1.2);
  // glowing door
  const door = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 2.3), new THREE.MeshStandardMaterial({ color: 0x5a3820, emissive: 0xffb060, emissiveIntensity: 0.25 })); door.position.set(1.5, 1.15, D / 2 + 0.07); c.grp.add(door); PHOTO_MATS.push(door.material);
  // wooden portal with the real sign, 9 m in front
  const pz = D / 2 + 9, py = H(...c.L(0, pz)) - c.y0, post = MAT(0x6a4527, 0.9);
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.3, 3.6, 0.3), post); p.position.set(s * 2.4, py + 1.6, pz); c.grp.add(p); }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.25, 0.35), post); beam.position.set(0, py + 3.35, pz); c.grp.add(beam);
  const roofP = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.2, 1.2), matRoof); roofP.position.set(0, py + 3.6, pz); c.grp.add(roofP);
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 1.05), photoMat(T.accSign)); sign.position.set(0, py + 2.75, pz + 0.2); c.grp.add(sign);
  const sb = sign.clone(); sb.rotation.y = Math.PI; sb.position.z = pz - 0.2; c.grp.add(sb);
  // Saint-Bernard
  dogSB = makeDog(0x8a4a1c, 0xf6f1ea, 1.55, true);
  const inBox = ([x, z]) => BOX.some(o => { const ca = Math.cos(o.a), sa = Math.sin(o.a), u = (x - o.x) * ca + (z - o.z) * sa, v = -(x - o.x) * sa + (z - o.z) * ca; return Math.abs(u) < o.w / 2 + 1.5 && Math.abs(v) < o.d / 2 + 1.5; });
  const dl = [[3.4, pz - 1.2], [-3.4, pz - 1.2], [3.6, pz + 1.2], [-3.6, pz + 1.2], [3.5, D / 2 + 3], [-3.5, D / 2 + 3]].map(([u, v]) => c.L(u, v)).find(p => !inBox(p)) || c.L(3.5, D / 2 + 3); dogSB.g.position.set(dl[0], H(...dl), dl[1]); dogSB.g.rotation.y = c.th + 0.6; scene.add(dogSB.g); dogSB.base = c.th + 0.6;
  SPOT.acc = { door: c.L(1.5, D / 2 + 1.2), portal: c.L(0, pz + 2.5), dog: dl, x: b.x, z: b.z, th: c.th };
}
function gY(x, z) { let y = Hs(x, z); for (const f of FLOORS) { const ca = Math.cos(f.a), sa = Math.sin(f.a), u = (x - f.x) * ca + (z - f.z) * sa, v = -(x - f.x) * sa + (z - f.z) * ca; if (Math.abs(u) < f.w / 2 && Math.abs(v) < f.d / 2) y = Math.max(y, f.y); } return y; }
{ // soft contact shadows around buildings, baked into the piste overlay
  const sc = document.createElement('canvas'); sc.width = sc.height = PS; const sx = sc.getContext('2d'); sx.fillStyle = 'rgba(20,24,40,0.4)';
  for (const b of BOX) { const [X, Y] = toP(b.x, b.z); sx.setTransform(Math.cos(b.a), Math.sin(b.a), -Math.sin(b.a), Math.cos(b.a), X, Y); sx.fillRect(-(b.w / 2 + 1.5) * mPx, -(b.d / 2 + 1.5) * mPx, (b.w + 3) * mPx, (b.d + 3) * mPx); }
  pcx.save(); pcx.filter = 'blur(3px)'; pcx.drawImage(sc, 0, 0); pcx.restore(); T_P.needsUpdate = true;
}
const MATS = { wall: matWall, alp: matAlp, stone: matStone, roof: matRoof };
for (const [k, c] of bchunks) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(c.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(c.u, 2)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, MATS[k.split(',')[2]]); scene.add(m);
}

// ---------------------------------------------------------------- fort de la Redoute Ruinée (stone enclosure + arched gate)
{
  const ang = Math.atan2(-0.17, -1), ca = Math.cos(ang), sa = Math.sin(ang);
  const P = (u, v) => [FORT[0] + u * ca - v * sa, FORT[1] + u * sa + v * ca];
  const poly = [[-72, -10], [-42, -26], [44, -24], [72, -6], [56, 22], [6, 26], [-6, 26], [-52, 24]].map(([u, v]) => P(u, v));
  const c = { p: [], u: [] }; let per = 0;
  for (let k = 0; k < poly.length; k++) {
    if (k === 5) { per += 12; continue; } // gate gap
    const [x1, z1] = poly[k], [x2, z2] = poly[(k + 1) % poly.length], len = Math.hypot(x2 - x1, z2 - z1);
    const nx = -(z2 - z1) / len * 1.5, nz = (x2 - x1) / len * 1.5; // thickness
    const h1 = H(x1, z1), h2 = H(x2, z2);
    for (const s of [1, -1]) {
      const a = [x1 + nx * s, h1 - 2, z1 + nz * s], b = [x2 + nx * s, h2 - 2, z2 + nz * s], cc = [x2 + nx * s, h2 + 5.5, z2 + nz * s], d = [x1 + nx * s, h1 + 5.5, z1 + nz * s];
      s > 0 ? quad(c, a, b, cc, d, [per / 10, 1.9], [(per + len) / 10, 1.9], [(per + len) / 10, 0], [per / 10, 0]) : quad(c, b, a, d, cc, [per / 10, 1.9], [(per + len) / 10, 1.9], [(per + len) / 10, 0], [per / 10, 0]);
    }
    quad(c, [x1 + nx, h1 + 5.5, z1 + nz], [x2 + nx, h2 + 5.5, z2 + nz], [x2 - nx, h2 + 5.5, z2 - nz], [x1 - nx, h1 + 5.5, z1 - nz], [0, 0], [1, 0], [1, .3], [0, .3]);
    per += len;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(c.p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(c.u, 2)); g.computeVertexNormals();
  scene.add(new THREE.Mesh(g, matStone));
  // gate: two pillars and an arch, facing the resort
  const [gx, gz] = P(0, 26), gy = H(gx, gz), gm = new THREE.MeshStandardMaterial({ map: T.fs, roughness: 0.9 });
  const gate = new THREE.Group(); gate.position.set(gx, gy, gz); gate.rotation.y = -ang;
  for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.BoxGeometry(2.4, 7, 3.2), gm); p.position.set(s * 3.6, 2.5, 0); gate.add(p); }
  const arch = new THREE.Mesh(new THREE.TorusGeometry(3.6, 1.2, 8, 20, Math.PI), gm); arch.position.y = 5.6; arch.scale.z = 1.4; gate.add(arch);
  const top = new THREE.Mesh(new THREE.BoxGeometry(9.6, 1.6, 3.2), gm); top.position.y = 9.6; gate.add(top);
  scene.add(gate);
}

// ---------------------------------------------------------------- lifts
const LIFTS = [];
const LS = { chair_lift: [12, 5, 22], gondola: [18, 6, 45], drag_lift: [6, 3, 30], platter: [6, 3, 30], 't-bar': [6, 3, 30], rope_tow: [3, 2.5, 20], mixed_lift: [15, 6, 30] };
const towerG = new THREE.CylinderGeometry(0.35, 0.5, 1, 6); towerG.translate(0, 0.5, 0);
const towerM = [], carrierM = { chair: [], cabin: [], tbar: [] };
const cableP = [];
for (const [type, name, g] of OSM.lift) {
  if (!LS[type]) continue;
  let pts = decodeLine(g); if (pts.length < 2) continue;
  if (H(...pts[0]) > H(...pts[pts.length - 1])) pts.reverse();
  const [th, spd, sp] = LS[type];
  // towers: OSM intermediate nodes, or every 140 m
  let tw = [pts[0]];
  for (let i = 1; i < pts.length; i++) { const [a, b] = [pts[i - 1], pts[i]], d = Math.hypot(b[0] - a[0], b[1] - a[1]); if (pts.length === 2 || d > 300) { const n = Math.floor(d / 140); for (let k = 1; k < n; k++) tw.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); } tw.push(b); }
  let hs = tw.map(([x, z], i) => H(x, z) + (i === 0 || i === tw.length - 1 ? 5 : th));
  for (let it = 0; it < 3; it++) for (let i = 1; i < tw.length; i++) { for (let k = 1; k < 8; k++) { const t = k / 8, x = lerp(tw[i - 1][0], tw[i][0], t), z = lerp(tw[i - 1][1], tw[i][1], t), cy = lerp(hs[i - 1], hs[i], t), need = H(x, z) + th * 0.6 - cy; if (need > 0) { if (i - 1 > 0) hs[i - 1] += need; if (i < tw.length - 1) hs[i] += need; } } }
  const path = tw.map(([x, z], i) => new THREE.Vector3(x, hs[i], z));
  for (let i = 1; i < path.length - 1; i++) towerM.push([path[i].x, H(path[i].x, path[i].z) - 1, path[i].z, path[i].y - H(path[i].x, path[i].z) + 1.5]);
  const cum = [0]; for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]));
  const lift = { type, name, path, cum, len: cum[cum.length - 1], spd, sp, kind: type === 'gondola' ? 'cabin' : type === 'chair_lift' || type === 'mixed_lift' ? 'chair' : 'tbar' };
  if (lift.len < 40) continue;
  LIFTS.push(lift);
  for (let i = 0; i < path.length - 1; i++) for (const o of [-2.2, 2.2]) { const a = off(lift, i, o), b = off(lift, i + 1, o); cableP.push(a.x, a.y, a.z, b.x, b.y, b.z); }
}
function off(l, i, o) { const p = l.path, a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)], dx = b.x - a.x, dz = b.z - a.z, n = Math.hypot(dx, dz) || 1; return new THREE.Vector3(p[i].x - dz / n * o, p[i].y, p[i].z + dx / n * o); }
function liftAt(l, s, o) {
  s = clamp(s, 0, l.len); let i = 1; while (i < l.cum.length - 1 && l.cum[i] < s) i++;
  const t = (s - l.cum[i - 1]) / (l.cum[i] - l.cum[i - 1] || 1), a = l.path[i - 1], b = l.path[i], dx = b.x - a.x, dz = b.z - a.z, n = Math.hypot(dx, dz) || 1;
  return [lerp(a.x, b.x, t) - dz / n * o, lerp(a.y, b.y, t), lerp(a.z, b.z, t) + dx / n * o, Math.atan2(dx, dz)];
}
{
  const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(cableP, 3));
  scene.add(new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0x222222 })));
  const im = new THREE.InstancedMesh(towerG, new THREE.MeshStandardMaterial({ color: 0x8a9099, metalness: 0.5, roughness: 0.5 }), towerM.length), m4 = new THREE.Matrix4();
  towerM.forEach(([x, y, z, h], i) => { m4.makeScale(1, h, 1).setPosition(x, y, z); im.setMatrixAt(i, m4); }); scene.add(im);
  // stations
  const sg = new THREE.BoxGeometry(10, 7, 16), sm = new THREE.MeshStandardMaterial({ color: 0x5a6470, roughness: 0.7 });
  const st = new THREE.InstancedMesh(sg, sm, LIFTS.length * 2); let k = 0;
  for (const l of LIFTS) for (const p of [l.path[0], l.path[l.path.length - 1]]) { const [x, , z, r] = liftAt(l, p === l.path[0] ? 0 : l.len, 0); const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), r); m4.compose(new THREE.Vector3(x, H(x, z) + 1.5, z), q, new THREE.Vector3(l.kind === 'tbar' ? 0.4 : 1, l.kind === 'tbar' ? 0.5 : 1, l.kind === 'tbar' ? 0.4 : 1)); st.setMatrixAt(k++, m4); }
  scene.add(st);
}
// carriers
const carrierGeo = {
  chair: (() => { const g = new THREE.BoxGeometry(2.6, 0.25, 0.8); g.translate(0, -2.6, 0); const b = new THREE.BoxGeometry(2.6, 0.9, 0.15); b.translate(0, -2.1, -0.35); const r = new THREE.CylinderGeometry(0.05, 0.05, 2.2); r.translate(0, -1.1, 0); return mergeG([g, b, r]); })(),
  cabin: (() => { const g = new THREE.BoxGeometry(2, 2.2, 2); g.translate(0, -3.6, 0); const r = new THREE.CylinderGeometry(0.06, 0.06, 2.4); r.translate(0, -1.2, 0); return mergeG([g, r]); })(),
  tbar: (() => { const r = new THREE.CylinderGeometry(0.04, 0.04, 4); r.translate(0, -2, 0); const t = new THREE.BoxGeometry(1, 0.1, 0.1); t.translate(0, -4, 0); return mergeG([r, t]); })(),
};
function mergeG(gs) {
  let n = 0; for (const g of gs) n += (g.index ? g.index.count : g.attributes.position.count);
  const p = new Float32Array(n * 3), nr = new Float32Array(n * 3); let o = 0;
  for (let g of gs) { g = g.index ? g.toNonIndexed() : g; p.set(g.attributes.position.array, o * 3); nr.set(g.attributes.normal.array, o * 3); o += g.attributes.position.count; }
  const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.BufferAttribute(p, 3)); r.setAttribute('normal', new THREE.BufferAttribute(nr, 3)); return r;
}
const carriers = {};
for (const kind of ['chair', 'cabin', 'tbar']) {
  const ls = LIFTS.filter(l => l.kind === kind); let n = 0; for (const l of ls) n += Math.floor(l.len / l.sp) * (kind === 'tbar' ? 1 : 2);
  const im = new THREE.InstancedMesh(carrierGeo[kind], new THREE.MeshStandardMaterial({ color: kind === 'cabin' ? 0xd8213a : 0x30343a, roughness: 0.6 }), Math.max(1, n));
  im.frustumCulled = false; scene.add(im); carriers[kind] = { im, ls };
}
// the chair (or cabin) the player rides in, in detail
const rideG = { chair: new THREE.Group(), cabin: new THREE.Group(), tbar: new THREE.Group() };
{ const steel = MAT(0x9aa0a8, 0.4, { metalness: 0.7 }), seatM = MAT(0x1d3f8a, 0.6), dark = MAT(0x2a2d33, 0.6), red = MAT(0xd8213a, 0.5), glass = MAT(0x9fc4e8, 0.1, { transparent: true, opacity: 0.35, metalness: 0.3 });
  const c = rideG.chair, add = (g, m, x, y, z, rx = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.rotation.x = rx; c.add(o); return o; };
  add(new THREE.BoxGeometry(0.5, 0.35, 0.3), steel, 0, 0, 0);
  add(new THREE.CylinderGeometry(0.06, 0.06, 2.0), steel, 0, -1.1, -0.45, -0.2);
  add(new THREE.BoxGeometry(2.7, 0.08, 0.1), steel, 0, -2.1, -0.62);
  add(new THREE.BoxGeometry(2.6, 0.14, 0.68), seatM, 0, -2.52, 0);
  add(new THREE.BoxGeometry(2.6, 0.75, 0.1), seatM, 0, -2.05, -0.38, -0.18);
  for (const sx of [-1.33, 1.33]) { add(new THREE.BoxGeometry(0.06, 0.06, 0.75), steel, sx, -2.2, 0); add(new THREE.BoxGeometry(0.06, 0.4, 0.06), steel, sx, -2.38, 0.35); }
  add(new THREE.BoxGeometry(2.7, 0.05, 0.05), steel, 0, -1.75, 0.55); // safety bar, lowered
  for (const sx of [-1.3, 1.3]) add(new THREE.BoxGeometry(0.05, 0.05, 0.95), steel, sx, -1.75, 0.08);
  add(new THREE.BoxGeometry(0.05, 1.15, 0.05), steel, 0, -2.35, 0.55);
  add(new THREE.BoxGeometry(1.4, 0.04, 0.32), dark, 0, -2.95, 0.62); // footrest
  const k = rideG.cabin, ka = (g, m, x, y, z) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); k.add(o); };
  ka(new THREE.CylinderGeometry(0.06, 0.06, 2.4), steel, 0, -1.2, 0); ka(new THREE.BoxGeometry(2.1, 0.15, 2.1), red, 0, -2.45, 0); ka(new THREE.BoxGeometry(2.1, 0.12, 2.1), red, 0, -4.75, 0);
  for (const [x, z, w, d] of [[0, 1.02, 2.1, 0.05], [0, -1.02, 2.1, 0.05], [1.02, 0, 0.05, 2.1], [-1.02, 0, 0.05, 2.1]]) { ka(new THREE.BoxGeometry(w, 1.1, d), glass, x, -3.2, z); ka(new THREE.BoxGeometry(w, 1, d), red, x, -4.2, z); }
  const t = rideG.tbar; const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 3.2), steel); tr.position.y = -1.6; t.add(tr); const tt = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.08, 0.08), dark); tt.position.y = -3.25; t.add(tt);
  for (const g of Object.values(rideG)) { g.visible = false; scene.add(g); } }
const RIDEK = [1, 5, 20];
function setRideK(k) { S.rideK = k; $('rbar').innerHTML = '<span>Remontée</span>' + RIDEK.map(v => `<button data-k="${v}" class="${v === k ? 'on' : ''}">${v === 1 ? '×1' : '⏩ ×' + v}</button>`).join(''); }
function placeRide() {
  const showR = !!S.ride && !M.active; if (showR !== placeRide.v) { placeRide.v = showR; $('rbar').style.display = showR ? 'flex' : 'none'; if (showR) setRideK(S.rideK || 1); }
  for (const [k, g] of Object.entries(rideG)) { const on = !!(S.ride && S.cab && S.ride.l.kind === k); g.visible = on; if (on) { g.position.set(S.cab[0], S.cab[1], S.cab[2]); g.rotation.y = S.cab[3]; } }
}
function updateCarriers(t) {
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  for (const kind in carriers) { const { im, ls } = carriers[kind]; let k = 0;
    for (const l of ls) { const n = Math.floor(l.len / l.sp);
      for (let i = 0; i < n; i++) { const s = (t * l.spd + i * l.sp) % l.len;
        for (const dir of kind === 'tbar' ? [1] : [1, -1]) { const [x, y, z, r] = liftAt(l, dir > 0 ? s : l.len - s, dir > 0 ? 2.2 : -2.2); q.setFromAxisAngle(up, r + (dir < 0 ? Math.PI : 0)); m4.compose(v.set(x, y, z), q, one); im.setMatrixAt(k++, m4); } } }
    im.count = k; im.instanceMatrix.needsUpdate = true; }
}

// ---------------------------------------------------------------- piste poles (jalons)
{
  const pg = new THREE.CylinderGeometry(0.06, 0.06, 1.8, 5); pg.translate(0, 0.9, 0);
  const pos = [], col = [];
  for (const p of PISTES) {
    if (p.type !== 'downhill' || !p.diff || p.diff === 'freeride') continue;
    const c = new THREE.Color(PC[p.diff]);
    const pts = p.pts; let acc = 0;
    for (let i = 1; i < pts.length; i++) {
      const [x1, z1] = pts[i - 1], [x2, z2] = pts[i], d = Math.hypot(x2 - x1, z2 - z1); if (!d) continue;
      for (let s = (50 - acc) % 50; s < d; s += 50) { const t = s / d, x = lerp(x1, x2, t), z = lerp(z1, z2, t), nx = -(z2 - z1) / d, nz = (x2 - x1) / d;
        for (const o of p.area ? [0] : [-15, 15]) { const X = x + nx * o, Z = z + nz * o; pos.push([X, H(X, Z) - 0.2, Z]); col.push(c); } }
      acc = (acc + d) % 50;
    }
  }
  const im = new THREE.InstancedMesh(pg, new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), pos.length), m4 = new THREE.Matrix4();
  pos.forEach(([x, y, z], i) => { im.setMatrixAt(i, m4.makeTranslation(x, y, z)); im.setColorAt(i, col[i]); });
  scene.add(im); window.__poles = im;
}

// ---------------------------------------------------------------- trees and rocks around the player
function treeGeo(winter) {
  const parts = [], cols = [];
  const trunk = new THREE.CylinderGeometry(0.15, 0.25, 2, 5); trunk.translate(0, 1, 0); parts.push([trunk, new THREE.Color(0x4a3020)]);
  [[2.6, 4.5, 3.6], [2.0, 3.8, 6.2], [1.3, 3.2, 8.6]].forEach(([r, h, y]) => { const c = new THREE.ConeGeometry(r, h, 7); c.translate(0, y, 0); parts.push([c, null]); });
  const g = mergeG(parts.map(p => p[0])); const n = g.attributes.normal.array, p = g.attributes.position.array, ca = new Float32Array(p.length);
  let o = 0; const green = new THREE.Color(winter ? 0x1d3a26 : 0x24462a), snow = new THREE.Color(0xe8eef8);
  parts.forEach(([pg, c]) => { const cnt = (pg.index ? pg.index.count : pg.attributes.position.count); for (let i = 0; i < cnt; i++, o++) { let cc = c ? c.clone() : green.clone(); if (!c && winter) cc.lerp(snow, ss(0.25, 0.65, n[o * 3 + 1]) * 0.85); ca.set([cc.r, cc.g, cc.b], o * 3); } });
  g.setAttribute('color', new THREE.BufferAttribute(ca, 3)); return g;
}
const TG = { w: treeGeo(true), s: treeGeo(false) };
const MAXT = 26000;
const trees = new THREE.InstancedMesh(TG.w, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), MAXT); trees.frustumCulled = false; scene.add(trees);
const rockG = new THREE.DodecahedronGeometry(1, 0);
const rocks = new THREE.InstancedMesh(rockG, new THREE.MeshStandardMaterial({ color: 0x6d6a66, roughness: 1, flatShading: true }), 5000); rocks.frustumCulled = false; scene.add(rocks);
const bgrid = new Set(); for (const b of BOX) { const r = Math.max(b.w, b.d) / 2 + 4; for (let x = b.x - r; x <= b.x + r; x += 8) for (let z = b.z - r; z <= b.z + r; z += 8) bgrid.add(`${Math.round(x / 8)},${Math.round(z / 8)}`); }
let vegC = [1e9, 1e9];
function hash(x, z) { let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function updateVeg(px, pz, force) {
  const sx = Math.round(px / 300) * 300, sz = Math.round(pz / 300) * 300;
  if (!force && sx === vegC[0] && sz === vegC[1]) return; vegC = [sx, sz];
  const R = 1500, st = 7, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
  let n = 0, nr = 0;
  for (let gx = Math.floor((sx - R) / st); gx < (sx + R) / st && n < MAXT; gx++) for (let gz = Math.floor((sz - R) / st); gz < (sz + R) / st && n < MAXT; gz++) {
    const x = gx * st + hash(gx, gz) * st, z = gz * st + hash(gz, gx) * st; const d2 = (x - sx) ** 2 + (z - sz) ** 2; if (d2 > R * R) continue;
    const f = mask(x, z, 1), y = H(x, z);
    if (f > 0.15 && y < 2350 && hash(gx * 7, gz * 3) < f * 0.62 && onPiste(x, z) < 0.3 && !bgrid.has(`${Math.round(x / 8)},${Math.round(z / 8)}`)) {
      const s = 0.8 + hash(gx * 3, gz * 5) * 0.9; q.setFromAxisAngle(up, hash(gx, gz * 9) * 6.28); m4.compose(v.set(x, y - 0.3, z), q, sc.set(s, s * (0.9 + hash(gz, gx * 2) * 0.4), s)); trees.setMatrixAt(n++, m4);
    } else if (nr < 5000 && hash(gx * 11, gz * 13) < 0.05) {
      const [dx, dz] = gradH(x, z); const sl = Math.hypot(dx, dz);
      if (sl > 0.65 && mask(x, z, 0) < 0.9 || sl > 0.9) { const s = 0.7 + hash(gx * 5, gz) * 2.6; q.setFromAxisAngle(up, hash(gx, gz) * 6); m4.compose(v.set(x, y - s * 0.35, z), q, sc.set(s * 1.3, s, s)); rocks.setMatrixAt(nr++, m4); }
    }
  }
  trees.count = n; rocks.count = nr; trees.instanceMatrix.needsUpdate = rocks.instanceMatrix.needsUpdate = true;
}

// ---------------------------------------------------------------- player
const player = new THREE.Group(); scene.add(player);
const PM = { jacket: new THREE.MeshStandardMaterial({ color: 0xe8336e, roughness: 0.6 }), pants: new THREE.MeshStandardMaterial({ color: 0x23233a, roughness: 0.8 }), skin: new THREE.MeshStandardMaterial({ color: 0xf0c8a8 }), ski: new THREE.MeshStandardMaterial({ color: 0x1fb7d4, roughness: 0.3 }), hat: new THREE.MeshStandardMaterial({ color: 0xffffff }) };
const body = new THREE.Group(); player.add(body);
PM.glove = new THREE.MeshStandardMaterial({ color: 0x15151c, roughness: 0.7 }); PM.boot = new THREE.MeshStandardMaterial({ color: 0x2b6fd6, roughness: 0.35 }); PM.goggle = new THREE.MeshStandardMaterial({ color: 0xff8a2a, roughness: 0.15, metalness: 0.6 }); PM.pole = new THREE.MeshStandardMaterial({ color: 0xc8ccd4, metalness: 0.7, roughness: 0.3 });
const cap = (r, l, m, y = 0) => { const g = new THREE.CapsuleGeometry(r, l, 4, 12); g.translate(0, y, 0); return new THREE.Mesh(g, m); };
const R = {}; // rig joints
R.pelvis = new THREE.Group(); body.add(R.pelvis);
{ const h = cap(0.11, 0.16, PM.pants); h.rotation.z = Math.PI / 2; h.scale.set(1, 1, 0.85); R.pelvis.add(h); }
R.spine = new THREE.Group(); R.pelvis.add(R.spine);
{ const belly = cap(0.15, 0.12, PM.jacket, 0.14); belly.scale.set(1.15, 1, 0.85); R.spine.add(belly);
  const chest = cap(0.19, 0.2, PM.jacket, 0.36); chest.scale.set(1.18, 1, 0.82); R.spine.add(chest);
  const hem = new THREE.Mesh(new THREE.CylinderGeometry(0.19, 0.2, 0.14, 14), PM.jacket); hem.scale.z = 0.8; hem.position.y = 0.02; R.spine.add(hem);
  const zip = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.4, 0.02), PM.glove); zip.position.set(0, 0.3, 0.165); R.spine.add(zip);
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.08, 12), PM.jacket); collar.position.y = 0.6; R.spine.add(collar); }
R.neck = new THREE.Group(); R.neck.position.y = 0.62; R.spine.add(R.neck);
{ const hd = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), PM.skin); hd.scale.set(0.95, 1.08, 1); hd.position.y = 0.13; R.neck.add(hd);
  const helm = new THREE.Mesh(new THREE.SphereGeometry(0.128, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.56), PM.hat); helm.position.y = 0.15; helm.rotation.x = -0.15; R.neck.add(helm);
  const gog = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.032, 6, 18, Math.PI * 0.9), PM.goggle); gog.rotation.set(0, 0, Math.PI * 0.05); gog.position.set(0, 0.15, 0.02); gog.rotation.y = 0; gog.scale.set(1, 0.55, 1.1); gog.rotateX(Math.PI / 2); gog.rotateZ(Math.PI * 0.05 + Math.PI); R.neck.add(gog);
  const lens = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.06, 0.03), PM.goggle); lens.position.set(0, 0.16, 0.1); R.neck.add(lens); }
R.arms = []; R.polesG = [];
for (const s of [-1, 1]) {
  const sh = new THREE.Group(); sh.position.set(s * 0.25, 0.5, 0); R.spine.add(sh);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), PM.jacket); sh.add(ball);
  sh.add(cap(0.062, 0.2, PM.jacket, -0.14));
  const el = new THREE.Group(); el.position.y = -0.29; sh.add(el);
  el.add(cap(0.055, 0.18, PM.jacket, -0.12));
  const hand = new THREE.Group(); hand.position.y = -0.27; el.add(hand);
  const glove = new THREE.Mesh(new THREE.SphereGeometry(0.06, 10, 8), PM.glove); glove.scale.set(0.9, 1.1, 1.2); hand.add(glove);
  const pole = new THREE.Group(); hand.add(pole);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.009, 1.2, 6), PM.pole); shaft.position.y = -0.55; pole.add(shaft);
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.018, 0.14, 8), PM.glove); grip.position.y = 0.02; pole.add(grip);
  const basket = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.008, 4, 12), PM.glove); basket.rotation.x = Math.PI / 2; basket.position.y = -1.08; pole.add(basket);
  R.arms.push({ sh, el, hand, pole, s }); R.polesG.push(pole);
}
R.legs = [];
for (const s of [-1, 1]) {
  const hip = new THREE.Group(); body.add(hip);
  hip.add(cap(0.085, 0.27, PM.pants, -0.2));
  const kn = new THREE.Group(); kn.position.y = -0.45; hip.add(kn);
  const kneeB = new THREE.Mesh(new THREE.SphereGeometry(0.075, 10, 8), PM.pants); kn.add(kneeB);
  kn.add(cap(0.072, 0.26, PM.pants, -0.19));
  const ft = new THREE.Group(); ft.position.y = -0.43; kn.add(ft);
  const boot = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.3), PM.boot); boot.position.set(0, -0.0, 0.03); ft.add(boot);
  const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.08, 0.12, 10), PM.boot); cuff.position.y = 0.1; ft.add(cuff);
  R.legs.push({ hip, kn, ft, s });
}
const legs = R.legs; // kept for older code paths
const poles = { set visible(v) { for (const p of R.polesG) p.visible = v; } };
const LEGL = 0.88, FOOT = 0.1;
// leg pose: hip height above ground, forward offset of the foot, extra hip pitch
function legIK(L, hipY, footZ = 0, spread = 0.11, lift = 0) {
  L.hip.position.set(L.s * spread, hipY, 0);
  const dy = hipY - FOOT - lift, d = clamp(Math.hypot(dy, footZ), 0.2, LEGL * 0.999);
  const bend = Math.acos(d / LEGL), dir = Math.atan2(footZ, dy);
  L.hip.rotation.x = -(bend) - dir; L.kn.rotation.x = 2 * bend; L.ft.rotation.x = -bend + dir;
}
function armPose(A, shX, shZ, elX, poleX) { A.sh.rotation.set(shX, 0, A.s * shZ); A.el.rotation.x = elX; A.pole.rotation.x = poleX; }
const skiMeshes = R.legs.map(L => { const g = new THREE.Group(); const k = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 1.7), PM.ski); k.position.set(0, -0.085, 0.08); g.add(k); const tip = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.14), PM.ski); tip.position.set(0, -0.06, 0.96); tip.rotation.x = -0.45; g.add(tip); const bind = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.04, 0.36), PM.glove); bind.position.set(0, -0.06, 0.03); g.add(bind); L.ft.add(g); return g; });
const skis = { rotation: { set() {} }, position: {}, set visible(v) { for (const g of skiMeshes) g.visible = v; } };
const shoes = new THREE.Group(); for (const sx of [-1, 1]) { const k = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.04, 10), PM.pants); k.scale.z = 1.9; k.position.set(sx * 0.16, 0.03, 0.05); shoes.add(k); } player.add(shoes);
const blob = new THREE.Mesh(new THREE.CircleGeometry(0.9, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4 })); blob.rotation.x = -Math.PI / 2; scene.add(blob);

const S = { x: -1650, z: 4330, y: 0, vx: 0, vz: 0, vy: 0, head: Math.PI, ski: false, air: false, ride: null, drone: false, walkT: 0, speed: 0, vyg: 0, steer: 0, roll: 0, sit: false };
const START = [-1650, 4330];
const M = { legs: [], i: 0, s: 0, speed: 4, active: false, cine: true, cineDist: 24, label: '', t: 0, v: 0 };
const cam = { yaw: Math.PI * 0.85, pitch: 0.28, dist: 11, lastDrag: -10, pos: new THREE.Vector3() };
const keys = new Set();
const isTyping = e => /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && e.target.type !== 'range';
addEventListener('keydown', e => {
  if (isTyping(e)) return;
  keys.add(e.code);
  const k = e.key.toLowerCase();
  if (/^(Key[WASDZQ]|Arrow)/.test(e.code)) { if (M.active) stopMission('Vous reprenez la main'); S.sit = false; closeInside(); }
  if (e.key === 'Enter') { openP('menu'); setTimeout(() => $('cmd').focus(), 30); e.preventDefault(); return; }
  if (k === 'k') toggleSki(); else if (k === 'e') { const d = nearDoor(); if (d) enterInside(d); else takeLift(); } else if (k === 'm') toggleMap(); else if (k === 'g') openP('menu'); else if (k === 'h' || k === '?') openP('help');
  else if (k === 'p') togglePist(); else if (k === 't') cycleSpeed(); else if (k === 'b') toggleSeason(); else if (k === 'f') toggleDrone();
  else if (k === 'escape') { for (const id of ['menu', 'help', 'credits', 'big']) $(id).style.display = 'none'; $('map').style.display = 'none'; }
  if (e.code === 'Space' && !S.air && !S.ride && !S.drone && !S.crash) { startAir(S.ski ? 5.6 : 3.6); }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => keys.delete(e.code));
addEventListener('blur', () => keys.clear());
let drag = null;
canvas.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY, id: e.pointerId }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', e => { if (!drag || e.pointerId !== drag.id) return; cam.yaw -= (e.clientX - drag.x) * 0.005; cam.pitch = clamp(cam.pitch + (e.clientY - drag.y) * 0.004, -0.25, 1.45); drag.x = e.clientX; drag.y = e.clientY; cam.lastDrag = now; });
canvas.addEventListener('pointerup', () => drag = null);
canvas.addEventListener('wheel', e => { cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.001), 3, S.drone ? 400 : 120); e.preventDefault(); }, { passive: false });
// touch joystick
const joy = { x: 0, y: 0 };
{ const j = $('joy'), k = j.firstElementChild; let id = null;
  const mv = e => { const r = j.getBoundingClientRect(); let x = (e.clientX - r.left - 60) / 50, y = (e.clientY - r.top - 60) / 50; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } joy.x = x; joy.y = y; k.style.transform = `translate(${x * 40}px,${y * 40}px)`; };
  j.addEventListener('pointerdown', e => { id = e.pointerId; j.setPointerCapture(id); mv(e); });
  j.addEventListener('pointermove', e => { if (e.pointerId === id) mv(e); });
  j.addEventListener('pointerup', () => { id = null; joy.x = joy.y = 0; k.style.transform = ''; });
  $('tJump').addEventListener('pointerdown', () => { if (!S.air && !S.ride && !S.crash) startAir(S.ski ? 5.6 : 3.6); else if (S.air) S.tgrab = true; }); $('tJump').addEventListener('pointerup', () => S.tgrab = false); $('tE').onclick = () => takeLift(); $('tK').onclick = () => toggleSki(); }

function toast(t) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(() => el.style.display = 'none', 1800); }
function togglePist() { SHOW.pist = !SHOW.pist; applyShow(); toast(SHOW.pist ? 'Pistes colorées' : 'Neige naturelle'); }
function toggleSki() { if (S.ride) return; S.ski = !S.ski; $('bMode').textContent = S.ski ? 'À pied' : 'Skis'; toast(S.ski ? 'Skis aux pieds' : 'À pied'); if (S.ski) { S.vx = S.vz = 0; } }
function toggleDrone() { S.drone = !S.drone; if (S.drone) { cam.free = camera.position.clone(); toast('Vue drone : ZQSD + R/C'); } else { toast('Retour au personnage'); } }
function takeLift() {
  if (S.ride) return;
  let best = null, bd = 45;
  for (const l of LIFTS) { const p = l.path[0], d = Math.hypot(p.x - S.x, p.z - S.z); if (d < bd) { bd = d; best = l; } }
  if (!best) { const n = LIFTS.reduce((m, l) => { const d = Math.hypot(l.path[0].x - S.x, l.path[0].z - S.z); return d < m[0] ? [d, l] : m; }, [1e9, null]); toast(n[1] ? `Départ le plus proche : ${n[1].name || 'remontée'} à ${Math.round(n[0])} m` : 'Aucune remontée'); return; }
  S.ride = { l: best, s: 0 }; S.ski = true; $('bMode').textContent = 'À pied'; toast(`${liftLabel(best)} : en route !`);
}
const liftLabel = l => `${{ chair_lift: 'Télésiège', gondola: 'Télécabine', drag_lift: 'Téléski', platter: 'Téléski', 't-bar': 'Téléski', rope_tow: 'Fil neige', mixed_lift: 'Télémix' }[l.type] || 'Remontée'} ${l.name || ''}`.trim();
function teleport(x, z, msg) { setTimeout(() => { curCard = curFact = -2; updateCards(); }, 50); S.x = x; S.z = z; S.y = H(x, z); S.vx = S.vz = S.vy = 0; S.ride = null; S.air = false; updateDetail(x, z, true); updateVeg(x, z, true); if (msg) toast(msg); }

const Hs = (x, z) => (H(x, z) * 2 + H(x + 2.5, z) + H(x - 2.5, z) + H(x, z + 2.5) + H(x, z - 2.5)) / 6;
const Hb = (x, z) => { let h = 0; for (const [a, b, w] of HBK) h += H(x + a, z + b) * w; return h; };
const HBK = (() => { const k = []; let t = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const w = (2 - Math.abs(i)) * (2 - Math.abs(j)); k.push([i * 3, j * 3, w]); t += w; } return k.map(([a, b, w]) => [a, b, w / t]); })();
function startAir(vy) { S.air = true; S.vy = vy; S.airT = 0; S.spin = 0; S.flip = 0; S.grab = false; S.grabT = 0; }
let score = 0;
function landTricks() {
  const tw = Math.PI * 2, sp = S.spin, fl = S.flip, spinN = Math.round(sp / Math.PI), flipN = Math.round(fl / tw);
  const offSpin = Math.abs(sp - spinN * Math.PI), offFlip = Math.abs(fl - flipN * tw);
  const did = Math.abs(sp) > 1.2 || Math.abs(fl) > 1.5 || S.grabT > 0.25;
  S.spin = 0; S.flip = 0; S.grab = false;
  if (!did) return;
  if (offSpin > 0.75 || offFlip > 0.9) { S.crash = 1.6; S.vx *= 0.25; S.vz *= 0.25; burst(60); toast('Chute ! Pas grave, on se relève'); return; }
  const parts = []; let pts = 0;
  if (spinN) { const deg = Math.abs(spinN) * 180; parts.push(deg + (spinN % 2 ? ' (switch)' : '')); pts += deg; }
  if (flipN) { parts.push(Math.abs(flipN) > 1 ? `double ${flipN > 0 ? 'front' : 'back'} flip` : flipN > 0 ? 'front flip' : 'back flip'); pts += 500 * Math.abs(flipN); }
  if (S.grabT > 0.25) { parts.push('grab'); pts += Math.round(100 + 200 * Math.min(1, S.grabT)); }
  if (!parts.length) return;
  pts = Math.round(pts * (1 + 0.3 * (parts.length - 1)) / 10) * 10; score += pts;
  toast(`${parts.join(' + ')} ! +${pts} pts`); S.head += 0;
}
function stepPlayer(dt) {
  if (S.crash) { S.crash = Math.max(0, S.crash - dt); const sp = Math.hypot(S.vx, S.vz) * Math.exp(-dt * 3); const a = Math.atan2(S.vx, S.vz); S.vx = Math.sin(a) * sp; S.vz = Math.cos(a) * sp; S.x += S.vx * dt; S.z += S.vz * dt; S.y = Hb(S.x, S.z); S.speed = sp; return; }
  const fwd = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - joy.y;
  const side = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) + joy.x;
  const shift = keys.has('ShiftLeft') || keys.has('ShiftRight');
  if (S.drone) {
    const sp = (shift ? 250 : 60) * dt, fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    cam.free.x += (fx * fwd + Math.cos(cam.yaw) * side) * sp; cam.free.z += (fz * fwd - Math.sin(cam.yaw) * side) * sp;
    cam.free.y += ((keys.has('KeyR') ? 1 : 0) - (keys.has('KeyC') ? 1 : 0)) * sp;
    cam.free.y = Math.max(cam.free.y, H(cam.free.x, cam.free.z) + 2); return;
  }
  if (S.ride) {
    const l = S.ride.l; S.ride.s += l.spd * dt * 1.6 * (S.rideK || 1) * (shift ? 3 : 1);
    const [x, y, z, r] = liftAt(l, S.ride.s, 2.2); S.cab = [x, y, z, r]; S.x = x; S.z = z; S.y = y - (l.kind === 'tbar' ? 4.6 : l.kind === 'cabin' ? 4.6 : 2.8); S.head = r;
    if (S.ride.s >= l.len) { const [ex, , ez, er] = liftAt(l, l.len, 0); S.ride = null; S.x = ex + Math.sin(er) * 14; S.z = ez + Math.cos(er) * 14; S.y = Hs(S.x, S.z); S.vyg = 0; S.head = er; S.vx = Math.sin(er) * 3; S.vz = Math.cos(er) * 3; toast('Arrivée en haut ! Bonne descente'); }
    return;
  }
  const g = 9.81, [dx, dz] = gradH(S.x, S.z, 5);
  if (S.ski) {
    S.steer = lerp(S.steer, clamp(side, -1, 1), 1 - Math.exp(-dt * 7));
    let sp = Math.hypot(S.vx, S.vz);
    const brake = fwd < 0, sn = Math.min(1, sp / 25);
    // turning: quick at low speed, wider arcs when fast; braking + steering = hockey stop
    const turn = (S.air ? 0.6 : 1) * (brake ? 3.2 : 2.4 - 1.1 * sn);
    S.head -= S.steer * turn * dt;
    const k = 1 + dx * dx + dz * dz;
    let vx = S.vx, vz = S.vz;
    if (!S.air) { vx += -g * dx / k * dt; vz += -g * dz / k * dt; }
    sp = Math.hypot(vx, vz);
    let va = sp > 0.05 ? Math.atan2(vx, vz) : S.head;
    if (!S.air) {
      const d = angD(S.head, va);
      if (sp < 2.5 && Math.abs(d) > 1.2) { va = S.head; S.skid = 0; } // slow: just point the skis
      else {
        // carving: the edges pull the velocity toward the skis; past ~25° of drift the skis skid
        const grip = brake ? 1.6 : Math.abs(d) < 0.45 ? 7 : 3.2, rot = clamp(d, -grip * dt, grip * dt); va += rot;
        S.skid = lerp(S.skid || 0, Math.abs(Math.sin(d)), 1 - Math.exp(-dt * 8));
        sp -= sp * S.skid * (brake ? 2.2 : 0.9) * dt; // a skid scrubs speed, like on real snow
      }
      // no input: the skis slowly follow the direction of travel
      if (Math.abs(side) < 0.1 && sp > 3) S.head += angD(va, S.head) * (1 - Math.exp(-dt * 1.2));
      const mu = brake ? 0.32 : 0.035; sp = Math.max(0, sp - mu * g * dt / Math.sqrt(k));
      sp -= (shift ? 0.0012 : 0.002) * sp * sp * dt;
      S.skating = (fwd > 0 || shift) && sp < 8 && !brake && dx * dx + dz * dz < 0.06;
      if ((fwd > 0 || shift) && sp < 8 && !brake) sp += (S.skating ? 2.2 + 2.2 * Math.abs(Math.sin(S.skT || 0)) : 3) * dt; // skate steps / pushing on the poles
      sp = Math.min(sp, 32);
    }
    S.vx = Math.sin(va) * sp; S.vz = Math.cos(va) * sp;
  } else {
    const sp = shift ? 5.5 : 1.9, fx = -Math.sin(cam.yaw), fz = -Math.cos(cam.yaw);
    let mx = fx * fwd + Math.cos(cam.yaw) * side, mz = fz * fwd - Math.sin(cam.yaw) * side; const ml = Math.hypot(mx, mz);
    if (ml > 0.05) { mx /= ml; mz /= ml; S.head += angD(Math.atan2(mx, mz), S.head) * (1 - Math.exp(-dt * 10)); }
    const tv = ml > 0.05 ? sp * Math.min(1, ml) : 0; S.vx = lerp(S.vx, mx * tv, 1 - Math.exp(-dt * 8)); S.vz = lerp(S.vz, mz * tv, 1 - Math.exp(-dt * 8));
  }
  let nx = S.x + S.vx * dt, nz = S.z + S.vz * dt;
  for (const b of nearB) { const ca = Math.cos(b.a), sa = Math.sin(b.a), u = (nx - b.x) * ca + (nz - b.z) * sa, v = -(nx - b.x) * sa + (nz - b.z) * ca, hw = b.w / 2 + 0.4, hd = b.d / 2 + 0.4;
    if (Math.abs(u) < hw && Math.abs(v) < hd) { const pu = hw - Math.abs(u), pv = hd - Math.abs(v); let U = u, V = v; if (pu < pv) U = Math.sign(u) * hw; else V = Math.sign(v) * hd; nx = b.x + U * ca - V * sa; nz = b.z + U * sa + V * ca; S.vx *= 0.3; S.vz *= 0.3; } }
  S.x = clamp(nx, -FR + 100, FR - 100); S.z = clamp(nz, -FR + 100, FR - 100);
  const gy = S.ski ? Hb(S.x, S.z) : gY(S.x, S.z);
  S.airCool = Math.max(0, (S.airCool || 0) - dt);
  if (S.air) { S.vy -= g * dt; S.y += S.vy * dt; S.airT += dt;
    if (S.ski) { // tricks: left/right spin, up front flip, down back flip, jump key held = grab
      if (Math.abs(side) > 0.3) S.spin += Math.sign(side) * 8 * dt;
      if (Math.abs(fwd) > 0.3) S.flip += Math.sign(fwd) * 6.2 * dt;
      const gr = keys.has('Space') || S.tgrab; if (gr && S.airT > 0.12) S.grabT += dt; S.grab = gr && S.airT > 0.12; }
    if (S.y <= gy) { S.land = Math.min(1, Math.max(0, -S.vy - 2) / 8); S.y = gy; S.air = false; S.vy = 0; S.airCool = 1.2; if (S.land > 0.1) burst(10 + 30 * S.land); if (S.ski) landTricks(); } }
  else {
    // take off only over a real convex break of the slope (a lip), never on small DEM bumps
    let lip = false; const sp2 = Math.hypot(S.vx, S.vz);
    if (S.ski && sp2 > 13 && !S.airCool) { const ux = S.vx / sp2, uz = S.vz / sp2, L = 6;
      const g0 = (Hb(S.x, S.z) - Hb(S.x - ux * L, S.z - uz * L)) / L, g1 = (Hb(S.x + ux * L, S.z + uz * L) - Hb(S.x, S.z)) / L, kap = (g0 - g1) / L;
      if (sp2 * sp2 * kap > g * 1.6) { lip = true; startAir(sp2 * g0); S.y = gy + 0.05; } }
    if (!lip) S.y = gy;
  }
  S.speed = Math.hypot(S.vx, S.vz);
  if (!S.ski) S.walkT += S.speed * dt * 2.2;
  if (S.ski && !S.air) { const n = S.speed * (Math.abs(S.steer) * 0.5 + (S.skid || 0) * 0.6 + (fwd < 0 ? 0.6 : 0)) * dt * 6; emitSnow(n); }
}
let nearB = [];
function refreshNearB() { nearB = BOX.filter(b => Math.abs(b.x - S.x) < 120 && Math.abs(b.z - S.z) < 120); }
// snow spray particles
const NP = 900, pPos = new Float32Array(NP * 3), pVel = new Float32Array(NP * 3), pLife = new Float32Array(NP); let pNext = 0;
const pGeo = new THREE.BufferGeometry(); pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
const spray = new THREE.Points(pGeo, new THREE.PointsMaterial({ color: 0xffffff, size: 0.22, transparent: true, opacity: 0.85, depthWrite: false })); spray.frustumCulled = false; scene.add(spray);
for (let i = 0; i < NP; i++) pPos[i * 3 + 1] = -1e5;
function emitSnow(n) {
  n = Math.min(40, n); let c = Math.floor(n) + (Math.random() < n % 1 ? 1 : 0);
  const hx = Math.sin(S.head), hz = Math.cos(S.head), rx = Math.cos(S.head), rz = -Math.sin(S.head), out = -Math.sign(S.steer || 1);
  while (c-- > 0) { const i = pNext++ % NP, o = i * 3, s = (Math.random() - 0.5) * 0.4;
    pPos[o] = S.x - hx * 0.6 + rx * s; pPos[o + 1] = S.y + 0.1; pPos[o + 2] = S.z - hz * 0.6 + rz * s;
    const k = 0.25 + Math.random() * 0.35; pVel[o] = S.vx * k + rx * out * (2 + Math.random() * 3); pVel[o + 1] = 1.5 + Math.random() * 2.5; pVel[o + 2] = S.vz * k + rz * out * (2 + Math.random() * 3); pLife[i] = 0.5 + Math.random() * 0.6; }
}
function burst(n) { for (let k = 0; k < n; k++) { const i = pNext++ % NP, o = i * 3, a = Math.random() * 6.28, r = 1 + Math.random() * 3; pPos[o] = S.x; pPos[o + 1] = S.y + 0.1; pPos[o + 2] = S.z; pVel[o] = Math.cos(a) * r + S.vx * 0.3; pVel[o + 1] = 1 + Math.random() * 3; pVel[o + 2] = Math.sin(a) * r + S.vz * 0.3; pLife[i] = 0.6 + Math.random() * 0.5; } }
function updateSpray(dt) {
  for (let i = 0; i < NP; i++) { if (pLife[i] <= 0) continue; const o = i * 3; pLife[i] -= dt; pVel[o + 1] -= 9.81 * dt * 0.6; const dr = Math.exp(-dt * 1.5); pVel[o] *= dr; pVel[o + 2] *= dr;
    pPos[o] += pVel[o] * dt; pPos[o + 1] += pVel[o + 1] * dt; pPos[o + 2] += pVel[o + 2] * dt; if (pLife[i] <= 0) pPos[o + 1] = -1e5; }
  pGeo.attributes.position.needsUpdate = true;
}
function placePlayer(dt) {
  player.position.set(S.x, S.y, S.z); player.rotation.y = S.head + (S.air ? S.spin || 0 : 0);
  const [dx, dz] = gradH(S.x, S.z, 1.5);
  skis.visible = S.ski && !S.sit; shoes.visible = !S.ski && !S.ride && !S.sit; poles.visible = !S.sit && !S.ride;
  const pitchG = Math.atan(dx * Math.sin(S.head) + dz * Math.cos(S.head));
  const k = clamp(1 - Math.exp(-dt * 12), 0, 1); if (!isFinite(R.pose?.hip)) R.pose = null;
  const P = R.pose || (R.pose = { hip: 0.98, sp: 0, lean: 0, roll: 0, plant: 0 });
  body.rotation.set(0, 0, 0); body.position.set(0, 0, 0); R.neck.rotation.set(0, 0, 0);
  if (S.sit || S.ride) {
    const hipY = S.ride ? (S.ride.l.kind === 'chair' ? 0.42 : 0.5) : 0.5; P.hip = lerp(P.hip, hipY, k);
    for (const L of R.legs) { L.hip.position.set(L.s * 0.11, P.hip, 0); L.hip.rotation.x = -1.5; L.kn.rotation.x = 1.45; L.ft.rotation.x = 0.05; }
    R.pelvis.position.set(0, P.hip, 0); R.spine.rotation.set(S.ride ? -0.1 : 0.08, 0, 0);
    for (const A of R.arms) armPose(A, S.ride ? -0.25 : -0.75, 0.12, S.ride ? -0.4 : -0.95, 0);
    R.neck.rotation.y = Math.sin(now * 0.4) * 0.4; skis.rotation.set(0, 0, 0);
  } else if (S.ski) {
    const sp = Math.min(1, S.speed / 25), tuck = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && S.speed > 6 ? 1 : 0, brake = (keys.has('KeyS') || keys.has('ArrowDown')) ? 1 : 0;
    const lean = -S.steer * (0.12 + 0.5 * sp) * (S.air ? 0.35 : 1);
    S.roll = lerp(S.roll || 0, lean, 1 - Math.exp(-dt * 10));
    const crouch = 0.14 + 0.2 * sp + tuck * 0.24 - brake * 0.04 + (S.land || 0) * 0.3 + (S.air ? 0.12 : 0) + Math.sin(now * 2.2) * 0.015 * sp;
    P.hip = lerp(P.hip, 0.98 - crouch, k);
    // angulation: the legs tilt with the roll, the upper body stays more upright
    body.rotation.z = S.roll; body.rotation.x = (S.air ? -0.1 : 0) + pitchG * 0.75 + 0.1 * sp + 0.06;
    R.pelvis.position.set(-S.roll * 0.15, P.hip, -0.04);
    P.plow = lerp(P.plow || 0, brake, 1 - Math.exp(-dt * 8));
    for (const L of R.legs) { legIK(L, P.hip, 0.02, 0.1 + 0.15 * P.plow, 0); L.hip.rotation.z = 0; }
    P.skate = lerp(P.skate || 0, S.skating && !S.air ? 1 : 0, 1 - Math.exp(-dt * 6));
    skiMeshes.forEach((g, i) => { const sd = R.legs[i].s; g.rotation.set(0, -sd * 0.24 * P.plow + sd * 0.38 * P.skate, sd * 0.2 * P.plow); });
    if (P.skate > 0.05) { // skate step: push out with one leg while gliding on the other
      S.skT = (S.skT || 0) + dt * (3.2 + S.speed * 0.35); const ph = Math.sin(S.skT), push = ph > 0 ? 1 : -1, a = Math.abs(ph) * P.skate;
      for (const L of R.legs) { const pushing = L.s === push; legIK(L, P.hip, pushing ? -0.08 * a : 0.04, 0.1 + (pushing ? 0.26 * a : 0), pushing ? 0 : 0.14 * a); L.hip.rotation.z = pushing ? L.s * 0.3 * a : 0; }
      R.pelvis.position.x = -push * 0.08 * a; body.rotation.z = S.roll - push * 0.08 * a;
    }
    R.spine.rotation.set(0.55 + 0.45 * sp + tuck * 0.5 - 0.12 * P.plow - pitchG * 0.6, S.steer * 0.15, -S.roll * 0.6);
    R.neck.rotation.x = -(0.35 + 0.3 * sp + tuck * 0.45);
    // pole plant on the inside of the turn
    P.plant = Math.max(0, P.plant - dt * 3); if (Math.abs(S.steer) > 0.5 && P.plant <= 0 && !S.air) { P.plant = 1; P.side = S.steer > 0 ? 1 : -1; }
    for (const A of R.arms) {
      if (tuck) armPose(A, -1.0, 0.05, -1.3, 1.9);
      else if (P.skate > 0.3) { const sw = Math.sin(S.skT * 2); armPose(A, -0.5 - 0.55 * sw, 0.2, -0.5 - 0.2 * sw, 0.5 + 0.55 * sw); }
      else { const pl = P.side === -A.s ? P.plant : 0; armPose(A, -0.45 - 0.35 * pl, 0.28, -0.75 + 0.2 * pl, 0.65 - 0.5 * pl + (S.air ? 0.3 : 0)); }
    }
    skis.rotation.set(S.air ? pitchG * 0.3 - 0.15 : pitchG, 0, S.roll * 0.5);
    skis.position.y = 0; S.land = Math.max(0, (S.land || 0) - dt * 3);
    if (S.air && (S.flip || S.grab)) { const f = S.flip || 0, hy = 0.85; body.rotation.x += f; body.position.set(0, hy - hy * Math.cos(f), -hy * Math.sin(f));
      if (S.grab) { P.hip = lerp(P.hip, 0.62, k); for (const L of R.legs) legIK(L, P.hip, 0.12, 0.12, 0.15); for (const A of R.arms) armPose(A, A.s > 0 ? 0.15 : -1.1, 0.3, A.s > 0 ? -0.2 : -0.4, A.s > 0 ? 0.6 : 0.5); } }
    if (S.crash) { body.rotation.set(-1.35, 0, 0.5 * Math.sin(S.crash * 8)); body.position.set(0, 0.28, 0.2); }
  } else {
    const a = Math.min(1, S.speed / 1.6), w = S.walkT, run = S.speed > 3 ? 1 : 0;
    P.hip = lerp(P.hip, 0.95 - 0.04 * a, k);
    R.pelvis.position.set(0, P.hip + Math.abs(Math.sin(w)) * 0.04 * a, 0);
    for (const L of R.legs) { const ph = w + (L.s > 0 ? Math.PI : 0), sw = Math.sin(ph) * (0.45 + 0.25 * run) * a;
      L.hip.position.set(L.s * 0.1, P.hip, 0); L.hip.rotation.x = -sw; L.kn.rotation.x = Math.max(0, Math.cos(ph)) * (0.9 + run * 0.5) * a + 0.05; L.ft.rotation.x = sw - L.kn.rotation.x * 0.5; L.hip.rotation.z = 0; }
    R.spine.rotation.set(0.06 + 0.12 * run * a, Math.sin(w) * 0.08 * a, 0);
    for (const A of R.arms) { const ph = w + (A.s > 0 ? 0 : Math.PI); armPose(A, -Math.sin(ph) * 0.5 * a - 0.1, 0.12, -0.35 - 0.3 * run, 0.35 + Math.sin(ph) * 0.3 * a); }
    skis.rotation.set(0, 0, 0);
  }
  player.updateMatrixWorld(true); shoes.children.forEach((sh, i) => { const L = R.legs[i]; const p = new THREE.Vector3(); L.ft.getWorldPosition(p); player.worldToLocal(p); sh.position.set(p.x, Math.max(0.03, p.y - 0.08), p.z + 0.05); });
  blob.position.set(S.x, H(S.x, S.z) + 0.08, S.z); blob.visible = !S.ride;
}
function placeCamera(dt) {
  if (S.drone) { camera.position.copy(cam.free); camera.lookAt(cam.free.x - Math.sin(cam.yaw) * Math.cos(cam.pitch), cam.free.y - Math.sin(cam.pitch), cam.free.z - Math.cos(cam.yaw) * Math.cos(cam.pitch)); return; }
  const free = now - cam.lastDrag < 2.5, sp = Math.min(1, S.speed / 25);
  let dist = cam.dist, pitch = cam.pitch, fov = 60;
  const leg = M.active ? M.legs[M.i] : null;
  if (leg && M.cine && !free && (leg.m === 'ski' || leg.m === 'sled')) {
    cam.yaw += angD(S.head + Math.PI + Math.sin(now * 0.15) * 0.6, cam.yaw) * (1 - Math.exp(-dt * 2)); dist = leg.m === 'sled' ? 13 : 11; pitch = 0.22; fov = 66;
  } else if (leg && M.cine && !free && leg.m === 'sit') {
    cam.yaw += angD(S.head + Math.sin(now * 0.1) * 0.5, cam.yaw) * (1 - Math.exp(-dt * 2)); dist = 9; pitch = 0.3;
  } else if (leg && M.cine && !free) {
    cam.yaw += dt * 0.12; dist = leg.m === 'lift' ? 18 : M.cineDist * (leg.m === 'sit' ? 0.4 : 0.75); pitch = leg.m === 'sit' ? 0.18 : 0.32;
  } else if ((S.ski && S.speed > 2 || S.ride) && !free) {
    cam.yaw += angD(S.head + Math.PI, cam.yaw) * (1 - Math.exp(-dt * (S.ride ? 1.5 : 3.2)));
    pitch = lerp(cam.pitch, 0.2, 0.6); dist = cam.dist * (0.85 + 0.35 * sp); fov = 60 + 16 * sp;
  }
  camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 3)); camera.updateProjectionMatrix();
  const t = new THREE.Vector3(S.x, S.y + 1.4, S.z), cp = Math.cos(pitch);
  const p = new THREE.Vector3(t.x + Math.sin(cam.yaw) * cp * dist, t.y + Math.sin(pitch) * dist, t.z + Math.cos(cam.yaw) * cp * dist);
  p.y = Math.max(p.y, H(p.x, p.z) + 1.2);
  { // keep the camera out of buildings
    const inB = (x, z, y) => { for (const b of nearB) { if (y > H(b.x, b.z) + 16) continue; const ca = Math.cos(b.a), sa = Math.sin(b.a), u = (x - b.x) * ca + (z - b.z) * sa, v = -(x - b.x) * sa + (z - b.z) * ca; if (Math.abs(u) < b.w / 2 + 0.8 && Math.abs(v) < b.d / 2 + 0.8) return true; } return false; };
    let f = 1; for (let i = 1; i <= 12; i++) { const q = i / 12; if (inB(lerp(t.x, p.x, q), lerp(t.z, p.z, q), lerp(t.y, p.y, q))) { f = Math.max(0.12, (i - 1) / 12); break; } }
    if (f < 1) { p.lerpVectors(t, p, f); p.y = Math.max(p.y, t.y + 0.5); } }
  if (S.ski && S.speed > 18 && !S.ride) { const a = (S.speed - 18) * 0.004; p.x += (Math.random() - 0.5) * a; p.y += (Math.random() - 0.5) * a; }
  cam.pos.lerp(p, cam.pos.lengthSq() ? 1 - Math.exp(-dt * 12) : 1); camera.position.copy(cam.pos);
  cam.look = cam.look ? cam.look.lerp(t, 1 - Math.exp(-dt * 14)) : t.clone(); camera.lookAt(cam.look);
}

// ---------------------------------------------------------------- sun and time
const DOY0 = 346; // 12 December
let hour = 15.8, tSpeed = 60; const SPEEDS = [0, 1, 60, 300];
function sunPos(h) {
  const lat = 45.63 * Math.PI / 180, lon = 6.85, tz = 1, doy = DOY0;
  const g = 2 * Math.PI / 365 * (doy - 1 + (h - tz - 12) / 24);
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const ha = ((h * 60 + eqt + 4 * lon - 60 * tz) / 4 - 180) * Math.PI / 180;
  const ce = Math.sin(lat) * Math.sin(decl) + Math.cos(lat) * Math.cos(decl) * Math.cos(ha), el = Math.asin(clamp(ce, -1, 1));
  const az = Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(lat) - Math.tan(decl) * Math.cos(lat)) + Math.PI;
  return [el, az];
}
const C = (r, g, b) => new THREE.Color(r, g, b);
const PAL = {
  day: { zen: C(.05, .20, .60), horA: C(.46, .62, .86), horT: C(.62, .74, .90), sky: C(.20, .28, .44), sunC: C(1, .95, .88).multiplyScalar(3.0) },
  set: { zen: C(.12, .15, .40), horA: C(.62, .40, .66), horT: C(1.0, .50, .28), sky: C(.17, .19, .36), sunC: C(1, .50, .46).multiplyScalar(2.4) },
  night: { zen: C(.004, .007, .02), horA: C(.02, .028, .06), horT: C(.03, .035, .07), sky: C(.045, .055, .10), sunC: C(0, 0, 0) },
};
const glowTab = [[-0.06, 6000], [-0.035, 4700], [-0.02, 3400], [0, 2600], [0.012, 1900], [0.025, -2000]];
function updateSun() {
  const [el, az] = sunPos(hour), e = Math.sin(el); L.e = e;
  L.sun.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const wd = ss(0.0, 0.25, e), wn = ss(-0.05, -0.2, e), ws = (1 - wd) * (1 - wn);
  for (const k of ['zen', 'horA', 'horT', 'sky']) L[k].setRGB(0, 0, 0).add(PAL.day[k].clone().multiplyScalar(wd)).add(PAL.set[k].clone().multiplyScalar(ws)).add(PAL.night[k].clone().multiplyScalar(wn));
  if (e >= 0) L.sunC.copy(PAL.set.sunC).lerp(PAL.day.sunC, ss(0.03, 0.3, e));
  else L.sunC.copy(PAL.set.sunC).lerp(C(1, .3, .58).multiplyScalar(2.2), ss(0, -0.02, e)).multiplyScalar(ss(-0.07, -0.03, e));
  L.gnd.copy(L.sky).multiplyScalar(0.55);
  let gh = -2000; for (let i = 1; i < glowTab.length; i++) if (e <= glowTab[i][0]) { const [e0, h0] = glowTab[i - 1], [e1, h1] = glowTab[i]; gh = lerp(h0, h1, clamp((e - e0) / (e1 - e0), 0, 1)); break; } if (e < glowTab[0][0]) gh = 9000;
  L.glowH = gh; L.night = wn; L.belt = ws * ss(0.12, 0.0, e);
  L.fog.copy(L.horA).lerp(L.horT, 0.35); L.fogS.copy(L.horT).sub(L.fog).multiplyScalar(0.7);
  tU.uGlowH.value = gh; skyMat.uniforms.uNight.value = wn; skyMat.uniforms.uBelt.value = L.belt;
  if (now - (updateSun.t || -9) > 0.5) { updateSun.t = now; updateSun.v = cpuSun(S.x, S.z); }
  const lit = ss(gh - 160, gh + 160, S.y) * (updateSun.v ?? 1);
  sunLight.position.set(S.x + L.sun.x * 1000, S.y + Math.max(0.05, L.sun.y) * 1000, S.z + L.sun.z * 1000); sunLight.target.position.set(S.x, S.y, S.z);
  sunLight.color.copy(L.sunC).multiplyScalar(1 / 2.7); sunLight.intensity = 2.7 * lit;
  hemi.color.copy(L.sky).multiplyScalar(1.1); hemi.groundColor.copy(L.gnd); hemi.intensity = 2.1;
  scene.fog.color.copy(L.fog); scene.fog.density = 1.5e-5;
  tU.uFogD.value = 1.5e-5 + L.night * 1e-5;
  const ei = ss(-0.01, -0.1, e) * 1.1 + ss(0.04, -0.02, e) * 0.12; matWall.emissiveIntensity = matAlp.emissiveIntensity = ei; for (const m of PHOTO_MATS) m.emissiveIntensity = 0.22 + ei * 0.3;
  const hh = Math.floor(hour), mm = Math.floor((hour - hh) * 60);
  $('clock').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  if (document.activeElement !== $('tslider')) $('tslider').value = Math.round(hour * 60);
}
$('tslider').addEventListener('input', e => { hour = e.target.value / 60; });
function cycleSpeed() { tSpeed = SPEEDS[(SPEEDS.indexOf(tSpeed) + 1) % SPEEDS.length]; $('bSpeed').textContent = tSpeed ? `×${tSpeed}` : 'Pause'; }
$('bSpeed').onclick = cycleSpeed;
$('bSunset').onclick = () => { hour = 16.35; tSpeed = 60; $('bSpeed').textContent = '×60'; toast('Coucher de soleil sur les sommets'); };
let season = 0, seasonT = 0;
function toggleSeason() { season = 1 - season; $('bSeason').textContent = season ? 'Été' : 'Hiver'; trees.geometry = season ? TG.s : TG.w; window.__poles.visible = !season && SHOW.poles; matRoof.color.set(season ? 0x5d5f63 : 0xf2f5fb); toast(season ? 'Été : balades et alpages' : 'Hiver : neige et pistes'); }
$('bSeason').onclick = toggleSeason; $('bMode').onclick = toggleSki;

// ---------------------------------------------------------------- places, postcards, facts
const PCS = [];
const PH = META.map((m, i) => { let p = m.gps && m.gps[0] ? toXZ(+m.gps[0], +m.gps[1]) : null; return { ...m, i, p }; });
const mvLift = LIFTS.find(l => /Valaisan/.test(l.name)); const mvTop = mvLift ? [mvLift.path.at(-1).x, mvLift.path.at(-1).z] : [1250, 250];
PH[6].p = [-790, 905]; PH[8].p = [-2650, 3650]; PH[13].p = [mvTop[0] - 30, mvTop[1] + 30];
const titlesFR = ['Hôtel Alparena, Les Eucherts', 'Alparena vu d’en bas', 'Centre du village des Eucherts', 'Village des Eucherts sous la neige', 'Fort de la Redoute Ruinée et Mont Valezan', 'Murs du fort sous la neige', 'Col du Petit-Saint-Bernard depuis la Redoute', 'La Thuile depuis la piste San Bernardo', 'Coucher de soleil sur le versant de La Rosière', 'Front de neige de La Rosière', 'Chalet Le Panoramic, Les Eucherts', 'Les Eucherts et La Rosière vus d’en haut', 'Col de la Traversette et Mont Valezan', 'Massif du Mont-Blanc depuis le Mont Valaisan', 'Fort de la Redoute Ruinée en hiver', 'Les Suches, La Thuile'];
const alpB = SPECIAL.alp, accB = SPECIAL.acc, antB = SPECIAL.antigel;
// photos supplied by Laurent (private use)
for (const [f, t, p] of [['u_acc.jpg', 'L’Accroche-Cœur, le portail', SPOT.acc && SPOT.acc.portal], ['u_acc2.jpg', 'L’Accroche-Cœur, le pignon', SPOT.acc && SPOT.acc.door], ['u_ant.jpg', 'La terrasse de l’Antigel', SPOT.ant && SPOT.ant.terrace], ['u_alp.jpg', 'L’Alparena la nuit', alpB && [alpB.x + 30, alpB.z + 25]]]) if (p) { titlesFR.push(t); PH.push({ i: PH.length, p: [p[0] + 4, p[1] + 4], uf: f, priv: true, author: 'Laurent', lic: 'Laurent', page: '#' }); }
const PLACES = [
  ['Les Eucherts · place du village', -1676, 4349], ['Hôtel Alparena', alpB ? alpB.x + 30 : -1830, alpB ? alpB.z + 25 : 4270], ['L’Accroche-Cœur', ...(SPOT.acc ? SPOT.acc.portal : [-1900, 4350])],
  ['Chalet de l’Antigel', ...(SPOT.ant ? SPOT.ant.terrace : [-2440, 3510])], ['Front de neige de La Rosière', -2833, 3980], ['Fort de la Redoute Ruinée', -812, 925],
  ['Col de la Traversette', -673, 845], ['Col du Petit-Saint-Bernard', -160, -1560], ['Hospice et jardin Chanousia', -640, -760], ['Sommet du Mont Valaisan (2800)', mvTop[0] - 25, mvTop[1] + 25],
  ['Lo Riondet', 2244, -4911], ['La Thuile', 4949, -5671], ['Les Suches (La Thuile)', 3380, -4510],
];
const FACTS = [
  { t: 'Fort de la Redoute Ruinée', x: -818, z: 884, r: 260, s: 'Fort d’altitude vers 2 400 m, achevé en 1892 sous le général Séré de Rivières sur les ruines d’une redoute sarde. Postes de tir ajoutés en 1932, blockhaus en 1938, combats en 1940 et 1945. La route militaire depuis Les Eucherts date de 1894-1895.' },
  { t: 'Col du Petit-Saint-Bernard · 2 188 m', x: -300, z: -1300, r: 700, s: 'Frontière franco-italienne. Hospice fondé par saint Bernard de Menthon, jardin botanique Chanousia, cromlech de l’âge du fer et statue du saint. L’hiver la route est fermée et la RD 1090 devient une piste.' },
  { t: 'Chalet de l’Antigel', x: antB ? antB.x : -2480, z: antB ? antB.z : 3480, r: 110, s: 'Restaurant d’altitude façon chalet sur la piste Tétras, au pied du stade de slalom Joël Chenal : deux cheminées, un étage au calme, grandes tablées et service à table.' },
  { t: 'Hôtel Alparena & Spa', x: alpB ? alpB.x : -1830, z: alpB ? alpB.z : 4260, r: 110, s: 'Hôtel 4 étoiles de 58 chambres au pied des pistes des Eucherts. Sa façade bois et pierre est texturée ici d’après une photo réelle (CC0, DimiTalen, 2024).' },
  { t: 'L’Accroche-Cœur', x: accB ? accB.x : -1916, z: accB ? accB.z : 4338, r: 90, s: 'Chalet-hôtel de 18 chambres, 514 rue de l’Averne aux Eucherts, au pied des pistes, avec bar et terrasse plein sud.' },
  { t: 'Les Eucherts', x: -1650, z: 4320, r: 260, s: 'Hameau-station de Montvalezan à 1 850 m : village piéton, front de neige et télésièges des Eucherts, du Dahu et du Petit Bois.' },
  { t: 'La Rosière 1850', x: -2800, z: 4050, r: 350, s: 'Station balcon face aux Arcs et à l’Aiguille Rouge. Espace San Bernardo : 156 km de pistes franco-italiennes de 1 176 m à 2 800 m.' },
  { t: 'Mont Valaisan · 2 800 m', x: mvTop[0], z: mvTop[1], r: 300, s: 'Point culminant du domaine depuis 2018, desservi par le télésiège du Mont Valaisan. Vue sur le massif du Mont-Blanc au nord.' },
  { t: 'La Thuile · 1 441 m', x: 4949, z: -5671, r: 900, s: 'Station du Val d’Aoste reliée à La Rosière par le col. La piste Franco Berthod (jusqu’à 76 %) accueille la Coupe du monde.' },
];
$('places').innerHTML = PLACES.map(([n], i) => `<button data-i="${i}">${esc(n)}</button>`).join('');
$('places').onclick = e => { const b = e.target.closest('button'); if (!b) return; const [n, x, z] = PLACES[+b.dataset.i]; if (goMode === 'tp') { stopMission(); teleport(x, z, n); } else runCmd('', goMode, { name: n, x, z, kind: 'place' }); $('menu').style.display = 'none'; };
$('credtext').innerHTML = `<p><b>Relief</b> : Mapzen Terrain Tiles (AWS Open Data), sources SRTM / EU-DEM, ré-échantillonné à 7,8 m. <b>Images satellite</b> : Copernicus Sentinel-2 (ESA), scènes du 19 mars 2026 (neige) et du 24 juillet 2026 (été). <b>Pistes, remontées, bâtiments, lieux</b> : © contributeurs OpenStreetMap (ODbL).</p><p><b>Photos (Wikimedia Commons)</b></p><table>` +
  PH.map(p => `<tr><td>${esc(titlesFR[p.i])}</td><td>${p.priv ? 'Photo fournie par Laurent (aussi utilisée pour les façades et intérieurs)' : `${esc(p.author)} · <a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.lic)}</a>`}</td></tr>`).join('') + '</table>';
$('bCred').onclick = () => { $('help').style.display = 'none'; openP('credits'); };
function openP(id) { $(id).style.display = 'grid'; }
document.querySelectorAll('[data-close]').forEach(b => b.onclick = () => b.closest('#menu,#help,#credits').style.display = 'none');
$('bGo').onclick = () => openP('menu'); $('bHelp').onclick = () => openP('help');
$('big').onclick = () => $('big').style.display = 'none';
// camera markers for postcards
{
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#ff5fa2'; x.beginPath(); x.arc(64, 64, 58, 0, 7); x.fill(); x.fillStyle = '#fff'; x.fillRect(30, 46, 68, 44); x.fillRect(50, 38, 24, 10); x.fillStyle = '#ff5fa2'; x.beginPath(); x.arc(64, 68, 15, 0, 7); x.fill(); x.fillStyle = '#fff'; x.beginPath(); x.arc(64, 68, 9, 0, 7); x.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  for (const p of PH) { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: true })); s.scale.set(3, 3, 1); s.position.set(p.p[0], H(p.p[0], p.p[1]) + 6, p.p[1]); scene.add(s); PCS.push(s); }
}
let curCard = -1, curFact = -1;
// ---- "Afficher" menu
const SHOW_DEF = { pist: ['Couleur des pistes sur la neige', 1], poles: ['Jalons de piste', 1], ps: ['Noms des pistes', 1], lift: ['Noms des remontées', 1], poi: ['Hôtels, restaurants et sites', 1], vil: ['Villages et hameaux', 1], pk: ['Sommets et altitudes', 1], cards: ['Cartes postales photo', 1], info: ['Fiches d’information', 1], mini: ['Mini-carte', 1], trees: ['Arbres', 1], tracks: ['Traces dans la neige', 1] };
for (const k in SHOW_DEF) SHOW_DEF[k][1] = k === 'trees' || k === 'tracks' ? 1 : 0; // default: clean view
const SHOW = {}; let saved = {}; try { saved = JSON.parse(localStorage.getItem('lr3d_show2') || '{}'); } catch (e) {}
for (const k in SHOW_DEF) SHOW[k] = k in saved ? !!saved[k] : !!SHOW_DEF[k][1];
const LBCAT = { ps: 'ps', lift: 'lift', poi: 'poi', big: 'poi', vil: 'vil', ham: 'vil', pk: 'pk' };
function applyShow() {
  tU.uPist.value = SHOW.pist ? 1 : 0; window.__poles.visible = SHOW.poles && !season; trees.visible = SHOW.trees; TRK.ski.visible = TRK.shoe.visible = SHOW.tracks;
  for (const s2 of PCS) s2.visible = SHOW.cards; $('mini').style.display = SHOW.mini ? '' : 'none';
  if (!SHOW.cards) $('card').style.display = 'none'; if (!SHOW.info) $('fact').style.display = 'none'; curCard = curFact = -2;
  for (const i of $('showl').querySelectorAll('input')) i.checked = SHOW[i.dataset.k];
  try { localStorage.setItem('lr3d_show2', JSON.stringify(SHOW)); } catch (e) {}
}
$('showl').innerHTML = Object.entries(SHOW_DEF).map(([k, [t]]) => `<label><input type="checkbox" data-k="${k}"> ${esc(t)}</label>`).join('');
$('showl').onchange = e => { const k = e.target.dataset.k; if (!k) return; SHOW[k] = e.target.checked; applyShow(); };
$('bShow').onclick = e => { e.stopPropagation(); const p = $('showp'); p.style.display = p.style.display === 'block' ? 'none' : 'block'; };
addEventListener('pointerdown', e => { if (!e.target.closest('#showp,#bShow')) $('showp').style.display = 'none'; });
$('showAll').onclick = () => { for (const k in SHOW) SHOW[k] = true; applyShow(); };
$('showNone').onclick = () => { for (const k in SHOW) SHOW[k] = k === 'trees' || k === 'tracks'; applyShow(); };
function updateCards() {
  let best = -1, bd = 90; for (const p of PH) { const d = Math.hypot(p.p[0] - S.x, p.p[1] - S.z); if (d < bd) { bd = d; best = p.i; } }
  if (best !== curCard) { curCard = best; const el = $('card');
    if (best < 0 || !SHOW.cards) el.style.display = 'none'; else { const p = PH[best]; $('cimg').src = p.uf ? `photos/${p.uf}` : `photos/p${String(best).padStart(2, '0')}.jpg`; $('ctitle').textContent = titlesFR[best]; $('ccred').innerHTML = p.priv ? 'Photo fournie par Laurent' : `Photo réelle · ${esc(p.author)}, <a href="${esc(p.page)}" target="_blank" rel="noopener">${esc(p.lic)}</a>`; el.style.display = 'block'; } }
  let bf = -1; for (let i = 0; i < FACTS.length; i++) { const f = FACTS[i]; if (Math.hypot(f.x - S.x, f.z - S.z) < f.r) { bf = i; if (f.r < 300) break; } }
  if (bf !== curFact) { curFact = bf; const el = $('fact'); if (bf < 0 || !SHOW.info) el.style.display = 'none'; else { $('ftitle').textContent = FACTS[bf].t; $('ftext').textContent = FACTS[bf].s; el.style.display = 'block'; } }
}
$('cimg').onclick = () => { $('bigimg').src = $('cimg').src; $('bigcap').innerHTML = $('ctitle').textContent + ' · ' + $('ccred').innerHTML; openP('big'); };

// ---------------------------------------------------------------- labels
const LB = [];
for (const [n, k, ele, x, z] of OSM.poi) {
  if (!n) continue;
  const cat = k === 'peak' ? 'pk' : ['village', 'town'].includes(k) ? 'vil' : ['hamlet'].includes(k) ? 'ham' : ['saddle', 'castle', 'ruins', 'attraction'].includes(k) ? 'big' : ['hotel', 'restaurant', 'cafe', 'bar', 'alpine_hut'].includes(k) ? 'poi' : null;
  if (!cat) continue;
  LB.push({ t: cat === 'pk' && ele ? `${n} · ${ele} m` : n, x, z, cat, y: H(x, z) + (cat === 'pk' ? 20 : 12), max: { pk: 26000, vil: 9000, ham: 3500, big: 6000, poi: 700 }[cat] });
}
for (const [n, sp] of [['Hôtel Alparena', alpB], ['L’Accroche-Cœur', accB], ['L’Antigel', antB]]) if (sp) LB.push({ t: n, x: sp.x, z: sp.z, cat: 'big', y: H(sp.x, sp.z) + 24, max: 2500 });
LB.push({ t: 'Fort de la Redoute Ruinée', x: FORT[0], z: FORT[1], cat: 'big', y: H(...FORT) + 22, max: 9000 });
LB.push({ t: 'Les Eucherts', x: -1650, z: 4320, cat: 'vil', y: H(-1650, 4320) + 40, max: 9000 });
for (const l of LIFTS) if (l.name && l.kind !== 'tbar' || l.name && l.len > 300) LB.push({ t: liftLabel(l), x: l.path[0].x, z: l.path[0].z, cat: 'lift', y: l.path[0].y + 8, max: 900 });
const seenP = new Set();
for (const p of PISTES) { if (p.type !== 'downhill' || !p.name || seenP.has(p.name + p.diff)) continue; seenP.add(p.name + p.diff); const [x, z] = p.pts[0]; LB.push({ t: p.name, x, z, cat: 'ps', col: PC[p.diff] || '#777', y: H(x, z) + 4, max: 450 }); }
const lbPool = []; for (let i = 0; i < 70; i++) { const d = document.createElement('div'); d.className = 'lb'; d.style.display = 'none'; $('labels').appendChild(d); lbPool.push(d); }
const vis = new Map(); let lbFrame = 0;
function occluded(l) { const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z; for (let i = 1; i < 14; i++) { const t = i / 14, x = lerp(cx, l.x, t), z = lerp(cz, l.z, t), y = lerp(cy, l.y, t); if (H(x, z) > y + 3) return true; } return false; }
function updateLabels() {
  const v = new THREE.Vector3(), cand = [];
  for (const l of LB) { if (!SHOW[LBCAT[l.cat]]) continue; const d = Math.hypot(l.x - camera.position.x, l.z - camera.position.z); if (d > l.max || d < 3) continue; v.set(l.x, l.y, l.z).project(camera); if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) continue; cand.push([d / l.max, l, v.x, v.y]); }
  cand.sort((a, b) => a[0] - b[0]);
  if (lbFrame++ % 12 === 0) { vis.clear(); for (const c of cand.slice(0, 70)) vis.set(c[1], !occluded(c[1])); }
  let k = 0; for (const [, l, x, y] of cand) { if (k >= lbPool.length) break; if (vis.get(l) === false || !vis.has(l)) continue; const d = lbPool[k++];
    if (d._l !== l) { d._l = l; d.textContent = l.t; d.className = 'lb ' + l.cat; d.style.background = l.cat === 'ps' ? l.col : ''; }
    d.style.left = ((x + 1) / 2 * innerWidth) + 'px'; d.style.top = ((1 - y) / 2 * innerHeight) + 'px'; d.style.display = 'block'; }
  for (; k < lbPool.length; k++) lbPool[k].style.display = 'none';
}

// ---------------------------------------------------------------- piste map (2D) and minimap
const MS = 1600, mapC = $('mapc'), mx = mapC.getContext('2d');
{
  // designed map: flat altitude tints, soft relief, stylised forest, contour lines (no satellite photo)
  const sb = document.createElement('canvas'); sb.width = sb.height = MS; const sx = sb.getContext('2d');
  const sd = sx.createImageData(MS, MS), d = sd.data, k = 2 * NR / MS, hg = new Float32Array(MS * MS);
  for (let j = 0; j < MS; j++) for (let i = 0; i < MS; i++) hg[j * MS + i] = H(-NR + (i + 0.5) * k, -NR + (j + 0.5) * k);
  for (let j = 0; j < MS; j++) for (let i = 0; i < MS; i++) {
    const o = j * MS + i, x = -NR + (i + 0.5) * k, z = -NR + (j + 0.5) * k, h = hg[o];
    const dx = (hg[j * MS + Math.min(MS - 1, i + 1)] - hg[j * MS + Math.max(0, i - 1)]) / (2 * k), dz = (hg[Math.min(MS - 1, j + 1) * MS + i] - hg[Math.max(0, j - 1) * MS + i]) / (2 * k);
    const i3 = Math.min(MS - 1, i + 7), i0 = Math.max(0, i - 7), j3 = Math.min(MS - 1, j + 7), j0 = Math.max(0, j - 7), sx2 = (hg[j * MS + i3] - hg[j * MS + i0]) / ((i3 - i0) * k), sz2 = (hg[j3 * MS + i] - hg[j0 * MS + i]) / ((j3 - j0) * k);
    const sh = 0.86 + Math.round(clamp(0.5 + (-sx2 * 0.5 - sz2 * 0.75) * 0.6, 0, 1) * 3) / 3 * 0.18, steep = Math.hypot(sx2, sz2);
    const t = Math.floor(clamp((h - 1100) / 1800, 0, 1) * 6) / 6; let r = lerp(226, 250, t), g = lerp(232, 252, t), b = lerp(222, 255, t);
    if (h < 1350) { r = lerp(205, r, ss(1000, 1350, h)); g = lerp(222, g, ss(1000, 1350, h)); b = lerp(196, b, ss(1000, 1350, h)); }
    if (steep > 0.9) { const q = ss(0.9, 1.5, steep) * 0.6; r = lerp(r, 196, q); g = lerp(g, 196, q); b = lerp(b, 204, q); }
    const fo = mask(x, z, 1) > 0.45 && h < 2300;
    if (fo) { r = 150; g = 196; b = 160; }
    const c0 = Math.floor(h / 100), cR = Math.floor(hg[j * MS + Math.min(MS - 1, i + 1)] / 100), cB = Math.floor(hg[Math.min(MS - 1, j + 1) * MS + i] / 100);
    let cl = 0; if (c0 !== cR || c0 !== cB) cl = Math.max(c0, cR, cB) % 5 === 0 ? 0.45 : 0.2;
    const p = o * 4; d[p] = lerp(r * sh, 110, cl); d[p + 1] = lerp(g * sh, 128, cl); d[p + 2] = lerp(b * sh, 160, cl); d[p + 3] = 255;
  }
  sx.putImageData(sd, 0, 0); mx.drawImage(sb, 0, 0);
  // main road to the col (dog sled route)
  mx.save(); mx.setLineDash([6, 5]); mx.strokeStyle = 'rgba(120,110,100,.8)'; mx.lineWidth = 2;
  for (const [t, g] of OSM.road) { if (t !== 'p') continue; mx.beginPath(); decodeLine(g).forEach(([x, z], i) => { const X = (x + NR) / (2 * NR) * MS, Y = (z + NR) / (2 * NR) * MS; i ? mx.lineTo(X, Y) : mx.moveTo(X, Y); }); mx.stroke(); }
  mx.restore();
  // buildings as small dark blocks
  mx.fillStyle = 'rgba(70,60,80,.75)'; for (const b2 of BOX) { const X = (b2.x + NR) / (2 * NR) * MS, Y = (b2.z + NR) / (2 * NR) * MS; mx.fillRect(X - 1, Y - 1, 2.2, 2.2); }
  { const kk = MS / (2 * NR); mx.lineJoin = mx.lineCap = 'round';
    for (const p of PISTES) { if (!p.area || !['downhill', 'snow_park'].includes(p.type)) continue; const col = PC[p.diff] || PC['']; mx.beginPath(); p.pts.forEach(([x, z], i) => { const X = (x + NR) * kk, Y = (z + NR) * kk; i ? mx.lineTo(X, Y) : mx.moveTo(X, Y); }); mx.closePath(); mx.fillStyle = rgba(col, 0.16); mx.fill(); }
    for (const pass of [0, 1]) for (const p of PISTES) { if (p.area || !['downhill', 'snow_park', 'sled'].includes(p.type)) continue; const col = PC[p.diff] || PC['']; mx.beginPath(); p.pts.forEach(([x, z], i) => { const X = (x + NR) * kk, Y = (z + NR) * kk; i ? mx.lineTo(X, Y) : mx.moveTo(X, Y); }); mx.strokeStyle = pass ? rgba(col, 1) : 'rgba(255,255,255,.9)'; mx.lineWidth = pass ? 2.6 : 5; mx.stroke(); } }
  mx.strokeStyle = '#1b1830'; mx.lineWidth = 1.6; mx.fillStyle = '#1b1830';
  for (const l of LIFTS) { mx.beginPath(); l.path.forEach((p, i) => { const X = (p.x + NR) / (2 * NR) * MS, Y = (p.z + NR) / (2 * NR) * MS; i ? mx.lineTo(X, Y) : mx.moveTo(X, Y); }); mx.stroke(); for (const p of [l.path[0], l.path.at(-1)]) { mx.beginPath(); mx.arc((p.x + NR) / (2 * NR) * MS, (p.z + NR) / (2 * NR) * MS, 2.6, 0, 7); mx.fill(); } }
  mx.font = '700 15px Montserrat, sans-serif'; mx.textAlign = 'center';
  const lab = (t, x, z, c = '#1b1830') => { const X = (x + NR) / (2 * NR) * MS, Y = (z + NR) / (2 * NR) * MS; mx.lineWidth = 4; mx.strokeStyle = 'rgba(255,255,255,.9)'; mx.strokeText(t, X, Y); mx.fillStyle = c; mx.fillText(t, X, Y); };
  for (const l of LB) if (['vil', 'big'].includes(l.cat) || l.cat === 'pk' && Math.abs(l.x) < NR) lab(l.t, l.x, l.z, l.cat === 'pk' ? '#55607f' : '#1b1830');
  mx.font = '600 11px Montserrat, sans-serif';
  for (const l of LB) if (l.cat === 'lift') lab(l.t, l.x, l.z, '#8a4b00');
}
const mini = $('mini'), mn = mini.getContext('2d');
function drawMini() {
  const W = mini.width, k = MS / (2 * NR), span = 2200 * k, cx = (S.x + NR) * k, cz = (S.z + NR) * k;
  mn.save(); mn.clearRect(0, 0, W, W); mn.beginPath(); mn.arc(W / 2, W / 2, W / 2, 0, 7); mn.clip();
  mn.fillStyle = '#334'; mn.fillRect(0, 0, W, W);
  mn.drawImage(mapC, cx - span / 2, cz - span / 2, span, span, 0, 0, W, W);
  mn.translate(W / 2, W / 2); mn.rotate(-S.head + Math.PI); mn.fillStyle = '#ff5fa2'; mn.strokeStyle = '#fff'; mn.lineWidth = 3; mn.beginPath(); mn.moveTo(0, -16); mn.lineTo(11, 12); mn.lineTo(0, 6); mn.lineTo(-11, 12); mn.closePath(); mn.fill(); mn.stroke();
  mn.restore();
}
function toggleMap() { const m = $('map'); m.style.display = m.style.display === 'grid' ? 'none' : 'grid'; }
$('bMap').onclick = toggleMap; mini.onclick = toggleMap;
mapC.addEventListener('click', e => { const r = mapC.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 2 * NR - NR, z = (e.clientY - r.top) / r.height * 2 * NR - NR; teleport(x, z, `Altitude ${Math.round(H(x, z))} m`); toggleMap(); });
$('map').addEventListener('click', e => { if (e.target.id === 'map') toggleMap(); });

// ---------------------------------------------------------------- missions: "aller à", "skier jusqu'à", goûter, traîneau
const norm = s => String(s).toLowerCase().replace(/œ/g, 'oe').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[’'`\-_,.!?;:«»"()·]/g, ' ').replace(/\s+/g, ' ').trim();
const STOP = new Set('le la les l de du des d a au aux jusqu jusque jusqua vers en sur et chez pour moi me je j veux voudrais aller allez allons va vas vais faire fais une un tour balade balader promenade promener puis ensuite pied raquette raquettes ski skis skier skie skiant descendre descend glisser gouter goute manger boire prendre un cafe chocolat crepe dejeuner diner traineau chiens chien husky teleporte teleporter teleportation tp interieur dedans dans rentrer entrer entre rentre emmene emmener amene go part partir rejoindre rejoins file vite'.split(' '));
const stem = t => t.length > 3 ? t.replace(/(es|s|x)$/, '') : t;
const toks = s => norm(s).split(' ').filter(t => t && !STOP.has(t)).map(stem);
const GAZ = [];
function gaz(name, x, z, kind, pri = 0, alias = '') { GAZ.push({ name, x, z, kind, pri, tk: [...new Set(toks(name + ' ' + alias))] }); }
function buildGaz() {
  if (SPOT.ant) { gaz('Chalet de l’Antigel', ...SPOT.ant.terrace, 'ant', 0.6, 'antigel'); }
  if (SPOT.acc) { gaz('L’Accroche-Cœur', ...SPOT.acc.portal, 'acc', 0.6, 'accroche coeur accrochecoeur croque coeur croche hotel saint bernard'); }
  PLACES.forEach(([n, x, z]) => { if (!/Antigel|Accroche/.test(n)) gaz(n, x, z, 'place', 0.4, /Front de neige/.test(n) ? 'la rosiere 1850 station' : /Fort/.test(n) ? 'redoute ruinee fort' : ''); });
  for (const l of LB) if (['vil', 'ham', 'big', 'poi', 'pk'].includes(l.cat) && !/Antigel|Accroche/.test(l.t)) gaz(l.t.replace(/ · \d+ m$/, ''), l.x, l.z, l.cat, l.cat === 'pk' ? -0.2 : 0);
  for (const l of LIFTS) if (l.name) gaz(liftLabel(l), l.path[0].x, l.path[0].z, 'lift', 0.15, l.name);
  const seen = new Set(); for (const p of PISTES) if (p.type === 'downhill' && p.name && !p.area && !seen.has(p.name)) { seen.add(p.name); let pts = p.pts; if (H(...pts[0]) < H(...pts.at(-1))) pts = pts.slice().reverse(); gaz('piste ' + p.name, ...pts[0], 'piste', 0); }
}
function findPlace(q) {
  const qt = toks(q); if (!qt.length) return null; let best = null, bs = 0;
  for (const g of GAZ) {
    let sc = 0, used = 0;
    for (const t of qt) { let m = 0; for (const n of g.tk) { if (n === t) m = Math.max(m, 2); else if (t.length >= 4 && n.length >= 4 && n.slice(0, 4) === t.slice(0, 4)) m = Math.max(m, 1.2); else if (t.length >= 5 && n.includes(t)) m = Math.max(m, 1); } sc += m; if (m) used++; }
    if (!used) continue; sc = sc / (1 + 0.12 * Math.max(0, g.tk.length - used)) + g.pri;
    if (sc > bs) { bs = sc; best = g; }
  }
  return bs >= 1.5 ? best : null;
}
// ---- generic heap
function heap() { const k = [], v = []; return { push(key, val) { k.push(key); v.push(val); let i = k.length - 1; while (i) { const p = (i - 1) >> 1; if (k[p] <= k[i]) break; [k[p], k[i]] = [k[i], k[p]]; [v[p], v[i]] = [v[i], v[p]]; i = p; } }, pop() { const r = v[0], rk = k[0], lk = k.pop(), lv = v.pop(); if (k.length) { k[0] = lk; v[0] = lv; let i = 0; for (;;) { const l = 2 * i + 1, r2 = l + 1; let m = i; if (l < k.length && k[l] < k[m]) m = l; if (r2 < k.length && k[r2] < k[m]) m = r2; if (m === i) break; [k[m], k[i]] = [k[i], k[m]]; [v[m], v[i]] = [v[i], v[m]]; i = m; } } return [rk, r]; }, get size() { return k.length; } }; }
// ---- walking on snowshoes: A* over a terrain grid, buildings blocked
function walkPath(x0, z0, x1, z1) {
  const D = Math.hypot(x1 - x0, z1 - z0), mg = Math.max(250, D * 0.35);
  const minx = Math.min(x0, x1) - mg, minz = Math.min(z0, z1) - mg, maxx = Math.max(x0, x1) + mg, maxz = Math.max(z0, z1) + mg;
  let cs = Math.max(5, D / 180); while ((maxx - minx) / cs * (maxz - minz) / cs > 260000) cs *= 1.2;
  const NW = Math.ceil((maxx - minx) / cs) + 1, NH = Math.ceil((maxz - minz) / cs) + 1, N = NW * NH;
  const hh = new Float32Array(N), blk = new Uint8Array(N);
  for (let j = 0; j < NH; j++) for (let i = 0; i < NW; i++) hh[j * NW + i] = H(minx + i * cs, minz + j * cs);
  for (const b of BOX) { if (b.x < minx - 50 || b.x > maxx + 50 || b.z < minz - 50 || b.z > maxz + 50) continue; const ca = Math.cos(b.a), sa = Math.sin(b.a), r = Math.hypot(b.w, b.d) / 2 + 2;
    for (let j = Math.max(0, Math.floor((b.z - r - minz) / cs)); j <= Math.min(NH - 1, Math.ceil((b.z + r - minz) / cs)); j++) for (let i = Math.max(0, Math.floor((b.x - r - minx) / cs)); i <= Math.min(NW - 1, Math.ceil((b.x + r - minx) / cs)); i++) {
      const x = minx + i * cs - b.x, z = minz + j * cs - b.z, u = x * ca + z * sa, v = -x * sa + z * ca; if (Math.abs(u) < b.w / 2 + 1.5 && Math.abs(v) < b.d / 2 + 1.5) blk[j * NW + i] = 1; } }
  const idx = (x, z) => clamp(Math.round((z - minz) / cs), 0, NH - 1) * NW + clamp(Math.round((x - minx) / cs), 0, NW - 1);
  const s = idx(x0, z0), t = idx(x1, z1); blk[s] = blk[t] = 0;
  const g = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), done = new Uint8Array(N), q = heap();
  const tx = t % NW, tz = (t / NW) | 0; g[s] = 0; q.push(0, s);
  const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]];
  while (q.size) { const [, c] = q.pop(); if (done[c]) continue; done[c] = 1; if (c === t) break; const ci = c % NW, cj = (c / NW) | 0;
    for (const [di, dj] of NB) { const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= NW || j >= NH) continue; const n = j * NW + i; if (blk[n] || done[n]) continue;
      const d = Math.hypot(di, dj) * cs, sl = Math.abs(hh[n] - hh[c]) / d, cost = d * (1 + 6 * sl * sl + (sl > 0.7 ? 20 : 0));
      if (g[c] + cost < g[n]) { g[n] = g[c] + cost; from[n] = c; q.push(g[n] + Math.hypot(i - tx, j - tz) * cs, n); } } }
  if (from[t] < 0 && s !== t) return [[x0, z0], [x1, z1]];
  const cells = []; for (let c = t; c >= 0; c = from[c]) cells.push(c); cells.reverse();
  let pts = cells.map(c => [minx + (c % NW) * cs, minz + ((c / NW) | 0) * cs]); pts[0] = [x0, z0]; pts[pts.length - 1] = [x1, z1];
  return chaikin(pts, 2);
}
function chaikin(p, it) { for (let k = 0; k < it; k++) { if (p.length < 3) return p; const o = [p[0]]; for (let i = 0; i < p.length - 1; i++) { const [a, b] = [p[i], p[i + 1]]; o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); } o.push(p.at(-1)); p = o; } return p; }
function densify(p, step) { const o = [p[0]]; for (let i = 1; i < p.length; i++) { const [a, b] = [p[i - 1], p[i]], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step)); for (let k = 1; k <= n; k++) o.push([lerp(a[0], b[0], k / n), lerp(a[1], b[1], k / n)]); } return o; }
// ---- ski network: pistes oriented downhill + lifts + short skating links
let SG = null;
function skiGraph() {
  if (SG) return SG;
  const X = [], Z = [], Wy = [], adj = [], add = (x, z, w) => { X.push(x); Z.push(z); Wy.push(w); adj.push([]); return X.length - 1; }, E = (a, b, c, m, l) => adj[a].push([b, c, m, l]);
  let wid = 0;
  for (const p of PISTES) { if (p.type !== 'downhill' || p.area) continue; let pts = densify(p.pts, 25); if (H(...pts[0]) < H(...pts.at(-1))) pts = pts.slice().reverse();
    const f = ['advanced', 'expert', 'freeride'].includes(p.diff) ? 1.6 : p.diff === 'intermediate' ? 1.15 : 1; let prev = -1; wid++;
    for (const [x, z] of pts) { const n = add(x, z, wid); if (prev >= 0) { const d = Math.hypot(x - X[prev], z - Z[prev]), rise = H(x, z) - H(X[prev], Z[prev]); E(prev, n, d / 12 * f + Math.max(0, rise) * 2, 'ski'); } prev = n; } }
  const nP = X.length;
  for (const l of LIFTS) { wid++; const a = add(l.path[0].x, l.path[0].z, wid), b = add(l.path.at(-1).x, l.path.at(-1).z, wid); E(a, b, l.len / l.spd + 45, 'lift', l); }
  const cell = 60, hash = new Map(); X.forEach((x, i) => { const k = Math.floor(x / cell) + ',' + Math.floor(Z[i] / cell); if (!hash.has(k)) hash.set(k, []); hash.get(k).push(i); });
  const near = (x, z, r, cb) => { const r1 = Math.ceil(r / cell), cx = Math.floor(x / cell), cz = Math.floor(z / cell); for (let i = -r1; i <= r1; i++) for (let j = -r1; j <= r1; j++) { const a = hash.get((cx + i) + ',' + (cz + j)); if (a) for (const n of a) { const d = Math.hypot(X[n] - x, Z[n] - z); if (d < r) cb(n, d); } } };
  const link = (a, b, d) => { const rise = H(X[b], Z[b]) - H(X[a], Z[a]); if (rise < 25) E(a, b, d / 2.5 + Math.max(0, rise) * 2 + 4, 'skate'); };
  for (let a = 0; a < X.length; a++) { const R = a >= nP ? 160 : 45, best = new Map();
    near(X[a], Z[a], R, (b, d) => { if (Wy[b] === Wy[a]) return; const cur = best.get(Wy[b]); if (!cur || cur[1] > d) best.set(Wy[b], [b, d]); });
    for (const [, [b, d]] of best) { link(a, b, d); if (a >= nP && b < nP) link(b, a, d); } }
  return SG = { X, Z, adj, near, N: X.length };
}
function graphRoute(G, starts, goals) { // starts: [[node, cost]], goals: Map node -> extra
  const g = new Float64Array(G.N).fill(Infinity), from = new Int32Array(G.N).fill(-1), fe = new Array(G.N), q = heap();
  for (const [n, c] of starts) if (c < g[n]) { g[n] = c; q.push(c, n); }
  let bestN = -1, bestC = Infinity;
  while (q.size) { const [k, n] = q.pop(); if (k > g[n]) continue; if (k >= bestC) break;
    if (goals.has(n) && k + goals.get(n) < bestC) { bestC = k + goals.get(n); bestN = n; }
    for (const e of G.adj[n]) { const c = k + e[1]; if (c < g[e[0]]) { g[e[0]] = c; from[e[0]] = n; fe[e[0]] = e; q.push(c, e[0]); } } }
  if (bestN < 0) return null;
  const seq = []; for (let n = bestN; n >= 0; n = from[n]) seq.push([n, fe[n]]); seq.reverse(); return seq;
}
function skiLegs(x0, z0, x1, z1) {
  const G = skiGraph(), starts = [], goals = new Map();
  G.near(x0, z0, 700, (n, d) => starts.push([n, d / 1.2]));
  G.near(x1, z1, 250, (n, d) => goals.set(n, d / 2.5));
  if (!starts.length || !goals.size) return null;
  const seq = graphRoute(G, starts, goals); if (!seq) return null;
  const legs = [{ m: 'walk', pts: walkPath(x0, z0, G.X[seq[0][0]], G.Z[seq[0][0]]), why: 'Vers le départ, skis sur l’épaule' }];
  let cur = null;
  for (let i = 1; i < seq.length; i++) { const [n, e] = seq[i], p = [G.X[n], G.Z[n]];
    if (e[2] === 'lift') { cur = null; legs.push({ m: 'lift', l: e[3], why: liftLabel(e[3]) }); continue; }
    if (!cur) { cur = { m: 'ski', pts: [[G.X[seq[i - 1][0]], G.Z[seq[i - 1][0]]]], why: 'Descente' }; legs.push(cur); }
    cur.pts.push(p); }
  const last = seq.at(-1)[0]; if (Math.hypot(G.X[last] - x1, G.Z[last] - z1) > 8) { if (!cur) { cur = { m: 'ski', pts: [[G.X[last], G.Z[last]]], why: 'Arrivée' }; legs.push(cur); } cur.pts.push([x1, z1]); }
  for (const L of legs) if (L.m === 'ski') { L.pts = chaikin(densify(L.pts, 12), 2); L.why = pisteNameOf(L.pts) || L.why; }
  return legs.filter(L => L.m !== 'walk' || Math.hypot(L.pts[0][0] - L.pts.at(-1)[0], L.pts[0][1] - L.pts.at(-1)[1]) > 15);
}
function pisteNameOf(pts) { const cnt = new Map(); for (let k = 0; k < pts.length; k += 6) { const [x, z] = pts[k]; let best = null, bd = 30; for (const p of PISTES) { if (!p.name || p.type !== 'downhill') continue; for (let i = 1; i < p.pts.length; i++) { const [x1, z1] = p.pts[i - 1], [x2, z2] = p.pts[i], vx = x2 - x1, vz = z2 - z1, t = clamp(((x - x1) * vx + (z - z1) * vz) / (vx * vx + vz * vz || 1), 0, 1), d = Math.hypot(x - x1 - vx * t, z - z1 - vz * t); if (d < bd) { bd = d; best = p.name; } } } if (best) cnt.set(best, (cnt.get(best) || 0) + 1); }
  const names = [...cnt.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map(e => e[0]); return names.length ? 'Piste ' + names.join(' puis ') : ''; }
// ---- roads for the dog sled
let RG = null;
function roadGraph() {
  if (RG) return RG; const X = [], Z = [], adj = [], key = new Map(), id = (x, z) => { const k = x + ',' + z; if (!key.has(k)) { key.set(k, X.length); X.push(x); Z.push(z); adj.push([]); } return key.get(k); };
  const PN = new Set(); for (const [t, g] of OSM.road) { const pts = decodeLine(g), f = { p: 1, s: 1, r: 1.4, u: 1.3, t: 1.6 }[t] || 1.5; for (let i = 1; i < pts.length; i++) { const a = id(...pts[i - 1]), b = id(...pts[i]); const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]) * f; if (t === 'p') { PN.add(a); PN.add(b); } adj[a].push([b, d, 'road']); adj[b].push([a, d, 'road']); } }
  const nearest = (x, z, onlyP) => { let b = -1, bd = 1e9; for (let i = 0; i < X.length; i++) { if (onlyP && !PN.has(i)) continue; const d = Math.hypot(X[i] - x, Z[i] - z); if (d < bd) { bd = d; b = i; } } return [b, bd]; };
  return RG = { X, Z, adj, N: X.length, nearest };
}
const COL = [-160, -1560], SLED0 = [-2620, 3560];
function sledLegs(x1, z1) {
  const G = roadGraph(); let [s, sd] = G.nearest(S.x, S.z, true); const legs = [];
  if (sd > 150) { const [s2] = G.nearest(...SLED0, true); s = s2; legs.push({ m: 'tp', x: G.X[s] + 6, z: G.Z[s] + 6, why: 'Les chiens vous attendent sur la route du col' }); }
  else if (sd > 10) legs.push({ m: 'walk', pts: walkPath(S.x, S.z, G.X[s], G.Z[s]), why: 'Vers l’attelage' });
  const [t] = G.nearest(x1, z1), seq = graphRoute(G, [[s, 0]], new Map([[t, 0]]));
  if (!seq || seq.length < 2) return null;
  legs.push({ m: 'sled', pts: chaikin(densify(seq.map(([n]) => [G.X[n], G.Z[n]]), 8), 2), why: 'Balade en traîneau à chiens' });
  return legs;
}
// ---- parse a command
function plan(cmdText, forceMode, target) {
  const q = norm(cmdText || '');
  let mode = forceMode || (/\b(traineau\w*|chien\w*|husk\w*|attelage)\b/.test(q) ? 'sled' : /\b(gout\w*|mang\w*|boire|bois|cafe|chocolat\w*|crepe\w*|dejeun\w*|diner|apero|vin chaud|pause)\b/.test(q) ? 'eat' : /\b(entr\w*|rentr\w*|interieur|dedans|chambre)\b/.test(q) ? 'enter' : /\b(teleport\w*|tele ?transport\w*|tp)\b/.test(q) ? 'tp' : /\b(ski\w*|descend\w*|glisse\w*)\b/.test(q) ? 'ski' : 'walk');
  let dst = target || findPlace(q);
  if ((mode === 'eat' || mode === 'enter') && (!dst || !['ant', 'acc'].includes(dst.kind))) { const k = mode === 'enter' ? 'acc' : (dst ? (Math.hypot(dst.x - SPOT.ant.x, dst.z - SPOT.ant.z) < Math.hypot(dst.x - SPOT.acc.x, dst.z - SPOT.acc.z) ? 'ant' : 'acc') : (Math.hypot(S.x - SPOT.ant.x, S.z - SPOT.ant.z) < Math.hypot(S.x - SPOT.acc.x, S.z - SPOT.acc.z) ? 'ant' : 'acc')); dst = GAZ.find(g => g.kind === k); }
  if (mode === 'sled' && !dst) dst = { name: 'Col du Petit-Saint-Bernard', x: COL[0], z: COL[1] };
  if (!dst) return { err: 'Je n’ai pas reconnu le lieu. Essayez par exemple « aller à l’Antigel » ou « skier jusqu’à Roches Noires ».' };
  const d = Math.hypot(dst.x - S.x, dst.z - S.z), name = dst.name;
  let legs = [], label = '';
  const goTo = (x, z, ski) => { if (ski) { const L = skiLegs(S.x, S.z, x, z); if (L) return L; }
    if (Math.hypot(x - S.x, z - S.z) > 5000) return [{ m: 'tp', x, z, why: 'Trop loin à pied : téléportation' }];
    return [{ m: 'walk', pts: walkPath(S.x, S.z, x, z), why: 'En raquettes' }]; };
  if (mode === 'tp') { legs = [{ m: 'tp', x: dst.x, z: dst.z, why: 'Téléportation' }]; label = `Téléportation : ${name}`; }
  else if (mode === 'ski') { const L = skiLegs(S.x, S.z, dst.x, dst.z); if (!L) return { err: `Pas d’itinéraire à ski trouvé vers ${name}.` }; legs = L; label = `Skier jusqu’à ${name.replace(/^piste /, 'la piste ')}`; }
  else if (mode === 'walk') { legs = goTo(dst.x, dst.z, false); label = `${d > 5000 ? 'Aller' : 'En raquettes'} jusqu’à ${name}`; }
  else if (mode === 'sled') { const L = sledLegs(dst.x, dst.z); if (!L) return { err: 'Pas de route pour le traîneau vers ce lieu.' }; legs = L; label = `Traîneau à chiens jusqu’à ${name}`; }
  else if (dst.kind === 'ant') { const ski = /\bski/.test(q) || S.ski && !/pied|raquet|march/.test(q); legs = goTo(...SPOT.ant.terrace, ski); legs.push({ m: 'walk', pts: [SPOT.ant.terrace, SPOT.ant.seat.slice(0, 2)], why: 'Sur la terrasse' }); legs.push({ m: 'sit', why: 'Goûter sur la terrasse de l’Antigel' }); label = 'Goûter à l’Antigel'; }
  else { const ski = /\bski/.test(q); legs = goTo(...SPOT.acc.portal, ski); legs.push({ m: 'walk', pts: [SPOT.acc.portal, SPOT.acc.door], why: 'Bonjour au Saint-Bernard' }); legs.push({ m: 'inside', k: 'acc', why: 'À l’intérieur' }); label = mode === 'enter' ? 'Rentrer à l’Accroche-Cœur' : 'Goûter à l’Accroche-Cœur'; }
  return { legs, label };
}
// ---- run a mission
const LEGV = { walk: 1.35, sled: 6.5 };
function legLen(L) { if (!L.pts) return 0; if (!L.cum) { L.cum = [0]; for (let i = 1; i < L.pts.length; i++) L.cum.push(L.cum[i - 1] + Math.hypot(L.pts[i][0] - L.pts[i - 1][0], L.pts[i][1] - L.pts[i - 1][1])); } return L.cum.at(-1); }
function polyAt(L, s) { s = clamp(s, 0, L.cum.at(-1)); let i = 1; while (i < L.cum.length - 1 && L.cum[i] < s) i++; const a = L.pts[i - 1], b = L.pts[i], t = (s - L.cum[i - 1]) / (L.cum[i] - L.cum[i - 1] || 1); return [lerp(a[0], b[0], t), lerp(a[1], b[1], t)]; }
function legTime(L) { return L.m === 'lift' ? L.l.len / L.l.spd : L.m === 'ski' ? legLen(L) / 10 : L.pts ? legLen(L) / LEGV[L.m] : 0; }
function runCmd(text, mode, target) {
  if (!SPOT.ant || !SPOT.acc) return toast('Lieux indisponibles');
  if (!GAZ.length) buildGaz();
  const p = plan(text, mode, target); if (p.err) { toast(p.err); $('mmsg').textContent = p.err; return false; }
  if (!p.legs.length) { toast('Vous y êtes déjà !'); return false; }
  const T0 = p.legs.reduce((a, L) => a + legTime(L), 0);
  startMission(p, T0 < 40 ? 1 : T0 < 200 ? 4 : T0 < 600 ? 10 : 25); return true;
}
function startMission(p, speed) {
  closeInside(); S.sit = false; S.ride = null; S.drone = false; S.air = false; S.vy = 0;
  Object.assign(M, { legs: p.legs, i: -1, label: p.label, active: true, speed, t: 0, v: 0 });
  $('mtitle').textContent = p.label; $('mbar').style.display = 'flex'; setSpeedChips(); nextLeg();
  for (const id of ['menu', 'help']) $(id).style.display = 'none';
}
function nextLeg() {
  M.i++; M.s = 0; M.t = 0; const L = M.legs[M.i];
  sledG.visible = false; S.sit = false; S.ride = null;
  if (!L) return endMission(true);
  $('mstep').textContent = `Étape ${M.i + 1}/${M.legs.length} · ${L.why || ''}`;
  if (L.m === 'tp') { teleport(L.x, L.z); toast(L.why); return nextLeg(); }
  if (L.m === 'inside') { enterInside(L.k); return endMission(true); }
  if (L.pts) legLen(L);
  if (L.m === 'ski') { S.ski = true; M.v = Math.max(M.v, 4); } else if (L.m === 'walk') S.ski = false;
  if (L.m === 'lift') { S.ski = true; S.ride = { l: L.l, s: 0 }; toast(liftLabel(L.l)); }
  if (L.m === 'sit') toast('Pause goûter : chocolat chaud et crêpe sur la terrasse');
  if (L.m === 'sled') toast('Les chiens tirent ! En route vers le col');
  $('bMode').textContent = S.ski ? 'À pied' : 'Skis';
}
function endMission(ok) {
  if (!M.active) return; M.active = false; $('mbar').style.display = 'none'; sledG.visible = false; S.ride = null;
  if (ok && M.legs.at(-1)?.m !== 'inside') toast(M.legs.at(-1)?.m === 'sit' ? 'Bon goûter ! Bougez pour repartir' : 'Arrivé ! Vous reprenez la main');
  refreshNearB();
}
function stopMission(msg) { if (!M.active) return; M.active = false; $('mbar').style.display = 'none'; sledG.visible = false; S.ride = null; S.sit = false; if (msg) toast(msg); }
function stepMission(dt) {
  const L = M.legs[M.i]; if (!L) return endMission(true);
  const k = M.speed; S.air = false;
  if (L.m === 'lift') {
    const l = L.l; M.s += l.spd * dt * k * 1.5; S.ride.s = M.s;
    const [x, y, z, r] = liftAt(l, M.s, 2.2); S.cab = [x, y, z, r]; S.x = x; S.z = z; S.y = y - (l.kind === 'chair' ? 2.8 : 4.6); S.head = r; S.speed = 0; S.vx = S.vz = 0;
    if (M.s >= l.len) { const [ex, , ez] = liftAt(l, l.len, 0); S.x = ex; S.z = ez; S.y = Hs(ex, ez); nextLeg(); } return;
  }
  if (L.m === 'sit') {
    const [x, z, y, h] = SPOT.ant.seat; S.x = x; S.z = z; S.y = y; S.head = h; S.sit = true; S.ski = false; S.speed = 0; M.t += dt;
    if (M.t > 6) { M.active = false; $('mbar').style.display = 'none'; toast('Bon goûter ! Bougez pour repartir'); } return;
  }
  const len = L.cum.at(-1);
  let v;
  if (L.m === 'ski') { const [ax, az] = polyAt(L, M.s), [bx, bz] = polyAt(L, M.s + 12), drop = (H(ax, az) - H(bx, bz)) / 12; v = clamp(4 + drop * 48, 3.2, 18); M.v = lerp(M.v, v, 1 - Math.exp(-dt * k * 0.8)); v = M.v; }
  else v = LEGV[L.m];
  const ek = Math.min(k, 260 / v); M.s += v * dt * ek;
  const [x, z] = polyAt(L, M.s), [lx, lz] = polyAt(L, M.s + Math.max(4, v * 0.8)), th = Math.atan2(lx - x, lz - z);
  const dh = angD(th, S.head); S.head += dh * (1 - Math.exp(-dt * Math.min(ek, 6) * 5));
  S.steer = lerp(S.steer, clamp(-dh * 4, -1, 1), 1 - Math.exp(-dt * 6));
  S.x = x; S.z = z; S.speed = v; S.vx = Math.sin(S.head) * v; S.vz = Math.cos(S.head) * v;
  if (L.m === 'ski') { S.ski = true; S.y = Hs(x, z); emitSnow(v * (Math.abs(S.steer) * 0.6 + 0.25) * dt * 6); }
  else if (L.m === 'walk') { S.ski = false; S.y = gY(x, z); S.walkT += v * dt * Math.min(ek, 2.5) * 2.2; }
  else if (L.m === 'sled') { S.ski = false; S.sit = true; S.y = Hs(x, z) + 0.35; placeSled(dt * Math.min(ek, 3)); emitSnow(2 * dt * 6); }
  if (M.s >= len) nextLeg();
}
// ---- dog sled model
const sledG = new THREE.Group(); scene.add(sledG); sledG.visible = false;
const sledBody = new THREE.Group(); sledG.add(sledBody);
{ const wood = MAT(0x9a6b3c, 0.8), red = MAT(0xc8202a, 0.7);
  for (const s of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 2.4), MAT(0x333333, 0.5)); r.position.set(s * 0.35, 0.03, -0.2); sledBody.add(r); }
  const bas = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.3, 1.3), red); bas.position.set(0, 0.3, 0); sledBody.add(bas);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.9, 0.08), wood); back.position.set(0, 0.75, -0.65); sledBody.add(back);
  const hb = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.06, 0.06), wood); hb.position.set(0, 1.3, -0.95); sledBody.add(hb); }
const HUSK = []; for (let i = 0; i < 6; i++) { const d = makeDog(i % 2 ? 0x5d6066 : 0x3b3d42, 0xf2f2f2, 0.85); d.tail.rotation.x = -0.9; sledG.add(d.g); HUSK.push(d); }
const lineG = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 1), MAT(0x2a6fd0)); sledG.add(lineG);
let sledT = 0;
function placeSled(dt) {
  sledG.visible = true; sledT += dt * 9; const hx = Math.sin(S.head), hz = Math.cos(S.head), rx = Math.cos(S.head), rz = -Math.sin(S.head);
  sledG.position.set(0, 0, 0); sledBody.position.set(S.x, Hs(S.x, S.z), S.z); sledBody.rotation.y = S.head;
  HUSK.forEach((d, i) => { const row = Math.floor(i / 2), side = i % 2 ? 1 : -1, f = 2.2 + row * 1.3, x = S.x + hx * f + rx * side * 0.45, z = S.z + hz * f + rz * side * 0.45;
    d.g.position.set(x, Hs(x, z), z); d.g.rotation.y = S.head; d.legs.forEach((l, j) => l.rotation.x = Math.sin(sledT + i + (j % 2 ? Math.PI : 0) + (j > 1 ? 1.2 : 0)) * 0.7); d.head.rotation.x = Math.sin(sledT * 0.5 + i) * 0.08; });
  const f2 = 2.2 + 2 * 1.3; lineG.position.set(S.x + hx * (0.5 + f2) / 2, Hs(S.x, S.z) + 0.5, S.z + hz * (0.5 + f2) / 2); lineG.rotation.y = S.head; lineG.scale.z = f2;
}
// ---- interiors (photos by Laurent)
const INS = { acc: { img: 'tex/acc_room.jpg', pano: true, t: 'L’Accroche-Cœur · à l’intérieur', s: 'Goûter au chaud, avec vue sur les pistes. Glissez pour regarder la chambre à 360°.' },
  ant: { img: 'tex/ant_inside.jpg', pano: false, t: 'Chalet de l’Antigel · la salle', s: 'La cheminée suspendue et les grandes tablées. Glissez pour regarder autour.' } };
let insideK = null, panoX = 0, panoDrag = null;
function enterInside(k) { const I = INS[k], el = $('pano'); insideK = k; el.style.backgroundImage = `url(${I.img})`; el.style.backgroundRepeat = I.pano ? 'repeat-x' : 'no-repeat'; el.style.backgroundSize = I.pano ? 'auto 100%' : 'cover'; panoX = 0; el.style.backgroundPosition = I.pano ? '0 0' : 'center'; $('ititle').textContent = I.t; $('itext').textContent = I.s; $('inside').style.display = 'block'; }
function closeInside() { if (!insideK) return; insideK = null; $('inside').style.display = 'none'; }
{ const el = $('pano'); el.addEventListener('pointerdown', e => { panoDrag = e.clientX; el.setPointerCapture(e.pointerId); }); el.addEventListener('pointermove', e => { if (panoDrag === null) return; panoX += e.clientX - panoDrag; panoDrag = e.clientX; if (INS[insideK]?.pano) el.style.backgroundPosition = `${panoX}px 0`; else el.style.backgroundPosition = `calc(50% + ${clamp(panoX, -400, 400)}px) center`; }); el.addEventListener('pointerup', () => panoDrag = null);
  $('bOut').onclick = () => { closeInside(); toast('De retour dehors'); }; }
function nearDoor() { for (const k of ['acc', 'ant']) { const s = SPOT[k]; if (s && Math.hypot(s.door[0] - S.x, s.door[1] - S.z) < 7) return k; } return null; }
// ---- per-frame world animation: Saint-Bernard
let dogMet = false;
function updateWorld(dt) {
  if (dogSB) { const g = dogSB.g, d = Math.hypot(S.x - g.position.x, S.z - g.position.z);
    dogSB.tail.rotation.z = Math.sin(now * (d < 12 ? 14 : 4)) * (d < 12 ? 0.6 : 0.25);
    const want = d < 25 ? clamp(angD(Math.atan2(S.x - g.position.x, S.z - g.position.z), g.rotation.y), -1, 1) : Math.sin(now * 0.3) * 0.3;
    dogSB.head.rotation.y = lerp(dogSB.head.rotation.y, want, 1 - Math.exp(-dt * 3)); dogSB.head.rotation.x = d < 12 ? Math.sin(now * 3) * 0.05 : 0;
    if (d < 7 && !dogMet) { dogMet = true; toast('Le Saint-Bernard de l’Accroche-Cœur remue la queue'); } if (d > 30) dogMet = false; }
  if (!M.active) sledG.visible = false;
}
// ---- UI
let goMode = 'tp';
$('modes').onclick = e => { const b = e.target.closest('button'); if (!b) return; goMode = b.dataset.m; for (const x of $('modes').children) x.classList.toggle('on', x === b); };
$('cmdf').onsubmit = e => { e.preventDefault(); const v = $('cmd').value.trim(); if (v) runCmd(v); };
$('cmdex').onclick = e => { const b = e.target.closest('button'); if (!b) return; $('cmd').value = b.textContent; runCmd(b.textContent); };
const SPEEDCH = [1, 4, 10, 25];
function setSpeedChips() { $('mspd').innerHTML = SPEEDCH.map(s => `<button data-s="${s}" class="${s === M.speed ? 'on' : ''}">×${s}</button>`).join(''); }
$('mspd').onclick = e => { const b = e.target.closest('button'); if (!b) return; M.speed = +b.dataset.s; setSpeedChips(); };
$('mcam').onclick = () => { M.cine = !M.cine; $('mcam').textContent = M.cine ? 'Caméra ciné' : 'Caméra suivie'; };
$('mstop').onclick = () => stopMission('Vous reprenez la main');
$('rbar').onclick = e => { const b = e.target.closest('button'); if (b) setRideK(+b.dataset.k); };

// ---------------------------------------------------------------- info line
function nearestName() {
  let best = 'Montagne', bd = 1e9; for (const l of LB) { if (l.cat === 'ps' || l.cat === 'pk') continue; const d = Math.hypot(l.x - S.x, l.z - S.z) * (l.cat === 'vil' ? 0.5 : 1); if (d < bd) { bd = d; best = l.t; } }
  let piste = ''; if (S.ski) { let pd = 30; for (const p of PISTES) { if (p.type !== 'downhill' || !p.name) continue; for (let i = 1; i < p.pts.length; i++) { const [x1, z1] = p.pts[i - 1], [x2, z2] = p.pts[i]; const vx = x2 - x1, vz = z2 - z1, t = clamp(((S.x - x1) * vx + (S.z - z1) * vz) / (vx * vx + vz * vz || 1), 0, 1), d = Math.hypot(S.x - x1 - vx * t, S.z - z1 - vz * t); if (d < pd) { pd = d; piste = p.name; } } } }
  return [best, piste];
}


// ---------------------------------------------------------------- tracks in the snow: ski grooves and snowshoe prints
const TRK = (() => {
  const mk = (draw) => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); draw(x); const t = new THREE.CanvasTexture(c); return t; };
  const groove = mk(x => { const g = x.createLinearGradient(0, 0, 64, 0); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.3, 'rgba(255,255,255,1)'); g.addColorStop(0.7, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); });
  const print = mk(x => { const g = x.createRadialGradient(32, 32, 4, 32, 32, 30); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.75, 'rgba(255,255,255,.9)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.ellipse(32, 32, 30, 30, 0, 0, 7); x.fill(); });
  const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
  const mat = (t, op) => new THREE.MeshBasicMaterial({ color: 0x6f80a8, alphaMap: t, transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 });
  const ski = new THREE.InstancedMesh(geo, mat(groove, 0.8), 5000), shoe = new THREE.InstancedMesh(geo, mat(print, 0.65), 1600);
  for (const m of [ski, shoe]) { m.count = 0; m.frustumCulled = false; m.renderOrder = 1; scene.add(m); }
  return { ski, shoe, si: 0, hi: 0, last: null, side: 1, acc: 0 };
})();
function trackPut(m, idx, x, z, hd, w, len, ySrc) {
  const y = H(x, z) + 0.04, [dx, dz] = gradH(x, z, 1);
  const n = new THREE.Vector3(-dx, 1, -dz).normalize(), f = new THREE.Vector3(Math.sin(hd), 0, Math.cos(hd)); f.addScaledVector(n, -f.dot(n)).normalize();
  const r = new THREE.Vector3().crossVectors(n, f);
  const M4 = new THREE.Matrix4().makeBasis(r.multiplyScalar(w), n, f.multiplyScalar(len)); M4.setPosition(x, y, z);
  m.setMatrixAt(idx, M4); m.instanceMatrix.needsUpdate = true;
}
function updateTracks() {
  const T = TRK, on = !S.air && !S.ride && !S.sit && !S.drone && season < 0.5 && H(S.x, S.z) > 1150;
  if (!on || !T.last) { T.last = on ? [S.x, S.z] : null; return; }
  const dx = S.x - T.last[0], dz = S.z - T.last[1], d = Math.hypot(dx, dz);
  if (d > 30) { T.last = [S.x, S.z]; return; }
  if (S.ski) {
    if (d < 0.8) return;
    const hd = Math.atan2(dx, dz), mx = T.last[0] + dx / 2, mz = T.last[1] + dz / 2, rx = Math.cos(hd), rz = -Math.sin(hd);
    for (const s2 of [-1, 1]) { trackPut(T.ski, T.si, mx + rx * s2 * 0.17, mz + rz * s2 * 0.17, hd, 0.13, d + 0.05); T.si = (T.si + 1) % T.ski.instanceMatrix.count; }
    T.ski.count = Math.min(T.ski.instanceMatrix.count, Math.max(T.ski.count, T.si || T.ski.instanceMatrix.count));
    T.last = [S.x, S.z];
  } else {
    if (d < 0.75) return;
    const hd = Math.atan2(dx, dz), rx = Math.cos(hd), rz = -Math.sin(hd); T.side = -T.side;
    trackPut(T.shoe, T.hi, S.x + rx * T.side * 0.16, S.z + rz * T.side * 0.16, hd, 0.3, 0.55); T.hi = (T.hi + 1) % T.shoe.instanceMatrix.count;
    T.shoe.count = Math.min(T.shoe.instanceMatrix.count, Math.max(T.shoe.count, T.hi || T.shoe.instanceMatrix.count));
    T.last = [S.x, S.z];
  }
}
// ---------------------------------------------------------------- loop
let now = 0, last = performance.now(), slow = 0;
teleport(...START); S.head = Math.PI * 0.85 + Math.PI; refreshNearB(); updateSun();
camera.position.set(S.x + 10, S.y + 6, S.z + 10);
function frame(t) {
  const dt = clamp((t - last) / 1000, 0, 0.05); last = t; now += dt;
  hour = (hour + dt * tSpeed / 3600 + 24) % 24;
  if (window.__freeze) {} else if (M.active) stepMission(dt); else if (!S.sit) stepPlayer(dt);
  if ((slow++ & 15) === 0) { refreshNearB(); updateCards(); const [n, p] = nearestName(); $('iname').textContent = p ? `Piste ${p}` : n; }
  $('istat').textContent = `${Math.round(S.y)} m · ${S.ride ? liftLabel(S.ride.l) : S.ski ? Math.round(S.speed * 3.6) + ' km/h' + (score ? ` · ${score} pts` : '') : S.drone ? 'drone' : 'à pied'}`;
  updateDetail(S.drone ? cam.free.x : S.x, S.drone ? cam.free.z : S.z);
  updateVeg(S.drone ? cam.free.x : S.x, S.drone ? cam.free.z : S.z);
  placePlayer(dt); placeCamera(dt); updateSpray(dt); updateWorld(dt); placeRide(); updateTracks(); updateSun(); updateShadows();
  tU.uSeason.value = seasonT = lerp(seasonT, season, 1 - Math.exp(-dt * 3));
  tU.uCam.value.copy(camera.position); tU.uTime.value = now;
  sky.position.copy(camera.position);
  updateCarriers(now);
  renderer.render(scene, camera);
  updateLabels(); if ((slow & 3) === 0) drawMini();
  requestAnimationFrame(frame);
}
$('bar').firstElementChild.style.width = '100%';
$('lmsg').textContent = 'Prêt. Il est 15 h 48 ce 12 décembre : le soleil va bientôt rosir les sommets.';
$('start').style.display = 'inline-block';
$('start').onclick = () => { $('load').style.display = 'none'; if (!matchMedia('(max-width:760px),(pointer:coarse)').matches) openP('help'); };
$('bMenu').onclick = () => document.body.classList.toggle('ui-open');
$('clock').onclick = () => document.body.classList.toggle('ui-open');
for (const id of ['bGo', 'bMap', 'bHelp', 'bShow']) $(id).addEventListener('click', () => { if (id !== 'bShow') document.body.classList.remove('ui-open'); });
applyShow();
requestAnimationFrame(frame);
window.__dbg = { player, R, upd: updateTracks, stepMission, runCmd, plan, M, SPOT, GAZ, buildGaz, skiGraph, nextLeg, stepPlayer, keys, S, cam, teleport, setHour: h => { hour = h; tSpeed = 0; }, toggleSeason, toggleSki, takeLift, LIFTS, H };
