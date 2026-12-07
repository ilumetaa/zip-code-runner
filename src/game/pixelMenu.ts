/*
 * SMASHDOWN start menu: pixel textures.
 *
 * Every texture here is generated at runtime on a tiny canvas and scaled up with
 * nearest-neighbour filtering, so the menu stays razor sharp at any size and the
 * whole skin costs a few kilobytes instead of image downloads.
 *
 * - installPixelTextures(): tileable textures exposed to CSS as --tx-* variables.
 * - decorateMenu():         voxel logo + material skins for panels and buttons.
 * - decorateMapButtons():   skins for the map picker (created by the game at boot).
 */

type RGB = readonly [number, number, number];
type RGBA = [number, number, number, number];

/** CSS pixels per texel for every panel/button skin. */
const TEXEL = 3;

function hash(i: number, j: number, k: number): number {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(k, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const hex = (h: string): RGB => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

const mix = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/* ============================== CSS tile textures ============================== */

function tile(w: number, h: number, fn: (x: number, y: number) => RGBA): string {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d');
  if (!g) return 'none';
  const im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = fn(x, y);
      const o = (y * w + x) * 4;
      im.data[o] = p[0];
      im.data[o + 1] = p[1];
      im.data[o + 2] = p[2];
      im.data[o + 3] = p[3];
    }
  }
  g.putImageData(im, 0, 0);
  return `url("${c.toDataURL('image/png')}")`;
}

