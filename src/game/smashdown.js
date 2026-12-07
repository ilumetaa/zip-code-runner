import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { createAvatar } from './avatar.js';
import { createWindFx } from './windFx.js';
import { buildWeaponModels } from './weaponModels.js';
import { createInventory, SLOT_COUNT } from './inventory.js';
import { createMultiplayer } from './multiplayer.js';

let booted = false;

export function bootSmashdown() {
  if (booted) return;
  booted = true;

/* ============================== settings ============================== */
const SETTINGS_KEY = 'smashdown-settings-v1';
const DEFAULT_SETTINGS = Object.freeze({
  fov: 75,
  sensitivity: 1,
  invertY: false,
  cameraDistance: 3.15,
  cameraView: 'third',
  autoResolution: true,
  renderScale: 1,
  msaa: 4,
  renderDistance: 430,
  graphicsPreset: 'balanced',
  bloom: true,
  bloomStrength: 0.42,
  shadows: 'high',
  textureQuality: 'high',
  brightness: 1,
  vignette: true,
  hudOpacity: 1,
  volume: 0.45,
});
// Multiplayer hooks. `mp` is inert (active === false) until the player joins a room from the menu.
const mp = { active: false, silent: false, isHost: true, ragActive: false, remoteFx: false };
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const clampSetting = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const choiceSetting = (value, choices, fallback) => choices.includes(value) ? value : fallback;
const boolSetting = (value, fallback) => typeof value === 'boolean' ? value : fallback;
function normalizeSettings(input = {}) {
  const merged = { ...DEFAULT_SETTINGS, ...(input && typeof input === 'object' ? input : {}) };
  return {
    fov: clampSetting(merged.fov, 55, 115, DEFAULT_SETTINGS.fov),
    sensitivity: clampSetting(merged.sensitivity, 0.4, 2, DEFAULT_SETTINGS.sensitivity),
    invertY: boolSetting(merged.invertY, DEFAULT_SETTINGS.invertY),
    cameraDistance: clampSetting(merged.cameraDistance, 2.2, 4.5, DEFAULT_SETTINGS.cameraDistance),
    cameraView: choiceSetting(merged.cameraView, ['third', 'first'], DEFAULT_SETTINGS.cameraView),
    autoResolution: boolSetting(merged.autoResolution, DEFAULT_SETTINGS.autoResolution),
    renderScale: clampSetting(merged.renderScale, 0.45, 1.25, DEFAULT_SETTINGS.renderScale),
    msaa: [0, 2, 4].includes(Number(merged.msaa)) ? Number(merged.msaa) : DEFAULT_SETTINGS.msaa,
    renderDistance: clampSetting(merged.renderDistance, 150, 650, DEFAULT_SETTINGS.renderDistance),
    graphicsPreset: choiceSetting(merged.graphicsPreset, ['performance', 'balanced', 'quality', 'ultra', 'custom'], DEFAULT_SETTINGS.graphicsPreset),
    bloom: boolSetting(merged.bloom, DEFAULT_SETTINGS.bloom),
    bloomStrength: clampSetting(merged.bloomStrength, 0, 1, DEFAULT_SETTINGS.bloomStrength),
    shadows: choiceSetting(merged.shadows, ['off', 'low', 'high'], DEFAULT_SETTINGS.shadows),
    textureQuality: choiceSetting(merged.textureQuality, ['low', 'medium', 'high', 'ultra'], DEFAULT_SETTINGS.textureQuality),
    brightness: clampSetting(merged.brightness, 0.7, 1.3, DEFAULT_SETTINGS.brightness),
    vignette: boolSetting(merged.vignette, DEFAULT_SETTINGS.vignette),
    hudOpacity: clampSetting(merged.hudOpacity, 0.4, 1, DEFAULT_SETTINGS.hudOpacity),
    volume: clampSetting(merged.volume, 0, 1, DEFAULT_SETTINGS.volume),
  };
}
function loadSettings() {
  try { return normalizeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); }
  catch (e) { return normalizeSettings(); }
}
let settings = loadSettings();
function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
}
function textureAnisotropy() {
  const max = renderer.capabilities.getMaxAnisotropy();
  if (settings.textureQuality === 'low') return 1;
  if (settings.textureQuality === 'medium') return Math.min(4, max);
  if (settings.textureQuality === 'ultra') return max;
  return Math.min(8, max);
}

/* ============================== constants ============================== */
const VS = 0.2, SX = 192, SY = 64, SZ = 192;
// The house, shed and warehouse are built in their original 128-voxel footprint and then shifted
// by MOFF so they sit in the middle of the larger grid that Downtown now fills.
const MOFF = 32;
const STRX = 1, STRZ = SX, STRY = SX * SZ, N = SX * SY * SZ;
const OX = -SX * VS / 2, OZ = -SZ * VS / 2;
const STR = [STRX, STRY, STRZ];
const GRAV = 20;
const AIR = 0, WOOD = 1, DARKWOOD = 2, BRICK = 3, CONCRETE = 4, GLASS = 5, ROOF = 6, PLASTER = 7, LEAVES = 8,
  TRUNK = 9, METAL = 10, TNT = 11, FABRIC = 12, LAMP = 13, FLOOR = 14, TRIM = 15, BEDROCK = 255;

const COLR = new Float32Array(256), COLG = new Float32Array(256), COLB = new Float32Array(256);
const HARD = new Float32Array(256).fill(1), FLAM = new Float32Array(256), VALUE = new Float32Array(256);
const KIND = new Uint8Array(256), OCC = new Uint8Array(256);
function defMat(id, hex, hard, flam, value, kind = 0) {
  const c = new THREE.Color(hex);
  COLR[id] = c.r; COLG[id] = c.g; COLB[id] = c.b;
  HARD[id] = hard; FLAM[id] = flam; VALUE[id] = value; KIND[id] = kind; OCC[id] = kind === 1 ? 0 : 1;
}
defMat(WOOD, 0xa63c2c, 1, 4, 12);
defMat(DARKWOOD, 0x6b4a2e, 1.1, 5, 14);
defMat(BRICK, 0xa2583f, 2, 0, 20);
defMat(CONCRETE, 0x9a9c9e, 3, 0, 25);
defMat(GLASS, 0xcdeeff, 0.4, 0, 45, 1);
defMat(ROOF, 0x3b414d, 1.2, 0, 16);
defMat(PLASTER, 0xe9e4d8, 0.9, 0, 10);
defMat(LEAVES, 0x4f9a3c, 0.4, 1.5, 2);
defMat(TRUNK, 0x5a4028, 1.4, 6, 6);
defMat(METAL, 0x7d8790, 3.5, 0, 40);
defMat(TNT, 0xd23a2a, 1, 0.7, 60);
defMat(FABRIC, 0x3f6fb5, 0.8, 2.5, 18);
defMat(LAMP, 0xffe2a0, 0.5, 0, 30, 2);
defMat(FLOOR, 0xb98d5a, 1, 4, 10);
defMat(TRIM, 0xf1eee6, 1, 4, 12);
const ASPHALT = 16, ROADPAINT = 17, CARDBOARD = 18;
defMat(ASPHALT, 0x41454e, 2.2, 0, 14);
defMat(ROADPAINT, 0xf2e09a, 0.5, 0, 2);
defMat(CARDBOARD, 0xc08a52, 0.5, 6, 6);
const CEDAR = 19, SAGE = 20, TERRA = 21, SANDSTONE = 22, COBBLE = 23, BRASS = 24,
  INK = 25, TURF = 26, TEAL = 27, OCHRE = 28, RUST = 29, BLUEGLASS = 30;
defMat(CEDAR, 0xb77e55, 1.1, 4, 15);
defMat(SAGE, 0x71896d, 1.2, 2, 17);
defMat(TERRA, 0xa65b48, 1.6, 0, 19);
defMat(SANDSTONE, 0xc6b89c, 2.5, 0, 26);
defMat(COBBLE, 0x858b8c, 2.3, 0, 12);
defMat(BRASS, 0xe9b94f, 2.8, 0, 24);
defMat(INK, 0x293c4c, 3.4, 0, 38);
defMat(TURF, 0x5c814d, 0.4, 1.2, 3);
defMat(TEAL, 0x397e89, 2, 0, 27);
defMat(OCHRE, 0xd17b45, 1.4, 0.7, 18);
defMat(RUST, 0x855446, 2.5, 0, 22);
defMat(BLUEGLASS, 0x84c9da, 0.45, 0, 46, 1);
OCC[BEDROCK] = 1; HARD[BEDROCK] = 1e9;

function hash3(i, j, k) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const _c = [0, 0, 0];
function voxelColor(m, i, j, k) {
  const h = hash3(i, j, k);
  let f = 0.9 + 0.2 * h, r = COLR[m], g = COLG[m], b = COLB[m];
  switch (m) {
    case WOOD: f *= (j % 3 === 0 ? 0.78 : 1) * (0.9 + 0.2 * hash3(1, (j / 3) | 0, 7)); break;
    case BRICK: { const bh = hash3((i + k + (j & 1)) >> 1, j, 3); f = 0.72 + 0.45 * bh; break; }
    case ROOF: f *= (j & 1) ? 1 : 0.8; break;
    case FLOOR: f *= 0.82 + 0.3 * hash3(2, 5, k >> 1); break;
    case LEAVES: f = 0.68 + 0.55 * h; if (h > 0.8) { r *= 1.3; g *= 1.12; } break;
    case TNT: if (j % 5 === 3) { r = 0.9; g = 0.62; b = 0.05; } break;
    case LAMP: r *= 4.2; g *= 3.4; b *= 2.2; f = 1; break;
    case FABRIC: f = 0.92 + 0.14 * h; break;
    case TRUNK: f = 0.75 + 0.4 * hash3(i, 3, k); break;
    case ASPHALT: f = 0.88 + 0.2 * h; break;
    case ROADPAINT: f = 1; break;
    case CEDAR: f *= (j % 3 === 0 ? 0.84 : 1.06); break;
    case COBBLE: f = 0.77 + 0.34 * hash3(i >> 1, j, k >> 1); break;
    case TERRA: f *= (k % 3 === 0 ? 0.82 : 1.08); break;
    case TURF: f = 0.77 + 0.34 * h; break;
    case RUST: f = 0.74 + 0.34 * h; break;
  }
  _c[0] = r * f; _c[1] = g * f; _c[2] = b * f;
}

/* ============================== renderer ============================== */
const canvas = document.getElementById('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
} catch (e) {
  const er = document.getElementById('err');
  er.style.display = 'block'; er.textContent = 'WEBGL IS NOT AVAILABLE IN THIS BROWSER.';
  throw e;
}
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.shadowMap.autoUpdate = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = settings.brightness;

const scene = new THREE.Scene();
const HORIZON = new THREE.Color(0xcfe3f1), SKYTOP = new THREE.Color(0x2f78d2);
scene.fog = new THREE.Fog(HORIZON, Math.max(20, settings.renderDistance * 0.12), settings.renderDistance);
const camera = new THREE.PerspectiveCamera(settings.fov, 1, 0.06, 1300);
scene.add(camera);

// Internal resolution is capped to a pixel budget (about 720p-900p), so fullscreen on a large or
// high-DPI display costs roughly the same as a small window. resScale then adapts to the GPU.
const MAX_PIXELS = 1.6e6, MIN_SCALE = 0.45;
let resScale = settings.renderScale, msaa = settings.msaa, needResize = false;
// Automatic-performance fallback level (0 = user settings; 1 bloom off; 2 + MSAA off; 3 + small shadow map).
let autoLevel = 0, restoreSecs = 0;
const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: msaa });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), settings.bloomStrength, 0.6, 1.1);
bloom.enabled = settings.bloom;
composer.addPass(bloom);
composer.addPass(new OutputPass());
let lastW = 0, lastH = 0, lastPr = 0;
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  const pr = Math.min(window.devicePixelRatio || 1, 1.5, Math.sqrt(MAX_PIXELS / Math.max(1, w * h))) * resScale;
  const samples = autoLevel >= 2 ? 0 : settings.msaa;
  // Fullscreen transitions and the resolution governor can ask for a resize several frames in a
  // row; reallocating every composer buffer each time is pure jank, so skip unchanged sizes.
  if (w === lastW && h === lastH && pr === lastPr && samples === msaa) return;
  lastW = w; lastH = h; lastPr = pr;
  camera.aspect = w / Math.max(1, h); camera.updateProjectionMatrix();
  if (samples !== msaa) {
    msaa = samples;
    for (const t of [composer.renderTarget1, composer.renderTarget2]) { t.samples = samples; t.dispose(); }
  }
  renderer.setPixelRatio(pr);
  renderer.setSize(w, h, false);
  // set directly: composer.setPixelRatio() would reallocate every buffer a second time
  composer._pixelRatio = pr;
  composer.setSize(w, h);
  // Bloom is a soft glow, so it is computed at 60% of the internal resolution: roughly a third
  // of the pixel work for a look that is practically identical.
  bloom.setSize(Math.max(1, Math.round(w * pr * 0.6)), Math.max(1, Math.round(h * pr * 0.6)));
}
// fullscreen transitions fire a burst of resize events; apply at most one per frame
window.addEventListener('resize', () => { needResize = true; });

/* ============================== lights & sky ============================== */
const SUN_DIR = new THREE.Vector3(-0.55, 0.72, -0.42).normalize();
const hemi = new THREE.HemisphereLight(0xc4ddff, 0x5d7a3c, 1.9);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff0d8, 3.4);
sun.position.copy(SUN_DIR).multiplyScalar(70).add(new THREE.Vector3(0, 3, 0));
sun.target.position.set(0, 3, 0);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 10, far: 150 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.045;
scene.add(sun, sun.target);
let shadowDirty = true;

function pointLight(color, dist) { const l = new THREE.PointLight(color, 0, dist, 2); scene.add(l); return l; }
const lampL = [pointLight(0xffc680, 9), pointLight(0xffc680, 9)];
const expL = [pointLight(0xffa24a, 30), pointLight(0xffa24a, 30)];
const expT = [0, 0];
const dynLight = pointLight(0xffffff, 9);
const fireLight = pointLight(0xff7a2a, 14);

const sky = new THREE.Mesh(new THREE.SphereGeometry(1000, 24, 12), new THREE.ShaderMaterial({
  side: THREE.BackSide, depthWrite: false, fog: false,
  uniforms: { top: { value: SKYTOP }, horizon: { value: HORIZON }, sunDir: { value: SUN_DIR } },
  vertexShader: 'varying vec3 vDir; void main(){ vDir = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
  fragmentShader: 'uniform vec3 top; uniform vec3 horizon; uniform vec3 sunDir; varying vec3 vDir; void main(){ vec3 d = normalize(vDir); float h = max(d.y, 0.0); vec3 c = mix(horizon, top, pow(h, 0.55)); float s = max(dot(d, sunDir), 0.0); c += vec3(1.0,0.86,0.62) * (pow(s, 1400.0) * 40.0 + pow(s, 14.0) * 0.22); gl_FragColor = vec4(c, 1.0); }'
}));
sky.frustumCulled = false; sky.renderOrder = -10;
scene.add(sky);

// clouds (chunky boxes, wrap around the player)
const CLOUD_N = 70, CLOUD_L = 900;
const cloudMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.96, 0.97, 1.0), fog: false }), CLOUD_N);
cloudMesh.frustumCulled = false;
const cloudData = [];
for (let c = 0; c < 14; c++) {
  const bx = Math.random() * CLOUD_L, bz = Math.random() * CLOUD_L, by = 110 + Math.random() * 50;
  for (let p = 0; p < 5; p++) cloudData.push({ x: bx + (Math.random() - 0.5) * 60, z: bz + (Math.random() - 0.5) * 36, y: by + (Math.random() - 0.5) * 6, sx: 24 + Math.random() * 36, sy: 7 + Math.random() * 6, sz: 18 + Math.random() * 26 });
}
scene.add(cloudMesh);
const _m4 = new THREE.Matrix4();
function updateClouds(px, pz, time) {
  for (let n = 0; n < CLOUD_N; n++) {
    const c = cloudData[n];
    const bx = c.x + time * 2.2;
    const x = bx + Math.round((px - bx) / CLOUD_L) * CLOUD_L, z = c.z + Math.round((pz - c.z) / CLOUD_L) * CLOUD_L;
    _m4.makeScale(c.sx, c.sy, c.sz).setPosition(x, c.y, z);
    cloudMesh.setMatrixAt(n, _m4);
  }
  cloudMesh.instanceMatrix.needsUpdate = true;
}

