/**
 * In-memory multiplayer room server for SMASHDOWN.
 *
 * Transport is a single POST endpoint (see src/app/api/mp/route.ts): every client calls "sync" ~15 times a
 * second, sending its own state plus any world events, and receives everybody else's state plus every event
 * it has not seen yet. The server is authoritative for: who is in the room, health / death, PVP mode,
 * the "in combat" lock, and the vote that gates rebuilding and map changes.
 */

type Json = Record<string, unknown>;

export interface NetEvent {
  seq: number;
  k: string;
  from?: string;
  to?: string;
  [key: string]: unknown;
}

interface Vote {
  id: number;
  kind: "map" | "rebuild";
  map: number;
  by: string;
  yes: Set<string>;
  no: Set<string>;
  expires: number;
}

interface Player {
  id: string;
  token: string;
  name: string;
  color: string;
  st: Json | null;
  lastSeen: number;
  pvp: boolean;
  hp: number;
  dead: boolean;
  protectUntil: number;
  combat: Set<string>;
  kills: number;
  deaths: number;
  joinedAt: number;
}

interface Room {
  code: string;
  players: Map<string, Player>;
  seq: number;
  events: NetEvent[];
  worldLog: NetEvent[];
  worldLogWeight: number;
  map: number;
  vote: Vote | null;
  voteSeq: number;
  lastVoteEnd: number;
  hostId: string | null;
}

const MAP_COUNT = 4;
const PLAYER_TIMEOUT_MS = 9000;
const VOTE_TIME_MS = 20000;
const VOTE_COOLDOWN_MS = 2500;
const MAX_PLAYERS = 12;
const MAX_HP = 100;
const MAX_EVENTS = 1500;
const MAX_LOG_WEIGHT = 250000;
const COLORS = ["#ff6a4d", "#4db8ff", "#7dff6a", "#ffd84a", "#d06aff", "#4dffd8", "#ff8ad8", "#ffa94d", "#a0b4ff", "#c8ff4d", "#ff4d79", "#8affc8"];
const WORLD_KINDS = new Set(["carve", "stamp", "burn", "vdmg", "vpark"]);

const g = globalThis as typeof globalThis & { __smashdownRooms?: Map<string, Room>; __smashdownSweep?: ReturnType<typeof setInterval> };
const rooms: Map<string, Room> = g.__smashdownRooms ?? (g.__smashdownRooms = new Map());

function now() {
  return Date.now();
}

function rid(n = 10) {
  const c = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < n; i++) s += c[Math.floor(Math.random() * c.length)];
  return s;
}

function cleanRoomCode(code: unknown) {
  const s = String(code ?? "").toUpperCase().replace(/[^A-Z0-9_-]/g, "").slice(0, 16);
  return s || "LOBBY";
}

function cleanName(name: unknown) {
  const s = String(name ?? "").replace(/[^\w \-.!?]/g, "").trim().slice(0, 14);
  return s || "PLAYER" + Math.floor(Math.random() * 900 + 100);
}

function getRoom(code: string): Room {
  let r = rooms.get(code);
  if (!r) {
    r = {
      code,
      players: new Map(),
      seq: 0,
      events: [],
      worldLog: [],
      worldLogWeight: 0,
      map: 0,
      vote: null,
      voteSeq: 0,
      lastVoteEnd: 0,
      hostId: null,
    };
    rooms.set(code, r);
  }
  return r;
}

function push(room: Room, ev: Omit<NetEvent, "seq">): NetEvent {
  const e = { ...ev, seq: ++room.seq } as NetEvent;
  room.events.push(e);
  if (room.events.length > MAX_EVENTS) room.events.splice(0, room.events.length - MAX_EVENTS);
  if (WORLD_KINDS.has(e.k)) {
    const w = Array.isArray(e.d) ? (e.d as unknown[]).length : 1;
    if (room.worldLogWeight + w <= MAX_LOG_WEIGHT) {
      room.worldLog.push(e);
      room.worldLogWeight += w;
    }
  }
  return e;
}

function sys(room: Room, text: string, to?: string, tone = "info") {
  push(room, { k: "msg", text, to, tone });
}

function pickHost(room: Room) {
  if (room.hostId && room.players.has(room.hostId)) return;
  let best: Player | null = null;
  for (const p of room.players.values()) if (!best || p.joinedAt < best.joinedAt) best = p;
  room.hostId = best ? best.id : null;
}

function hasCombat(room: Room, p: Player) {
  for (const id of [...p.combat]) {
    const o = room.players.get(id);
    if (!o || o.dead) p.combat.delete(id);
  }
  return p.combat.size > 0;
}

function clearCombatWith(room: Room, id: string) {
  for (const o of room.players.values()) o.combat.delete(id);
  const me = room.players.get(id);
  if (me) me.combat.clear();
}

