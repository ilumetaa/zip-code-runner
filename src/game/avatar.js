import * as THREE from 'three';

const damp = (a, b, lambda, dt) => a + (b - a) * (1 - Math.exp(-lambda * dt));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeIn = (t) => t * t;

// Bind pose, in metres. Proportions matched directly to the iconic chrome symbol figure:
// - A floating-style chrome sphere head
// - A thick, straight-sided torso (NO waist curve or hourglass indentation)
// - Thick capsule limbs with rounded dome ends (no fingers/mitten hands, no shoes)
// - Open A-frame leg stance with a clear inverted-V gap between the legs
// - Natural outward-flared arms with open space between arms and torso
const BIND = {
  hips: [0, 1.02, 0],
  spine: [0, 1.20, 0],
  chest: [0, 1.36, 0],
  neck: [0, 1.48, 0],
  head: [0, 1.66, 0],
  shoulderL: [-0.21, 1.40, 0],
  elbowL: [-0.28, 1.10, 0],
  wristL: [-0.33, 0.80, 0],
  shoulderR: [0.21, 1.40, 0],
  elbowR: [0.28, 1.10, 0],
  wristR: [0.33, 0.80, 0],
  hipL: [-0.085, 1.00, 0],
  kneeL: [-0.135, 0.54, 0],
  ankleL: [-0.18, 0.11, 0],
  hipR: [0.085, 1.00, 0],
  kneeR: [0.135, 0.54, 0],
  ankleR: [0.18, 0.11, 0],
};
const ORDER = [
  'hips', 'spine', 'chest', 'neck', 'head',
  'shoulderL', 'elbowL', 'wristL',
  'shoulderR', 'elbowR', 'wristR',
  'hipL', 'kneeL', 'ankleL',
  'hipR', 'kneeR', 'ankleR',
];
const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', neck: 'chest', head: 'neck',
  shoulderL: 'chest', elbowL: 'shoulderL', wristL: 'elbowL',
  shoulderR: 'chest', elbowR: 'shoulderR', wristR: 'elbowR',
  hipL: 'hips', kneeL: 'hipL', ankleL: 'kneeL',
  hipR: 'hips', kneeR: 'hipR', ankleR: 'kneeR',
};
const IDX = Object.fromEntries(ORDER.map((n, i) => [n, i]));

// Creates a smooth Three.js CapsuleGeometry oriented between point A and point B
function makeCapsuleBetween(a, b, r, radial = 24, capRings = 12) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const center = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const geo = new THREE.CapsuleGeometry(r, Math.max(0.001, len), capRings, radial);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  geo.applyQuaternion(q);
  geo.translate(center.x, center.y, center.z);
  return geo;
}

function studioEnvironment(renderer) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const g = c.getContext('2d');
  // High-contrast studio: mid-grey to dark falloff cut by crisp white softbox panels
  const sky = g.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#a2adb8');
  sky.addColorStop(0.34, '#606a77');
  sky.addColorStop(0.5, '#353b45');
  sky.addColorStop(0.54, '#1b1f26');
  sky.addColorStop(1, '#0c0e12');
  g.fillStyle = sky;
  g.fillRect(0, 0, 1024, 512);

  const blob = (x, y, r, color, alpha) => {
    const rg = g.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, color);
    rg.addColorStop(0.55, color);
    rg.addColorStop(1, 'rgba(255,255,255,0)');
    g.globalAlpha = alpha;
    g.fillStyle = rg;
    g.fillRect(x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 1;
  };
  blob(285, 70, 165, '#ffffff', 1);       // key softbox
  blob(742, 132, 74, '#eaf2ff', 0.95);    // cool rim strip
  blob(60, 190, 52, '#cfd9e6', 0.5);      // weak fill
  blob(520, 452, 200, '#4a4136', 0.8);    // warm floor bounce

  const tex = new THREE.CanvasTexture(c);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromEquirectangular(tex);
  tex.dispose();
  pmrem.dispose();
  return target.texture;
}