/* ============================== ground ============================== */
function canvasOf(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
const TILE_PX = 128, TILE = TILE_PX * VS, GREP = 80;
const groundTex = (() => {
  const c = canvasOf(TILE_PX, TILE_PX), g = c.getContext('2d'), im = g.createImageData(TILE_PX, TILE_PX), d = im.data;
  const L = 8, lat = new Float32Array(L * L).map(() => Math.random());
  const pal = [[70, 126, 52], [80, 140, 58], [62, 114, 48], [92, 150, 64], [56, 104, 46]];
  for (let y = 0; y < TILE_PX; y++) for (let x = 0; x < TILE_PX; x++) {
    const fx = x / TILE_PX * L, fy = y / TILE_PX * L, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
    const a = lat[x0 + y0 * L], b = lat[(x0 + 1) % L + y0 * L], cc = lat[x0 + ((y0 + 1) % L) * L], dd = lat[(x0 + 1) % L + ((y0 + 1) % L) * L];
    const low = a + (b - a) * tx + (cc - a) * ty + (a - b - cc + dd) * tx * ty;
    const r = Math.random();
    const p = pal[r < 0.4 ? 0 : r < 0.62 ? 1 : r < 0.82 ? 2 : r < 0.93 ? 3 : 4];
    const f = 0.84 + low * 0.3, o = (x + y * TILE_PX) * 4;
    d[o] = p[0] * f; d[o + 1] = p[1] * f; d[o + 2] = p[2] * f; d[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(GREP, GREP);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();
const ground = new THREE.Mesh(new THREE.PlaneGeometry(TILE * GREP, TILE * GREP), new THREE.MeshLambertMaterial({ map: groundTex }));
ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;
scene.add(ground);

function terrainTexture(colors, water = false) {
  const c = canvasOf(128, 128), g = c.getContext('2d'), im = g.createImageData(128, 128);
  for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) {
    const n = hash3(x, 0, y), base = colors[Math.floor(hash3(x >> 2, 1, y >> 2) * colors.length)];
    const ripple = water && y % 11 < 2 && n > 0.77 ? 17 : 0;
    const o = (x + y * 128) * 4, shade = 0.88 + 0.24 * n;
    im.data[o] = base[0] * shade + ripple;
    im.data[o + 1] = base[1] * shade + ripple;
    im.data[o + 2] = base[2] * shade + ripple;
    im.data[o + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(GREP, GREP);
  t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = textureAnisotropy();
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const cityGroundTex = terrainTexture([[55, 60, 65], [61, 65, 68], [49, 55, 60], [68, 71, 72]]);
const portGroundTex = terrainTexture([[30, 79, 95], [34, 90, 104], [24, 69, 88], [43, 97, 111]], true);

// grass tufts wrapping around the player
const TUFT_N = 2800, TUFT_L = 48;
const tuftGeo = (() => {
  const parts = [[0, 0, 1, 0.1], [0.09, 0.05, 0.7, -0.2], [-0.07, 0.08, 0.55, 0.25], [0.03, -0.09, 0.8, 0.12]];
  const pos = [], nrm = [];
  for (const [x, z, h, tilt] of parts) {
    const b = new THREE.BoxGeometry(0.05, h, 0.05).toNonIndexed();
    b.translate(0, h / 2, 0); b.rotateZ(tilt); b.translate(x, 0, z);
    pos.push(...b.attributes.position.array); nrm.push(...b.attributes.normal.array);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
})();
const tufts = new THREE.InstancedMesh(tuftGeo, new THREE.MeshLambertMaterial(), TUFT_N);
tufts.frustumCulled = false; tufts.receiveShadow = true;
const tuftBase = new Float32Array(TUFT_N * 4);
{
  const col = new Float32Array(TUFT_N * 3), base = new THREE.Color(0x5a9a40);
  for (let n = 0; n < TUFT_N; n++) {
    tuftBase[n * 4] = Math.random() * TUFT_L; tuftBase[n * 4 + 1] = Math.random() * TUFT_L;
    tuftBase[n * 4 + 2] = 0.16 + Math.random() * 0.3; tuftBase[n * 4 + 3] = Math.random() * 6.283;
    const f = 0.75 + Math.random() * 0.6;
    col[n * 3] = base.r * f; col[n * 3 + 1] = base.g * f; col[n * 3 + 2] = base.b * f;
  }
  tufts.instanceColor = new THREE.InstancedBufferAttribute(col, 3);
}
scene.add(tufts);
let tuftX = 1e9, tuftZ = 1e9;

/* ============================== voxel grid & mesher ============================== */
const grid = new Uint8Array(N), burn = new Uint8Array(N);
const idx = (i, j, k) => i + k * STRZ + j * STRY;
let solidCount = 0, initialCount = 1, score = 0;

const MAXV = 49152, AOF = [0.42, 0.63, 0.83, 1];
const BK = [0, 1, 2].map(() => ({ pos: new Float32Array(MAXV * 3), col: new Float32Array(MAXV * 3), nrm: new Int8Array(MAXV * 3), idx: new Uint16Array(MAXV / 4 * 6), nv: 0, ni: 0 }));
const _P = [0, 0, 0];
function meshRegion(data, strs, i0, j0, k0, i1, j1, k1, ci, cj, ck, off, burnArr) {
  BK[0].nv = BK[0].ni = BK[1].nv = BK[1].ni = BK[2].nv = BK[2].ni = 0;
  const S0 = strs[0], S1 = strs[1], S2 = strs[2];
  for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) {
    let id = i0 * S0 + j * S1 + k * S2;
    for (let i = i0; i <= i1; i++, id += S0) {
      const m = data[id];
      if (m === 0 || m === 255) continue;
      const burning = burnArr !== null && burnArr[id] === 1;
      const kind = burning ? 2 : KIND[m];
      const B = BK[kind];
      let cr, cg, cb;
      if (burning) {
        const h = hash3(i + ci, j + cj, k + ck);
        if (h < 0.4) { cr = 0.03; cg = 0.02; cb = 0.02; } else { cr = 3.0 * h; cg = 0.85 * h * h; cb = 0.06; }
      } else { voxelColor(m, i + ci, j + cj, k + ck); cr = _c[0]; cg = _c[1]; cb = _c[2]; }
      _P[0] = i; _P[1] = j; _P[2] = k;
      for (let f = 0; f < 6; f++) {
        const d = f >> 1, positive = (f & 1) === 0, sd = positive ? strs[d] : -strs[d];
        const nb = id + sd, nm = data[nb];
        if (kind === 1) { if (nm !== 0) continue; } else if (nm !== 0 && nm !== GLASS) continue;
        if (B.nv + 4 > MAXV) continue;
        const u = d === 2 ? 0 : d + 1, v = u === 2 ? 0 : u + 1;
        const su = strs[u], sv = strs[v];
        let a0 = 3, a1 = 3, a2 = 3, a3 = 3;
        if (kind === 0) {
          const um = OCC[data[nb - su]], up = OCC[data[nb + su]], vm = OCC[data[nb - sv]], vp = OCC[data[nb + sv]];
          a0 = (um && vm) ? 0 : 3 - (um + vm + OCC[data[nb - su - sv]]);
          a1 = (up && vm) ? 0 : 3 - (up + vm + OCC[data[nb + su - sv]]);
          a2 = (up && vp) ? 0 : 3 - (up + vp + OCC[data[nb + su + sv]]);
          a3 = (um && vp) ? 0 : 3 - (um + vp + OCC[data[nb - su + sv]]);
        }
        const base = B.nv, PA = B.pos, CA = B.col, NA = B.nrm;
        const pd = (_P[d] + (positive ? 1 : 0)) * VS + off[d];
        const pu0 = _P[u] * VS + off[u], pu1 = pu0 + VS, pv0 = _P[v] * VS + off[v], pv1 = pv0 + VS;
        const nv = positive ? 127 : -127;
        let o = base * 3, a;
        PA[o + d] = pd; PA[o + u] = pu0; PA[o + v] = pv0; a = AOF[a0]; CA[o] = cr * a; CA[o + 1] = cg * a; CA[o + 2] = cb * a; NA[o + d] = nv; NA[o + u] = 0; NA[o + v] = 0; o += 3;
        PA[o + d] = pd; PA[o + u] = pu1; PA[o + v] = pv0; a = AOF[a1]; CA[o] = cr * a; CA[o + 1] = cg * a; CA[o + 2] = cb * a; NA[o + d] = nv; NA[o + u] = 0; NA[o + v] = 0; o += 3;
        PA[o + d] = pd; PA[o + u] = pu1; PA[o + v] = pv1; a = AOF[a2]; CA[o] = cr * a; CA[o + 1] = cg * a; CA[o + 2] = cb * a; NA[o + d] = nv; NA[o + u] = 0; NA[o + v] = 0; o += 3;
        PA[o + d] = pd; PA[o + u] = pu0; PA[o + v] = pv1; a = AOF[a3]; CA[o] = cr * a; CA[o + 1] = cg * a; CA[o + 2] = cb * a; NA[o + d] = nv; NA[o + u] = 0; NA[o + v] = 0;
        const I = B.idx, q = B.ni;
        if (a0 + a2 >= a1 + a3) {
          if (positive) { I[q] = base; I[q + 1] = base + 1; I[q + 2] = base + 2; I[q + 3] = base; I[q + 4] = base + 2; I[q + 5] = base + 3; }
          else { I[q] = base; I[q + 1] = base + 2; I[q + 2] = base + 1; I[q + 3] = base; I[q + 4] = base + 3; I[q + 5] = base + 2; }
        } else {
          if (positive) { I[q] = base + 1; I[q + 1] = base + 2; I[q + 2] = base + 3; I[q + 3] = base + 1; I[q + 4] = base + 3; I[q + 5] = base; }
          else { I[q] = base + 1; I[q + 1] = base + 3; I[q + 2] = base + 2; I[q + 3] = base + 1; I[q + 4] = base; I[q + 5] = base + 3; }
        }
        B.nv += 4; B.ni += 6;
      }
    }
  }
}
function bucketGeometry(B) {
  if (!B.nv) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(B.pos.slice(0, B.nv * 3), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(B.nrm.slice(0, B.nv * 3), 3, true));
  g.setAttribute('color', new THREE.BufferAttribute(B.col.slice(0, B.nv * 3), 3));
  g.setIndex(new THREE.BufferAttribute(B.idx.slice(0, B.ni), 1));
  return g;
}
const voxMats = [
  new THREE.MeshLambertMaterial({ vertexColors: true }),
  new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.38, depthWrite: false }),
  new THREE.MeshBasicMaterial({ vertexColors: true })
];
function makeVoxMesh(kind, geo) {
  const mesh = new THREE.Mesh(geo, voxMats[kind]);
  mesh.castShadow = kind !== 1; mesh.receiveShadow = kind !== 2;
  if (kind === 1) mesh.renderOrder = 5;
  return mesh;
}

const CS = 16, NCX = SX / CS, NCY = SY / CS, NCZ = SZ / CS;
const chunks = [], dirtyQ = [];
for (let cy = 0; cy < NCY; cy++) for (let cz = 0; cz < NCZ; cz++) for (let cx = 0; cx < NCX; cx++) chunks.push({ cx, cy, cz, meshes: [null, null, null], dirty: false });
const worldOff = [OX, -VS, OZ];
const chunkSphereR = Math.sqrt(3) * CS * VS / 2 + 0.01;
function markDirtyBox(i0, j0, k0, i1, j1, k1) {
  const a0 = Math.max(0, (i0 - 1) >> 4), a1 = Math.min(NCX - 1, (i1 + 1) >> 4), b0 = Math.max(0, (j0 - 1) >> 4), b1 = Math.min(NCY - 1, (j1 + 1) >> 4), c0 = Math.max(0, (k0 - 1) >> 4), c1 = Math.min(NCZ - 1, (k1 + 1) >> 4);
  for (let cy = b0; cy <= b1; cy++) for (let cz = c0; cz <= c1; cz++) for (let cx = a0; cx <= a1; cx++) {
    const c = chunks[cx + cz * NCX + cy * NCX * NCZ];
    if (!c.dirty) { c.dirty = true; dirtyQ.push(c); }
  }
}
function markDirtyId(id) {
  const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
  markDirtyBox(i, j, k, i, j, k);
}
function rebuildChunk(c) {
  c.dirty = false;
  const i0 = Math.max(1, c.cx * CS), i1 = Math.min(SX - 2, c.cx * CS + CS - 1), j0 = Math.max(1, c.cy * CS), j1 = Math.min(SY - 2, c.cy * CS + CS - 1), k0 = Math.max(1, c.cz * CS), k1 = Math.min(SZ - 2, c.cz * CS + CS - 1);
  meshRegion(grid, STR, i0, j0, k0, i1, j1, k1, 0, 0, 0, worldOff, burn);
  for (let b = 0; b < 3; b++) {
    const geo = bucketGeometry(BK[b]);
    let mesh = c.meshes[b];
    if (!geo) { if (mesh) { mesh.geometry.dispose(); scene.remove(mesh); c.meshes[b] = null; } continue; }
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3((c.cx + 0.5) * CS * VS + OX, (c.cy + 0.5) * CS * VS - VS, (c.cz + 0.5) * CS * VS + OZ), chunkSphereR);
    if (mesh) { mesh.geometry.dispose(); mesh.geometry = geo; }
    else { mesh = makeVoxMesh(b, geo); mesh.matrixAutoUpdate = false; c.meshes[b] = mesh; scene.add(mesh); }
  }
  shadowDirty = true;
}
function processDirty(budgetMs) {
  if (!dirtyQ.length) return;
  const t0 = performance.now();
  let n = 0;
  while (n < dirtyQ.length) { rebuildChunk(dirtyQ[n++]); if (performance.now() - t0 > budgetMs) break; }
  dirtyQ.splice(0, n);
}

/* ============================== world generation ============================== */
function fill(i0, j0, k0, i1, j1, k1, m) {
  i0 = Math.max(1, i0); j0 = Math.max(1, j0); k0 = Math.max(1, k0); i1 = Math.min(SX - 2, i1); j1 = Math.min(SY - 2, j1); k1 = Math.min(SZ - 2, k1);
  for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) grid[idx(i, j, k)] = m;
}
const HX0 = 42, HX1 = 85, HZ0 = 47, HZ1 = 80;
const SIGN_I0 = 52, SIGN_I1 = 76, SIGN_J0 = 16, SIGN_J1 = 20, SIGN_K = HZ0 - 1, SIGN_W = SIGN_I1 - SIGN_I0 + 1, SIGN_H = SIGN_J1 - SIGN_J0 + 1;
function walls(j0, j1, m) {
  fill(HX0, j0, HZ0, HX1, j1, HZ0 + 1, m); fill(HX0, j0, HZ1 - 1, HX1, j1, HZ1, m);
  fill(HX0, j0, HZ0, HX0 + 1, j1, HZ1, m); fill(HX1 - 1, j0, HZ0, HX1, j1, HZ1, m);
}
function windowAt(alongX, a0, y0, outer, inner) {
  const w = 7, h = 7;
  for (let a = a0 - 1; a <= a0 + w; a++) for (let y = y0 - 1; y <= y0 + h; y++) {
    const edge = a < a0 || a >= a0 + w || y < y0 || y >= y0 + h;
    const mull = (a - a0) === 3 || (y - y0) === 3;
    const mo = edge ? TRIM : (mull ? TRIM : GLASS), mi = edge ? TRIM : AIR;
    if (alongX) { grid[idx(a, y, outer)] = mo; grid[idx(a, y, inner)] = mi; }
    else { grid[idx(outer, y, a)] = mo; grid[idx(inner, y, a)] = mi; }
  }
}
function tree(ci, ck, h) {
  fill(ci - 1, 1, ck - 1, ci + 1, h, ck + 1, TRUNK);
  const cy = h + 3;
  for (let dj = -7; dj <= 8; dj++) for (let dk = -8; dk <= 8; dk++) for (let di = -8; di <= 8; di++) {
    const d = Math.sqrt(di * di + dj * dj * 1.35 + dk * dk);
    const i = ci + di, j = cy + dj, k = ck + dk;
    if (i < 1 || i > SX - 2 || k < 1 || k > SZ - 2 || j < 1 || j > SY - 2) continue;
    if (d < 7 * (0.7 + 0.4 * hash3(i, j, k)) && grid[idx(i, j, k)] === 0) grid[idx(i, j, k)] = LEAVES;
  }
}
function barrel(i, j, k) { fill(i, j, k, i + 2, j + 4, k + 2, TNT); }
const MAP_LAMPS = [], lampRef = [-1, -1];
function addLamp(i, j, k) { if (MAP_LAMPS.length < 2) MAP_LAMPS.push([i, j, k]); }
function clearWorld() {
  grid.fill(0); burn.fill(0); MAP_LAMPS.length = 0; if (typeof vehicles !== 'undefined') resetVehicles();
  for (let k = 1; k < SZ - 1; k++) for (let i = 1; i < SX - 1; i++) grid[idx(i, 0, k)] = BEDROCK;
}
function applyMapLamps() {
  for (let n = 0; n < 2; n++) {
    const L = MAP_LAMPS[n];
    lampRef[n] = L ? idx(L[0], L[1], L[2]) : -1;
    if (L) lampL[n].position.set((L[0] + 0.5) * VS + OX, (L[1] + 0.5) * VS, (L[2] + 0.5) * VS + OZ);
  }
}
function voxSpawn(i, k, yaw) { return { x: (i + 0.5) * VS + OX, z: (k + 0.5) * VS + OZ, yaw }; }
function crate(i, j, k, s, m) { fill(i, j, k, i + s, j + s - 1, k + s, m); }

function buildHouse() {
  // foundation, floor, porch
  fill(HX0 - 1, 1, HZ0 - 1, HX1 + 1, 1, HZ1 + 1, CONCRETE);
  fill(HX0, 2, HZ0, HX1, 2, HZ1, FLOOR);
  fill(59, 1, HZ0 - 5, 69, 1, HZ0 - 2, CONCRETE);
  // shell
  walls(3, 16, WOOD);
  fill(HX0, 17, HZ0, HX1, 17, HZ1, DARKWOOD); fill(HX0, 18, HZ0, HX1, 18, HZ1, FLOOR);
  walls(17, 18, TRIM);
  walls(19, 31, WOOD);
  walls(32, 32, TRIM);
  fill(HX0 + 2, 32, HZ0 + 2, HX1 - 2, 32, HZ1 - 2, PLASTER);
  for (const [x, z] of [[HX0, HZ0], [HX1 - 1, HZ0], [HX0, HZ1 - 1], [HX1 - 1, HZ1 - 1]]) fill(x, 3, z, x + 1, 31, z + 1, TRIM);
  // gables + roof
  for (let z = HZ0; z <= HZ1; z++) {
    const d = Math.min(z - (HZ0 - 2), (HZ1 + 2) - z), top = 32 + Math.floor(d * 0.8) - 1;
    if (top >= 33) { fill(HX0, 33, z, HX0 + 1, top, z, WOOD); fill(HX1 - 1, 33, z, HX1, top, z, WOOD); }
  }
  for (let d = 0; ; d++) {
    const zA = HZ0 - 2 + d, zB = HZ1 + 2 - d; if (zA > zB) break;
    const y = 32 + Math.floor(d * 0.8);
    fill(HX0 - 2, y, zA, HX1 + 2, y + 1, zA, ROOF); fill(HX0 - 2, y, zB, HX1 + 2, y + 1, zB, ROOF);
  }
  // door
  fill(61, 3, HZ0, 67, 13, HZ0 + 1, TRIM); fill(62, 3, HZ0, 66, 12, HZ0 + 1, AIR);
  // name board above the door (lettering is drawn by the sign mesh)
  fill(SIGN_I0, SIGN_J0, SIGN_K, SIGN_I1, SIGN_J1, SIGN_K, DARKWOOD);
  // windows: front, back, left, right
  for (const x of [47, 74]) windowAt(true, x, 8, HZ0, HZ0 + 1);
  for (const x of [47, 61, 74]) windowAt(true, x, 23, HZ0, HZ0 + 1);
  for (const x of [50, 72]) { windowAt(true, x, 8, HZ1, HZ1 - 1); windowAt(true, x, 23, HZ1, HZ1 - 1); }
  windowAt(false, 71, 8, HX0, HX0 + 1);
  for (const z of [52, 70]) windowAt(false, z, 23, HX0, HX0 + 1);
  for (const z of [51, 69]) { windowAt(false, z, 8, HX1, HX1 - 1); windowAt(false, z, 23, HX1, HX1 - 1); }
  // chimney + fireplace
  fill(HX1 + 1, 1, 60, HX1 + 4, 52, 65, BRICK);
  fill(HX1 - 2, 3, 60, HX1 - 2, 8, 65, BRICK);
  fill(HX1 - 2, 3, 61, HX1 + 2, 7, 64, AIR);
  fill(HX1 + 1, 3, 61, HX1 + 2, 3, 64, LAMP);
  fill(HX1, 53, 59, HX1 + 5, 53, 66, CONCRETE);
  // stairs
  const zs = 52;
  fill(HX0 + 2, 17, zs + 1, HX0 + 6, 18, zs + 15, AIR);
  for (let s = 0; s < 16; s++) { fill(HX0 + 2, 3, zs + s, HX0 + 6, 2 + s, zs + s, DARKWOOD); fill(HX0 + 2, 3 + s, zs + s, HX0 + 6, 3 + s, zs + s, FLOOR); }
  // partitions
  fill(49, 3, 67, HX1 - 2, 16, 68, PLASTER); fill(56, 3, 67, 60, 12, 68, AIR);
  fill(52, 19, 67, HX1 - 2, 31, 68, PLASTER); fill(66, 19, 67, 70, 28, 68, AIR);
  // furniture: ground floor
  fill(70, 7, 53, 79, 7, 58, DARKWOOD);
  for (const [x, z] of [[70, 53], [79, 53], [70, 58], [79, 58]]) fill(x, 3, z, x, 6, z, DARKWOOD);
  fill(52, 3, 49, 61, 5, 52, FABRIC); fill(52, 6, 49, 61, 8, 49, FABRIC);
  fill(62, 3, 65, 70, 13, 66, DARKWOOD);
  fill(64, 15, 57, 65, 16, 58, LAMP);
  fill(56, 3, 77, 70, 6, 78, PLASTER); fill(56, 7, 77, 70, 7, 78, CONCRETE);
  fill(79, 3, 75, 82, 12, 78, METAL);
  barrel(52, 3, 72);
  // furniture: upper floor
  fill(70, 19, 70, 80, 19, 78, DARKWOOD); fill(70, 20, 70, 80, 21, 78, FABRIC); fill(71, 22, 76, 79, 22, 77, PLASTER);
  fill(55, 19, 49, 59, 29, 51, DARKWOOD);
  fill(72, 23, 50, 80, 23, 54, DARKWOOD);
  for (const [x, z] of [[72, 50], [80, 50], [72, 54], [80, 54]]) fill(x, 19, z, x, 22, z, DARKWOOD);
  fill(64, 30, 57, 65, 31, 58, LAMP);
  // yard
  tree(20, 30, 13); tree(108, 34, 15); tree(26, 104, 14); tree(112, 112, 12);
  fill(96, 1, 88, 109, 11, 99, DARKWOOD); fill(97, 1, 89, 108, 11, 98, AIR);
  fill(95, 12, 87, 110, 12, 100, METAL); fill(101, 1, 88, 104, 9, 88, AIR);
  barrel(98, 1, 94); barrel(105, 1, 94);
  fill(88, 1, 90, 91, 4, 93, FLOOR); fill(89, 5, 91, 92, 8, 94, FLOOR); fill(84, 1, 94, 87, 4, 97, FLOOR);
  barrel(36, 1, 56); barrel(36, 1, 61); barrel(32, 1, 58);
  for (let x = 34; x <= 94; x++) {
    if (x >= 60 && x <= 68) continue;
    fill(x, 2, 30, x, 2, 30, TRIM); fill(x, 4, 30, x, 4, 30, TRIM);
    if ((x - 34) % 6 === 0 || x === 59 || x === 69) fill(x, 1, 30, x, 5, 30, TRIM);
  }
  for (const x of [34, 94]) for (let z = 30; z <= 45; z++) {
    fill(x, 2, z, x, 2, z, TRIM); fill(x, 4, z, x, 4, z, TRIM);
    if ((z - 30) % 5 === 0) fill(x, 1, z, x, 5, z, TRIM);
  }
  fill(50, 1, 27, 50, 5, 27, DARKWOOD); fill(49, 6, 26, 51, 7, 28, METAL);
  addLamp(64, 15, 57); addLamp(64, 30, 57);
}

// These details are used by the new maps only; the original house builder stays intact.
function framedWindowX(x0, x1, y0, y1, outer, inner, frame, glass = GLASS) {
  fill(x0, y0, Math.min(outer, inner), x1, y1, Math.max(outer, inner), AIR);
  fill(x0 + 1, y0 + 1, outer, x1 - 1, y1 - 1, outer, glass);
  fill(x0, y0, outer, x1, y0, outer, frame);
  fill(x0, y1, outer, x1, y1, outer, frame);
  fill(x0, y0, outer, x0, y1, outer, frame);
  fill(x1, y0, outer, x1, y1, outer, frame);
  fill((x0 + x1) >> 1, y0 + 1, outer, (x0 + x1) >> 1, y1 - 1, outer, frame);
}
function framedWindowZ(z0, z1, y0, y1, outer, inner, frame, glass = GLASS) {
  fill(Math.min(outer, inner), y0, z0, Math.max(outer, inner), y1, z1, AIR);
  fill(outer, y0 + 1, z0 + 1, outer, y1 - 1, z1 - 1, glass);
  fill(outer, y0, z0, outer, y0, z1, frame);
  fill(outer, y1, z0, outer, y1, z1, frame);
  fill(outer, y0, z0, outer, y1, z0, frame);
  fill(outer, y0, z1, outer, y1, z1, frame);
  fill(outer, y0 + 1, (z0 + z1) >> 1, outer, y1 - 1, (z0 + z1) >> 1, frame);
}
function gardenBed(x0, z0, x1, z1) {
  fill(x0, 2, z0, x1, 2, z1, CEDAR);
  fill(x0 + 1, 3, z0 + 1, x1 - 1, 3, z1 - 1, RUST);
  for (let x = x0 + 2; x < x1; x += 4) for (let z = z0 + 2; z < z1; z += 4) {
    fill(x, 4, z, x, 5, z, SAGE);
    fill(x - 1, 6, z - 1, x + 1, 7, z + 1, LEAVES);
  }
  fill(x0, 3, z0, x1, 3, z0, CEDAR); fill(x0, 3, z1, x1, 3, z1, CEDAR);
  fill(x0, 3, z0, x0, 3, z1, CEDAR); fill(x1, 3, z0, x1, 3, z1, CEDAR);
}

/* ---------- backyard shed: cedar workshop, greenhouse and garden ---------- */
function buildShed() {
  // A small garden workshop is the focal point; the wide lawn leaves room to circle it.
  fill(16, 1, 18, 112, 1, 107, TURF);
  fill(39, 1, 36, 88, 1, 85, COBBLE);
  fill(58, 1, 18, 71, 1, 40, COBBLE);
  for (const [x, k] of [[48, 29], [79, 31], [48, 35], [82, 35]]) fill(x, 1, k, x + 3, 1, k + 2, COBBLE);
  const x0 = 43, x1 = 85, z0 = 40, z1 = 80;
  fill(x0, 2, z0, x1, 2, z1, FLOOR);
  fill(x0, 3, z0, x1, 18, z0 + 1, CEDAR);
  fill(x0, 3, z1 - 1, x1, 18, z1, CEDAR);
  fill(x0, 3, z0, x0 + 1, 18, z1, CEDAR);
  fill(x1 - 1, 3, z0, x1, 18, z1, CEDAR);
  // Weatherboard stripes, stone kick plate and heavy green corner timbers.
  for (let y = 5; y <= 17; y += 3) {
    fill(x0, y, z0, x1, y, z0, SAGE); fill(x0, y, z1, x1, y, z1, SAGE);
    fill(x0, y, z0, x0, y, z1, SAGE); fill(x1, y, z0, x1, y, z1, SAGE);
  }
  fill(x0, 3, z0, x1, 4, z0, SANDSTONE);
  for (const x of [x0, x1 - 1]) for (const z of [z0, z1 - 1]) fill(x, 3, z, x + 1, 20, z + 1, SAGE);
  // Two front windows, side glazing and a sliding door that is left open.
  framedWindowX(48, 56, 7, 15, z0, z0 + 1, SAGE);
  framedWindowX(73, 81, 7, 15, z0, z0 + 1, SAGE);
  framedWindowZ(53, 63, 8, 15, x0, x0 + 1, SAGE);
  framedWindowZ(54, 64, 8, 15, x1, x1 - 1, SAGE);
  framedWindowX(58, 69, 8, 14, z1, z1 - 1, SAGE);
  fill(60, 3, z0, 70, 15, z0 + 1, AIR);
  fill(59, 3, z0, 60, 17, z0, INK); fill(70, 3, z0, 71, 17, z0, INK);
  fill(59, 16, z0 - 1, 71, 17, z0, INK);
  fill(60, 3, z0 - 1, 62, 15, z0 - 1, SAGE);
  for (let y = 5; y <= 13; y += 3) fill(60, y, z0 - 2, 62, y, z0 - 2, CEDAR);
  fill(61, 10, z0 - 3, 61, 11, z0 - 3, BRASS);
  // A broad pitched roof with a framed skylight and a little louvered gable vent.
  for (let x = x0; x <= x1; x++) {
    const roofY = 19 + Math.floor(Math.min(x - 41, 87 - x) * 0.38);
    if (roofY > 19) {
      fill(x, 19, z0, x, roofY - 1, z0 + 1, CEDAR);
      fill(x, 19, z1 - 1, x, roofY - 1, z1, CEDAR);
    }
  }
  for (let x = 41; x <= 87; x++) {
    const y = 19 + Math.floor(Math.min(x - 41, 87 - x) * 0.38);
    fill(x, y, 38, x, y + 1, 82, x % 8 === 0 ? RUST : TERRA);
    if (x >= 72 && x <= 77) fill(x, y, 55, x, y + 1, 64, BLUEGLASS);
  }
  fill(63, 28, 38, 65, 28, 82, INK);
  fill(62, 21, 39, 67, 24, 39, INK);
  for (let y = 22; y <= 24; y += 2) fill(63, y, 38, 66, y, 38, SAGE);
  // Covered front porch and side lean-to are supported, not floating roof props.
  fill(55, 2, 34, 75, 2, 40, FLOOR);
  for (const x of [55, 75]) fill(x, 3, 34, x + 1, 17, 35, SAGE);
  fill(53, 18, 32, 77, 19, 40, TERRA);
  fill(53, 17, 32, 77, 17, 33, INK);
  fill(87, 2, 47, 111, 2, 82, FLOOR);
  for (const z of [49, 78]) fill(109, 3, z, 110, 16, z + 1, INK);
  for (let x = 86; x <= 112; x++) {
    const y = 20 - Math.floor((x - 86) * 0.2);
    fill(x, y, 45, x, y, 84, x % 5 === 0 ? RUST : INK);
  }
  // A walkable loft, its stairs, and a full work area beneath it.
  fill(46, 12, 67, 82, 12, 78, FLOOR);
  fill(46, 12, 62, 53, 12, 70, FLOOR);
  for (let s = 0; s < 10; s++) fill(47, 3, 52 + s, 52, 3 + s, 52 + s, CEDAR);
  for (let x = 55; x <= 81; x += 5) fill(x, 13, 67, x, 16, 67, SAGE);
  fill(55, 15, 67, 81, 15, 67, SAGE);
  fill(48, 3, 69, 63, 6, 75, INK); fill(47, 7, 68, 64, 7, 76, CEDAR);
  fill(51, 8, 78, 67, 15, 78, SAGE);
  for (const x of [53, 58, 63]) fill(x, 9, 77, x + 1, 13, 77, METAL);
  fill(75, 3, 48, 76, 15, 49, SAGE); fill(81, 3, 48, 82, 15, 49, SAGE);
  for (const y of [7, 12, 16]) fill(74, y, 47, 82, y, 64, CEDAR);
  crate(76, 8, 51, 4, CARDBOARD); crate(76, 13, 54, 3, FLOOR);
  // Keep the main doorway clear by storing these crates under the side shelving.
  crate(74, 3, 56, 4, FLOOR); crate(79, 3, 60, 3, CARDBOARD);
  barrel(72, 3, 72); fill(68, 3, 72, 70, 5, 74, INK);
  // Tools outside: rain barrel, stacked firewood and a framed sawhorse.
  fill(96, 3, 51, 104, 14, 59, TEAL);
  for (const y of [5, 10, 14]) fill(95, y, 50, 105, y, 60, INK);
  fill(97, 15, 52, 103, 15, 58, BLUEGLASS);
  for (const y of [4, 7, 10]) for (let z = 67; z <= 77; z += 3) {
    fill(91, y, z, 104, y + 1, z + 1, CEDAR);
    fill(91, y, z, 92, y + 1, z + 1, DARKWOOD);
  }
  fill(91, 3, 67, 92, 11, 77, DARKWOOD);
  fill(103, 3, 67, 104, 11, 77, DARKWOOD);
  for (const x of [88, 106]) fill(x, 3, 67, x + 1, 12, 68, SAGE);
  fill(90, 3, 61, 105, 3, 63, CEDAR);
  fill(91, 4, 61, 92, 8, 62, INK); fill(103, 4, 61, 104, 8, 62, INK);
  // The glazed potting house gives the left-hand side a completely different silhouette.
  fill(19, 1, 49, 40, 1, 82, COBBLE);
  fill(21, 2, 52, 39, 3, 78, SANDSTONE);
  fill(22, 4, 53, 38, 13, 53, BLUEGLASS);
  fill(22, 4, 77, 38, 13, 77, BLUEGLASS);
  fill(21, 4, 53, 21, 13, 77, BLUEGLASS);
  fill(39, 4, 53, 39, 13, 77, BLUEGLASS);
  for (const x of [21, 30, 39]) for (const z of [53, 77]) {
    if (x === 30 && z === 53) continue;
    fill(x, 3, z, x, 17, z, SAGE);
  }
  for (const z of [53, 77]) fill(21, 7, z, 39, 7, z, SAGE);
  for (const x of [21, 39]) fill(x, 7, 54, x, 7, 76, SAGE);
  for (let x = 20; x <= 40; x++) {
    const y = 14 + Math.floor(Math.min(x - 20, 40 - x) * 0.48);
    fill(x, y, 51, x, y, 79, x % 5 === 0 ? SAGE : BLUEGLASS);
  }
  fill(27, 4, 53, 33, 13, 53, AIR);
  fill(27, 14, 52, 33, 15, 54, SAGE);
  fill(23, 4, 60, 25, 5, 71, CEDAR); fill(35, 4, 60, 37, 5, 71, CEDAR);
  for (const x of [24, 36]) for (let z = 61; z <= 70; z += 4) {
    fill(x, 6, z, x, 7, z, SAGE); fill(x - 1, 8, z, x + 1, 9, z + 1, LEAVES);
  }
  // Raised vegetable beds, path lights and a gate keep the landscape useful.
  gardenBed(22, 26, 38, 36); gardenBed(90, 27, 106, 37);
  fill(56, 2, 20, 58, 10, 22, SAGE); fill(56, 11, 20, 58, 12, 22, LAMP);
  fill(55, 2, 34, 56, 15, 35, SAGE); fill(55, 16, 34, 56, 17, 35, LAMP);
  addLamp(55, 16, 34);
  fill(64, 23, 60, 64, 26, 60, INK);
  fill(63, 21, 59, 65, 22, 61, LAMP); addLamp(64, 21, 60);
  for (let x = 15; x <= 113; x++) for (const z of [17, 108]) {
    if (z === 17 && x >= 60 && x <= 70) continue;
    if (x % 5 === 0 || x === 15 || x === 113) fill(x, 1, z, x, 7, z, CEDAR);
    fill(x, 3, z, x, 3, z, SAGE); fill(x, 5, z, x, 5, z, SAGE);
  }
  for (let z = 17; z <= 108; z++) for (const x of [15, 113]) {
    if (z % 5 === 0 || z === 17 || z === 108) fill(x, 1, z, x, 7, z, CEDAR);
    fill(x, 3, z, x, 3, z, SAGE); fill(x, 5, z, x, 5, z, SAGE);
  }
  tree(20, 40, 12); tree(102, 93, 13); tree(25, 96, 12); tree(104, 42, 11);
}

/* ---------- downtown: three architectural eras around a transit plaza ---------- */
// Vehicles are assembled in an empty scratch pocket of the grid, lifted out as a unit, and then
// posed on the road. Nothing underneath them (lane paint, curbs) is disturbed by this.
const VSCRATCH = { i: 12, j: 34, k: 86 };
function vehiclePainter(bx, by, bz) {
  // b: across the vehicle, a: along it (the front is negative), dy: height above the chassis bottom
  const put = (b, dy, a, m) => { grid[idx(bx + b, by + dy, bz + a)] = m; };
  const box = (b0, y0, a0, b1, y1, a1, m) => { for (let y = y0; y <= y1; y++) for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) put(b, y, a, m); };
  return { put, box };
}
// Hollow cabin with glass all round, pillars, carpet, dashboard, steering wheel, seats and a mirror.
function carCabin(P, paint, taxi) {
  const { put, box } = P;
  box(-3, 4, -4, 3, 4, 4, ROOF);                                   // carpet laid over the body top
  for (let a = -5; a <= 5; a++) for (let b = -4; b <= 4; b++) {
    const side = Math.abs(b) === 4, end = Math.abs(a) === 5;
    if (!side && !end) continue;
    const pillar = (side && end) || (side && a === 1);
    for (let dy = 5; dy <= 9; dy++) {
      const glass = !pillar && ((dy >= 6 && dy <= 8) || (a === -5 && dy === 9));
      put(b, dy, a, glass ? BLUEGLASS : paint);
    }
  }
  box(-3, 5, -4, 3, 6, -4, INK);                                   // dashboard
  put(-3, 5, -3, ROOF); put(-1, 5, -3, ROOF); put(-2, 4, -3, ROOF); put(-2, 6, -3, ROOF);   // steering wheel
  box(0, 5, -2, 0, 5, 2, INK);                                      // centre console
  for (const b of [-2, 2]) { box(b, 5, 0, b, 5, 1, FABRIC); box(b, 5, 2, b, 7, 2, FABRIC); }  // front seats
  box(-3, 5, 3, 3, 5, 3, FABRIC); box(-3, 5, 4, 3, 7, 4, FABRIC);    // rear bench
  put(0, 9, -4, INK);                                                // rear-view mirror
  box(-4, 10, -5, 4, 10, 5, paint);                                  // roof
  if (taxi) box(-1, 11, -1, 1, 11, 0, LAMP);                         // glowing roof sign
}
function cityCar(cx, cz, yaw, paint, label, taxi) {
  const bx = VSCRATCH.i + 6, by = VSCRATCH.j, bz = VSCRATCH.k + 10, { box } = vehiclePainter(bx, by, bz);
  box(-4, 0, -8, 4, 1, 8, INK);                                      // chassis
  box(-5, 2, -9, 5, 4, 9, paint);                                    // body: bonnet, boot and sills
  for (const a of [-6, 4]) for (const b of [-6, 5]) box(b, 0, a, b + 1, 3, a + 3, ROOF);   // wheels
  box(-3, 2, -10, 3, 3, -10, COBBLE); box(-3, 2, 10, 3, 3, 10, INK);   // bumpers
  for (const b of [-4, 3]) { box(b, 3, -10, b + 1, 3, -10, LAMP); box(b, 3, 10, b + 1, 3, 10, TNT); }   // lights
  carCabin(vehiclePainter(bx, by, bz), paint, taxi);
  registerVehicle('car', bx - 6, bx + 6, bz - 10, bz + 10, by, by + (taxi ? 11 : 10), true,
    { x: (cx + 0.5) * VS + OX, y: VS, z: (cz + 0.5) * VS + OZ, yaw, name: label });
}
function cityBus(cx, cz, yaw) {
  const bx = VSCRATCH.i + 6, by = VSCRATCH.j, bz = VSCRATCH.k + 16, { put, box } = vehiclePainter(bx, by, bz);
  box(-4, 0, -15, 4, 1, 15, INK);                                    // chassis
  box(-5, 2, -15, 5, 3, 15, OCHRE);                                  // lower body panels
  for (const a of [-12, 10]) for (const b of [-6, 5]) box(b, 0, a, b + 1, 3, a + 3, ROOF);   // wheels
  box(-3, 2, -16, 3, 3, -16, COBBLE); box(-3, 2, 16, 3, 3, 16, INK);   // bumpers
  for (const b of [-4, 3]) { box(b, 2, -16, b + 1, 3, -16, LAMP); box(b, 2, 16, b + 1, 3, 16, TNT); }
  box(-3, 3, -14, 3, 3, 14, ROOF);                                   // floor lining
  for (let a = -15; a <= 15; a++) for (let b = -4; b <= 4; b++) {
    const side = Math.abs(b) === 4, end = Math.abs(a) === 15;
    if (!side && !end) continue;
    const pillar = side && (end || a % 4 === 0);
    for (let dy = 4; dy <= 10; dy++) {
      const glass = !pillar && ((dy >= 5 && dy <= 9) || (a === -15 && dy === 10));
      put(b, dy, a, glass ? BLUEGLASS : OCHRE);
    }
  }
  box(-3, 4, -14, 3, 5, -14, INK);                                   // dashboard
  put(-3, 5, -13, ROOF); put(-1, 5, -13, ROOF); put(-2, 4, -13, ROOF); put(-2, 6, -13, ROOF);   // steering wheel
  box(-3, 4, -11, -2, 4, -10, FABRIC); box(-3, 4, -9, -2, 6, -9, FABRIC);   // driver's seat
  for (const a of [-6, -2, 2, 6, 10]) for (const b of [-3, 2]) {     // five rows of passenger seats
    box(b, 4, a, b + 1, 4, a + 1, FABRIC); box(b, 4, a + 2, b + 1, 6, a + 2, FABRIC);
  }
  for (const a of [-8, -4, 0, 4, 8, 12]) box(0, 4, a, 0, 10, a, BRASS);   // grab poles down the aisle
  box(-4, 11, -15, 4, 11, 15, OCHRE);                                // roof
  box(-2, 12, -8, 2, 12, 8, ROOF);                                   // roof air-conditioning
  registerVehicle('bus', bx - 6, bx + 6, bz - 16, bz + 16, by, by + 12, true,
    { x: (cx + 0.5) * VS + OX, y: VS, z: (cz + 0.5) * VS + OZ, yaw, name: 'CITY BUS' });
}

function masonryBuilding(x0, z0, x1, z1, top, wall, frame) {
  fill(x0, 3, z0, x1, 3, z1, SANDSTONE);
  fill(x0, 4, z0, x1, top, z0 + 1, wall);
  fill(x0, 4, z1 - 1, x1, top, z1, wall);
  fill(x0, 4, z0, x0 + 1, top, z1, wall);
  fill(x1 - 1, 4, z0, x1, top, z1, wall);
  for (let y = 14; y + 9 <= top; y += 11) fill(x0 + 2, y, z0 + 2, x1 - 2, y, z1 - 2, SANDSTONE);
  for (let y = 17; y + 5 < top; y += 11) {
    for (let x = x0 + 4; x + 5 < x1 - 2; x += 8) {
      framedWindowX(x, x + 5, y, y + 5, z0, z0 + 1, frame, BLUEGLASS);
      framedWindowX(x, x + 5, y, y + 5, z1, z1 - 1, frame, BLUEGLASS);
    }
    for (let z = z0 + 4; z + 5 < z1 - 2; z += 8) {
      framedWindowZ(z, z + 5, y, y + 5, x0, x0 + 1, frame, BLUEGLASS);
      framedWindowZ(z, z + 5, y, y + 5, x1, x1 - 1, frame, BLUEGLASS);
    }
  }
  for (const x of [x0, x1 - 1]) for (const z of [z0, z1 - 1]) fill(x, 4, z, x + 1, top + 1, z + 1, frame);
  for (let y = 14; y < top; y += 11) {
    fill(x0, y, z0, x1, y, z0, frame); fill(x0, y, z1, x1, y, z1, frame);
    fill(x0, y, z0, x0, y, z1, frame); fill(x1, y, z0, x1, y, z1, frame);
  }
  fill(x0 - 1, top + 1, z0 - 1, x1 + 1, top + 1, z1 + 1, INK);
  fill(x0, top + 2, z0, x1, top + 2, z1, frame);
}
function cityStairwell(x, z, levels, material = CONCRETE) {
  // Alternate flights around a landing and open the slab above each flight.
  for (let n = 0; n < levels.length; n++) {
    const base = levels[n], reverse = n % 2 === 1, sx = x + (reverse ? 10 : 0);
    fill(sx - 1, base + 11, reverse ? z + 1 : z - 2,
      sx + 6, base + 11, reverse ? z + 12 : z + 9, AIR);
    for (let s = 0; s < 10; s++) {
      const stepZ = reverse ? z + 10 - s : z + s;
      fill(sx, base + 1, stepZ, sx + 5, base + 1 + s, stepZ, material);
    }
  }
}
function foundryBuilding() {
  masonryBuilding(9, 9, 49, 49, 41, BRICK, SANDSTONE);
  // Street-level shop windows and two generous public entrances.
  for (const x of [13, 22, 37]) framedWindowX(x, x + 7, 5, 10, 49, 48, INK);
  for (const z of [14, 36]) framedWindowZ(z, z + 7, 5, 10, 49, 48, INK);
  fill(27, 4, 48, 34, 13, 49, AIR);
  fill(26, 4, 49, 26, 15, 49, SANDSTONE); fill(35, 4, 49, 35, 15, 49, SANDSTONE);
  fill(25, 14, 49, 36, 15, 53, OCHRE); fill(25, 14, 53, 36, 14, 53, BRASS);
  fill(48, 4, 24, 49, 13, 31, AIR);
  fill(47, 14, 23, 53, 15, 32, OCHRE);
  // Setback roof, a water tank on stilts and a brick smokestack.
  fill(15, 43, 15, 43, 43, 43, COBBLE);
  fill(19, 44, 17, 39, 45, 38, BRICK);
  for (const [x, z] of [[23, 22], [35, 22], [23, 34], [35, 34]]) fill(x, 44, z, x + 1, 50, z + 1, INK);
  fill(22, 51, 21, 36, 55, 35, CEDAR);
  fill(22, 52, 21, 36, 52, 35, INK); fill(22, 55, 21, 36, 55, 35, INK);
  fill(11, 43, 14, 16, 56, 19, BRICK);
  fill(12, 55, 15, 15, 56, 18, INK);
  // A fire escape traces the street-facing wall.
  for (const y of [20, 29, 38]) {
    fill(49, y, 15, 52, y, 33, INK);
    fill(52, y + 1, 15, 52, y + 3, 33, BRASS);
    for (const z of [15, 24, 33]) fill(52, y + 1, z, 52, y + 4, z, INK);
  }
  cityStairwell(14, 14, [3, 14], SANDSTONE);
}
function glassOffice() {
  const x0 = 80, x1 = 117, z0 = 9, z1 = 48;
  fill(x0, 3, z0, x1, 3, z1, SANDSTONE);
  fill(x0, 4, z0, x1, 49, z0, BLUEGLASS);
  fill(x0, 4, z1, x1, 49, z1, BLUEGLASS);
  fill(x0, 4, z0, x0, 49, z1, BLUEGLASS);
  fill(x1, 4, z0, x1, 49, z1, BLUEGLASS);
  for (const x of [x0, 88, 96, 104, 112, x1]) {
    fill(x, 4, z0, x + 1, 51, z0, TEAL);
    fill(x, 4, z1, x + 1, 51, z1, TEAL);
  }
  for (const z of [z0, 17, 25, 33, 41, z1]) {
    fill(x0, 4, z, x0, 51, z + 1, TEAL);
    fill(x1, 4, z, x1, 51, z + 1, TEAL);
  }
  for (const y of [14, 25, 36, 47]) {
    if (y !== 47) fill(x0 + 1, y, z0 + 1, x1 - 1, y, z1 - 1, COBBLE);
    fill(x0, y, z0, x1, y, z0, INK); fill(x0, y, z1, x1, y, z1, INK);
    fill(x0, y, z0, x0, y, z1, INK); fill(x1, y, z0, x1, y, z1, INK);
  }
  fill(79, 4, 24, 81, 13, 34, AIR);
  fill(79, 4, 23, 79, 15, 23, BRASS); fill(79, 4, 35, 79, 15, 35, BRASS);
  fill(77, 14, 22, 81, 15, 36, BRASS);
  // A smaller penthouse gives the tower a strong stepped profile.
  fill(79, 51, 8, 118, 51, 49, INK);
  fill(85, 52, 16, 110, 56, 39, TEAL);
  fill(88, 53, 16, 92, 55, 16, BLUEGLASS); fill(100, 53, 16, 106, 55, 16, BLUEGLASS);
  fill(86, 57, 17, 109, 57, 38, INK);
  fill(97, 58, 27, 98, 61, 28, BRASS);
  fill(92, 58, 23, 103, 58, 32, SANDSTONE);
  cityStairwell(85, 14, [3, 14, 25]);
}
function apartmentBuilding() {
  masonryBuilding(82, 82, 119, 118, 39, SANDSTONE, RUST);
  fill(82, 4, 95, 83, 13, 104, AIR);
  fill(80, 4, 94, 81, 15, 94, INK); fill(80, 4, 105, 81, 15, 105, INK);
  fill(78, 14, 93, 84, 15, 106, OCHRE);
  fill(99, 4, 82, 107, 13, 83, AIR);
  fill(98, 14, 78, 108, 15, 83, OCHRE);
  for (const y of [25, 36]) for (const z of [88, 104]) {
    fill(79, y, z, 82, y, z + 9, INK);
    fill(79, y + 1, z, 79, y + 3, z + 9, RUST);
    fill(79, y + 4, z, 81, y + 4, z + 9, OCHRE);
    for (const k of [z, z + 9]) fill(79, y + 1, k, 79, y + 4, k, INK);
  }
  fill(88, 42, 89, 113, 42, 111, TERRA);
  fill(92, 43, 94, 99, 46, 101, TEAL);
  fill(103, 43, 96, 114, 45, 107, SAGE);
  fill(106, 46, 99, 110, 46, 103, BLUEGLASS);
  cityStairwell(87, 87, [3, 14], SANDSTONE);
}
function cityPark() {
  fill(8, 2, 80, 49, 2, 119, TURF);
  fill(10, 2, 85, 47, 2, 90, COBBLE);
  fill(26, 2, 81, 32, 2, 117, COBBLE);
  fill(10, 2, 106, 47, 2, 111, COBBLE);
  // Fountain has a rim, translucent basin, a tiered centerpiece and lamps.
  fill(33, 3, 94, 45, 5, 96, SANDSTONE); fill(33, 3, 105, 45, 5, 107, SANDSTONE);
  fill(33, 3, 94, 35, 5, 107, SANDSTONE); fill(43, 3, 94, 45, 5, 107, SANDSTONE);
  fill(36, 3, 97, 42, 3, 104, BLUEGLASS);
  fill(38, 4, 99, 40, 9, 102, SANDSTONE);
  fill(37, 10, 98, 41, 10, 103, BLUEGLASS);
  fill(38, 11, 99, 40, 11, 101, LAMP);
  // A sheltered transit pavilion with seating and a bright fascia.
  fill(12, 3, 88, 26, 3, 104, COBBLE);
  for (const x of [13, 25]) for (const z of [89, 103]) fill(x, 4, z, x + 1, 15, z + 1, INK);
  fill(11, 16, 87, 27, 17, 105, INK);
  fill(11, 16, 87, 27, 16, 88, BRASS);
  fill(14, 5, 102, 24, 10, 102, BLUEGLASS);
  fill(14, 4, 95, 22, 5, 97, CEDAR);
  fill(14, 6, 97, 22, 8, 97, INK);
  // Low borders and seats create a path through the park, not a solid obstacle.
  for (const z of [83, 115]) fill(10, 3, z, 48, 4, z, SANDSTONE);
  fill(35, 3, 91, 43, 3, 92, CEDAR); fill(36, 4, 91, 42, 6, 91, INK);
  fill(35, 3, 112, 43, 3, 113, CEDAR); fill(35, 4, 112, 42, 6, 112, INK);
  tree(15, 82, 11); tree(46, 113, 11); tree(17, 115, 12);
  gardenBed(34, 85, 45, 90);
}
// Street furniture stands on the pavement; only its arm and lamp reach out over the carriageway.
function streetLight(i, k, ax) {
  fill(i, 2, k, i + 1, 24, k + 1, INK);
  for (let d = 1; d <= 5; d++) fill(i + ax * d, 24, k, i + ax * d + 1, 25, k + 1, INK);
  const e = i + ax * 5;
  fill(e, 23, k, e + 1, 23, k + 1, LAMP);
  addLamp(e, 23, k);
}
// (ax, az) is the direction the arm points; (fx, fz) is the face the lamps look out of.
function trafficLight(i, k, ax, az, fx, fz) {
  fill(i, 2, k, i + 1, 23, k + 1, INK);
  for (let d = 1; d <= 4; d++) fill(i + ax * d, 22, k + az * d, i + ax * d + 1, 23, k + az * d + 1, INK);
  const hi = i + ax * 4, hk = k + az * 4;
  fill(hi, 17, hk, hi + 1, 21, hk + 1, INK);
  for (const [dy, m] of [[20, TNT], [19, BRASS], [18, LEAVES]]) {
    if (fx) fill(fx > 0 ? hi + 2 : hi - 1, dy, hk, fx > 0 ? hi + 2 : hi - 1, dy, hk + 1, m);
    else fill(hi, dy, fz > 0 ? hk + 2 : hk - 1, hi + 1, dy, fz > 0 ? hk + 2 : hk - 1, m);
  }
}
function buildCity() {
  fill(1, 1, 1, SX - 2, 1, SZ - 2, ASPHALT);
  for (const [x0, z0, x1, z1] of [[3, 3, 51, 51], [78, 3, 124, 51], [3, 78, 51, 124], [78, 78, 124, 124]])
    fill(x0, 2, z0, x1, 2, z1, COBBLE);
  // Crisp roads, crossings and low curbs set up a clear playable intersection.
  // Road markings are painted into the asphalt layer itself, flush with the road, so they never
  // trip the player or snag a car.
  const onAve = (v) => v > 119 && v < 155;
  for (let k = 5; k < 189; k += 11) if ((k < 45 || k > 81) && !onAve(k) && !onAve(k + 5)) fill(64, 1, k, 65, 1, k + 5, ROADPAINT);
  for (let x = 5; x < 189; x += 11) if ((x < 45 || x > 81) && !onAve(x) && !onAve(x + 5)) fill(x, 1, 64, x + 5, 1, 65, ROADPAINT);
  for (let x = 54; x <= 74; x += 4) {
    fill(x, 1, 52, x + 2, 1, 55, PLASTER);
    fill(x, 1, 75, x + 2, 1, 78, PLASTER);
  }
  for (let z = 56; z <= 73; z += 4) {
    fill(52, 1, z, 55, 1, z + 2, PLASTER);
    fill(75, 1, z, 77, 1, z + 2, PLASTER);
  }
  for (const x of [52, 76]) {
    fill(x, 1, 4, x, 1, 49, BRASS);
    fill(x, 1, 81, x, 1, 124, BRASS);
  }
  buildCityExpansion();
  foundryBuilding(); glassOffice(); apartmentBuilding(); cityPark();
  // A full-height glazed pedestrian bridge links the upper floors above traffic.
  fill(99, 25, 48, 107, 25, 82, INK);
  fill(100, 26, 49, 100, 34, 81, BLUEGLASS);
  fill(106, 26, 49, 106, 34, 81, BLUEGLASS);
  fill(100, 35, 49, 106, 35, 81, TEAL);
  for (const z of [50, 58, 66, 74, 80]) {
    fill(100, 26, z, 100, 35, z, TEAL);
    fill(106, 26, z, 106, 35, z, TEAL);
  }
  fill(101, 26, 48, 105, 34, 48, AIR);
  fill(101, 26, 82, 105, 34, 83, AIR);
  // Cars, one bus and street furniture give the broad roads scale.
  // Every vehicle starts centred in its own lane, well clear of the others and of the furniture.
  cityCar(71, 26, 0, BRASS, 'TAXI', true);                    // northbound, pointing out of town
  cityCar(71, 108, 0, TEAL, 'TEAL SEDAN');                    // northbound, south of the square
  cityCar(100, 58, Math.PI / 2, RUST, 'RUST PICKUP');         // westbound
  cityCar(26, 71, -Math.PI / 2, FABRIC, 'BLUE SEDAN');        // eastbound
  cityBus(58, 30, Math.PI);                                    // southbound, opposite the taxi
  cityCar(143, 100, 0, SAGE, 'SAGE HATCH');                   // northbound on the new avenue
  cityCar(168, 131, Math.PI / 2, OCHRE, 'OCHRE COUPE');       // westbound on the new cross street
  streetLight(50, 43, 1); streetLight(80, 100, -1);
  trafficLight(50, 50, 1, 0, 0, -1); trafficLight(78, 50, 0, 1, 1, 0);
  trafficLight(50, 78, 0, -1, -1, 0); trafficLight(78, 78, -1, 0, 0, 1);
  for (const [x, z] of [[47, 49], [82, 49], [47, 80], [82, 80]]) {
    fill(x, 3, z, x + 1, 6, z + 1, INK);
    fill(x, 7, z, x + 1, 7, z + 1, BRASS);
  }
  fill(80, 3, 92, 80, 11, 92, INK); fill(79, 12, 92, 81, 14, 92, BRASS);   // bus stop sign
}

/* ---------- downtown expansion: a new district east and south of the original core ---------- */
// Hollow box: slab floor at y=3, walls up to `top`, flat roof just above.
function simpleBuilding(x0, z0, x1, z1, top, wall, roof) {
  fill(x0, 3, z0, x1, 3, z1, SANDSTONE);
  fill(x0, 4, z0, x1, top, z0, wall); fill(x0, 4, z1, x1, top, z1, wall);
  fill(x0, 4, z0, x0, top, z1, wall); fill(x1, 4, z0, x1, top, z1, wall);
  fill(x0, top + 1, z0, x1, top + 1, z1, roof);
}
// Zebra stripes painted flush into the road surface around an intersection's carriageway.
function crossings(x0, x1, z0, z1) {
  for (let x = x0 + 2; x <= x1 - 3; x += 4) { fill(x, 1, z0, x + 2, 1, z0 + 3, PLASTER); fill(x, 1, z1 - 3, x + 2, 1, z1, PLASTER); }
  for (let z = z0 + 4; z <= z1 - 5; z += 4) { fill(x0, 1, z, x0 + 3, 1, z + 2, PLASTER); fill(x1 - 3, 1, z, x1, 1, z + 2, PLASTER); }
}
// A parked (static, smashable) car, nose along +z.
function parkedCar(x, y, z, paint) {
  fill(x, y + 1, z, x + 8, y + 3, z + 16, paint);
  fill(x + 1, y + 4, z + 4, x + 7, y + 6, z + 12, BLUEGLASS);
  fill(x + 1, y + 7, z + 4, x + 7, y + 7, z + 12, paint);
  for (const a of [z + 2, z + 11]) for (const b of [x, x + 7]) fill(b, y, a, b + 1, y + 2, a + 3, ROOF);
  fill(x + 1, y + 2, z + 16, x + 2, y + 2, z + 16, LAMP); fill(x + 6, y + 2, z + 16, x + 7, y + 2, z + 16, LAMP);
}
function cityHotel() {
  masonryBuilding(154, 8, 184, 46, 56, TERRA, SANDSTONE);
  for (const z of [12, 36]) framedWindowZ(z, z + 7, 5, 10, 154, 155, INK, BLUEGLASS);
  fill(154, 4, 22, 155, 13, 31, AIR);                                     // lobby doors onto the avenue
  fill(150, 14, 20, 156, 15, 33, TEAL); fill(150, 14, 20, 156, 14, 20, BRASS); fill(150, 14, 33, 156, 14, 33, BRASS);
  for (const z of [20, 33]) fill(151, 3, z, 151, 13, z, BRASS);          // canopy posts on the kerb
  fill(158, 4, 24, 160, 6, 29, CEDAR);                                    // reception desk
  fill(158, 59, 27, 180, 62, 27, INK); fill(159, 60, 27, 179, 61, 27, LAMP);   // glowing roof sign
  fill(176, 59, 36, 181, 61, 41, COBBLE);                                 // rooftop plant room
  cityStairwell(161, 14, [3, 14, 25, 36], SANDSTONE);
}
function cityGasStation() {
  fill(151, 2, 79, 171, 2, 123, CONCRETE);                                // forecourt
  for (const [x, z] of [[153, 84], [167, 84], [153, 116], [167, 116]]) fill(x, 3, z, x + 1, 15, z + 1, PLASTER);
  fill(151, 16, 81, 170, 17, 119, PLASTER);                               // canopy
  fill(151, 17, 81, 170, 17, 81, TNT); fill(151, 17, 119, 170, 17, 119, TNT);
  fill(151, 17, 81, 151, 17, 119, TNT); fill(170, 17, 81, 170, 17, 119, TNT);
  for (const z of [90, 110]) fill(156, 15, z, 166, 15, z, LAMP);
  for (const z of [92, 106]) {                                            // two pump islands
    fill(158, 3, z, 163, 3, z + 4, COBBLE);
    for (const x of [159, 162]) { fill(x, 4, z + 1, x + 1, 9, z + 3, TNT); fill(x, 8, z, x + 1, 8, z, BLUEGLASS); fill(x, 10, z + 1, x + 1, 10, z + 3, PLASTER); }
  }
  simpleBuilding(174, 82, 187, 120, 14, TEAL, INK);                      // diner
  for (const z of [84, 91, 106, 113]) framedWindowZ(z, z + 5, 5, 11, 174, 175, BRASS, BLUEGLASS);
  fill(174, 4, 99, 174, 12, 103, AIR);
  fill(172, 13, 97, 174, 13, 105, OCHRE);                                 // door awning
  fill(181, 4, 86, 182, 6, 116, CEDAR);                                   // counter
  for (let z = 88; z <= 114; z += 4) fill(178, 4, z, 178, 5, z, BRASS);  // stools
  fill(176, 16, 94, 176, 21, 110, OCHRE); fill(176, 17, 95, 176, 20, 109, LAMP);   // roof sign
  fill(160, 3, 121, 161, 22, 122, INK); fill(157, 23, 120, 164, 29, 123, OCHRE); fill(158, 24, 123, 163, 28, 123, LAMP);   // price pylon
}
function cityCarPark() {
  fill(151, 2, 151, 187, 2, 187, CONCRETE);
  for (const y of [12, 22]) fill(151, y, 151, 187, y, 187, CONCRETE);
  for (const x of [161, 173]) for (const z of [154, 164, 174, 184]) fill(x, 3, z, x + 1, 21, z + 1, CONCRETE);
  // Ramp up to deck one along the east side, then a second ramp back along the west side.
  fill(179, 12, 158, 186, 12, 177, AIR);
  for (let s = 0; s < 9; s++) fill(179, 3, 160 + s * 2, 186, 3 + s, 161 + s * 2, CONCRETE);
  // Leave headroom over the approach as well as over the ramp itself.
  fill(152, 22, 164, 159, 22, 185, AIR);
  for (let s = 0; s < 9; s++) fill(152, 13, 180 - s * 2, 159, 13 + s, 181 - s * 2, CONCRETE);
  for (const y of [13, 23]) {                                             // striped parapets
    fill(151, y, 151, 187, y + 1, 151, OCHRE); fill(151, y, 187, 187, y + 1, 187, OCHRE);
    fill(187, y, 151, 187, y + 1, 187, OCHRE); fill(151, y, 151, 151, y + 1, 187, OCHRE);
    for (let x = 153; x < 187; x += 6) { fill(x, y, 151, x + 2, y + 1, 151, INK); fill(x, y, 187, x + 2, y + 1, 187, INK); }
  }
  // A closed service-lift core replaces the disconnected steps; the ramps serve all three decks.
  fill(180, 3, 151, 187, 30, 157, BRICK); fill(181, 4, 152, 186, 29, 156, AIR);
  for (const y of [4, 13, 23]) {
    fill(180, y, 152, 180, Math.min(y + 8, 30), 156, INK);
    fill(180, y + 1, 153, 180, Math.min(y + 7, 29), 155, METAL);
    fill(179, y + 3, 152, 179, y + 4, 152, BRASS);
  }
  for (const y of [12, 22]) fill(181, y, 152, 186, y, 156, CONCRETE);
  fill(180, 31, 151, 187, 31, 157, INK);
  parkedCar(163, 3, 166, RUST); parkedCar(163, 13, 153, SAGE); parkedCar(163, 13, 170, BRASS); parkedCar(175, 23, 162, FABRIC);
  fill(165, 32, 180, 168, 34, 183, LAMP); fill(166, 23, 181, 167, 31, 182, INK);   // deck floodlight
}
function cityShops() {
  const shops = [[6, 19, 18, OCHRE, TERRA], [20, 33, 24, SAGE, TEAL], [34, 47, 20, BRICK, RUST]];
  for (const [x0, x1, top, wall, awning] of shops) {
    simpleBuilding(x0, 156, x1, 184, top, wall, INK);
    framedWindowX(x0 + 2, x0 + 8, 4, 10, 156, 157, INK, BLUEGLASS);
    fill(x1 - 4, 4, 156, x1 - 1, 13, 156, AIR);                            // walkable shop door
    for (let x = x0; x <= x1; x++) fill(x, 14, 152, x, 14, 155, (x - x0) % 2 ? PLASTER : awning);   // raised striped awning
    if (top >= 18) framedWindowX(x0 + 3, x1 - 3, 14, top - 3, 156, 157, SANDSTONE, BLUEGLASS);
    fill(x0 + 3, 4, 170, x1 - 3, 9, 171, CEDAR);                           // shelving
    fill(x0 + 4, top + 2, 172, x0 + 8, top + 4, 177, COBBLE);              // rooftop AC unit
  }
  for (const x of [19, 33]) fill(x, 4, 156, x + 1, 25, 156, SANDSTONE);   // party-wall pilasters
}
function cityTownHall() {
  simpleBuilding(82, 160, 120, 186, 20, SANDSTONE, TERRA);
  fill(84, 3, 153, 118, 3, 159, SANDSTONE);                               // front steps
  for (const x of [85, 91, 96, 105, 110, 116]) fill(x, 4, 154, x + 1, 17, 155, PLASTER);   // colonnade around the entrance
  fill(84, 18, 152, 118, 20, 159, SANDSTONE);
  for (let d = 0; d <= 8; d++) fill(84 + d * 2, 21 + d, 152, 118 - d * 2, 21 + d, 159, TERRA);   // pediment
  fill(97, 4, 160, 105, 13, 160, AIR);
  for (const z of [164, 176]) { framedWindowZ(z, z + 6, 6, 15, 82, 83, BRASS, BLUEGLASS); framedWindowZ(z, z + 6, 6, 15, 120, 119, BRASS, BLUEGLASS); }
  fill(88, 4, 178, 114, 5, 182, CEDAR);                                   // council benches
  // Clock tower rising from the roof.
  fill(96, 22, 170, 106, 52, 180, BRICK); fill(97, 22, 171, 105, 51, 179, AIR);
  for (const b of [169, 181]) {
    fill(98, 40, b, 104, 46, b, PLASTER); fill(101, 43, b, 101, 46, b, INK); fill(101, 43, b, 103, 43, b, INK);
  }
  fill(95, 52, 169, 107, 52, 181, INK);
  for (let d = 0; d <= 5; d++) fill(96 + d, 53 + d, 170 + d, 106 - d, 53 + d, 180 - d, ROOF);
  fill(101, 59, 175, 101, 62, 175, BRASS);
  fill(98, 30, 169, 104, 34, 169, BLUEGLASS);
}
function buildCityExpansion() {
  for (const [x0, z0, x1, z1] of [[150, 3, 188, 51], [150, 78, 188, 124], [3, 150, 51, 188], [78, 150, 124, 188], [150, 150, 188, 188]])
    fill(x0, 2, z0, x1, 2, z1, COBBLE);
  // Lane markings for the new avenues, painted flush into the asphalt.
  const skip = (v) => (v > 45 && v < 81) || (v > 119 && v < 155);
  for (let k = 5; k < 189; k += 11) if (!skip(k) && !skip(k + 5)) fill(137, 1, k, 138, 1, k + 5, ROADPAINT);
  for (let x = 5; x < 189; x += 11) if (!skip(x) && !skip(x + 5)) fill(x, 1, 137, x + 5, 1, 138, ROADPAINT);
  for (const [a, b] of [[4, 49], [80, 122], [152, 188]]) {
    fill(126, 1, a, 126, 1, b, BRASS); fill(148, 1, a, 148, 1, b, BRASS);
    fill(a, 1, 126, b, 1, 126, BRASS); fill(a, 1, 148, b, 1, 148, BRASS);
  }
  fill(52, 1, 152, 52, 1, 188, BRASS); fill(76, 1, 152, 76, 1, 188, BRASS);
  crossings(125, 149, 52, 77); crossings(52, 77, 125, 149); crossings(125, 149, 125, 149);
  cityHotel(); cityGasStation(); cityCarPark(); cityShops(); cityTownHall();
  trafficLight(123, 123, 1, 0, 0, -1); trafficLight(150, 123, 0, 1, 1, 0);
  trafficLight(123, 150, 0, -1, -1, 0); trafficLight(150, 150, -1, 0, 0, 1);
  streetLight(122, 100, 1); streetLight(122, 30, 1); streetLight(49, 170, 1);
  for (const [x, z] of [[122, 49], [151, 49], [122, 79], [151, 79]]) { fill(x, 3, z, x + 1, 6, z + 1, INK); fill(x, 7, z, x + 1, 7, z + 1, BRASS); }
  gardenBed(78, 152, 83, 158); gardenBed(119, 152, 124, 158);   // planters flanking the town hall steps
}

/* ---------- dockside warehouse: container yard and working gantry ---------- */
function shippingContainer(x0, y0, z0, x1, z1, paint, open = false) {
  const top = y0 + 11;
  fill(x0, y0, z0, x1, y0, z1, INK);
  fill(x0, top, z0, x1, top, z1, INK);
  fill(x0, y0 + 1, z0, x1, top - 1, z0, paint);
  fill(x0, y0 + 1, z1, x1, top - 1, z1, paint);
  fill(x0, y0 + 1, z0, x0, top - 1, z1, paint);
  fill(x1, y0 + 1, z0, x1, top - 1, z1, paint);
  for (let x = x0 + 3; x < x1 - 2; x += 4) {
    fill(x, y0 + 2, z0, x, top - 2, z0, RUST);
    fill(x, y0 + 2, z1, x, top - 2, z1, RUST);
  }
  for (let z = z0 + 3; z < z1 - 2; z += 4) {
    fill(x0, y0 + 2, z, x0, top - 2, z, RUST);
    fill(x1, y0 + 2, z, x1, top - 2, z, RUST);
  }
  for (const x of [x0, x1]) for (const z of [z0, z1]) fill(x, y0, z, x + 1, top, z + 1, INK);
  if (open) {
    const mid = (x0 + x1) >> 1;
    fill(mid - 4, y0 + 1, z0, mid + 4, y0 + 9, z0, AIR);
    fill(mid - 5, y0 + 1, z0, mid - 5, top - 1, z0, BRASS);
    fill(mid + 5, y0 + 1, z0, mid + 5, top - 1, z0, BRASS);
    fill(mid - 5, top - 1, z0, mid + 5, top - 1, z0, BRASS);
  } else {
    const mid = (x0 + x1) >> 1;
    fill(mid, y0 + 1, z0 - 1, mid, top - 1, z0 - 1, INK);
    fill(mid - 3, y0 + 3, z0 - 1, mid - 2, y0 + 7, z0 - 1, BRASS);
    fill(mid + 2, y0 + 3, z0 - 1, mid + 3, y0 + 7, z0 - 1, BRASS);
  }
}
function warehouseForklift(x, z) {
  fill(x, 4, z, x + 11, 6, z + 8, BRASS);
  fill(x + 1, 7, z + 2, x + 8, 10, z + 7, BRASS);
  fill(x + 2, 11, z + 2, x + 8, 11, z + 7, INK);
  for (const a of [x + 1, x + 8]) fill(a, 7, z + 1, a, 15, z + 1, INK);
  fill(x + 1, 15, z + 1, x + 8, 15, z + 7, INK);
  for (const a of [x, x + 10]) for (const b of [z, z + 6]) fill(a, 2, b, a + 1, 5, b + 2, ROOF);
  fill(x + 2, 6, z + 8, x + 6, 7, z + 8, BLUEGLASS);
  for (const b of [z + 2, z + 5]) fill(x + 11, 4, b, x + 18, 4, b + 1, INK);
  fill(x + 11, 4, z + 1, x + 12, 15, z + 1, INK);
  fill(x + 11, 4, z + 7, x + 12, 15, z + 7, INK);
}
function buildWarehouse() {
  // The harbor-colored terrain outside the slab reads as water around the terminal.
  fill(8, 1, 8, 121, 1, 123, CONCRETE);
  fill(47, 2, 8, 81, 2, 43, ASPHALT);
  for (let z = 10; z <= 38; z += 9) fill(63, 2, z, 65, 2, z + 4, ROADPAINT);
  for (const x of [43, 84]) fill(x, 1, 12, x + 1, 1, 42, BRASS);
  for (const x of [8, 119]) fill(x, 1, 9, x + 1, 1, 121, BRASS);
  // Stacked cargo flanks the approach. One load hangs from the crane.
  shippingContainer(10, 2, 14, 42, 30, TEAL, true);
  shippingContainer(10, 14, 14, 42, 30, OCHRE);
  shippingContainer(87, 2, 14, 119, 30, INK);
  shippingContainer(88, 14, 14, 118, 30, SAGE);
  shippingContainer(55, 14, 27, 77, 37, OCHRE, true);
  // Gantry legs, cross-beam, control cab and a cable that really holds the cargo.
  for (const x of [15, 110]) {
    fill(x, 2, 34, x + 3, 35, 38, INK);
    for (let y = 5; y <= 32; y += 7) fill(x - 2, y, 33, x + 5, y + 1, 39, TEAL);
    fill(x - 2, 2, 33, x + 5, 3, 39, BRASS);
  }
  fill(14, 36, 34, 114, 38, 39, TEAL);
  for (let x = 16; x <= 112; x += 9) fill(x, 39, 34, x + 2, 40, 39, INK);
  fill(58, 35, 30, 75, 40, 40, INK);
  fill(66, 27, 31, 67, 35, 32, INK);
  fill(65, 25, 30, 68, 26, 33, BRASS);
  fill(100, 29, 30, 113, 35, 39, INK);
  fill(101, 30, 29, 112, 33, 29, BLUEGLASS);
  fill(101, 30, 40, 112, 33, 40, BLUEGLASS);
  fill(100, 34, 29, 113, 34, 40, BRASS);
  // A broad corrugated hangar with a stepped, skylit gable roof.
  const x0 = 25, x1 = 103, z0 = 44, z1 = 111;
  fill(x0, 2, z0, x1, 3, z1, COBBLE);
  fill(x0, 4, z0, x1, 27, z0 + 1, TEAL);
  fill(x0, 4, z1 - 1, x1, 27, z1, TEAL);
  fill(x0, 4, z0, x0 + 1, 27, z1, TEAL);
  fill(x1 - 1, 4, z0, x1, 27, z1, TEAL);
  for (let x = x0 + 4; x <= x1 - 4; x += 8) {
    fill(x, 5, z0, x, 26, z0, INK);
    fill(x, 5, z1, x, 26, z1, INK);
  }
  for (let z = z0 + 5; z <= z1 - 4; z += 8) {
    fill(x0, 5, z, x0, 26, z, INK);
    fill(x1, 5, z, x1, 26, z, INK);
  }
  fill(x0, 5, z0, x1, 6, z0, BRASS);
  for (let x = x0; x <= x1; x++) {
    const roofY = 27 + Math.floor(Math.min(x - 23, 105 - x) * 0.27);
    if (roofY > 28) {
      fill(x, 28, z0, x, roofY - 1, z0 + 1, TEAL);
      fill(x, 28, z1 - 1, x, roofY - 1, z1, TEAL);
    }
  }
  for (let x = 23; x <= 105; x++) {
    const y = 27 + Math.floor(Math.min(x - 23, 105 - x) * 0.27);
    fill(x, y, 42, x, y + 1, 113, x % 7 === 0 ? RUST : INK);
    if ((x >= 53 && x <= 59) || (x >= 70 && x <= 76)) {
      fill(x, y, 57, x, y + 1, 93, BLUEGLASS);
      for (const z of [57, 69, 81, 93]) fill(x, y + 1, z, x, y + 1, z, TEAL);
    }
  }
  fill(62, 39, 42, 66, 39, 113, TEAL);
  // Loading bays: two open, one shuttered. The center bay is straight from spawn.
  for (const [a, b] of [[32, 49], [55, 74], [82, 98]]) {
    fill(a, 4, z0, b, 20, z0 + 1, AIR);
    fill(a - 1, 4, z0 - 1, a, 22, z0 + 1, BRASS);
    fill(b, 4, z0 - 1, b + 1, 22, z0 + 1, BRASS);
    fill(a - 1, 21, z0 - 1, b + 1, 22, z0 + 1, INK);
  }
  for (let y = 16; y <= 20; y += 2) fill(33, y, 44, 48, y, 44, RUST);
  fill(83, 5, 44, 97, 19, 44, INK);
  for (let y = 7; y <= 18; y += 3) fill(83, y, 43, 97, y, 43, TEAL);
  fill(87, 12, 43, 93, 15, 43, BLUEGLASS);
  fill(54, 18, 39, 75, 19, 44, INK);
  for (const x of [54, 75]) fill(x, 2, 39, x + 1, 18, 40, INK);
  for (const x of [57, 63, 69]) fill(x, 3, 42, x + 1, 3, 42, BRASS);
  // Walkable interior: racking, a mezzanine, stairs and a working forklift.
  for (const x of [30, 46, 80, 97]) for (const z of [54, 76, 99]) fill(x, 4, z, x + 1, 28, z + 1, INK);
  for (const z of [54, 76, 99]) fill(30, 27, z, 98, 28, z + 1, INK);
  fill(28, 16, 87, 100, 17, 107, METAL);
  fill(28, 18, 87, 100, 19, 87, BRASS);
  for (let x = 32; x < 98; x += 10) fill(x, 18, 87, x + 1, 21, 87, INK);
  // The stair runs beside the shelving, with a landing and an opening in the rail.
  for (let s = 0; s < 12; s++) fill(40, 4, 71 + s, 45, 4 + s, 71 + s, METAL);
  fill(40, 16, 83, 45, 16, 86, METAL);
  fill(40, 16, 87, 45, 17, 89, METAL);
  fill(40, 18, 87, 45, 21, 87, AIR);
  for (const x of [32, 38, 84, 94]) {
    fill(x, 4, 55, x + 1, 20, 56, INK);
    fill(x, 4, 75, x + 1, 20, 76, INK);
  }
  for (const y of [8, 14, 20]) {
    fill(32, y, 55, 39, y, 76, CEDAR);
    fill(84, y, 55, 96, y, 76, CEDAR);
  }
  crate(32, 4, 56, 5, CARDBOARD); crate(85, 4, 57, 6, OCHRE);
  crate(85, 9, 66, 5, FLOOR); crate(33, 15, 61, 5, TEAL);
  crate(52, 4, 57, 8, CEDAR); crate(69, 4, 57, 7, CARDBOARD);
  barrel(77, 4, 64); barrel(79, 4, 68); barrel(55, 4, 76);
  warehouseForklift(80, 78);
  // Hanging fixtures attach to the cross-beams instead of hovering in mid-air.
  for (const [x, z] of [[43, 57], [85, 91]]) {
    fill(x, 25, z, x, 32, z, INK);
    fill(x - 2, 23, z - 2, x + 2, 24, z + 2, LAMP);
    addLamp(x, 23, z);
  }
  // A rear loading door leads to a timber quay, with safety stripes and bollards.
  fill(57, 4, z1 - 1, 74, 19, z1, AIR);
  fill(56, 4, z1, 56, 21, z1, BRASS); fill(75, 4, z1, 75, 21, z1, BRASS);
  fill(56, 20, z1, 75, 21, z1, INK);
  fill(9, 2, 112, 119, 2, 121, COBBLE);
  fill(54, 2, 120, 78, 2, 126, CEDAR);
  for (let x = 10; x <= 118; x += 9) {
    if (x >= 55 && x <= 78) continue;
    fill(x, 3, 121, x + 1, 6, 122, BRASS);
    fill(x, 7, 121, x + 1, 7, 122, INK);
  }
  for (const x of [10, 117]) for (const z of [10, 111]) {
    fill(x, 2, z, x + 2, 6, z + 2, INK);
    fill(x, 7, z, x + 2, 7, z + 2, BRASS);
  }
}

const MAPS = [
  { id: 'house', name: "WEN'S HOUSE", desc: 'A TWO-STOREY HOUSE WITH A GARDEN, SHED AND TNT BARRELS. TAKE IT DOWN PIECE BY PIECE.', sign: true, centre: true, spawn: voxSpawn(64 + MOFF, 9 + MOFF, Math.PI), build: buildHouse },
  { id: 'shed', name: 'BACKYARD SHED', desc: 'A CEDAR WORKSHOP WITH A GREENHOUSE, WALKABLE LOFT, COVERED PORCH AND GARDEN.', sign: false, centre: true, spawn: voxSpawn(64 + MOFF, 24 + MOFF, Math.PI), build: buildShed },
  { id: 'city', name: 'DOWNTOWN', desc: 'A BIGGER CITY: FOUNDRY, OFFICE, APARTMENTS, PARK, HOTEL, DINER, CAR PARK, SHOPS AND TOWN HALL. PRESS E BY A CAR OR THE BUS TO DRIVE IT.', sign: false, spawn: voxSpawn(64, 64, 0), build: buildCity },
  { id: 'warehouse', name: 'DOCKSIDE WAREHOUSE', desc: 'STACKED CONTAINERS, A SUSPENDED LOAD, WORKING GANTRY, SKYLIT HANGAR AND REAR QUAY.', sign: false, centre: true, spawn: voxSpawn(64 + MOFF, 13 + MOFF, Math.PI), build: buildWarehouse },
];
let curMap = 0, signActive = true;
function applyMapEnvironment() {
  const id = MAPS[curMap].id;
  ground.material.map = id === 'city' ? cityGroundTex : id === 'warehouse' ? portGroundTex : groundTex;
  ground.material.needsUpdate = true;
  tufts.visible = id === 'house' || id === 'shed';
  HORIZON.setHex(id === 'city' ? 0xe8d9bf : id === 'warehouse' ? 0xa8c3cf : id === 'shed' ? 0xf2e1c5 : 0xcfe3f1);
  SKYTOP.setHex(id === 'city' ? 0x527ba8 : id === 'warehouse' ? 0x315b7a : id === 'shed' ? 0x549aca : 0x2f78d2);
  scene.fog.color.copy(HORIZON);
  sun.color.setHex(id === 'city' ? 0xffdfb0 : id === 'warehouse' ? 0xeaf3ff : 0xfff0d8);
  sun.intensity = id === 'warehouse' ? 2.9 : id === 'city' ? 3.1 : 3.4;
}
function centreMap() {
  // Move everything above bedrock from the original 1..126 footprint into the middle of the grid.
  const src = grid.slice();
  grid.fill(0, STRY);
  for (let j = 1; j < SY - 1; j++) for (let k = 1; k <= 126; k++) {
    const a = j * STRY + k * STRZ, b = j * STRY + (k + MOFF) * STRZ + MOFF;
    grid.set(src.subarray(a + 1, a + 127), b + 1);
  }
  for (const L of MAP_LAMPS) { L[0] += MOFF; L[2] += MOFF; }
}
function genWorld() {
  clearWorld();
  MAPS[curMap].build();
  if (MAPS[curMap].centre) centreMap();
  signActive = MAPS[curMap].sign !== false;
  checkStructure(true);
  solidCount = 0;
  for (let id = STRY; id < N; id++) if (grid[id] !== 0) solidCount++;
  for (const v of vehicles) solidCount += v.count;
  initialCount = Math.max(1, solidCount); score = 0;
  for (const c of chunks) if (!c.dirty) { c.dirty = true; dirtyQ.push(c); }
  applyMapLamps();
  applyMapEnvironment();
}

/* ============================== house sign ============================== */
const SIGN_TEXT = "Wen's House";
const SIGN_CELLS = SIGN_W * SIGN_H;
const signCanvas = canvasOf(SIGN_W * 4, SIGN_H * 4);
const signTex = new THREE.CanvasTexture(signCanvas);
signTex.magFilter = THREE.NearestFilter; signTex.minFilter = THREE.LinearFilter; signTex.generateMipmaps = false;
signTex.colorSpace = THREE.SRGBColorSpace;
function drawSign() {
  const W = signCanvas.width, H = signCanvas.height;
  const tg = canvasOf(W, H).getContext('2d', { willReadFrequently: true });
  tg.font = '8px "Press Start 2P", monospace'; tg.textBaseline = 'top'; tg.fillStyle = '#fff';
  tg.fillText(SIGN_TEXT, 4, 4, W - 10);
  const src = tg.getImageData(0, 0, W, H).data;
  const lit = (x, y) => src[(x + y * W) * 4 + 3] > 120;
  let x0 = W, x1 = -1, y0 = H, y1 = -1;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (lit(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const g = signCanvas.getContext('2d'), im = g.createImageData(W, H), d = im.data;
  const put = (x, y, r, gg, b) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const o = (x + y * W) * 4; d[o] = r; d[o + 1] = gg; d[o + 2] = b; d[o + 3] = 255; };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = Math.min(x, y, W - 1 - x, H - 1 - y);
    if (e === 0) put(x, y, 34, 21, 12);
    else if (e === 1) put(x, y, 168, 122, 70);
    else { const f = 0.86 + 0.28 * hash3(x >> 2, y, 9); put(x, y, 88 * f, 58 * f, 33 * f); }
  }
  if (x1 >= 0) {
    const ox = Math.round((W - (x1 - x0 + 1)) / 2) - x0, oy = Math.round((H - (y1 - y0 + 1)) / 2) - y0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (lit(x, y)) put(x + ox + 1, y + oy + 1, 26, 15, 8);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) if (lit(x, y)) put(x + ox, y + oy, 255, 234, 186);
  }
  g.putImageData(im, 0, 0);
  signTex.needsUpdate = true;
}
// one quad per board voxel, so lettering disappears exactly where the board is destroyed
const signAlive = new Uint8Array(SIGN_CELLS), signIndex = new Uint16Array(SIGN_CELLS * 6);
const signGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(SIGN_CELLS * 12), nrm = new Float32Array(SIGN_CELLS * 12), uv = new Float32Array(SIGN_CELLS * 8);
  const z = (SIGN_K + MOFF) * VS + OZ - 0.006;
  for (let r = 0; r < SIGN_H; r++) for (let c = 0; c < SIGN_W; c++) {
    const n = c + r * SIGN_W, i = SIGN_I0 + MOFF + c, j = SIGN_J0 + r;
    const xa = (i + 1) * VS + OX, xb = i * VS + OX, ya = (j - 1) * VS, yb = j * VS;
    const ua = (SIGN_W - 1 - c) / SIGN_W, ub = (SIGN_W - c) / SIGN_W, va = r / SIGN_H, vb = (r + 1) / SIGN_H;
    pos.set([xa, ya, z, xb, ya, z, xb, yb, z, xa, yb, z], n * 12);
    uv.set([ua, va, ub, va, ub, vb, ua, vb], n * 8);
    for (let q = 0; q < 4; q++) nrm[n * 12 + q * 3 + 2] = -1;
  }
  signGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  signGeo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  signGeo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  signGeo.setIndex(new THREE.BufferAttribute(signIndex, 1));
  signGeo.computeBoundingSphere();
}
const signMesh = new THREE.Mesh(signGeo, new THREE.MeshLambertMaterial({ map: signTex, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
signMesh.receiveShadow = true; signMesh.matrixAutoUpdate = false;
scene.add(signMesh);
function rebuildSignIndex() {
  let q = 0;
  for (let n = 0; n < SIGN_CELLS; n++) if (signAlive[n]) { const b = n * 4; signIndex[q++] = b; signIndex[q++] = b + 1; signIndex[q++] = b + 2; signIndex[q++] = b; signIndex[q++] = b + 2; signIndex[q++] = b + 3; }
  signGeo.setDrawRange(0, q);
  signGeo.index.needsUpdate = true;
  signMesh.visible = signActive && q > 0;
}
function resetSign() { signAlive.fill(1); rebuildSignIndex(); }
function updateSign() {
  if (!signActive) return;
  let changed = false;
  for (let n = 0; n < SIGN_CELLS; n++) {
    if (!signAlive[n]) continue;
    const id = idx(SIGN_I0 + MOFF + n % SIGN_W, SIGN_J0 + ((n / SIGN_W) | 0), SIGN_K + MOFF);
    if (grid[id] !== DARKWOOD || burn[id]) { signAlive[n] = 0; changed = true; }
  }
  if (changed) rebuildSignIndex();
}
drawSign();
if (document.fonts && document.fonts.load) document.fonts.load('8px "Press Start 2P"').then(drawSign, () => {});

/* ============================== raycast ============================== */
const RC = { hit: 0, x: 0, y: 0, z: 0, nx: 0, ny: 0, nz: 0, t: 0, id: 0, m: 0 };
function raycast(ox, oy, oz, dx, dy, dz, maxD) {
  RC.veh = null;
  RC.hit = 0;
  let tG = Infinity;
  if (dy < -1e-6 && oy > 0) tG = oy / -dy;
  const gx = (ox - OX) / VS, gy = oy / VS + 1, gz = (oz - OZ) / VS;
  let t0 = 0, t1 = maxD / VS, ok = true;
  const o3 = [gx, gy, gz], d3 = [dx, dy, dz], hi3 = [SX - 1, SY - 1, SZ - 1];
  for (let a = 0; a < 3 && ok; a++) {
    if (Math.abs(d3[a]) < 1e-9) { if (o3[a] < 1 || o3[a] >= hi3[a]) ok = false; }
    else {
      let ta = (1 - o3[a]) / d3[a], tb = (hi3[a] - o3[a]) / d3[a];
      if (ta > tb) { const s = ta; ta = tb; tb = s; }
      if (ta > t0) t0 = ta; if (tb < t1) t1 = tb;
      if (t0 > t1) ok = false;
    }
  }
  if (ok) {
    const st = t0 + 1e-4;
    const px = gx + dx * st, py = gy + dy * st, pz = gz + dz * st;
    let i = Math.min(SX - 2, Math.max(1, Math.floor(px))), j = Math.min(SY - 2, Math.max(1, Math.floor(py))), k = Math.min(SZ - 2, Math.max(1, Math.floor(pz)));
    const si = dx > 0 ? 1 : -1, sj = dy > 0 ? 1 : -1, sk = dz > 0 ? 1 : -1;
    const tdx = dx !== 0 ? Math.abs(1 / dx) : Infinity, tdy = dy !== 0 ? Math.abs(1 / dy) : Infinity, tdz = dz !== 0 ? Math.abs(1 / dz) : Infinity;
    let tmx = dx !== 0 ? st + (dx > 0 ? i + 1 - px : px - i) * tdx : Infinity;
    let tmy = dy !== 0 ? st + (dy > 0 ? j + 1 - py : py - j) * tdy : Infinity;
    let tmz = dz !== 0 ? st + (dz > 0 ? k + 1 - pz : pz - k) * tdz : Infinity;
    let nx = 0, ny = 0, nz = 0, t = st;
    for (let n = 0; n < 700; n++) {
      const id = i + k * STRZ + j * STRY, m = grid[id];
      if (m !== 0) {
        RC.hit = 1; RC.id = id; RC.m = m; RC.t = t * VS;
        RC.x = ox + dx * RC.t; RC.y = oy + dy * RC.t; RC.z = oz + dz * RC.t; RC.nx = nx; RC.ny = ny; RC.nz = nz;
        return 1;
      }
      if (tmx < tmy && tmx < tmz) { t = tmx; tmx += tdx; i += si; nx = -si; ny = 0; nz = 0; if (i < 1 || i > SX - 2) break; }
      else if (tmy < tmz) { t = tmy; tmy += tdy; j += sj; nx = 0; ny = -sj; nz = 0; if (j < 1 || j > SY - 2) break; }
      else { t = tmz; tmz += tdz; k += sk; nx = 0; ny = 0; nz = -sk; if (k < 1 || k > SZ - 2) break; }
      if (t > t1) break;
    }
  }
  if (tG <= maxD) {
    RC.hit = 2; RC.t = tG; RC.x = ox + dx * tG; RC.y = 0; RC.z = oz + dz * tG; RC.nx = 0; RC.ny = 1; RC.nz = 0; RC.m = 0;
    return 2;
  }
  return 0;
}
// Vehicles are not part of the grid, so tool rays also test their voxel hulls.
function raycastAll(ox, oy, oz, dx, dy, dz, maxD) {
  const vhit = rayVehicles(ox, oy, oz, dx, dy, dz, maxD);
  const h = vhit ? raycast(ox, oy, oz, dx, dy, dz, vhit.t) : raycast(ox, oy, oz, dx, dy, dz, maxD);
  if (vhit && (h === 0 || vhit.t <= RC.t)) {
    RC.hit = 1; RC.t = vhit.t; RC.x = vhit.x; RC.y = vhit.y; RC.z = vhit.z; RC.nx = vhit.nx; RC.ny = vhit.ny; RC.nz = vhit.nz; RC.m = vhit.m; RC.id = -1; RC.veh = vhit.v;
    return 1;
  }
  return h;
}
function solidAt(x, y, z) {
  if (y < 0) return true;
  const i = Math.floor((x - OX) / VS), j = Math.floor(y / VS) + 1, k = Math.floor((z - OZ) / VS);
  if (i < 1 || i > SX - 2 || k < 1 || k > SZ - 2 || j > SY - 2) return false;
  return grid[i + k * STRZ + j * STRY] !== 0;
}

/* ============================== debris ============================== */
function writeMat(arr, o, px, py, pz, qx, qy, qz, qw, s) {
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz, xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
  arr[o] = (1 - (yy + zz)) * s; arr[o + 1] = (xy + wz) * s; arr[o + 2] = (xz - wy) * s; arr[o + 3] = 0;
  arr[o + 4] = (xy - wz) * s; arr[o + 5] = (1 - (xx + zz)) * s; arr[o + 6] = (yz + wx) * s; arr[o + 7] = 0;
  arr[o + 8] = (xz + wy) * s; arr[o + 9] = (yz - wx) * s; arr[o + 10] = (1 - (xx + yy)) * s; arr[o + 11] = 0;
  arr[o + 12] = px; arr[o + 13] = py; arr[o + 14] = pz; arr[o + 15] = 1;
}
const MAXD = 3600;
const dPos = new Float32Array(MAXD * 3), dVel = new Float32Array(MAXD * 3), dAxis = new Float32Array(MAXD * 3);
const dAng = new Float32Array(MAXD), dSpin = new Float32Array(MAXD), dSize = new Float32Array(MAXD), dRest = new Float32Array(MAXD);
const dState = new Uint8Array(MAXD);
let dNext = 0, dAwake = 0;
const unitBox = new THREE.BoxGeometry(1, 1, 1);
const debrisMesh = new THREE.InstancedMesh(unitBox, new THREE.MeshLambertMaterial(), MAXD);
debrisMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXD * 3).fill(1), 3);
debrisMesh.instanceMatrix.array.fill(0);
debrisMesh.frustumCulled = false; debrisMesh.castShadow = true; debrisMesh.receiveShadow = true;
scene.add(debrisMesh);
function spawnDebris(x, y, z, vx, vy, vz, r, g, b, size) {
  const n = dNext; dNext = (dNext + 1) % MAXD;
  const o = n * 3;
  dPos[o] = x; dPos[o + 1] = y; dPos[o + 2] = z; dVel[o] = vx; dVel[o + 1] = vy; dVel[o + 2] = vz;
  let ax = Math.random() - 0.5, ay = Math.random() - 0.5, az = Math.random() - 0.5; const l = Math.hypot(ax, ay, az) || 1;
  dAxis[o] = ax / l; dAxis[o + 1] = ay / l; dAxis[o + 2] = az / l;
  dAng[n] = Math.random() * 6; dSpin[n] = (Math.random() - 0.5) * 16; dSize[n] = size; dRest[n] = 0; dState[n] = 1;
  const ca = debrisMesh.instanceColor.array; ca[o] = r; ca[o + 1] = g; ca[o + 2] = b;
  debrisMesh.instanceColor.needsUpdate = true;
}
function wakeDebris(cx, cy, cz, r, push) {
  const r2 = r * r;
  for (let n = 0; n < MAXD; n++) {
    if (dState[n] === 0) continue;
    const o = n * 3, dx = dPos[o] - cx, dy = dPos[o + 1] - cy, dz = dPos[o + 2] - cz, d2 = dx * dx + dy * dy + dz * dz;
    if (d2 > r2) continue;
    dState[n] = 1; dRest[n] = 0;
    if (push > 0) { const d = Math.sqrt(d2) + 0.2, f = push * (1 - Math.sqrt(d2) / r) / d; dVel[o] += dx * f; dVel[o + 1] += dy * f + push * 0.25; dVel[o + 2] += dz * f; dSpin[n] = (Math.random() - 0.5) * 20; }
  }
}
function updateDebris(dt) {
  const M = debrisMesh.instanceMatrix.array;
  let awake = 0;
  for (let n = 0; n < MAXD; n++) {
    if (dState[n] !== 1) continue;
    awake++;
    const o = n * 3, hs = dSize[n] * 0.5;
    const x = dPos[o], y = dPos[o + 1], z = dPos[o + 2];
    let vx = dVel[o], vy = dVel[o + 1] - GRAV * dt, vz = dVel[o + 2];
    let nx = x + vx * dt, ny = y + vy * dt, nz = z + vz * dt, hit = false;
    if (ny < hs) { ny = hs; vy = vy < -2 ? -vy * 0.32 : 0; vx *= 0.82; vz *= 0.82; hit = true; }
    else if (solidAt(nx, ny - hs, nz)) {
      hit = true;
      if (!solidAt(nx, y - hs, nz)) { ny = y; vy = Math.abs(vy) > 2 ? -vy * 0.3 : 0; vx *= 0.82; vz *= 0.82; }
      else if (!solidAt(x, ny - hs, z)) { nx = x; nz = z; vx = -vx * 0.4; vz = -vz * 0.4; }
      else { nx = x; nz = z; ny = y; vx = -vx * 0.3; vy = -vy * 0.3; vz = -vz * 0.3; if (solidAt(x, y - hs, z)) ny = y + 0.12; }
    }
    dPos[o] = nx; dPos[o + 1] = ny; dPos[o + 2] = nz; dVel[o] = vx; dVel[o + 1] = vy; dVel[o + 2] = vz;
    if (hit) dSpin[n] *= 0.75;
    dAng[n] += dSpin[n] * dt;
    if (hit && vx * vx + vy * vy + vz * vz < 0.2) { dRest[n] += dt; if (dRest[n] > 0.35) dState[n] = 2; } else dRest[n] = 0;
    const ha = dAng[n] * 0.5, s = Math.sin(ha);
    writeMat(M, n * 16, nx, ny, nz, dAxis[o] * s, dAxis[o + 1] * s, dAxis[o + 2] * s, Math.cos(ha), dSize[n]);
  }
  if (awake || dAwake) { debrisMesh.instanceMatrix.needsUpdate = true; shadowDirty = true; }
  dAwake = awake;
}

/* ============================== fx particles ============================== */
const MAXF = 1500;
const fPos = new Float32Array(MAXF * 3), fVel = new Float32Array(MAXF * 3), fLife = new Float32Array(MAXF), fMax = new Float32Array(MAXF), fSize = new Float32Array(MAXF);
const fType = new Uint8Array(MAXF);
let fNext = 0;
const fxMesh = new THREE.InstancedMesh(unitBox, new THREE.MeshBasicMaterial(), MAXF);
fxMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAXF * 3), 3);
fxMesh.instanceMatrix.array.fill(0);
fxMesh.frustumCulled = false;
scene.add(fxMesh);
// types: 0 fire, 1 smoke, 2 spark, 3 dust, 4 plasma spark, 5 flamethrower jet
function spawnFx(type, x, y, z, vx, vy, vz, life, size) {
  const n = fNext; fNext = (fNext + 1) % MAXF;
  const o = n * 3;
  fPos[o] = x; fPos[o + 1] = y; fPos[o + 2] = z; fVel[o] = vx; fVel[o + 1] = vy; fVel[o + 2] = vz;
  fLife[n] = life; fMax[n] = life; fSize[n] = size; fType[n] = type;
}
function updateFx(dt) {
  const M = fxMesh.instanceMatrix.array, C = fxMesh.instanceColor.array;
  for (let n = 0; n < MAXF; n++) {
    if (fLife[n] <= 0) continue;
    const o = n * 3, mo = n * 16;
    fLife[n] -= dt;
    if (fLife[n] <= 0) { M[mo] = M[mo + 5] = M[mo + 10] = 0; continue; }
    const t = 1 - fLife[n] / fMax[n], type = fType[n];
    let s = fSize[n], r, g, b, drag = 0;
    if (type === 5) {
      fVel[o + 1] += 2.5 * dt; drag = 1.6; s *= (0.25 + 1.6 * t) * (1 - t * t * 0.85);
      if (t < 0.3) { const q = t / 0.3; r = 3.4 - 1.2 * q; g = 2.0 - 1.3 * q; b = 0.6 - 0.5 * q; }
      else { const q = (t - 0.3) / 0.7; r = 2.2 - 1.9 * q; g = 0.7 - 0.62 * q; b = 0.1 - 0.07 * q; }
    } else if (type === 0) {
      fVel[o + 1] += 5 * dt; drag = 2.2; s *= 1 - 0.7 * t;
      if (t < 0.25) { const q = t / 0.25; r = 6 - 2 * q; g = 3.6 - 2.2 * q; b = 1.2 - 1.0 * q; }
      else if (t < 0.7) { const q = (t - 0.25) / 0.45; r = 4 - 2.9 * q; g = 1.4 - 1.2 * q; b = 0.2 - 0.17 * q; }
      else { const q = (t - 0.7) / 0.3; r = 1.1 - 1.03 * q; g = 0.2 - 0.14 * q; b = 0.03 + 0.03 * q; }
    } else if (type === 1) {
      fVel[o + 1] += 1.2 * dt; drag = 1.3; s *= (0.6 + 0.9 * t) * (t > 0.7 ? (1 - t) / 0.3 : 1);
      r = g = b = 0.09 - 0.05 * t;
    } else if (type === 2 || type === 4) {
      fVel[o + 1] -= 14 * dt; s *= 1 - t;
      if (type === 2) { r = 7 - 3 * t; g = 3.6 - 2.4 * t; b = 0.9 - 0.7 * t; } else { r = 1.2; g = 4.5; b = 8; }
      if (fPos[o + 1] < 0.02 && fVel[o + 1] < 0) fVel[o + 1] *= -0.4;
    } else {
      drag = 3; fVel[o + 1] += 0.4 * dt; s *= (0.7 + t) * (1 - t);
      r = 0.5; g = 0.46; b = 0.4;
    }
    if (drag) { const k = Math.max(0, 1 - drag * dt); fVel[o] *= k; fVel[o + 1] *= k; fVel[o + 2] *= k; }
    fPos[o] += fVel[o] * dt; fPos[o + 1] += fVel[o + 1] * dt; fPos[o + 2] += fVel[o + 2] * dt;
    M[mo] = s; M[mo + 5] = s; M[mo + 10] = s; M[mo + 12] = fPos[o]; M[mo + 13] = fPos[o + 1]; M[mo + 14] = fPos[o + 2]; M[mo + 15] = 1;
    C[o] = r; C[o + 1] = g; C[o + 2] = b;
  }
  fxMesh.instanceMatrix.needsUpdate = true; fxMesh.instanceColor.needsUpdate = true;
}
const rnd = (s) => (Math.random() - 0.5) * 2 * s;
function burstDust(x, y, z, n, sp) { for (let q = 0; q < n; q++) spawnFx(3, x + rnd(0.2), y + rnd(0.2), z + rnd(0.2), rnd(sp), Math.random() * sp, rnd(sp), 0.5 + Math.random() * 0.6, 0.22 + Math.random() * 0.25); }
function burstSparks(type, x, y, z, n, sp) { for (let q = 0; q < n; q++) spawnFx(type, x, y, z, rnd(sp), Math.random() * sp, rnd(sp), 0.25 + Math.random() * 0.4, 0.05 + Math.random() * 0.05); }

