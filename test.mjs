// Self-check for sudoku.js: `node test.mjs`
import assert from "node:assert/strict";
import { generate, grade, countSolutions, logicSolve, nextHint, solve, isSolved, LEVELS } from "./sudoku.js";
import { reduce, view, COUNTDOWN_MS } from "./server/room.js";

const seen = {};
for (let level = 0; level < 4; level++) {
  const t = Date.now();
  for (let n = 0; n < 10; n++) {
    const { puzzle, solution } = generate(level);
    assert.equal(countSolutions(puzzle), 1, "unique solution");
    assert.equal(grade(puzzle), level, "grades at requested level");
    assert.deepEqual(solve(puzzle), solution);

    // Every technique step must agree with the real solution: placements correct, never eliminates the true digit.
    for (const s of logicSolve(puzzle).steps) {
      seen[s.name] = (seen[s.name] ?? 0) + 1;
      if (s.place) assert.equal(solution[s.place[0]], s.place[1], `${s.name} placed wrong digit`);
      else for (const [i, m] of s.elim) assert.ok(!(m & (1 << solution[i])), `${s.name} eliminated the answer`);
    }

    // Following hints alone must solve the puzzle, each hint correct.
    const v = puzzle.slice();
    while (v.includes(0)) {
      const h = nextHint(v, solution);
      assert.equal(h.value, solution[h.cell], `hint ${h.technique} wrong`);
      assert.ok(h.nudge && h.why && h.habit && h.region.length && h.focus.includes(h.cell));
      v[h.cell] = h.value;
    }
  }
  console.log(`${LEVELS[level]}: 10 puzzles ok, ${((Date.now() - t) / 10).toFixed(0)}ms avg`);
}
console.log("techniques used:", seen);
for (const name of ["Hidden single", "Naked single", "Naked pair", "Pointing"]) assert.ok(seen[name], `${name} never exercised`);

// ---- isSolved: the server's only check on a finish
{
  const { puzzle, solution } = generate(0);
  assert.ok(isSolved(puzzle, solution));
  const swapped = solution.slice(); [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  assert.ok(!isSolved(puzzle, swapped), "swapped cells");
  const g = puzzle.findIndex(Boolean), other = solution.slice();
  other[g] = other[g] % 9 + 1;
  assert.ok(!isSolved(puzzle, other), "changed a given");
  assert.ok(!isSolved(puzzle, "nope") && !isSolved(puzzle, solution.slice(1)));
}

// ---- race rules
{
  const { puzzle, solution } = generate(0);
  const room = {}, t = 1_000_000;
  const create = { type: "join", name: "Ann", puzzle, level: 0, mode: "normal" };
  assert.equal(reduce(room, "b", { type: "join", name: "Bob" }, t), "No such race");
  assert.equal(reduce(room, "a", create, t), undefined);
  assert.equal(reduce(room, "a", { type: "start" }, t), "Wait for someone to join");
  assert.equal(reduce(room, "b", { type: "join", name: "Bob" }, t), undefined);
  assert.equal(reduce(room, "x", create, t), "Room code taken, try again");
  assert.equal(reduce(room, "b", { type: "start" }, t), "Only the host can start");

  // Host leaves the lobby: the next player takes over.
  reduce(room, "a", { type: "leave" }, t);
  assert.equal(room.host, "b");
  reduce(room, "a", { type: "join" }, t); // rejoin, not duplicated
  assert.equal(room.players.length, 2);
  for (let k = 3; k <= 8; k++) reduce(room, `p${k}`, { type: "join" }, t);
  assert.equal(reduce(room, "p9", { type: "join" }, t), "Race is full");
  for (let k = 3; k <= 8; k++) reduce(room, `p${k}`, { type: "leave" }, t);

  assert.equal(reduce(room, "b", { type: "start" }, t), undefined);
  assert.equal(room.players.length, 2, "players who left before the start are dropped");
  assert.equal(view(room, t).startIn, COUNTDOWN_MS);
  assert.equal(reduce(room, "c", { type: "join" }, t), "Race already started");
  assert.equal(reduce(room, "a", { type: "finish", values: solution }, t), "That board isn't solved", "before the countdown ends");

  const go = t + COUNTDOWN_MS;
  assert.equal(reduce(room, "a", { type: "finish", values: puzzle }, go + 5000), "That board isn't solved");
  reduce(room, "b", { type: "progress", filled: 50, mistakes: 1, hints: 2 }, go + 1000);
  reduce(room, "a", { type: "finish", values: solution, hints: 0 }, go + 70000);
  reduce(room, "b", { type: "finish", values: solution }, go + 60000);
  assert.equal(room.players.find((p) => p.id === "b").ms, 60000, "server clock decides");
  assert.equal(room.phase, "over");
  assert.deepEqual(view(room, go).players.map((p) => [p.id, p.time]), [["a", 70000], ["b", 120000]], "hint penalties rank b second");

  // Rematch: offline players are dropped, a racer who goes out doesn't block the end, nor does one who leaves.
  reduce(room, "c", { type: "join" }, go); // refused, not in the room
  assert.equal(reduce(room, "a", { type: "rematch", puzzle, level: 1, mode: "hardcore" }, go), "Only the host can start a rematch");
  reduce(room, "b", { type: "rematch", puzzle, level: 1, mode: "hardcore" }, go);
  assert.equal(room.round, 2);
  assert.ok(room.players.every((p) => p.ms == null && p.hints === 0));
  const go2 = go + COUNTDOWN_MS;
  reduce(room, "a", { type: "out" }, go2 + 1000);
  assert.equal(room.phase, "racing");
  reduce(room, "b", { type: "leave" }, go2 + 2000);
  assert.equal(room.phase, "over");
  assert.equal(room.host, "a");
  assert.deepEqual(view(room, go2).players.map((p) => p.id), ["a", "b"], "out ranks above left");

  assert.equal(reduce({}, "a", { type: "join", puzzle: [1], level: 0, mode: "normal" }, t), "Bad puzzle");
  assert.equal(reduce(room, "a", { type: "progress", filled: 999 }, t), undefined); // ignored, not crashed
}
console.log("all checks passed");
