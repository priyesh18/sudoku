// Race rules, no I/O. The Durable Object stores `room` and calls reduce() for every message.
// Everything a client sends is untrusted: validate shapes here.
import { isSolved } from "../sudoku.js";

export const MAX_PLAYERS = 8, MAX_HINTS = 3, PENALTY_MS = 30000, COUNTDOWN_MS = 3000;

const int = (n, lo, hi) => Number.isInteger(n) && n >= lo && n <= hi;
const cleanName = (s) => (typeof s === "string" ? s.trim().slice(0, 20) : "") || "Player";
const validGame = (m) => Array.isArray(m.puzzle) && m.puzzle.length === 81 && m.puzzle.every((d) => int(d, 0, 9)) && int(m.level, 0, 3) && ["normal", "hardcore"].includes(m.mode);
const done = (p) => p.ms != null || p.out;
const online = (room) => room.players.filter((p) => p.online);
const reset = (p) => Object.assign(p, { filled: 0, mistakes: 0, hints: 0, ms: null, out: false });

function begin(room, now) {
  room.players = online(room).map(reset); // whoever isn't here at the start doesn't race
  Object.assign(room, { phase: "racing", startAt: now + COUNTDOWN_MS, round: (room.round ?? 0) + 1 });
}

// The race is over once nobody still connected is playing. Players who left don't hold it up.
const settle = (room) => { if (room.phase === "racing" && online(room).every(done)) room.phase = "over"; };

// Mutates room; returns an error string to send back to the sender, or undefined.
export function reduce(room, id, msg, now) {
  if (typeof id !== "string" || !id || id.length > 64 || !msg || typeof msg !== "object") return "Bad message";
  if (msg.type === "join" && msg.puzzle) {
    if (room.players?.some((p) => p.online && p.id !== id)) return "Room code taken, try again";
    if (!validGame(msg)) return "Bad puzzle";
    // A host creating the room, or reviving one nobody is connected to.
    Object.assign(room, { phase: "lobby", host: id, level: msg.level, mode: msg.mode, puzzle: msg.puzzle, startAt: 0, round: 0, players: [] });
  }
  if (!room.players) return "No such race";
  const me = room.players.find((p) => p.id === id);

  switch (msg.type) {
    case "join":
      if (me) { me.online = true; if (msg.name) me.name = cleanName(msg.name); break; }
      if (room.phase !== "lobby") return "Race already started";
      if (room.players.length >= MAX_PLAYERS) return "Race is full";
      room.players.push(reset({ id, name: cleanName(msg.name), online: true }));
      break;
    case "leave":
      if (!me) return;
      me.online = false;
      if (room.host === id) room.host = online(room)[0]?.id ?? id; // earliest joined still here
      settle(room);
      break;
    case "name":
      if (!me) return "Not in this race";
      me.name = cleanName(msg.name);
      break;
    case "start":
      if (room.host !== id || room.phase !== "lobby") return "Only the host can start";
      if (online(room).length < 2) return "Wait for someone to join";
      begin(room, now);
      break;
    case "rematch":
      if (room.host !== id || room.phase !== "over") return "Only the host can start a rematch";
      if (!validGame(msg)) return "Bad puzzle";
      if (online(room).length < 2) return "Everyone else left";
      Object.assign(room, { level: msg.level, mode: msg.mode, puzzle: msg.puzzle });
      begin(room, now);
      break;
    case "progress":
      if (!me || room.phase !== "racing" || done(me)) return;
      if (int(msg.filled, 0, 81)) me.filled = msg.filled;
      if (int(msg.mistakes, 0, 81)) me.mistakes = msg.mistakes;
      if (int(msg.hints, 0, MAX_HINTS)) me.hints = Math.max(me.hints, msg.hints);
      break;
    case "finish":
      if (!me || room.phase !== "racing" || done(me)) return; // a resend after reconnect is fine
      if (now < room.startAt || !isSolved(room.puzzle, msg.values)) return "That board isn't solved";
      if (int(msg.hints, 0, MAX_HINTS)) me.hints = Math.max(me.hints, msg.hints);
      Object.assign(me, { filled: 81, ms: now - room.startAt });
      settle(room);
      break;
    case "out":
      if (!me || room.phase !== "racing" || done(me)) return;
      me.out = true;
      settle(room);
      break;
    default:
      return "Unknown message";
  }
}

// Finishers by time with hint penalties, then people still playing, then out, then left.
const rank = (p) => (p.ms != null ? [0, p.ms + p.hints * PENALTY_MS] : !p.out && p.online ? [1, -p.filled] : [p.out ? 2 : 3, 0]);

// What every client receives. startIn is relative so phone clock skew doesn't matter.
export function view(room, now) {
  const players = room.players.map((p) => ({ ...p, time: p.ms == null ? null : p.ms + p.hints * PENALTY_MS }));
  players.sort((a, b) => { const [x, y] = [rank(a), rank(b)]; return x[0] - y[0] || x[1] - y[1]; });
  const { phase, host, level, mode, puzzle, round } = room;
  return { phase, host, level, mode, puzzle, round, startIn: room.startAt ? room.startAt - now : null, players };
}
