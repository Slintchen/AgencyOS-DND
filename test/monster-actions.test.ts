import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { begin, type Fighter } from "../battle.js";
import { monsterOptions, rechargeMonster, useMonsterAction } from "../monster-actions.js";
import { canStrike, strike } from "../strikes.js";
import type { Turn } from "../turn.js";

function scene(dice: number[], edition: "2014" | "2024" = "2024") {
  const fighters: Fighter[] = ["怪物", "对手"].map((id, x) => ({
    id, name: id, faction: id, x, y: x, npc: !x, hp: 10, dead: false,
    disabled: false, speed: 30, initiative: 0, bonus: 0, surprised: false,
  }));
  const b = begin(fighters, edition, "manual", () => 10);
  const [actor, target] = b.fighters;
  const cards = new Map<string, ModuleSheet>();
  for (const { id, npc } of fighters) {
    cards.set(id, {
      id, name: id, ownerId: id, module: "dnd5e", kind: `adventurer${edition}`,
      version: 1, createdAt: new Date(), updatedAt: new Date(), computed: { ac: 15 },
      values: {
        classId: "fighter", level: 1, str: 16, dex: 14, con: 10, int: 10, wis: 10, cha: 10,
        mainWeapon: "longsword", mainProficient: true, damage: 0, tempHp: 0, exhaustion: 0,
        conditions: [], deathFailures: 0, deathSuccesses: 0, monsterNpc: npc,
        monsterMultiattack: npc, monsterFlame: npc,
      },
    });
  }
  const card = cards.get(actor.id)!;
  const other = cards.get(target.id)!;
  const rolls: string[] = [];
  const costs: Record<string, unknown>[] = [];
  const t: Turn = {
    actor, card, b, cards, visible: new Set(cards.keys()),
    patch: (sheet, values) => {
      if (sheet === card) costs.push(values);
      Object.assign(sheet.values, values);
    },
    roll: (expression, purpose) => {
      rolls.push(expression);
      return dice.shift() ?? assert.fail(`Unexpected roll: ${expression} ${purpose}`);
    },
  };
  return { t, v: card.values, target, other, rolls, costs };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: multiattack rolls independently and never grants fighter extras`, () => {
    const { t, v, target, rolls, costs } = scene([1, 17, 2], edition);
    v.level = 11;
    assert.deepEqual(monsterOptions(t).map(({ id, available, range }) => [id, available, range]), [
      ["multiattack", true, 5], ["flame", true, 30],
    ]);
    useMonsterAction(t, target, "multiattack");
    assert.deepEqual(rolls, ["1d20", "1d20", "1d8"]);
    assert.equal(target.hp, 5);
    assert.equal(costs.filter((c) => c.spentAction).length, 1);
    assert.equal(canStrike(t), false);
    assert.equal(monsterOptions(t).some((o) => o.available), false);
    assert.throws(() => useMonsterAction(t, target, "flame"));
    assert.equal(v.monsterFlameReady, undefined);
  });

  test(`${edition}: multiattack stops at zero HP, including a downed but living PC`, () => {
    const { t, target, rolls } = scene([15, 7], edition);
    useMonsterAction(t, target, "multiattack");
    assert.equal(target.hp, 0);
    assert.equal(target.dead, false);
    assert.deepEqual(rolls, ["1d20", "1d8"]);
  });

  test(`${edition}: flame at 30 feet uses DC 13, halves odd damage and spends the default charge once`, () => {
    const { t, v, target, rolls, costs } = scene([11, 9], edition);
    target.x = target.y = 6;
    useMonsterAction(t, target, "flame");
    assert.equal(target.hp, 6);
    assert.deepEqual(costs, [{ spentAction: true, monsterFlameReady: false }]);
    assert.match(t.b.log.join("\n"), /敏捷豁免 13 对 DC 13，成功/);
    assert.match(t.b.log.at(-1)!, /火焰伤害 4 点/);
    v.spentAction = false;
    assert.deepEqual(monsterOptions(t).map((o) => o.available), [true, false]);
    assert.throws(() => useMonsterAction(t, target, "flame"), /充能/);
    assert.equal(v.spentAction, false);
    assert.deepEqual(rolls, ["1d20", "3d6"]);
  });

  test(`${edition}: a failed save takes full damage, without touching the manual recharge list`, () => {
    const { t, v, target, rolls } = scene([10, 9, 4, 5], edition);
    v.monsterRecharge = [{ name: "烈焰喷吐", ready: true }];
    rechargeMonster(t);
    useMonsterAction(t, target, "flame");
    assert.equal(target.hp, 1);
    t.b.round++;
    rechargeMonster(t);
    assert.equal(v.monsterFlameReady, false);
    t.b.round++;
    rechargeMonster(t);
    assert.equal(v.monsterFlameReady, true);
    t.b.round++;
    rechargeMonster(t);
    assert.equal(v.spentAction, true);
    assert.deepEqual(v.monsterRecharge, [{ name: "烈焰喷吐", ready: true }]);
    assert.deepEqual(rolls, ["1d20", "3d6", "1d6", "1d6"]);
  });
}

test("old cards, PC seats, disabled flags and free text cannot enable monster actions or recharge", () => {
  for (const kind of ["old", "player", "off", "text"]) {
    const { t, v, target, costs, rolls } = scene([]);
    if (kind === "old") delete v.monsterNpc;
    if (kind === "player") t.actor.npc = false;
    if (kind === "off") v.monsterFlame = v.monsterMultiattack = false;
    if (kind === "text") v.monsterFlame = v.monsterMultiattack = "true";
    v.monsterActions = "multiattack flame 9d6";
    v.monsterFlameReady = false;
    rechargeMonster(t);
    assert.deepEqual(monsterOptions(t), []);
    for (const id of ["multiattack", "flame"] as const)
      assert.throws(() => useMonsterAction(t, target, id));
    assert.deepEqual(costs, []);
    assert.deepEqual(rolls, []);
  }
});

test("hidden, allied, fallen, dead, distant and nonparticipant targets cost nothing", () => {
  for (const id of ["multiattack", "flame"] as const) {
    const { t, target, costs, rolls } = scene([]);
    const use = () => useMonsterAction(t, target, id);
    assert.throws(() => useMonsterAction(t, { ...target }, id));
    t.visible.delete(target.id);
    assert.throws(use);
    t.visible.add(target.id);
    target.faction = t.actor.faction;
    assert.throws(use);
    target.faction = target.id;
    target.hp = 0;
    assert.throws(use);
    target.hp = 10;
    target.dead = true;
    assert.throws(use);
    target.dead = false;
    target.x = id === "multiattack" ? 2 : 7;
    assert.throws(use);
    target.x = 1;
    t.cards.delete(target.id);
    assert.throws(use);
    assert.deepEqual(rolls, []);
    assert.deepEqual(costs, []);
  }
});

test("a remaining class attack cannot pay for either monster action", () => {
  const { t, v, target, rolls } = scene([1]);
  v.level = 5;
  strike(t, target);
  assert.equal(canStrike(t), true);
  for (const id of ["multiattack", "flame"] as const)
    assert.throws(() => useMonsterAction(t, target, id));
  assert.deepEqual(rolls, ["1d20"]);
});

test("preview, pause and another fighter's turn do not recharge; a disabled monster can recover on a six", () => {
  const { t, v, target, rolls } = scene([6]);
  v.monsterFlameReady = false;
  monsterOptions(t);
  t.b.paused = true;
  rechargeMonster(t);
  t.b.paused = false;
  t.b.current = target.id;
  rechargeMonster(t);
  assert.deepEqual(rolls, []);
  t.b.current = t.actor.id;
  t.actor.disabled = true;
  rechargeMonster(t);
  assert.equal(v.monsterFlameReady, true);
  assert.throws(() => useMonsterAction(t, target, "flame"));
  assert.deepEqual(rolls, ["1d6"]);
});

test("automatic turns may recharge, but cannot select or use monster actions", () => {
  const { t, v, target, costs, rolls } = scene([5]);
  t.b.mode = "npc";
  v.monsterFlameReady = false;
  rechargeMonster(t);
  assert.deepEqual(monsterOptions(t), []);
  for (const id of ["multiattack", "flame"] as const)
    assert.throws(() => useMonsterAction(t, target, id));
  assert.deepEqual(costs, [{ monsterFlameReady: true }]);
  assert.deepEqual(rolls, ["1d6"]);
});

test("a successful save precedes fire resistance and the log gives the reduced damage", () => {
  const { t, target, other } = scene([11, 11]);
  target.npc = true;
  other.values.monsterNpc = true;
  other.values.monsterDefenses = [{ damageType: "fire", effect: "resist" }];
  useMonsterAction(t, target, "flame");
  assert.equal(target.hp, 8);
  assert.match(t.b.log.at(-1)!, /火焰伤害 2 点/);
});

test("flame shares the existing dexterity evasion passive", () => {
  for (const success of [true, false]) {
    const { t, target, other, rolls } = scene(success ? [15] : [1, 9]);
    Object.assign(other.values, { classId: "rogue", level: 7 });
    useMonsterAction(t, target, "flame");
    assert.equal(other.values.damage, success ? 0 : 4);
    assert.deepEqual(rolls, success ? ["1d20"] : ["1d20", "3d6"]);
    assert.equal(t.card.values.monsterFlameReady, false);
  }
});
