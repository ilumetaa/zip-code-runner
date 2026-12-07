// @ts-nocheck
/**
 * INVENTORY screen.
 *
 * Left: a pixel-textured UI - a 3x3 LOADOUT of up to nine tools (these are the hotbar slots / number
 * keys in game), the ARSENAL of every tool, and a detail card. Right: the player's chrome character
 * facing the screen on a plane of grass, holding whatever tool is selected.
 *
 * The 3D view has its own small renderer/scene so it never touches the game world. It is created
 * lazily the first time the inventory opens and only renders while the screen is visible.
 */
import * as THREE from 'three';
import { createAvatar } from './avatar.js';
import { attachSkin } from './pixelMenu';

export const SLOT_COUNT = 9;

/* Flavour text + 1..5 ratings for the detail card, one entry per WEAPONS index. */
const INFO = [
  { desc: 'A HEAVY FORGED HEAD. SWING IT UP CLOSE, OR PLUNGE FROM THE AIR FOR A SLAM THAT BOUNCES YOU BACK UP.', stats: [['SMASH', 3], ['SPEED', 2], ['RANGE', 1]] },
  { desc: 'TEN-PELLET SPREAD THAT PEPPERS A WALL. BEST AT MID RANGE.', stats: [['SMASH', 3], ['SPEED', 2], ['RANGE', 3]] },
  { desc: 'A CONTINUOUS BEAM THAT SLICES CLEAN LINES AND SOMETIMES STARTS A FIRE.', stats: [['SMASH', 2], ['SPEED', 5], ['RANGE', 4]] },
  { desc: 'SPRAYS BURNING FUEL. EVERYTHING FLAMMABLE GOES UP, AND THE FIRE SPREADS.', stats: [['SMASH', 2], ['SPEED', 5], ['RANGE', 2]] },
  { desc: 'LOB IT, LET IT BOUNCE, THEN WATCH IT BLOW. GOOD FOR CORNERS AND ROOMS.', stats: [['SMASH', 4], ['SPEED', 2], ['RANGE', 3]] },
  { desc: 'LONG-RANGE EXPLOSIVE. SLOW TO RELOAD, BUT IT LEAVES A CRATER.', stats: [['SMASH', 5], ['SPEED', 1], ['RANGE', 5]] },
];

const GRASS_PAL = [[70, 126, 52], [80, 140, 58], [62, 114, 48], [92, 150, 64], [56, 104, 46]];
const rand = (a, b) => a + Math.random() * (b - a);

