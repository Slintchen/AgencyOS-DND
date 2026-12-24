import assert from "node:assert/strict";
import test from "node:test";
import { advance, begin, checkEnd, chooseTarget, surprisedTurn, type Fighter } from "../battle.js";

function fighter(id: string, faction: string, values: Partial<Fighter> = {}): Fighter {
  return {
    id,
    name: id,
    faction,
    npc: true,
    x: 0,
    y: 0,
    surprised: false,
    initiative: 0,
    bonus: 0,
    hp: 10,
    dead: false,
    disabled: false,
    speed: 30,
    ...values,
  };
}

const noTie = () => assert.fail("Only a tie needs a random pick");

test("2014: DM surprise keeps the first turn, blocking movement and attacks until it ends", () => {
  const roster = [fighter("watch", "A", { surprised: true }), fighter("hero", "B", { npc: false })];
  const snapshot = structuredClone(roster);
  const rolls = [18, 9];
  const b = begin(roster, "2014", "npc", () => rolls.shift()!);
  assert.deepEqual(roster, snapshot);
  const [watch, hero] = b.fighters;
  assert.equal(watch.initiative, 18);
  assert.equal(hero.initiative, 9);
  assert.equal(b.current, watch.id);
  assert.equal(surprisedTurn(b, watch), true);
  assert.equal(chooseTarget(b, watch, noTie), undefined);
  assert.match(b.log[0], /突袭.*不能移动.*不能反应/);
  advance(b);
  assert.equal(b.current, hero.id);
  assert.equal(surprisedTurn(b, hero), false);
  advance(b);
  assert.equal(b.round, 2);
  assert.equal(b.current, watch.id);
  assert.equal(surprisedTurn(b, watch), false);
  assert.equal(chooseTarget(b, watch, noTie), hero);
});

test("2024: surprise uses the lower d20 plus bonus; exact ties keep DM order, not PC or bonus priority", () => {
  const rolls = [19, 6, 5, 2, 20];
  const purposes: string[] = [];
  const b = begin(
    [
      fighter("watch", "A", { surprised: true, bonus: 2 }),
      fighter("hero", "B", { npc: false, bonus: 3 }),
      fighter("spy", "C", { surprised: true, disabled: true }),
    ],
    "2024",
    "manual",
    (purpose) => {
      purposes.push(purpose);
      return rolls.shift()!;
    },
  );
  assert.equal(purposes.length, 5);
  assert.match(purposes[1], /watch.*劣势/);
  assert.match(b.log[0], /19、6.*取 6.*\+2 = 8/);
  assert.deepEqual(
    b.fighters.map((f) => [f.id, f.initiative]),
    [
      ["watch", 8],
      ["hero", 8],
      ["spy", 2],
    ],
  );
  assert.equal(b.current, "watch");
  assert.equal(surprisedTurn(b, b.fighters[0]), false);
  assert.equal(
    chooseTarget(b, b.fighters[0], () => 0),
    b.fighters[1],
  );
});

test("Exhaustion imposes initiative disadvantage only in 2014; incapacity only in 2024", () => {
  const roster = [
    fighter("guard", "A", { disabled: true }),
    fighter("hero", "B", { npc: false, exhausted: true }),
  ];
  for (const edition of ["2014", "2024"] as const) {
    const rolls = [19, 4, 12];
    const b = begin(roster, edition, "manual", () => rolls.shift()!);
    assert.equal(rolls.length, 0);
    assert.equal(b.current, edition === "2014" ? "guard" : "hero");
    assert.equal(b.fighters[1].initiative, 4);
    assert.match(b.log[edition === "2014" ? 1 : 0], edition === "2014" ? /力竭/ : /失能/);
  }
});

test("A dead cursor and zero-HP NPC are skipped, while a downed player retains death saves and can recover", () => {
  const b = begin(
    [
      fighter("hero", "A", { npc: false, hp: 0, disabled: true }),
      fighter("wolf", "B"),
      fighter("rat", "C"),
      fighter("bat", "B"),
    ],
    "2024",
    "npc",
    () => 10,
  );
  const [hero, wolf, rat, bat] = b.fighters;
  assert.equal(b.current, hero.id);
  advance(b);
  assert.equal(b.current, wolf.id);
  wolf.dead = true;
  rat.hp = 0;
  advance(b);
  assert.equal(b.current, bat.id);
  assert.equal(b.round, 1);
  assert.equal(chooseTarget(b, bat, noTie), undefined);
  advance(b);
  assert.equal(b.round, 2);
  assert.equal(b.current, hero.id);
  Object.assign(hero, { hp: 1, disabled: false });
  advance(b);
  assert.equal(chooseTarget(b, bat, noTie), hero);
});

test("Nearest hostile on a five-foot grid can be an NPC; equal-distance draws include both kinds", () => {
  const b = begin(
    [
      fighter("actor", "A", { x: -2, y: -3 }),
      fighter("ally", "A", { x: -2, y: -3 }),
      fighter("hero", "B", { npc: false, x: 1, y: -3 }),
      fighter("foe", "C", { x: -4, y: -1 }),
      fighter("corpse", "D", { dead: true, x: -2, y: -3 }),
      fighter("down", "E", { hp: 0, x: -2, y: -3 }),
    ],
    "2024",
    "npc",
    () => 10,
  );
  const [actor, , hero, foe] = b.fighters;
  assert.equal(chooseTarget(b, actor, noTie), foe);
  hero.x = 0;
  for (const index of [0, 1]) {
    const target = chooseTarget(b, actor, (length) => {
      assert.equal(length, 2);
      return index;
    });
    assert.equal(target, [hero, foe][index]);
  }
  hero.x = -1;
  assert.equal(chooseTarget(b, actor, noTie), hero);
  actor.disabled = true;
  assert.equal(chooseTarget(b, actor, noTie), undefined);
});

test("The last PC death ends both modes even with multiple hostile NPC factions still standing", () => {
  for (const mode of ["manual", "npc"] as const) {
    const b = begin(
      [
        fighter("one", "A", { npc: false }),
        fighter("two", "A", { npc: false }),
        fighter("wolf", "B"),
        fighter("bat", "C"),
      ],
      "2014",
      mode,
      () => 10,
    );
    const [one, two, wolf] = b.fighters;
    one.dead = true;
    advance(b);
    assert.equal(b.current, two.id);
    two.dead = true;
    checkEnd(b);
    assert.match(b.reason, /玩家.*阵亡/);
    assert.equal(b.current, "");
    assert.equal(chooseTarget(b, wolf, noTie), undefined);
    const ended = structuredClone(b);
    advance(b);
    assert.deepEqual(b, ended);
  }
});

test("NPC-only encounters run until opposition falls; empty, allied and fully disabled rosters never spin", () => {
  const a = fighter("wolf", "A");
  const b = fighter("bat", "B");
  const duel = begin([a, b], "2024", "npc", () => 10);
  assert.equal(duel.current, a.id);
  duel.fighters[1].hp = 0;
  advance(duel);
  assert.match(duel.reason, /无对立阵营/);
  assert.equal(duel.current, "");
  for (const roster of [
    [],
    [a, { ...b, faction: "A" }],
    [a, b].map((f) => ({ ...f, disabled: true })),
  ]) {
    const ended = begin(roster, "2024", "npc", () => 10);
    assert.ok(ended.reason);
    assert.equal(ended.current, "");
  }
});
