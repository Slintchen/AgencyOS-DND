import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { act } from "../automation.js";
import { begin, type Fighter } from "../battle.js";
import type { SpellEffect } from "../combat-spells.js";
import { canStrike, dealDamage, strike, strikePair, weapon } from "../strikes.js";
import type { Turn } from "../turn.js";

function setup(dice: number[], edition: "2014" | "2024" = "2024") {
  const fighters: Fighter[] = ["a", "b"].map((id, x) => ({
    id,
    name: id,
    faction: id,
    x,
    y: x,
    npc: false,
    hp: 10,
    dead: false,
    disabled: false,
    speed: 30,
    initiative: 0,
    bonus: 0,
    surprised: false,
  }));
  const b = begin(fighters, edition, "manual", () => 10);
  const [actor, target] = b.fighters;
  const cards = new Map<string, ModuleSheet>();
  for (const { id } of fighters)
    cards.set(id, {
      id,
      name: id,
      module: "dnd5e",
      kind: `adventurer${edition}`,
      version: 2,
      ownerId: id,
      createdAt: new Date(),
      updatedAt: new Date(),
      computed: { ac: 15 },
      values: {
        classId: "fighter",
        level: 1,
        str: 16,
        dex: 14,
        con: 10,
        wis: 10,
        int: 10,
        cha: 10,
        damage: 0,
        tempHp: 0,
        exhaustion: 0,
        mainWeapon: "longsword",
        mainProficient: true,
        conditions: [],
        deathFailures: 0,
        deathSuccesses: 0,
      },
    });
  const rolls: string[] = [];
  const card = cards.get(actor.id)!;
  const victim = cards.get(target.id)!;
  const t: Turn = {
    actor,
    b,
    card,
    cards,
    visible: new Set(cards.keys()),
    patch: (sheet, values) => {
      Object.assign(sheet.values, values);
    },
    roll: (expression, purpose) => {
      rolls.push(expression);
      return (
        dice.shift() ?? assert.fail(`Unexpected roll: ${expression} ${purpose}`)
      );
    },
  };
  function effect(
    kind: SpellEffect["kind"],
    caster = actor,
    recipient = target,
    concentration = false,
  ) {
    (b.effects ??= []).push({
      kind,
      caster: caster.id,
      target: recipient.id,
      name: kind,
      expires: 10,
      concentration,
      dc: 12,
    });
    if (concentration) t.patch(cards.get(caster.id)!, { concentration: kind });
  }
  return { t, actor, target, b, card, victim, rolls, effect };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: a pair rolls independently but spends only one action and grants no extra attacks`, () => {
    const { t, card, target, rolls } = setup([1, 15, 4], edition);
    t.patch(card, { level: 20 });
    let spent = 0;
    const patch = t.patch;
    t.patch = (sheet, values) => {
      if (values.spentAction) spent++;
      patch(sheet, values);
    };
    target.x = 2;
    assert.throws(() => strikePair(t, target), /射程/);
    target.x = 1;
    strikePair(t, target);
    assert.equal(spent, 1);
    assert.equal(target.hp, 3);
    assert.equal(canStrike(t), false);
    assert.deepEqual(rolls, ["1d20", "1d20", "1d8"]);
  });

  test(`${edition}: a pair stops on knockout and cannot start from an extra attack`, () => {
    const { t, card, target, rolls } = setup([1], edition);
    t.patch(card, { level: 5 });
    strike(t, target);
    assert.equal(canStrike(t), true);
    assert.throws(() => strikePair(t, target), /完整动作/);
    const fresh = setup([15, 8], edition);
    strikePair(fresh.t, fresh.target);
    assert.equal(fresh.target.hp, 0);
    assert.deepEqual(fresh.rolls, ["1d20", "1d8"]);
    assert.deepEqual(rolls, ["1d20"]);
  });

  test(`${edition}: Hunter's Mark follows the weapon in 2014 and deals force in 2024`, () => {
    const { t, target, victim, effect, b } = setup([15, 4, 3], edition);
    target.npc = true;
    t.patch(victim, {
      monsterNpc: true,
      monsterDefenses: [
        { damageType: "slashing", effect: "immune" },
        { damageType: "force", effect: "vulnerable" },
      ],
      monsterSecret: "DM_ONLY",
    });
    effect("mark", t.actor, target, true);
    strike(t, target);
    const damage = edition === "2014" ? 0 : 6;
    assert.equal(victim.values.damage, damage);
    assert.match(b.log.at(-1)!, new RegExp(`伤害 ${damage} 点`));
    assert.doesNotMatch(b.log.join(""), /DM_ONLY|免疫|易伤|monsterDefenses/);
  });

  test(`${edition}: a diagonal AC tie hits, absorbs temporary HP and consumes the action once`, () => {
    const { t, target, card, victim, rolls } = setup([10, 4], edition);
    t.patch(victim, { tempHp: 3 });
    assert.deepEqual(weapon(t), { name: "长剑", range: 5 });
    strike(t, target);
    assert.equal(card.values.spentAction, true);
    assert.equal(victim.values.tempHp, 0);
    assert.equal(victim.values.damage, 4);
    assert.equal(target.hp, 6);
    assert.equal(canStrike(t), false);
    assert.throws(() => strike(t, target), /攻击次数/);
    assert.deepEqual(rolls, ["1d20", "1d8"]);
  });

  test(`${edition}: out of range, hidden, allied, fallen and nonparticipant targets do not consume anything`, () => {
    const { t, target, card, b } = setup([], edition);
    target.x = 2;
    assert.throws(() => strike(t, target), /10 尺/);
    target.x = 1;
    t.visible.delete(target.id);
    assert.throws(() => strike(t, target), /可见/);
    t.visible.add(target.id);
    assert.throws(() => strike(t, { ...target }), /参战/);
    target.faction = t.actor.faction;
    assert.throws(() => strike(t, target), /敌手/);
    target.faction = target.id;
    target.hp = 0;
    assert.throws(() => strike(t, target), /敌手/);
    assert.equal(card.values.spentAction, undefined);
    assert.equal(b.talents, undefined);
  });

  test(`${edition}: natural one misses, natural twenty doubles dice but not modifiers`, () => {
    const { t, target, card, victim, rolls } = setup([1, 20, 10], edition);
    t.patch(card, { level: 5, mainWeapon: "greatsword", mainMagic: 3 });
    Object.assign(victim.computed, { ac: 1 });
    strike(t, target);
    assert.equal(target.hp, 10);
    assert.equal(canStrike(t), true);
    Object.assign(victim.computed, { ac: 99 });
    t.patch(victim, { tempHp: 10 });
    strike(t, target);
    assert.equal(target.hp, 4);
    assert.equal(canStrike(t), false);
    assert.deepEqual(rolls, ["1d20", "1d20", "4d6"]);
  });

  test(`${edition}: point-blank disadvantage cancels a consumable guiding bolt, shield affects AC`, () => {
    const { t, target, card, b, effect, rolls } = setup([14], edition);
    t.patch(card, { mainWeapon: "shortbow" });
    effect("guide");
    effect("shield", target);
    strike(t, target);
    assert.equal(
      b.effects?.some((e) => e.kind === "guide"),
      false,
    );
    assert.equal(target.hp, 10);
    assert.deepEqual(rolls, ["1d20"]);
    assert.match(b.log.at(-1)!, /AC 20，未命中/);
  });

  test(`${edition}: thrown weapons use normal range and the correct Hunter's Mark dice`, () => {
    const { t, actor, target, card, effect, rolls } = setup(
      edition === "2024" ? [1, 20, 4, 3] : [20, 4, 3],
      edition,
    );
    t.patch(card, { level: 20, classId: "ranger", mainWeapon: "javelin" });
    target.x = target.y = 6;
    effect("mark", actor, target, true);
    assert.equal(weapon(t).range, 30);
    strike(t, target);
    assert.equal(target.hp, 0);
    assert.equal(target.disabled, true);
    assert.equal(target.dead, false);
    assert.deepEqual(
      rolls,
      edition === "2024"
        ? ["1d20", "1d20", "2d6", "2d10"]
        : ["1d20", "2d6", "2d6"],
    );
  });
}