function noisy(c: RGB, x: number, y: number, seed: number, amount: number): RGBA {
  const n = hash(x, y, seed);
  let f = 1 + (n - 0.5) * 2 * amount;
  if (n > 0.95) f *= 0.84;
  else if (n < 0.04) f *= 1.16;
  return [c[0] * f, c[1] * f, c[2] * f, 255];
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

export function installPixelTextures(): void {
  const style = document.documentElement.style;
  const set = (name: string, value: string) => style.setProperty(name, value);

  // Ordered-dither screen door laid over the live 3D scene behind the menu.
  set('--tx-dither', tile(4, 4, (x, y) => ((BAYER4[y * 4 + x] ?? 99) < 6 ? [5, 6, 10, 150] : [0, 0, 0, 0])));

  // Worn yellow / black hazard stripes.
  const YEL = hex('#f2c230');
  const BLK = hex('#1b1c22');
  const YEL_HI = hex('#ffe07a');
  const YEL_LO = hex('#c99619');
  set(
    '--tx-hazard',
    tile(16, 16, (x, y) => {
      const t = (x + y) % 16;
      const yellow = t < 8;
      let c: RGB = yellow ? YEL : BLK;
      if (yellow && t === 0) c = YEL_HI;
      if (yellow && t === 7) c = YEL_LO;
      if (hash(x, y, 77) > 0.9) c = mix(c, yellow ? BLK : YEL, 0.2);
      return noisy(c, x, y, 78, 0.05);
    }),
  );

  // Brushed steel, recessed wells, keycaps and the paper label of the TNT button.
  const PLATE_A = hex('#2b313d');
  const PLATE_B = hex('#353c4b');
  set('--tx-plate', tile(16, 16, (x, y) => noisy(mix(PLATE_A, PLATE_B, hash(0, y, 5)), x, y, 6, 0.06)));
  const WELL = hex('#11141b');
  set('--tx-well', tile(16, 16, (x, y) => noisy(WELL, x, y, 7, 0.14)));
  const KEY = hex('#c5ccd8');
  set('--tx-key', tile(8, 8, (x, y) => noisy(KEY, x, y, 8, 0.05)));
  const PAPER = hex('#f0e5c8');
  const FIBER = hex('#e0d0a8');
  set(
    '--tx-paper',
    tile(16, 16, (x, y) => noisy(hash(x >> 2, y, 9) > 0.86 ? FIBER : PAPER, x, y, 10, 0.035)),
  );

  // Notched slider track and a chunky dropdown arrow.
  const TRACK = hex('#0d0f15');
  set(
    '--tx-track',
    tile(4, 3, (x, y) => (x === 0 && y === 1 ? [58, 64, 80, 255] : noisy(TRACK, x, y, 11, 0.1))),
  );
  const ARROW = ['#######', '.#####.', '..###..', '...#...'];
  set('--tx-arrow', tile(7, 4, (x, y) => (ARROW[y]?.[x] === '#' ? [255, 216, 74, 255] : [0, 0, 0, 0])));
}

/* ============================== material skins ============================== */

interface Material {
  out: RGB;
  hi: RGB;
  lo: RGB;
  base: RGB;
  bevel: number;
  noise: number;
  seed: number;
  /** size of the transparent chamfer on each corner, in texels */
  cut: number;
  inset?: boolean;
  rivets?: boolean;
  streaks?: boolean;
  scratches?: number;
  tnt?: boolean;
}

const MATERIALS = {
  steel: {
    out: hex('#07080c'), hi: hex('#8e99af'), lo: hex('#191c24'), base: hex('#313846'),
    bevel: 2, noise: 0.06, seed: 21, cut: 2, rivets: true, streaks: true, scratches: 6,
  },
  button: {
    out: hex('#07080c'), hi: hex('#a7b1c5'), lo: hex('#242833'), base: hex('#4a5366'),
    bevel: 1, noise: 0.07, seed: 22, cut: 1, streaks: true,
  },
  slot: {
    out: hex('#07080c'), hi: hex('#636c80'), lo: hex('#0e1117'), base: hex('#20252f'),
    bevel: 1, noise: 0.08, seed: 23, cut: 1, inset: true,
  },
  gold: {
    out: hex('#2a1604'), hi: hex('#fff09a'), lo: hex('#b26f17'), base: hex('#6f4814'),
    bevel: 1, noise: 0.1, seed: 24, cut: 1,
  },
  go: {
    out: hex('#06200a'), hi: hex('#b6f28e'), lo: hex('#1f5c28'), base: hex('#3d913f'),
    bevel: 1, noise: 0.08, seed: 25, cut: 1,
  },
  tnt: {
    out: hex('#1d0604'), hi: hex('#ff8b62'), lo: hex('#6a130b'), base: hex('#c4301d'),
    bevel: 1, noise: 0.05, seed: 26, cut: 1, tnt: true,
  },
} satisfies Record<string, Material>;

type MaterialName = keyof typeof MATERIALS;

const RIVET_HI = hex('#d5dbe6');
const RIVET_MID = hex('#9aa4b7');
const RIVET_LO = hex('#566074');
/** Shading across one 7-texel dynamite stick: groove, highlight, body, shadowed edge. */
const STICK = [0.58, 1.26, 1.12, 1.02, 0.96, 0.9, 0.8];

function paintMaterial(c: HTMLCanvasElement, m: Material): void {
  const w = c.width;
  const h = c.height;
  const g = c.getContext('2d');
  if (!g) return;
  const im = g.createImageData(w, h);
  const d = im.data;
  const HI = m.inset ? m.lo : m.hi;
  const LO = m.inset ? m.hi : m.lo;
  const MID = mix(HI, LO, 0.5);
  const inner = m.bevel + 1;
  const iw = w - inner * 2;
  const ih = h - inner * 2;

  const put = (x: number, y: number, col: RGB, f = 1, a = 255) => {
    if (x < 0 || y < 0 || x >= w || y >= h) return;
    const o = (y * w + x) * 4;
    d[o] = col[0] * f;
    d[o + 1] = col[1] * f;
    d[o + 2] = col[2] * f;
    d[o + 3] = a;
  };

  for (let y = 0; y < h; y++) {
    const row = m.streaks ? 1 + (hash(3, y, m.seed) - 0.5) * 0.08 : 1;
    for (let x = 0; x < w; x++) {
      const cx = Math.min(x, w - 1 - x);
      const cy = Math.min(y, h - 1 - y);
      if (cx + cy < m.cut) continue; // chamfered corner stays transparent
      const e = Math.min(cx, cy);
      if (e === 0 || cx + cy === m.cut) {
        put(x, y, m.out);
        continue;
      }
      if (e <= m.bevel) {
        const top = y === e;
        const left = x === e;
        const bottom = h - 1 - y === e;
        const right = w - 1 - x === e;
        const col = (top && right) || (bottom && left) ? MID : top || left ? HI : LO;
        put(x, y, col, 0.97 + 0.06 * hash(x, y, m.seed + 1));
        continue;
      }
      const n = hash(x, y, m.seed);
      let f = (1 + (n - 0.5) * 2 * m.noise) * row;
      if (n > 0.975) f *= 0.8;
      else if (n < 0.02) f *= 1.22;
      if (m.tnt) {
        const ix = x - inner;
        const iy = y - inner;
        f *= (STICK[ix % 7] ?? 1) * (0.93 + 0.14 * hash(Math.floor(ix / 7), 1, m.seed));
        if (iy === 0) f *= 1.18; // rounded stick ends catch the light
        else if (iy === ih - 1) f *= 0.72;
      }
      put(x, y, m.base, f);
    }
  }

  if (m.rivets && iw > 16 && ih > 16) {
    const rivet = (x: number, y: number) => {
      put(x, y, RIVET_HI);
      put(x + 1, y, RIVET_MID);
      put(x, y + 1, RIVET_MID);
      put(x + 1, y + 1, RIVET_LO);
      put(x + 2, y + 1, m.base, 0.55);
      put(x + 1, y + 2, m.base, 0.55);
      put(x + 2, y + 2, m.base, 0.5);
    };
    const l = inner + 2;
    const r = w - inner - 5;
    const t = inner + 2;
    const b = h - inner - 5;
    const nh = Math.max(1, Math.round((r - l) / 52));
    for (let i = 0; i <= nh; i++) {
      const x = Math.round(l + ((r - l) * i) / nh);
      rivet(x, t);
      rivet(x, b);
    }
    const nv = Math.max(1, Math.round((b - t) / 52));
    for (let i = 1; i < nv; i++) {
      const y = Math.round(t + ((b - t) * i) / nv);
      rivet(l, y);
      rivet(r, y);
    }
  }

  if (m.scratches && iw > 40 && ih > 40) {
    for (let s = 0; s < m.scratches; s++) {
      let x = Math.floor(inner + 8 + hash(s, 1, m.seed + 9) * (iw - 26));
      let y = Math.floor(inner + 8 + hash(s, 2, m.seed + 9) * (ih - 26));
      const len = 4 + Math.floor(hash(s, 3, m.seed + 9) * 8);
      const dir = hash(s, 4, m.seed + 9) > 0.5 ? 1 : -1;
      for (let i = 0; i < len; i++) {
        put(x, y, m.base, 1.45);
        put(x, y + 1, m.base, 0.68);
        x += dir;
        if (i % 2 === 1) y += 1;
      }
    }
  }

  g.putImageData(im, 0, 0);
}

const skinned = new WeakSet<HTMLElement>();

/**
 * Gives an element a pixel-texture background canvas that repaints when the element
 * resizes. If `onMat` is given, the element switches to it while it has the `on` class
 * (the game toggles `on` on the selected map button).
 */
export function attachSkin(el: HTMLElement | null, mat: MaterialName, onMat?: MaterialName): void {
  if (!el || skinned.has(el)) return;
  skinned.add(el);
  const c = document.createElement('canvas');
  c.className = 'mx-bg';
  c.setAttribute('aria-hidden', 'true');
  el.prepend(c);
  el.classList.add('mx');
  let drawn = '';
  const draw = () => {
    const w = Math.round(el.offsetWidth / TEXEL);
    const h = Math.round(el.offsetHeight / TEXEL);
    if (w < 6 || h < 6) return; // hidden or collapsed: keep the last paint
    const name: MaterialName = onMat && el.classList.contains('on') ? onMat : mat;
    const key = `${w}x${h}:${name}`;
    if (key === drawn) return;
    drawn = key;
    c.width = w;
    c.height = h;
    paintMaterial(c, MATERIALS[name]);
  };
  if ('ResizeObserver' in window) new ResizeObserver(draw).observe(el);
  if (onMat) new MutationObserver(draw).observe(el, { attributes: true, attributeFilter: ['class'] });
  draw();
}

/* ============================== voxel logo ============================== */

const GLYPHS: Record<string, string[]> = {
  S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
  M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  A: ['.###.', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  H: ['#...#', '#...#', '#...#', '#####', '#...#', '#...#', '#...#'],
  D: ['####.', '#...#', '#...#', '#...#', '#...#', '#...#', '####.'],
  O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  W: ['#...#', '#...#', '#...#', '#.#.#', '#.#.#', '##.##', '#...#'],
  N: ['#...#', '##..#', '##..#', '#.#.#', '#..##', '#..##', '#...#'],
};
const LOGO_TEXT = 'SMASHDOWN';
const CELL = 4; // texels per voxel block
const DEPTH = 4; // extrusion depth in texels
const ROWS = 7;
const GW = 5;
const GAP = 1;
const COLS = LOGO_TEXT.length * (GW + GAP) - GAP;
const PAD_L = 2;
const PAD_T = 2;
const LW = COLS * CELL + PAD_L + 5;
const LH = ROWS * CELL + DEPTH + PAD_T + 5;

/** Face colour per block row: a banded gold-to-orange ramp. */
const BANDS = ['#fff4b0', '#ffe36a', '#ffd23f', '#ffbd2f', '#ffa22a', '#f5842b', '#e2652d'].map(hex);
/** Side colour per extrusion depth. */
const EXTRUDE = ['#b8441f', '#9b3719', '#802d15', '#662311'].map(hex);
const INK = hex('#0b0c11');

/** [letter, column, row, fall direction]: blocks that get knocked out and pop back. */
const LOOSE: Array<[number, number, number, number]> = [
  [0, 4, 0, 1],
  [4, 3, 6, -1],
  [8, 4, 0, 1],
];
/** [letter, column, row]: a zig-zag crack runs down from this block into the next. */
const CRACKS: Array<[number, number, number]> = [
  [1, 0, 1],
  [3, 4, 4],
  [6, 4, 2],
  [7, 0, 1],
];
const CRACK_PATH: Array<[number, number]> = [[1, 0], [1, 1], [2, 2], [2, 3], [1, 4], [1, 5], [2, 6], [3, 7]];
/** [letter, column, row]: twinkling highlights. */
const SPARKS: Array<[number, number, number]> = [
  [0, 1, 0],
  [6, 1, 0],
  [3, 0, 3],
];

const K_EMPTY = 0;
const K_FACE = 1;
const K_SIDE = 2;
const K_LINE = 3;
const K_SHADOW = 4;

interface LogoLayer {
  kind: Uint8Array;
  px: Uint8ClampedArray<ArrayBuffer>;
}

const colOf = (letter: number, col: number) => letter * (GW + GAP) + col;

function renderLogo(cells: Uint8Array): LogoLayer {
  const kind = new Uint8Array(LW * LH);
  const px = new Uint8ClampedArray(new ArrayBuffer(LW * LH * 4));
  const put = (x: number, y: number, c: RGB, f: number, k: number, a = 255) => {
    const i = y * LW + x;
    const o = i * 4;
    kind[i] = k;
    px[o] = c[0] * f;
    px[o + 1] = c[1] * f;
    px[o + 2] = c[2] * f;
    px[o + 3] = a;
  };

  // Front faces: every glyph cell is a little bevelled voxel block.
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if (!cells[r * COLS + c]) continue;
      for (let ty = 0; ty < CELL; ty++) {
        for (let tx = 0; tx < CELL; tx++) {
          const x = PAD_L + c * CELL + tx;
          const y = PAD_T + r * CELL + ty;
          let f = ty === 0 ? 1.16 : ty === CELL - 1 ? 0.8 : 1;
          if (tx === 0) f *= 1.06;
          else if (tx === CELL - 1) f *= 0.9;
          if (tx === 0 && ty === 0) f = 1.24;
          put(x, y, BANDS[r] ?? BANDS[0]!, f * (0.95 + 0.1 * hash(x, y, 31)), K_FACE);
        }
      }
    }
  }

  // Cracks.
  for (const [letter, gc, gr] of CRACKS) {
    const c = colOf(letter, gc);
    if (!cells[gr * COLS + c]) continue;
    for (const [dx, dy] of CRACK_PATH) {
      const x = PAD_L + c * CELL + dx;
      const y = PAD_T + gr * CELL + dy;
      if (y >= LH || kind[y * LW + x] !== K_FACE) continue;
      const band = BANDS[Math.min(ROWS - 1, Math.floor((y - PAD_T) / CELL))] ?? BANDS[0]!;
      put(x, y, band, 0.42, K_FACE);
      if (kind[y * LW + x + 1] === K_FACE) put(x + 1, y, band, 1.22, K_FACE);
    }
  }

  // Extrusion straight down, with block seams continuing into the sides.
  for (let x = 0; x < LW; x++) {
    let since = -1;
    for (let y = 0; y < LH; y++) {
      const i = y * LW + x;
      if (kind[i] === K_FACE) {
        since = 0;
        continue;
      }
      if (since < 0) continue;
      since++;
      if (since > DEPTH) {
        since = -1;
        continue;
      }
      const seam = (x - PAD_L) % CELL;
      const f = (seam === CELL - 1 ? 0.8 : seam === 0 ? 1.08 : 1) * (0.95 + 0.1 * hash(x, y, 32));
      put(x, y, EXTRUDE[since - 1] ?? EXTRUDE[0]!, f, K_SIDE);
    }
  }

  // Outline around everything solid.
  const solid = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= LW || y >= LH) return false;
    const k = kind[y * LW + x];
    return k === K_FACE || k === K_SIDE;
  };
  const line: number[] = [];
  for (let y = 0; y < LH; y++) {
    for (let x = 0; x < LW; x++) {
      if (kind[y * LW + x] !== K_EMPTY) continue;
      let hit = false;
      for (let dy = -1; dy <= 1 && !hit; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if ((dx || dy) && solid(x + dx, y + dy)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) line.push(y * LW + x);
    }
  }
  for (const i of line) put(i % LW, Math.floor(i / LW), INK, 1, K_LINE);

  // Hard drop shadow.
  const shade: number[] = [];
  for (let y = 2; y < LH; y++) {
    for (let x = 2; x < LW; x++) {
      const src = kind[(y - 2) * LW + x - 2];
      if (kind[y * LW + x] === K_EMPTY && src !== K_EMPTY && src !== K_SHADOW) shade.push(y * LW + x);
    }
  }
  for (const i of shade) put(i % LW, Math.floor(i / LW), INK, 0.6, K_SHADOW, 120);

  return { kind, px };
}