export function createAvatar(scene, renderer, weaponModels) {
  const envMap = studioEnvironment(renderer);
  const chrome = new THREE.MeshPhysicalMaterial({
    color: 0xc8ced6,
    metalness: 1,
    roughness: 0.15,
    envMap,
    envMapIntensity: 1.4,
  });

  const root = new THREE.Group();
  root.name = 'Chrome player';
  root.scale.setScalar(0.94);
  scene.add(root);

  const bones = {};
  for (const name of ORDER) {
    const bone = new THREE.Bone();
    bone.name = name;
    const p = BIND[name], parent = PARENT[name];
    const base = parent ? BIND[parent] : [0, 0, 0];
    bone.position.set(p[0] - base[0], p[1] - base[1], p[2] - base[2]);
    bones[name] = bone;
    (parent ? bones[parent] : root).add(bone);
  }

  // ---- merged, skinned chrome shell ----------------------------------
  const positions = [], normals = [], skinIndex = [], skinWeight = [], indices = [];

  function addPart(geometry, weightFn) {
    const pos = geometry.attributes.position, nor = geometry.attributes.normal;
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      positions.push(x, y, z);
      normals.push(nor.getX(i), nor.getY(i), nor.getZ(i));
      const w = weightFn(x, y, z);
      let total = 0;
      for (const item of w) total += item[1];
      for (let k = 0; k < 4; k++) {
        skinIndex.push(w[k] ? w[k][0] : 0);
        skinWeight.push(w[k] ? w[k][1] / total : 0);
      }
    }
    const idx = geometry.index;
    for (let i = 0; i < idx.count; i++) indices.push(base + idx.getX(i));
    geometry.dispose();
  }

  const fixed = (name) => () => [[IDX[name], 1]];

  // 1. STRAIGHT-SIDED THICK TORSO CAPSULE (NO WAIST CURVE)
  const torsoGeo = new THREE.CapsuleGeometry(0.20, 0.26, 16, 32);
  torsoGeo.scale(1.05, 1, 0.85); // Width: 0.42m, Depth: 0.34m, Straight sides
  torsoGeo.translate(0, 1.22, 0); // Reaches from Y=0.96 to Y=1.48
  addPart(torsoGeo, (_x, y, _z) => {
    if (y <= 1.10) return [[IDX.hips, 1]];
    if (y < 1.28) { const t = (y - 1.10) / 0.18; return [[IDX.hips, 1 - t], [IDX.spine, t]]; }
    if (y < 1.42) { const t = (y - 1.28) / 0.14; return [[IDX.spine, 1 - t], [IDX.chest, t]]; }
    return [[IDX.chest, 1]];
  });

  // 2. HEAD: A spherical chrome ball floating slightly above the shoulders
  const headGeo = new THREE.SphereGeometry(0.160, 36, 26);
  headGeo.translate(BIND.head[0], BIND.head[1], BIND.head[2]);
  addPart(headGeo, fixed('head'));

  // Hidden neck inside collar
  const neckGeo = new THREE.CylinderGeometry(0.052, 0.056, 0.08, 20);
  neckGeo.translate(0, 1.48, 0);
  addPart(neckGeo, (_x, y, _z) => {
    const t = clamp((y - 1.44) / 0.08, 0, 1);
    return [[IDX.chest, 1 - t], [IDX.neck, t]];
  });

  // 3. THICK CAPSULE ARMS
  for (const side of ['L', 'R']) {
    const sName = 'shoulder' + side, eName = 'elbow' + side, wName = 'wrist' + side;
    const sPt = new THREE.Vector3(...BIND[sName]);
    const ePt = new THREE.Vector3(...BIND[eName]);
    const wPt = new THREE.Vector3(...BIND[wName]);

    // Upper arm capsule
    const upperGeo = makeCapsuleBetween(sPt, ePt, 0.092, 24, 12);
    addPart(upperGeo, (_x, y, _z) => {
      if (y >= 1.20) return [[IDX[sName], 1]];
      const t = clamp((y - 1.05) / 0.15, 0, 1);
      return [[IDX[sName], t], [IDX[eName], 1 - t]];
    });

    // Lower arm capsule (ends in rounded dome, no fingers/mitten)
    const lowerGeo = makeCapsuleBetween(ePt, wPt, 0.086, 24, 12);
    addPart(lowerGeo, fixed(eName));
  }

  // 4. THICK CAPSULE LEGS IN A-FRAME STANCE
  for (const side of ['L', 'R']) {
    const hName = 'hip' + side, kName = 'knee' + side, aName = 'ankle' + side;
    const hPt = new THREE.Vector3(...BIND[hName]);
    const kPt = new THREE.Vector3(...BIND[kName]);
    const aPt = new THREE.Vector3(...BIND[aName]);

    // Thigh capsule (thick, nests inside bottom of torso)
    const thighGeo = makeCapsuleBetween(hPt, kPt, 0.108, 24, 12);
    addPart(thighGeo, (_x, y, _z) => {
      if (y >= 0.64) return [[IDX[hName], 1]];
      const t = clamp((y - 0.48) / 0.16, 0, 1);
      return [[IDX[hName], t], [IDX[kName], 1 - t]];
    });

    // Shin capsule (thick, ends in rounded dome touching the ground, no shoes)
    const shinGeo = makeCapsuleBetween(kPt, aPt, 0.102, 24, 12);
    addPart(shinGeo, fixed(kName));
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeight, 4));
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();

  const body = new THREE.SkinnedMesh(geometry, chrome);
  body.name = 'Chrome body';
  body.frustumCulled = false;
  root.add(body);
  root.updateMatrixWorld(true);
  body.bind(new THREE.Skeleton(ORDER.map((n) => bones[n])));

  const armLength = {
    upper: new THREE.Vector3(...BIND.shoulderL).distanceTo(new THREE.Vector3(...BIND.elbowL)) * root.scale.x,
    fore: new THREE.Vector3(...BIND.elbowL).distanceTo(new THREE.Vector3(...BIND.wristL)) * root.scale.x,
  };

  // ---- tool in the right hand -----------------------------------------
  const toolGrip = new THREE.Group();
  toolGrip.position.set(0.01, -0.085, -0.012);
  bones.wristR.add(toolGrip);
  const tools = weaponModels.map((source) => {
    const copy = source.clone(true);
    copy.scale.setScalar(0.8);
    toolGrip.add(copy);
    return copy;
  });
  const hammerPivot = tools[0]?.getObjectByName('hammerPivot') || null;
  const hammerPivotRestY = hammerPivot ? hammerPivot.position.y : 0.22;
  const supportGrip = new THREE.Object3D();
  toolGrip.add(supportGrip);

  // ---- contact shadow --------------------------------------------------
  const shadowCanvas = document.createElement('canvas');
  shadowCanvas.width = shadowCanvas.height = 64;
  const sc = shadowCanvas.getContext('2d');
  const grad = sc.createRadialGradient(32, 32, 2, 32, 32, 32);
  grad.addColorStop(0, 'rgba(14,18,24,.52)');
  grad.addColorStop(0.45, 'rgba(14,18,24,.26)');
  grad.addColorStop(1, 'rgba(14,18,24,0)');
  sc.fillStyle = grad;
  sc.fillRect(0, 0, 64, 64);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(1.30, 0.95),
    new THREE.MeshBasicMaterial({
      map: new THREE.CanvasTexture(shadowCanvas),
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.renderOrder = 3;
  scene.add(shadow);

  // ---- animation state -------------------------------------------------
  let clock = 0, phase = 0, smoothSpeed = 0, moveBlend = 0, airBlend = 0, heading = Math.PI, lastYaw = Math.PI;
  let turn = 0, lean = 0, land = 0, landVel = 0, wasGround = true, lastVy = 0;

  const ikTarget = new THREE.Vector3(), ikShoulder = new THREE.Vector3(), ikDir = new THREE.Vector3();
  const ikPole = new THREE.Vector3(), ikAxis = new THREE.Vector3(), ikUpper = new THREE.Vector3();
  const ikX = new THREE.Vector3(), ikY = new THREE.Vector3(), ikZ = new THREE.Vector3();
  const ikMatrix = new THREE.Matrix4(), ikQuat = new THREE.Quaternion(), parentQuat = new THREE.Quaternion();

  // Two-bone analytic IK for support hand on weapons
  function solveSupportArm(target) {
    const shoulder = bones.shoulderL, elbow = bones.elbowL;
    shoulder.getWorldPosition(ikShoulder);
    ikDir.subVectors(target, ikShoulder);
    const l1 = armLength.upper, l2 = armLength.fore;
    const raw = ikDir.length();
    const reach = (l1 + l2) * 0.88;
    if (raw > reach) target.copy(ikShoulder).addScaledVector(ikDir.divideScalar(raw), reach);
    const d = clamp(raw, Math.abs(l1 - l2) + 0.04, reach);
    ikDir.normalize();
    const a = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
    const bend = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2), -1, 1));

    ikPole.set(0, -1, 0.35).applyQuaternion(root.quaternion).normalize();
    ikAxis.crossVectors(ikDir, ikPole);
    if (ikAxis.lengthSq() < 1e-8) ikAxis.set(1, 0, 0);
    ikAxis.normalize();
    ikUpper.copy(ikDir).applyAxisAngle(ikAxis, a);

    ikX.copy(ikAxis).negate();
    ikY.copy(ikUpper).negate();
    ikZ.crossVectors(ikX, ikY).normalize();
    ikX.crossVectors(ikY, ikZ).normalize();
    ikMatrix.makeBasis(ikX, ikY, ikZ);
    ikQuat.setFromRotationMatrix(ikMatrix);
    shoulder.parent.getWorldQuaternion(parentQuat);
    shoulder.quaternion.copy(parentQuat.invert().multiply(ikQuat));
    elbow.rotation.set(bend, 0, 0);
    bones.wristL.rotation.set(0, 0, 0);
  }

  function update(player, dt, opts) {
    const { visible, groundedY = 0, weapon, swing, kick, firing, riding, running, hammer: ha = null } = opts;
    const step = Math.min(dt, 0.05);
    clock += step;

    const speed = Math.hypot(player.vx, player.vz);
    smoothSpeed = damp(smoothSpeed, !riding && running ? speed : 0, 6, step);
    const onFoot = !riding && running;
    const moveTarget = player.ground && onFoot ? clamp(smoothSpeed / 5.2, 0, 1.35) : 0;
    moveBlend = damp(moveBlend, moveTarget, 9, step);
    airBlend = damp(airBlend, !player.ground && !riding ? 1 : 0, 10, step);
    if (onFoot && player.ground) phase += smoothSpeed * 1.95 * step;

    const yawRate = wrap(player.yaw - lastYaw) / Math.max(step, 1e-3);
    lastYaw = player.yaw;
    turn = damp(turn, clamp(yawRate, -4, 4), 8, step);
    heading += wrap(player.yaw - heading) * (1 - Math.exp(-15 * step));

    if (player.ground && !wasGround && lastVy < -2.5 && !riding) landVel += Math.min(-lastVy, 14) * 0.55;
    wasGround = player.ground;
    lastVy = player.vy;
    landVel += (-land * 150 - landVel * 17) * step;
    land = clamp(land + landVel * step, -0.15, 1.1);

    const mv = moveBlend;
    const run = clamp(smoothSpeed / 8.2, 0, 1);
    const air = airBlend;
    const rise = clamp(player.vy / 7.5, 0, 1) * air;
    const fall = clamp(-player.vy / 9, 0, 1) * air;
    const s = Math.sin(phase);
    const breath = Math.sin(clock * 1.55);
    const shift = Math.sin(clock * 0.62);
    const strafe = clamp((Math.cos(player.yaw) * player.vx - Math.sin(player.yaw) * player.vz) / 6, -1, 1);
    const pitch = clamp(player.pitch, -1.2, 1.2);
    lean = damp(lean, strafe * mv, 8, step);

    root.position.set(player.x, player.y + 0.006, player.z);
    root.rotation.y = heading;

    const hips = bones.hips, spine = bones.spine, chest = bones.chest, neck = bones.neck, head = bones.head;
    const jumpLean = -rise * 0.06 + fall * 0.16;
    hips.position.y = BIND.hips[1] + 0.055 * mv * Math.abs(s) - land * 0.085 + breath * 0.004 * (1 - mv) - air * 0.012;
    hips.position.x = shift * 0.008 * (1 - mv) - 0.045 * mv * s;
    // Sledgehammer swing, subtle idle sway, dynamic idle spin & impact bounce
    const holding = weapon !== 0;
    const isHammer = weapon === 0 && !riding;
    let hammer = 0;
    if (swing > 0) {
      const p = clamp(swing / 0.38, 0, 1);
      if (p < 0.26) hammer = easeOut(p / 0.26);
      else if (p < 0.45) hammer = 1 - easeIn((p - 0.26) / 0.19) * 1.38;
      else if (p < 0.58) hammer = -0.38 - 0.05 * ((p - 0.45) / 0.13);
      else hammer = -0.43 * (1 - easeOut((p - 0.58) / 0.42));
    }
    const hImpact = isHammer && ha ? ha.impact * Math.cos(ha.impactT * 26) : 0;
    const hSwing = swing > 0 && isHammer ? hammer + hImpact * 0.24 : hammer;
    const hSide = ha && ha.swingSide < 0 ? -0.42 : 1;
    const hSpinPose = isHammer && ha ? ha.spinPose : 0;
    const hWristFlick = isHammer && ha ? ha.wristFlick : 0;
    const hAirReady = isHammer && ha && swing <= 0 ? ha.airReady : 0;
    const hSwayPitch = ha ? ha.swayPitch : Math.sin(clock * 1.62 + 0.4);
    const hSwayYaw = ha ? ha.swayYaw : Math.sin(clock * 0.94 + 0.9);
    const hSwayRoll = ha ? ha.swayRoll : Math.sin(clock * 1.25 - 0.55);
    const hSwayY = ha ? ha.swayY : Math.sin(clock * 2.5 - 0.35);
    const hIdleW = isHammer
      ? clamp(1 - mv * 1.4, 0, 1) * (1 - air) * (swing > 0 ? 0 : 1) * (1 - hSpinPose * 0.8)
      : 0;
    const swingCoil = isHammer && swing > 0 ? hSwing * 0.22 * hSide : 0;

    hips.rotation.y = damp(hips.rotation.y, s * 0.11 * mv - swingCoil * 0.45, 14, step);
    hips.rotation.z = damp(hips.rotation.z, -s * 0.035 * mv - lean * 0.05 + shift * 0.02 * (1 - mv), 12, step);
    hips.rotation.x = damp(hips.rotation.x, -0.03 * mv + jumpLean * 0.4 + (rise * -0.06 + fall * 0.12), 12, step);

    spine.rotation.x = damp(spine.rotation.x, 0.02 + 0.05 * run + land * 0.12 + jumpLean + (isHammer && swing > 0 ? -hSwing * 0.08 : 0), 12, step);
    spine.rotation.z = damp(spine.rotation.z, -lean * 0.05, 10, step);
    chest.rotation.x = damp(chest.rotation.x, 0.03 + 0.12 * run + land * 0.24 + breath * 0.014 * (1 - mv) - pitch * 0.16 + jumpLean + (isHammer && swing > 0 ? -hSwing * 0.14 : 0) - hAirReady * 0.12, 12, step);
    chest.rotation.y = damp(chest.rotation.y, -s * 0.13 * mv - turn * 0.02 - swingCoil - hSpinPose * 0.06, swing > 0 ? 22 : 12, step);
    chest.rotation.z = damp(chest.rotation.z, -lean * 0.09 - turn * 0.035 + (isHammer && swing > 0 ? hSwing * 0.07 * hSide : 0), 10, step);
    neck.rotation.x = damp(neck.rotation.x, -0.04 + pitch * 0.18 + jumpLean * 0.5, 10, step);
    head.rotation.x = damp(head.rotation.x, pitch * 0.3 + land * 0.12 + breath * 0.01 - hSpinPose * 0.04 + rise * -0.10 + fall * -0.05, 9, step);
    head.rotation.y = damp(head.rotation.y, s * 0.05 * mv + Math.sin(clock * 0.43) * 0.05 * (1 - mv) + turn * 0.03 - hSpinPose * 0.09, 6, step);
    head.rotation.z = damp(head.rotation.z, Math.sin(clock * 0.9) * 0.012 * (1 - mv) + hSwayRoll * 0.008 * hIdleW, 6, step);

    // legs: contralateral stride, knee flexion as the leg sweeps through mid-swing, planted feet
    const stride = 0.62 * mv;
    const legPose = (hip, knee, ankle, sign) => {
      const kPhase = sign > 0 ? phase : phase + Math.PI;
      const p = Math.sin(kPhase);
      const stanceGate = Math.cos(kPhase + 0.3);
      const groundHip = p * stride - 0.02;
      const airHip = rise * 0.55 + fall * 0.26 - 0.04;
      const hipTarget = (1 - air) * groundHip + air * airHip - (1 - air) * land * 0.12;
      const groundKnee = -(0.07 + Math.max(0, stanceGate) * (0.18 + 0.8 * mv));
      const airKnee = -(0.30 + rise * 0.30) - fall * 0.15;
      const kneeTarget = (1 - air) * groundKnee + air * airKnee - (1 - air) * land * 0.55;
      hip.rotation.x = damp(hip.rotation.x, hipTarget, 16, step);
      hip.rotation.z = damp(hip.rotation.z, sign * (0.02 + lean * 0.06), 12, step);
      knee.rotation.x = damp(knee.rotation.x, kneeTarget, 17, step);
      ankle.rotation.x = damp(ankle.rotation.x, clamp(-(hip.rotation.x + knee.rotation.x) * 0.75, -0.6, 0.7) + fall * 0.2, 14, step);
    };
    legPose(bones.hipL, bones.kneeL, bones.ankleL, 1);
    legPose(bones.hipR, bones.kneeR, bones.ankleR, -1);

    // arms / tool
    const swingAmp = 0.5 * mv;
    let rightX, rightZ, rightElbow, rightWristX = 0.05, leftX, leftZ, leftElbow, twoHanded = false;

    if (holding) {
      twoHanded = weapon !== 4;
      rightX = 0.62 + pitch * 0.75 + kick * 0.4 + hammer * 0.2;
      rightZ = 0.16;
      rightElbow = 0.62 - kick * 0.25;
      rightWristX = 0.1;
      leftX = 0.55 + pitch * 0.7;
      leftZ = -0.28;
      leftElbow = 0.7;
      if (weapon === 4) { // grenade
        rightX = 0.5 + kick * 1.9;
        rightElbow = 1.5 - kick * 1.2;
      }
    } else {
      // Natural idle arm flare with subtle organic hammer sway, raised idle spin flourish,
      // aerial slam poise, and weighted overhead two-handed swings
      const armAirX = rise * 1.15 - fall * 0.55;
      const armAirZ = air * (0.22 + fall * 0.28);
      rightX = -s * swingAmp + 0.06 + hSwing * 2.38 + armAirX
        + hSwayPitch * 0.042 * hIdleW + hSpinPose * 0.42 + hAirReady * 1.5;
      rightZ = 0.16 + mv * 0.03 + armAirZ
        + hSwayRoll * 0.028 * hIdleW + hSpinPose * 0.34 + (swing > 0 ? hSwing * 0.08 * hSide : 0);
      rightElbow = 0.04 + mv * 0.3 + Math.max(0, s) * 0.22 * mv + Math.max(0, hSwing) * 0.58
        + (0.04 + hSwayY * 0.034) * hIdleW + hSpinPose * 0.88 + Math.min(0, hWristFlick) * 0.18 + hAirReady * 0.52
        + air * (0.12 + rise * 0.32);
      rightWristX = 0.05
        + hSwayPitch * 0.065 * hIdleW
        + hWristFlick * 0.55
        + (swing > 0 ? Math.max(0, hSwing) * 0.24 - Math.max(0, -hSwing) * 0.3 : 0);
      leftX = s * swingAmp + 0.06 + hSwing * 2.0 + armAirX * 0.95
        - hSwayPitch * 0.015 * hIdleW + hAirReady * 0.82;
      leftZ = -0.16 - mv * 0.03 - armAirZ;
      leftElbow = 0.04 + mv * 0.3 + Math.max(0, -s) * 0.22 * mv + Math.max(0, hSwing) * 0.7 + hAirReady * 0.42
        + air * (0.12 + rise * 0.28);
      twoHanded = swing > 0;
    }

    const armRate = swing > 0 ? 32 : hSpinPose > 0.01 ? 18 : 15;
    bones.shoulderR.rotation.x = damp(bones.shoulderR.rotation.x, rightX, armRate, step);
    bones.shoulderR.rotation.z = damp(bones.shoulderR.rotation.z, rightZ, hSpinPose > 0.01 ? 16 : 13, step);
    bones.elbowR.rotation.x = damp(bones.elbowR.rotation.x, rightElbow, armRate, step);
    bones.wristR.rotation.x = damp(bones.wristR.rotation.x, rightWristX, hSpinPose > 0.01 || swing > 0 ? 24 : 12, step);

    if (!twoHanded) {
      bones.shoulderL.rotation.x = damp(bones.shoulderL.rotation.x, leftX, armRate, step);
      bones.shoulderL.rotation.z = damp(bones.shoulderL.rotation.z, leftZ, 13, step);
      bones.elbowL.rotation.x = damp(bones.elbowL.rotation.x, leftElbow, armRate, step);
      bones.wristL.rotation.x = damp(bones.wristL.rotation.x, 0.05, 12, step);
    }

    // the wrist keeps a held barrel level with the aim line; for the sledgehammer,
    // blend smoothly into an upright presentation angle during idle spin flourishes
    const armPitch = bones.shoulderR.rotation.x + bones.elbowR.rotation.x + bones.wristR.rotation.x
      + chest.rotation.x + spine.rotation.x + hips.rotation.x;
    if (weapon === 0) {
      const spinGripX = -armPitch - 0.16;
      const swingGripLag = swing > 0 ? Math.max(0, hSwing) * 0.18 - Math.max(0, -hSwing) * 0.22 + hImpact * 0.28 : 0;
      toolGrip.rotation.x = -2.47 + (spinGripX - (-2.47)) * hSpinPose + hSwayPitch * 0.085 * hIdleW + swingGripLag;
      toolGrip.rotation.y = hSwayYaw * 0.065 * hIdleW + (swing > 0 ? hSwing * 0.12 * hSide : 0);
      toolGrip.rotation.z = hSwayRoll * 0.08 * hIdleW - hSpinPose * 0.32;
      if (hammerPivot) {
        const sLift = ha ? ha.spinLift * 1.75 : 0;
        const sRx = ha ? ha.spinRotX + ha.equipRotX : 0;
        const sRy = ha ? ha.spinRotY : 0;
        const sRz = ha ? ha.spinRotZ : 0;
        hammerPivot.position.set(0, hammerPivotRestY + sLift, 0);
        hammerPivot.rotation.set(sRx, sRy, sRz);
      }
    } else {
      toolGrip.rotation.x = pitch - armPitch;
      toolGrip.rotation.y = 0;
      toolGrip.rotation.z = -bones.shoulderR.rotation.z;
      if (hammerPivot) {
        hammerPivot.position.set(0, hammerPivotRestY, 0);
        hammerPivot.rotation.set(0, 0, 0);
      }
    }
    supportGrip.position.set(0, weapon === 0 ? 0.15 : 0, weapon === 0 ? 0 : -0.15);

    const showTools = visible && !riding;
    tools.forEach((tool, i) => { tool.visible = showTools && i === weapon; });

    root.visible = visible && !riding;
    shadow.visible = visible && !riding;

    if (root.visible) {
      root.updateMatrixWorld(true);
      if (twoHanded) {
        supportGrip.getWorldPosition(ikTarget);
        solveSupportArm(ikTarget);
      }
      const height = clamp(player.y - groundedY, 0, 6);
      shadow.position.set(player.x, groundedY + 0.02, player.z);
      shadow.material.opacity = 0.85 * clamp(1 - height * 0.13, 0.25, 1);
      shadow.scale.setScalar(1 + height * 0.14);
    }
  }

  const gripWorld = new THREE.Vector3();
  function muzzlePosition(out, direction) {
    root.updateMatrixWorld(true);
    toolGrip.getWorldPosition(gripWorld);
    return out.copy(gripWorld).addScaledVector(direction, 0.3);
  }

  return {
    root, body, shadow, update, muzzlePosition, toolGrip, hammerPivot,
    joints: {
      leftArm: { shoulder: bones.shoulderL, elbow: bones.elbowL, wrist: bones.wristL },
      rightArm: { shoulder: bones.shoulderR, elbow: bones.elbowR, wrist: bones.wristR },
      leftLeg: { hip: bones.hipL, knee: bones.kneeL, foot: bones.ankleL },
      rightLeg: { hip: bones.hipR, knee: bones.kneeR, foot: bones.ankleR },
      torso: bones.chest, head: bones.head, hips: bones.hips,
    },
    bones,
  };
}