export function createInventory(opts) {
  const { models, weapons, paintIcon, iconPx, getSlots, setSlots, getCurrent, equip, defaultSlots } = opts;

  const panel = document.getElementById('inventoryPanel');
  const overlay = document.getElementById('overlay');
  const canvas = document.getElementById('invScene');
  const ui = document.getElementById('invUi');
  const slotsEl = document.getElementById('invSlots');
  const arsenalEl = document.getElementById('invArsenal');
  const countEl = document.getElementById('invCount');
  const arsenalCountEl = document.getElementById('invArsenalCount');
  const closeBtn = document.getElementById('invClose');
  const doneBtn = document.getElementById('invDone');
  const resetBtn = document.getElementById('invReset');
  const toggleBtn = document.getElementById('invToggle');
  const detailName = document.getElementById('invDetailName');
  const detailDesc = document.getElementById('invDetailDesc');
  const detailIcon = document.getElementById('invDetailIcon');
  const statsEl = document.getElementById('invStats');
  const openBtn = document.getElementById('inventoryBtn');

  // The weapon view models, copied while they are still in their rest pose.
  const pristine = models.map((m) => m.clone(true));

  /* ------------------------------------------------------------ state */
  let opened = false;
  let sel = 0;                   // weapon id shown in the character's hand + detail card
  let slots = getSlots().slice();

  /* ------------------------------------------------------------ pixel icons */
  const icons = weapons.map((_, n) => {
    const c = document.createElement('canvas');
    c.width = c.height = iconPx;
    paintIcon(n, c.getContext('2d'));
    return c;
  });
  const drawIcon = (target, id) => {
    const g = target.getContext('2d');
    g.clearRect(0, 0, target.width, target.height);
    if (id != null) g.drawImage(icons[id], 0, 0);
  };
  const mkIcon = () => {
    const c = document.createElement('canvas');
    c.width = c.height = iconPx;
    c.className = 'icon';
    return c;
  };

  /* ------------------------------------------------------------ cells */
  const slotCells = [];
  for (let i = 0; i < SLOT_COUNT; i++) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'inv-cell inv-slot';
    b.dataset.slot = String(i);
    b.setAttribute('role', 'listitem');
    const key = document.createElement('span');
    key.className = 'key';
    key.textContent = String(i + 1);
    const ic = mkIcon();
    b.append(key, ic);
    b._icon = ic;
    slotsEl.append(b);
    attachSkin(b, 'slot', 'gold');
    slotCells.push(b);
  }
  const arsenalCells = weapons.map((w, id) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'inv-cell inv-tile';
    b.dataset.weapon = String(id);
    b.title = w.name;
    b.setAttribute('role', 'listitem');
    const ic = mkIcon();
    drawIcon(ic, id);
    const tag = document.createElement('span');
    tag.className = 'tag';
    const nm = document.createElement('span');
    nm.className = 'nm';
    nm.textContent = w.name;
    b.append(ic, tag, nm);
    b._tag = tag;
    arsenalEl.append(b);
    attachSkin(b, 'slot', 'gold');
    return b;
  });
  detailIcon.append(mkIcon());

  /* ------------------------------------------------------------ logic */
  const count = () => slots.filter((s) => s != null).length;

  function commit(next) {
    if (!next.some((s) => s != null)) return false;   // always keep at least one tool
    slots = next;
    setSlots(slots.slice());
    refresh();
    return true;
  }

  function addWeapon(id, at) {
    const i = slots.indexOf(id);
    if (i >= 0) return;
    const next = slots.slice();
    const free = at != null && next[at] == null ? at : next.indexOf(null);
    if (free < 0) return;
    next[free] = id;
    commit(next);
  }
  function removeWeapon(id) {
    const i = slots.indexOf(id);
    if (i < 0 || count() <= 1) return;
    const next = slots.slice();
    next[i] = null;
    commit(next);
  }

  function refresh() {
    slotCells.forEach((cell, i) => {
      const id = slots[i];
      const filled = id != null;
      drawIcon(cell._icon, id);
      cell.classList.toggle('empty', !filled);
      cell.classList.toggle('on', filled && id === sel);
      cell.draggable = filled;
      cell.setAttribute('aria-label', filled ? `Slot ${i + 1}: ${weapons[id].name}` : `Slot ${i + 1}: empty`);
    });
    arsenalCells.forEach((cell, id) => {
      const at = slots.indexOf(id);
      cell.classList.toggle('on', id === sel);
      cell.classList.toggle('packed', at >= 0);
      cell._tag.textContent = at >= 0 ? String(at + 1) : '';
      cell.draggable = true;
    });
    const n = count();
    countEl.textContent = `${n}/${SLOT_COUNT}`;
    arsenalCountEl.textContent = `${weapons.length} TOOLS`;

    const info = INFO[sel] || INFO[0];
    detailName.textContent = weapons[sel].name;
    detailDesc.textContent = info.desc;
    drawIcon(detailIcon.firstChild, sel);
    statsEl.innerHTML = info.stats
      .map(([label, v]) => `<div class="inv-stat"><span>${label}</span><em>${[1, 2, 3, 4, 5].map((k) => `<i class="${k <= v ? 'on' : ''}"></i>`).join('')}</em></div>`)
      .join('');
    const packed = slots.includes(sel);
    const label = toggleBtn.querySelector('span:not(.mx-bg)') || toggleBtn;
    const lastOne = packed && n <= 1;
    const full = !packed && n >= SLOT_COUNT;
    label.textContent = packed ? (lastOne ? 'YOUR ONLY TOOL' : 'REMOVE FROM LOADOUT') : full ? 'LOADOUT FULL' : 'ADD TO LOADOUT';
    toggleBtn.disabled = lastOne || full;
    toggleBtn.classList.toggle('remove', packed && !lastOne);
  }

  /* ------------------------------------------------------------ events */
  const stop = (e) => e.stopPropagation();
  panel.addEventListener('click', stop);
  panel.addEventListener('mousedown', stop);

  slotsEl.addEventListener('click', (e) => {
    const cell = e.target.closest('.inv-slot');
    if (!cell) return;
    const i = +cell.dataset.slot;
    if (slots[i] != null) sel = slots[i];
    else if (!slots.includes(sel)) { addWeapon(sel, i); return; }   // drop the selected tool into an empty slot
    refresh();
  });
  arsenalEl.addEventListener('click', (e) => {
    const cell = e.target.closest('.inv-tile');
    if (!cell) return;
    sel = +cell.dataset.weapon;
    refresh();
  });
  arsenalEl.addEventListener('dblclick', (e) => {
    const cell = e.target.closest('.inv-tile');
    if (!cell) return;
    const id = +cell.dataset.weapon;
    if (slots.includes(id)) removeWeapon(id); else addWeapon(id);
    refresh();
  });
  toggleBtn.addEventListener('click', () => {
    if (slots.includes(sel)) removeWeapon(sel); else addWeapon(sel);
  });
  resetBtn.addEventListener('click', () => { sel = defaultSlots[0]; commit(defaultSlots.slice()); });
  closeBtn.addEventListener('click', () => close());
  doneBtn.addEventListener('click', () => close());
  openBtn.addEventListener('click', (e) => { e.stopPropagation(); open(); });

  // Drag and drop: arsenal -> slot, slot <-> slot (swap), slot -> arsenal (unpack).
  let dragData = null;
  const clearDrop = () => panel.querySelectorAll('.drop').forEach((n) => n.classList.remove('drop'));
  panel.addEventListener('dragstart', (e) => {
    const slot = e.target.closest && e.target.closest('.inv-slot');
    const tile = e.target.closest && e.target.closest('.inv-tile');
    if (slot && slots[+slot.dataset.slot] != null) dragData = { from: 'slot', i: +slot.dataset.slot };
    else if (tile) dragData = { from: 'arsenal', id: +tile.dataset.weapon };
    else { e.preventDefault(); return; }
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', 'smashdown-tool'); } catch (err) { /* ignore */ }
    (slot || tile).classList.add('dragging');
    if (dragData.from === 'slot') sel = slots[dragData.i]; else sel = dragData.id;
  });
  panel.addEventListener('dragend', () => { dragData = null; clearDrop(); panel.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging')); refresh(); });
  panel.addEventListener('dragover', (e) => {
    if (!dragData) return;
    const slot = e.target.closest('.inv-slot');
    const zone = e.target.closest('#invArsenal');
    if (!slot && !(zone && dragData.from === 'slot')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearDrop();
    (slot || zone).classList.add('drop');
  });
  panel.addEventListener('drop', (e) => {
    if (!dragData) return;
    const slot = e.target.closest('.inv-slot');
    const zone = e.target.closest('#invArsenal');
    const d = dragData;
    dragData = null;
    clearDrop();
    if (slot) {
      e.preventDefault();
      const j = +slot.dataset.slot;
      const next = slots.slice();
      if (d.from === 'slot') { [next[d.i], next[j]] = [next[j], next[d.i]]; }
      else {
        const i = next.indexOf(d.id);
        if (i >= 0) [next[i], next[j]] = [next[j], next[i]];
        else next[j] = d.id;   // replaces whatever was there
      }
      sel = d.from === 'slot' ? slots[d.i] : d.id;
      commit(next);
    } else if (zone && d.from === 'slot') {
      e.preventDefault();
      removeWeapon(slots[d.i]);
    }
  });

  /* ------------------------------------------------------------ 3D scene */
  let renderer = null, scene = null, camera = null, avatar = null, tufts = null, clouds = [];
  const tuftData = [];
  const dummy = new THREE.Object3D();
  const fake = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: Math.PI, pitch: 0, ground: true };
  let spin = 0, spinVel = 0, dragging = false, lastX = 0, time = 0, raf = 0, lastT = 0, sizeKey = '';

  function grassTexture() {
    const S = 16, c = document.createElement('canvas');
    c.width = c.height = S;
    const g = c.getContext('2d'), im = g.createImageData(S, S), d = im.data;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const r = Math.random(), p = GRASS_PAL[r < 0.4 ? 0 : r < 0.62 ? 1 : r < 0.82 ? 2 : r < 0.93 ? 3 : 4], f = 0.86 + Math.random() * 0.28, o = (x + y * S) * 4;
      d[o] = p[0] * f; d[o + 1] = p[1] * f; d[o + 2] = p[2] * f; d[o + 3] = 255;
    }
    g.putImageData(im, 0, 0);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestMipmapLinearFilter;
    t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function skyTexture() {
    const c = document.createElement('canvas');
    c.width = 4; c.height = 256;
    const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#3f8fdc');
    gr.addColorStop(0.2, '#68b0ec');
    gr.addColorStop(0.42, '#c9e8f5');
    gr.addColorStop(1, '#c9e8f5');
    g.fillStyle = gr; g.fillRect(0, 0, 4, 256);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  function buildScene() {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.NoToneMapping;   // keeps the fog colour identical to the sky backdrop
    scene = new THREE.Scene();
    scene.background = skyTexture();
    scene.fog = new THREE.Fog(0xc9e8f5, 16, 64);
    camera = new THREE.PerspectiveCamera(32, 1, 0.1, 200);
    camera.position.set(0, 1.12, 4.7);
    camera.lookAt(0, 0.93, 0);

    scene.add(new THREE.HemisphereLight(0xdcefff, 0x6b8f45, 1.75));
    const sun = new THREE.DirectionalLight(0xfff0cf, 2.6);
    sun.position.set(3.5, 6, 5);
    scene.add(sun);

    // The plane of grass: a 16px texture, nearest-filtered, tiled out to the horizon.
    const tex = grassTexture();
    tex.repeat.set(160, 160);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(256, 256), new THREE.MeshLambertMaterial({ map: tex }));
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    // Grass tufts all around: four crossed blades per tuft, swaying in a light wind.
    const parts = [[0, 0, 1, 0.1], [0.09, 0.05, 0.7, -0.2], [-0.07, 0.08, 0.55, 0.25], [0.03, -0.09, 0.8, 0.12]];
    const pos = [], nrm = [];
    for (const [x, z, h, tilt] of parts) {
      const b = new THREE.BoxGeometry(0.05, h, 0.05).toNonIndexed();
      b.translate(0, h / 2, 0); b.rotateZ(tilt); b.translate(x, 0, z);
      pos.push(...b.attributes.position.array); nrm.push(...b.attributes.normal.array);
    }
    const tg = new THREE.BufferGeometry();
    tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    tg.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    const N = 2600;
    tufts = new THREE.InstancedMesh(tg, new THREE.MeshLambertMaterial({ color: 0xffffff }), N);
    const col = new THREE.Color();
    const shades = [0x5aa63f, 0x6cb94a, 0x4a9034, 0x7fca55, 0x3f8230];
    for (let n = 0; n < N; n++) {
      // denser near the character, thinning toward the horizon, and nothing under the feet
      const a = Math.random() * Math.PI * 2, r = 0.55 + Math.pow(Math.random(), 1.5) * 26;
      tuftData.push({ x: Math.cos(a) * r, z: Math.sin(a) * r, s: rand(0.1, 0.26) * (r < 1.4 ? 0.6 : 1), ry: Math.random() * 6.28, ph: Math.random() * 6.28 });
      tufts.setColorAt(n, col.setHex(shades[(Math.random() * shades.length) | 0]));
    }
    scene.add(tufts);

    // A few pixel flowers.
    const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 0.07), new THREE.MeshLambertMaterial({ color: 0xffffff }), 70);
    const stems = new THREE.InstancedMesh(new THREE.BoxGeometry(0.025, 0.2, 0.025), new THREE.MeshLambertMaterial({ color: 0x3d7a2c }), 70);
    const petal = [0xffe14a, 0xffffff, 0xff7aa8, 0xff9a3a, 0xb68bff];
    for (let n = 0; n < 70; n++) {
      const a = Math.random() * Math.PI * 2, r = 0.9 + Math.pow(Math.random(), 1.4) * 14;
      const h = rand(0.14, 0.24);
      dummy.rotation.set(0, Math.random() * 3, 0);
      dummy.scale.set(1, h / 0.2, 1);
      dummy.position.set(Math.cos(a) * r, h / 2, Math.sin(a) * r);
      dummy.updateMatrix(); stems.setMatrixAt(n, dummy.matrix);
      dummy.scale.set(1, 1, 1);
      dummy.position.y = h + 0.03;
      dummy.updateMatrix(); heads.setMatrixAt(n, dummy.matrix);
      heads.setColorAt(n, col.setHex(petal[(Math.random() * petal.length) | 0]));
    }
    scene.add(stems, heads);

    // Blocky clouds drifting behind.
    const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
    for (let n = 0; n < 7; n++) {
      const g = new THREE.Group();
      const bw = rand(3, 6);
      for (let k = 0; k < 4; k++) {
        const b = new THREE.Mesh(new THREE.BoxGeometry(bw * rand(0.4, 0.8), rand(0.7, 1.1), rand(1.4, 2.4)), cloudMat);
        b.position.set((k - 1.5) * bw * 0.35, rand(-0.2, 0.3), rand(-0.4, 0.4));
        g.add(b);
      }
      g.position.set(rand(-45, 45), rand(11, 19), -rand(40, 70));
      g.userData.v = rand(0.25, 0.6);
      scene.add(g);
      clouds.push(g);
    }

    avatar = createAvatar(scene, renderer, pristine);

    // Drag to turn the character; it eases back to face the screen on release.
    canvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; canvas.setPointerCapture(e.pointerId); canvas.classList.add('grabbing'); });
    canvas.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const dx = e.clientX - lastX; lastX = e.clientX;
      spin += dx * 0.012; spinVel = dx * 0.012;
    });
    const end = (e) => { dragging = false; canvas.classList.remove('grabbing'); try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }

  function resize() {
    if (!renderer) return;
    const w = panel.clientWidth, h = panel.clientHeight;
    const narrow = w < 820;
    const uiW = ui.offsetWidth, uiH = ui.offsetHeight;
    const key = `${w}x${h}:${uiW}x${uiH}`;
    if (key === sizeKey) return;
    sizeKey = key;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // keep the whole figure in frame on tall/narrow screens
    camera.position.z = camera.aspect < 0.9 ? 4.7 + (0.9 - camera.aspect) * 5 : 4.7;
    camera.lookAt(0, 0.93, 0);
    // frame the character inside whatever space the UI leaves free (shrinking the view if it is tight)
    const detail = document.getElementById('invDetail');
    let cx, cy, k = 1;
    if (narrow) {
      const top = detail.offsetTop + detail.offsetHeight + 6, bottom = ui.offsetTop - 6, free = Math.max(120, bottom - top);
      k = Math.min(1, free / (h * 0.8));
      cx = w / 2; cy = top + free / 2;
    } else { cx = uiW + 16 + (w - uiW - 16) / 2; cy = h / 2; }
    const fw = w * k, fh = h * k;   // a full image smaller than the viewport = zoomed out
    camera.setViewOffset(fw, fh, Math.round(fw / 2 - cx), Math.round(fh / 2 - cy), w, h);
    camera.updateProjectionMatrix();
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastT) / 1000));
    lastT = now;
    time += dt;
    resize();
    if (!dragging) { spinVel *= Math.exp(-6 * dt); spin += spinVel; spin -= spin * (1 - Math.exp(-1.6 * dt)); }
    fake.yaw = Math.PI + spin;   // yaw PI = facing the camera
    avatar.update(fake, dt, { visible: true, groundedY: 0, weapon: sel, swing: 0, kick: 0, firing: false, riding: null, running: true, hammer: null });

    for (let n = 0; n < tuftData.length; n++) {
      const t = tuftData[n];
      const sway = Math.sin(time * 1.6 + t.ph + t.x * 0.35) * 0.09;
      dummy.position.set(t.x, 0, t.z);
      dummy.rotation.set(sway * 0.6, t.ry, sway);
      dummy.scale.set(1, t.s, 1);
      dummy.updateMatrix();
      tufts.setMatrixAt(n, dummy.matrix);
    }
    tufts.instanceMatrix.needsUpdate = true;
    for (const c of clouds) { c.position.x += c.userData.v * dt; if (c.position.x > 60) c.position.x = -60; }
    renderer.render(scene, camera);
  }

  /* ------------------------------------------------------------ open / close */
  function open() {
    if (opened) return;
    opened = true;
    slots = getSlots().slice();
    const cur = getCurrent();
    sel = slots.includes(cur) ? cur : slots.find((s) => s != null);
    panel.hidden = false;
    overlay.classList.add('inventory-open');
    refresh();
    if (!renderer) {
      try { buildScene(); } catch (err) { console.warn('Inventory 3D view unavailable:', err); renderer = null; panel.classList.add('no3d'); }
    }
    if (renderer) { sizeKey = ''; lastT = performance.now(); cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
    requestAnimationFrame(() => closeBtn.focus({ preventScroll: true }));
  }
  function close(returnFocus = true) {
    if (!opened) return;
    opened = false;
    cancelAnimationFrame(raf);
    panel.hidden = true;
    overlay.classList.remove('inventory-open');
    // whatever you were holding in the inventory is what you start with
    if (slots.includes(sel)) equip(sel);
    if (returnFocus) openBtn.focus({ preventScroll: true });
  }

  window.addEventListener('resize', () => { sizeKey = ''; });
  refresh();

  return { open, close, isOpen: () => opened, refresh };
}