function buildLogo(host: HTMLElement): void {
  const full = new Uint8Array(COLS * ROWS);
  [...LOGO_TEXT].forEach((ch, letter) => {
    GLYPHS[ch]?.forEach((row, r) => {
      for (let c = 0; c < GW; c++) if (row[c] === '#') full[r * COLS + colOf(letter, c)] = 1;
    });
  });

  const loose = LOOSE.map(([letter, c, r, dir]) => ({ c: colOf(letter, c), r, dir })).filter(
    (l) => full[l.r * COLS + l.c],
  );
  const broken = full.slice();
  for (const l of loose) broken[l.r * COLS + l.c] = 0;
  const base = renderLogo(broken);

  const inner = document.createElement('div');
  inner.className = 'logo-inner';
  const art = makeCanvas(LW, LH);
  art.className = 'logo-art';
  art.setAttribute('aria-hidden', 'true');
  art.getContext('2d')?.putImageData(new ImageData(base.px, LW, LH), 0, 0);
  inner.append(art);

  // Each loose block is rendered on its own and composited so that, while it sits in
  // place, the logo looks perfectly intact. Then it gets smashed out and respawns.
  loose.forEach((l, n) => {
    const solo = new Uint8Array(COLS * ROWS);
    solo[l.r * COLS + l.c] = 1;
    const one = renderLogo(solo);
    const x0 = PAD_L + l.c * CELL - 1;
    const y0 = PAD_T + l.r * CELL - 1;
    const cw = CELL + 4;
    const ch = CELL + DEPTH + 4;
    const out = new Uint8ClampedArray(new ArrayBuffer(cw * ch * 4));
    for (let y = 0; y < ch; y++) {
      for (let x = 0; x < cw; x++) {
        const X = x0 + x;
        const Y = y0 + y;
        if (X < 0 || Y < 0 || X >= LW || Y >= LH) continue;
        const i = Y * LW + X;
        const k = one.kind[i];
        if (k === K_EMPTY) continue;
        const under = base.kind[i];
        if (k !== K_FACE && (under === K_FACE || under === K_SIDE)) continue;
        const o = (y * cw + x) * 4;
        const s = i * 4;
        out[o] = one.px[s] ?? 0;
        out[o + 1] = one.px[s + 1] ?? 0;
        out[o + 2] = one.px[s + 2] ?? 0;
        out[o + 3] = one.px[s + 3] ?? 0;
      }
    }
    const chunk = makeCanvas(cw, ch);
    chunk.className = 'logo-chunk';
    chunk.setAttribute('aria-hidden', 'true');
    chunk.getContext('2d')?.putImageData(new ImageData(out, cw, ch), 0, 0);
    chunk.style.cssText = `--x:${x0};--y:${y0};--w:${cw};--h:${ch};--dir:${l.dir};animation-delay:${-3 * n}s`;
    inner.append(chunk);
  });

  SPARKS.forEach(([letter, c, r], n) => {
    const s = document.createElement('i');
    s.className = 'logo-spark';
    s.setAttribute('aria-hidden', 'true');
    const x = PAD_L + colOf(letter, c) * CELL + 1;
    const y = PAD_T + r * CELL + 1;
    s.style.cssText = `--x:${x};--y:${y};animation-delay:${(n * 1.3).toFixed(1)}s`;
    inner.append(s);
  });

  host.style.setProperty('--lw', String(LW));
  host.style.setProperty('--lh', String(LH));
  host.prepend(inner);

  // Integer scaling keeps every texel square; very narrow screens fall back to fractional.
  const fit = () => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const avail = Math.min(vw - 28, 1000);
    const cap = vw >= 1700 && vh >= 900 ? 4 : vh < 760 ? 2 : 3;
    let s = Math.min(Math.floor(avail / LW), cap);
    if (s < 2) s = Math.max(0.5, Math.min(2, avail / LW));
    host.style.setProperty('--s', String(s));
  };
  fit();
  window.addEventListener('resize', fit);
}