/* ============================== audio ============================== */
let AC = null, master = null, noiseBuf = null, laserGain = null, flameGain = null;
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try { AC = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { AC = null; return; }
  master = AC.createGain(); master.gain.value = 0.45;
  const comp = AC.createDynamicsCompressor(); master.connect(comp); comp.connect(AC.destination);
  noiseBuf = AC.createBuffer(1, AC.sampleRate * 2, AC.sampleRate);
  const ch = noiseBuf.getChannelData(0); for (let n = 0; n < ch.length; n++) ch[n] = Math.random() * 2 - 1;
  const o1 = AC.createOscillator(), o2 = AC.createOscillator(); o1.type = 'sawtooth'; o1.frequency.value = 184; o2.type = 'square'; o2.frequency.value = 371;
  const lf = AC.createBiquadFilter(); lf.type = 'bandpass'; lf.frequency.value = 900; lf.Q.value = 0.8;
  laserGain = AC.createGain(); laserGain.gain.value = 0; o1.connect(lf); o2.connect(lf); lf.connect(laserGain); laserGain.connect(master); o1.start(); o2.start();
  const ns = AC.createBufferSource(); ns.buffer = noiseBuf; ns.loop = true;
  const ff = AC.createBiquadFilter(); ff.type = 'bandpass'; ff.frequency.value = 620; ff.Q.value = 0.5;
  flameGain = AC.createGain(); flameGain.gain.value = 0; ns.connect(ff); ff.connect(flameGain); flameGain.connect(master); ns.start();
}
function sNoise(dur, f0, f1, vol) {
  if (!AC || vol < 0.004) return;
  const t = AC.currentTime, s = AC.createBufferSource(); s.buffer = noiseBuf; s.playbackRate.value = 0.7 + Math.random() * 0.6;
  const f = AC.createBiquadFilter(); f.type = 'lowpass'; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  s.connect(f); f.connect(g); g.connect(master); s.start(t, Math.random() * 0.5, dur + 0.05);
}
function sTone(f0, f1, dur, vol, type) {
  if (!AC || vol < 0.004) return;
  const t = AC.currentTime, o = AC.createOscillator(); o.type = type || 'sine';
  o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  const g = AC.createGain(); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
}
let lastCrumble = 0;

