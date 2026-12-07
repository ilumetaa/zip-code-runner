import * as THREE from 'three';
import { createRagdoll, poseAvatarFromPoints, resetAvatarPose } from './ragdoll.js';
import { attachSkin } from './pixelMenu';

/*
 * SMASHDOWN multiplayer client.
 *
 * Everything that changes the world (carves, explosions, slams, fire, settled debris, vehicle damage) is
 * captured at the lowest level in smashdown.js, batched, and replayed on every other client, so all
 * players share one voxel world. Health, PVP, combat locks and votes are decided by the server
 * (src/lib/mpServer.ts); this file renders the other players, runs hit detection for our own weapons and
 * drives the HUD.
 */

const SEND_MS = 66;
const PEOPLE = [
  '..##...##..', '.####.####.', '.####.####.', '..##...##..', '...........',
  '.#########.', '###########', '###########', '###########', '###.....###',
];
const pixelIcon = (rows) => {
  const w = rows[0].length, h = rows.length;
  let d = '';
  rows.forEach((row, y) => { for (let x = 0; x < w; x++) if (row[x] === '#') d += `M${x} ${y}h1v1h-1z`; });
  return `<svg class="px-ico" viewBox="0 0 ${w + 1} ${h + 1}" shape-rendering="crispEdges" aria-hidden="true" focusable="false"><path class="sh" transform="translate(1 1)" d="${d}"/><path class="fg" d="${d}"/></svg>`;
};

