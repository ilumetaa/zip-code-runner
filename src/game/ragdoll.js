import * as THREE from 'three';

/*
 * Verlet ragdoll for the chrome avatar.
 *
 * Fifteen point masses joined by distance constraints are simulated against the voxel world. Every
 * frame the avatar's skeleton is posed from those points, so the body tumbles, bounces off walls and
 * the floor and comes to rest in a heap. The simulating client streams the point positions, so other
 * players see exactly the same ragdoll (see multiplayer.js).
 */

const SCALE = 0.94;
const BIND = {
  hips: [0, 1.02, 0], neck: [0, 1.48, 0], head: [0, 1.66, 0],
  shoulderL: [-0.21, 1.40, 0], elbowL: [-0.28, 1.10, 0], wristL: [-0.33, 0.80, 0],
  shoulderR: [0.21, 1.40, 0], elbowR: [0.28, 1.10, 0], wristR: [0.33, 0.80, 0],
  hipL: [-0.085, 1.00, 0], kneeL: [-0.135, 0.54, 0], ankleL: [-0.18, 0.11, 0],
  hipR: [0.085, 1.00, 0], kneeR: [0.135, 0.54, 0], ankleR: [0.18, 0.11, 0],
};
// point name -> skeleton joint it follows
const POINTS = [
  ['head', 'head'], ['neck', 'neck'], ['pelvis', 'hips'],
  ['shL', 'shoulderL'], ['shR', 'shoulderR'], ['elL', 'elbowL'], ['elR', 'elbowR'], ['haL', 'wristL'], ['haR', 'wristR'],
  ['hpL', 'hipL'], ['hpR', 'hipR'], ['knL', 'kneeL'], ['knR', 'kneeR'], ['ftL', 'ankleL'], ['ftR', 'ankleR'],
];
export const RAG_POINTS = POINTS.length;
const IX = Object.fromEntries(POINTS.map(([n], i) => [n, i]));
const JOINT = Object.fromEntries(POINTS.map(([n, j]) => [n, BIND[j]]));
const dist = (a, b) => Math.hypot(JOINT[a][0] - JOINT[b][0], JOINT[a][1] - JOINT[b][1], JOINT[a][2] - JOINT[b][2]) * SCALE;

const RIGID = [];
const torso = ['neck', 'pelvis', 'shL', 'shR', 'hpL', 'hpR'];
for (let i = 0; i < torso.length; i++) for (let j = i + 1; j < torso.length; j++) RIGID.push([IX[torso[i]], IX[torso[j]], dist(torso[i], torso[j]), 1]);
for (const a of ['neck', 'shL', 'shR']) RIGID.push([IX.head, IX[a], dist('head', a), 0.9]);
const LIMBS = [['shL', 'elL'], ['elL', 'haL'], ['shR', 'elR'], ['elR', 'haR'], ['hpL', 'knL'], ['knL', 'ftL'], ['hpR', 'knR'], ['knR', 'ftR']];
for (const [a, b] of LIMBS) RIGID.push([IX[a], IX[b], dist(a, b), 1]);
// minimum-distance rules keep knees and elbows from folding all the way through themselves
const MINS = [['hpL', 'ftL', 0.34], ['hpR', 'ftR', 0.34], ['shL', 'haL', 0.28], ['shR', 'haR', 0.28], ['hpL', 'hpR', 0.12], ['knL', 'knR', 0.14]];

const _v = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0);

const BONE_ORDER = [
  'hips', 'spine', 'chest', 'neck', 'head', 'shoulderL', 'elbowL', 'wristL', 'shoulderR', 'elbowR', 'wristR',
  'hipL', 'kneeL', 'ankleL', 'hipR', 'kneeR', 'ankleR',
];
const BONE_PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  shoulderL: 'chest', elbowL: 'shoulderL', wristL: 'elbowL', shoulderR: 'chest', elbowR: 'shoulderR', wristR: 'elbowR',
  hipL: 'hips', kneeL: 'hipL', ankleL: 'kneeL', hipR: 'hips', kneeR: 'hipR', ankleR: 'kneeR',
};

const bindDir = (from, to) => new THREE.Vector3(BIND[to][0] - BIND[from][0], BIND[to][1] - BIND[from][1], BIND[to][2] - BIND[from][2]).normalize();
const BIND_DIR = {
  shoulderL: bindDir('shoulderL', 'elbowL'), elbowL: bindDir('elbowL', 'wristL'),
  shoulderR: bindDir('shoulderR', 'elbowR'), elbowR: bindDir('elbowR', 'wristR'),
  hipL: bindDir('hipL', 'kneeL'), kneeL: bindDir('kneeL', 'ankleL'),
  hipR: bindDir('hipR', 'kneeR'), kneeR: bindDir('kneeR', 'ankleR'),
};