test("a held foe grants advantage and auto-critical on a hit within five feet; guide is also spent", () => {
  const { t, actor, target, effect, rolls, b } = setup([3, 11, 3]);
  effect("hold", actor, target, true);
  effect("guide");
  strike(t, target);
  assert.deepEqual(rolls, ["1d20", "1d20", "2d8"]);
  assert.equal(target.hp, 4);
  assert.deepEqual(
    b.effects?.map((e) => e.kind),
    ["hold"],
  );
});

test("paladin radiant damage bypasses rage resistance", () => {
  const { t, target, card, victim, b, rolls } = setup([15, 4, 5]);
  t.patch(card, { classId: "paladin", level: 11 });
  t.patch(victim, { classId: "barbarian", armor: "none" });
  target.hp = 12;
  b.talents = { b: { rage: 3 } };
  strike(t, target);
  assert.deepEqual(rolls, ["1d20", "1d8", "1d8"]);
  assert.equal(victim.values.damage, 8);
  assert.equal(target.hp, 4);
});

test("slashing and radiant defenses resolve before a single temp HP and concentration check", () => {
  const { t, target, card, victim, rolls, effect, b } = setup([15, 4, 5, 20]);
  target.npc = true;
  t.patch(card, { classId: "paladin", level: 11 });
  t.patch(victim, {
    tempHp: 10,
    monsterNpc: true,
    monsterDefenses: [
      { damageType: "slashing", effect: "resist" },
      { damageType: "radiant", effect: "vulnerable" },
    ],
  });
  effect("custom", target, target, true);
  strike(t, target);
  assert.equal(victim.values.tempHp, 0);
  assert.equal(target.hp, 7);
  assert.deepEqual(rolls, ["1d20", "1d8", "1d8", "1d20"]);
  assert.match(b.log.join(""), /伤害 13 点.*维持专注/);
});