/* ============================== destruction ============================== */
let structDirty = false, structT = 0, shake = 0;
const pending = [];
const lastBlast = { x: 0, y: 0, z: 0, r: 0, t: -10 };
let clock = 0;
const NB26 = [], NB6B = [1, -1, STRZ, -STRZ, STRY, STRY, -STRY];
for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) if (a || b || c) NB26.push(a + b * STRZ + c * STRY);

function triggerTNT(id) {
  const st = [id];
  let sx = 0, sy = 0, sz = 0, cnt = 0;
  while (st.length) {
    const c = st.pop();
    const j = (c / STRY) | 0, r = c - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
    sx += i; sy += j; sz += k; cnt++;
    for (let n = 0; n < 26; n++) {
      const x = c + NB26[n];
      if (grid[x] === TNT) { grid[x] = 0; burn[x] = 0; solidCount--; score += VALUE[TNT]; markDirtyId(x); st.push(x); }
    }
  }
  const x = (sx / cnt + 0.5) * VS + OX, y = (sy / cnt - 0.5) * VS, z = (sz / cnt + 0.5) * VS + OZ;
  for (const p of pending) if (Math.hypot(p.x - x, p.y - y, p.z - z) < 0.9) return;
  pending.push({ x, y, z, r: 2.5, t: 0.1 + Math.random() * 0.22 });
}

const R3 = (v) => Math.round(v * 1000) / 1000;
function carve(cx, cy, cz, r, power, force, prob, dx, dy, dz) {
  if (mp.active && !mp.silent && !mp.replaying) {
    // Coordinates are quantised before use so every client carves exactly the same voxels.
    cx = R3(cx); cy = R3(cy); cz = R3(cz); r = R3(r); power = R3(power); force = R3(force); prob = R3(prob); dx = R3(dx); dy = R3(dy); dz = R3(dz);
    mp.sendCarve([cx, cy, cz, r, power, force, prob, dx, dy, dz]);
  }
  return carveLocal(cx, cy, cz, r, power, force, prob, dx, dy, dz);
}
function carveLocal(cx, cy, cz, r, power, force, prob, dx, dy, dz) {
  const gcx = (cx - OX) / VS, gcy = cy / VS + 1, gcz = (cz - OZ) / VS, gr = r / VS;
  const i0 = Math.max(1, Math.floor(gcx - gr)), i1 = Math.min(SX - 2, Math.ceil(gcx + gr)), j0 = Math.max(1, Math.floor(gcy - gr)), j1 = Math.min(SY - 2, Math.ceil(gcy + gr)), k0 = Math.max(1, Math.floor(gcz - gr)), k1 = Math.min(SZ - 2, Math.ceil(gcz + gr));
  if (i0 > i1 || j0 > j1 || k0 > k1) return 0;
  let removed = 0, spawned = 0;
  for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
    const id = i + k * STRZ + j * STRY, m = grid[id];
    if (m === 0 || m === 255) continue;
    const ex = i + 0.5 - gcx, ey = j + 0.5 - gcy, ez = k + 0.5 - gcz, d2 = ex * ex + ey * ey + ez * ez;
    const eff = gr * Math.min(1, power / HARD[m]) * (0.82 + 0.36 * hash3(i, j, k));
    if (d2 > eff * eff) continue;
    grid[id] = 0; burn[id] = 0; removed++; score += VALUE[m];
    if (m === TNT) triggerTNT(id);
    if (spawned < 280 && Math.random() < prob) {
      spawned++;
      voxelColor(m, i, j, k);
      const d = Math.sqrt(d2) + 0.3, f = force * (0.35 + Math.random() * 0.9) / d;
      const lamp = m === LAMP ? 0.25 : 1;
      spawnDebris((i + 0.5) * VS + OX, (j - 0.5) * VS, (k + 0.5) * VS + OZ,
        ex * f + dx * force * 0.5 + rnd(0.8), ey * f + dy * force * 0.5 + Math.random() * 2.2, ez * f + dz * force * 0.5 + rnd(0.8),
        _c[0] * lamp, _c[1] * lamp, _c[2] * lamp, m === GLASS ? 0.07 + Math.random() * 0.07 : 0.1 + Math.random() * 0.11);
    }
  }
  if (removed) {
    solidCount -= removed;
    markDirtyBox(i0, j0, k0, i1, j1, k1);
    structDirty = true;
    wakeDebris(cx, cy, cz, r + 0.7, 0);
    if (clock - lastCrumble > 0.07) { lastCrumble = clock; sNoise(0.16, 2200, 400, Math.min(0.16, 0.03 + removed * 0.004)); }
  }
  return removed;
}

/* fire */
const MAXFIRE = 900;
const fireIds = new Int32Array(MAXFIRE), fireLife = new Float32Array(MAXFIRE);
let fireN = 0, fireAcc = 0;
function ignite(id) {
  if (mp.active && !mp.isHost) { if (!mp.silent && !mp.remoteFx) mp.queueIgnite(id); return false; }
  const ok = igniteLocal(id);
  if (ok && mp.active) mp.fireAdded(id);
  return ok;
}
function igniteForce(id) { if (igniteLocal(id)) fireLife[fireN - 1] = 1e9; }
function burnOut(id) {
  const m = grid[id];
  if (m === 0) return;
  grid[id] = 0; burn[id] = 0; solidCount--; markDirtyId(id); structDirty = true;
  if (m === TNT) triggerTNT(id);
}
function takeFireHost() { for (let n = 0; n < fireN; n++) fireLife[n] = FLAM[grid[fireIds[n]]] * (0.55 + 0.9 * Math.random()); }
function igniteLocal(id) {
  const m = grid[id];
  if (m === 0 || FLAM[m] <= 0 || burn[id] || fireN >= MAXFIRE) return false;
  burn[id] = 1; fireIds[fireN] = id; fireLife[fireN] = FLAM[m] * (0.55 + 0.9 * Math.random()); fireN++;
  markDirtyId(id);
  return true;
}
function igniteAt(x, y, z) {
  const i = Math.floor((x - OX) / VS), j = Math.floor(y / VS) + 1, k = Math.floor((z - OZ) / VS);
  if (i < 1 || i > SX - 2 || j < 1 || j > SY - 2 || k < 1 || k > SZ - 2) return false;
  return ignite(i + k * STRZ + j * STRY);
}
function fireTick(dt) {
  const follower = mp.active && !mp.isHost;
  for (let n = fireN - 1; n >= 0; n--) {
    const id = fireIds[n];
    let dead = false;
    if (grid[id] === 0 || !burn[id]) { burn[id] = 0; dead = true; }
    else if (follower) { /* the room host decides how fire spreads and when blocks burn away */ }
    else {
      fireLife[n] -= dt;
      for (let t = 0; t < 2; t++) if (Math.random() < 0.24) ignite(id + NB6B[(Math.random() * 7) | 0]);
      if (fireLife[n] <= 0) {
        const m = grid[id];
        grid[id] = 0; burn[id] = 0; solidCount--; score += VALUE[m]; markDirtyId(id); structDirty = true; dead = true;
        if (mp.active) mp.sendBurn(id);
        if (m === TNT) triggerTNT(id);
        else if (Math.random() < 0.06) {
          const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
          spawnDebris((i + 0.5) * VS + OX, (j - 0.5) * VS, (k + 0.5) * VS + OZ, rnd(0.5), 0.5, rnd(0.5), 0.03, 0.025, 0.02, 0.12);
        }
      }
    }
    if (dead) { fireN--; fireIds[n] = fireIds[fireN]; fireLife[n] = fireLife[fireN]; }
  }
}
function fireFx(dt) {
  if (!fireN) { fireLight.intensity = 0; return; }
  const cnt = Math.min(9, 1 + (fireN / 60) | 0);
  for (let q = 0; q < cnt; q++) {
    const id = fireIds[(Math.random() * fireN) | 0];
    const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
    const x = (i + 0.5) * VS + OX, y = (j - 0.5) * VS, z = (k + 0.5) * VS + OZ;
    if (Math.random() < 0.8) spawnFx(0, x + rnd(0.12), y + 0.1, z + rnd(0.12), rnd(0.4), 0.8 + Math.random() * 1.2, rnd(0.4), 0.5 + Math.random() * 0.5, 0.2 + Math.random() * 0.2);
    else spawnFx(1, x, y + 0.5, z, rnd(0.3), 1.2 + Math.random(), rnd(0.3), 1.6 + Math.random() * 1.2, 0.3 + Math.random() * 0.3);
    if (q === 0) { fireLight.position.lerp(_v1.set(x, y + 0.6, z), 0.08); }
  }
  fireLight.intensity = Math.min(34, 5 + fireN * 0.12) * (0.75 + Math.random() * 0.5);
}

/* explosions */
const flashGeo = new THREE.IcosahedronGeometry(1, 1);
const flashes = [0, 1, 2].map(() => { const m = new THREE.Mesh(flashGeo, new THREE.MeshBasicMaterial({ color: new THREE.Color(9, 5.5, 2) })); m.visible = false; m.userData = { t: 0, r: 1 }; scene.add(m); return m; });
let flashN = 0, expN = 0;
const decalTex = (() => {
  const c = canvasOf(32, 32), g = c.getContext('2d'), im = g.createImageData(32, 32), d = im.data;
  for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const r = Math.hypot(x - 15.5, y - 15.5) / 16, o = (x + y * 32) * 4;
    d[o] = d[o + 1] = d[o + 2] = 14; d[o + 3] = Math.max(0, Math.min(1, (1 - r) * 2.2 - Math.random() * 0.45)) * 235;
  }
  g.putImageData(im, 0, 0);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.colorSpace = THREE.SRGBColorSpace; return t;
})();
const decals = [];
for (let n = 0; n < 14; n++) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  m.rotation.x = -Math.PI / 2; m.visible = false; scene.add(m); decals.push(m);
}
let decalN = 0;
const flashEl = document.getElementById('flash');
function explode(x, y, z, r, src) {
  const remote = mp.remoteFx;
  if (mp.active && !remote && !mp.silent) mp.onExplode(x, y, z, r, src);
  if (!remote) carve(x, y, z, r, 7, 11, 0.22, 0, 0.25, 0);
  if (!remote) for (const v of vehicles) { const d = Math.hypot(v.x - x, v.z - z); if (d < r + v.l / 2 * VS && Math.abs(v.y + v.h * VS / 2 - y) < r + 1.5) damageVehicle(v, x, y, z, r, 7); }
  wakeDebris(x, y, z, r * 2.6, 9);
  if (!remote) for (let q = 0; q < 70; q++) { const a = Math.random() * 6.283, e = rnd(1), rr = r * (0.8 + Math.random() * 0.45), c = Math.sqrt(1 - e * e); igniteAt(x + Math.cos(a) * c * rr, y + e * rr, z + Math.sin(a) * c * rr); }
  for (let q = 0; q < 26; q++) spawnFx(0, x + rnd(r * 0.4), y + rnd(r * 0.4), z + rnd(r * 0.4), rnd(r * 3.2), rnd(r * 3.2) + 2, rnd(r * 3.2), 0.45 + Math.random() * 0.5, 0.35 + Math.random() * 0.55);
  for (let q = 0; q < 16; q++) spawnFx(1, x + rnd(r * 0.5), y + rnd(r * 0.4), z + rnd(r * 0.5), rnd(r * 1.6), Math.random() * 3, rnd(r * 1.6), 1.2 + Math.random() * 1.2, 0.3 + Math.random() * 0.4);
  burstSparks(2, x, y, z, 26, r * 5);
  const fl = flashes[flashN]; flashN = (flashN + 1) % flashes.length;
  fl.position.set(x, y, z); fl.userData.t = 0.14; fl.userData.r = r * 0.8; fl.visible = true;
  const L = expL[expN]; L.position.set(x, y + 0.3, z); L.intensity = 220; expT[expN] = 0.45; expN = (expN + 1) % expL.length;
  for (const b of bodies) {
    const ddx = b.pos.x - x, ddy = b.pos.y - y, ddz = b.pos.z - z, d = Math.hypot(ddx, ddy, ddz), R = r * 2.6;
    if (d < R) { const f = 13 * (1 - d / R) / (d + 0.3); b.vel.x += ddx * f; b.vel.y += ddy * f + 3; b.vel.z += ddz * f; b.ang.x += rnd(2.5); b.ang.y += rnd(2.5); b.ang.z += rnd(2.5); b.rest = 0; }
  }
  const px = player.x - x, py = player.y + 0.9 - y, pz = player.z - z, pd = Math.hypot(px, py, pz);
  if (pd < r * 3) { const f = 15 * (1 - pd / (r * 3)) / (pd + 0.4); player.vx += px * f; player.vy += py * f + 2.5; player.vz += pz * f; }
  shake = Math.min(1.6, shake + 2.2 / (1 + pd * 0.14));
  if (pd < 14) { flashEl.style.transition = 'none'; flashEl.style.opacity = String(0.4 * (1 - pd / 14)); requestAnimationFrame(() => { flashEl.style.transition = 'opacity .45s'; flashEl.style.opacity = '0'; }); }
  if (y < r * 0.9) { const dm = decals[decalN]; decalN = (decalN + 1) % decals.length; dm.position.set(x, 0.012, z); dm.scale.setScalar(r * 2.6); dm.rotation.z = Math.random() * 6; dm.visible = true; }
  lastBlast.x = x; lastBlast.y = y; lastBlast.z = z; lastBlast.r = r; lastBlast.t = clock;
  const vol = 1 / (1 + pd * 0.07);
  sNoise(1.3, 900, 50, 0.95 * vol); sTone(95, 24, 0.9, 0.9 * vol); sNoise(0.25, 5000, 800, 0.4 * vol);
}

/* ============================== structural integrity & rigid bodies ============================== */
const visited = new Uint8Array(N), queue = new Int32Array(N);
const bodies = [], MAXB = 22;
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q1 = new THREE.Quaternion();
function checkStructure(silent) {
  visited.fill(0); visited.fill(1, 0, STRY);
  let qt = 0, qh = 0;
  for (let k = 1; k < SZ - 1; k++) { let id = 1 + k * STRZ + STRY; for (let i = 1; i < SX - 1; i++, id++) if (grid[id] !== 0) { visited[id] = 1; queue[qt++] = id; } }
  while (qh < qt) {
    const c = queue[qh++];
    for (let n = 0; n < 26; n++) { const x = c + NB26[n]; if (grid[x] !== 0 && visited[x] === 0) { visited[x] = 1; queue[qt++] = x; } }
  }
  for (let id = STRY * 2; id < N - STRY; id++) {
    if (grid[id] === 0 || visited[id] !== 0) continue;
    let h = 0, t = 0; visited[id] = 2; queue[t++] = id;
    while (h < t) {
      const c = queue[h++];
      for (let n = 0; n < 26; n++) { const x = c + NB26[n]; if (grid[x] !== 0 && visited[x] === 0) { visited[x] = 2; queue[t++] = x; } }
    }
    handleComponent(t, silent);
  }
}
function handleComponent(n, silent) {
  if (silent) { for (let q = 0; q < n; q++) grid[queue[q]] = 0; return; }
  let heavy = 0, mini = 1e9, minj = 1e9, mink = 1e9, maxi = -1, maxj = -1, maxk = -1;
  for (let q = 0; q < n; q++) {
    const id = queue[q], m = grid[id];
    if (m !== GLASS && m !== LEAVES) heavy++;
    const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
    if (i < mini) mini = i; if (i > maxi) maxi = i; if (j < minj) minj = j; if (j > maxj) maxj = j; if (k < mink) mink = k; if (k > maxk) maxk = k;
  }
  markDirtyBox(mini, minj, mink, maxi, maxj, maxk);
  solidCount -= n;
  if (n < 14 || heavy < 8 || bodies.length >= MAXB) {
    const p = Math.min(1, 110 / n);
    for (let q = 0; q < n; q++) {
      const id = queue[q], m = grid[id];
      grid[id] = 0; burn[id] = 0; score += VALUE[m] * 0.5;
      if (Math.random() < p) {
        const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
        voxelColor(m, i, j, k);
        const lamp = m === LAMP ? 0.25 : 1;
        spawnDebris((i + 0.5) * VS + OX, (j - 0.5) * VS, (k + 0.5) * VS + OZ, rnd(0.7), rnd(0.5), rnd(0.7), _c[0] * lamp, _c[1] * lamp, _c[2] * lamp, m === LEAVES ? 0.13 : 0.14);
      }
    }
    return;
  }
  createBody(n, mini, minj, mink, maxi, maxj, maxk);
}
function createBody(n, mini, minj, mink, maxi, maxj, maxk) {
  const lx = maxi - mini + 3, ly = maxj - minj + 3, lz = maxk - mink + 3;
  const data = new Uint8Array(lx * ly * lz);
  let sx = 0, sy = 0, sz = 0;
  for (let q = 0; q < n; q++) {
    const id = queue[q], m = grid[id];
    const j = (id / STRY) | 0, r = id - j * STRY, k = (r / STRZ) | 0, i = r - k * STRZ;
    data[(i - mini + 1) + (k - mink + 1) * lx + (j - minj + 1) * lx * lz] = m;
    grid[id] = 0; burn[id] = 0;
    sx += i; sy += j; sz += k;
  }
  const comx = (sx / n + 0.5) * VS + OX, comy = (sy / n - 0.5) * VS, comz = (sz / n + 0.5) * VS + OZ;
  const off = [(mini - 1) * VS + OX - comx, (minj - 2) * VS - comy, (mink - 1) * VS + OZ - comz];
  const strs = [1, lx * lz, lx];
  const group = new THREE.Group();
  for (let j0 = 1; j0 <= ly - 2; j0 += CS) for (let k0 = 1; k0 <= lz - 2; k0 += CS) for (let i0 = 1; i0 <= lx - 2; i0 += CS) {
    meshRegion(data, strs, i0, j0, k0, Math.min(lx - 2, i0 + CS - 1), Math.min(ly - 2, j0 + CS - 1), Math.min(lz - 2, k0 + CS - 1), mini - 1, minj - 1, mink - 1, off, null);
    for (let b = 0; b < 3; b++) { const geo = bucketGeometry(BK[b]); if (geo) { geo.computeBoundingSphere(); group.add(makeVoxMesh(b, geo)); } }
  }
  // contact samples from surface voxels
  const surf = [];
  let inertia = 0;
  for (let j = 1; j <= ly - 2; j++) for (let k = 1; k <= lz - 2; k++) for (let i = 1; i <= lx - 2; i++) {
    const id = i + k * lx + j * lx * lz;
    if (!data[id]) continue;
    const x = (i + 0.5) * VS + off[0], y = (j + 0.5) * VS + off[1], z = (k + 0.5) * VS + off[2];
    inertia += x * x + y * y + z * z;
    if (!data[id - 1] || !data[id + 1] || !data[id - lx] || !data[id + lx] || !data[id - lx * lz] || !data[id + lx * lz]) surf.push(x, y, z);
  }
  const ns = Math.min(240, surf.length / 3), samples = new Float32Array(ns * 3), total = surf.length / 3;
  for (let s = 0; s < ns; s++) { const p = total <= 240 ? s : (Math.random() * total) | 0; samples[s * 3] = surf[p * 3]; samples[s * 3 + 1] = surf[p * 3 + 1]; samples[s * 3 + 2] = surf[p * 3 + 2]; }
  const b = {
    group, data, lx, ly, lz, off, n, samples,
    pos: new THREE.Vector3(comx, comy, comz), quat: new THREE.Quaternion(), vel: new THREE.Vector3(), ang: new THREE.Vector3(rnd(0.25), rnd(0.1), rnd(0.25)),
    invM: 1 / n, invI: 1 / (inertia * 0.667 + n * 0.02), rest: 0, age: 0, crushCd: 0, fxCd: 0
  };
  const age = clock - lastBlast.t;
  if (age < 0.5) {
    const ddx = comx - lastBlast.x, ddy = comy - lastBlast.y, ddz = comz - lastBlast.z, d = Math.hypot(ddx, ddy, ddz), R = lastBlast.r * 3;
    if (d < R) { const f = 9 * (1 - d / R) / (d + 0.3); b.vel.set(ddx * f, ddy * f + 2, ddz * f); b.ang.set(rnd(2), rnd(2), rnd(2)); }
  }
  group.position.copy(b.pos);
  scene.add(group);
  bodies.push(b);
}
function disposeBody(b) { scene.remove(b.group); for (const m of b.group.children) m.geometry.dispose(); }
function settleBody(b) {
  const { x: qx, y: qy, z: qz, w: qw } = b.quat;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz, xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx = qw * x2, wy = qw * y2, wz = qw * z2;
  const r00 = 1 - (yy + zz), r01 = xy - wz, r02 = xz + wy, r10 = xy + wz, r11 = 1 - (xx + zz), r12 = yz - wx, r20 = xz - wy, r21 = yz + wx, r22 = 1 - (xx + yy);
  const { lx, ly, lz, off, data } = b;
  let mnx = 1e9, mny = 1e9, mnz = 1e9, mxx = -1e9, mxy = -1e9, mxz = -1e9;
  for (let c = 0; c < 8; c++) {
    const ax = off[0] + ((c & 1) ? (lx - 1) : 1) * VS, ay = off[1] + ((c & 2) ? (ly - 1) : 1) * VS, az = off[2] + ((c & 4) ? (lz - 1) : 1) * VS;
    const wx_ = b.pos.x + r00 * ax + r01 * ay + r02 * az, wy_ = b.pos.y + r10 * ax + r11 * ay + r12 * az, wz_ = b.pos.z + r20 * ax + r21 * ay + r22 * az;
    if (wx_ < mnx) mnx = wx_; if (wx_ > mxx) mxx = wx_; if (wy_ < mny) mny = wy_; if (wy_ > mxy) mxy = wy_; if (wz_ < mnz) mnz = wz_; if (wz_ > mxz) mxz = wz_;
  }
  const i0 = Math.max(1, Math.floor((mnx - OX) / VS)), i1 = Math.min(SX - 2, Math.floor((mxx - OX) / VS)), j0 = Math.max(1, Math.floor(mny / VS) + 1), j1 = Math.min(SY - 2, Math.floor(mxy / VS) + 1), k0 = Math.max(1, Math.floor((mnz - OZ) / VS)), k1 = Math.min(SZ - 2, Math.floor((mxz - OZ) / VS));
  const ids = [], mats = [];
  for (let j = j0; j <= j1; j++) for (let k = k0; k <= k1; k++) for (let i = i0; i <= i1; i++) {
    const dx = (i + 0.5) * VS + OX - b.pos.x, dy = (j - 0.5) * VS - b.pos.y, dz = (k + 0.5) * VS + OZ - b.pos.z;
    const li = Math.floor((r00 * dx + r10 * dy + r20 * dz - off[0]) / VS), lj = Math.floor((r01 * dx + r11 * dy + r21 * dz - off[1]) / VS), lk = Math.floor((r02 * dx + r12 * dy + r22 * dz - off[2]) / VS);
    if (li < 1 || li > lx - 2 || lj < 1 || lj > ly - 2 || lk < 1 || lk > lz - 2) continue;
    const m = data[li + lk * lx + lj * lx * lz];
    if (m) { ids.push(i + k * STRZ + j * STRY); mats.push(m); }
  }
  // sink the stamp until it touches something static so it stays supported
  let shift = 0;
  outer: for (let s = 0; s < 5; s++) {
    for (let q = 0; q < ids.length; q++) {
      const id = ids[q] - s * STRY;
      if (id < STRY) continue;
      if (grid[id] !== 0) { shift = s; break outer; }
      for (let n = 0; n < 26; n++) if (grid[id + NB26[n]] !== 0) { shift = s; break outer; }
    }
  }
  let wrote = 0;
  const stamped = [];
  for (let q = 0; q < ids.length; q++) {
    const id = ids[q] - shift * STRY;
    if (id < STRY || grid[id] !== 0) continue;
    grid[id] = mats[q]; wrote++; stamped.push(id, mats[q]);
  }
  if (mp.active && stamped.length) mp.sendStamp(stamped);
  solidCount += wrote;
  markDirtyBox(i0, Math.max(1, j0 - shift), k0, i1, j1, k1);
  structDirty = true;
  disposeBody(b);
}
function bodyToDebris(b) {
  const { lx, ly, lz, off, data } = b, p = Math.min(1, 90 / b.n);
  b.group.updateMatrixWorld();
  for (let j = 1; j <= ly - 2; j++) for (let k = 1; k <= lz - 2; k++) for (let i = 1; i <= lx - 2; i++) {
    const m = data[i + k * lx + j * lx * lz];
    if (!m || Math.random() > p) continue;
    _v1.set((i + 0.5) * VS + off[0], (j + 0.5) * VS + off[1], (k + 0.5) * VS + off[2]).applyQuaternion(b.quat).add(b.pos);
    voxelColor(m, i, j, k);
    spawnDebris(_v1.x, _v1.y, _v1.z, b.vel.x + rnd(1), b.vel.y + rnd(1), b.vel.z + rnd(1), _c[0], _c[1], _c[2], 0.15);
  }
  disposeBody(b);
}
function stepBody(b, dt) {
  b.vel.y -= GRAV * dt;
  b.pos.addScaledVector(b.vel, dt);
  _q1.set(b.ang.x * dt * 0.5, b.ang.y * dt * 0.5, b.ang.z * dt * 0.5, 0).multiply(b.quat);
  b.quat.x += _q1.x; b.quat.y += _q1.y; b.quat.z += _q1.z; b.quat.w += _q1.w; b.quat.normalize();
  const { x: qx, y: qy, z: qz, w: qw } = b.quat;
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz, xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2, wx_ = qw * x2, wy_ = qw * y2, wz_ = qw * z2;
  const r00 = 1 - (yy + zz), r01 = xy - wz_, r02 = xz + wy_, r10 = xy + wz_, r11 = 1 - (xx + zz), r12 = yz - wx_, r20 = xz - wy_, r21 = yz + wx_, r22 = 1 - (xx + yy);
  const S = b.samples, ns = S.length / 3, invM = b.invM, invI = b.invI;
  let vx = b.vel.x, vy = b.vel.y, vz = b.vel.z, wx = b.ang.x, wy = b.ang.y, wz = b.ang.z;
  let cn = 0, cx = 0, cy = 0, cz = 0, maxPen = 0, maxImp = 0, ix = 0, iy = 0, iz = 0;
  const bx = b.pos.x, by = b.pos.y, bz = b.pos.z, half = VS * 0.5;
  for (let s = 0; s < ns; s++) {
    const lx = S[s * 3], ly = S[s * 3 + 1], lz = S[s * 3 + 2];
    const rx = r00 * lx + r01 * ly + r02 * lz, ry = r10 * lx + r11 * ly + r12 * lz, rz = r20 * lx + r21 * ly + r22 * lz;
    const px = bx + rx, py = by + ry, pz = bz + rz;
    let nx = 0, ny = 0, nz = 0, pen = 0, vox = false;
    if (py < half) { ny = 1; pen = half - py; }
    else {
      const fx = (px - OX) / VS, fy = py / VS + 1, fz = (pz - OZ) / VS;
      const gi = Math.floor(fx), gj = Math.floor(fy), gk = Math.floor(fz);
      if (gi < 1 || gi > SX - 2 || gj < 1 || gj > SY - 2 || gk < 1 || gk > SZ - 2) continue;
      const id = gi + gk * STRZ + gj * STRY;
      if (grid[id] === 0) continue;
      const ax = fx - gi, ay = fy - gj, az = fz - gk;
      let best = 9;
      if (grid[id + STRY] === 0 && 1 - ay < best) { best = 1 - ay; nx = 0; ny = 1; nz = 0; }
      if (grid[id - 1] === 0 && ax < best) { best = ax; nx = -1; ny = 0; nz = 0; }
      if (grid[id + 1] === 0 && 1 - ax < best) { best = 1 - ax; nx = 1; ny = 0; nz = 0; }
      if (grid[id - STRZ] === 0 && az < best) { best = az; nx = 0; ny = 0; nz = -1; }
      if (grid[id + STRZ] === 0 && 1 - az < best) { best = 1 - az; nx = 0; ny = 0; nz = 1; }
      if (grid[id - STRY] === 0 && ay < best) { best = ay; nx = 0; ny = -1; nz = 0; }
      if (best > 8) { ny = 1; pen = half; } else pen = best * VS;
      vox = true;
    }
    cn++; cx += nx * pen; cy += ny * pen; cz += nz * pen; if (pen > maxPen) maxPen = pen;
    const ux = vx + wy * rz - wz * ry, uy = vy + wz * rx - wx * rz, uz = vz + wx * ry - wy * rx;
    const vn = ux * nx + uy * ny + uz * nz;
    if (vn < 0) {
      const ax = ry * nz - rz * ny, ay = rz * nx - rx * nz, az = rx * ny - ry * nx;
      const jn = -(1.12) * vn / (invM + (ax * ax + ay * ay + az * az) * invI);
      vx += nx * jn * invM; vy += ny * jn * invM; vz += nz * jn * invM; wx += ax * jn * invI; wy += ay * jn * invI; wz += az * jn * invI;
      let tx = ux - nx * vn, ty = uy - ny * vn, tz = uz - nz * vn; const tl = Math.hypot(tx, ty, tz);
      if (tl > 1e-4) {
        tx /= tl; ty /= tl; tz /= tl;
        const cx2 = ry * tz - rz * ty, cy2 = rz * tx - rx * tz, cz2 = rx * ty - ry * tx;
        let jt = -tl / (invM + (cx2 * cx2 + cy2 * cy2 + cz2 * cz2) * invI);
        const mf = 0.6 * jn; if (jt < -mf) jt = -mf;
        vx += tx * jt * invM; vy += ty * jt * invM; vz += tz * jt * invM; wx += cx2 * jt * invI; wy += cy2 * jt * invI; wz += cz2 * jt * invI;
      }
      if (-vn > maxImp) { maxImp = -vn; ix = px; iy = py; iz = pz; }
      if (vox && vn < -4.5 && b.n > 70 && b.crushCd <= 0 && (!mp.active || mp.isHost)) { b.crushCd = 0.1; carve(px, py, pz, 0.36, 1.1, 2, 0.5, 0, -0.3, 0); }
    }
  }
  if (cn) {
    const cl = Math.hypot(cx, cy, cz);
    if (cl > 1e-6) { const f = maxPen * 0.7 / cl; b.pos.x += cx * f; b.pos.y += cy * f; b.pos.z += cz * f; }
    const kv = Math.exp(-1.6 * dt), kw = Math.exp(-3.2 * dt);
    vx *= kv; vy *= kv; vz *= kv; wx *= kw; wy *= kw; wz *= kw;
  } else { const kw = Math.exp(-0.5 * dt); wx *= kw; wy *= kw; wz *= kw; }
  b.vel.set(vx, vy, vz); b.ang.set(wx, wy, wz);
  if (maxImp > 3 && b.fxCd <= 0) {
    b.fxCd = 0.22;
    const w = Math.min(1, b.n / 1500), d = Math.hypot(ix - player.x, iy - player.y, iz - player.z), vol = (0.25 + 0.75 * w) / (1 + d * 0.1);
    burstDust(ix, iy + 0.1, iz, 4 + (w * 12 | 0), 2 + maxImp * 0.25);
    sNoise(0.3, 700, 80, 0.5 * vol); sTone(70, 30, 0.25, 0.5 * vol);
    shake = Math.min(1.4, shake + w * 1.2 / (1 + d * 0.15));
  }
  if (cn && vx * vx + vy * vy + vz * vz < 0.2 && wx * wx + wy * wy + wz * wz < 0.35) b.rest += dt; else b.rest = Math.max(0, b.rest - dt * 0.5);
}
function updateBodies(dt) {
  if (!bodies.length) return;
  const sub = 2, sdt = dt / sub;
  for (let n = bodies.length - 1; n >= 0; n--) {
    const b = bodies[n];
    b.age += dt; b.crushCd -= dt; b.fxCd -= dt;
    for (let s = 0; s < sub; s++) stepBody(b, sdt);
    b.group.position.copy(b.pos); b.group.quaternion.copy(b.quat);
    const out = Math.abs(b.pos.x) > 40 || Math.abs(b.pos.z) > 40 || b.pos.y < -3;
    if (b.rest > 0.55 || b.age > 9 || out) {
      bodies.splice(n, 1);
      if (out || b.n < 30 || (mp.active && !mp.isHost)) bodyToDebris(b); else settleBody(b);
    }
  }
  shadowDirty = true;
}