/**
 * Poses a skeleton from 15 world-space points (flat array of 45 numbers). Used both by the local simulation
 * and to display ragdolls streamed from other players.
 */
export function poseAvatarFromPoints(avatar, P) {
  const root = avatar.root, bones = avatar.bones;
  const pt = (n, out) => out.set(P[IX[n] * 3], P[IX[n] * 3 + 1], P[IX[n] * 3 + 2]);
  const pelvis = pt('pelvis', _a);
  root.quaternion.identity();
  root.rotation.set(0, 0, 0);
  root.position.set(pelvis.x - BIND.hips[0] * SCALE, pelvis.y - BIND.hips[1] * SCALE, pelvis.z - BIND.hips[2] * SCALE);

  // torso frame
  const up = pt('neck', _b).sub(pelvis).normalize();
  const right = pt('shR', _c).sub(pt('shL', _v)).normalize();
  right.addScaledVector(up, -right.dot(up)).normalize();
  const fwd = _v.crossVectors(right, up).normalize();
  _m.makeBasis(right, up, fwd);
  const torsoQ = new THREE.Quaternion().setFromRotationMatrix(_m);

  const world = {};
  world.hips = world.spine = world.chest = world.neck = torsoQ;
  const arc = (bind, from, to) => {
    const d = pt(to, _b).sub(pt(from, _c));
    if (d.lengthSq() < 1e-8) return new THREE.Quaternion();
    return new THREE.Quaternion().setFromUnitVectors(bind, d.normalize());
  };
  world.head = arc(UP, 'neck', 'head');
  world.shoulderL = arc(BIND_DIR.shoulderL, 'shL', 'elL');
  world.elbowL = world.wristL = arc(BIND_DIR.elbowL, 'elL', 'haL');
  world.shoulderR = arc(BIND_DIR.shoulderR, 'shR', 'elR');
  world.elbowR = world.wristR = arc(BIND_DIR.elbowR, 'elR', 'haR');
  world.hipL = arc(BIND_DIR.hipL, 'hpL', 'knL');
  world.kneeL = world.ankleL = arc(BIND_DIR.kneeL, 'knL', 'ftL');
  world.hipR = arc(BIND_DIR.hipR, 'hpR', 'knR');
  world.kneeR = world.ankleR = arc(BIND_DIR.kneeR, 'knR', 'ftR');

  for (const name of BONE_ORDER) {
    const parent = BONE_PARENT[name];
    if (parent) _pq.copy(world[parent]).invert(); else _pq.identity();
    bones[name].quaternion.copy(_pq).multiply(world[name]);
  }
  root.updateMatrixWorld(true);
}

export function resetAvatarPose(avatar) {
  for (const name of BONE_ORDER) avatar.bones[name].quaternion.identity();
  avatar.root.quaternion.identity();
}