function removePlayer(room: Room, id: string, reason: string) {
  const p = room.players.get(id);
  if (!p) return;
  room.players.delete(id);
  clearCombatWith(room, id);
  if (room.vote) {
    room.vote.yes.delete(id);
    room.vote.no.delete(id);
  }
  push(room, { k: "leave", id });
  sys(room, `${p.name} ${reason}`);
  pickHost(room);
  if (room.players.size === 0) {
    rooms.delete(room.code);
  }
}

function resolveVote(room: Room) {
  const v = room.vote;
  if (!v) return;
  const total = room.players.size;
  let result: "pass" | "fail" | null = null;
  // The vote must be chosen by MORE than 50% of the players in the game.
  if (v.yes.size * 2 > total) result = "pass";
  else if (v.no.size * 2 >= total) result = "fail";
  else if (now() > v.expires) result = "fail";
  if (!result) return;
  room.vote = null;
  room.lastVoteEnd = now();
  const label = v.kind === "map" ? `MAP CHANGE (${v.map + 1}/${MAP_COUNT})` : "REBUILD";
  push(room, { k: "voteEnd", vote: v.id, result, kind: v.kind, yes: v.yes.size, no: v.no.size, total });
  if (result === "pass") {
    sys(room, `VOTE PASSED: ${label}`, undefined, "good");
    room.worldLog = [];
    room.worldLogWeight = 0;
    if (v.kind === "map") room.map = v.map;
    for (const p of room.players.values()) {
      if (v.kind === "map") {
        p.hp = MAX_HP;
        p.dead = false;
        p.combat.clear();
        p.protectUntil = now() + 3000;
      }
    }
    push(room, { k: "reset", map: room.map, rebuild: v.kind === "rebuild" });
  } else {
    sys(room, `VOTE FAILED: ${label}`, undefined, "bad");
  }
}

function sweep() {
  const t = now();
  for (const room of [...rooms.values()]) {
    for (const p of [...room.players.values()]) {
      if (t - p.lastSeen > PLAYER_TIMEOUT_MS) removePlayer(room, p.id, "disconnected");
    }
    if (rooms.has(room.code)) resolveVote(room);
  }
}

if (!g.__smashdownSweep) {
  g.__smashdownSweep = setInterval(sweep, 2000);
  (g.__smashdownSweep as unknown as { unref?: () => void }).unref?.();
}

function publicPlayer(p: Player, room: Room) {
  return {
    id: p.id,
    name: p.name,
    color: p.color,
    pvp: p.pvp,
    hp: Math.round(p.hp),
    dead: p.dead,
    combat: hasCombat(room, p),
    kills: p.kills,
    deaths: p.deaths,
    prot: p.protectUntil > now(),
    host: room.hostId === p.id,
    st: p.st,
  };
}

function voteView(room: Room) {
  const v = room.vote;
  if (!v) return null;
  return {
    id: v.id,
    kind: v.kind,
    map: v.map,
    by: room.players.get(v.by)?.name ?? "?",
    yes: v.yes.size,
    no: v.no.size,
    total: room.players.size,
    left: Math.max(0, Math.round((v.expires - now()) / 1000)),
    yesIds: [...v.yes],
    noIds: [...v.no],
  };
}

function num(x: unknown, fallback = 0) {
  const n = Number(x);
  return Number.isFinite(n) ? n : fallback;
}

function runCommand(room: Room, p: Player, c: Json) {
  switch (c.c) {
    case "pvp": {
      const want = !!c.on;
      if (p.dead) return sys(room, "YOU ARE DEAD", p.id, "bad");
      if (!want && p.pvp) {
        if (hasCombat(room, p)) {
          const names = [...p.combat].map((id) => room.players.get(id)?.name).filter(Boolean).join(", ");
          return sys(room, `IN COMBAT - CAN'T DISABLE PVP (${names})`, p.id, "bad");
        }
      }
      if (p.pvp !== want) {
        p.pvp = want;
        sys(room, `${p.name} ${want ? "ENABLED" : "DISABLED"} PVP`, undefined, want ? "bad" : "info");
      }
      return;
    }
    case "propose": {
      const kind = c.kind === "map" ? "map" : "rebuild";
      if (room.vote) return sys(room, "A VOTE IS ALREADY RUNNING", p.id, "bad");
      if (now() - room.lastVoteEnd < VOTE_COOLDOWN_MS) return sys(room, "WAIT A MOMENT BEFORE THE NEXT VOTE", p.id, "bad");
      const map = kind === "map" ? ((Math.floor(num(c.map)) % MAP_COUNT) + MAP_COUNT) % MAP_COUNT : room.map;
      room.vote = { id: ++room.voteSeq, kind, map, by: p.id, yes: new Set([p.id]), no: new Set(), expires: now() + VOTE_TIME_MS };
      push(room, { k: "voteStart", vote: room.vote.id, kind, map, by: p.name });
      sys(room, `${p.name} STARTED A VOTE: ${kind === "map" ? `CHANGE MAP (${map + 1}/${MAP_COUNT})` : "REBUILD"} - [Y] YES / [N] NO`, undefined, "vote");
      resolveVote(room);
      return;
    }
    case "vote": {
      const v = room.vote;
      if (!v) return;
      if (c.yes) {
        v.no.delete(p.id);
        v.yes.add(p.id);
      } else {
        v.yes.delete(p.id);
        v.no.add(p.id);
      }
      resolveVote(room);
      return;
    }
    case "respawn": {
      if (!p.dead) return;
      p.dead = false;
      p.hp = MAX_HP;
      p.protectUntil = now() + 3000;
      push(room, { k: "respawn", id: p.id });
      return;
    }
    case "chat": {
      const text = String(c.text ?? "").slice(0, 120);
      if (text) push(room, { k: "chat", from: p.id, name: p.name, text });
      return;
    }
  }
}