/* ============================== rideable vehicles ============================== */
// Vehicles are voxel meshes that live outside the world grid, so they can be driven anywhere,
// parked at any angle, and still take damage from every tool. Only some maps define them.
const vehicles = [];
let riding = null, nearVehicle = null, vPromptTimer = 0, engineOsc = null, engineGain = null, engineFilter = null;
const VSPEC = {
  car: { name: 'SEDAN', maxSpeed: 15, reverse: 5, accel: 10, turn: 2.1, seat: [-0.4, 1.6, 0.1], prompt: 0.45 },
  bus: { name: 'CITY BUS', maxSpeed: 10.5, reverse: 4, accel: 6, turn: 1.35, seat: [-0.45, 1.5, -2.1], prompt: 0.55 }
};
function vehSpec(v) { return VSPEC[v.kind]; }
function vehToWorld(v, lx, ly, lz, out) {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  out.x = v.x + lx * c + lz * s; out.y = v.y + ly; out.z = v.z - lx * s + lz * c;
  return out;
}
function vehToLocal(v, wx, wy, wz, out) {
  const dx = wx - v.x, dz = wz - v.z, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  out.x = dx * c - dz * s; out.y = wy - v.y; out.z = dx * s + dz * c;
  return out;
}
const _vl = new THREE.Vector3(), _vw = new THREE.Vector3(), _vp = new THREE.Vector3();
function vehVoxelToWorld(v, i, j, k, out) {
  return vehToWorld(v, (i - 1 - v.w / 2) * VS, (j - 1) * VS, (k - 1 - v.l / 2) * VS, out);
}
function vehDataIndex(v, i, j, k) { return i + k * v.lx + j * v.lx * v.lz; }
// Registers a voxel region of the freshly built map as a vehicle and lifts it out of the grid.
function registerVehicle(kind, x0, x1, z0, z1, y0, y1, alongZ, pose) {
  const w = alongZ ? x1 - x0 + 1 : z1 - z0 + 1, l = alongZ ? z1 - z0 + 1 : x1 - x0 + 1, h = y1 - y0 + 1;
  const lx = w + 3, lz = l + 3, ly = h + 3, data = new Uint8Array(lx * ly * lz);
  let count = 0;
  for (let J = y0; J <= y1; J++) for (let A = 0; A < l; A++) for (let B = 0; B < w; B++) {
    const I = alongZ ? x0 + B : x0 + A, K = alongZ ? z0 + A : z0 + B, id = idx(I, J, K), m = grid[id];
    if (!m) continue;
    data[(B + 1) + (A + 1) * lx + (J - y0 + 1) * lx * lz] = m; count++;
    grid[id] = 0;
  }
  const v = { kind, name: (pose && pose.name) || VSPEC[kind].name, group: new THREE.Group(), data, lx, ly, lz, w, h, l, count, total: count, wrecked: false,
    x: pose ? pose.x : (x0 + x1 + 1) / 2 * VS + OX, y: pose ? pose.y : (y0 - 1) * VS, z: pose ? pose.z : (z0 + z1 + 1) / 2 * VS + OZ, yaw: pose ? pose.yaw : (alongZ ? 0 : Math.PI / 2),
    speed: 0, steer: 0, ramCd: 0, lateral: 0, drift: 0, handbrake: false, squealCd: 0, ci: (alongZ ? x0 : z0) - 1, cj: y0 - 1, ck: (alongZ ? z0 : x0) - 1,
    off: [-(1 + w / 2) * VS, -VS, -(1 + l / 2) * VS], strs: [1, lx * lz, lx] };
  v.group.matrixAutoUpdate = true;
  rebuildVehicleMesh(v);
  v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = v.yaw;
  scene.add(v.group);
  vehicles.push(v);
}
function rebuildVehicleMesh(v) {
  for (const m of v.group.children) m.geometry.dispose();
  v.group.clear();
  meshRegion(v.data, v.strs, 1, 1, 1, v.lx - 2, v.ly - 2, v.lz - 2, v.ci, v.cj, v.ck, v.off, null);
  for (let b = 0; b < 3; b++) { const geo = bucketGeometry(BK[b]); if (geo) { geo.computeBoundingSphere(); v.group.add(makeVoxMesh(b, geo)); } }
}
function resetVehicles() {
  for (const v of vehicles) { for (const m of v.group.children) m.geometry.dispose(); scene.remove(v.group); }
  vehicles.length = 0;
  if (riding) {
    riding = null; stopEngine(); document.body.classList.remove('riding');
    viewModeEl.textContent = firstPersonView ? 'FIRST PERSON [V]' : 'THIRD PERSON [V]';
  }
  nearVehicle = null;
}
function damageVehicle(v, wx, wy, wz, r, power) {
  if (mp.active && !mp.silent && !mp.remoteFx) mp.sendVdmg([vehicles.indexOf(v), R3(wx), R3(wy), R3(wz), R3(r), R3(power)]);
  return damageVehicleLocal(v, wx, wy, wz, r, power);
}
function damageVehicleLocal(v, wx, wy, wz, r, power) {
  if (v.wrecked) return 0;
  vehToLocal(v, wx, wy, wz, _vl);
  const rl = Math.ceil(r / VS) + 1, ci = Math.round(_vl.x / VS + 1 + v.w / 2), cj = Math.round(_vl.y / VS + 1), ck = Math.round(_vl.z / VS + 1 + v.l / 2);
  let removed = 0, debris = 0;
  for (let j = Math.max(1, cj - rl); j <= Math.min(v.ly - 2, cj + rl); j++) for (let k = Math.max(1, ck - rl); k <= Math.min(v.lz - 2, ck + rl); k++) for (let i = Math.max(1, ci - rl); i <= Math.min(v.lx - 2, ci + rl); i++) {
    const id = vehDataIndex(v, i, j, k), m = v.data[id];
    if (!m) continue;
    const dx = (i - 1 - v.w / 2) * VS - _vl.x, dy = (j - 1) * VS + VS / 2 - _vl.y, dz = (k - 1 - v.l / 2) * VS - _vl.z;
    if (dx * dx + dy * dy + dz * dz > r * r * (0.7 + 0.5 * hash3(i, j, k)) * Math.min(1, power / HARD[m])) continue;
    v.data[id] = 0; removed++; score += VALUE[m];
    if (m === TNT) { pending.push({ x: wx, y: wy, z: wz, r: 2.3, t: 0.05 }); }
    if (debris < 24 && Math.random() < 0.5) {
      debris++;
      voxelColor(m, i + v.ci, j + v.cj, k + v.ck);
      vehVoxelToWorld(v, i, j, k, _vw);
      spawnDebris(_vw.x, _vw.y, _vw.z, rnd(3) + (wx - _vw.x) * 4, rnd(3) + 2, rnd(3) + (wz - _vw.z) * 4, _c[0], _c[1], _c[2], 0.1 + Math.random() * 0.08);
    }
  }
  if (!removed) return 0;
  v.count -= removed; solidCount -= removed;
  rebuildVehicleMesh(v);
  if (v.count < v.total * 0.4) {
    v.wrecked = true;
    if (riding === v) exitVehicle(true);
    burstSparks(2, wx, wy, wz, 14, 5); sNoise(0.6, 1400, 120, 0.7);
  }
  return removed;
}
// World-space ray test against every vehicle; returns the nearest surface voxel hit distance or Infinity.
function rayVehicles(ox, oy, oz, dx, dy, dz, maxD) {
  let best = null, bestT = maxD;
  for (const v of vehicles) {
    const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
    const rx = ox - v.x, rz = oz - v.z;
    const lox = rx * c - rz * s, loz = rx * s + rz * c, loy = oy - v.y;
    const ldx = dx * c - dz * s, ldy = dy, ldz = dx * s + dz * c;
    const hx = v.w / 2 * VS, hz = v.l / 2 * VS;
    let t0 = 0, t1 = bestT;
    const slab = (o, d, mn, mx) => {
      if (Math.abs(d) < 1e-8) return o >= mn && o <= mx;
      let a = (mn - o) / d, b = (mx - o) / d; if (a > b) { const q = a; a = b; b = q; }
      if (a > t0) t0 = a; if (b < t1) t1 = b; return t0 <= t1;
    };
    if (!slab(lox, ldx, -hx, hx) || !slab(loy, ldy, 0, v.h * VS) || !slab(loz, ldz, -hz, hz)) continue;
    // march through the box in half-voxel steps to find the first solid cell
    const step = VS * 0.5, n = Math.min(200, Math.ceil((t1 - t0) / step));
    let px = lox + ldx * t0, py = loy + ldy * t0, pz = loz + ldz * t0;
    let pi = -1, pj = -1, pk = -1;
    for (let q = 0; q <= n; q++) {
      const t = t0 + (t1 - t0) * q / n, x = lox + ldx * t, y = loy + ldy * t, z = loz + ldz * t;
      const i = Math.floor(x / VS + 1 + v.w / 2), j = Math.floor(y / VS + 1), k = Math.floor(z / VS + 1 + v.l / 2);
      if (i < 1 || j < 1 || k < 1 || i > v.lx - 2 || j > v.ly - 2 || k > v.lz - 2) { pi = i; pj = j; pk = k; continue; }
      const m = v.data[vehDataIndex(v, i, j, k)];
      if (m) {
        best = { v, t, i, j, k, m, pi, pj, pk, lx: x, ly: y, lz: z }; bestT = t;
        break;
      }
      pi = i; pj = j; pk = k;
    }
  }
  if (!best) return null;
  // convert the local hit to world space and derive a face normal from the last empty cell crossed
  const v = best.v, c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  const wx = v.x + best.lx * c + best.lz * s, wy = v.y + best.ly, wz = v.z - best.lx * s + best.lz * c;
  let nx = 0, ny = 0, nz = 0;
  if (best.pi >= 0 && (best.pi !== best.i || best.pj !== best.j || best.pk !== best.k)) {
    const di = best.i - best.pi, dj = best.j - best.pj, dk = best.k - best.pk, ax = Math.abs(di), ay = Math.abs(dj), az = Math.abs(dk);
    if (ax >= ay && ax >= az) nx = di; else if (ay >= az) ny = dj; else nz = dk;
  } else ny = 1;
  const wnx = nx * c + nz * s, wnz = -nx * s + nz * c;
  return { v, t: best.t, x: wx, y: wy, z: wz, nx: wnx, ny, nz: wnz, m: best.m };
}
// Collision probe for a moving vehicle: samples the footprint against the world grid and other vehicles.
const V_BLOCK = { x: 0, y: 0, z: 0, other: null };
function vehicleBlocked(v, cx, cz, yaw) {
  const c = Math.cos(yaw), s = Math.sin(yaw), hx = v.w / 2 * VS - 0.06, hz = v.l / 2 * VS - 0.06;
  // every voxel-width along the perimeter, so even a thin pole cannot slip between samples
  const samples = [];
  const nx = Math.max(2, Math.round(2 * hx / VS)), nz = Math.max(2, Math.round(2 * hz / VS));
  for (let a = 0; a <= nx; a++) { const x = -hx + 2 * hx * a / nx; samples.push([x, -hz], [x, hz]); }
  for (let a = 1; a < nz; a++) { const z = -hz + 2 * hz * a / nz; samples.push([-hx, z], [hx, z]); }
  const heights = [0.3, 0.8, Math.min(v.h * VS - 0.1, 1.5)];
  for (const [lx, lz] of samples) {
    const wx = cx + lx * c + lz * s, wz = cz - lx * s + lz * c;
    for (const hy of heights) {
      if (solidAt(wx, VS + hy, wz)) { V_BLOCK.x = wx; V_BLOCK.y = VS + hy; V_BLOCK.z = wz; V_BLOCK.other = null; return V_BLOCK; }
    }
    for (const u of vehicles) {
      if (u === v) continue;
      vehToLocal(u, wx, VS + 0.5, wz, _vl);
      if (Math.abs(_vl.x) < u.w / 2 * VS && Math.abs(_vl.z) < u.l / 2 * VS && _vl.y < u.h * VS && _vl.y > -0.5) {
        V_BLOCK.x = wx; V_BLOCK.y = VS + 0.5; V_BLOCK.z = wz; V_BLOCK.other = u; return V_BLOCK;
      }
    }
  }
  return null;
}
function updateVehicles(dt) {
  for (const v of vehicles) {
    v.ramCd -= dt; v.squealCd -= dt;
    if (v !== riding) {
      if (v.speed) v.speed *= Math.exp(-4 * dt);
      if (v.lateral) v.lateral *= Math.exp(-6 * dt);
      continue;
    }
    const sp = vehSpec(v);
    const throttle = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0);
    const steer = (keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0);
    const handbrake = !!(keys.ShiftLeft || keys.ShiftRight);
    v.handbrake = handbrake;
    v.steer += (steer - v.steer) * Math.min(1, 8 * dt);
    if (throttle > 0) v.speed += sp.accel * dt;
    else if (throttle < 0) v.speed += (v.speed > 0.3 ? -22 : -sp.accel * 0.7) * dt;
    v.speed -= v.speed * 0.35 * dt + Math.sign(v.speed) * Math.min(Math.abs(v.speed), 1.4 * dt);
    if (keys.Space) v.speed *= Math.exp(-5 * dt);
    if (handbrake) v.speed *= Math.exp(-0.85 * dt);
    v.speed = Math.max(-sp.reverse, Math.min(sp.maxSpeed, v.speed));
    const sf = Math.max(0, Math.min(1, Math.abs(v.speed) / 5)) * (v.speed < 0 ? -1 : 1);

    // Steering yaw is sharper on the handbrake. The body keeps sideways
    // momentum, so the car slides before the tyres regain grip.
    const turnRate = v.steer * sp.turn * sf * (handbrake ? 1.65 : 1);
    v.yaw += turnRate * dt;
    v.lateral *= Math.exp(-(handbrake ? 1.25 : 7.5) * dt);
    v.lateral += turnRate * v.speed * (handbrake ? 0.40 : 0.055) * dt;
    v.lateral = clamp(v.lateral, -13, 13);
    if (Math.abs(v.lateral) < 0.015) v.lateral = 0;
    v.drift += (Math.abs(v.lateral) - v.drift) * Math.min(1, 10 * dt);

    const fx = -Math.sin(v.yaw), fz = -Math.cos(v.yaw);
    const rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw);
    const nx = v.x + (fx * v.speed + rx * v.lateral) * dt;
    const nz = v.z + (fz * v.speed + rz * v.lateral) * dt;
    const block = vehicleBlocked(v, nx, nz, v.yaw);
    if (block) {
      const spd = Math.abs(v.speed);
      if (spd > 2 && !block.other && v.ramCd <= 0) {
        v.ramCd = 0.16;
        const before = solidCount, power = 1.2 + spd * 0.16, force = 3 + spd * 0.35;
        // carve the full height of the vehicle so it punches through instead of snagging on the upper half
        // the lowest sphere starts above the road surface so ramming leaves the asphalt intact
        for (const hy of [0.7, 1.2, 1.65]) carve(block.x - fx * 0.25, v.y + hy, block.z - fz * 0.25, 0.8, power, force, 0.4, fx, 0.15, fz);
        const destroyed = before - solidCount;
        if (destroyed > 0) {
          v.speed *= destroyed > 70 ? 0.5 : destroyed > 30 ? 0.72 : 0.9;
          burstSparks(2, block.x, block.y, block.z, 10, 4);
          burstDust(block.x, block.y, block.z, 6, 2.5);
          shake = Math.min(1.3, shake + 0.35);
          sNoise(0.28, 900, 120, 0.6); sTone(110, 40, 0.25, 0.5, 'triangle');
          const impact = vehToWorld(v, rnd(0.4), 0.6, -v.l / 2 * VS, _vw);
          damageVehicle(v, impact.x, impact.y, impact.z, 0.42, 2.2);
        } else { v.speed = 0; v.lateral *= -0.12; shake = Math.min(1, shake + 0.15); sNoise(0.12, 500, 150, 0.3); }
      } else {
        if (block.other && spd > 1.5) { sNoise(0.2, 700, 120, 0.45); sTone(90, 40, 0.2, 0.4, 'triangle'); shake = Math.min(1, shake + 0.2); }
        else if (spd > 1.5) sNoise(0.14, 500, 120, 0.35);
        v.speed = 0;
        v.lateral *= -0.1;
      }
    } else { v.x = nx; v.z = nz; }
    // Tyre smoke and squeal while the rear steps out under the handbrake.
    if ((Math.abs(v.lateral) > 1.4 || (handbrake && Math.abs(v.speed) > 4)) && Math.random() < dt * 24) {
      vehToWorld(v, rnd(v.w / 2 * VS), 0.08, v.l / 2 * VS, _vw);
      burstDust(_vw.x, _vw.y, _vw.z, 1, 1.5);
      if (v.squealCd <= 0) { v.squealCd = 0.22; sNoise(0.18, 1500, 750, 0.14); }
    }
    // Follow the surface: curbs are mountable, and past the edge of town the body drops onto the open plane.
    const c = Math.cos(v.yaw), sn = Math.sin(v.yaw), hx = v.w / 2 * VS - 0.1, hz = v.l / 2 * VS - 0.1;
    let gy = 0;
    for (const [lx, lz] of [[0, 0], [-hx, -hz], [hx, -hz], [-hx, hz], [hx, hz]]) {
      const gi = Math.floor((v.x + lx * c + lz * sn - OX) / VS), gk = Math.floor((v.z - lx * sn + lz * c - OZ) / VS);
      if (gi < 1 || gi > SX - 2 || gk < 1 || gk > SZ - 2) continue;
      for (let j = 2; j >= 1; j--) if (grid[idx(gi, j, gk)] !== 0) { if (j * VS > gy) gy = j * VS; break; }
    }
    v.y += (gy - v.y) * Math.min(1, 10 * dt);
    v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = v.yaw;
    v.group.rotation.z += (-clamp(v.lateral * 0.014, -0.085, 0.085) - v.group.rotation.z) * Math.min(1, 9 * dt);
    // weld the camera to the seat; look direction stays with the mouse
    vehToWorld(v, sp.seat[0], sp.seat[1], sp.seat[2], _vw);
    player.x = _vw.x; player.y = v.y + 0.01; player.z = _vw.z; player.vx = player.vy = player.vz = 0; player.ground = true;
    player.eye = _vw.y; player.bob += Math.abs(v.speed) * dt * 0.9;
    if (Math.abs(v.speed) > 6 && Math.random() < dt * 12) { vehToWorld(v, rnd(v.w / 2 * VS), 0.05, v.l / 2 * VS * Math.sign(v.speed), _vw); burstDust(_vw.x, _vw.y, _vw.z, 1, 1.2); }
    if (engineOsc) { engineOsc.frequency.value = 55 + Math.abs(v.speed) * 9 + (throttle ? 25 : 0); engineGain.gain.value = 0.05 + Math.abs(v.speed) * 0.004; }
    shadowDirty = true;
  }
}
function startEngine() {
  if (!AC || engineOsc) return;
  engineOsc = AC.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
  engineFilter = AC.createBiquadFilter(); engineFilter.type = 'lowpass'; engineFilter.frequency.value = 420;
  engineGain = AC.createGain(); engineGain.gain.value = 0.0;
  engineOsc.connect(engineFilter); engineFilter.connect(engineGain); engineGain.connect(master); engineOsc.start();
}
function stopEngine() {
  if (!engineOsc) return;
  try { engineGain.gain.setTargetAtTime(0, AC.currentTime, 0.05); const o = engineOsc; setTimeout(() => { try { o.stop(); } catch (e) {} }, 200); } catch (e) {}
  engineOsc = null; engineGain = null; engineFilter = null;
}
function enterVehicle(v) {
  if (riding || v.wrecked || mp.ragActive) return;
  if (mp.active && mp.vehicleTaken(vehicles.indexOf(v))) return;
  riding = v; held = false; laserOn = flameOn = false;
  avatar.root.visible = false; avatar.shadow.visible = false; vm.visible = false;
  document.body.classList.add('riding');
  viewModeEl.textContent = 'DRIVER VIEW';
  vNameEl.textContent = v.name;
  startEngine(); sTone(220, 330, 0.18, 0.25, 'square');
}
function exitVehicle(forced) {
  if (!riding) return;
  const v = riding, sp = vehSpec(v);
  // try the left door, right door, behind, then the roof
  const spots = [[-(v.w / 2 * VS + 0.55), 0, 0], [v.w / 2 * VS + 0.55, 0, 0], [0, 0, v.l / 2 * VS + 0.6], [0, 0, -v.l / 2 * VS - 0.6]];
  let placed = false;
  for (const [lx, , lz] of spots) {
    vehToWorld(v, lx, 0, lz, _vw);
    if (!boxHits(_vw.x, v.y + 0.02, _vw.z)) { player.x = _vw.x; player.z = _vw.z; player.y = v.y + 0.02; placed = true; break; }
  }
  if (!placed) { player.x = v.x; player.z = v.z; player.y = v.y + v.h * VS + 0.02; }
  player.vx = player.vy = player.vz = 0; player.ground = false; player.eye = player.y + 1.55;
  v.group.rotation.z = 0;
  riding = null; v.speed = 0; v.lateral = 0; v.drift = 0; v.handbrake = false;
  document.body.classList.remove('riding');
  viewModeEl.textContent = firstPersonView ? 'FIRST PERSON [V]' : 'THIRD PERSON [V]';
  stopEngine();
  updateCamera(1);
  updateAvatar(0);
  if (!forced) sTone(300, 180, 0.12, 0.15, 'square');
}
// The floating "E" prompt: nearest drivable vehicle within reach, projected just above its roof.
function updateVehiclePrompt() {
  const el = vPromptEl;
  if (riding || !running || !vehicles.length) { el.classList.add('hidden'); nearVehicle = null; return; }
  vPromptTimer -= 1 / 60;
  if (vPromptTimer <= 0) {
    vPromptTimer = 0.1;
    let best = null, bd = 4.2 * 4.2;
    for (const v of vehicles) {
      if (v.wrecked) continue;
      const dx = v.x - player.x, dz = v.z - player.z, d2 = dx * dx + dz * dz;
      if (d2 < bd && Math.abs(v.y - player.y) < 3) { bd = d2; best = v; }
    }
    nearVehicle = best;
  }
  const v = nearVehicle;
  if (!v) { el.classList.add('hidden'); return; }
  const spec = vehSpec(v);
  _vp.set(v.x, v.y + v.h * VS + spec.prompt, v.z).project(camera);
  if (_vp.z > 1 || _vp.z < -1) { el.classList.add('hidden'); return; }
  const sx = (_vp.x + 1) / 2 * window.innerWidth, sy = (1 - _vp.y) / 2 * window.innerHeight;
  el.style.transform = 'translate(' + sx.toFixed(1) + 'px,' + sy.toFixed(1) + 'px) translate(-50%,-100%)';
  el.style.left = '0'; el.style.top = '0';
  vLabelEl.textContent = 'DRIVE ' + (spec.name2 || v.name);
  el.classList.remove('hidden');
}

/* ============================== player ============================== */
const player = { x: 0, y: 0.01, z: -11, vx: 0, vy: 0, vz: 0, yaw: Math.PI, pitch: 0.06, ground: false, eye: 1.55, bob: 0, peakY: 0.01, fallSpeed: 0, fallHeight: 0, impactSpeed: 0, justLanded: false };
const PH = 1.7, HW = 0.25;
let firstPersonView = false, cameraClose = false, cameraWasRiding = false;
player.impactHeight = 0;
let cameraDistance = 0;
const cameraPivot = new THREE.Vector3(), cameraTarget = new THREE.Vector3(), cameraDelta = new THREE.Vector3();
const cameraDirection = new THREE.Vector3(), cameraRight = new THREE.Vector3();
function cameraClearance(target) {
  cameraDelta.subVectors(target, cameraPivot);
  const distance = cameraDelta.length();
  if (distance < 0.01) return;
  cameraDirection.copy(cameraDelta).divideScalar(distance);
  if (raycastAll(cameraPivot.x, cameraPivot.y, cameraPivot.z, cameraDirection.x, cameraDirection.y, cameraDirection.z, distance)) {
    target.copy(cameraPivot).addScaledVector(cameraDirection, Math.max(0.20, RC.t - 0.23));
  }
}
function updateCamera(dt) {
  camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
  const firstPerson = firstPersonView && !mp.ragActive;
  cameraWasRiding = !!riding;
  // Driving: pin the camera to the seat with no spring lag, so it is fully
  // locked to the vehicle even at top speed or mid-drift.
  if (riding) {
    const sp = vehSpec(riding);
    vehToWorld(riding, sp.seat[0], sp.seat[1], sp.seat[2], _vw);
    cameraPivot.set(_vw.x, _vw.y - 0.10, _vw.z);
    cameraTarget.set(_vw.x, _vw.y, _vw.z);
    camera.position.copy(cameraTarget);
    cameraDistance = camera.position.distanceTo(cameraPivot);
    cameraClose = false;
    return;
  }
  cameraPivot.set(player.x, player.eye - 0.10, player.z);
  if (firstPerson) {
    cameraTarget.set(player.x, player.eye + (player.ground ? Math.abs(Math.sin(player.bob)) * 0.035 : 0), player.z);
  } else {
    const cp = Math.cos(player.pitch);
    cameraDirection.set(-Math.sin(player.yaw) * cp, Math.sin(player.pitch), -Math.cos(player.yaw) * cp);
    cameraRight.set(Math.cos(player.yaw), 0, -Math.sin(player.yaw));
    cameraTarget.copy(cameraPivot).addScaledVector(cameraDirection, -3.15).addScaledVector(cameraRight, 0.59);
    cameraTarget.y += 0.05;
    cameraClearance(cameraTarget);
  }
  // Spring follow is corrected against the world a second time so it cannot
  // cut through a wall while the player turns, jumps, or changes maps.
  const snap = camera.position.distanceToSquared(cameraTarget) > 64;
  camera.position.lerp(cameraTarget, snap ? 1 : 1 - Math.exp(-(firstPerson ? 22 : 12) * dt));
  if (!firstPerson) cameraClearance(camera.position);
  cameraDistance = camera.position.distanceTo(cameraPivot);
  cameraClose = !firstPerson && cameraDistance < 0.85;
}
function boxHits(x, y, z) {
  if (y < 0) return true;
  const i0 = Math.floor((x - HW - OX) / VS), i1 = Math.floor((x + HW - OX) / VS), j0 = Math.floor(y / VS) + 1, j1 = Math.floor((y + PH) / VS) + 1, k0 = Math.floor((z - HW - OZ) / VS), k1 = Math.floor((z + HW - OZ) / VS);
  const inGrid = !(i1 < 1 || i0 > SX - 2 || k1 < 1 || k0 > SZ - 2 || j0 > SY - 2);
  if (inGrid) for (let j = Math.max(1, j0); j <= Math.min(SY - 2, j1); j++) for (let k = Math.max(1, k0); k <= Math.min(SZ - 2, k1); k++) for (let i = Math.max(1, i0); i <= Math.min(SX - 2, i1); i++) if (grid[i + k * STRZ + j * STRY] !== 0) return true;
  // parked vehicles are solid wherever they are, including out on the open plane
  for (const v of vehicles) {
    if (v === riding) continue;
    vehToLocal(v, x, y, z, _vl);
    if (Math.abs(_vl.x) < v.w / 2 * VS + HW && Math.abs(_vl.z) < v.l / 2 * VS + HW && _vl.y < v.h * VS && _vl.y + PH > 0) return true;
  }
  return false;
}
const keys = Object.create(null);
function tryStep(nx, nz) {
  for (const h of [0.201, 0.401]) if (!boxHits(nx, player.y + h, nz)) { player.x = nx; player.z = nz; player.y += h; return true; }
  return false;
}
function updatePlayer(dt) {
  const p = player;
  const preFallSpeed = p.fallSpeed, preFallHeight = p.fallHeight;
  p.justLanded = false;
  let tries = 0; while (boxHits(p.x, p.y, p.z) && tries++ < 80) p.y += 0.1;
  const fwdX = -Math.sin(p.yaw), fwdZ = -Math.cos(p.yaw), rgtX = Math.cos(p.yaw), rgtZ = -Math.sin(p.yaw);
  let mx = 0, mz = 0;
  if (keys.KeyW || keys.ArrowUp) { mx += fwdX; mz += fwdZ; } if (keys.KeyS || keys.ArrowDown) { mx -= fwdX; mz -= fwdZ; }
  if (keys.KeyD) { mx += rgtX; mz += rgtZ; } if (keys.KeyA) { mx -= rgtX; mz -= rgtZ; }
  if (keys.ArrowLeft) p.yaw += 2 * dt; if (keys.ArrowRight) p.yaw -= 2 * dt;
  const ml = Math.hypot(mx, mz); if (ml > 0) { mx /= ml; mz /= ml; }
  const speed = (keys.ShiftLeft || keys.ShiftRight) ? 8.2 : 5.2;
  const acc = Math.min(1, (p.ground ? 12 : 2.2) * dt);
  p.vx += (mx * speed - p.vx) * acc; p.vz += (mz * speed - p.vz) * acc;
  p.vy -= 24 * dt;
  const wasGround = p.ground;
  if (keys.Space && wasGround) { p.vy = 7.6; }
  p.ground = false;
  const steps = Math.max(1, Math.ceil(Math.max(Math.abs(p.vx), Math.abs(p.vy), Math.abs(p.vz)) * dt / 0.12)), sdt = dt / steps;
  for (let s = 0; s < steps; s++) {
    let nx = p.x + p.vx * sdt;
    if (!boxHits(nx, p.y, p.z)) p.x = nx; else if (!(wasGround && p.vy <= 0.5 && tryStep(nx, p.z))) p.vx = 0;
    let nz = p.z + p.vz * sdt;
    if (!boxHits(p.x, p.y, nz)) p.z = nz; else if (!(wasGround && p.vy <= 0.5 && tryStep(p.x, nz))) p.vz = 0;
    const ny = p.y + p.vy * sdt;
    if (!boxHits(p.x, ny, p.z)) p.y = ny;
    else {
      if (p.vy < 0) { const snap = Math.max(0, Math.ceil(ny / VS) * VS) + 1e-4; if (snap <= p.y && !boxHits(p.x, snap, p.z)) p.y = snap; p.ground = true; }
      p.vy = 0;
    }
  }
  if (p.ground && ml > 0) p.bob += Math.hypot(p.vx, p.vz) * dt * 1.7;
  // Fall tracking for the aerial hammer slam: remember the highest point since
  // leaving the ground and how fast the player is currently descending.
  if (p.ground) {
    p.justLanded = !wasGround;
    p.impactSpeed = p.justLanded ? preFallSpeed : 0;
    p.impactHeight = p.justLanded ? preFallHeight : 0;
    p.peakY = p.y;
    p.fallHeight = 0;
    p.fallSpeed = 0;
  } else {
    p.peakY = Math.max(p.peakY, p.y);
    p.fallHeight = Math.max(0, p.peakY - p.y);
    p.fallSpeed = Math.max(0, -p.vy);
  }
  p.eye += (p.y + 1.55 - p.eye) * Math.min(1, 16 * dt);
  if (Math.abs(p.y + 1.55 - p.eye) > 1.2) p.eye = p.y + 1.55;
}

/* ============================== weapons ============================== */
// Hotbar icons: 32x32 pixel-art renderings of each tool, drawn to match the first-person
// view models (same colours and proportions), then given a 1px dark outline and drop shadow.
const ICON_PX = 32;
function paintIcon(n, g) {
  const K = '#101116';
  const P = (x, y, c) => { g.fillStyle = c; g.fillRect(x, y, 1, 1); };
  const R = (x, y, w, h, c) => { g.fillStyle = c; g.fillRect(x, y, w, h); };
  const V = (x, y0, y1, c) => R(x, y0, 1, y1 - y0 + 1, c);
  const H = (x0, x1, y, c) => R(x0, y, x1 - x0 + 1, 1, c);
  g.save();
  if (n === 0) {
    // SLEDGEHAMMER: long diagonal hickory handle, heavy forged steel head set across it
    for (let i = 0; i <= 15; i++) { const x = 4 + i, y = 27 - i; P(x, y, '#c48a4a'); P(x + 1, y, '#8a5a2c'); P(x + 2, y, '#5a3618'); }
    for (let i = 1; i <= 4; i++) { const x = 4 + i, y = 27 - i; P(x, y, '#3d2b24'); P(x + 1, y, '#2a1c16'); P(x + 2, y, '#1c120e'); }
    P(4, 27, '#cfd8e2'); P(5, 27, '#8b939e'); P(6, 27, '#4a505a');
    // head: a solid block set at 45 degrees across the handle (u runs along it, v across it)
    for (let y = 1; y <= 20; y++) for (let x = 11; x <= 30; x++) {
      const u = x + y - 31, v = x - y - 11;
      if (u < -12 || u > 12 || v < -6 || v > 4) continue;
      let c = v >= 4 ? '#e6edf4' : v >= 2 ? '#cfd8e2' : v >= -2 ? '#8b939e' : v >= -4 ? '#6a727d' : '#4a505a';
      if (u >= 11) c = v >= 2 ? '#8b939e' : '#3a3f47';
      else if (u <= -11) c = v >= 4 ? '#f4f7fb' : '#b9c3ce';
      else if (u >= -1 && u <= 1) c = v >= 4 ? '#9aa5b1' : v >= -1 ? '#5b6775' : '#3a3f47';
      P(x, y, c);
    }
  } else if (n === 1) {
    // SHOTGUN: side-by-side double barrel, break-action receiver, walnut stock and forend
    g.translate(0, 3);
    const stock = [[8, 8, 14], [7, 9, 15], [6, 9, 16], [5, 10, 17], [4, 10, 18], [3, 11, 19], [2, 11, 20]];
    for (const [x, y0, y1] of stock) { V(x, y0, y1, '#7a4a26'); P(x, y0, '#a8663a'); P(x, y0 + 1, '#90572f'); V(x, y1 - 1, y1, '#4e2d14'); }
    V(2, 11, 20, '#2c2f36');
    R(9, 7, 6, 8, '#3c4048'); H(9, 14, 7, '#6a727d'); H(9, 14, 8, '#4d535d'); H(9, 14, 14, '#22252b'); V(14, 8, 13, '#2e3238');
    H(11, 12, 6, '#8b939e'); P(10, 9, '#8b939e'); P(12, 9, '#8b939e');
    H(11, 15, 15, '#22252b'); P(11, 16, '#22252b'); P(15, 16, '#22252b'); H(11, 15, 17, '#22252b'); P(13, 16, '#cfd8e2');
    H(15, 29, 8, '#5b6775'); H(15, 29, 9, '#2c2f36'); H(15, 29, 10, '#1a1c21'); H(15, 29, 11, '#454b55'); H(15, 29, 12, '#2c2f36');
    V(28, 8, 12, '#6a727d'); P(29, 9, K); P(29, 12, K); P(15, 7, '#8b939e');
    R(15, 13, 7, 3, '#7a4a26'); H(15, 21, 13, '#a8663a'); H(15, 21, 15, '#4e2d14'); P(21, 14, '#4e2d14');
  } else if (n === 2) {
    // LASER CUTTER: yellow industrial tool body, dark emitter head, cyan beam, pistol grip
    g.translate(0, -1);
    R(3, 12, 3, 6, '#33363c'); H(3, 5, 12, '#5b6775'); P(4, 14, '#4cb8ff');
    R(6, 10, 14, 8, '#e0b422'); H(6, 19, 10, '#ffd84a'); H(6, 19, 11, '#f0c634'); H(6, 19, 16, '#c99a1c'); H(6, 19, 17, '#a67f12');
    V(7, 12, 15, '#2a2518'); V(9, 12, 15, '#2a2518');
    R(12, 12, 6, 3, '#1a1c21'); H(13, 16, 13, '#4cb8ff'); P(13, 13, '#9ff4ff'); P(14, 13, '#9ff4ff');
    R(20, 12, 5, 4, '#33363c'); H(20, 24, 12, '#5b6775'); H(20, 24, 15, '#1a1c21'); V(22, 12, 15, '#2a2d33');
    R(25, 13, 2, 2, '#9ff4ff'); P(25, 13, '#e8fdff'); H(27, 30, 13, '#9ff4ff'); H(27, 30, 14, '#4cb8ff'); P(30, 13, '#e8fdff');
    R(9, 18, 5, 8, '#33363c'); V(9, 18, 25, '#5b6775'); V(13, 18, 25, '#1a1c21');
    for (let y = 20; y <= 24; y += 2) H(10, 12, y, '#2a2d33');
    V(14, 19, 20, '#8b939e');
  } else if (n === 3) {
    // FLAMETHROWER: red fuel tank, hose, heat-shielded barrel, nozzle spitting fire
    g.translate(0, 1);
    R(3, 10, 10, 9, '#c23a2a'); H(3, 12, 10, '#e8604a'); H(3, 12, 11, '#d94a36'); H(3, 12, 17, '#8e2119'); H(3, 12, 18, '#7a1c14');
    V(3, 11, 17, '#d94a36'); V(12, 11, 17, '#8e2119'); V(9, 11, 17, '#a52a1e');
    H(5, 10, 14, '#ffd84a'); P(6, 14, K); P(8, 14, K); P(10, 14, K);
    R(5, 8, 3, 2, '#8b939e'); P(6, 7, '#cfd8e2'); P(5, 8, '#cfd8e2');
    H(10, 12, 9, '#2c2f36'); V(13, 9, 12, '#2c2f36'); P(13, 9, '#454b55');
    R(13, 13, 12, 3, '#6d7580'); H(13, 24, 13, '#9aa5b1'); H(13, 24, 15, '#4a505a');
    for (const x of [15, 18, 21]) { V(x, 12, 16, '#4a505a'); P(x, 12, '#8b939e'); }
    R(25, 12, 3, 5, '#2c2f36'); H(25, 27, 12, '#5b6775'); V(27, 13, 15, '#1a1c21');
    V(28, 13, 15, '#ff9a2e'); V(29, 12, 16, '#ff9a2e'); V(29, 13, 15, '#ffd84a'); V(30, 13, 15, '#ffd84a'); P(29, 14, '#fff4c2'); P(30, 14, '#fff4c2');
    P(26, 17, '#4cb8ff');
    R(14, 16, 4, 7, '#2c2f36'); V(14, 16, 22, '#5b6775'); for (let y = 18; y <= 22; y += 2) H(15, 16, y, '#1a1c21');
    V(18, 17, 18, '#8b939e');
  } else if (n === 4) {
    // GRENADE: segmented pineapple body, steel fuse cap, pull ring and safety lever
    g.translate(1, 1);
    for (let y = 12; y <= 23; y++) {
      const x0 = y === 12 || y === 23 ? 12 : y === 13 || y === 22 ? 11 : 10, x1 = 31 - x0;
      for (let x = x0; x <= x1; x++) {
        const groove = (x - 10) % 3 === 2 || (y - 12) % 3 === 2, hi = (x - 10) % 3 === 0 && (y - 12) % 3 === 0;
        let c = groove ? '#2f5f28' : hi ? '#5fa844' : '#3f6a34';
        if (!groove && x >= 19) c = hi ? '#3f6a34' : '#2f5f28';
        if (!groove && x <= 11 && !hi) c = '#4f8540';
        P(x, y, c);
      }
    }
    R(13, 10, 6, 2, '#6a727d'); H(13, 18, 10, '#8b939e');
    R(12, 7, 8, 3, '#8b939e'); H(12, 19, 7, '#cfd8e2'); H(12, 19, 9, '#5b6775'); P(12, 8, '#a9b3be'); P(19, 8, '#6a727d');
    H(20, 21, 7, '#cfd8e2'); P(22, 8, '#b7c0cb'); V(22, 9, 14, '#cfd8e2'); V(22, 15, 17, '#8b939e');
    H(10, 11, 8, '#cfd8e2');
    for (const [x, y, c] of [[8, 6, '#f4f7fb'], [9, 6, '#cfd8e2'], [7, 7, '#cfd8e2'], [10, 7, '#cfd8e2'], [7, 8, '#8b939e'], [10, 8, '#cfd8e2'], [8, 9, '#8b939e'], [9, 9, '#8b939e']]) P(x, y, c);
  } else {
    // ROCKET LAUNCHER: olive launch tube, rear venturi, scope, grip, red warhead at the muzzle
    R(5, 11, 21, 7, '#596b3a'); H(5, 25, 11, '#7f9454'); H(5, 25, 12, '#6b7f46'); H(5, 25, 16, '#485830'); H(5, 25, 17, '#38441f');
    V(9, 11, 17, '#38441f'); V(10, 11, 17, '#2a3317'); V(20, 11, 17, '#38441f');
    R(2, 10, 3, 9, '#38441f'); H(2, 4, 10, '#596b3a'); V(2, 12, 16, K); P(2, 11, '#2a3317'); P(2, 17, '#2a3317');
    R(25, 10, 2, 9, '#38441f'); H(25, 26, 10, '#596b3a');
    V(27, 12, 16, '#c23a2a'); V(28, 13, 15, '#e04a34'); P(29, 14, '#ffd84a'); P(27, 12, '#e8604a'); P(28, 13, '#f0735e');
    R(11, 8, 8, 3, '#2c2f36'); H(11, 18, 8, '#5b6775'); P(18, 9, '#9ff4ff'); P(11, 9, '#4cb8ff');
    R(7, 18, 4, 2, '#2c2f36'); H(7, 10, 18, '#5b6775');
    R(13, 18, 4, 6, '#2c2f36'); V(13, 18, 23, '#5b6775'); for (let y = 20; y <= 23; y += 2) H(14, 15, y, '#1a1c21');
    V(17, 19, 20, '#8b939e');
  }
  g.restore();
  // 1px dark outline around everything drawn, then a soft drop shadow down and to the right.
  const im = g.getImageData(0, 0, ICON_PX, ICON_PX), d = im.data;
  const A = (x, y, a) => x >= 0 && y >= 0 && x < ICON_PX && y < ICON_PX && a[(x + y * ICON_PX) * 4 + 3] > 0;
  const a0 = new Uint8Array(d);
  for (let y = 0; y < ICON_PX; y++) for (let x = 0; x < ICON_PX; x++) {
    const o = (x + y * ICON_PX) * 4;
    if (a0[o + 3] === 0 && (A(x - 1, y, a0) || A(x + 1, y, a0) || A(x, y - 1, a0) || A(x, y + 1, a0))) { d[o] = 16; d[o + 1] = 17; d[o + 2] = 22; d[o + 3] = 255; }
  }
  const a1 = new Uint8Array(d);
  for (let y = 0; y < ICON_PX; y++) for (let x = 0; x < ICON_PX; x++) {
    const o = (x + y * ICON_PX) * 4;
    if (a1[o + 3] === 0 && (A(x - 1, y, a1) || A(x, y - 1, a1) || A(x - 1, y - 1, a1))) { d[o] = 0; d[o + 1] = 0; d[o + 2] = 0; d[o + 3] = 110; }
  }
  g.putImageData(im, 0, 0);
}
const WEAPONS = [{ name: 'SLEDGEHAMMER' }, { name: 'SHOTGUN' }, { name: 'LASER CUTTER' }, { name: 'FLAMETHROWER' }, { name: 'GRENADE' }, { name: 'ROCKET LAUNCHER' }];