export function createRagdoll(avatar, world) {
  const N = POINTS.length;
  const pos = new Float32Array(N * 3), prev = new Float32Array(N * 3), last = new Float32Array(N * 3);
  let active = false, age = 0, rest = 0, acc = 0;
  const out = new Float32Array(N * 3);

  function start(impulse, spin = 1) {
    avatar.root.updateMatrixWorld(true);
    for (let i = 0; i < N; i++) {
      avatar.bones[POINTS[i][1]].getWorldPosition(_v);
      pos[i * 3] = _v.x; pos[i * 3 + 1] = _v.y; pos[i * 3 + 2] = _v.z;
    }
    // keep every point above ground
    for (let i = 0; i < N; i++) if (pos[i * 3 + 1] < 0.06) pos[i * 3 + 1] = 0.06;
    last.set(pos);
    const vx = impulse.x * 0.016, vy = impulse.y * 0.016, vz = impulse.z * 0.016;
    // random tumble about the centre of mass
    const wx = (Math.random() - 0.5) * 9 * spin, wy = (Math.random() - 0.5) * 5 * spin, wz = (Math.random() - 0.5) * 9 * spin;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < N; i++) { cx += pos[i * 3]; cy += pos[i * 3 + 1]; cz += pos[i * 3 + 2]; }
    cx /= N; cy /= N; cz /= N;
    for (let i = 0; i < N; i++) {
      const rx = pos[i * 3] - cx, ry = pos[i * 3 + 1] - cy, rz = pos[i * 3 + 2] - cz;
      const sx = (wy * rz - wz * ry) * 0.016, sy = (wz * rx - wx * rz) * 0.016, sz = (wx * ry - wy * rx) * 0.016;
      prev[i * 3] = pos[i * 3] - vx - sx; prev[i * 3 + 1] = pos[i * 3 + 1] - vy - sy; prev[i * 3 + 2] = pos[i * 3 + 2] - vz - sz;
    }
    active = true; age = 0; rest = 0; acc = 0;
  }

  function constrain() {
    for (let it = 0; it < 6; it++) {
      for (const [a, b, len, k] of RIGID) {
        const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2], bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
        let dx = bx - ax, dy = by - ay, dz = bz - az;
        const d = Math.hypot(dx, dy, dz) || 1e-6, diff = (d - len) / d * 0.5 * k;
        dx *= diff; dy *= diff; dz *= diff;
        pos[a * 3] += dx; pos[a * 3 + 1] += dy; pos[a * 3 + 2] += dz;
        pos[b * 3] -= dx; pos[b * 3 + 1] -= dy; pos[b * 3 + 2] -= dz;
      }
      for (const [an, bn, min] of MINS) {
        const a = IX[an], b = IX[bn];
        let dx = pos[b * 3] - pos[a * 3], dy = pos[b * 3 + 1] - pos[a * 3 + 1], dz = pos[b * 3 + 2] - pos[a * 3 + 2];
        const d = Math.hypot(dx, dy, dz) || 1e-6;
        if (d >= min) continue;
        const diff = (d - min) / d * 0.5;
        dx *= diff; dy *= diff; dz *= diff;
        pos[a * 3] += dx; pos[a * 3 + 1] += dy; pos[a * 3 + 2] += dz;
        pos[b * 3] -= dx; pos[b * 3 + 1] -= dy; pos[b * 3 + 2] -= dz;
      }
      collide(false);
    }
  }

  function collide(final) {
    for (let i = 0; i < N; i++) {
      const o = i * 3;
      let x = pos[o], y = pos[o + 1], z = pos[o + 2];
      const rad = i === 0 ? 0.14 : 0.08;
      const hitGround = y < rad;
      if (hitGround) y = rad;
      if (!hitGround && !world.solidAt(x, y - rad * 0.6, z) && !world.solidAt(x, y + rad * 0.4, z)) { last[o] = x; last[o + 1] = y; last[o + 2] = z; continue; }
      let cx = last[o], cy = last[o + 1], cz = last[o + 2];
      let vx = pos[o] - prev[o], vy = pos[o + 1] - prev[o + 1], vz = pos[o + 2] - prev[o + 2];
      let bx = false, by = hitGround, bz = false;
      const solid = (px, py, pz) => world.solidAt(px, py - rad * 0.6, pz) || world.solidAt(px, py + rad * 0.4, pz) || py < rad;
      if (!solid(x, cy, cz)) cx = x; else bx = true;
      if (!solid(cx, cy, z)) cz = z; else bz = true;
      if (!solid(cx, y, cz)) cy = y; else by = true;
      if (solid(cx, cy, cz)) cy += 0.06;
      pos[o] = cx; pos[o + 1] = Math.max(rad, cy); pos[o + 2] = cz;
      if (bx) vx *= -0.25; if (by) vy *= -0.2; if (bz) vz *= -0.25;
      if (bx || by || bz) { const f = by ? 0.78 : 0.9; if (!bx) vx *= f; if (!bz) vz *= f; if (!by) vy *= 0.95; }
      prev[o] = pos[o] - vx; prev[o + 1] = pos[o + 1] - vy; prev[o + 2] = pos[o + 2] - vz;
      last[o] = pos[o]; last[o + 1] = pos[o + 1]; last[o + 2] = pos[o + 2];
    }
  }

  function step(dt) {
    const g = 22 * dt * dt;
    for (let i = 0; i < N * 3; i++) {
      const v = (pos[i] - prev[i]) * 0.992;
      prev[i] = pos[i];
      pos[i] += v;
      if (i % 3 === 1) pos[i] -= g;
    }
    constrain();
    collide(true);
  }

  function update(dt) {
    if (!active) return;
    age += dt; acc += Math.min(dt, 0.05);
    let maxV = 0;
    while (acc >= 1 / 60) { acc -= 1 / 60; step(1 / 60); }
    for (let i = 0; i < N * 3; i++) maxV = Math.max(maxV, Math.abs(pos[i] - prev[i]));
    rest = maxV < 0.0035 ? rest + dt : 0;
    poseAvatarFromPoints(avatar, pos);
  }

  function stop() { active = false; resetAvatarPose(avatar); }
  function snapshot() { for (let i = 0; i < N * 3; i++) out[i] = Math.round(pos[i] * 100) / 100; return Array.from(out); }

  return {
    start, update, stop, snapshot, pos,
    get active() { return active; },
    get age() { return age; },
    get restTime() { return rest; },
    pelvis: (o) => o.set(pos[IX.pelvis * 3], pos[IX.pelvis * 3 + 1], pos[IX.pelvis * 3 + 2]),
    lowest: () => { let m = 1e9; for (let i = 0; i < N; i++) m = Math.min(m, pos[i * 3 + 1]); return m; },
  };
}
