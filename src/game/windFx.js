/*
 * Wind & speed effects for fast movement (long falls, sprint-jumps off rockets, fast driving).
 *
 *  - 3D wind streaks: thin additive-ish ribbons parked in the world around the camera. As the camera
 *    plunges through them they stretch along the velocity vector, giving real parallax.
 *  - Pixel-art speed lines: a low-resolution 2D canvas overlay with radial lines that rush outward.
 *  - Impact burst: a short ring of gold/white radial lines used when the hammer lands a slam.
 *  - Wind audio: looped filtered noise whose pitch and volume follow the speed.
 */

const STREAKS = 170;
const AHEAD = 46;        // how far in front of the camera (along velocity) streaks respawn
const BEHIND = 8;        // streaks further behind the camera than this are recycled
const SPEED_LINES = 110;

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function createWindFx({ THREE, scene, camera, audio }) {
  /* ---------------------------------- 3D streaks ---------------------------------- */
  const geo = new THREE.BoxGeometry(0.02, 1, 0.02);
  const alphaAttr = new THREE.InstancedBufferAttribute(new Float32Array(STREAKS), 1);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('aAlpha', alphaAttr);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: `
      attribute float aAlpha;
      varying float vA;
      varying float vY;
      void main() {
        vA = aAlpha;
        vY = position.y + 0.5;
        gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying float vA;
      varying float vY;
      void main() {
        float fade = sin(3.14159265 * clamp(vY, 0.0, 1.0));
        gl_FragColor = vec4(0.86, 0.94, 1.0, vA * fade);
      }`,
  });
  const mesh = new THREE.InstancedMesh(geo, mat, STREAKS);
  mesh.frustumCulled = false;
  mesh.renderOrder = 6;
  mesh.visible = false;
  scene.add(mesh);

  const sx = new Float32Array(STREAKS), sy = new Float32Array(STREAKS), sz = new Float32Array(STREAKS);
  const sLen = new Float32Array(STREAKS), sAlpha = new Float32Array(STREAKS);
  const dir = new THREE.Vector3(0, -1, 0);
  const wantDir = new THREE.Vector3(0, -1, 0);
  const side = new THREE.Vector3(), up2 = new THREE.Vector3();
  const quat = new THREE.Quaternion(), mtx = new THREE.Matrix4(), pos = new THREE.Vector3(), scl = new THREE.Vector3();
  const Y = new THREE.Vector3(0, 1, 0);

  function respawn(n, along) {
    // random point in a ring around the travel axis, kept outside the very centre of the view
    const a = Math.random() * Math.PI * 2;
    const r = 1.6 + Math.pow(Math.random(), 0.7) * 11;
    const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
    side.set(1, 0, 0);
    if (Math.abs(dir.x) > 0.9) side.set(0, 0, 1);
    side.cross(dir).normalize();
    up2.crossVectors(dir, side);
    sx[n] = cx + dir.x * along + (side.x * Math.cos(a) + up2.x * Math.sin(a)) * r;
    sy[n] = cy + dir.y * along + (side.y * Math.cos(a) + up2.y * Math.sin(a)) * r;
    sz[n] = cz + dir.z * along + (side.z * Math.cos(a) + up2.z * Math.sin(a)) * r;
    sLen[n] = 0.55 + Math.random() * 0.9;
    sAlpha[n] = 0.3 + Math.random() * 0.7;
  }
  for (let n = 0; n < STREAKS; n++) respawn(n, -BEHIND + Math.random() * (AHEAD + BEHIND));

  /* ---------------------------------- speed lines (2D) ---------------------------------- */
  const canvas = document.createElement('canvas');
  canvas.id = 'speedlines';
  const ctx = canvas.getContext('2d');
  const PIXEL = 3; // CSS px per canvas px: chunky lines match the game's pixel-art UI
  let cw = 1, ch = 1;
  function resizeCanvas() {
    cw = Math.max(64, Math.ceil(window.innerWidth / PIXEL));
    ch = Math.max(64, Math.ceil(window.innerHeight / PIXEL));
    canvas.width = cw; canvas.height = ch;
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas);
  const hud = document.getElementById('hud');
  if (hud && hud.parentNode) hud.parentNode.insertBefore(canvas, hud); else document.body.appendChild(canvas);

  const lines = [];
  for (let n = 0; n < SPEED_LINES; n++) lines.push({ a: 0, r: 0, len: 0, life: 0, max: 1, w: 1, tone: 0, spd: 1 });
  function resetLine(l, wi, fresh) {
    l.a = Math.random() * Math.PI * 2;
    l.r = (0.36 - 0.17 * wi) + Math.random() * 0.34;
    l.len = (0.08 + 0.3 * wi) * (0.35 + Math.random() * 0.65);
    l.max = 0.14 + Math.random() * 0.2;
    l.life = fresh ? Math.random() * l.max : 0;
    l.w = 0.6 + Math.random() * 1.4 + wi * 1.1;
    l.tone = Math.random();
    l.spd = 0.8 + Math.random() * 1.8;
  }
  for (const l of lines) resetLine(l, 0.5, true);

  // impact burst: radial rays shoved outward from the centre when a slam lands
  const burst = { t: 0, dur: 0, power: 0, rays: [] };

  let cleared = true;
  function drawLines(dt, wi) {
    const burstOn = burst.t < burst.dur;
    if (wi < 0.015 && !burstOn) {
      if (!cleared) { ctx.clearRect(0, 0, cw, ch); cleared = true; }
      return;
    }
    cleared = false;
    ctx.clearRect(0, 0, cw, ch);
    const cx = cw / 2, cy = ch / 2, D = Math.hypot(cw, ch) / 2;

    if (wi >= 0.015) {
      // soft edge rush: a thin ring of tint at the screen border
      const g = ctx.createRadialGradient(cx, cy, D * 0.55, cx, cy, D);
      g.addColorStop(0, 'rgba(210,232,255,0)');
      g.addColorStop(1, `rgba(210,232,255,${(0.1 + 0.2 * wi) * Math.min(1, wi * 1.4)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, cw, ch);

      const active = Math.floor(SPEED_LINES * (0.22 + 0.78 * Math.min(1, wi)));
      for (let n = 0; n < active; n++) {
        const l = lines[n];
        l.life += dt;
        if (l.life >= l.max) resetLine(l, wi, false);
        const k = l.life / l.max;
        const drift = l.r + k * l.spd * (0.1 + 0.25 * wi);
        const r0 = drift * D, r1 = (drift + l.len * (0.5 + 0.5 * k)) * D;
        const ca = Math.cos(l.a), sa = Math.sin(l.a);
        const alpha = Math.sin(Math.PI * k) * (0.28 + 0.6 * Math.min(1, wi));
        if (alpha < 0.02) continue;
        const px = -sa * l.w * 0.5, py = ca * l.w * 0.5;
        ctx.fillStyle = l.tone > 0.78 ? `rgba(160,215,255,${alpha})` : `rgba(255,255,255,${alpha})`;
        ctx.beginPath();
        ctx.moveTo(cx + ca * r0, cy + sa * r0);
        ctx.lineTo(cx + ca * r1 + px, cy + sa * r1 + py);
        ctx.lineTo(cx + ca * r1 - px, cy + sa * r1 - py);
        ctx.closePath();
        ctx.fill();
      }
    }

    if (burstOn) {
      burst.t += dt;
      const k = clamp(burst.t / burst.dur, 0, 1);
      const ease = 1 - (1 - k) * (1 - k);
      const fade = 1 - k;
      for (const ray of burst.rays) {
        const r0 = (ray.r0 + ease * ray.travel) * D;
        const r1 = r0 + ray.len * D * (1 - k * 0.5);
        const ca = Math.cos(ray.a), sa = Math.sin(ray.a);
        const px = -sa * ray.w * 0.5, py = ca * ray.w * 0.5;
        ctx.fillStyle = ray.gold ? `rgba(255,214,110,${fade * 0.95})` : `rgba(255,255,255,${fade})`;
        ctx.beginPath();
        ctx.moveTo(cx + ca * r0, cy + sa * r0);
        ctx.lineTo(cx + ca * r1 + px, cy + sa * r1 + py);
        ctx.lineTo(cx + ca * r1 - px, cy + sa * r1 - py);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  function triggerBurst(power) {
    const p = clamp(power, 0.1, 2.5);
    burst.t = 0;
    burst.dur = 0.3 + p * 0.22;
    burst.power = p;
    burst.rays.length = 0;
    const n = Math.floor(34 + p * 40);
    for (let i = 0; i < n; i++) {
      burst.rays.push({
        a: (i / n) * Math.PI * 2 + Math.random() * 0.12,
        r0: 0.05 + Math.random() * 0.2,
        travel: 0.35 + Math.random() * (0.4 + 0.25 * p),
        len: 0.1 + Math.random() * (0.18 + 0.12 * p),
        w: 1 + Math.random() * (1.5 + p * 1.5),
        gold: Math.random() < 0.45,
      });
    }
  }

  /* ---------------------------------- audio ---------------------------------- */
  let nodes = null;
  function buildAudio() {
    const { AC, master, noiseBuf } = audio();
    if (!AC || !master || !noiseBuf) return null;
    const hiSrc = AC.createBufferSource(); hiSrc.buffer = noiseBuf; hiSrc.loop = true; hiSrc.playbackRate.value = 1.0;
    const hiBand = AC.createBiquadFilter(); hiBand.type = 'bandpass'; hiBand.frequency.value = 500; hiBand.Q.value = 0.55;
    const hiGain = AC.createGain(); hiGain.gain.value = 0;
    hiSrc.connect(hiBand); hiBand.connect(hiGain); hiGain.connect(master); hiSrc.start();
    const loSrc = AC.createBufferSource(); loSrc.buffer = noiseBuf; loSrc.loop = true; loSrc.playbackRate.value = 0.5;
    const loPass = AC.createBiquadFilter(); loPass.type = 'lowpass'; loPass.frequency.value = 160; loPass.Q.value = 0.7;
    const loGain = AC.createGain(); loGain.gain.value = 0;
    loSrc.connect(loPass); loPass.connect(loGain); loGain.connect(master); loSrc.start();
    return { AC, hiBand, hiGain, loGain, loPass };
  }

  /* ---------------------------------- per-frame ---------------------------------- */
  let wi = 0;          // smoothed intensity 0..1
  let gust = 0;
  let time = 0;

  /**
   * @param dt        real seconds
   * @param vel       {x,y,z} velocity of the viewer in m/s
   * @param strength  0..1 target intensity (already mapped from speed)
   * @returns         smoothed intensity so the caller can drive FOV / camera buffeting
   */
  function update(dt, vel, strength) {
    time += dt;
    wi += (strength - wi) * Math.min(1, (strength > wi ? 5 : 3.2) * dt);
    if (wi < 0.002) wi = 0;
    const speed = Math.hypot(vel.x, vel.y, vel.z);

    if (strength > 0.02 && speed > 0.5) {
      wantDir.set(vel.x / speed, vel.y / speed, vel.z / speed);
      dir.lerp(wantDir, Math.min(1, 6 * dt)).normalize();
    }

    // 3D streaks
    const show = wi > 0.03;
    mesh.visible = show;
    if (show) {
      quat.setFromUnitVectors(Y, dir);
      const cx = camera.position.x, cy = camera.position.y, cz = camera.position.z;
      const lenScale = clamp(speed * 0.085, 0.8, 4.2);
      for (let n = 0; n < STREAKS; n++) {
        let along = (sx[n] - cx) * dir.x + (sy[n] - cy) * dir.y + (sz[n] - cz) * dir.z;
        if (along < -BEHIND) { respawn(n, AHEAD * (0.85 + Math.random() * 0.15)); along = AHEAD; }
        const len = sLen[n] * lenScale;
        pos.set(sx[n], sy[n], sz[n]);
        scl.set(1, len, 1);
        mtx.compose(pos, quat, scl);
        mesh.setMatrixAt(n, mtx);
        // fade in far away, fade out as it whips past the lens
        const far = 1 - smooth(AHEAD * 0.6, AHEAD, along);
        const near = smooth(-1, 3.5, along);
        alphaAttr.array[n] = sAlpha[n] * wi * far * near * 0.85;
      }
      mesh.instanceMatrix.needsUpdate = true;
      alphaAttr.needsUpdate = true;
    }

    drawLines(dt, wi);

    // audio: gusting rush that rises in pitch and level with speed
    if (!nodes) nodes = buildAudio();
    if (nodes) {
      const { AC, hiBand, hiGain, loGain, loPass } = nodes;
      const t = AC.currentTime;
      gust += (Math.random() - 0.5) * dt * 6;
      gust = clamp(gust, -0.3, 0.3) * (1 - dt * 1.2);
      const g = wi * (1 + gust * 0.6 + Math.sin(time * 7.3) * 0.05);
      hiGain.gain.setTargetAtTime(Math.pow(Math.max(0, g), 1.35) * 0.55, t, 0.06);
      loGain.gain.setTargetAtTime(Math.pow(Math.max(0, g), 1.6) * 0.8, t, 0.09);
      hiBand.frequency.setTargetAtTime(380 + wi * 1900, t, 0.1);
      loPass.frequency.setTargetAtTime(120 + wi * 260, t, 0.1);
    }
    return wi;
  }

  return {
    update,
    triggerBurst,
    get intensity() { return wi; },
    reset() { wi = 0; burst.t = burst.dur = 0; mesh.visible = false; ctx.clearRect(0, 0, cw, ch); cleared = true; },
  };
}