/* ---- Loadout ----
 * Up to SLOT_COUNT (9) tools, one per hotbar slot / number key. Each entry is a WEAPONS index or null.
 * Until the player organises it in the INVENTORY screen they carry only the sledgehammer.
 */
const LOADOUT_KEY = 'smashdown-loadout-v1';
const DEFAULT_LOADOUT = () => [0, ...Array(SLOT_COUNT - 1).fill(null)];
function normalizeLoadout(input) {
  const out = Array(SLOT_COUNT).fill(null);
  if (!Array.isArray(input)) return DEFAULT_LOADOUT();
  const seen = new Set();
  for (let i = 0; i < SLOT_COUNT; i++) {
    const id = input[i];
    if (Number.isInteger(id) && id >= 0 && id < WEAPONS.length && !seen.has(id)) { out[i] = id; seen.add(id); }
  }
  return seen.size ? out : DEFAULT_LOADOUT();
}
let loadout = (() => { try { return normalizeLoadout(JSON.parse(localStorage.getItem(LOADOUT_KEY))); } catch (e) { return DEFAULT_LOADOUT(); } })();
const firstLoadoutWeapon = () => loadout.find((id) => id != null) ?? 0;
const loadoutSlotOf = (id) => loadout.indexOf(id);
let curW = 0, cooldown = 0, held = false, swingT = 0, hitPending = false, kick = 0, laserOn = false, flameOn = false, flameAcc = 0, igniteAcc = 0, switchT = 0, slamConsumed = false;

// first-person view models
const vm = new THREE.Group(); vm.scale.setScalar(0.72); camera.add(vm);
function box(parent, w, h, d, color, x, y, z, emissive) {
  const mat = emissive ? new THREE.MeshBasicMaterial({ color: new THREE.Color(...emissive) }) : new THREE.MeshLambertMaterial({ color });
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); parent.add(m); return m;
}
const models = WEAPONS.map(() => { const g = new THREE.Group(); g.visible = false; vm.add(g); return g; });
const HAMMER_PIVOT_Y = 0.22;
const hammerPivot = new THREE.Group();
hammerPivot.name = 'hammerPivot';
hammerPivot.position.set(0, HAMMER_PIVOT_Y, 0);
{
  models[0].add(hammerPivot);
  box(hammerPivot, 0.045, 0.62, 0.045, 0x8a5a2c, 0, 0.1 - HAMMER_PIVOT_Y, 0);
  box(hammerPivot, 0.13, 0.13, 0.3, 0x8b939e, 0, 0.44 - HAMMER_PIVOT_Y, 0);
  box(hammerPivot, 0.14, 0.05, 0.05, 0x4a505a, 0, 0.44 - HAMMER_PIVOT_Y, 0);
}

// Shared sledgehammer animation state (synchronized between 1st- and 3rd-person views)
const _smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const _easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t, 0, 1), 3);
const _wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const hammerAnim = {
  time: 0,
  idleWeight: 1,
  idleWait: 2.3,
  spinActive: false,
  spinT: 0,
  spinDur: 0.86,
  spinStyle: 0, // 0: forward flip, 1: corkscrew twist flip, 2: reverse backhand flip
  spinCount: 0,
  spinWhoosh: false,
  spinCatch: false,
  spinPose: 0,
  spinRotX: 0,
  spinRotY: 0,
  spinRotZ: 0,
  spinLift: 0,
  wristFlick: 0,
  swayX: 0,
  swayY: 0,
  swayPitch: 0,
  swayYaw: 0,
  swayRoll: 0,
  swingSide: 1,
  impact: 0,
  impactT: 0,
  equipT: 0,
  equipDur: 0.32,
  equipRotX: 0,
  airReady: 0,
  landDip: 0,
  landVel: 0,
  lookX: 0,
  lookY: 0,
  moveRoll: 0,
  lastYaw: Math.PI,
  lastPitch: 0.06,
  poseInit: false,
};

// First-person view-model sway, shared by every tool. The "shoulder line" follows the view
// through a slightly underdamped spring, so a turn leaves the tool a beat behind and it settles
// with a small overshoot; a slow breathing drift keeps it alive when nothing else moves.
// Cosmetic only: aim, hits and recoil are untouched.
const VM_REST = { x: 0.27, y: -0.25, z: -0.55 };
const vmSway = {
  yaw: 0, pitch: 0, yawVel: 0, pitchVel: 0, init: false, time: 0,
  lagYaw: 0, lagPitch: 0, idleX: 0, idleY: 0, idlePitch: 0, idleYaw: 0, idleRoll: 0,
};
const SWAY_K = 100, SWAY_C = 2 * Math.sqrt(SWAY_K) * 0.55;
function updateViewSway(dt) {
  const s = vmSway, p = player, step = Math.min(dt, 0.05);
  s.time += step;
  // Snap on the first frame, after a map teleports the player, or if the follower ever drifts far away.
  if (!s.init || Math.abs(_wrapAngle(p.yaw - s.yaw)) > 1.2 || Math.abs(p.pitch - s.pitch) > 1.2) {
    s.yaw = p.yaw; s.pitch = p.pitch; s.yawVel = s.pitchVel = 0; s.init = true;
  }
  s.yawVel += (SWAY_K * _wrapAngle(p.yaw - s.yaw) - SWAY_C * s.yawVel) * step;
  s.pitchVel += (SWAY_K * (p.pitch - s.pitch) - SWAY_C * s.pitchVel) * step;
  s.yaw += s.yawVel * step;
  s.pitch += s.pitchVel * step;
  s.lagYaw = clamp(_wrapAngle(p.yaw - s.yaw), -0.6, 0.6);
  s.lagPitch = clamp(p.pitch - s.pitch, -0.6, 0.6);
  // Breathing drift; calmer while moving, where the walk bob carries the motion.
  const t = s.time, calm = clamp(1 - Math.hypot(p.vx, p.vz) / 3, 0.25, 1);
  s.idleX = (Math.sin(t * 1.1) * 0.6 + Math.sin(t * 0.47 + 2.0) * 0.4) * 0.007 * calm;
  s.idleY = (Math.sin(t * 1.9 + 0.6) * 0.7 + Math.cos(t * 0.83) * 0.3) * 0.006 * calm;
  s.idlePitch = Math.sin(t * 1.9 + 0.6) * 0.014 * calm;
  s.idleYaw = Math.sin(t * 0.71 + 1.3) * 0.016 * calm;
  s.idleRoll = Math.sin(t * 1.3 - 0.4) * 0.02 * calm;
}
function startHammerSpin(forceStyle) {
  if (curW !== 0 || riding || swingT > 0) return false;
  hammerAnim.spinActive = true;
  hammerAnim.spinT = 0;
  hammerAnim.spinStyle = typeof forceStyle === 'number' ? ((forceStyle % 3) + 3) % 3 : (hammerAnim.spinCount % 3);
  hammerAnim.spinDur = hammerAnim.spinStyle === 1 ? 0.92 : 0.84;
  hammerAnim.spinCount++;
  hammerAnim.spinWhoosh = false;
  hammerAnim.spinCatch = false;
  hammerAnim.idleWait = 4.2 + Math.random() * 2.6;
  return true;
}
function cancelHammerSpin(nextWait = 2.6) {
  if (hammerAnim.spinActive) {
    hammerAnim.spinActive = false;
    // Wrap residual spin angles to the nearest equivalent so decay never unwinds a full turn
    hammerAnim.spinRotX = _wrapAngle(hammerAnim.spinRotX);
    hammerAnim.spinRotY = _wrapAngle(hammerAnim.spinRotY);
    hammerAnim.spinRotZ = _wrapAngle(hammerAnim.spinRotZ);
  }
  hammerAnim.idleWait = Math.max(hammerAnim.idleWait, nextWait);
}
function triggerHammerImpact(strength) {
  hammerAnim.impact = Math.max(hammerAnim.impact, strength);
  hammerAnim.impactT = 0;
}
// Detailed models for every tool but the sledgehammer (built above in the hammer block).
buildWeaponModels(THREE, models);
const avatar = createAvatar(scene, renderer, models);
const beam = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 6, 11) }));
beam.visible = false; beam.frustumCulled = false; scene.add(beam);

const projectiles = [];