test("immunity skips all damage consequences; effective amounts include absorbed damage", () => {
  const { t, target, victim, rolls, effect } = setup([20]);
  target.npc = true;
  t.patch(victim, {
    tempHp: 10,
    monsterNpc: true,
    monsterDefenses: [{ damageType: "fire", effect: "immune" }],
  });
  effect("custom", target, target, true);
  assert.equal(dealDamage(t, target, 15, true, undefined, "fire"), 0);
  assert.equal(victim.values.tempHp, 10);
  assert.deepEqual(rolls, []);
  assert.equal(dealDamage(t, target, 7, false, undefined, "cold"), 7);
  assert.equal(victim.values.tempHp, 3);
  assert.deepEqual(rolls, ["1d20"]);
});

test("a critical sneak attack doubles the rogue's damage dice", () => {
  const { t, target, card, effect, rolls } = setup([20, 1, 5, 6]);
  t.patch(card, { classId: "rogue", level: 3, mainWeapon: "dagger" });
  effect("guide");
  strike(t, target);
  assert.deepEqual(rolls, ["1d20", "1d20", "2d4", "4d6"]);
  assert.equal(target.hp, 0);
});

test("legacy net adjudicates the hit without damage, while an adjacent target imposes disadvantage", () => {
  const { t, target, card, b, rolls } = setup([20, 18], "2014");
  t.patch(card, { level: 5, mainWeapon: "net" });
  strike(t, target);
  assert.equal(target.hp, 10);
  assert.equal(canStrike(t), false);
  assert.match(b.log.at(-1)!, /束缚由主持裁定/);
  assert.deepEqual(rolls, ["1d20", "1d20"]);
});

test("damage absorbed by temporary HP still threatens concentration; a knockout removes effects immediately", () => {
  const { t, target, victim, b, effect } = setup([1]);
  effect("bless", target, t.actor, true);
  t.patch(victim, { tempHp: 3 });
  dealDamage(t, target, 3, false);
  assert.equal(target.hp, 10);
  assert.equal(victim.values.concentration, "");
  assert.equal(b.effects?.length, 0);
  effect("bless", target, t.actor, true);
  dealDamage(t, target, 10, false);
  assert.equal(target.hp, 0);
  assert.equal(target.disabled, true);
  assert.equal(b.effects?.length, 0);
  dealDamage(t, target, 2, true);
  assert.equal(victim.values.deathFailures, 2);
  dealDamage(t, target, 1, false);
  assert.equal(target.dead, true);
});

test("autonomous attacks share champion criticals and follow-up attacks without exceeding the granted action", () => {
  const { t, actor, target, card, b, rolls } = setup([19, 4, 1]);
  t.patch(card, { level: 5, subclass: "勇士" });
  actor.npc = true;
  b.mode = "npc";
  b.board = true;
  act(b, t.cards, t.roll, t.patch);
  assert.deepEqual(rolls, ["1d20", "2d8", "1d20"]);
  assert.equal(canStrike(t), false);
  assert.equal(target.hp, 3);
  assert.equal(card.values.spentAction, true);
});

test("old three-argument callers receive one target patch and do not mutate their sheets", () => {
  const { t, actor, card, victim, b } = setup([14, 4]);
  actor.npc = true;
  const hit = act(b, t.cards, t.roll);
  assert.deepEqual(hit, {
    id: "b",
    version: 2,
    patch: { damage: 7, tempHp: 0 },
  });
  assert.equal(victim.values.damage, 0);
  assert.equal(card.values.spentAction, undefined);
});

test("a bound NPC does not spend an action or roll until in reach, and the abstract grid still supports approach", () => {
  const { t, actor, target, card, b } = setup([14, 4]);
  actor.npc = true;
  b.board = true;
  target.x = 4;
  act(b, t.cards, t.roll, t.patch);
  assert.equal(b.paused, true);
  assert.equal(actor.x, 0);
  assert.equal(card.values.spentAction, undefined);
  b.paused = false;
  b.board = false;
  act(b, t.cards, t.roll, t.patch);
  assert.equal(target.hp, 3);
  assert.equal(actor.x, 3);
});
