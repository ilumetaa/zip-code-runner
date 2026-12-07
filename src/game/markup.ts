/* Pixel-art icon from an ASCII grid: crisp square paths plus a 1-unit hard drop shadow. */
const pixelIcon = (rows: string[]): string => {
  const w = (rows[0] ?? "").length;
  const h = rows.length;
  let d = '';
  rows.forEach((row, y) => {
    for (let x = 0; x < w; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`;
  });
  return `<svg class="px-ico" viewBox="0 0 ${w + 1} ${h + 1}" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path class="sh" transform="translate(1 1)" d="${d}"/><path class="fg" d="${d}"/></svg>`;
};

const GEAR = [
  '....###....',
  '..#.###.#..',
  '.#########.',
  '..#######..',
  '####...####',
  '####...####',
  '####...####',
  '..#######..',
  '.#########.',
  '..#.###.#..',
  '....###....',
];
const FULLSCREEN = [
  '####...####',
  '####...####',
  '##.......##',
  '##.......##',
  '...........',
  '...........',
  '...........',
  '##.......##',
  '##.......##',
  '####...####',
  '####...####',
];
const CROSS = [
  '##.....##',
  '###...###',
  '.###.###.',
  '..#####..',
  '...###...',
  '..#####..',
  '.###.###.',
  '###...###',
  '##.....##',
];

const PACK = [
  '...####...',
  '..#....#..',
  '..#....#..',
  '.########.',
  '.#......#.',
  '.#.####.#.',
  '.#.#..#.#.',
  '.#.####.#.',
  '.#......#.',
  '.########.',
];

/* Map glyphs for the description panel, one per map in picker order. */
const MAP_ICONS: string[][] = [
  [
    '....#....',
    '...###...',
    '..#####..',
    '.#######.',
    '.##...##.',
    '.##.#.##.',
    '.##.#.##.',
    '.##...##.',
    '.#######.',
  ],
  [
    '...######',
    '..#######',
    '.########',
    '.##....##',
    '.##.##.##',
    '.##....##',
    '.##....##',
    '.##....##',
    '.########',
  ],
  [
    '.###..##.',
    '.###..##.',
    '.#.#..##.',
    '.###.##..',
    '.###.##..',
    '.#.#.##..',
    '.###.##..',
    '.#######.',
  ],
  [
    '.########',
    '.#......#',
    '.#..##..#',
    '.#..##..#',
    '.#......#',
    '.#..##..#',
    '.#......#',
    '.########',
  ],
];

/* Keycaps for the controls list: "+" renders as a joiner instead of a key. */
const keys = (...k: string[]): string => k.map((x) => (x === '+' ? '<b>+</b>' : `<kbd>${x}</kbd>`)).join('');

/* Rising dust and embers behind the menu: [left %, delay s, duration s, size px, colour]. */
const EMBERS = (
  [
    [4, -1, 11, 6, '#ffb02e'],
    [11, -6, 13, 3, '#ffd84a'],
    [19, -3, 10, 9, '#8a93a6'],
    [27, -9, 14, 6, '#ff7a2e'],
    [36, -4, 12, 3, '#ffd84a'],
    [44, -11, 15, 6, '#6b7385'],
    [56, -2, 11, 6, '#ffb02e'],
    [63, -8, 13, 9, '#8a93a6'],
    [71, -5, 12, 3, '#ff7a2e'],
    [79, -12, 16, 6, '#ffd84a'],
    [88, -7, 12, 6, '#6b7385'],
    [95, -3, 14, 3, '#ffb02e'],
  ] as const
)
  .map(([l, d, t, z, c]) => `<i style="--l:${l}%;--d:${d}s;--t:${t}s;--z:${z}px;--c:${c}"></i>`)
  .join('');

export const SMASHDOWN_MARKUP = `<canvas id="game" tabindex="0" aria-label="SMASHDOWN voxel demolition game"></canvas>
<div id="vignette"></div>
<div id="flash"></div>
<div id="hud" aria-hidden="true">
  <div id="stats" class="px">
    <div class="row"><span>DAMAGE</span><b id="score">$0</b></div>
    <div class="row"><span>WRECKED</span><b id="pct">0%</b></div>
    <div id="bar"><i id="barfill"></i></div>
  </div>
  <div id="info" class="px"><div id="fps">-- FPS</div><div id="mapname">WEN'S HOUSE</div><div id="viewmode">THIRD PERSON [V]</div><div>[R] REBUILD / [M] MAP</div></div>
  <canvas id="cross" width="11" height="11"></canvas>
  <div id="bottom">
    <div id="wname" class="px"><span>SLEDGEHAMMER</span></div>
    <div id="hotbar"></div>
  </div>
  <div id="hint">WASD MOVE / SPACE JUMP<br>CLICK TO SMASH / 1-9 TOOLS<br>V SWITCH VIEW / ESC MENU / F FULLSCREEN</div>
  <div id="slamHud" class="px hidden">
    <div class="slam-head"><span>AERIAL SLAM</span><b id="slamTier">FALLING</b></div>
    <div class="slam-bar"><i id="slamfill"></i></div>
    <div class="slam-copy" id="slamHelp">FALL, THEN HIT WITH THE HAMMER FOR A SHOCKWAVE</div>
  </div>
  <div id="slamNotice" class="hidden">
    <b id="slamNoticeTitle">AERIAL SLAM</b>
    <span id="slamNoticeCopy">SHOCKWAVE</span>
  </div>
  <div id="ride" class="px hidden">
    <div class="row"><span>VEHICLE</span><b id="vname">TAXI</b></div>
    <div class="row"><span>SPEED</span><b id="vspeed">0 KM/H</b></div>
    <div class="row"><span>DRIFT</span><b id="vdrift">0°</b></div>
    <div class="bar"><i id="vbar"></i></div>
    <div class="keys"><em>W/S</em> GAS · <em>A/D</em> STEER · <em>SPACE</em> BRAKE · <em>SHIFT</em> DRIFT · <em>E</em> EXIT</div>
  </div>
</div>
<div id="vprompt" class="px hidden"><span class="key">E</span><span class="label"><span id="vlabel">DRIVE</span><small id="vsub">PRESS E TO GET IN</small></span></div>
<div id="overlay">
  <div class="menu-embers" aria-hidden="true">${EMBERS}</div>

  <div id="card" class="px">
    <h1 id="menuLogo" class="menu-logo"><span class="vh">SMASHDOWN</span></h1>
    <p class="sub" id="subtitle">VOXEL DEMOLITION SANDBOX</p>

    <div class="menu-panel">
      <div class="menu-col menu-main">
        <div id="maps">
          <p class="label">CHOOSE A MAP</p>
          <div id="maprow"></div>
          <div id="mapinfo">
            <div class="mapinfo-head">
              <span class="mapinfo-ico" id="mapIcon" aria-hidden="true">${MAP_ICONS.map((g, n) => `<span class="map-ico${n === 0 ? ' on' : ''}" data-map="${n}">${pixelIcon(g)}</span>`).join('')}</span>
              <span id="mapTitle">WEN'S HOUSE</span>
              <span class="mapinfo-tag" id="mapTag">TNT INSIDE</span>
              <span class="mapinfo-count" id="mapCount">1/4</span>
            </div>
            <p id="mapdesc">SMASH A TWO-STOREY HOUSE AND EVERYTHING AROUND IT.</p>
          </div>
        </div>
        <div id="actions">
          <button id="play" class="px" type="button"><span>CLICK TO PLAY</span></button>
          <div class="menu-side">
            <button id="inventoryBtn" class="px" type="button" aria-haspopup="dialog" title="Inventory">${pixelIcon(PACK)}<span>INVENTORY</span></button>
            <button id="fs" class="px" type="button">${pixelIcon(FULLSCREEN)}<span>FULLSCREEN</span></button>
            <button id="settingsBtn" class="settings-cog px" type="button" aria-haspopup="dialog" aria-expanded="false" title="Settings">${pixelIcon(GEAR)}<span>SETTINGS</span></button>
          </div>
        </div>
      </div>

      <div class="menu-col menu-keys">
        <p class="menu-h">CONTROLS</p>
        <dl id="keys">
          <dt>${keys('W', 'A', 'S', 'D')}</dt><dd>MOVE</dd>
          <dt>${keys('MOUSE')}</dt><dd>LOOK / HOLD TO SMASH</dd>
          <dt>${keys('SPACE', 'SHIFT')}</dt><dd>JUMP / SPRINT</dd>
          <dt>${keys('1-9', 'WHEEL')}</dt><dd>SWITCH TOOL (SEE INVENTORY)</dd>
          <dt>${keys('V')}</dt><dd>THIRD / FIRST PERSON</dd>
          <dt>${keys('E')}</dt><dd>ENTER / EXIT VEHICLE</dd>
          <dt>${keys('SHIFT')}</dt><dd>DRIFT (WHILE DRIVING)</dd>
          <dt>${keys('FALL', '+', 'HAMMER')}</dt><dd>AERIAL SLAM SHOCKWAVE</dd>
          <dt>${keys('R', 'M')}</dt><dd>REBUILD / NEXT MAP</dd>
          <dt>${keys('F')}</dt><dd>FULLSCREEN</dd>
          <dt>${keys('ESC', 'P')}</dt><dd>MENU (FREES THE MOUSE)</dd>
        </dl>
      </div>
    </div>

    <p id="note">THIS EMBEDDED VIEW BLOCKS MOUSE CAPTURE. <a id="newtab" href="/" target="_blank" rel="noopener">OPEN THE GAME IN ITS OWN TAB</a> TO LOCK THE MOUSE TO THE CENTRE.</p>
    <div id="err"></div>
  </div>

  <section id="settingsPanel" class="settings-panel px" role="dialog" aria-modal="true" aria-labelledby="settingsTitle" hidden>
    <div class="settings-topline">
      <div class="settings-heading">
        <p class="settings-eyebrow">GAME OPTIONS</p>
        <h2 id="settingsTitle">SETTINGS</h2>
        <p class="settings-note">Changes apply instantly and are saved on this device.</p>
      </div>
      <button id="settingsClose" class="settings-icon-btn" type="button" aria-label="Close settings" title="Close settings">${pixelIcon(CROSS)}</button>
    </div>

    <div class="settings-scroll">
      <section class="settings-group" aria-labelledby="cameraSettingsTitle">
        <div class="settings-group-head"><h3 id="cameraSettingsTitle">CAMERA</h3><span>VIEW &amp; AIM</span></div>

        <div class="setting-row">
          <div class="setting-copy"><label for="fovRange">Field of view</label><span>Wide views show more of the demolition around you.</span></div>
          <div class="setting-control"><input id="fovRange" type="range" min="55" max="115" step="1" value="75"><output id="fovValue" for="fovRange">75°</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="sensitivityRange">Mouse sensitivity</label><span>Adjust how quickly the camera turns.</span></div>
          <div class="setting-control"><input id="sensitivityRange" type="range" min="40" max="200" step="5" value="100"><output id="sensitivityValue" for="sensitivityRange">100%</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="cameraDistanceRange">Third-person distance</label><span>Move the chase camera closer or farther away.</span></div>
          <div class="setting-control"><input id="cameraDistanceRange" type="range" min="220" max="450" step="5" value="315"><output id="cameraDistanceValue" for="cameraDistanceRange">3.15m</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="cameraViewSelect">Default camera</label><span>You can still switch at any time with V.</span></div>
          <div class="setting-control single"><select id="cameraViewSelect"><option value="third">THIRD PERSON</option><option value="first">FIRST PERSON</option></select></div>
        </div>

        <label class="setting-row toggle-row" for="invertYToggle">
          <span class="setting-copy"><span class="setting-label">Invert vertical aim</span><span>Reverse mouse movement on the vertical axis.</span></span>
          <span class="switch-wrap"><input id="invertYToggle" type="checkbox"><span class="switch" aria-hidden="true"></span></span>
        </label>
      </section>

      <section class="settings-group" aria-labelledby="renderSettingsTitle">
        <div class="settings-group-head"><h3 id="renderSettingsTitle">RENDER</h3><span>RESOLUTION &amp; DISTANCE</span></div>

        <label class="setting-row toggle-row" for="autoResolutionToggle">
          <span class="setting-copy"><span class="setting-label">Automatic resolution</span><span>Lets the game lower resolution and effects to keep gameplay smooth.</span></span>
          <span class="switch-wrap"><input id="autoResolutionToggle" type="checkbox" checked><span class="switch" aria-hidden="true"></span></span>
        </label>

        <div class="setting-row">
          <div class="setting-copy"><label for="renderScaleRange">Render resolution</label><span>Lower values can greatly improve performance.</span></div>
          <div class="setting-control"><input id="renderScaleRange" type="range" min="45" max="125" step="5" value="100"><output id="renderScaleValue" for="renderScaleRange">100%</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="msaaSelect">Anti-aliasing</label><span>Smooths jagged edges on the 3D view.</span></div>
          <div class="setting-control single"><select id="msaaSelect"><option value="0">OFF</option><option value="2">2X MSAA</option><option value="4" selected>4X MSAA</option></select></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="renderDistanceRange">Render distance</label><span>Controls how far away the world remains visible.</span></div>
          <div class="setting-control"><input id="renderDistanceRange" type="range" min="150" max="650" step="10" value="430"><output id="renderDistanceValue" for="renderDistanceRange">430m</output></div>
        </div>
      </section>

      <section class="settings-group" aria-labelledby="graphicsSettingsTitle">
        <div class="settings-group-head"><h3 id="graphicsSettingsTitle">GRAPHICS</h3><span>LIGHTING &amp; EFFECTS</span></div>

        <div class="setting-row">
          <div class="setting-copy"><label for="graphicsPresetSelect">Graphics preset</label><span>Choose a starting point, then fine-tune below.</span></div>
          <div class="setting-control single"><select id="graphicsPresetSelect"><option value="performance">PERFORMANCE</option><option value="balanced" selected>BALANCED</option><option value="quality">QUALITY</option><option value="ultra">ULTRA</option><option value="custom">CUSTOM</option></select></div>
        </div>

        <label class="setting-row toggle-row" for="bloomToggle">
          <span class="setting-copy"><span class="setting-label">Bloom glow</span><span>Adds a glow to fire, lamps and explosions.</span></span>
          <span class="switch-wrap"><input id="bloomToggle" type="checkbox" checked><span class="switch" aria-hidden="true"></span></span>
        </label>

        <div class="setting-row">
          <div class="setting-copy"><label for="bloomRange">Bloom intensity</label><span>Strength of the glow effect.</span></div>
          <div class="setting-control"><input id="bloomRange" type="range" min="0" max="100" step="1" value="42"><output id="bloomValue" for="bloomRange">42%</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="shadowSelect">Shadows</label><span>Higher shadow quality uses more GPU power.</span></div>
          <div class="setting-control single"><select id="shadowSelect"><option value="off">OFF</option><option value="low">LOW</option><option value="high" selected>HIGH</option></select></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="textureSelect">Texture detail</label><span>Controls texture sharpness at glancing angles.</span></div>
          <div class="setting-control single"><select id="textureSelect"><option value="low">LOW</option><option value="medium">MEDIUM</option><option value="high" selected>HIGH</option><option value="ultra">ULTRA</option></select></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="brightnessRange">Brightness</label><span>Adjust the final rendered exposure.</span></div>
          <div class="setting-control"><input id="brightnessRange" type="range" min="70" max="130" step="1" value="100"><output id="brightnessValue" for="brightnessRange">100%</output></div>
        </div>
      </section>

      <section class="settings-group" aria-labelledby="interfaceSettingsTitle">
        <div class="settings-group-head"><h3 id="interfaceSettingsTitle">INTERFACE &amp; AUDIO</h3><span>DISPLAY &amp; SOUND</span></div>

        <label class="setting-row toggle-row" for="vignetteToggle">
          <span class="setting-copy"><span class="setting-label">Screen vignette</span><span>Darkens the corners of the screen while playing.</span></span>
          <span class="switch-wrap"><input id="vignetteToggle" type="checkbox" checked><span class="switch" aria-hidden="true"></span></span>
        </label>

        <div class="setting-row">
          <div class="setting-copy"><label for="hudOpacityRange">HUD opacity</label><span>Make the on-screen interface more subtle.</span></div>
          <div class="setting-control"><input id="hudOpacityRange" type="range" min="40" max="100" step="5" value="100"><output id="hudOpacityValue" for="hudOpacityRange">100%</output></div>
        </div>

        <div class="setting-row">
          <div class="setting-copy"><label for="volumeRange">Master volume</label><span>Controls tools, impacts, engines and ambience.</span></div>
          <div class="setting-control"><input id="volumeRange" type="range" min="0" max="100" step="1" value="45"><output id="volumeValue" for="volumeRange">45%</output></div>
        </div>
      </section>
    </div>

    <div class="settings-footer">
      <button id="settingsReset" class="settings-btn px" type="button"><span>RESET DEFAULTS</span></button>
      <button id="settingsBack" class="settings-btn primary px" type="button"><span>BACK TO MENU</span></button>
    </div>
  </section>


  <section id="inventoryPanel" class="inv-screen" role="dialog" aria-modal="true" aria-labelledby="invTitle" hidden>
    <canvas id="invScene" aria-label="Your character standing on a plane of grass"></canvas>
    <div class="inv-vignette" aria-hidden="true"></div>
    <aside id="invUi" class="inv-ui settings-panel px">
      <div class="settings-topline inv-top">
        <div class="inv-heading">
          <p class="settings-eyebrow">ORGANISE YOUR TOOLS</p>
          <h2 id="invTitle">INVENTORY</h2>
        </div>
        <button id="invClose" class="settings-icon-btn" type="button" aria-label="Close inventory" title="Close inventory">${pixelIcon(CROSS)}</button>
      </div>

      <div class="settings-scroll inv-scroll">
        <section class="settings-group inv-group" aria-labelledby="invLoadoutTitle">
          <div class="settings-group-head"><h3 id="invLoadoutTitle">LOADOUT</h3><span id="invCount">1/9</span></div>
          <div id="invSlots" class="inv-grid" role="list"></div>
          <p class="inv-help">NUMBER KEYS 1-9 SWAP TOOLS IN GAME. DRAG TO REORDER.</p>
        </section>

        <section class="settings-group inv-group" aria-labelledby="invArsenalTitle">
          <div class="settings-group-head"><h3 id="invArsenalTitle">ARSENAL</h3><span id="invArsenalCount">6 TOOLS</span></div>
          <div id="invArsenal" class="inv-grid" role="list"></div>
          <p class="inv-help">CLICK A TOOL, THEN ADD IT. OR DRAG IT INTO A SLOT.</p>
        </section>

      </div>

      <div class="settings-footer inv-foot">
        <button id="invReset" class="settings-btn px" type="button"><span>HAMMER ONLY</span></button>
        <button id="invDone" class="settings-btn primary px" type="button"><span>DONE</span></button>
      </div>
    </aside>
    <section class="settings-panel px inv-detail" id="invDetail" aria-live="polite">
      <div class="inv-detail-head"><span id="invDetailIcon" class="inv-detail-icon" aria-hidden="true"></span><b id="invDetailName">SLEDGEHAMMER</b></div>
      <p id="invDetailDesc"></p>
      <div id="invStats" class="inv-stats"></div>
      <button id="invToggle" class="settings-btn px" type="button"><span>ADD TO LOADOUT</span></button>
    </section>
    <p class="inv-hint" aria-hidden="true">DRAG TO TURN YOUR CHARACTER</p>
  </section>

  <p class="menu-tip" aria-hidden="true"><b>TIP</b><span id="menuTip">PRESS F FOR FULLSCREEN.</span></p>
  <div class="menu-tape top" aria-hidden="true"></div>
  <div class="menu-tape bottom" aria-hidden="true"></div>
</div>`;