// Expanding shockwave rings and domes left by aerial hammer slams.
const shockwaves = [];
const shockGeo = new THREE.RingGeometry(0.68, 1, 64);
shockGeo.rotateX(-Math.PI / 2);
const shockDomeGeo = new THREE.SphereGeometry(1, 40, 14, 0, Math.PI * 2, 0, Math.PI / 2);
function spawnShockwave(x, y, z, radius, perfect, life, geo = shockGeo, strength = 1) {
  const L = life || (perfect ? 0.72 : 0.52);
  const material = new THREE.MeshBasicMaterial({
    color: perfect ? 0xfff8dc : 0xffd27a,
    transparent: true,
    opacity: perfect ? 1 : 0.9,
    toneMapped: false,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(x, y + 0.04, z);
  mesh.scale.setScalar(0.4);
  mesh.renderOrder = 4;
  mesh.frustumCulled = false;
  scene.add(mesh);
  shockwaves.push({ mesh, radius, life: L, max: L, perfect, strength });
}
function updateShockwaves(dt) {
  for (let n = shockwaves.length - 1; n >= 0; n--) {
    const s = shockwaves[n];
    s.life -= dt;
    const t = 1 - s.life / s.max;
    s.mesh.scale.setScalar(0.4 + (s.radius - 0.4) * (1 - (1 - t) * (1 - t)));
    s.mesh.material.opacity = (1 - t) * (s.perfect ? 0.95 : 0.8) * s.strength;
    if (s.life <= 0) {
      scene.remove(s.mesh);
      s.mesh.material.dispose();
      shockwaves.splice(n, 1);
    }
  }
}

/* ---- Hammer slam scaling ----
 * One number, the slam intensity, describes how hard the hammer lands. It is built from how fast the
 * player is falling (m/s) and how far they have dropped (m), and it drives the crater size, the
 * travelling shockwave, particles, sound, camera punch and the HUD tier.
 *   ~0.15  a jump             ~0.35  a short drop        ~0.65  a roof-to-street fall
 *   ~1.05  a big rocket-jump fall                         1.5+   a plunge from the sky
 */
const SLAM_TIERS = [
  { min: 0, tier: 0, name: 'AERIAL SLAM' },
  { min: 0.18, tier: 1, name: 'HEAVY SLAM' },
  { min: 0.4, tier: 2, name: 'SEISMIC SLAM' },
  { min: 0.75, tier: 3, name: 'METEOR STRIKE' },
  { min: 1.2, tier: 4, name: 'EXTINCTION EVENT' },
];
// NERF: every slam is scaled down (and capped lower) so the sledgehammer is no longer a one-button
// demolition crew. Tier names are tied to this scaled number, so they now take a bigger fall to reach.
const SLAM_NERF = 0.7;
function slamIntensity(speed, height) {
  const s = Math.max(0, speed - 4) / 18;
  const h = Math.max(0, height - 0.5) / 12;
  return Math.min(2.2, (s * 0.6 + h * 0.4) * SLAM_NERF);
}
function slamTier(intensity) {
  let t = SLAM_TIERS[0];
  for (const x of SLAM_TIERS) if (intensity >= x.min) t = x;
  return t;
}

// A slam launches a ring that expands outward through the world, shattering whatever it crosses.
const slamWaves = [];
function startSlamWave(x, y, z, maxR, power, intensity) {
  slamWaves.push({ x, y, z, maxR, power, I: intensity, t: 0, dur: 0.42 + intensity * 0.4, acc: 0, band: 0 });
}
function updateSlamWaves(dt) {
  for (let n = slamWaves.length - 1; n >= 0; n--) {
    const w = slamWaves[n];
    w.t += dt; w.acc += dt;
    const k = Math.min(1, w.t / w.dur);
    const R = w.maxR * (1 - (1 - k) * (1 - k));
    const fade = 1 - k * 0.6;
    if (w.acc >= 1 / 30 && R > 0.5) {
      w.acc = 0;
      const pr = (0.6 + 0.55 * Math.min(1.6, w.I)) * fade;   // NERF: thinner wave front
      const bands = w.I > 0.75 ? 2 : 1;                       // NERF: at most two bands (was three)
      const circ = Math.PI * 2 * R;
      const perBand = Math.max(5, Math.min(Math.floor(54 / bands), Math.ceil(circ / (pr * 1.5))));
      const a0 = Math.random() * Math.PI * 2;
      for (let b = 0; b < bands; b++) {
        const yy = w.y + 0.3 + b * (pr * 1.15);
        for (let q = 0; q < perBand; q++) {
          const a = a0 + (q / perBand) * Math.PI * 2 + Math.random() * 0.08;
          const ca = Math.cos(a), sa = Math.sin(a);
          carve(w.x + ca * R, yy, w.z + sa * R, pr, w.power * fade * fade, 4 + w.I * 3.5, 0.35, ca, 0.3, sa);
        }
      }
      // sweep loose debris and rigid chunks along with the front
      wakeDebris(w.x, w.y, w.z, R + 2, 3.5 + w.I * 3.5);
      for (const body of bodies) {
        const dx = body.pos.x - w.x, dz = body.pos.z - w.z, d = Math.hypot(dx, dz);
        if (Math.abs(d - R) < pr * 2.2 + 1) {
          const f = (2.6 + w.I * 4.5) * fade / (d + 0.5);
          body.vel.x += dx * f; body.vel.y += 1.5 + w.I * 2; body.vel.z += dz * f; body.rest = 0;
          body.ang.x += rnd(2); body.ang.z += rnd(2);
        }
      }
      // a rolling skirt of dust right on the front
      const dust = Math.min(9, 2 + Math.floor(w.I * 4));
      for (let q = 0; q < dust; q++) {
        const a = Math.random() * Math.PI * 2;
        spawnFx(3, w.x + Math.cos(a) * R, Math.max(0.12, w.y), w.z + Math.sin(a) * R,
          Math.cos(a) * (2.5 + w.I * 3), 0.6 + Math.random() * 1.6, Math.sin(a) * (2.5 + w.I * 3),
          0.6 + Math.random() * 0.6, 0.3 + Math.random() * (0.3 + w.I * 0.3));
      }
    }
    if (k >= 1) slamWaves.splice(n, 1);
  }
}

// Screen-level slam feedback state (hit-stop, slow-mo recovery, FOV punch, lingering quake).
let hitStop = 0, slowMo = 0, slowMoMax = 1, fovPunch = 0, fovBoost = 0, quake = 0;
let lastSlamAt = -1e9;

// Wind, 3D streaks and pixel speed lines for anything moving fast.
const wind = createWindFx({ THREE, scene, camera, audio: () => ({ AC, master, noiseBuf }) });

const aimO = new THREE.Vector3(), aimD = new THREE.Vector3(), aimR = new THREE.Vector3(), aimU = new THREE.Vector3(), muzzle = new THREE.Vector3(), aimTarget = new THREE.Vector3();
function computeAim() {
  const p = player, cp = Math.cos(p.pitch);
  aimD.set(-Math.sin(p.yaw) * cp, Math.sin(p.pitch), -Math.cos(p.yaw) * cp);
  aimR.set(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
  aimU.crossVectors(aimR, aimD);
  if (firstPersonView || riding) {
    aimO.copy(camera.position);
    muzzle.copy(aimO).addScaledVector(aimR, 0.24).addScaledVector(aimU, -0.17).addScaledVector(aimD, 0.75);
    return;
  }
  // Cast through the center of the chase camera, then fire from the player's
  // eye to that point. This keeps close-range hits under the crosshair.
  const hit = raycastAll(camera.position.x, camera.position.y, camera.position.z, aimD.x, aimD.y, aimD.z, 100);
  aimTarget.copy(camera.position).addScaledVector(aimD, hit ? RC.t : 100);
  aimO.set(p.x, p.eye, p.z);
  if (aimTarget.distanceToSquared(aimO) > 0.35) aimD.subVectors(aimTarget, aimO).normalize();
  avatar.muzzlePosition(muzzle, aimD);
  cameraDelta.subVectors(muzzle, aimO);
  const distance = cameraDelta.length();
  if (distance > 0.01 && raycastAll(aimO.x, aimO.y, aimO.z, cameraDelta.x / distance, cameraDelta.y / distance, cameraDelta.z / distance, distance - 0.03)) {
    muzzle.copy(aimO).addScaledVector(aimD, 0.32);
  }
}
function setWeapon(n) {
  n = (n + WEAPONS.length) % WEAPONS.length;
  if (n === curW && models[n].visible) return;
  const switching = models.some((m) => m.visible);
  curW = n; switchT = 0.2; swingT = 0; hitPending = false;
  cancelHammerSpin(2.3);
  hammerAnim.impact = 0;
  hammerAnim.equipT = (n === 0 && switching) ? hammerAnim.equipDur : 0;
  hammerAnim.equipRotX = 0;
  models.forEach((m, q) => m.visible = q === n);
  updateHotbar();
}
let slamCount = 0, lastSlam = null;
/**
 * Land the hammer from the air. How hard it hits depends on how fast and how far the player fell:
 * a hop barely cracks the floor, a roof-to-street drop opens a crater and a travelling shockwave, and
 * a plunge from a rocket jump flattens the neighbourhood.
 * `timed` marks a strike delivered right at touchdown, worth a 25% bonus.
 */
function aerialSlam(x, y, z, timed, gap, impactSpeed = player.fallSpeed, impactHeight = player.fallHeight) {
  const speed = Math.max(0, impactSpeed);
  const height = Math.max(0, impactHeight);
  const I = slamIntensity(speed, height) * (timed ? 1.15 : 1);   // NERF: timed bonus 25% -> 15%
  const info = slamTier(I);
  const big = I > 0.4, huge = I > 0.8;
  const radius = Math.min(6.5, 1.1 + I * 3.9);      // NERF: crater scale (was up to 11m); the wave reaches ~1.8x this
  if (mp.active) mp.onSlam(x, y, z, I, radius, timed);
  const power = 3.6 + I * 3.4;                      // NERF: was 8 + I*6, which erased every material outright
  const force = 8 + I * 6;

  // 1. The crater: a core blast, then a deeper bite beneath it that punches through floors.
  carve(x, y, z, radius * 0.46, power, force, 0.85, 0, 1, 0);
  if (I > 0.35) carve(x, y - radius * 0.18, z, radius * 0.4, power, force * 0.8, 0.7, 0, 1, 0);
  if (huge) carve(x, y + radius * 0.2, z, radius * 0.36, power, force, 0.7, 0, 1, 0);
  // 2. The travelling shockwave that tears outward through walls and furniture.
  startSlamWave(x, y, z, radius * 1.8, power, I);
  for (const v of vehicles) {
    if (v === riding) continue;
    const d = Math.hypot(v.x - x, v.z - z);
    if (d < radius * 1.6 && Math.abs(v.y - y) < radius + 2) damageVehicle(v, x, y + 0.4, z, radius * (0.75 - 0.3 * d / (radius * 1.6)), power);
  }
  // Rigid chunks near the point of impact are flung hard.
  for (const body of bodies) {
    const dx = body.pos.x - x, dy = body.pos.y - y, dz = body.pos.z - z, d = Math.hypot(dx, dy, dz), R = radius * 2.0;
    if (d < R) {
      const f = (5 + I * 6) * (1 - d / R) / (d + 0.5);   // NERF: chunks are flung roughly 40% less hard
      body.vel.x += dx * f; body.vel.y += dy * f + 2 + I * 2.5; body.vel.z += dz * f; body.rest = 0;
      body.ang.x += rnd(3); body.ang.y += rnd(3); body.ang.z += rnd(3);
    }
  }
  wakeDebris(x, y, z, radius * 2.8, 6 + I * 7);

  // 3. Particles: a dust skirt, an upward plume of rubble, sparks and (for the big ones) smoke.
  const skirt = Math.min(90, Math.floor(16 + I * 42));
  for (let n = 0; n < skirt; n++) {
    const a = Math.random() * Math.PI * 2, rr = Math.random() * radius * 0.7, sp = 3 + rr * 1.4 + I * 5;
    spawnFx(3, x + Math.cos(a) * rr, Math.max(0.15, y - 0.1), z + Math.sin(a) * rr,
      Math.cos(a) * sp, 0.6 + Math.random() * (2 + I * 2), Math.sin(a) * sp,
      0.7 + Math.random() * (0.7 + I * 0.5), 0.26 + Math.random() * (0.34 + I * 0.25));
  }
  const plume = Math.min(44, Math.floor(8 + I * 26));
  for (let n = 0; n < plume; n++) {
    const a = Math.random() * Math.PI * 2, sp = Math.random() * (1.5 + I * 2);
    spawnFx(Math.random() < 0.7 ? 3 : 2, x + rnd(0.5), Math.max(0.15, y), z + rnd(0.5),
      Math.cos(a) * sp, 4 + Math.random() * (4.5 + I * 6), Math.sin(a) * sp,
      0.7 + Math.random() * 0.9, 0.2 + Math.random() * 0.3);
  }
  if (big) for (let n = 0; n < Math.min(16, 6 + I * 10); n++) {
    const a = Math.random() * Math.PI * 2, rr = Math.random() * radius * 0.6;
    spawnFx(1, x + Math.cos(a) * rr, Math.max(0.2, y), z + Math.sin(a) * rr,
      Math.cos(a) * 1.4, 1.2 + Math.random() * 2.2, Math.sin(a) * 1.4, 1.4 + Math.random() * 1.4, 0.4 + Math.random() * 0.5);
  }
  burstSparks(2, x, y + 0.15, z, Math.min(44, Math.floor(12 + I * 22)), radius * 2.0);

  // 4. Rings, dome and a scorched crater decal.
  spawnShockwave(x, Math.max(0.04, y), z, radius * 1.9, timed, 0.45 + I * 0.2);
  if (I > 0.35) spawnShockwave(x, Math.max(0.04, y), z, radius * 1.15, true, 0.38 + I * 0.16);
  if (big) spawnShockwave(x, Math.max(0.04, y), z, radius * 2.5, false, 0.8 + I * 0.2, shockGeo, 0.45);
  if (big) spawnShockwave(x, Math.max(0.04, y), z, radius * 1.6, true, 0.45 + I * 0.16, shockDomeGeo, 0.4);
  if (huge) spawnShockwave(x, Math.max(0.04, y), z, radius * 2.3, false, 0.7, shockDomeGeo, 0.28);
  if (y < 1.2 || I > 0.35) {
    const dm = decals[decalN]; decalN = (decalN + 1) % decals.length;
    dm.position.set(x, Math.max(0.012, y + 0.012), z); dm.scale.setScalar(radius * 1.9);
    dm.rotation.z = Math.random() * 6; dm.visible = true;
  }

  // 5. The screen: shake, lingering quake, FOV punch, flash, speed-line burst, hit-stop.
  // NERF: lighter shake, quake, FOV punch, hit-stop, slow-mo and flash.
  shake = Math.min(2.2, shake + 0.5 + I * 1.0);
  quake = Math.max(quake, Math.min(0.9, I * 0.6));
  fovPunch = -Math.min(7, 2 + I * 4);
  hitStop = Math.min(0.06, 0.012 + I * 0.04);
  slowMoMax = slowMo = big ? Math.min(0.35, 0.1 + I * 0.18) : 0;
  wind.triggerBurst(0.3 + I * 0.55);
  flashEl.style.transition = 'none'; flashEl.style.opacity = String(Math.min(0.5, 0.08 + I * 0.26));
  requestAnimationFrame(() => { flashEl.style.transition = `opacity ${0.25 + Math.min(0.5, I * 0.35)}s`; flashEl.style.opacity = '0'; });
  const L = expL[expN]; L.position.set(x, y + 0.5, z); L.intensity = 110 + I * 80; expT[expN] = 0.35 + Math.min(0.2, I * 0.15);
  expN = (expN + 1) % expL.length;

  // 6. Sound: sub-boom length and weight grow with the fall, with crack and rolling rumble on top.
  const vol = Math.min(0.85, 0.45 + I * 0.32);
  sNoise(0.4 + I * 0.55, 1000 + I * 500, 70, vol);
  sTone(Math.max(80, 150 - I * 50), 26, 0.35 + I * 0.5, vol, 'sine');
  sNoise(0.2, 6500, 700, 0.22 + I * 0.18);
  if (big) setTimeout(() => sNoise(0.8 + I * 0.5, 520, 45, Math.min(0.7, 0.3 + I * 0.22)), 110);
  if (huge) setTimeout(() => { sNoise(1.0, 3000, 300, 0.24); sTone(52, 22, 1.0, 0.5, 'sine'); }, 320);

  triggerHammerImpact(Math.min(2.0, 0.9 + I * 0.7));
  // Every aerial strike - touchdown OR a mid-air hit on a wall, roof or prop - bounces the player back
  // up, in proportion to the hit. The bounce is a touch higher than the old touchdown-only rebound
  // (it used to be min(10, 2.5 + I*5) and never happened when the hit landed in mid-air).
  if (!riding) {
    player.vy = Math.min(11, 3.8 + I * 5.2);
    player.ground = false;
    // restart the fall tracking from here so chained bounces can't bank an ever-growing drop height
    player.peakY = player.y; player.fallHeight = 0; player.fallSpeed = 0;
  }
  slamConsumed = true;
  lastSlamAt = performance.now();
  slamCount++;
  lastSlam = { perfect: timed, timed, speed, height, gap, radius, power, intensity: I, tier: info.name, x, y, z };
  announceSlam(info, timed, speed, height, radius, I);
}
// Visual and audio side of somebody else's slam. The crater itself arrives as ordinary carve events.
function slamFxRemote(x, y, z, I, radius) {
  const big = I > 0.4;
  spawnShockwave(x, Math.max(0.04, y), z, radius * 1.9, false, 0.45 + I * 0.2);
  if (big) spawnShockwave(x, Math.max(0.04, y), z, radius * 2.5, false, 0.8 + I * 0.2, shockGeo, 0.45);
  const n = Math.min(70, Math.floor(14 + I * 40));
  for (let q = 0; q < n; q++) {
    const a = Math.random() * Math.PI * 2, rr = Math.random() * radius * 0.7, sp = 3 + rr * 1.4 + I * 5;
    spawnFx(3, x + Math.cos(a) * rr, Math.max(0.15, y - 0.1), z + Math.sin(a) * rr, Math.cos(a) * sp, 0.6 + Math.random() * (2 + I * 2), Math.sin(a) * sp, 0.7 + Math.random() * 0.7, 0.26 + Math.random() * 0.4);
  }
  burstSparks(2, x, y + 0.15, z, 18, radius * 2.0);
  wakeDebris(x, y, z, radius * 2.8, 6 + I * 7);
  const d = Math.hypot(player.x - x, player.y - y, player.z - z);
  shake = Math.min(2.2, shake + (0.5 + I) / (1 + d * 0.15));
  const vol = Math.min(0.85, 0.45 + I * 0.32) / (1 + d * 0.07);
  sNoise(0.4 + I * 0.55, 1000 + I * 500, 70, vol); sTone(Math.max(80, 150 - I * 50), 26, 0.35 + I * 0.5, vol, 'sine');
}
// Landing hard without the hammer still thumps: dust, a camera dip and a heavy footfall.
function hardLanding(speed, height) {
  const I = slamIntensity(speed, height) * 0.5;
  if (I < 0.08) return;
  const n = Math.min(60, Math.floor(10 + I * 70));
  for (let q = 0; q < n; q++) {
    const a = Math.random() * Math.PI * 2, sp = 1.5 + Math.random() * (2 + I * 5);
    spawnFx(3, player.x + Math.cos(a) * 0.4, player.y + 0.1, player.z + Math.sin(a) * 0.4,
      Math.cos(a) * sp, 0.4 + Math.random() * 1.4, Math.sin(a) * sp, 0.5 + Math.random() * 0.6, 0.2 + Math.random() * 0.3);
  }
  shake = Math.min(1.8, shake + 0.2 + I * 1.4);
  fovPunch = -Math.min(6, 1.5 + I * 5);
  sTone(110, 36, 0.22 + I * 0.25, Math.min(0.8, 0.3 + I * 0.5), 'sine');
  sNoise(0.2 + I * 0.2, 900, 120, Math.min(0.6, 0.2 + I * 0.4));
}
function hammerHit() {
  computeAim();
  // Probe the surface directly below first so a slam can be judged as a
  // perfectly timed strike just before touchdown (and to extend air reach).
  raycast(player.x, player.y + 0.1, player.z, 0, -1, 0, 14);
  const groundGap = RC.hit ? RC.t : Infinity;
  const falling = !player.ground && player.vy < 0;
  const aerial = falling && player.fallSpeed > 4.5;
  const timed = aerial && groundGap <= 2.2;
  const reach = 2.8 + (aerial ? Math.min(3.6, player.fallSpeed * 0.2) : 0);   // NERF: was 3.1 + up to 5.5
  const h = raycastAll(aimO.x, aimO.y, aimO.z, aimD.x, aimD.y, aimD.z, reach);
  if (mp.active && !aerial) mp.onHammer(aimO, aimD, h ? RC.t : Infinity, reach);
  if (h === 1) {
    const hx = RC.x, hy = RC.y, hz = RC.z;
    if (aerial) {
      aerialSlam(hx, hy - 0.1, hz, timed, groundGap);
      return;
    }
    triggerHammerImpact(0.85);
    // NERF: smaller bite (0.56 -> 0.42), weaker power (1.75 -> 1.3: brick/concrete/metal now only chip), less debris force
    if (RC.veh) damageVehicle(RC.veh, hx, hy, hz, 0.38, 1.3);
    else carve(hx + aimD.x * 0.18, hy + aimD.y * 0.18, hz + aimD.z * 0.18, 0.42, 1.3, 3.2, 0.6, aimD.x, aimD.y, aimD.z);
    burstDust(hx, hy, hz, 4, 1.3); burstSparks(2, hx, hy, hz, 2, 2.5);
    sNoise(0.12, 1300, 200, 0.4); sTone(150, 55, 0.12, 0.4, 'triangle'); shake = Math.min(0.7, shake + 0.2);
  } else if (h === 2) {
    if (aerial) { aerialSlam(RC.x, 0.12, RC.z, timed, groundGap); return; }
    triggerHammerImpact(0.65);
    burstDust(RC.x, 0.1, RC.z, 5, 1.3); sTone(90, 45, 0.12, 0.32); shake += 0.1;
  } else sNoise(0.12, 900, 300, 0.08);
}
function fireShotgun() {
  computeAim();
  for (let q = 0; q < 10; q++) {
    const sx = rnd(0.07), sy = rnd(0.07);
    _v1.copy(aimD).addScaledVector(aimR, sx).addScaledVector(aimU, sy).normalize();
    const h = raycastAll(aimO.x, aimO.y, aimO.z, _v1.x, _v1.y, _v1.z, 80);
    if (mp.active) mp.onPellet(aimO, _v1, h ? RC.t : 60);
    if (h === 1) { const hx = RC.x, hy = RC.y, hz = RC.z; if (RC.veh) damageVehicle(RC.veh, hx, hy, hz, 0.22, 1.45); else carve(hx + _v1.x * 0.1, hy + _v1.y * 0.1, hz + _v1.z * 0.1, 0.25, 1.45, 5, 0.5, _v1.x, _v1.y, _v1.z); burstSparks(2, hx, hy, hz, 2, 3); }
    else if (h === 2) burstDust(RC.x, 0.08, RC.z, 2, 1.2);
  }
  for (let q = 0; q < 6; q++) spawnFx(0, muzzle.x, muzzle.y, muzzle.z, aimD.x * 8 + rnd(2), aimD.y * 8 + rnd(2), aimD.z * 8 + rnd(2), 0.09 + Math.random() * 0.08, 0.12);
  if (mp.active) mp.sendFx('shot', muzzle.x, muzzle.y, muzzle.z);
  dynLight.color.setRGB(1, 0.75, 0.4); dynLight.position.copy(muzzle); dynLight.intensity = 45;
  kick = 1; shake = Math.min(1, shake + 0.35);
  sNoise(0.3, 3600, 300, 0.75); sTone(170, 40, 0.2, 0.7, 'square');
}
function fireLaser(dt) {
  computeAim();
  const h = raycastAll(aimO.x, aimO.y, aimO.z, aimD.x, aimD.y, aimD.z, 48);
  let len = 48;
  if (h) {
    len = RC.t;
    const hx = RC.x, hy = RC.y, hz = RC.z;
    if (h === 1) {
      const id = RC.id;
      if (RC.veh) damageVehicle(RC.veh, hx, hy, hz, 0.2, 8);
      else {
        if (Math.random() < 0.05) ignite(id);
        carve(hx + aimD.x * 0.08, hy + aimD.y * 0.08, hz + aimD.z * 0.08, 0.19, 8, 2.2, 0.22, -aimD.x, -aimD.y, -aimD.z);
      }
    }
    if (Math.random() < 0.7) burstSparks(4, hx - aimD.x * 0.05, hy - aimD.y * 0.05, hz - aimD.z * 0.05, 1, 3.5);
    dynLight.color.setRGB(0.35, 0.75, 1); dynLight.position.set(hx - aimD.x * 0.3, hy - aimD.y * 0.3 + 0.05, hz - aimD.z * 0.3); dynLight.intensity = 16 + Math.random() * 8;
  }
  if (mp.active) mp.onBeam(aimO, aimD, len, 'laser', 42 * dt, 0.35);
  _v1.copy(aimO).addScaledVector(aimD, len);
  beam.position.copy(muzzle).add(_v1).multiplyScalar(0.5);
  beam.lookAt(_v1);
  const th = 0.028 + Math.random() * 0.014;
  beam.scale.set(th, th, muzzle.distanceTo(_v1));
  beam.visible = true;
}
function fireFlame(dt) {
  computeAim();
  if (mp.active) mp.onBeam(aimO, aimD, 6.5, 'flame', 32 * dt, 0.8);
  flameAcc += dt; igniteAcc += dt;
  while (flameAcc > 0.02) {
    flameAcc -= 0.02;
    spawnFx(5, muzzle.x + aimD.x * 0.25, muzzle.y + aimD.y * 0.25, muzzle.z + aimD.z * 0.25, aimD.x * 14 + rnd(1.3) + player.vx, aimD.y * 14 + rnd(1.3), aimD.z * 14 + rnd(1.3) + player.vz, 0.42 + Math.random() * 0.2, 0.2 + Math.random() * 0.16);
  }
  if (igniteAcc > 0.07) {
    igniteAcc = 0;
    for (let q = 0; q < 3; q++) {
      _v1.copy(aimD).addScaledVector(aimR, rnd(0.1)).addScaledVector(aimU, rnd(0.1)).normalize();
      if (raycast(aimO.x, aimO.y, aimO.z, _v1.x, _v1.y, _v1.z, 6.5) === 1) {
        const hx = RC.x - _v1.x * 0.02, hy = RC.y - _v1.y * 0.02, hz = RC.z - _v1.z * 0.02;
        ignite(RC.id);
        for (let t = 0; t < 4; t++) igniteAt(hx + rnd(0.45) + _v1.x * 0.15, hy + rnd(0.45) + _v1.y * 0.15, hz + rnd(0.45) + _v1.z * 0.15);
      }
    }
  }
  dynLight.color.setRGB(1, 0.5, 0.15); dynLight.position.copy(muzzle).addScaledVector(aimD, 2.2); dynLight.intensity = 7 + Math.random() * 5;
}
function throwProjectile(type) {
  computeAim();
  const mesh = new THREE.Group();
  if (type === 'grenade') { box(mesh, 0.15, 0.18, 0.15, 0x3f6a34, 0, 0, 0); box(mesh, 0.06, 0.06, 0.06, 0, 0, 0.11, 0, [6, 0.6, 0.3]); }
  else { box(mesh, 0.1, 0.1, 0.42, 0xdfe3e8, 0, 0, 0); box(mesh, 0.1, 0.1, 0.1, 0xc23a2a, 0, 0, -0.25); box(mesh, 0.07, 0.07, 0.07, 0, 0, 0, 0.24, [8, 4, 1]); }
  mesh.position.copy(muzzle); scene.add(mesh);
  const p = { type, mesh, pos: muzzle.clone(), vel: new THREE.Vector3(), life: type === 'grenade' ? 2.1 : 4, trail: 0 };
  if (type === 'grenade') { p.vel.copy(aimD).multiplyScalar(17); p.vel.y += 3; p.vel.x += player.vx * 0.5; p.vel.z += player.vz * 0.5; sNoise(0.12, 800, 300, 0.15); }
  else { p.vel.copy(aimD).multiplyScalar(44); mesh.lookAt(_v1.copy(muzzle).add(aimD)); kick = 1; shake += 0.25; sNoise(0.5, 1800, 200, 0.5); sTone(240, 70, 0.35, 0.3, 'sawtooth'); }
  projectiles.push(p);
  if (mp.active) mp.onThrow(type, p.pos.x, p.pos.y, p.pos.z, p.vel.x, p.vel.y, p.vel.z);
}
// A projectile thrown by another player: flies the same way but only the owner's explosion event detonates it.
function spawnRemoteProjectile(type, x, y, z, vx, vy, vz) {
  const mesh = new THREE.Group();
  if (type === 'grenade') { box(mesh, 0.15, 0.18, 0.15, 0x3f6a34, 0, 0, 0); box(mesh, 0.06, 0.06, 0.06, 0, 0, 0.11, 0, [6, 0.6, 0.3]); }
  else { box(mesh, 0.1, 0.1, 0.42, 0xdfe3e8, 0, 0, 0); box(mesh, 0.1, 0.1, 0.1, 0xc23a2a, 0, 0, -0.25); box(mesh, 0.07, 0.07, 0.07, 0, 0, 0, 0.24, [8, 4, 1]); }
  mesh.position.set(x, y, z); scene.add(mesh);
  const p = { type, mesh, pos: new THREE.Vector3(x, y, z), vel: new THREE.Vector3(vx, vy, vz), life: type === 'grenade' ? 2.3 : 4.2, trail: 0, remote: true };
  if (type !== 'grenade') mesh.lookAt(_v1.set(x + vx, y + vy, z + vz));
  projectiles.push(p);
  if (type !== 'grenade') sNoise(0.5, 1800, 200, 0.5 / (1 + Math.hypot(player.x - x, player.z - z) * 0.1));
}
function removeProjectile(n) {
  const p = projectiles[n]; scene.remove(p.mesh);
  p.mesh.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  projectiles.splice(n, 1);
}
function updateProjectiles(dt) {
  for (let n = projectiles.length - 1; n >= 0; n--) {
    const p = projectiles[n];
    p.life -= dt;
    const sp = p.vel.length(), step = sp * dt;
    _v2.copy(p.vel).divideScalar(sp || 1);
    let boom = p.life <= 0;
    if (p.type === 'grenade') {
      p.vel.y -= GRAV * dt;
      if (step > 1e-5 && raycastAll(p.pos.x, p.pos.y, p.pos.z, _v2.x, _v2.y, _v2.z, step + 0.1)) {
        const d = p.vel.x * RC.nx + p.vel.y * RC.ny + p.vel.z * RC.nz;
        p.pos.set(RC.x + RC.nx * 0.1, Math.max(0.1, RC.y + RC.ny * 0.1), RC.z + RC.nz * 0.1);
        if (d < 0) { p.vel.x -= 2 * d * RC.nx; p.vel.y -= 2 * d * RC.ny; p.vel.z -= 2 * d * RC.nz; p.vel.multiplyScalar(0.45); if (sp > 3) sTone(500, 260, 0.05, 0.12, 'square'); }
      } else p.pos.addScaledVector(p.vel, dt);
      p.mesh.rotation.x += dt * 9; p.mesh.rotation.z += dt * 6;
      p.mesh.children[1].visible = ((p.life * 8) | 0) % 2 === 0;
    } else {
      if (raycastAll(p.pos.x, p.pos.y, p.pos.z, _v2.x, _v2.y, _v2.z, step + 0.2)) { p.pos.set(RC.x - _v2.x * 0.15, RC.y - _v2.y * 0.15, RC.z - _v2.z * 0.15); boom = true; }
      else p.pos.addScaledVector(p.vel, dt);
      spawnFx(0, p.pos.x - _v2.x * 0.3, p.pos.y - _v2.y * 0.3, p.pos.z - _v2.z * 0.3, rnd(0.6), rnd(0.6), rnd(0.6), 0.25, 0.2);
      spawnFx(1, p.pos.x - _v2.x * 0.5, p.pos.y - _v2.y * 0.5, p.pos.z - _v2.z * 0.5, rnd(0.4), 0.4, rnd(0.4), 0.9, 0.22);
    }
    if (!boom && !p.remote && mp.active && mp.projectileHit(p.pos.x, p.pos.y, p.pos.z)) boom = true;
    p.mesh.position.copy(p.pos);
    if (boom) { if (!p.remote) explode(p.pos.x, Math.max(0.15, p.pos.y), p.pos.z, p.type === 'grenade' ? 2.3 : 2.7, p.type); removeProjectile(n); }
  }
  if (projectiles.length) shadowDirty = true;
}
function updateHammerAnim(dt, allowSpinAudio) {
  const ha = hammerAnim;
  const p = player;
  const step = Math.min(dt, 0.05);
  ha.time += step;

  // Continuous multi-harmonic Lissajous idle sway (subtle figure-8 & lagging pendulum tilt)
  const t = ha.time;
  ha.swayX = Math.sin(t * 1.25) * 0.72 + Math.sin(t * 0.63 + 1.4) * 0.28;
  ha.swayY = Math.sin(t * 2.5 - 0.35) * 0.68 + Math.cos(t * 1.12 + 0.6) * 0.32;
  ha.swayRoll = Math.sin(t * 1.25 - 0.55) * 0.78 + Math.sin(t * 0.58 + 2.1) * 0.22;
  ha.swayPitch = Math.sin(t * 1.62 + 0.4) * 0.75 + Math.cos(t * 0.85) * 0.25;
  ha.swayYaw = Math.sin(t * 0.94 + 0.9);

  const speed = Math.hypot(p.vx, p.vz);
  const hammerActive = curW === 0 && !riding;
  const idleTarget = hammerActive && p.ground && swingT <= 0 && !held
    ? clamp(1 - speed / 2.2, 0, 1)
    : 0;
  const lerpK = (rate) => 1 - Math.exp(-rate * step);
  ha.idleWeight += (idleTarget - ha.idleWeight) * lerpK(6.5);

  // Look-turn & strafe inertia for responsive first-person heft
  if (!ha.poseInit) {
    ha.lastYaw = p.yaw;
    ha.lastPitch = p.pitch;
    ha.poseInit = true;
  }
  const dyaw = _wrapAngle(p.yaw - ha.lastYaw);
  const dpitch = p.pitch - ha.lastPitch;
  ha.lastYaw = p.yaw;
  ha.lastPitch = p.pitch;
  const invStep = 1 / Math.max(step, 1e-3);
  const targetLookX = running ? clamp(dyaw * invStep * 0.016, -0.055, 0.055) : 0;
  const targetLookY = running ? clamp(dpitch * invStep * 0.014, -0.045, 0.045) : 0;
  ha.lookX += (targetLookX - ha.lookX) * lerpK(11);
  ha.lookY += (targetLookY - ha.lookY) * lerpK(11);

  const strafe = running && !riding
    ? clamp((Math.cos(p.yaw) * p.vx - Math.sin(p.yaw) * p.vz) / 6, -1, 1)
    : 0;
  ha.moveRoll += (strafe * -0.065 - ha.moveRoll) * lerpK(10);

  // Damped spring landing dip
  if (running && !riding && p.justLanded && p.impactSpeed > 2.2) {
    ha.landVel += Math.min(p.impactSpeed, 14) * 0.055;
  }
  ha.landVel += (-ha.landDip * 165 - ha.landVel * 16) * step;
  ha.landDip = clamp(ha.landDip + ha.landVel * step, -0.025, 0.095);

  // Aerial slam poised windup when falling quickly
  const airTarget = hammerActive && running && !p.ground && p.vy < 0 && swingT <= 0
    ? clamp((p.fallSpeed - 3.6) / 5.2, 0, 1)
    : 0;
  ha.airReady += (airTarget - ha.airReady) * lerpK(9);

  // Impact rebound oscillator
  if (ha.impact > 0.001) {
    ha.impactT += step;
    ha.impact *= Math.exp(-11.5 * step);
    if (ha.impact < 0.002) ha.impact = 0;
  }

  // Equip half-spin flourish
  if (ha.equipT > 0 && running) {
    ha.equipT = Math.max(0, ha.equipT - step);
    const e = 1 - ha.equipT / ha.equipDur;
    ha.equipRotX = (1 - _easeOutCubic(e)) * -Math.PI * 0.92;
  } else if (ha.equipT <= 0) {
    ha.equipRotX += (0 - ha.equipRotX) * lerpK(18);
  }

  // Periodic dynamic idle spin flourish (only ticks timer during active gameplay idle)
  const canIdleSpin = hammerActive && running && p.ground && speed < 0.35 && swingT <= 0 && !held && switchT <= 0 && ha.equipT <= 0;
  if (ha.spinActive) {
    // Gracefully abort if the player swings, sprints/walks briskly, jumps, switches tools or enters a vehicle
    if (!hammerActive || swingT > 0 || held || !p.ground || speed > 2.2 || switchT > 0) {
      cancelHammerSpin(2.6);
    } else if (running) {
      ha.spinT += step;
      const u = clamp(ha.spinT / ha.spinDur, 0, 1);
      const dir = ha.spinStyle === 2 ? -1 : 1; // 1 = forward flip (-2π), -1 = reverse backhand flip (+2π)
      ha.spinPose = _smoothstep(0, 0.2, u) * (1 - _smoothstep(0.78, 1, u));

      if (u < 0.16) {
        // Sub-phase A: crisp anticipation dip & wrist windup
        const k = _smoothstep(0, 0.16, u);
        ha.spinRotX = 0.24 * dir * Math.sin(k * Math.PI * 0.5);
        ha.spinRotY = 0;
        ha.spinRotZ = -0.08 * dir * Math.sin(k * Math.PI * 0.5);
        ha.spinLift = -0.038 * Math.sin(k * Math.PI);
        ha.wristFlick = -0.22 * dir * Math.sin(k * Math.PI);
      } else if (u < 0.78) {
        // Sub-phase B: energetic toss & full 360° dynamic spin around center of mass
        if (!ha.spinWhoosh && allowSpinAudio) {
          ha.spinWhoosh = true;
          sNoise(0.18, 420, 1180, 0.034);
        }
        const s = (u - 0.16) / 0.62;
        const q = (s * s * (3 - 2 * s)) * 0.55 + (1 - Math.pow(1 - s, 1.9)) * 0.45;
        const toss = 4 * s * (1 - s); // parabolic apex at s = 0.5
        ha.spinRotX = (0.24 * dir) + (-Math.PI * 2 - 0.40) * dir * q;
        if (ha.spinStyle === 1) {
          // Corkscrew twist: simultaneous 360° handle spin returning cleanly to 0 mod 2π
          const qy = s * s * (3 - 2 * s);
          ha.spinRotY = Math.PI * 2 * qy;
          ha.spinRotZ = Math.sin(s * Math.PI) * 0.24;
        } else {
          // Forward / backhand flip with subtle 3D shimmer tilt so both steel faces catch light
          ha.spinRotY = Math.sin(s * Math.PI * 2) * 0.18 * dir;
          ha.spinRotZ = Math.sin(s * Math.PI) * (ha.spinStyle === 2 ? -0.32 : 0.26);
        }
        ha.spinLift = toss * 0.115;
        ha.wristFlick = Math.exp(-s * 7) * 0.34 * dir;
      } else {
        // Sub-phase C: weighty palm catch & damped spring settle (continuous at c=0 & strictly 0 at c=1)
        if (!ha.spinCatch && allowSpinAudio) {
          ha.spinCatch = true;
          sTone(165, 82, 0.055, 0.038, 'triangle');
        }
        const c = (u - 0.78) / 0.22;
        const dampWave = Math.exp(-4.5 * c) * Math.cos(c * Math.PI * 1.5);
        ha.spinRotX = -0.16 * dir * dampWave;
        ha.spinRotY = 0;
        ha.spinRotZ = 0.075 * dir * Math.sin(c * Math.PI) * Math.exp(-1.5 * c);
        ha.spinLift = -0.036 * Math.sin(c * Math.PI) * Math.exp(-1.8 * c);
        ha.wristFlick = -0.26 * Math.sin(c * Math.PI) * Math.exp(-1.6 * c);
      }

      if (u >= 1) {
        ha.spinActive = false;
        ha.spinPose = 0;
        ha.spinRotX = ha.spinRotY = ha.spinRotZ = ha.spinLift = ha.wristFlick = 0;
      }
    }
  } else {
    const decay = lerpK(16);
    ha.spinPose += (0 - ha.spinPose) * decay;
    ha.spinRotX += (0 - ha.spinRotX) * decay;
    ha.spinRotY += (0 - ha.spinRotY) * decay;
    ha.spinRotZ += (0 - ha.spinRotZ) * decay;
    ha.spinLift += (0 - ha.spinLift) * decay;
    ha.wristFlick += (0 - ha.wristFlick) * decay;
    if (canIdleSpin) {
      ha.idleWait -= step;
      if (ha.idleWait <= 0) startHammerSpin();
    } else if (swingT > 0 || held || speed > 1.2 || !p.ground) {
      ha.idleWait = Math.max(ha.idleWait, 2.6 + Math.random() * 1.2);
    }
  }
}

function updateWeapons(dt) {
  cooldown -= dt; kick *= Math.exp(-9 * dt); switchT = Math.max(0, switchT - dt);
  laserOn = false; flameOn = false; beam.visible = false;
  dynLight.intensity *= Math.exp(-28 * dt);
  vm.visible = !riding && (firstPersonView || cameraClose);
  if (held && switchT <= 0 && !riding) {
    if (curW === 0) {
      if (cooldown <= 0 && swingT <= 0) {
        cooldown = 0.6; swingT = 1e-4; hitPending = true; slamConsumed = false;   // NERF: slower swing (was 0.44s)
        hammerAnim.swingSide = -hammerAnim.swingSide;
        cancelHammerSpin(2.9);
        sNoise(0.14, 500, 1500, 0.07);
      }
    }
    else if (curW === 1) { if (cooldown <= 0) { cooldown = 0.72; fireShotgun(); } }
    else if (curW === 2) { laserOn = true; fireLaser(dt); }
    else if (curW === 3) { flameOn = true; fireFlame(dt); }
    else if (curW === 4) { if (cooldown <= 0) { cooldown = 0.65; kick = 0.7; throwProjectile('grenade'); } }
    else if (curW === 5) { if (cooldown <= 0) { cooldown = 0.95; throwProjectile('rocket'); } }
  }
  if (swingT > 0) {
    swingT += dt;
    if (hitPending && swingT > 0.13) { hitPending = false; hammerHit(); }
    if (swingT > 0.38) swingT = 0;
  }
  // Plunging strike: the hammer is swinging as the player touches down. A swing whose strike frame
  // lands right at touchdown counts as timed. Fall speed and drop height set the force.
  let landSlam = false;
  if (!riding && curW === 0 && !slamConsumed && player.justLanded && (held || swingT > 0) && player.impactSpeed > 5.5) {
    const timed = swingT > 0.09 && swingT < 0.3;
    aerialSlam(player.x, player.y + 0.05, player.z, timed, 0, player.impactSpeed, player.impactHeight);
    landSlam = true;
  }
  if (!riding && !landSlam && player.justLanded && player.impactSpeed > 9 && performance.now() - lastSlamAt > 700) {
    hardLanding(player.impactSpeed, player.impactHeight);
  }
  updateHammerAnim(dt, running);
  if (laserGain) { const t = AC.currentTime; laserGain.gain.setTargetAtTime(laserOn ? 0.1 : 0, t, 0.02); flameGain.gain.setTargetAtTime(flameOn ? 0.5 : 0, t, 0.04); }
  // view model pose: walk bob + recoil, then the shared turn-lag and breathing sway
  updateViewSway(dt);
  const p = player, bobX = Math.sin(p.bob) * 0.012, bobY = Math.abs(Math.cos(p.bob)) * 0.012;
  const sw = vmSway;
  // The tool hangs from the lagging shoulder line, so it swings against the turn while rotating
  // back toward where it was pointing: turn left -> tool drifts right and yaws right, and vice versa.
  const lagYaw = sw.lagYaw * 0.25, lagPitch = sw.lagPitch * 0.2;
  vm.position.set(
    VM_REST.x + bobX + sw.idleX - VM_REST.z * lagYaw,
    VM_REST.y - bobY - switchT * 1.6 + sw.idleY + VM_REST.z * lagPitch,
    VM_REST.z + kick * 0.1
  );
  vm.rotation.set(kick * 0.22 + sw.idlePitch - lagPitch, sw.idleYaw - lagYaw, sw.idleRoll - lagYaw * 0.35);
  if (curW === 0) {
    const ha = hammerAnim;
    const g = models[0];
    // 4-phase weighted swing (windup -> snappy strike -> follow-through -> recovery)
    let swPitch = 0, swYaw = 0, swRoll = 0, swX = 0, swY = 0, swZ = 0;
    if (swingT > 0) {
      const q = clamp(swingT / 0.38, 0, 1);
      // Subtle alternating swing angle (stays natural in the right hand)
      const side = ha.swingSide > 0 ? 1 : -0.32;
      if (q < 0.23) {
        const k = _easeOutCubic(q / 0.23);
        swPitch = 0.62 * k;
        swYaw = -0.22 * side * k;
        swRoll = -0.34 * side * k;
        swX = 0.055 * side * k;
        swY = 0.105 * k;
        swZ = 0.075 * k;
      } else if (q < 0.39) {
        const k = Math.pow((q - 0.23) / 0.16, 1.85);
        swPitch = 0.62 + (-1.36 - 0.62) * k;
        swYaw = (-0.22 + (0.38 + 0.22) * k) * side;
        swRoll = (-0.34 + (0.68 + 0.34) * k) * side;
        swX = (0.055 + (-0.155 - 0.055) * k) * side;
        swY = 0.105 + (-0.015 - 0.105) * k;
        swZ = 0.075 + (-0.29 - 0.075) * k;
      } else if (q < 0.56) {
        const k = _smoothstep(0.39, 0.56, q);
        swPitch = -1.36 + (-1.48 + 1.36) * k;
        swYaw = (0.38 + 0.04 * k) * side;
        swRoll = (0.68 + 0.05 * k) * side;
        swX = (-0.155 - 0.02 * k) * side;
        swY = -0.015 - 0.025 * k;
        swZ = -0.29 + 0.035 * k;
      } else {
        const k = _easeOutCubic((q - 0.56) / 0.44);
        const heft = Math.sin(k * Math.PI);
        swPitch = -1.48 * (1 - k) + heft * 0.07;
        swYaw = 0.42 * side * (1 - k);
        swRoll = 0.73 * side * (1 - k);
        swX = -0.175 * side * (1 - k);
        swY = -0.04 * (1 - k) + heft * 0.042;
        swZ = -0.255 * (1 - k);
      }
    }

    // Impact rebound bounce & subtle steel vibration when striking solid material
    const bounce = ha.impact * Math.cos(ha.impactT * 26);
    const buzz = ha.impact * Math.sin(ha.impactT * 68) * 0.007;

    // Subtle organic idle sway (attenuated gently during active spins or swings)
    const idleW = ha.idleWeight * (1 - ha.spinPose * 0.72);
    const idX = ha.swayX * 0.011 * idleW;
    const idY = ha.swayY * 0.0085 * idleW;
    const idPitch = ha.swayPitch * 0.032 * idleW;
    const idYaw = ha.swayYaw * 0.028 * idleW;
    const idRoll = ha.swayRoll * 0.042 * idleW;

    // Slight framing lift during idle spin flourish + aerial slam ready poise
    const sp = ha.spinPose;
    const air = ha.airReady;
    const airShake = air > 0.65 ? Math.sin(ha.time * 42) * 0.004 * (air - 0.65) : 0;
    const airBob = !p.ground ? clamp(p.vy * 0.004, -0.028, 0.028) : 0;

    g.rotation.set(
      -0.25 + idPitch + swPitch + bounce * 0.34 + ha.lookY * 1.15 - ha.landDip * 1.35 + air * 0.58 + sp * 0.14,
      0.15 + idYaw + swYaw - ha.lookX * 1.1 - sp * 0.08,
      -0.25 + idRoll + swRoll + ha.moveRoll + ha.lookX * 1.5 + sp * 0.14 - air * 0.12
    );
    g.position.set(
      idX + swX - ha.lookX * 0.42 - sp * 0.048 + buzz + airShake,
      -0.12 + idY + swY + bounce * 0.038 - ha.lookY * 0.35 - ha.landDip + airBob + air * 0.11 + sp * 0.046,
      -0.1 + swZ + bounce * 0.055 + air * 0.04 - sp * 0.02
    );

    // Center-of-mass pivot handles dynamic 360° idle spin & equip draw twist
    hammerPivot.position.set(0, HAMMER_PIVOT_Y + ha.spinLift, 0);
    hammerPivot.rotation.set(ha.spinRotX + ha.equipRotX, ha.spinRotY, ha.spinRotZ);
  } else {
    hammerPivot.position.set(0, HAMMER_PIVOT_Y, 0);
    hammerPivot.rotation.set(0, 0, 0);
    // Held tools get their own slow drift, layered under the shared sway so each has a slightly
    // different gait. Their built-in pose is captured once and offset from every frame after.
    const g = models[curW], ud = g.userData;
    if (!ud.base) ud.base = { x: g.position.x, y: g.position.y, z: g.position.z, rx: g.rotation.x, ry: g.rotation.y, rz: g.rotation.z };
    const t = vmSway.time + curW * 1.7, k = 0.6 + curW * 0.08;
    g.position.set(ud.base.x + Math.sin(t * 0.9) * 0.004 * k, ud.base.y + Math.sin(t * 1.6 + 0.8) * 0.003 * k, ud.base.z);
    g.rotation.set(ud.base.rx + Math.sin(t * 1.6 + 0.8) * 0.008 * k, ud.base.ry + Math.sin(t * 0.9) * 0.01 * k, ud.base.rz + Math.sin(t * 1.25 - 0.5) * 0.012 * k);
  }
  if (curW === 2 && laserOn) vm.position.x += rnd(0.003);
  if (curW === 3 && flameOn) vm.position.z += rnd(0.006);
}

/* ============================== GUI (pixel textures) ============================== */
const THEMES = {
  stone: { out: [12, 13, 18], hi: [124, 134, 152], lo: [28, 31, 40], mid: [60, 66, 80], bg: [38, 42, 53], seed: 1 },
  slot: { out: [12, 13, 18], hi: [26, 28, 36], lo: [112, 120, 138], mid: [30, 33, 42], bg: [50, 55, 67], seed: 2 },
  on: { out: [42, 24, 4], hi: [255, 228, 116], lo: [178, 116, 24], mid: [128, 90, 26], bg: [88, 70, 42], seed: 3 },
  go: { out: [8, 26, 10], hi: [158, 234, 116], lo: [34, 92, 36], mid: [62, 152, 58], bg: [50, 124, 50], seed: 4 }
};
function paintPanel(c, T) {
  const w = c.width, h = c.height, g = c.getContext('2d'), im = g.createImageData(w, h), d = im.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const e = Math.min(x, y, w - 1 - x, h - 1 - y), o = (x + y * w) * 4;
    let col, f = 1, a = 255;
    if (e === 0) { col = T.out; if ((x === 0 || x === w - 1) && (y === 0 || y === h - 1)) a = 0; }
    else if (e === 1) col = (y === 1 || x === 1) ? T.hi : T.lo;
    else if (e === 2) col = T.mid;
    else { col = T.bg; const n = hash3(x, y, T.seed); f = 0.84 + 0.3 * n; if (n > 0.92) f = 0.68; else if (n < 0.06) f = 1.28; }
    d[o] = col[0] * f; d[o + 1] = col[1] * f; d[o + 2] = col[2] * f; d[o + 3] = a;
  }
  g.putImageData(im, 0, 0);
}
function skin(el, theme) {
  const c = document.createElement('canvas'); c.className = 'px-bg'; el.prepend(c); el._theme = theme;
  el._draw = () => { c.width = Math.max(6, Math.round(el.offsetWidth / 3)); c.height = Math.max(6, Math.round(el.offsetHeight / 3)); paintPanel(c, THEMES[el._theme]); };
  if (window.ResizeObserver) new ResizeObserver(el._draw).observe(el);
  el._draw();
}
const hotbar = document.getElementById('hotbar'), slots = [];
const iconArt = WEAPONS.map((w, n) => { const c = canvasOf(ICON_PX, ICON_PX); paintIcon(n, c.getContext('2d')); return c; });
for (let n = 0; n < SLOT_COUNT; n++) {
  const s = document.createElement('div'); s.className = 'slot px';
  const k = document.createElement('span'); k.className = 'key'; k.textContent = String(n + 1);
  const ic = canvasOf(ICON_PX, ICON_PX); ic.className = 'icon';
  s.append(k, ic); hotbar.appendChild(s); slots.push(s); s._icon = ic;
  skin(s, 'slot');
}
// Slots follow the loadout: empty ones are hidden, filled ones show their tool and keep their key number.
function refreshHotbar() {
  slots.forEach((s, n) => {
    const id = loadout[n];
    s.style.display = id == null ? 'none' : '';
    if (id == null) return;
    const g = s._icon.getContext('2d');
    g.clearRect(0, 0, ICON_PX, ICON_PX); g.drawImage(iconArt[id], 0, 0);
  });
  updateHotbar();
}
function applyLoadout(next) {
  loadout = normalizeLoadout(next);
  try { localStorage.setItem(LOADOUT_KEY, JSON.stringify(loadout)); } catch (e) { /* storage unavailable */ }
  if (!loadout.includes(curW)) setWeapon(firstLoadoutWeapon()); else refreshHotbar();
}
function cycleWeapon(dir) {
  const filled = loadout.map((id, i) => (id == null ? -1 : i)).filter((i) => i >= 0);
  if (filled.length < 2) return;
  const at = Math.max(0, filled.indexOf(loadoutSlotOf(curW)));
  setWeapon(loadout[filled[(at + dir + filled.length) % filled.length]]);
}
for (const id of ['stats', 'info', 'wname', 'card']) skin(document.getElementById(id), 'stone');
skin(document.getElementById('play'), 'go');
skin(document.getElementById('fs'), 'slot');
{
  const g = document.getElementById('cross').getContext('2d');
  const put = (x, y, c) => { g.fillStyle = c; g.fillRect(x, y, 1, 1); };
  for (const [x, y] of [[5, 0], [5, 1], [5, 2], [5, 8], [5, 9], [5, 10], [0, 5], [1, 5], [2, 5], [8, 5], [9, 5], [10, 5], [5, 5]]) {
    for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (x + a >= 0 && x + a < 11 && y + b >= 0 && y + b < 11) put(x + a, y + b, 'rgba(10,10,14,.75)');
  }
  for (const [x, y] of [[5, 0], [5, 1], [5, 2], [5, 8], [5, 9], [5, 10], [0, 5], [1, 5], [2, 5], [8, 5], [9, 5], [10, 5], [5, 5]]) put(x, y, '#f4f6fa');
}
const wnameEl = document.getElementById('wname');
function updateHotbar() {
  slots.forEach((s, n) => { const on = loadout[n] === curW; s.classList.toggle('on', on); const th = on ? 'on' : 'slot'; if (s._theme !== th) { s._theme = th; s._draw(); } });
  wnameEl.querySelector('span').textContent = WEAPONS[curW].name; wnameEl._draw();
}
const scoreEl = document.getElementById('score'), pctEl = document.getElementById('pct'), barEl = document.getElementById('barfill'), fpsEl = document.getElementById('fps'), viewModeEl = document.getElementById('viewmode');
const slamHudEl = document.getElementById('slamHud'), slamTierEl = document.getElementById('slamTier'), slamFillEl = document.getElementById('slamfill'), slamHelpEl = document.getElementById('slamHelp');
const slamNoticeEl = document.getElementById('slamNotice'), slamNoticeTitleEl = document.getElementById('slamNoticeTitle'), slamNoticeCopyEl = document.getElementById('slamNoticeCopy');
let slamNoticeTimer = 0;
function announceSlam(info, timed, speed, height, radius, intensity) {
  slamNoticeEl.classList.remove('hidden');
  slamNoticeEl.classList.toggle('perfect', timed);
  slamNoticeEl.dataset.tier = String(info.tier);
  // restart the entrance animation for back-to-back slams
  slamNoticeEl.style.animation = 'none'; void slamNoticeEl.offsetWidth; slamNoticeEl.style.animation = '';
  slamNoticeTitleEl.textContent = timed ? `PERFECT ${info.name}` : info.name;
  slamNoticeCopyEl.textContent = `${speed.toFixed(1)} m/s · ${height.toFixed(1)} m DROP · ${radius.toFixed(1)} m CRATER · IMPACT ${Math.round(intensity * 100)}`;
  clearTimeout(slamNoticeTimer);
  slamNoticeTimer = setTimeout(() => slamNoticeEl.classList.add('hidden'), 1200 + info.tier * 350);
}
function updateSlamHud() {
  const aerial = running && !riding && !player.ground && player.fallSpeed > 4.5;
  slamHudEl.classList.toggle('hidden', !aerial);
  if (!aerial) return;
  // Live preview of the force a strike would have if it landed right now.
  const I = slamIntensity(player.fallSpeed, player.fallHeight);
  const info = slamTier(I);
  slamHudEl.classList.toggle('perfect', info.tier >= 2);
  slamHudEl.dataset.tier = String(info.tier);
  slamTierEl.textContent = info.name;
  slamFillEl.style.width = `${Math.min(100, I / 1.6 * 100).toFixed(0)}%`;
  slamHelpEl.textContent = curW !== 0
    ? (loadoutSlotOf(0) >= 0 ? `EQUIP THE SLEDGEHAMMER [${loadoutSlotOf(0) + 1}] TO SLAM` : 'PACK THE SLEDGEHAMMER IN INVENTORY TO SLAM')
    : info.tier >= 3
      ? 'CLICK JUST BEFORE LANDING FOR DEVASTATION'
      : info.tier >= 1
        ? 'FALL FURTHER FOR A BIGGER IMPACT. CLICK TO SLAM'
        : 'CLICK TO HIT AND RELEASE A SHOCKWAVE';
}
const overlay = document.getElementById('overlay'), playBtn = document.getElementById('play'), subEl = document.getElementById('subtitle'), hintEl = document.getElementById('hint');
const vPromptEl = document.getElementById('vprompt'), vLabelEl = document.getElementById('vlabel'), vSubEl = document.getElementById('vsub');
const rideEl = document.getElementById('ride'), vNameEl = document.getElementById('vname'), vSpeedEl = document.getElementById('vspeed'), vBarEl = document.getElementById('vbar'), vDriftEl = document.getElementById('vdrift');
skin(vPromptEl, 'on'); skin(rideEl, 'stone');
const mapRow = document.getElementById('maprow'), mapDescEl = document.getElementById('mapdesc'), mapNameEl = document.getElementById('mapname'), mapsEl = document.getElementById('maps');

/* ============================== inventory ============================== */
const inventory = createInventory({
  models, weapons: WEAPONS, paintIcon, iconPx: ICON_PX, defaultSlots: DEFAULT_LOADOUT(),
  getSlots: () => loadout.slice(),
  setSlots: applyLoadout,
  getCurrent: () => curW,
  equip: (id) => setWeapon(id),
});

/* ============================== settings menu ============================== */
const hudEl = document.getElementById('hud'), vignetteEl = document.getElementById('vignette');
const settingsBtn = document.getElementById('settingsBtn'), settingsPanel = document.getElementById('settingsPanel');
const settingsCloseBtn = document.getElementById('settingsClose'), settingsBackBtn = document.getElementById('settingsBack'), settingsResetBtn = document.getElementById('settingsReset');
const settingControls = {
  fov: document.getElementById('fovRange'),
  sensitivity: document.getElementById('sensitivityRange'),
  cameraDistance: document.getElementById('cameraDistanceRange'),
  cameraView: document.getElementById('cameraViewSelect'),
  invertY: document.getElementById('invertYToggle'),
  autoResolution: document.getElementById('autoResolutionToggle'),
  renderScale: document.getElementById('renderScaleRange'),
  msaa: document.getElementById('msaaSelect'),
  renderDistance: document.getElementById('renderDistanceRange'),
  preset: document.getElementById('graphicsPresetSelect'),
  bloom: document.getElementById('bloomToggle'),
  bloomStrength: document.getElementById('bloomRange'),
  shadows: document.getElementById('shadowSelect'),
  textureQuality: document.getElementById('textureSelect'),
  brightness: document.getElementById('brightnessRange'),
  vignette: document.getElementById('vignetteToggle'),
  hudOpacity: document.getElementById('hudOpacityRange'),
  volume: document.getElementById('volumeRange'),
};
const settingOutputs = {
  fov: document.getElementById('fovValue'),
  sensitivity: document.getElementById('sensitivityValue'),
  cameraDistance: document.getElementById('cameraDistanceValue'),
  renderScale: document.getElementById('renderScaleValue'),
  renderDistance: document.getElementById('renderDistanceValue'),
  bloomStrength: document.getElementById('bloomValue'),
  brightness: document.getElementById('brightnessValue'),
  hudOpacity: document.getElementById('hudOpacityValue'),
  volume: document.getElementById('volumeValue'),
};
let settingsOpen = false;
skin(settingsBtn, 'slot'); skin(settingsPanel, 'stone'); skin(settingsResetBtn, 'slot'); skin(settingsBackBtn, 'go');

function syncSettingsUI() {
  settingControls.fov.value = settings.fov;
  settingControls.sensitivity.value = Math.round(settings.sensitivity * 100);
  settingControls.cameraDistance.value = Math.round(settings.cameraDistance * 100);
  settingControls.cameraView.value = settings.cameraView;
  settingControls.invertY.checked = settings.invertY;
  settingControls.autoResolution.checked = settings.autoResolution;
  settingControls.renderScale.value = Math.round(settings.renderScale * 100);
  settingControls.msaa.value = String(settings.msaa);
  settingControls.renderDistance.value = settings.renderDistance;
  settingControls.preset.value = settings.graphicsPreset;
  settingControls.bloom.checked = settings.bloom;
  settingControls.bloomStrength.value = Math.round(settings.bloomStrength * 100);
  settingControls.shadows.value = settings.shadows;
  settingControls.textureQuality.value = settings.textureQuality;
  settingControls.brightness.value = Math.round(settings.brightness * 100);
  settingControls.vignette.checked = settings.vignette;
  settingControls.hudOpacity.value = Math.round(settings.hudOpacity * 100);
  settingControls.volume.value = Math.round(settings.volume * 100);

  settingOutputs.fov.textContent = `${Math.round(settings.fov)}°`;
  settingOutputs.sensitivity.textContent = `${Math.round(settings.sensitivity * 100)}%`;
  settingOutputs.cameraDistance.textContent = `${settings.cameraDistance.toFixed(2)}m`;
  settingOutputs.renderScale.textContent = settings.autoResolution ? `${Math.round(settings.renderScale * 100)}% AUTO` : `${Math.round(settings.renderScale * 100)}%`;
  settingOutputs.renderDistance.textContent = `${Math.round(settings.renderDistance)}m`;
  settingOutputs.bloomStrength.textContent = `${Math.round(settings.bloomStrength * 100)}%`;
  settingOutputs.brightness.textContent = `${Math.round(settings.brightness * 100)}%`;
  settingOutputs.hudOpacity.textContent = `${Math.round(settings.hudOpacity * 100)}%`;
  settingOutputs.volume.textContent = `${Math.round(settings.volume * 100)}%`;
  settingControls.renderScale.disabled = settings.autoResolution;
  settingControls.bloomStrength.disabled = !settings.bloom;
  settingsBtn.setAttribute('aria-expanded', String(settingsOpen));
}
function applyShadowSettings() {
  const enabled = settings.shadows !== 'off';
  if (renderer.shadowMap.enabled !== enabled) {
    renderer.shadowMap.enabled = enabled;
    scene.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
    });
  }
  sun.castShadow = enabled;
  const size = settings.shadows === 'low' || autoLevel >= 3 ? 1024 : 2048;
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  shadowDirty = true;
}
function applySettings(save = true) {
  settings = normalizeSettings(settings);
  // A settings change is the user's word: drop any automatic effect shedding and start from their values.
  autoLevel = 0; restoreSecs = 0;
  camera.fov = settings.fov;
  camera.updateProjectionMatrix();
  scene.fog.near = Math.max(20, settings.renderDistance * 0.12);
  scene.fog.far = settings.renderDistance;
  renderer.toneMappingExposure = settings.brightness;
  bloom.enabled = settings.bloom;
  bloom.strength = settings.bloomStrength;
  applyShadowSettings();
  const anisotropy = textureAnisotropy();
  for (const t of [groundTex, cityGroundTex, portGroundTex]) {
    if (t.anisotropy !== anisotropy) { t.anisotropy = anisotropy; t.needsUpdate = true; }
  }
  vignetteEl.style.display = settings.vignette ? '' : 'none';
  hudEl.style.opacity = String(settings.hudOpacity);
  if (master) master.gain.value = settings.volume;
  const desiredFirstPerson = settings.cameraView === 'first';
  if (desiredFirstPerson !== firstPersonView) setView(settings.cameraView);
  else if (!riding) viewModeEl.textContent = firstPersonView ? 'FIRST PERSON [V]' : 'THIRD PERSON [V]';
  setResScale(settings.renderScale);
  needResize = true;
  if (save) saveSettings();
  syncSettingsUI();
}
function markGraphicsCustom() {
  if (settings.graphicsPreset !== 'custom') settings.graphicsPreset = 'custom';
}
function applyGraphicsPreset(preset) {
  settings.graphicsPreset = preset;
  if (preset === 'custom') return;
  const presets = {
    performance: { renderScale: 0.65, msaa: 0, renderDistance: 220, bloom: false, bloomStrength: 0.25, shadows: 'off', textureQuality: 'low', brightness: 1 },
    balanced: { renderScale: 1, msaa: 4, renderDistance: 430, bloom: true, bloomStrength: 0.42, shadows: 'high', textureQuality: 'high', brightness: 1 },
    quality: { renderScale: 1.1, msaa: 4, renderDistance: 520, bloom: true, bloomStrength: 0.48, shadows: 'high', textureQuality: 'ultra', brightness: 1.02 },
    ultra: { renderScale: 1.25, msaa: 4, renderDistance: 650, bloom: true, bloomStrength: 0.55, shadows: 'high', textureQuality: 'ultra', brightness: 1.04 },
  };
  Object.assign(settings, presets[preset]);
}
function openSettings() {
  if (settingsOpen) return;
  settingsOpen = true;
  settingsPanel.hidden = false;
  overlay.classList.add('settings-open');
  syncSettingsUI();
  requestAnimationFrame(() => settingsCloseBtn.focus({ preventScroll: true }));
}
function closeSettings(returnFocus = true) {
  if (!settingsOpen) return;
  settingsOpen = false;
  settingsPanel.hidden = true;
  overlay.classList.remove('settings-open');
  settingsBtn.setAttribute('aria-expanded', 'false');
  if (returnFocus) settingsBtn.focus({ preventScroll: true });
}
function bindSettings() {
  settingsBtn.addEventListener('click', (e) => { e.stopPropagation(); openSettings(); });
  settingsPanel.addEventListener('click', (e) => e.stopPropagation());
  settingsCloseBtn.addEventListener('click', (e) => { e.stopPropagation(); closeSettings(); });
  settingsBackBtn.addEventListener('click', (e) => { e.stopPropagation(); closeSettings(); });
  settingsResetBtn.addEventListener('click', (e) => { e.stopPropagation(); settings = normalizeSettings(); applySettings(); });

  settingControls.fov.addEventListener('input', (e) => { settings.fov = Number(e.target.value); applySettings(); });
  settingControls.sensitivity.addEventListener('input', (e) => { settings.sensitivity = Number(e.target.value) / 100; applySettings(); });
  settingControls.cameraDistance.addEventListener('input', (e) => { settings.cameraDistance = Number(e.target.value) / 100; applySettings(); });
  settingControls.cameraView.addEventListener('change', (e) => { settings.cameraView = e.target.value; applySettings(); });
  settingControls.invertY.addEventListener('change', (e) => { settings.invertY = e.target.checked; applySettings(); });

  settingControls.autoResolution.addEventListener('change', (e) => { settings.autoResolution = e.target.checked; applySettings(); });
  settingControls.renderScale.addEventListener('input', (e) => { settings.renderScale = Number(e.target.value) / 100; markGraphicsCustom(); applySettings(); });
  settingControls.msaa.addEventListener('change', (e) => { settings.msaa = Number(e.target.value); markGraphicsCustom(); applySettings(); });
  settingControls.renderDistance.addEventListener('input', (e) => { settings.renderDistance = Number(e.target.value); markGraphicsCustom(); applySettings(); });

  settingControls.preset.addEventListener('change', (e) => { applyGraphicsPreset(e.target.value); applySettings(); });
  settingControls.bloom.addEventListener('change', (e) => { settings.bloom = e.target.checked; markGraphicsCustom(); applySettings(); });
  settingControls.bloomStrength.addEventListener('input', (e) => { settings.bloomStrength = Number(e.target.value) / 100; markGraphicsCustom(); applySettings(); });
  settingControls.shadows.addEventListener('change', (e) => { settings.shadows = e.target.value; markGraphicsCustom(); applySettings(); });
  settingControls.textureQuality.addEventListener('change', (e) => { settings.textureQuality = e.target.value; markGraphicsCustom(); applySettings(); });
  settingControls.brightness.addEventListener('input', (e) => { settings.brightness = Number(e.target.value) / 100; markGraphicsCustom(); applySettings(); });

  settingControls.vignette.addEventListener('change', (e) => { settings.vignette = e.target.checked; applySettings(); });
  settingControls.hudOpacity.addEventListener('input', (e) => { settings.hudOpacity = Number(e.target.value) / 100; applySettings(); });
  settingControls.volume.addEventListener('input', (e) => { settings.volume = Number(e.target.value) / 100; applySettings(); });
}
bindSettings();
applySettings(false);