/* ============================== tips ticker ============================== */

const TIPS = [
  'FALL FROM A HEIGHT, THEN HIT WITH THE SLEDGEHAMMER FOR AN AERIAL SLAM.',
  'IN DOWNTOWN, PRESS E NEXT TO A CAR OR THE BUS TO DRIVE IT.',
  'HOLD SHIFT WHILE DRIVING TO PULL THE HANDBRAKE AND DRIFT.',
  'PRESS R TO REBUILD THE MAP, OR M TO JUMP TO THE NEXT ONE.',
  'USE 1-9 OR THE MOUSE WHEEL TO SWAP BETWEEN TOOLS. PICK THEM IN INVENTORY.',
  'NEW HERE? YOU START WITH ONLY THE HAMMER. OPEN INVENTORY TO PACK MORE TOOLS.',
  'HIT FROM THE AIR WITH THE HAMMER AND YOU BOUNCE BACK UP. CHAIN IT.',
  'PRESS V TO SWITCH BETWEEN THIRD AND FIRST PERSON.',
  "WEN'S HOUSE HIDES TNT BARRELS IN THE GARDEN.",
  'PRESS F FOR FULLSCREEN. ESC OR P BRINGS YOU BACK HERE.',
];

function startTips(): void {
  const el = document.getElementById('menuTip');
  if (!el) return;
  const overlay = document.getElementById('overlay');
  let n = Math.floor(Math.random() * TIPS.length);
  const show = () => {
    el.textContent = TIPS[n % TIPS.length] ?? null;
    n++;
    el.classList.remove('tip-in');
    void el.offsetWidth; // restart the CSS animation
    el.classList.add('tip-in');
  };
  show();
  window.setInterval(() => {
    if (overlay && !overlay.classList.contains('hidden')) show();
  }, 5600);
}

