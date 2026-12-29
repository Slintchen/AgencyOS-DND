import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { act } from "../automation.js";
import { begin, type Battle, type Fighter } from "../battle.js";
import {
  clearStrategy,
  setStrategy,
  strategyCommand,
  strategyResponse,
  strategyTarget,
  strategyView,
} from "../strategy.js";
import type { Turn } from "../turn.js";

function setup(edition: Battle["edition"] = "2024") {
  const fighters = ["弓手", "前锋", "伤员", "卫士", "后卫", "远客", "同伴"].map(
    (name, index): Fighter => ({
      name,
      id: randomUUID(),
      npc: index === 0 || index === 6,
      faction: index === 0 || index === 6 ? "守军" : "旅团",
      x: [0, 2, 3, 4, 6, 7, 1][index],
      y: index === 4 ? 6 : 0,
      hp: [10, 7, 3, 15, 9, 1, 2][index],
      speed: 30,
      dead: false,
      disabled: false,
      surprised: false,
      initiative: 0,
      bonus: 0,
    }),
  );
  const b = begin(fighters, edition, "npc", () => 10);
  const [actor, near, weak, strong, far, beyond, ally] = b.fighters;
  const cards = new Map<string, ModuleSheet>(
    b.fighters.map(({ id, name }) => [
      id,
      {
        id,
        name,
        kind: `adventurer${edition}`,
        ownerId: id,
        module: "dnd5e",
        version: 3,
        createdAt: new Date(),
        updatedAt: new Date(),
        computed: { ac: 10 },
        values: {
          mainWeapon: "sling",
          mainProficient: true,
          classId: "fighter",
          level: 1,
          con: 10,
          str: 16,
          dex: 16,
          exhaustion: 0,
          damage: 0,
          tempHp: 0,
          conditions: [],
        },
      },
    ]),
  );
  const rolls: string[] = [];
  const dice: number[] = [];
  const t: Turn = {
    b,
    actor,
    cards,
    card: cards.get(actor.id)!,
    visible: new Set(cards.keys()),
    patch: (card, values) => {
      Object.assign(card.values, values);
    },
    roll: (expression, purpose) => {
      rolls.push(`${expression} ${purpose}`);
      return dice.shift() ?? assert.fail(`Unexpected roll: ${expression} ${purpose}`);
    },
  };
  const cmd = strategyCommand.parse({
    op: "strategy",
    version: 1,
    target: actor.id,
    cardVersion: 3,
    strategy: "weakest",
  });
  function select(strategy: typeof cmd.strategy) {
    b.paused = true;
    setStrategy(b, cards, { ...cmd, strategy, boardVersion: b.board ? 1 : undefined });
    b.paused = false;
  }
  const view = () => strategyResponse.parse(strategyView(b, cards));
  return {
    b,
    t,
    actor,
    near,
    weak,
    strong,
    far,
    beyond,
    ally,
    cards,
    rolls,
    dice,
    select,
    cmd,
    view,
  };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: four strategies use only eligible enemies in normal range, including diagonals`, () => {
    const { b, t, near, weak, strong, far, beyond, cards, select, view, rolls } = setup(edition);
    const before = structuredClone({ log: b.log, cards, fighters: b.fighters });
    assert.equal(strategyTarget(t), near);
    for (const [strategy, target] of [
      ["weakest", weak],
      ["strongest", strong],
      ["farthest", far],
      ["nearest", near],
    ] as const) {
      select(strategy);
      assert.equal(strategyTarget(t), target);
      const { npcs, options } = view();
      assert.equal(options.length, 4);
      assert.equal(npcs.length, 2);
      assert.equal(npcs[0].strategy, strategy);
      assert.ok(npcs[0].decision?.includes(target.name));
      assert.ok(!npcs[0].decision?.includes(beyond.name));
      assert.deepEqual(npcs[1], { id: b.fighters[6].id, strategy: "nearest", cardVersion: 3 });
    }
    assert.deepEqual({ log: b.log, cards, fighters: b.fighters }, before);
    assert.deepEqual(rolls, []);
  });

  test(`${edition}: all priorities retain the legacy board pause; no estimated move or roll`, () => {
    const { b, t, cards, select, view, actor } = setup(edition);
    t.card.values.mainWeapon = "club";
    b.board = true;
    const before = structuredClone(b.fighters);
    for (const id of ["nearest", "weakest", "strongest", "farthest"] as const) {
      select(id);
      act(b, cards, t.roll, t.patch);
      assert.equal(b.paused, true);
      assert.equal(b.current, actor.id);
      assert.match(view().npcs[0].decision!, /暂停.*主持/);
      assert.deepEqual(b.fighters, before);
      assert.equal(t.card.values.spentAction, undefined);
    }
  });

  test(`${edition}: follow-up re-evaluates the target, never grants a second move`, () => {
    const { b, t, cards, select, actor, weak, near, dice, rolls, view } = setup(edition);
    t.card.values.level = 5;
    cards.get(weak.id)!.values.damage = 9;
    select("weakest");
    dice.push(15, 1, 1);
    act(b, cards, t.roll, t.patch);
    assert.equal(weak.hp, 0);
    assert.equal(rolls.length, 3);
    assert.match(rolls[0], /伤员/);
    assert.ok(rolls[2].includes(near.name));
    assert.match(view().npcs[0].decision!, /追加攻击.*前锋/);
    assert.equal(actor.x, 0);
    assert.doesNotMatch(b.log.join(""), /追击弱敌|当前生命最低/);
  });
}

test("configuration is strict, paused, versioned and scoped to a participating NPC", () => {
  const { b, cards, cmd, near, view, actor } = setup();
  assert.throws(() => setStrategy(b, cards, cmd), /暂停/);
  b.paused = true;
  b.board = true;
  assert.throws(() => setStrategy(b, cards, cmd), /版本/);
  const valid = { ...cmd, boardVersion: 1 };
  assert.throws(() => setStrategy(b, cards, { ...valid, target: near.id }), /NPC/);
  assert.throws(() => setStrategy(b, cards, { ...valid, target: randomUUID() }), /NPC/);
  assert.throws(() => setStrategy(b, cards, { ...valid, cardVersion: 2 }), /版本/);
  for (const change of [
    { strategy: "script" },
    { version: -1 },
    { cardVersion: undefined },
    { decision: "x" },
  ])
    assert.equal(strategyCommand.safeParse({ ...valid, ...change }).success, false);
  assert.equal(view().npcs[0].strategy, "nearest");
  b.mode = "manual";
  setStrategy(b, cards, valid);
  assert.equal(view().npcs[0].strategy, "weakest");
  clearStrategy(b, actor.id);
  assert.equal(view().npcs[0].strategy, "nearest");
  cards.delete(actor.id);
  assert.equal(view().npcs.length, 1);
});

test("manual takeover, pause and unavailable actors suppress strategy selection", () => {
  const { b, t, select, actor, view } = setup("2014");
  select("farthest");
  b.mode = "manual";
  assert.equal(strategyTarget(t), undefined);
  b.mode = "npc";
  b.paused = true;
  assert.equal(strategyTarget(t), undefined);
  b.paused = false;
  actor.surprised = true;
  assert.equal(strategyTarget(t), undefined);
  actor.surprised = false;
  t.card.values.spentAction = true;
  assert.equal(strategyTarget(t), undefined);
  assert.equal(view().npcs[0].decision, undefined);
});

test("no target from allies, hidden, absent, dead or downed enemies", () => {
  const { t, near, weak, strong, far, beyond, select, view } = setup();
  select("weakest");
  t.visible.delete(weak.id);
  t.cards.delete(near.id);
  strong.dead = true;
  far.hp = 0;
  beyond.faction = t.actor.faction;
  assert.equal(strategyTarget(t), undefined);
  assert.match(view().npcs[0].decision!, /没有可见/);
  assert.doesNotMatch(view().npcs[0].decision!, /伤员/);
});

test("HP ties choose closest before rolling the existing neutral tie-breaker", () => {
  const { t, near, weak, strong, select, dice, rolls, view } = setup();
  select("weakest");
  near.hp = weak.hp = strong.hp = 2;
  assert.equal(strategyTarget(t), near);
  weak.x = weak.y = near.x;
  dice.push(2);
  assert.equal(strategyTarget(t), weak);
  assert.deepEqual(rolls, ["1d2 等距敌手抽签"]);
  assert.match(view().npcs[0].decision!, /2 人等距抽签/);
});

test("open-grid fallback approaches the nearest; no follow-up chase or pause outside reach", () => {
  const { b, t, actor, near, cards, select, dice, rolls, view } = setup();
  t.card.values.mainWeapon = "club";
  t.card.values.level = 5;
  cards.get(near.id)!.values.damage = 9;
  select("farthest");
  dice.push(15, 1);
  act(b, cards, t.roll, t.patch);
  assert.equal(near.hp, 0);
  assert.equal(actor.x, 1);
  assert.equal(b.paused, false);
  assert.equal(rolls.length, 2);
  assert.match(view().npcs[0].decision!, /接近最近的前锋/);
});