/* ============================== map picker ============================== */
function drawMapThumb(c, id) {
  const g = c.getContext('2d');
  const px = (x, y, w, h, col) => { g.fillStyle = col; g.fillRect(x, y, w, h); };
  g.clearRect(0, 0, c.width, c.height);
  px(0, 0, 31, 19, '#222c39');
  px(0, 0, 31, 6, '#2c3a4c');
  if (id === 'house') {
    px(0, 14, 31, 5, '#4f8a3a'); px(0, 14, 31, 1, '#63a44a');
    px(9, 6, 14, 1, '#3b414d'); px(11, 4, 10, 1, '#454b58'); px(13, 3, 6, 1, '#454b58');
    px(10, 7, 12, 8, '#a63c2c'); px(10, 7, 12, 1, '#c34c38'); px(10, 9, 1, 6, '#8b3024');
    px(15, 11, 2, 4, '#5b3b23'); px(12, 9, 2, 2, '#cdeeff'); px(18, 9, 2, 2, '#cdeeff');
    px(22, 10, 1, 5, '#5a4028'); px(20, 6, 5, 4, '#4f9a3c'); px(19, 8, 7, 2, '#4f9a3c');
    px(4, 11, 1, 4, '#5a4028'); px(2, 8, 5, 4, '#4f9a3c'); px(1, 10, 7, 2, '#4f9a3c');
    px(12, 2, 1, 1, '#d8402f'); px(24, 4, 1, 1, '#d8402f'); px(27, 1, 1, 1, '#ffd84a');
  } else if (id === 'shed') {
    px(0, 0, 31, 10, '#76a8bc'); px(0, 10, 31, 9, '#64874e');
    px(9, 8, 15, 8, '#b77e55');
    for (let n = 0; n < 6; n++) px(7 + n, 7 - n, 19 - n * 2, 1, '#a65b48');
    px(11, 11, 2, 2, '#a6dfe7'); px(20, 11, 2, 2, '#a6dfe7');
    px(15, 12, 3, 4, '#293c4c'); px(14, 10, 5, 1, '#71896d');
    px(1, 12, 7, 4, '#84c9da'); px(1, 11, 7, 1, '#71896d');
    px(2, 10, 5, 1, '#84c9da'); px(3, 9, 3, 1, '#71896d');
    for (const x of [2, 5, 7]) px(x, 11, 1, 5, '#71896d');
    px(24, 11, 6, 5, '#293c4c'); px(23, 10, 8, 1, '#855446');
    px(0, 16, 31, 3, '#5c814d'); px(13, 16, 8, 3, '#858b8c');
    px(3, 15, 3, 2, '#855446'); px(26, 15, 4, 2, '#855446');
    px(12, 2, 1, 1, '#fff1ca');
  } else if (id === 'city') {
    px(0, 0, 31, 16, '#8fa9b1'); px(0, 12, 31, 4, '#d6bd9c');
    px(0, 7, 10, 9, '#a2583f'); px(0, 6, 11, 1, '#c6b89c');
    px(2, 3, 2, 4, '#a2583f'); px(4, 4, 4, 2, '#b77e55');
    for (const y of [9, 12]) for (const x of [1, 4, 7]) px(x, y, 2, 2, '#84c9da');
    px(11, 2, 9, 14, '#397e89');
    for (const y of [4, 7, 10, 13]) for (const x of [12, 15, 18]) px(x, y, 2, 2, '#a6e2ec');
    px(12, 1, 7, 1, '#293c4c');
    px(21, 9, 10, 7, '#c6b89c'); px(22, 8, 9, 1, '#855446');
    for (const y of [10, 13]) for (const x of [23, 27]) px(x, y, 2, 2, '#84c9da');
    px(19, 11, 5, 1, '#293c4c'); px(20, 10, 4, 1, '#84c9da');
    px(0, 16, 31, 3, '#41454e'); px(0, 16, 6, 1, '#5c814d');
    px(12, 17, 6, 2, '#d17b45'); px(13, 17, 3, 1, '#84c9da');
    px(5, 17, 2, 1, '#f2e09a'); px(25, 17, 2, 1, '#f2e09a');
  } else {
    px(0, 0, 31, 17, '#799aa9');
    px(5, 6, 22, 10, '#397e89');
    for (let n = 0; n < 4; n++) px(4 + n, 5 - n, 24 - n * 2, 1, '#293c4c');
    px(11, 9, 8, 7, '#293c4c'); px(12, 10, 6, 6, '#364f60');
    px(1, 2, 29, 2, '#397e89'); px(2, 4, 2, 12, '#293c4c'); px(27, 4, 2, 12, '#293c4c');
    px(15, 4, 1, 4, '#293c4c'); px(12, 8, 8, 4, '#d17b45');
    px(0, 13, 9, 4, '#397e89'); px(0, 12, 9, 1, '#293c4c');
    px(22, 12, 9, 5, '#d17b45'); px(22, 11, 9, 1, '#293c4c');
    for (const x of [2, 5, 24, 28]) px(x, 13, 1, 4, '#855446');
    px(0, 17, 31, 2, '#22596b'); px(10, 16, 12, 1, '#858b8c');
  }
  g.strokeStyle = 'rgba(10,12,16,.55)'; g.lineWidth = 1; g.strokeRect(0.5, 0.5, c.width - 1, c.height - 1);
}
const mapButtons = MAPS.map((m, n) => {
  const b = document.createElement('button');
  b.type = 'button'; b.className = 'mapbtn px'; b.title = m.name;
  const thumb = document.createElement('canvas'); thumb.className = 'thumb'; thumb.width = 31; thumb.height = 19;
  drawMapThumb(thumb, m.id);
  const lab = document.createElement('span'); lab.textContent = m.name;
  b.append(thumb, lab);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (n !== curMap) { if (mp.active) mp.proposeMap(n); else { curMap = n; resetWorld(true); } }
    updateMapUI();
  });
  skin(b, 'slot'); mapRow.appendChild(b); return b;
});
mapsEl.addEventListener('click', (e) => e.stopPropagation());
function updateMapUI() {
  mapDescEl.textContent = MAPS[curMap].desc;
  mapNameEl.textContent = MAPS[curMap].name;
  mapButtons.forEach((b, n) => {
    b.classList.toggle('on', n === curMap);
    b.setAttribute('aria-pressed', String(n === curMap));
    const th = n === curMap ? 'on' : 'slot';
    if (b._theme !== th) { b._theme = th; b._draw(); }
  });
}
function nextMap() { curMap = (curMap + 1) % MAPS.length; resetWorld(true); updateMapUI(); }

/* ============================== input ============================== */
let running = false, fallback = false, everLocked = false, edgeX = 0, edgeY = 0, lockPending = false, lockTries = 0, lockTimer = 0, mouseQuietUntil = 0;
const HINT_LOCKED = hintEl.innerHTML, EDGE_ZONE = 0.12;
const playLabel = playBtn.querySelector('span'), fsBtn = document.getElementById('fs'), fsLabel = fsBtn.querySelector('span');
const noteEl = document.getElementById('note'), newTabEl = document.getElementById('newtab');
const isLocked = () => document.pointerLockElement === canvas;
function clearInput() { held = false; edgeX = edgeY = 0; for (const k in keys) keys[k] = false; }
function setView(view) {
  firstPersonView = view === 'first';
  viewModeEl.textContent = firstPersonView ? 'FIRST PERSON [V]' : 'THIRD PERSON [V]';
  updateCamera(1);
  updateAvatar(0);
}
// The menu is the only place the mouse is free: while playing it is locked to the centre.
function showOverlay(paused) {
  document.body.classList.remove('playing'); overlay.classList.remove('hidden'); clearInput(); vPromptEl.classList.add('hidden');
  if (paused) { subEl.textContent = 'PAUSED - MOUSE IS FREE'; playLabel.textContent = 'RESUME'; }
}
function hideOverlay() { closeSettings(false); inventory.close(false); document.body.classList.add('playing'); overlay.classList.add('hidden'); canvas.focus(); }
function pause() { if (running) { running = false; showOverlay(true); } }
// Used only where the browser refuses pointer lock (sandboxed embeds): cursor is hidden, the mouse
// looks around without a button held, and resting it on a screen edge keeps the view turning.
function useFallback() {
  if (everLocked || fallback) return;
  fallback = true; running = true; hideOverlay();
  hintEl.innerHTML = 'MOUSE CAPTURE BLOCKED HERE<br>MOVE MOUSE / EDGES TO LOOK<br>ESC OR P FOR MENU';
  newTabEl.href = location.href; noteEl.style.display = 'block';
}
function lockFailed() {
  if (!lockPending || isLocked()) return;
  lockPending = false;
  if (!everLocked) { useFallback(); return; }
  // Chrome refuses to re-lock for about a second after Esc, so keep trying while the click is still fresh.
  if (++lockTries <= 10) { playLabel.textContent = 'LOCKING MOUSE...'; lockTimer = setTimeout(requestLock, 250); }
  else playLabel.textContent = 'CLICK TO RESUME';
}
function requestLock() {
  clearTimeout(lockTimer);
  if (isLocked()) return;
  lockPending = true;
  try {
    const p = canvas.requestPointerLock();
    if (p && p.catch) p.catch(lockFailed);
  } catch (e) { lockFailed(); }
}
function start() {
  if (settingsOpen || inventory.isOpen()) return;
  initAudio();
  lockTries = 0;
  if (fallback) { running = true; hideOverlay(); }
  requestLock();
}
overlay.addEventListener('click', start);
newTabEl.addEventListener('click', (e) => e.stopPropagation());
document.addEventListener('pointerlockchange', () => {
  if (isLocked()) {
    lockPending = false; clearTimeout(lockTimer); mouseQuietUntil = performance.now() + 80;
    everLocked = true; fallback = false; hintEl.innerHTML = HINT_LOCKED; noteEl.style.display = 'none';
    running = true; hideOverlay();
  } else if (!fallback) { running = false; showOverlay(true); }
});
document.addEventListener('pointerlockerror', lockFailed);

const fsOn = () => !!document.fullscreenElement;
function toggleFullscreen() {
  try {
    const p = fsOn() ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    if (p && p.catch) p.catch(() => {});
  } catch (e) {}
}
if (!document.fullscreenEnabled) fsBtn.style.display = 'none';
fsBtn.addEventListener('click', (e) => { e.stopPropagation(); toggleFullscreen(); });
document.addEventListener('fullscreenchange', () => {
  const on = fsOn();
  fsLabel.textContent = on ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
  // In fullscreen, hold the keyboard so Esc opens the menu instead of leaving fullscreen
  // and browser shortcuts (Ctrl+W and friends) cannot interrupt play. Holding Esc still exits.
  const kb = navigator.keyboard;
  if (kb && kb.lock) { if (on) kb.lock().catch(() => {}); else kb.unlock(); }
  needResize = true; mouseQuietUntil = performance.now() + 250;
});
document.addEventListener('mousemove', (e) => {
  if (!running) return;
  const locked = isLocked();
  if (!locked && !fallback) return;
  // Browsers can report one huge bogus delta right after locking or switching to fullscreen.
  if (e.timeStamp < mouseQuietUntil || Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;
  player.yaw -= e.movementX * 0.0022; player.pitch -= e.movementY * 0.0022;
  player.pitch = Math.max(-1.54, Math.min(1.54, player.pitch));
  if (!locked) {
    const nx = e.clientX / window.innerWidth, ny = e.clientY / window.innerHeight;
    edgeX = nx < EDGE_ZONE ? (EDGE_ZONE - nx) / EDGE_ZONE : nx > 1 - EDGE_ZONE ? (1 - EDGE_ZONE - nx) / EDGE_ZONE : 0;
    edgeY = ny < EDGE_ZONE ? (EDGE_ZONE - ny) / EDGE_ZONE : ny > 1 - EDGE_ZONE ? (1 - EDGE_ZONE - ny) / EDGE_ZONE : 0;
  }
});
document.documentElement.addEventListener('mouseleave', () => { edgeX = edgeY = 0; });
canvas.addEventListener('mousedown', (e) => {
  if (!running) return;
  if (e.button === 0) held = true;
  else if (e.button === 2 && curW === 0 && !riding && swingT <= 0 && switchT <= 0 && !hammerAnim.spinActive) startHammerSpin();
});
window.addEventListener('mouseup', (e) => { if (e.button === 0) held = false; });
// Losing focus means keystrokes would land somewhere else, so stop and show the menu.
window.addEventListener('blur', () => { clearInput(); if (!isLocked()) pause(); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
window.addEventListener('wheel', (e) => { if (running) cycleWeapon(e.deltaY > 0 ? 1 : -1); }, { passive: true });
window.addEventListener('keydown', (e) => {
  if (inventory.isOpen()) {
    if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); inventory.close(); }
    return;
  }
  if (settingsOpen) {
    if (e.code === 'Escape' || e.code === 'KeyP') { e.preventDefault(); closeSettings(); }
    return;
  }
  if (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Tab') e.preventDefault();
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.code === 'KeyF') { toggleFullscreen(); return; }
  if (e.code === 'KeyV' && !riding) { setView(firstPersonView ? 'third' : 'first'); return; }
  if (!running) {
    // Enter on a menu button activates that button; only the play button (or no focus) starts the game.
    if (e.code === 'Enter' && !(e.target && e.target.closest && e.target.closest('button') && e.target.id !== 'play')) start();
    return;
  }
  keys[e.code] = true;
  if (e.code.startsWith('Digit')) { const n = +e.code.slice(5) - 1; if (n >= 0 && n < SLOT_COUNT && loadout[n] != null) setWeapon(loadout[n]); }
  if (e.code === 'KeyR') { if (mp.active) mp.proposeRebuild(); else resetWorld(); }
  if (e.code === 'KeyM') { if (mp.active) mp.proposeMap((curMap + 1) % MAPS.length); else nextMap(); }
  if (e.code === 'KeyE') { if (riding) exitVehicle(false); else if (nearVehicle) enterVehicle(nearVehicle); }
  // Esc only reaches the page while the keyboard is held in fullscreen; otherwise the browser
  // releases the mouse itself and pointerlockchange opens the menu.
  if (e.code === 'KeyP' || e.code === 'Escape') { if (isLocked()) document.exitPointerLock(); else pause(); }
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });

function placeAtSpawn() {
  const s = MAPS[curMap].spawn;
  player.x = s.x; player.z = s.z; player.y = 0.01;
  player.vx = player.vy = player.vz = 0;
  player.yaw = s.yaw; player.pitch = 0.06; player.ground = false; player.eye = player.y + 1.55; player.bob = 0;
  player.peakY = player.y; player.fallSpeed = 0; player.fallHeight = 0;
}
function resetWorld(toSpawn) {
  for (const b of bodies) disposeBody(b); bodies.length = 0;
  while (projectiles.length) removeProjectile(0);
  pending.length = 0; fireN = 0; structDirty = false;
  for (const s of shockwaves) { scene.remove(s.mesh); s.mesh.material.dispose(); }
  shockwaves.length = 0; lastSlam = null; slamWaves.length = 0; hitStop = slowMo = quake = fovPunch = 0; wind.reset();
  dState.fill(0); debrisMesh.instanceMatrix.array.fill(0); debrisMesh.instanceMatrix.needsUpdate = true;
  fLife.fill(0); fxMesh.instanceMatrix.array.fill(0);
  for (const d of decals) d.visible = false;
  genWorld();
  resetSign();
  processDirty(1e9);
  tuftX = 1e9;
  const inTown = player.x > OX && player.x < OX + SX * VS && player.z > OZ && player.z < OZ + SZ * VS;
  if (toSpawn || !inTown) placeAtSpawn();
  if (boxHits(player.x, player.y, player.z)) placeAtSpawn();
  while (boxHits(player.x, player.y, player.z)) player.y += 0.2;
  sTone(300, 900, 0.25, 0.25, 'square');
}

/* ============================== main loop ============================== */
function updateTufts() {
  tuftX = player.x; tuftZ = player.z;
  const M = tufts.instanceMatrix.array;
  for (let n = 0; n < TUFT_N; n++) {
    const bx = tuftBase[n * 4], bz = tuftBase[n * 4 + 1];
    const x = bx + Math.round((tuftX - bx) / TUFT_L) * TUFT_L, z = bz + Math.round((tuftZ - bz) / TUFT_L) * TUFT_L;
    let h = tuftBase[n * 4 + 2];
    const i = Math.floor((x - OX) / VS), k = Math.floor((z - OZ) / VS);
    if (i >= 1 && i <= SX - 2 && k >= 1 && k <= SZ - 2 && (grid[idx(i, 1, k)] !== 0 || grid[idx(i, 2, k)] !== 0)) h = 0;
    const a = tuftBase[n * 4 + 3], c = Math.cos(a), s = Math.sin(a), o = n * 16, w = h > 0 ? 1 : 0;
    M[o] = c * w; M[o + 1] = 0; M[o + 2] = -s * w; M[o + 3] = 0; M[o + 4] = 0; M[o + 5] = h; M[o + 6] = 0; M[o + 7] = 0;
    M[o + 8] = s * w; M[o + 9] = 0; M[o + 10] = c * w; M[o + 11] = 0; M[o + 12] = x; M[o + 13] = 0; M[o + 14] = z; M[o + 15] = 1;
  }
  tufts.instanceMatrix.needsUpdate = true;
}
function update(dt) {
  clock += dt;
  if (edgeX || edgeY) {
    player.yaw += edgeX * 2.6 * settings.sensitivity * dt;
    player.pitch = Math.max(-1.54, Math.min(1.54, player.pitch + edgeY * (settings.invertY ? -1 : 1) * 1.5 * settings.sensitivity * dt));
  }
  updateVehicles(dt);
  if (!riding && !mp.ragActive) updatePlayer(dt);
  updateCamera(dt);
  if (!mp.ragActive) updateWeapons(dt);
  else { held = false; laserOn = flameOn = false; beam.visible = false; vm.visible = false; swingT = 0; hitPending = false; }
  updateAvatar(dt);
  updateVehiclePrompt();
  updateProjectiles(dt);
  updateWorld(dt);
}
function updateWorld(dt) {
  for (let n = pending.length - 1; n >= 0; n--) { const p = pending[n]; p.t -= dt; if (p.t <= 0) { pending.splice(n, 1); const was = mp.silent; mp.silent = true; explode(p.x, p.y, p.z, p.r); mp.silent = was; } }
  fireAcc += dt; if (fireAcc > 0.15) { fireAcc = 0; fireTick(0.15); }
  fireFx(dt);
  structT -= dt;
  if (structDirty && structT <= 0) { structDirty = false; structT = 0.15; checkStructure(false); }
  updateBodies(dt);
  updateSign();
  updateDebris(dt);
  updateFx(dt);
  updateShockwaves(dt);
  updateSlamWaves(dt);
  for (const f of flashes) if (f.visible) { f.userData.t -= dt; const q = 1 - f.userData.t / 0.14; if (q >= 1) f.visible = false; else f.scale.setScalar(f.userData.r * (0.35 + 0.65 * q)); }
  for (let n = 0; n < expL.length; n++) if (expT[n] > 0) { expT[n] -= dt; expL[n].intensity = expT[n] > 0 ? 220 * Math.pow(expT[n] / 0.45, 2) : 0; }
  lampL[0].intensity = lampRef[0] >= 0 && grid[lampRef[0]] === LAMP ? 7 : 0;
  lampL[1].intensity = lampRef[1] >= 0 && grid[lampRef[1]] === LAMP ? 7 : 0;
  shake *= Math.exp(-7 * dt);
}

function updateAvatar(dt) {
  if (mp.ragActive) return;
  let groundedY = 0;
  if (player.y > 0.1 && raycast(player.x, player.y + 0.1, player.z, 0, -1, 0, 12)) groundedY = RC.y;
  avatar.update(player, dt, {
    visible: !firstPersonView && !cameraClose,
    groundedY,
    weapon: curW,
    swing: swingT,
    kick,
    firing: held,
    riding,
    running,
    hammer: hammerAnim,
  });
}

let last = performance.now(), fpsAcc = 0, fpsFrames = 0, cpuAcc = 0, hudAcc = 0, skyTime = 0;
let lowSecs = 0, goodSecs = 0, sinceChange = 0, raiseWait = 4, raisedFrom = 0;
function setResScale(s) {
  s = Math.round(Math.max(MIN_SCALE, Math.min(1, s)) * 100) / 100;
  if (s === resScale) return;
  resScale = s; sinceChange = 0; needResize = true;
}
// Called once a second while playing. Lowers the internal resolution when the frame rate sags and
// the script itself is not the bottleneck, and creeps back up once there is headroom again.
// When resolution alone cannot save the frame rate, automatic mode sheds the expensive effects
// one step at a time (bloom, then MSAA, then shadow detail) and hands them back only after a
// long spell of smooth frames. Saved settings are never touched; applySettings() restores them.
function applyAutoLevel() {
  bloom.enabled = autoLevel < 1 && settings.bloom;
  needResize = true;        // resize() picks up the MSAA override
  applyShadowSettings();    // picks up the shadow-map size override
}
function tuneResolution(fps, cpuMs) {
  sinceChange++;
  if (fps < 55) {
    goodSecs = 0; lowSecs++; restoreSecs = 0;
    if (cpuMs >= 0.6 * (1000 / fps)) return;   // script-bound: fewer pixels would not help
    const severe = fps < 30;
    const canDropRes = resScale > MIN_SCALE && (severe || sinceChange >= 1);
    const canShed = settings.autoResolution && autoLevel < 3 && (severe || lowSecs >= 2);
    // Resolution first, then effects, then resolution again: a fullscreen frame is mostly
    // fill-rate, so it should get cheap fast instead of sitting at the user's settings.
    if (canDropRes && (resScale > 0.6 || !canShed)) {
      if (raisedFrom && sinceChange <= 4) raiseWait = Math.min(60, raiseWait * 2);
      raisedFrom = 0; lowSecs = 0;
      setResScale(Math.min(resScale - 0.12, resScale * Math.sqrt(fps / 58)));
    } else if (canShed) {
      lowSecs = 0; autoLevel++; applyAutoLevel();
    }
  } else {
    lowSecs = 0;
    if (fps < 57 || resScale >= 1) goodSecs = 0;
    else if (++goodSecs >= raiseWait) { goodSecs = 0; raisedFrom = resScale; setResScale(resScale + 0.1); }
    if (autoLevel > 0) {
      if (fps < 58) restoreSecs = 0;
      else if (++restoreSecs >= 20) { restoreSecs = 0; autoLevel--; applyAutoLevel(); }
    }
  }
}
const euler = new THREE.Euler(0, 0, 0, 'YXZ');
const windVel = new THREE.Vector3(), _windV = new THREE.Vector3();
let lastIdleFrame = 0, lastShadowAt = -1e9;
function frame(now) {
  requestAnimationFrame(frame);
  // With the menu up there is nothing to simulate, so the backdrop renders at 30 fps, which keeps
  // the GPU cool and the menu itself responsive on weaker machines.
  if (!running && now - lastIdleFrame < 1000 / 30) return;
  lastIdleFrame = now;
  const t0 = performance.now();
  if (needResize) { needResize = false; resize(); }
  const rawDt = (now - last) / 1000; last = now;
  const dt = Math.min(0.05, Math.max(0.001, rawDt));
  if (mp.active) mp.frame(dt, running);
  if (running) {
    // Heavy slams freeze the world for a few frames (hit-stop), then ease back from slow motion.
    let simDt = dt;
    if (hitStop > 0) { hitStop -= dt; simDt = dt * 0.03; }
    else if (slowMo > 0) { slowMo -= dt; const k = 1 - Math.max(0, slowMo) / slowMoMax; simDt = dt * (0.3 + 0.7 * k * k); }
    update(Math.max(0.001, simDt));
  }
  else {
    updateCamera(dt); updateHammerAnim(dt, false); updateViewSway(dt); updateAvatar(dt);
    // In a multiplayer room the world keeps running behind the menu.
    if (mp.active) { updateVehicles(dt); updateProjectiles(dt); updateWorld(dt); }
  }
  processDirty(running ? 5 : 12);

  // Speed effects: wind streaks, speed lines, wind audio, FOV stretch and buffeting.
  let windTarget = 0;
  if (running) {
    if (riding) {
      const sp = riding.speed;
      camera.getWorldDirection(_windV);
      windVel.set(_windV.x * sp, 0, _windV.z * sp);
      windTarget = Math.min(1, Math.max(0, (Math.abs(sp) - 6) / 12)) * 0.7;
    } else {
      windVel.set(player.vx, player.vy, player.vz);
      const sp = windVel.length();
      const t = Math.min(1, Math.max(0, (sp - 9) / 21));
      windTarget = t * t * (3 - 2 * t);
    }
  }
  const wi = wind.update(dt, windVel, windTarget);
  fovBoost += (wi * 15 - fovBoost) * Math.min(1, 5 * dt);
  fovPunch *= Math.exp(-6 * dt);
  quake *= Math.exp(-2.4 * dt);
  const fovNow = settings.fov + fovBoost + fovPunch;
  if (Math.abs(camera.fov - fovNow) > 0.02) { camera.fov = fovNow; camera.updateProjectionMatrix(); }
  const sh = shake + quake * 0.55 + wi * wi * 0.4;

  euler.set(player.pitch + rnd(sh * 0.012), player.yaw + rnd(sh * 0.012), rnd(sh * 0.01));
  camera.quaternion.setFromEuler(euler);
  if (!riding) { camera.position.x += rnd(sh * 0.03); camera.position.y += rnd(sh * 0.03); }
  skyTime += dt;
  sky.position.copy(camera.position);
  ground.position.set(Math.round(player.x / TILE) * TILE, 0, Math.round(player.z / TILE) * TILE);
  if (Math.abs(player.x - tuftX) > 3 || Math.abs(player.z - tuftZ) > 3) updateTufts();
  updateClouds(player.x, player.z, skyTime);
  // Shadow maps re-render on demand; during play they are capped near 22 Hz so a steady stream of
  // destruction cannot turn every single frame into a second full scene pass.
  if (shadowDirty && (!running || now - lastShadowAt > 45)) {
    renderer.shadowMap.needsUpdate = true; shadowDirty = false; lastShadowAt = now;
  }
  composer.render();
  cpuAcc += performance.now() - t0;

  fpsAcc += rawDt; fpsFrames++; hudAcc += rawDt;
  rideEl.classList.toggle('hidden', !riding);
  updateSlamHud();
  if (riding) {
    const kmh = Math.round(Math.abs(riding.speed) * 3.6);
    vSpeedEl.textContent = kmh + ' KM/H';
    vBarEl.style.width = Math.min(100, kmh / (vehSpec(riding).maxSpeed * 3.6) * 100) + '%';
    const slip = Math.round(Math.atan2(Math.abs(riding.lateral), Math.abs(riding.speed) + 0.4) * 180 / Math.PI);
    vDriftEl.textContent = `${slip}°`;
  }
  if (hudAcc > 0.25) {
    hudAcc = 0;
    scoreEl.textContent = '$' + Math.round(score).toLocaleString('en-US');
    const pct = Math.max(0, Math.min(100, (1 - solidCount / initialCount) * 100));
    pctEl.textContent = pct.toFixed(pct < 10 ? 1 : 0) + '%'; barEl.style.width = pct + '%';
  }
  if (fpsAcc >= 1) {
    const fps = fpsFrames / fpsAcc, cpuMs = cpuAcc / fpsFrames; fpsAcc = 0; fpsFrames = 0; cpuAcc = 0;
    fpsEl.textContent = Math.round(fps) + ' FPS';
    fpsEl.style.color = fps > 50 ? '#8ef08a' : fps > 30 ? '#ffd84a' : '#ff8a7a';
    if (running) tuneResolution(fps, cpuMs);
  }
}

genWorld();
resetSign();
processDirty(1e9);
placeAtSpawn();
updateMapUI();
resize();
setWeapon(firstLoadoutWeapon());
refreshHotbar();
updateTufts();
window.__game = { explode, carve, player, avatar, camera, projectiles, shockwaves, ignite: igniteAt, stats: () => {
  let seatGap = 0;
  if (riding) {
    const sp = vehSpec(riding);
    vehToWorld(riding, sp.seat[0], sp.seat[1], sp.seat[2], _vw);
    seatGap = camera.position.distanceTo(_vw);
  }
  return {
    solidCount, initialCount, bodies: bodies.length, fireN, dAwake, score, running, fallback, locked: isLocked(), yaw: player.yaw,
    signCells: signGeo.drawRange.count / 6, resScale, msaa, buffer: [canvas.width, canvas.height], fullscreen: fsOn(),
    view: riding ? 'driver' : firstPersonView ? 'first' : 'third', avatarVisible: avatar.root.visible, cameraDistance,
    settings: { ...settings }, settingsOpen, fov: camera.fov, bloomEnabled: bloom.enabled, bloomStrength: bloom.strength,
    shadowsEnabled: sun.castShadow, fallSpeed: player.fallSpeed, fallHeight: player.fallHeight, peakY: player.peakY,
    slamCount, lastSlam: lastSlam ? { ...lastSlam } : null, shockwaveCount: shockwaves.length,
    drift: riding ? { lateral: riding.lateral, angle: Math.atan2(Math.abs(riding.lateral), Math.abs(riding.speed) + 0.4) * 180 / Math.PI, handbrake: riding.handbrake } : null,
    cameraSeatGap: seatGap,
    sway: { lagYaw: vmSway.lagYaw, lagPitch: vmSway.lagPitch, idleX: vmSway.idleX, idleY: vmSway.idleY, vmVisible: vm.visible, vmRot: [vm.rotation.x, vm.rotation.y, vm.rotation.z], vmPos: [vm.position.x, vm.position.y, vm.position.z] },
    autoLevel,
    hammer: {
      idleWeight: hammerAnim.idleWeight,
      idleWait: hammerAnim.idleWait,
      spinActive: hammerAnim.spinActive,
      spinStyle: hammerAnim.spinStyle,
      spinCount: hammerAnim.spinCount,
      spinPose: hammerAnim.spinPose,
      spinRotX: hammerAnim.spinRotX,
      spinRotY: hammerAnim.spinRotY,
      spinRotZ: hammerAnim.spinRotZ,
      spinLift: hammerAnim.spinLift,
      swayX: hammerAnim.swayX,
      swayY: hammerAnim.swayY,
      swayRoll: hammerAnim.swayRoll,
      impact: hammerAnim.impact,
      airReady: hammerAnim.airReady,
      vmRot: [models[0].rotation.x, models[0].rotation.y, models[0].rotation.z],
      vmPos: [models[0].position.x, models[0].position.y, models[0].position.z],
      pivotRot: [hammerPivot.rotation.x, hammerPivot.rotation.y, hammerPivot.rotation.z],
      pivotY: hammerPivot.position.y,
    },
  };
}, start: () => { fallback = true; running = true; hideOverlay(); }, hold: (v) => { held = v; }, setWeapon, setView, setResScale, tuneResolution, spinHammer: startHammerSpin, getSettings: () => ({ ...settings }), setSettings: (patch) => { settings = normalizeSettings({ ...settings, ...patch }); applySettings(); return { ...settings }; }, openSettings, closeSettings: () => closeSettings(false), vehicles, enterVehicle, exitVehicle, get riding() { return riding; }, get nearVehicle() { return nearVehicle; } };
Object.assign(mp, createMultiplayer(mp, {
  THREE, scene, camera, renderer, player, avatar, models, createAvatar, vehicles, projectiles, pending,
  getRiding: () => riding, exitVehicleForced: () => exitVehicle(true),
  getMap: () => curMap, mapNames: () => MAPS.map((m) => m.name),
  setMap: (n, keepPlace) => { curMap = n; resetWorld(!keepPlace); updateMapUI(); },
  rebuild: () => resetWorld(false),
  carveLocal, damageVehicleLocal, explode, spawnRemoteProjectile, slamFxRemote, igniteForce, burnOut, takeFireHost,
  applyStamp: (list) => { for (let q = 0; q < list.length; q += 2) { const id = list[q]; if (id > STRY && id < N && grid[id] === 0) { grid[id] = list[q + 1]; solidCount++; markDirtyId(id); } } structDirty = true; },
  checkStructure: (silent) => checkStructure(silent), processDirty,
  drainPending: () => { let guard = 0; while (pending.length && guard++ < 800) { const p = pending.shift(); carveLocal(p.x, p.y, p.z, p.r, 7, 11, 0, 0, 0.25, 0); } },
  rayWorld: (ox, oy, oz, dx, dy, dz, maxD) => (raycastAll(ox, oy, oz, dx, dy, dz, maxD) ? RC.t : Infinity),
  groundY: (x, y, z) => (y > 0.1 && raycast(x, y + 0.1, z, 0, -1, 0, 12) ? RC.y : 0),
  igniteId: ignite, vehicles, solidAt, boxHits, spawnFx, burstDust, burstSparks, sNoise, sTone, initAudio,
  getWeapon: () => curW, getSwing: () => swingT, getKick: () => kick, isHeld: () => held, isRunning: () => running,
  setHeld: (v) => { held = v; }, addShake: (v) => { shake = Math.min(2.4, shake + v); },
  flashEl, placeAtSpawn, firstPerson: () => firstPersonView, clearInput, wakeDebris, hash: hash3,
}));
window.__game.mp = mp;
requestAnimationFrame(frame);
}
