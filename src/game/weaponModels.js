/*
 * Detailed first-/third-person view models for every tool except the sledgehammer.
 *
 * Conventions (same as the original blocky models, so aiming, muzzle flashes, the avatar's
 * hand grip and the inventory preview keep working unchanged):
 *   - the model group is centred on the hand; the muzzle / business end points down -Z
 *   - the support hand of two-handed tools grabs the point (0, 0, -0.15)
 *   - overall lengths match the old models so projectiles still leave from the barrel tip
 */
export function buildWeaponModels(THREE, models) {
  const lambertCache = new Map();
  const lambert = (color, flat) => {
    const key = color + (flat ? 'f' : 's');
    let m = lambertCache.get(key);
    if (!m) { m = new THREE.MeshLambertMaterial({ color, flatShading: !!flat }); lambertCache.set(key, m); }
    return m;
  };
  const glowMat = (rgb) => new THREE.MeshBasicMaterial({ color: new THREE.Color(rgb[0], rgb[1], rgb[2]) });

  const place = (mesh, parent, x, y, z, rot) => {
    mesh.position.set(x, y, z);
    if (rot) mesh.rotation.set(rot[0] || 0, rot[1] || 0, rot[2] || 0);
    parent.add(mesh);
    return mesh;
  };

  // Box: w/h/d, colour, position, optional [rx, ry, rz]
  const box = (g, w, h, d, color, x, y, z, rot) =>
    place(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lambert(color)), g, x, y, z, rot);
  const glowBox = (g, w, h, d, rgb, x, y, z, rot) =>
    place(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), glowMat(rgb)), g, x, y, z, rot);

  // Cylinder / cone lying along an axis ('z' default). rBack is the +Z / +X / +Y end, rFront the opposite one,
  // so a muzzle flare is cyl(..., rBack small, rFront big) and a nose cone has a tiny rFront.
  const cylGeo = (rBack, rFront, len, seg, axis) => {
    const geo = new THREE.CylinderGeometry(rBack, rFront, len, seg);
    if (axis === 'z') geo.rotateX(Math.PI / 2);
    else if (axis === 'x') geo.rotateZ(-Math.PI / 2);
    return geo;
  };
  const cyl = (g, rBack, rFront, len, color, x, y, z, axis = 'z', seg = 12) =>
    place(new THREE.Mesh(cylGeo(rBack, rFront, len, seg, axis), lambert(color, true)), g, x, y, z);
  const glowCyl = (g, rBack, rFront, len, rgb, x, y, z, axis = 'z', seg = 12) =>
    place(new THREE.Mesh(cylGeo(rBack, rFront, len, seg, axis), glowMat(rgb)), g, x, y, z);
  const ball = (g, r, color, x, y, z, sx = 1, sy = 1, sz = 1, seg = 10) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, seg, Math.max(6, seg - 2)), lambert(color, true));
    m.scale.set(sx, sy, sz);
    return place(m, g, x, y, z);
  };
  const glowBall = (g, r, rgb, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(r, 10, 8), glowMat(rgb));
    m.scale.set(sx, sy, sz);
    return place(m, g, x, y, z);
  };
  // Ring facing along an axis
  const ring = (g, R, tube, color, x, y, z, axis = 'z') => {
    const geo = new THREE.TorusGeometry(R, tube, 6, 14);
    const m = place(new THREE.Mesh(geo, lambert(color, true)), g, x, y, z);
    if (axis === 'x') m.rotation.y = Math.PI / 2;
    else if (axis === 'y') m.rotation.x = Math.PI / 2;
    return m;
  };

  /* =========================== SHOTGUN: side-by-side break-action =========================== */
  {
    const g = models[1];
    const BLUED = 0x24272d, BLUED_HI = 0x3a3f48, STEEL = 0x69707b, WALNUT = 0x7a4626, WALNUT_DK = 0x56301a, BRASS = 0xd2a94a;

    // Twin barrels with a ventilated rib between them
    for (const s of [-1, 1]) {
      cyl(g, 0.026, 0.026, 0.6, BLUED, s * 0.0265, 0.045, -0.27, 'z', 12);
      cyl(g, 0.0295, 0.0295, 0.022, 0x14151a, s * 0.0265, 0.045, -0.568, 'z', 12);     // muzzle collar
      cyl(g, 0.019, 0.019, 0.004, 0x000000, s * 0.0265, 0.045, -0.581, 'z', 10);        // bore
      cyl(g, 0.0285, 0.0285, 0.03, BLUED_HI, s * 0.0265, 0.045, -0.06, 'z', 12);       // breech sleeve
    }
    box(g, 0.014, 0.012, 0.58, 0x15161a, 0, 0.0825, -0.27);                      // top rib
    for (let i = 0; i < 6; i++) box(g, 0.02, 0.014, 0.02, 0x15161a, 0, 0.074, -0.5 + i * 0.075);      // rib posts
    box(g, 0.012, 0.022, 0.012, 0xf0d97a, 0, 0.099, -0.545);                            // brass bead sight
    box(g, 0.008, 0.008, 0.012, 0xf0d97a, 0, 0.0945, -0.17);                             // mid bead

    // Walnut forend with a steel latch + barrel hanger
    box(g, 0.082, 0.052, 0.2, WALNUT, 0, 0.006, -0.17);
    box(g, 0.07, 0.014, 0.2, WALNUT_DK, 0, -0.026, -0.17);
    box(g, 0.086, 0.036, 0.016, WALNUT_DK, 0, 0.008, -0.272);                            // forend tip cap
    for (let i = 0; i < 5; i++) box(g, 0.086, 0.004, 0.012, WALNUT_DK, 0, 0.014, -0.22 + i * 0.03); // checkering
    box(g, 0.07, 0.03, 0.024, STEEL, 0, 0.028, -0.3);                                    // barrel hanger
    cyl(g, 0.009, 0.009, 0.034, BRASS, 0, -0.012, -0.3, 'y', 8);                          // latch plunger

    // Receiver, engraved side plates and brass hardware
    box(g, 0.1, 0.098, 0.2, 0x4a4f58, 0, 0.03, 0.05);
    box(g, 0.104, 0.07, 0.15, STEEL, 0, 0.026, 0.06);
    box(g, 0.106, 0.012, 0.14, 0x8b939e, 0, 0.056, 0.06);                                // polished edge
    box(g, 0.106, 0.012, 0.14, 0x3b4048, 0, -0.004, 0.06);
    for (const s of [-1, 1]) {
      cyl(g, 0.012, 0.012, 0.006, BRASS, s * 0.054, 0.034, 0.015, 'x', 8);              // action pins
      cyl(g, 0.008, 0.008, 0.006, BRASS, s * 0.054, 0.034, 0.11, 'x', 8);
      box(g, 0.006, 0.04, 0.09, 0x8f97a3, s * 0.054, 0.034, 0.063);                      // engraved plate
      box(g, 0.007, 0.01, 0.06, 0x555b66, s * 0.0545, 0.034, 0.063);
      box(g, 0.012, 0.028, 0.03, BLUED_HI, s * 0.03, 0.086, 0.115);                      // external hammers
    }
    box(g, 0.014, 0.01, 0.08, BRASS, 0, 0.082, 0.1, [0.05, 0, 0]);                       // top lever
    box(g, 0.032, 0.014, 0.016, STEEL, 0, 0.091, 0.138);                                 // tang safety
    box(g, 0.08, 0.025, 0.04, 0x3b4048, 0, 0.085, 0.015);                                // standing breech

    // Trigger guard + double triggers
    box(g, 0.012, 0.012, 0.13, BLUED, 0, -0.058, 0.112);
    box(g, 0.012, 0.045, 0.012, BLUED, 0, -0.037, 0.178);
    box(g, 0.012, 0.045, 0.012, BLUED, 0, -0.037, 0.052);
    box(g, 0.008, 0.032, 0.008, BRASS, 0, -0.03, 0.1, [0.25, 0, 0]);
    box(g, 0.008, 0.032, 0.008, BRASS, 0, -0.03, 0.128, [0.25, 0, 0]);

    // Walnut stock: wrist, comb, butt, rubber pad and brass cap
    box(g, 0.06, 0.088, 0.13, WALNUT, 0, 0.0, 0.2, [0.12, 0, 0]);
    box(g, 0.066, 0.12, 0.17, WALNUT, 0, -0.014, 0.33, [0.2, 0, 0]);
    box(g, 0.07, 0.14, 0.1, WALNUT, 0, -0.045, 0.43, [0.22, 0, 0]);
    box(g, 0.05, 0.012, 0.2, WALNUT_DK, 0, 0.055, 0.31, [0.16, 0, 0]);                  // cheek-piece shading
    box(g, 0.068, 0.04, 0.2, WALNUT_DK, 0, -0.07, 0.34, [0.2, 0, 0]);                    // underside grain
    for (const s of [-1, 1]) box(g, 0.006, 0.02, 0.14, WALNUT_DK, s * 0.034, 0.0, 0.32, [0.2, 0, 0]); // grain streaks
    box(g, 0.074, 0.16, 0.022, 0x15161a, 0, -0.052, 0.49, [0.22, 0, 0]);                 // recoil pad
    box(g, 0.036, 0.012, 0.02, BRASS, 0, 0.0, 0.1);                                       // tang cap
  }

  /* =========================== LASER CUTTER: industrial plasma/laser tool =========================== */
  {
    const g = models[2];
    const YELLOW = 0xe0b422, YELLOW_DK = 0xb48c14, CHARCOAL = 0x33363c, BLACK = 0x1a1b20, STEEL = 0x7a828d;
    const CYAN = [1.5, 5, 9], CYAN_DIM = [0.6, 2.4, 4.4], GREEN = [0.5, 4, 1.2];

    // Main yellow housing with hazard striping and rubber bumpers
    box(g, 0.1, 0.122, 0.34, YELLOW, 0, 0, 0.03);
    box(g, 0.104, 0.03, 0.34, YELLOW_DK, 0, -0.046, 0.03);
    box(g, 0.108, 0.012, 0.36, BLACK, 0, 0.066, 0.03);
    for (const s of [-1, 1]) {
      for (let i = 0; i < 4; i++) box(g, 0.006, 0.05, 0.022, BLACK, s * 0.052, 0.016, -0.08 + i * 0.05, [-0.5, 0, 0]);  // hazard stripes
      box(g, 0.012, 0.09, 0.03, 0x24262b, s * 0.054, -0.002, 0.18);                                                    // bumper
      cyl(g, 0.007, 0.007, 0.008, STEEL, s * 0.052, 0.04, 0.15, 'x', 8);                                              // screws
      cyl(g, 0.007, 0.007, 0.008, STEEL, s * 0.052, -0.04, 0.15, 'x', 8);
    }

    // Top: carry handle, vented heat-sink fins, power rail
    box(g, 0.07, 0.036, 0.3, CHARCOAL, 0, 0.088, 0.02);
    for (let i = 0; i < 7; i++) box(g, 0.082, 0.026, 0.014, 0x23252a, 0, 0.114, -0.07 + i * 0.03);
    box(g, 0.012, 0.045, 0.012, CHARCOAL, 0, 0.12, 0.17);

    // Emitter: stepped barrel, steel focusing rings, glowing lens and plasma arcs
    cyl(g, 0.044, 0.044, 0.07, CHARCOAL, 0, 0, -0.17);
    cyl(g, 0.032, 0.032, 0.14, 0x2a2c32, 0, 0, -0.26);
    cyl(g, 0.05, 0.05, 0.016, STEEL, 0, 0, -0.14);
    cyl(g, 0.04, 0.04, 0.016, STEEL, 0, 0, -0.215);
    cyl(g, 0.04, 0.04, 0.016, STEEL, 0, 0, -0.3);
    cyl(g, 0.042, 0.03, 0.03, BLACK, 0, 0, -0.325);                                    // nozzle flare
    glowCyl(g, 0.024, 0.024, 0.01, CYAN, 0, 0, -0.343);                                // focusing lens
    for (const [sx, sy] of [[0.032, 0], [-0.032, 0], [0, 0.032], [0, -0.032]]) {
      box(g, 0.01, 0.01, 0.1, 0x20242a, sx, sy, -0.255);                                // coil spars
      glowBox(g, 0.012, 0.012, 0.012, CYAN, sx * 1.15, sy * 1.15, -0.31);              // spar emitters
    }
    for (let i = 0; i < 3; i++) glowBox(g, 0.052, 0.006, 0.01, CYAN_DIM, 0, 0, -0.19 - i * 0.04); // coil glow bands (visible at edges)

    // Power cell window + charge gauge on the side
    for (const s of [-1, 1]) {
      box(g, 0.008, 0.07, 0.12, BLACK, s * 0.053, 0.0, 0.08);
      for (let i = 0; i < 5; i++) glowBox(g, 0.01, 0.052, 0.014, i < 4 ? CYAN_DIM : GREEN, s * 0.055, 0.0, 0.03 + i * 0.022);
    }

    // Rear battery pack and indicator LED
    box(g, 0.092, 0.1, 0.1, CHARCOAL, 0, -0.004, 0.25);
    box(g, 0.1, 0.014, 0.1, BLACK, 0, 0.05, 0.25);
    box(g, 0.1, 0.014, 0.1, BLACK, 0, -0.058, 0.25);
    glowBox(g, 0.014, 0.014, 0.01, GREEN, 0, 0.03, 0.302);
    for (let i = 0; i < 3; i++) box(g, 0.07, 0.008, 0.01, 0x15161a, 0, -0.03 + i * 0.02, 0.303);      // vent slots

    // Pistol grip, guard, trigger, front handle
    box(g, 0.054, 0.15, 0.07, 0x25272c, 0, -0.14, 0.1, [0.2, 0, 0]);
    for (let i = 0; i < 5; i++) box(g, 0.058, 0.008, 0.074, 0x15161a, 0, -0.1 - i * 0.025, 0.1 + i * 0.005, [0.2, 0, 0]); // grip ridges
    box(g, 0.058, 0.02, 0.08, CHARCOAL, 0, -0.218, 0.12, [0.2, 0, 0]);
    box(g, 0.012, 0.012, 0.09, CHARCOAL, 0, -0.1, 0.0);                                   // trigger guard
    box(g, 0.01, 0.036, 0.012, CHARCOAL, 0, -0.082, -0.04);
    box(g, 0.012, 0.036, 0.014, 0xc23a2a, 0, -0.085, 0.045, [0.3, 0, 0]);                 // red trigger
    box(g, 0.04, 0.1, 0.04, 0x25272c, 0, -0.1, -0.15);                                    // support handle
    box(g, 0.05, 0.016, 0.05, YELLOW_DK, 0, -0.05, -0.15);
    box(g, 0.044, 0.016, 0.044, CHARCOAL, 0, -0.15, -0.15);
  }

  /* =========================== FLAMETHROWER: backpack-style tank + wand =========================== */
  {
    const g = models[3];
    const RED = 0xc23a2a, RED_DK = 0x8f2a1e, STEEL = 0x6d7580, STEEL_DK = 0x464c56, DARK = 0x2c2f36, BRASS = 0xd2a94a, WARN = 0xf0c640;
    const FIRE = [6, 2.4, 0.4];

    // Pressurised fuel tank: domed cylinder, warning bands, straps
    cyl(g, 0.068, 0.068, 0.3, RED, 0, 0.0, 0.17, 'z', 14);
    ball(g, 0.068, RED, 0, 0.0, 0.32, 1, 1, 0.55, 14);
    ball(g, 0.068, RED_DK, 0, 0.0, 0.02, 1, 1, 0.5, 14);
    cyl(g, 0.0715, 0.0715, 0.03, WARN, 0, 0.0, 0.17, 'z', 14);                              // warning band
    for (const z of [0.09, 0.25]) cyl(g, 0.0725, 0.0725, 0.016, DARK, 0, 0, z, 'z', 14);   // straps
    box(g, 0.012, 0.15, 0.016, STEEL_DK, 0, 0, 0.25);                                       // strap buckle plates (visible top/bottom)
    for (const s of [-1, 1]) {
      box(g, 0.004, 0.034, 0.1, 0xf4f0e0, s * 0.0705, 0.0, 0.2, [0, 0, 0]);               // flame decal strip
      box(g, 0.004, 0.02, 0.05, 0xf08a2a, s * 0.0712, 0.0, 0.2);
    }
    // Valve block, handwheel and pressure gauge on top
    box(g, 0.04, 0.026, 0.05, BRASS, 0, 0.082, 0.05);
    cyl(g, 0.012, 0.012, 0.03, BRASS, 0, 0.1, 0.05, 'y', 8);
    cyl(g, 0.026, 0.026, 0.008, DARK, 0, 0.118, 0.05, 'y', 10);
    cyl(g, 0.026, 0.026, 0.014, STEEL, 0.054, 0.062, 0.115, 'x', 12);                       // gauge body
    cyl(g, 0.021, 0.021, 0.004, 0xf4f4f0, 0.063, 0.062, 0.115, 'x', 12);                    // gauge face
    box(g, 0.004, 0.014, 0.004, RED, 0.066, 0.068, 0.115, [0, 0, -0.5]);                    // needle
    box(g, 0.02, 0.02, 0.03, BRASS, 0.04, 0.056, 0.115);

    // Hose from tank to wand (segmented, sagging loop)
    const hose = [[0, -0.07, 0.06], [0, -0.1, 0.02], [0, -0.1, -0.03], [0, -0.075, -0.07], [0, -0.045, -0.1]];
    hose.forEach(([x, y, z]) => ball(g, 0.014, 0x1b1c20, x, y, z, 1, 1, 1, 8));
    box(g, 0.018, 0.018, 0.02, BRASS, 0, -0.065, 0.075);                                    // hose fittings
    box(g, 0.018, 0.018, 0.02, BRASS, 0, -0.04, -0.105);

    // Wand: vented heat shield over a steel fuel line, flared nozzle with pilot flame
    cyl(g, 0.02, 0.02, 0.56, STEEL, 0, 0.03, -0.29, 'z', 10);
    cyl(g, 0.034, 0.034, 0.24, STEEL_DK, 0, 0.03, -0.18, 'z', 10);
    for (let i = 0; i < 5; i++) for (const s of [-1, 1]) box(g, 0.006, 0.014, 0.018, 0x101114, s * 0.034, 0.03, -0.1 - i * 0.04);   // shield vents
    for (const z of [-0.07, -0.29]) cyl(g, 0.039, 0.039, 0.02, DARK, 0, 0.03, z, 'z', 10);
    cyl(g, 0.023, 0.045, 0.06, DARK, 0, 0.03, -0.53, 'z', 10);                              // flared nozzle (wide end forward)
    cyl(g, 0.048, 0.048, 0.012, 0x14151a, 0, 0.03, -0.562, 'z', 10);
    glowCyl(g, 0.03, 0.03, 0.006, [3, 1.2, 0.25], 0, 0.03, -0.569, 'z', 10);               // hot orifice
    cyl(g, 0.007, 0.007, 0.5, BRASS, 0.0, -0.025, -0.3, 'z', 6);                             // pilot gas tube
    glowBall(g, 0.014, FIRE, 0, -0.025, -0.555, 1, 1.5, 1.2);                               // pilot flame
    glowBall(g, 0.007, [10, 5, 1], 0, -0.02, -0.56);

    // Grip, trigger, front handle
    box(g, 0.048, 0.125, 0.06, DARK, 0, -0.1, 0.0, [0.15, 0, 0]);
    for (let i = 0; i < 4; i++) box(g, 0.052, 0.008, 0.064, 0x15161a, 0, -0.07 - i * 0.025, 0.0, [0.15, 0, 0]);
    box(g, 0.012, 0.012, 0.08, DARK, 0, -0.045, -0.045);
    box(g, 0.012, 0.03, 0.012, RED, 0, -0.07, -0.025, [0.3, 0, 0]);
    box(g, 0.042, 0.1, 0.042, DARK, 0, -0.065, -0.17);                                      // support handle
    box(g, 0.05, 0.016, 0.05, BRASS, 0, -0.012, -0.17);
    box(g, 0.046, 0.014, 0.046, 0x15161a, 0, -0.12, -0.17);
  }

  /* =========================== GRENADE: Mk 2 "pineapple" =========================== */
  {
    const g = models[4];
    const OLIVE = 0x3f6a34, OLIVE_DK = 0x2c4c25, STEEL = 0x8b939e, SILVER = 0xcfd5dc, BRASS = 0xd2a94a;
    const cz = -0.1;                                   // body centre (unchanged from the old model)

    // Faceted egg-shaped body
    ball(g, 0.062, OLIVE, 0, 0.0, cz, 1, 1.18, 1, 10);
    ball(g, 0.036, OLIVE_DK, 0, -0.075, cz, 1.2, 0.5, 1.2, 8);                              // base plug shadow
    cyl(g, 0.026, 0.026, 0.012, 0x23201c, 0, -0.088, cz, 'y', 8);                            // base plug

    // Segmented "pineapple" grooves: horizontal bands that follow the ellipsoid, plus vertical ribs
    const bandAt = (y) => 0.062 * Math.sqrt(Math.max(0.0001, 1 - Math.pow(y / (0.062 * 1.18), 2))) + 0.002;
    for (const y of [-0.05, -0.016, 0.018, 0.052]) ring(g, bandAt(y), 0.0045, OLIVE_DK, 0, y, cz, 'y');
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const r = 0.0615;
      box(g, 0.006, 0.12, 0.006, OLIVE_DK, Math.cos(a) * r, 0.0, cz + Math.sin(a) * r, [0, -a, 0]);
    }

    // Fuze assembly: neck, body, safety pin, lever ("spoon") and pull ring
    cyl(g, 0.03, 0.036, 0.026, STEEL, 0, 0.088, cz, 'y', 10);                                // neck collar
    box(g, 0.034, 0.046, 0.034, STEEL, 0, 0.12, cz);                                         // fuze body
    box(g, 0.038, 0.01, 0.038, 0x5a616b, 0, 0.145, cz);                                      // fuze cap
    cyl(g, 0.006, 0.006, 0.07, SILVER, 0, 0.125, cz, 'x', 6);                                 // safety pin
    ring(g, 0.022, 0.0035, BRASS, -0.062, 0.125, cz, 'x');                                    // pull ring
    // Spoon: hugs the top of the body, curves down along the side
    box(g, 0.012, 0.02, 0.03, SILVER, 0.034, 0.15, cz);
    box(g, 0.01, 0.016, 0.03, SILVER, 0.052, 0.135, cz, [0, 0, -0.5]);
    box(g, 0.01, 0.09, 0.03, SILVER, 0.07, 0.092, cz, [0, 0, 0.12]);
    box(g, 0.008, 0.06, 0.028, 0xaab0b8, 0.073, 0.03, cz, [0, 0, 0.08]);
    // Dull yellow ID band
    ring(g, bandAt(0.07) + 0.0015, 0.004, 0xd9c046, 0, 0.07, cz, 'y');
  }

  /* =========================== ROCKET LAUNCHER: shoulder tube with optic =========================== */
  {
    const g = models[5];
    const OLIVE = 0x596b3a, OLIVE_DK = 0x38441f, OLIVE_LT = 0x6c8046, DARK = 0x2c2f36, BLACK = 0x15161a, STEEL = 0x7a828d;
    const RED = 0xc23a2a, WARN = 0xf0c640, CREAM = 0xe6e0c8;

    // Launch tube with reinforcement bands
    cyl(g, 0.066, 0.066, 0.8, OLIVE, 0, 0, -0.05, 'z', 14);
    for (const z of [-0.36, -0.2, 0.0, 0.2, 0.32]) cyl(g, 0.0705, 0.0705, 0.022, OLIVE_DK, 0, 0, z, 'z', 14);
    cyl(g, 0.0668, 0.0668, 0.14, OLIVE_LT, 0, 0, 0.1, 'z', 14);                              // lighter heat-wrap section

    // Front muzzle bell with the loaded warhead poking out
    cyl(g, 0.066, 0.082, 0.07, OLIVE_DK, 0, 0, -0.46, 'z', 14);
    cyl(g, 0.084, 0.084, 0.016, DARK, 0, 0, -0.5, 'z', 14);
    cyl(g, 0.058, 0.058, 0.1, 0x262a2f, 0, 0, -0.5, 'z', 12);                                // bore shadow
    cyl(g, 0.05, 0.05, 0.1, RED, 0, 0, -0.52, 'z', 12);                                      // warhead body
    cyl(g, 0.052, 0.052, 0.016, WARN, 0, 0, -0.495, 'z', 12);                                // yellow band
    cyl(g, 0.05, 0.004, 0.1, RED, 0, 0, -0.62, 'z', 12);                                     // pointed nose
    cyl(g, 0.01, 0.01, 0.03, 0x2c2f36, 0, 0, -0.685, 'z', 6);                                // fuze probe
    for (const a of [0, 1, 2, 3]) {                                                           // folded fin tips seen in the bore
      box(g, 0.008, 0.03, 0.03, STEEL, Math.cos(a * Math.PI / 2) * 0.04, Math.sin(a * Math.PI / 2) * 0.04, -0.47, [0, 0, a * Math.PI / 2]);
    }

    // Rear venturi (blast nozzle flares wider toward the back) and tube cap
    cyl(g, 0.105, 0.068, 0.12, OLIVE_DK, 0, 0, 0.4, 'z', 14);
    cyl(g, 0.108, 0.108, 0.018, DARK, 0, 0, 0.466, 'z', 14);
    cyl(g, 0.088, 0.088, 0.008, BLACK, 0, 0, 0.475, 'z', 14);
    cyl(g, 0.074, 0.074, 0.01, 0x5a1d14, 0, 0, 0.472, 'z', 10);                              // heat-resistant liner

    // Side stencils: yellow warning stripe, cream label, caution box
    for (const s of [-1, 1]) {
      box(g, 0.006, 0.03, 0.12, WARN, s * 0.0685, 0.0, 0.22);
      box(g, 0.006, 0.02, 0.07, CREAM, s * 0.0685, 0.0, -0.1);
      box(g, 0.006, 0.014, 0.04, RED, s * 0.0685, 0.0, -0.3);
      box(g, 0.01, 0.05, 0.1, DARK, s * 0.074, 0.006, 0.07);                                // fire-control housing
    }

    // Top rail + optical scope with glowing lenses
    box(g, 0.034, 0.014, 0.26, DARK, 0, 0.078, -0.04);
    for (let i = 0; i < 8; i++) box(g, 0.04, 0.006, 0.01, BLACK, 0, 0.088, -0.15 + i * 0.03);   // rail slots
    box(g, 0.03, 0.03, 0.016, DARK, 0, 0.095, -0.1);                                          // scope mount posts
    box(g, 0.03, 0.03, 0.016, DARK, 0, 0.095, 0.02);
    cyl(g, 0.024, 0.024, 0.22, BLACK, 0, 0.12, -0.04, 'z', 10);                              // scope tube
    cyl(g, 0.026, 0.026, 0.02, DARK, 0, 0.12, -0.1, 'z', 10);                                 // mount rings
    cyl(g, 0.026, 0.026, 0.02, DARK, 0, 0.12, 0.02, 'z', 10);
    cyl(g, 0.024, 0.034, 0.05, DARK, 0, 0.12, -0.165, 'z', 10);                              // objective bell
    cyl(g, 0.03, 0.024, 0.04, DARK, 0, 0.12, 0.09, 'z', 10);                                  // eyepiece
    glowCyl(g, 0.03, 0.03, 0.004, [0.5, 2.6, 4.2], 0, 0.12, -0.191, 'z', 10);               // front lens glint
    glowCyl(g, 0.022, 0.022, 0.004, [0.2, 1.2, 2.2], 0, 0.12, 0.111, 'z', 10);              // rear lens
    box(g, 0.012, 0.012, 0.018, STEEL, 0, 0.152, -0.04);                                      // windage turret
    box(g, 0.018, 0.012, 0.012, STEEL, 0.032, 0.12, -0.04);                                   // elevation knob

    // Grips: fore handle (support hand sits here), pistol grip, trigger group
    box(g, 0.044, 0.11, 0.044, DARK, 0, -0.118, -0.15);
    for (let i = 0; i < 4; i++) box(g, 0.048, 0.008, 0.048, BLACK, 0, -0.092 - i * 0.022, -0.15);
    box(g, 0.056, 0.02, 0.07, OLIVE_DK, 0, -0.07, -0.15);
    box(g, 0.05, 0.12, 0.052, DARK, 0, -0.125, 0.07, [0.2, 0, 0]);
    box(g, 0.062, 0.04, 0.13, OLIVE_DK, 0, -0.082, 0.07);
    box(g, 0.012, 0.012, 0.1, DARK, 0, -0.106, -0.01);                                        // trigger guard
    box(g, 0.012, 0.03, 0.012, DARK, 0, -0.092, -0.055);
    box(g, 0.012, 0.03, 0.014, RED, 0, -0.092, 0.025, [0.3, 0, 0]);                          // trigger

    // Shoulder pad and carry sling hooks
    box(g, 0.08, 0.05, 0.12, 0x23201c, 0, -0.06, 0.34);
    for (const z of [-0.33, 0.3]) ring(g, 0.016, 0.004, STEEL, 0.072, -0.02, z, 'x');
  }
}