export function createMultiplayer(mp, api) {
  const { player, camera, scene } = api;
  const net = { id: null, token: null, room: null, name: '', color: '#ffffff', seq: 0, joined: false, busy: false, timer: 0, ping: 0, fails: 0, joining: false };
  const remotes = new Map();
  const me = { hp: 100, pvp: false, dead: false, combat: false, kills: 0, deaths: 0, prot: false };
  let vote = null, hostId = null, lastVoteId = 0, count = 1;
  let outEvents = [], outCmds = [];
  let carveBuf = [], burnBuf = [], fireBuf = [], igniteBuf = [], vdmgBuf = [];
  const outHits = new Map();
  let ragdoll = null, deadBy = '', prevRide = -1, lastRidePose = null;
  let lastHud = 0;

  /* ------------------------------------------------------------------ UI */
  const $ = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; if (parent) parent.appendChild(e); return e; };
  const hud = $('div', 'mp-hud', document.body);
  const topBar = $('div', 'mp-top', hud);
  const selfBox = $('div', 'mp-self', hud);
  const hpRow = $('div', 'mp-hp', selfBox);
  const hpFill = $('i', '', $('div', 'mp-hpbar', hpRow));
  const hpText = $('b', '', hpRow, '100');
  const pvpBadge = $('div', 'mp-pvp', selfBox, 'PVP OFF');
  const combatBadge = $('div', 'mp-combat', selfBox, 'IN COMBAT');
  $('div', 'mp-keys', selfBox).innerHTML = '[X] PVP &nbsp; [Y]/[N] VOTE &nbsp; [TAB] PLAYERS';
  const feed = $('div', 'mp-feed', hud);
  const voteBox = $('div', 'mp-vote', hud);
  const voteTitle = $('div', 'mp-vote-title', voteBox);
  const voteInfo = $('div', 'mp-vote-info', voteBox);
  const voteBtns = $('div', 'mp-vote-btns', voteBox);
  const yesBtn = $('button', 'mp-btn go', voteBtns, 'YES [Y]');
  const noBtn = $('button', 'mp-btn bad', voteBtns, 'NO [N]');
  const board = $('div', 'mp-board', hud);
  const tags = $('div', 'mp-tags', hud);
  const hitmark = $('div', 'mp-hitmark', hud);
  const dmgFlash = $('div', 'mp-dmg', hud);
  const death = $('div', 'mp-death', hud);
  $('h2', '', death, 'YOU DIED');
  const deathSub = $('p', '', death, '');
  const respawnBtn = $('button', 'mp-btn go big', death, 'RESPAWN [ENTER]');

  const modal = $('div', 'mp-modal hidden', document.body);
  const card = $('div', 'mp-card', modal);
  $('h2', '', card, 'MULTIPLAYER');
  const lobby = $('div', 'mp-lobby', card);
  const nameIn = $('input', 'mp-input', $('label', 'mp-field', lobby, 'YOUR NAME'));
  nameIn.maxLength = 14; nameIn.placeholder = 'PLAYER'; nameIn.autocomplete = 'off';
  const roomIn = $('input', 'mp-input', $('label', 'mp-field', lobby, 'ROOM CODE (SHARE IT)'));
  roomIn.maxLength = 16; roomIn.placeholder = 'LOBBY'; roomIn.autocomplete = 'off';
  const lobbyRow = $('div', 'mp-row', lobby);
  const joinBtn = $('button', 'mp-btn go', lobbyRow, 'JOIN ROOM');
  const randBtn = $('button', 'mp-btn', lobbyRow, 'NEW PRIVATE ROOM');
  const status = $('p', 'mp-status', card, '');
  const live = $('div', 'mp-live hidden', card);
  const liveHead = $('p', 'mp-live-head', live);
  const list = $('div', 'mp-list', live);
  const liveRow = $('div', 'mp-row', live);
  const pvpBtn = $('button', 'mp-btn bad', liveRow, 'ENABLE PVP');
  const copyBtn = $('button', 'mp-btn', liveRow, 'COPY INVITE LINK');
  const leaveBtn = $('button', 'mp-btn', liveRow, 'LEAVE ROOM');
  $('p', 'mp-help', card).innerHTML = 'IN A ROOM: <b>R</b> REBUILD AND <b>M</b> NEXT MAP START A VOTE. IT PASSES WHEN MORE THAN HALF OF THE PLAYERS SAY YES. <b>X</b> TOGGLES PVP - YOU CAN\'T TURN IT OFF WHILE IN COMBAT UNTIL YOUR OPPONENT (OR YOU) DIES.';
  const closeBtn = $('button', 'mp-btn', card, 'CLOSE');
  for (const el of [nameIn, roomIn]) {
    el.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') joinBtn.click(); });
    el.addEventListener('keyup', (e) => e.stopPropagation());
  }
  for (const el of [modal, voteBox, death]) {
    el.addEventListener('click', (e) => e.stopPropagation());
    el.addEventListener('mousedown', (e) => e.stopPropagation());
  }

  const menuBtn = document.createElement('button');
  menuBtn.id = 'mpBtn'; menuBtn.type = 'button'; menuBtn.className = 'px';
  menuBtn.innerHTML = `${pixelIcon(PEOPLE)}<span>MULTIPLAYER</span>`;
  const side = document.querySelector('.menu-side');
  if (side) side.insertBefore(menuBtn, side.firstChild);
  try { attachSkin(menuBtn, 'go'); } catch (e) { /* cosmetic */ }
  menuBtn.addEventListener('click', (e) => { e.stopPropagation(); openModal(); });
  const menuLabel = menuBtn.querySelector('span');

  try { nameIn.value = localStorage.getItem('smashdown-mp-name') || ''; roomIn.value = localStorage.getItem('smashdown-mp-room') || ''; } catch (e) { /* ignore */ }
  const urlRoom = new URLSearchParams(location.search).get('room');
  if (urlRoom) { roomIn.value = urlRoom.toUpperCase(); setTimeout(openModal, 600); }

  function openModal() { modal.classList.remove('hidden'); refreshModal(); (net.joined ? closeBtn : nameIn).focus(); }
  function closeModal() { modal.classList.add('hidden'); }
  closeBtn.addEventListener('click', closeModal);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) closeModal(); });
  window.addEventListener('keydown', (e) => { if (!modal.classList.contains('hidden') && e.code === 'Escape') { e.stopPropagation(); closeModal(); } }, true);

  function refreshModal() {
    lobby.classList.toggle('hidden', net.joined);
    live.classList.toggle('hidden', !net.joined);
    menuLabel.textContent = net.joined ? `ROOM ${net.room} (${count})` : 'MULTIPLAYER';
    if (!net.joined) return;
    liveHead.textContent = `ROOM ${net.room}  -  ${count} PLAYER${count === 1 ? '' : 'S'}  -  ${net.ping}MS`;
    pvpBtn.textContent = me.pvp ? (me.combat ? 'IN COMBAT - PVP LOCKED' : 'DISABLE PVP') : 'ENABLE PVP';
    pvpBtn.classList.toggle('locked', me.pvp && me.combat);
    list.textContent = '';
    const rows = allPlayers();
    for (const p of rows) {
      const row = $('div', 'mp-prow', list);
      const dot = $('i', 'mp-dot', row); dot.style.background = p.color;
      $('span', 'mp-pname', row, p.name + (p.self ? ' (YOU)' : '') + (p.host ? ' *' : ''));
      $('span', 'mp-pstat', row, `${p.dead ? 'DEAD' : p.hp + 'HP'}  ${p.pvp ? (p.combat ? 'PVP/COMBAT' : 'PVP') : 'PEACE'}  ${p.kills}K/${p.deaths}D`);
    }
  }
  function setStatus(t, bad) { status.textContent = t || ''; status.classList.toggle('bad', !!bad); }

  function allPlayers() {
    const rows = [{ id: net.id, name: net.name, color: net.color, pvp: me.pvp, hp: me.hp, dead: me.dead, combat: me.combat, kills: me.kills, deaths: me.deaths, self: true, host: hostId === net.id }];
    for (const r of remotes.values()) if (r.info) rows.push({ ...r.info, self: false, host: hostId === r.id });
    return rows;
  }

  function toast(text, tone = 'info') {
    const el = $('div', 'mp-toast ' + tone, feed, text);
    while (feed.children.length > 7) feed.removeChild(feed.firstChild);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 600); }, 6500);
  }

  function renderHud() {
    document.body.classList.toggle('mp-on', mp.active);
    if (!mp.active) return;
    topBar.textContent = `ROOM ${net.room}  |  ${count} PLAYER${count === 1 ? '' : 'S'}  |  ${net.ping}MS${mp.isHost ? '  |  HOST' : ''}`;
    hpFill.style.width = Math.max(0, me.hp) + '%';
    hpFill.style.background = me.hp > 55 ? '#8ef08a' : me.hp > 25 ? '#ffd84a' : '#ff5a4a';
    hpText.textContent = String(Math.max(0, Math.round(me.hp)));
    pvpBadge.textContent = me.pvp ? 'PVP ON' : 'PVP OFF';
    pvpBadge.classList.toggle('on', me.pvp);
    combatBadge.classList.toggle('on', me.combat);
    death.classList.toggle('on', me.dead);
    if (vote) {
      voteBox.classList.add('on');
      const what = vote.kind === 'map' ? `CHANGE MAP TO ${(api.mapNames()[vote.map] || '?')}` : 'REBUILD THE WORLD';
      voteTitle.textContent = `VOTE: ${what}`;
      const need = Math.floor(vote.total / 2) + 1;
      voteInfo.textContent = `${vote.by} PROPOSED  |  YES ${vote.yes}  NO ${vote.no}  |  NEED ${need} OF ${vote.total}  |  ${vote.left}S`;
      const mine = vote.yesIds.includes(net.id) ? 'yes' : vote.noIds.includes(net.id) ? 'no' : '';
      yesBtn.classList.toggle('sel', mine === 'yes'); noBtn.classList.toggle('sel', mine === 'no');
    } else voteBox.classList.remove('on');
    if (!modal.classList.contains('hidden')) refreshModal();
  }

  function renderBoard() {
    board.textContent = '';
    $('div', 'mp-board-title', board, 'PLAYERS');
    for (const p of allPlayers().sort((a, b) => b.kills - a.kills)) {
      const row = $('div', 'mp-prow', board);
      const dot = $('i', 'mp-dot', row); dot.style.background = p.color;
      $('span', 'mp-pname', row, p.name + (p.self ? ' (YOU)' : ''));
      $('span', 'mp-pstat', row, `${p.dead ? 'DEAD' : p.hp + 'HP'} ${p.pvp ? (p.combat ? 'COMBAT' : 'PVP') : 'PEACE'} ${p.kills}K ${p.deaths}D`);
    }
  }

  function flashDamage(amount) {
    dmgFlash.style.transition = 'none';
    dmgFlash.style.opacity = String(Math.min(0.75, 0.25 + amount / 120));
    requestAnimationFrame(() => { dmgFlash.style.transition = 'opacity .5s'; dmgFlash.style.opacity = '0'; });
  }
  function flashHitmark(kill) {
    hitmark.classList.toggle('kill', !!kill);
    hitmark.style.transition = 'none'; hitmark.style.opacity = '1';
    requestAnimationFrame(() => { hitmark.style.transition = 'opacity .3s'; hitmark.style.opacity = '0'; });
  }

  /* ------------------------------------------------------------------ networking */
  async function post(body) {
    const res = await fetch('/api/mp', { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body), cache: 'no-store' });
    return res.json();
  }

  async function join(name, room) {
    if (net.joining || net.joined) return;
    net.joining = true; setStatus('CONNECTING...');
    try {
      const res = await post({ a: 'join', name, room });
      if (!res.ok) { setStatus(res.error || 'COULD NOT JOIN', true); return; }
      Object.assign(net, { id: res.id, token: res.token, room: res.room, name: res.name, color: res.color, seq: res.seq, fails: 0 });
      try { localStorage.setItem('smashdown-mp-name', name); localStorage.setItem('smashdown-mp-room', res.room); } catch (e) { /* ignore */ }
      setStatus('LOADING WORLD...');
      await new Promise((r) => setTimeout(r, 30));
      loadWorld(res.map, res.log || []);
      Object.assign(me, { hp: 100, pvp: false, dead: false, combat: false, kills: 0, deaths: 0, prot: true });
      net.joined = true; mp.active = true; mp.isHost = false; mp.ragActive = false;
      outEvents = []; outCmds = []; outHits.clear();
      setStatus('');
      history.replaceState(null, '', `?room=${encodeURIComponent(res.room)}`);
      toast(`JOINED ROOM ${res.room}`, 'good');
      renderHud(); refreshModal();
      api.initAudio();
      tick();
    } catch (err) {
      setStatus('CONNECTION FAILED', true);
    } finally { net.joining = false; }
  }

  function leave(reason) {
    if (!net.joined && !mp.active) return;
    const body = { a: 'leave', id: net.id, token: net.token, room: net.room };
    try { fetch('/api/mp', { method: 'POST', body: JSON.stringify(body), keepalive: true }); } catch (e) { /* ignore */ }
    teardown();
    if (reason) setStatus(reason, true);
    toast('LEFT THE ROOM');
  }

  function teardown() {
    clearTimeout(net.timer);
    net.joined = false; mp.active = false; mp.isHost = true; mp.silent = false; mp.remoteFx = false;
    if (mp.ragActive) { ragdoll && ragdoll.stop(); mp.ragActive = false; }
    for (const r of remotes.values()) disposeRemote(r);
    remotes.clear();
    vote = null; me.dead = false; me.pvp = false; me.combat = false;
    carveBuf = []; burnBuf = []; fireBuf = []; igniteBuf = []; vdmgBuf = []; outEvents = []; outCmds = []; outHits.clear();
    document.body.classList.remove('mp-on');
    history.replaceState(null, '', location.pathname);
    renderHud(); refreshModal();
  }

  window.addEventListener('beforeunload', () => {
    if (net.joined) navigator.sendBeacon('/api/mp', JSON.stringify({ a: 'leave', id: net.id, token: net.token, room: net.room }));
  });

  joinBtn.addEventListener('click', () => {
    const name = nameIn.value.trim() || 'PLAYER' + Math.floor(100 + Math.random() * 900);
    const room = roomIn.value.trim().toUpperCase() || 'LOBBY';
    roomIn.value = room; nameIn.value = name;
    join(name, room);
  });
  randBtn.addEventListener('click', () => {
    const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = ''; for (let i = 0; i < 5; i++) code += c[Math.floor(Math.random() * c.length)];
    roomIn.value = code; joinBtn.click();
  });
  leaveBtn.addEventListener('click', () => leave());
  pvpBtn.addEventListener('click', () => togglePvp());
  copyBtn.addEventListener('click', () => {
    const url = `${location.origin}${location.pathname}?room=${encodeURIComponent(net.room)}`;
    try { navigator.clipboard.writeText(url); setStatus('INVITE LINK COPIED'); } catch (e) { setStatus(url); }
  });
  respawnBtn.addEventListener('click', () => respawn());
  yesBtn.addEventListener('click', () => castVote(true));
  noBtn.addEventListener('click', () => castVote(false));

  function flushOut() {
    if (carveBuf.length) { outEvents.push({ k: 'carve', d: carveBuf }); carveBuf = []; }
    if (vdmgBuf.length) { outEvents.push({ k: 'vdmg', d: vdmgBuf }); vdmgBuf = []; }
    if (burnBuf.length) { outEvents.push({ k: 'burn', d: burnBuf }); burnBuf = []; }
    if (fireBuf.length) { outEvents.push({ k: 'fire', d: fireBuf }); fireBuf = []; }
    if (igniteBuf.length) { outEvents.push({ k: 'ign', d: igniteBuf }); igniteBuf = []; }
    const hits = [];
    for (const h of outHits.values()) hits.push({ v: h.v, dmg: Math.round(h.dmg), w: h.w, rag: h.rag, imp: h.imp.map((n) => Math.round(n * 10) / 10) });
    outHits.clear();
    return hits;
  }

  function localState() {
    const riding = api.getRiding();
    let vp = null;
    if (riding) {
      const i = api.vehicles.indexOf(riding);
      vp = [i, +riding.x.toFixed(2), +riding.y.toFixed(2), +riding.z.toFixed(2), +riding.yaw.toFixed(3), +riding.group.rotation.z.toFixed(3)];
      prevRide = i; lastRidePose = vp;
    } else if (prevRide >= 0 && lastRidePose) {
      const v = api.vehicles[prevRide];
      if (v) outEvents.push({ k: 'vpark', i: prevRide, x: +v.x.toFixed(2), y: +v.y.toFixed(2), z: +v.z.toFixed(2), yaw: +v.yaw.toFixed(3) });
      prevRide = -1; lastRidePose = null;
    }
    const w = api.getWeapon();
    const swing = api.getSwing();
    return {
      x: +player.x.toFixed(3), y: +player.y.toFixed(3), z: +player.z.toFixed(3), yaw: +player.yaw.toFixed(3), pitch: +player.pitch.toFixed(3),
      vx: +player.vx.toFixed(2), vy: +player.vy.toFixed(2), vz: +player.vz.toFixed(2), g: player.ground ? 1 : 0,
      w, sw: swing > 0 ? +swing.toFixed(3) : 0, k: +api.getKick().toFixed(2),
      f: api.isHeld() && (w === 2 || w === 3) && !mp.ragActive ? 1 : 0, rd: riding ? 1 : 0, vp,
      rag: mp.ragActive && ragdoll ? ragdoll.snapshot() : null,
    };
  }

  async function tick() {
    if (!net.joined || net.busy) return;
    net.busy = true;
    const t0 = performance.now();
    let delay = SEND_MS;
    try {
      const st = localState();
      const hits = flushOut();
      const ev = outEvents; outEvents = [];
      const cmd = outCmds; outCmds = [];
      const res = await post({ a: 'sync', id: net.id, token: net.token, room: net.room, since: net.seq, st, ev, cmd, hits });
      if (!net.joined) return;
      if (!res.ok) {
        if (res.expired) { leave('DISCONNECTED FROM ROOM'); return; }
        throw new Error(res.error);
      }
      net.fails = 0;
      net.ping = Math.round(performance.now() - t0);
      handleSync(res);
      delay = Math.max(0, SEND_MS - (performance.now() - t0));
    } catch (err) {
      console.warn('mp tick failed', err);
      net.fails++;
      if (net.fails > 25) { leave('CONNECTION LOST'); return; }
      delay = 400;
    } finally {
      net.busy = false;
      if (net.joined) net.timer = setTimeout(tick, delay);
    }
  }

  function handleSync(res) {
    net.seq = res.seq;
    count = res.count;
    const wasHost = mp.isHost;
    hostId = res.host;
    mp.isHost = res.host === net.id;
    if (mp.isHost && !wasHost) api.takeFireHost();
    for (const e of res.evs) applyEvent(e);
    Object.assign(me, { hp: res.me.hp, pvp: res.me.pvp, combat: res.me.combat, kills: res.me.kills, deaths: res.me.deaths, prot: res.me.prot });
    if (res.me.dead && !me.dead) me.dead = true;
    vote = res.vote;
    if (vote && vote.id !== lastVoteId) lastVoteId = vote.id;
    const seen = new Set();
    for (const p of res.players) {
      seen.add(p.id);
      let r = remotes.get(p.id);
      if (!r) { r = makeRemote(p); remotes.set(p.id, r); }
      r.info = p;
      if (p.st) { r.st = p.st; r.stAt = performance.now(); if (!r.init) { r.init = true; r.x = p.st.x; r.y = p.st.y; r.z = p.st.z; r.yaw = p.st.yaw; r.pitch = p.st.pitch; } }
    }
    for (const [id, r] of remotes) if (!seen.has(id)) { disposeRemote(r); remotes.delete(id); }
    renderHud();
    if (!board.classList.contains('hide') && board.classList.contains('on')) renderBoard();
  }

  /* ------------------------------------------------------------------ incoming events */
  function applyEvent(e) {
    switch (e.k) {
      case 'carve': for (const d of e.d) api.carveLocal(d[0], d[1], d[2], d[3], d[4], d[5], d[6], d[7], d[8], d[9]); break;
      case 'explode': mp.remoteFx = true; try { api.explode(e.x, e.y, e.z, e.r, 'remote'); } finally { mp.remoteFx = false; } break;
      case 'slam': api.slamFxRemote(e.x, e.y, e.z, e.I, e.r); break;
      case 'proj': api.spawnRemoteProjectile(e.t, e.x, e.y, e.z, e.vx, e.vy, e.vz); break;
      case 'shot': {
        const d = Math.hypot(player.x - e.x, player.z - e.z);
        api.sNoise(0.3, 3600, 300, 0.6 / (1 + d * 0.09)); api.sTone(170, 40, 0.2, 0.5 / (1 + d * 0.09), 'square');
        for (let q = 0; q < 5; q++) api.spawnFx(0, e.x, e.y, e.z, (Math.random() - 0.5) * 4, Math.random() * 3, (Math.random() - 0.5) * 4, 0.1, 0.12);
        break;
      }
      case 'ign': if (mp.isHost) for (const id of e.d) api.igniteId(id); break;
      case 'fire': if (!mp.isHost) for (const id of e.d) api.igniteForce(id); break;
      case 'burn': if (!mp.isHost) for (const id of e.d) api.burnOut(id); break;
      case 'stamp': api.applyStamp(e.d); break;
      case 'vdmg':
        mp.remoteFx = true;
        try { for (const d of e.d) { const v = api.vehicles[d[0]]; if (v) api.damageVehicleLocal(v, d[1], d[2], d[3], d[4], d[5]); } } finally { mp.remoteFx = false; }
        break;
      case 'vpark': { const v = api.vehicles[e.i]; if (v) { v.x = e.x; v.y = e.y; v.z = e.z; v.yaw = e.yaw; v.group.position.set(e.x, e.y, e.z); v.group.rotation.y = e.yaw; v.group.rotation.z = 0; } break; }
      case 'hit': onHit(e); break;
      case 'kill': {
        const mine = e.victim === net.id, k = e.killer === net.id;
        toast(`${e.killerName} ELIMINATED ${e.victimName}`, mine || k ? 'bad' : 'info');
        if (mine) deadBy = e.killerName;
        if (k) flashHitmark(true);
        break;
      }
      case 'respawn': {
        if (e.id === net.id) doRespawn();
        else { const r = remotes.get(e.id); if (r) r.wasRag = false; }
        break;
      }
      case 'msg': toast(e.text, e.tone || 'info'); break;
      case 'voteEnd': break;
      case 'reset': onReset(e); break;
      case 'leave': { const r = remotes.get(e.id); if (r) { disposeRemote(r); remotes.delete(e.id); } break; }
      default: break;
    }
  }

  function onReset(e) {
    if (mp.ragActive && e.rebuild === false) { ragdoll.stop(); mp.ragActive = false; }
    if (e.rebuild) api.rebuild();
    else {
      api.setMap(e.map, false);
      if (me.dead || mp.ragActive) doRespawn(true);
      randomizeSpawn();
    }
    carveBuf = []; burnBuf = []; fireBuf = []; igniteBuf = []; vdmgBuf = [];
    prevRide = -1;
    api.flashEl.style.transition = 'none'; api.flashEl.style.opacity = '0.6';
    requestAnimationFrame(() => { api.flashEl.style.transition = 'opacity .8s'; api.flashEl.style.opacity = '0'; });
  }

  function randomizeSpawn() {
    player.x += (Math.random() - 0.5) * 3; player.z += (Math.random() - 0.5) * 3;
    let g = 0; while (api.boxHits(player.x, player.y, player.z) && g++ < 60) player.y += 0.2;
  }

  /** A late joiner rebuilds the current world by replaying everything that happened since the last reset. */
  function loadWorld(map, log) {
    api.setMap(map, false);
    mp.replaying = true;
    try {
      for (const e of log) {
        if (e.k === 'carve') { for (const d of e.d) api.carveLocal(d[0], d[1], d[2], d[3], d[4], d[5], 0, d[7], d[8], d[9]); api.drainPending(); }
        else if (e.k === 'burn') for (const id of e.d) api.burnOut(id);
        else if (e.k === 'vdmg') { mp.remoteFx = true; for (const d of e.d) { const v = api.vehicles[d[0]]; if (v) api.damageVehicleLocal(v, d[1], d[2], d[3], d[4], d[5]); } mp.remoteFx = false; api.drainPending(); }
        else if (e.k === 'vpark') { const v = api.vehicles[e.i]; if (v) { v.x = e.x; v.y = e.y; v.z = e.z; v.yaw = e.yaw; v.group.position.set(e.x, e.y, e.z); v.group.rotation.y = e.yaw; } }
        else if (e.k === 'stamp') { api.checkStructure(true); api.applyStamp(e.d); }
      }
      api.drainPending();
      api.checkStructure(true);
      api.processDirty(1e9);
    } finally { mp.replaying = false; mp.remoteFx = false; }
    randomizeSpawn();
  }

  /* ------------------------------------------------------------------ remote players */
  function makeRemote(info) {
    const avatar = api.createAvatar(scene, api.renderer, api.models);
    try { avatar.body.material.color.set(new THREE.Color(info.color).lerp(new THREE.Color(0xc8ced6), 0.4)); } catch (e) { /* cosmetic */ }
    const tag = $('div', 'mp-tag', tags);
    const nm = $('span', 'mp-tag-name', tag, info.name);
    nm.style.color = info.color;
    const bar = $('div', 'mp-tag-bar', tag);
    const fill = $('i', '', bar);
    const beam = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial({ color: new THREE.Color(0.5, 1.6, 3.2) }));
    beam.visible = false; scene.add(beam);
    return { id: info.id, info, st: null, init: false, avatar, tag, nm, fill, beam, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, swingT: 0, prevSw: 0, pts: null, wasRag: false, fa: 0 };
  }

  function disposeRemote(r) {
    scene.remove(r.avatar.root); scene.remove(r.avatar.shadow); scene.remove(r.beam);
    r.avatar.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
    r.tag.remove();
  }

  const _dir = new THREE.Vector3(), _mz = new THREE.Vector3(), _end = new THREE.Vector3(), _pv = new THREE.Vector3();
  const wrapA = (a) => Math.atan2(Math.sin(a), Math.cos(a));

  function updateRemote(r, dt) {
    const st = r.st;
    if (!st || !r.init) { r.avatar.root.visible = false; r.avatar.shadow.visible = false; r.tag.style.display = 'none'; return; }
    const k = 1 - Math.exp(-18 * dt);
    if (Math.hypot(st.x - r.x, st.z - r.z) > 6 || Math.abs(st.y - r.y) > 6) { r.x = st.x; r.y = st.y; r.z = st.z; }
    r.x += (st.x - r.x) * k; r.y += (st.y - r.y) * k; r.z += (st.z - r.z) * k;
    r.yaw += wrapA(st.yaw - r.yaw) * k; r.pitch += (st.pitch - r.pitch) * k;
    // swing animation is replayed locally from the moment the remote swing starts
    if (st.sw > 0 && r.prevSw <= 0 && r.swingT <= 0) r.swingT = 1e-4;
    r.prevSw = st.sw;
    if (r.swingT > 0) { r.swingT += dt; if (r.swingT > 0.38) r.swingT = 0; }
    const av = r.avatar;
    if (st.rag && st.rag.length === 45) {
      if (!r.pts) r.pts = Float32Array.from(st.rag);
      const kr = 1 - Math.exp(-22 * dt);
      for (let i = 0; i < 45; i++) r.pts[i] += (st.rag[i] - r.pts[i]) * kr;
      poseAvatarFromPoints(av, r.pts);
      av.root.visible = true; av.shadow.visible = false; r.wasRag = true;
      r.px = r.pts[6]; r.py = r.pts[7] - 0.9; r.pz = r.pts[8];
    } else {
      if (r.wasRag) { resetAvatarPose(av); r.wasRag = false; r.pts = null; }
      r.px = r.x; r.py = r.y; r.pz = r.z;
      const rp = { x: r.x, y: r.y, z: r.z, vx: st.vx, vy: st.vy, vz: st.vz, yaw: r.yaw, pitch: r.pitch, ground: !!st.g };
      av.update(rp, dt, { visible: true, groundedY: api.groundY(r.x, r.y, r.z), weapon: st.w, swing: r.swingT, kick: st.k, firing: !!st.f, riding: !!st.rd, running: true, hammer: null });
      // held-weapon effects other players can see
      const cp = Math.cos(r.pitch);
      _dir.set(-Math.sin(r.yaw) * cp, Math.sin(r.pitch), -Math.cos(r.yaw) * cp);
      let beamOn = false;
      if (st.f && !st.rd) {
        av.muzzlePosition(_mz, _dir);
        if (st.w === 3) {
          r.fa += dt;
          while (r.fa > 0.03) { r.fa -= 0.03; api.spawnFx(5, _mz.x, _mz.y, _mz.z, _dir.x * 14 + (Math.random() - 0.5) * 1.3, _dir.y * 14 + (Math.random() - 0.5) * 1.3, _dir.z * 14 + (Math.random() - 0.5) * 1.3, 0.42 + Math.random() * 0.2, 0.2 + Math.random() * 0.16); }
        } else if (st.w === 2) {
          const len = Math.min(48, api.rayWorld(_mz.x, _mz.y, _mz.z, _dir.x, _dir.y, _dir.z, 48));
          _end.copy(_mz).addScaledVector(_dir, len);
          r.beam.position.copy(_mz).add(_end).multiplyScalar(0.5); r.beam.lookAt(_end);
          const th = 0.03 + Math.random() * 0.012; r.beam.scale.set(th, th, len); beamOn = true;
        }
      }
      r.beam.visible = beamOn;
    }
    // vehicle driven by that player
    if (st.vp) {
      const v = api.vehicles[st.vp[0]];
      if (v) {
        const kv = 1 - Math.exp(-14 * dt);
        if (Math.hypot(st.vp[1] - v.x, st.vp[3] - v.z) > 8) { v.x = st.vp[1]; v.z = st.vp[3]; }
        v.x += (st.vp[1] - v.x) * kv; v.y += (st.vp[2] - v.y) * kv; v.z += (st.vp[3] - v.z) * kv; v.yaw += wrapA(st.vp[4] - v.yaw) * kv;
        v.group.position.set(v.x, v.y, v.z); v.group.rotation.y = v.yaw; v.group.rotation.z = st.vp[5];
      }
    }
    // name tag
    _pv.set(r.px, r.py + 2.15, r.pz).project(camera);
    const dist = Math.hypot(camera.position.x - r.px, camera.position.z - r.pz);
    if (_pv.z > 1 || _pv.z < -1 || dist > 140 || r.info.dead) r.tag.style.display = 'none';
    else {
      r.tag.style.display = 'block';
      r.tag.style.transform = `translate(-50%,-100%) translate(${((_pv.x + 1) / 2 * innerWidth).toFixed(1)}px,${((1 - _pv.y) / 2 * innerHeight).toFixed(1)}px)`;
      r.fill.style.width = Math.max(0, r.info.hp) + '%';
      r.fill.style.background = r.info.hp > 55 ? '#8ef08a' : r.info.hp > 25 ? '#ffd84a' : '#ff5a4a';
      r.tag.classList.toggle('pvp', !!r.info.pvp);
      r.tag.classList.toggle('combat', !!r.info.combat);
    }
  }

  /* ------------------------------------------------------------------ hit detection (our weapons vs. other players) */
  const attackerOk = () => mp.active && me.pvp && !me.dead && !mp.ragActive;
  function targets() {
    const out = [];
    for (const r of remotes.values()) if (r.init && r.info && r.info.pvp && !r.info.dead && !r.info.prot) out.push(r);
    return out;
  }
  function centreOf(r, out) { return r.st && r.st.rag ? out.set(r.px, r.py + 0.9, r.pz) : out.set(r.x, r.y + 0.9, r.z); }
  const _c = new THREE.Vector3();

  /** nearest target along a ray (cylinder 0.45m wide, 1.8m tall, plus `extra` slack) */
  function rayPlayers(o, d, maxT, extra = 0) {
    let best = null, bt = maxT;
    for (const r of targets()) {
      centreOf(r, _c);
      const rad = 0.45 + extra;
      for (let t = 0; t <= bt; t += 0.12) {
        const px = o.x + d.x * t, py = o.y + d.y * t, pz = o.z + d.z * t;
        if (Math.hypot(px - _c.x, pz - _c.z) < rad && Math.abs(py - _c.y) < 0.95 + extra * 0.5) { if (t < bt || !best) { best = r; bt = t; } break; }
      }
    }
    return best ? { r: best, t: bt } : null;
  }

  function addDamage(r, dmg, w, rag, imp) {
    if (dmg <= 0) return;
    let h = outHits.get(r.id);
    if (!h) { h = { v: r.id, dmg: 0, w, rag: false, imp: [0, 0, 0] }; outHits.set(r.id, h); }
    h.dmg += dmg; h.rag = h.rag || !!rag; h.w = w;
    h.imp[0] += imp[0]; h.imp[1] += imp[1]; h.imp[2] += imp[2];
  }

  function onHammer(o, d, wallT, reach) {
    if (!attackerOk()) return;
    const speed = Math.hypot(player.vx, player.vz);
    const heavy = speed > 6.8 || (!player.ground && player.vy < -2);
    const hit = rayPlayers(o, d, Math.min(reach, wallT) + 0.2, 0.3);
    if (!hit) return;
    addDamage(hit.r, heavy ? 48 : 26, 'hammer', heavy, [d.x * (heavy ? 17 : 5), heavy ? 7.5 : 2.5, d.z * (heavy ? 17 : 5)]);
  }
  function onPellet(o, d, wallT) {
    if (!attackerOk()) return;
    const hit = rayPlayers(o, d, Math.min(60, wallT), 0.05);
    if (!hit) return;
    const fall = Math.max(0.2, Math.min(1, 1.15 - hit.t / 35));
    addDamage(hit.r, 9 * fall, 'shotgun', false, [d.x * 0.9, 0.2, d.z * 0.9]);
  }
  function onBeam(o, d, len, w, dmg, extra) {
    if (!attackerOk()) return;
    const hit = rayPlayers(o, d, len, extra);
    if (hit) addDamage(hit.r, dmg, w, false, [d.x * 0.1, 0, d.z * 0.1]);
  }
  function onSlam(x, y, z, I, radius, timed) {
    outEvents.push({ k: 'slam', x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), I: +I.toFixed(3), r: +radius.toFixed(2) });
    if (!attackerOk() || I < 0.08) return;
    const R = radius * 1.9 + 0.6;
    for (const r of targets()) {
      const dx = r.x - x, dz = r.z - z, dy = r.y - y, d = Math.hypot(dx, dz);
      if (d > R || Math.abs(dy) > radius + 2.5) continue;
      const k = 1 - 0.6 * d / R, n = d || 1;
      addDamage(r, (20 + 75 * Math.min(1.4, I)) * k * (timed ? 1.1 : 1), 'slam', I >= 0.22 || d < radius, [dx / n * (11 + 10 * I) * k, 7 + 5 * I, dz / n * (11 + 10 * I) * k]);
    }
  }
  function onExplode(x, y, z, r, src) {
    outEvents.push({ k: 'explode', x: +x.toFixed(2), y: +y.toFixed(2), z: +z.toFixed(2), r, s: src || '' });
    if (!attackerOk() || (src !== 'rocket' && src !== 'grenade')) return;
    const base = src === 'rocket' ? 100 : 70, R = r * 1.9;
    for (const t of targets()) {
      centreOf(t, _c);
      const dx = _c.x - x, dy = _c.y - y, dz = _c.z - z, d = Math.hypot(dx, dy, dz);
      if (d > R) continue;
      let dmg = base * (1 - d / R);
      _pv.set(dx, dy, dz).normalize();
      const wall = api.rayWorld(x, y, z, _pv.x, _pv.y, _pv.z, d);
      if (wall < d - 0.6) dmg *= 0.35;
      if (dmg < 5) continue;
      const k = 1 - d / R, n = d || 1;
      addDamage(t, dmg, src, src === 'rocket' || d < r * 1.1, [dx / n * (14 * k + 8), dy / n * (10 * k) + 6, dz / n * (14 * k + 8)]);
    }
  }
  function projectileHit(x, y, z) {
    if (!attackerOk()) return false;
    for (const r of targets()) {
      centreOf(r, _c);
      if (Math.hypot(x - _c.x, z - _c.z) < 0.7 && Math.abs(y - _c.y) < 1.0) return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ being hit / dying / respawning */
  function ensureRagdoll() { if (!ragdoll) ragdoll = createRagdoll(api.avatar, { solidAt: api.solidAt }); return ragdoll; }

  function startLocalRagdoll(imp, spin = 1) {
    if (api.getRiding()) api.exitVehicleForced();
    api.setHeld(false);
    ensureRagdoll();
    if (mp.ragActive) { ragdoll.stop(); }
    const av = api.avatar;
    av.root.visible = true;
    ragdoll.start({ x: player.vx + imp[0], y: player.vy + imp[1], z: player.vz + imp[2] }, spin);
    mp.ragActive = true;
  }

  function onHit(e) {
    const attackerRemote = remotes.get(e.a);
    if (e.v === net.id) {
      me.hp = e.hp;
      flashDamage(e.dmg);
      api.addShake(0.5 + e.dmg / 60);
      api.sTone(160, 60, 0.16, 0.35, 'square'); api.sNoise(0.12, 900, 200, 0.3);
      if (e.rag || e.died) {
        const k = e.w === 'rocket' || e.w === 'slam' ? 1.15 : 1;
        startLocalRagdoll([e.imp[0] * k, e.imp[1] * k, e.imp[2] * k], e.died ? 1.2 : 1);
      } else {
        player.vx += e.imp[0] * 0.5; player.vy += Math.max(0, e.imp[1]) * 0.5; player.vz += e.imp[2] * 0.5;
      }
      if (e.died) {
        me.dead = true; deadBy = attackerRemote ? attackerRemote.info.name : 'someone';
        deathSub.textContent = `ELIMINATED BY ${deadBy} (${(e.w || 'hit').toUpperCase()})`;
      }
    } else {
      const r = remotes.get(e.v);
      if (r && r.init) { api.burstSparks(2, r.x, r.y + 1, r.z, 6, 4); api.sTone(200, 80, 0.1, 0.18 / (1 + Math.hypot(player.x - r.x, player.z - r.z) * 0.1), 'square'); }
    }
    if (e.a === net.id) flashHitmark(e.died);
  }

  function respawn() {
    if (!me.dead || !net.joined) return;
    outCmds.push({ c: 'respawn' });
    respawnBtn.textContent = 'RESPAWNING...';
  }
  function doRespawn(quiet) {
    if (ragdoll && mp.ragActive) ragdoll.stop();
    mp.ragActive = false; me.dead = false;
    respawnBtn.textContent = 'RESPAWN [ENTER]';
    api.placeAtSpawn(); randomizeSpawn();
    player.vx = player.vy = player.vz = 0;
    if (!quiet) toast('RESPAWNED', 'good');
  }

  const _p = new THREE.Vector3();
  function updateLocalRagdoll(dt) {
    ragdoll.update(dt);
    ragdoll.pelvis(_p);
    player.x = _p.x; player.z = _p.z;
    player.y = Math.max(0, Math.min(_p.y - 0.4, ragdoll.lowest()));
    player.eye = _p.y + 0.5;
    player.vx = player.vy = player.vz = 0; player.ground = true;
    api.avatar.root.visible = true; api.avatar.shadow.visible = false;
    if (!me.dead && ragdoll.age > 1.1 && (ragdoll.restTime > 0.45 || ragdoll.age > 4.5)) {
      // get back up where the body came to rest
      ragdoll.stop(); mp.ragActive = false;
      player.y = Math.max(0.01, ragdoll.lowest());
      let g = 0; while (api.boxHits(player.x, player.y, player.z) && g++ < 60) player.y += 0.2;
      player.eye = player.y + 1.55; player.peakY = player.y; player.fallHeight = 0; player.fallSpeed = 0;
    }
  }

  /* ------------------------------------------------------------------ commands & keys */
  function togglePvp() {
    if (!net.joined) return;
    if (me.dead) return toast('YOU ARE DEAD', 'bad');
    if (me.pvp && me.combat) { toast("IN COMBAT - CAN'T DISABLE PVP", 'bad'); }
    outCmds.push({ c: 'pvp', on: !me.pvp });
  }
  function castVote(yes) { if (vote) outCmds.push({ c: 'vote', yes }); }

  window.addEventListener('keydown', (e) => {
    if (!mp.active || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!modal.classList.contains('hidden')) return;
    if (e.code === 'Tab') { e.preventDefault(); renderBoard(); board.classList.add('on'); return; }
    if (!api.isRunning() && !(e.code === 'Enter' && me.dead)) return;
    if (e.code === 'KeyX') togglePvp();
    else if (e.code === 'KeyY') castVote(true);
    else if (e.code === 'KeyN') castVote(false);
    else if (e.code === 'Enter' && me.dead) { e.preventDefault(); e.stopPropagation(); respawn(); }
  }, true);
  window.addEventListener('keyup', (e) => { if (e.code === 'Tab') board.classList.remove('on'); });

  /* ------------------------------------------------------------------ per-frame */
  function frame(dt) {
    if (mp.ragActive && ragdoll) updateLocalRagdoll(dt);
    for (const r of remotes.values()) updateRemote(r, dt);
    lastHud += dt;
    if (lastHud > 0.5) { lastHud = 0; renderHud(); }
  }

  const R2 = (v) => Math.round(v * 100) / 100;
  return {
    sendCarve: (a) => { carveBuf.push(a); },
    sendBurn: (id) => { burnBuf.push(id); },
    sendStamp: (list) => { outEvents.push({ k: 'stamp', d: list }); },
    sendVdmg: (a) => { vdmgBuf.push(a); },
    queueIgnite: (id) => { if (igniteBuf.length < 200) igniteBuf.push(id); },
    fireAdded: (id) => { if (fireBuf.length < 2000) fireBuf.push(id); },
    sendFx: (k, x, y, z) => { outEvents.push({ k, x: R2(x), y: R2(y), z: R2(z) }); },
    onThrow: (t, x, y, z, vx, vy, vz) => { outEvents.push({ k: 'proj', t, x: R2(x), y: R2(y), z: R2(z), vx: R2(vx), vy: R2(vy), vz: R2(vz) }); },
    onExplode, onSlam, onHammer, onPellet, onBeam, projectileHit,
    vehicleTaken: (i) => { for (const r of remotes.values()) if (r.st && r.st.vp && r.st.vp[0] === i && r.info && !r.info.dead) return true; return false; },
    proposeRebuild: () => { outCmds.push({ c: 'propose', kind: 'rebuild' }); },
    proposeMap: (n) => { outCmds.push({ c: 'propose', kind: 'map', map: n }); },
    frame,
  };
}