/* ============================== public API ============================== */

export function decorateMenu(): void {
  const logo = document.getElementById('menuLogo');
  if (logo) buildLogo(logo);
  attachSkin(document.querySelector<HTMLElement>('.menu-panel'), 'steel');
  attachSkin(document.getElementById('play'), 'tnt');
  attachSkin(document.getElementById('fs'), 'button');
  attachSkin(document.getElementById('settingsBtn'), 'button');
  attachSkin(document.getElementById('inventoryBtn'), 'button');
  attachSkin(document.getElementById('invUi'), 'steel');
  attachSkin(document.getElementById('invDetail'), 'steel');
  attachSkin(document.getElementById('invToggle'), 'go');
  attachSkin(document.getElementById('invReset'), 'button');
  attachSkin(document.getElementById('invDone'), 'go');
  attachSkin(document.getElementById('settingsPanel'), 'steel');
  attachSkin(document.getElementById('settingsReset'), 'button');
  attachSkin(document.getElementById('settingsBack'), 'go');
  startTips();
}

/** Short flavour tag per map, shown in the description panel header. */
const MAP_TAGS = ['TNT INSIDE', 'GREENHOUSE', 'DRIVABLE', 'GANTRY CRANE'];

export function decorateMapButtons(): void {
  document.querySelectorAll<HTMLElement>('#maprow .mapbtn').forEach((b) => attachSkin(b, 'slot', 'gold'));

  const desc = document.getElementById('mapdesc');
  const title = document.getElementById('mapTitle');
  const tag = document.getElementById('mapTag');
  const count = document.getElementById('mapCount');
  const icons = document.querySelectorAll<HTMLElement>('#mapIcon .map-ico');
  const buttons = [...document.querySelectorAll<HTMLElement>('#maprow .mapbtn')];
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const syncHead = () => {
    const n = buttons.findIndex((b) => b.classList.contains('on'));
    if (n < 0) return;
    if (title) title.textContent = buttons[n]?.title || '';
    if (tag) tag.textContent = MAP_TAGS[n] ?? '';
    if (count) count.textContent = `${n + 1}/${buttons.length}`;
    icons.forEach((ic, i) => ic.classList.toggle('on', i === n));
  };

  // The game writes the description straight into #mapdesc; retype it like a terminal
  // readout. The observer is disconnected while typing so our own writes don't retrigger it,
  // and a mid-type change (another map picked) restarts the typewriter with the new text.
  let target = '';
  let timer = 0;
  const type = (text: string) => {
    target = text;
    window.clearInterval(timer);
    if (!desc) return;
    if (reduced) {
      desc.textContent = text;
      desc.classList.remove('typing');
      return;
    }
    desc.classList.add('typing');
    obs.disconnect();
    let i = 0;
    let last = '';
    desc.textContent = '';
    timer = window.setInterval(() => {
      const cur = desc.textContent ?? '';
      if (cur !== last) {
        type(cur);
        return;
      }
      i += 2;
      last = text.slice(0, i);
      desc.textContent = last;
      if (i >= text.length) {
        window.clearInterval(timer);
        desc.classList.remove('typing');
        obs.observe(desc, { childList: true, characterData: true, subtree: true });
      }
    }, 12);
  };
  const obs = new MutationObserver(() => {
    const t = desc?.textContent ?? '';
    if (t !== target) type(t);
  });
  if (desc) obs.observe(desc, { childList: true, characterData: true, subtree: true });

  const row = document.getElementById('maprow');
  if (row) new MutationObserver(syncHead).observe(row, { attributes: true, subtree: true, attributeFilter: ['class'] });

  syncHead();
  if (desc && desc.textContent) type(desc.textContent);
}