function applyHit(room: Room, a: Player, h: Json) {
  const v = room.players.get(String(h.v));
  if (!v || v.id === a.id) return;
  if (a.dead || v.dead) return;
  if (!a.pvp || !v.pvp) return;
  if (v.protectUntil > now()) return;
  const dmg = Math.max(0, Math.min(150, num(h.dmg)));
  if (dmg <= 0) return;
  v.hp = Math.max(0, v.hp - dmg);
  a.combat.add(v.id);
  v.combat.add(a.id);
  const imp = Array.isArray(h.imp) ? (h.imp as unknown[]).slice(0, 3).map((n) => Math.max(-40, Math.min(40, num(n)))) : [0, 0, 0];
  const died = v.hp <= 0;
  push(room, { k: "hit", a: a.id, v: v.id, hp: Math.round(v.hp), dmg: Math.round(dmg), rag: !!h.rag || died, imp, w: String(h.w ?? "").slice(0, 12), died });
  if (died) {
    v.dead = true;
    v.deaths++;
    a.kills++;
    // Death ends every fight the victim was in, which frees the survivors to switch PVP off again.
    clearCombatWith(room, v.id);
    push(room, { k: "kill", killer: a.id, victim: v.id, killerName: a.name, victimName: v.name, w: String(h.w ?? "").slice(0, 12) });
  }
}

export function handle(body: Json): Json {
  sweep();
  const action = String(body.a ?? "");

  if (action === "join") {
    const code = cleanRoomCode(body.room);
    const room = getRoom(code);
    if (room.players.size >= MAX_PLAYERS) return { ok: false, error: "ROOM IS FULL" };
    const used = new Set([...room.players.values()].map((p) => p.color));
    const color = COLORS.find((c) => !used.has(c)) ?? COLORS[room.players.size % COLORS.length];
    const p: Player = {
      id: rid(8),
      token: rid(20),
      name: cleanName(body.name),
      color,
      st: null,
      lastSeen: now(),
      pvp: false,
      hp: MAX_HP,
      dead: false,
      protectUntil: now() + 3000,
      combat: new Set(),
      kills: 0,
      deaths: 0,
      joinedAt: now(),
    };
    room.players.set(p.id, p);
    pickHost(room);
    push(room, { k: "join", id: p.id, name: p.name });
    sys(room, `${p.name} JOINED`, undefined, "good");
    return {
      ok: true,
      id: p.id,
      token: p.token,
      room: room.code,
      name: p.name,
      color: p.color,
      map: room.map,
      seq: room.seq,
      log: room.worldLog,
    };
  }

  const room = rooms.get(cleanRoomCode(body.room));
  const p = room?.players.get(String(body.id ?? ""));
  if (!room || !p || p.token !== body.token) return { ok: false, error: "SESSION EXPIRED", expired: true };
  p.lastSeen = now();

  if (action === "leave") {
    removePlayer(room, p.id, "LEFT");
    return { ok: true };
  }

  if (action === "sync") {
    if (body.st && typeof body.st === "object") p.st = body.st as Json;
    const evs = Array.isArray(body.ev) ? (body.ev as Json[]).slice(0, 200) : [];
    for (const e of evs) {
      const k = String(e.k ?? "");
      if (!k || k === "hit" || k === "kill" || k === "respawn" || k === "reset" || k === "msg" || k === "chat" || k === "join" || k === "leave" || k.startsWith("vote")) continue;
      push(room, { ...e, k, from: p.id });
    }
    const cmds = Array.isArray(body.cmd) ? (body.cmd as Json[]).slice(0, 20) : [];
    for (const c of cmds) runCommand(room, p, c);
    const hits = Array.isArray(body.hits) ? (body.hits as Json[]).slice(0, 40) : [];
    for (const h of hits) applyHit(room, p, h);
    resolveVote(room);
    pickHost(room);

    const since = num(body.since);
    const out = room.events.filter((e) => e.seq > since && (!e.to || e.to === p.id) && e.from !== p.id);
    const players = [...room.players.values()].filter((o) => o.id !== p.id).map((o) => publicPlayer(o, room));
    const me = publicPlayer(p, room);
    return {
      ok: true,
      seq: room.seq,
      t: now(),
      me: { ...me, st: undefined },
      host: room.hostId,
      players,
      evs: out,
      vote: voteView(room),
      map: room.map,
      count: room.players.size,
    };
  }

  return { ok: false, error: "UNKNOWN ACTION" };
}
