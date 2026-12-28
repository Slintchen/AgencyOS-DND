import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "../battle.js";
import { defaults, type Edition, type Values } from "../core.js";
import { examples, magic } from "../magic.js";
import {
  cast,
  checkConcentration,
  clearSpells,
  endTurnSpells,
  guided,
  held,
  marked,
  spellAC,
  spellAttackBonus,
  spellEffects,
  spellOptions,
  tickSpells,
} from "../combat-spells.js";
import { dealDamage } from "../strikes.js";
import type { Turn } from "../turn.js";
import { health } from "../vitality.js";

function scene(edition: Edition = "2024") {
  const cards = new Map<string, ModuleSheet>();
  const fighters: Fighter[] = [];
  const visible = new Set<string>();
  const dice: number[] = [];
  const rolls: string[] = [];
  function add(id: string, faction: string, x: number, changes: Values = {}) {
    const values = {
      ...defaults(magic(edition)),
      classId: "wizard",
      level: 7,
      str: 10,
      dex: 10,
      con: 10,
      int: 16,
      wis: 10,
      cha: 10,
      tempHp: 0,
      damage: 0,
      exhaustion: 0,
      ...changes,
    };
    const { hp, dead, incapacitated } = health(values, edition);
    const f: Fighter = {
      id,
      name: id,
      faction,
      x,
      y: 0,
      initiative: 12,
      bonus: 0,
      npc: false,
      speed: 30,
      dead,
      disabled: incapacitated,
      hp,
      surprised: false,
    };
    const card = { id, values, computed: { ac: 14 } } as unknown as ModuleSheet;
    cards.set(id, card);
    fighters.push(f);
    visible.add(id);
    return f;
  }
  const actor = add("法师", "玩家", 0);
  const foe = add("首领", "敌人", 6);
  const card = cards.get(actor.id)!;
  const t: Turn = {
    actor,
    card,
    cards,
    visible,
    b: { edition, mode: "manual", round: 1, current: actor.id, reason: "", log: [], fighters },
    patch: (c, v) => {
      Object.assign(c.values, v);
    },
    roll: (expression) => {
      rolls.push(expression);
      const face = dice.shift();
      assert.notEqual(face, undefined, `unexpected ${expression}`);
      return face!;
    },
  };
  const sheet = (f: Fighter) => cards.get(f.id)!;
  const v = card.values;
  const book = examples(edition);
  function prepare(...spells: (keyof typeof book | Values)[]) {
    t.patch(card, {
      spells: spells.map((s) => ({
        level: 0,
        ability: "auto",
        source: "class",
        prepared: true,
        target: "none",
        effect: "damage",
        growth: 0,
        dice: 0,
        flat: 0,
        ...(typeof s === "string" ? book[s] : s),
      })),
    });
  }
  function start(round: number, f: Fighter = actor) {
    t.b.round = round;
    t.b.current = f.id;
    t.card = sheet(f);
    t.actor = f;
    t.patch(t.card, { spentAction: false, spentBonus: false, spentReaction: false });
    tickSpells(t);
  }
  return { t, v, actor, foe, add, dice, rolls, sheet, prepare, start, book };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: fireball resolves each save before defenses without changing the shared roll`, () => {
    const { t, foe, prepare, add, sheet, dice, rolls } = scene(edition);
    const resistant = add("乙", "敌人", 7);
    const immune = add("丙", "敌人", 8);
    for (const [f, effect] of [[foe, "vulnerable"], [resistant, "resist"], [immune, "immune"]] as const) {
      f.npc = true;
      t.patch(sheet(f), { monsterNpc: true, monsterDefenses: [{ damageType: "fire", effect }] });
    }
    prepare("fireball");
    dice.push(20, 23, 20, 1);
    cast(t, foe, 0, 3);
    assert.deepEqual(rolls, ["1d20", "8d6", "1d20", "1d20"]);
    assert.deepEqual([foe, resistant, immune].map((f) => sheet(f).values.damage), [22, 5, 0]);
    assert.match(t.b.log.join(""), /首领 受到 22 点法术伤害.*乙 受到 5 点法术伤害.*丙 受到 0 点法术伤害/);
  });

  test(`${edition}: custom spell names, notes and a wrong template rank cannot imply fire damage`, () => {
    const { t, foe, prepare, sheet, start } = scene(edition);
    foe.npc = true;
    t.patch(sheet(foe), { monsterNpc: true, monsterDefenses: [{ damageType: "fire", effect: "immune" }] });
    prepare({ name: "仿火球术", notes: "火焰", flat: 5 }, { name: "火球术", level: 1, flat: 6 });
    cast(t, foe, 0, 0);
    start(2);
    cast(t, foe, 1, 0);
    assert.equal(sheet(foe).values.damage, 11);
  });

  test(`${edition}: a sparse older card keeps row indices and uses the right healing dice and action`, () => {
    const { t, v, prepare, actor, foe, add, sheet, dice, rolls } = scene(edition);
    const ally = add("濒死者", "玩家", 1, {
      damage: 99,
      stable: true,
      deathFailures: 2,
      knockedOut: true,
    });
    prepare(
      { name: "未准备", prepared: false },
      { name: "Healing Word", level: 1 },
      "fireBolt",
      "cureWounds",
    );
    assert.deepEqual(
      spellOptions(t).map((s) => [s.index, s.range, s.target, s.timing]),
      [
        [1, 60, "ally", "bonus"],
        [2, 120, "enemy", "action"],
        [3, 5, "ally", "action"],
      ],
    );
    assert.throws(() => cast(t, actor, 0, 0), /准备/);
    assert.throws(() => cast(t, foe, 1, 0), /阵营/);
    assert.equal(v.slotUsed1, 0);
    dice.push(4);
    cast(t, ally, 1, 0);
    assert.deepEqual(rolls, [edition === "2014" ? "1d4" : "2d4"]);
    assert.equal(ally.hp, 7);
    assert.equal(ally.disabled, false);
    assert.equal(sheet(ally).values.deathFailures, 0);
    assert.equal(sheet(ally).values.stable, false);
    assert.equal(v.slotUsed1, 1);
    assert.equal(v.spentBonus, true);
    assert.throws(() => cast(t, ally, 3, 0), /本回合/);
    dice.push(1);
    cast(t, foe, 2, 0);
    assert.equal(v.spentAction, true);
    assert.equal(v.slotUsed1, 1);
    assert.equal(rolls.length, 2);
  });

  test(`${edition}: old fireball auto-upcasts, shares damage, saves individually and excludes invisible and distant actors`, () => {
    const { t, v, prepare, foe, add, sheet, dice, rolls } = scene(edition);
    const friend = add("友方", "玩家", 2);
    const rogue = add("闪避", "敌人", 9, { classId: "rogue" });
    const hidden = add("未发现", "敌人", 6);
    t.visible.delete(hidden.id);
    const far = add("区外", "敌人", 11);
    prepare({ name: "火球术", level: 3, dice: 8, growth: 1, target: "dex", sides: "6" });
    t.patch(t.card, { slotUsed3: 3 });
    assert.throws(() => cast(t, foe, 0, 3), /不可用/);
    assert.throws(() => cast(t, hidden, 0, 0), /可见/);
    assert.equal(v.slotUsed4, 0);
    dice.push(1, 21, 20, 1);
    cast(t, foe, 0, 0);
    assert.deepEqual(rolls, ["1d20", "9d6", "1d20", "1d20"]);
    assert.equal(v.slotUsed4, 1);
    assert.deepEqual(
      [foe, friend, rogue, hidden, far].map((f) => sheet(f).values.damage),
      [21, 10, 10, 0, 0],
    );
    assert.doesNotMatch(t.b.log.join(""), /未发现/);
  });

  test(`${edition}: eldritch blast attacks separately, critical doubles only the successful beam's dice`, () => {
    const { t, foe, prepare, dice, rolls, sheet } = scene(edition);
    prepare("eldritchBlast");
    dice.push(1, 20, 14);
    cast(t, foe, 0, 0);
    assert.deepEqual(rolls, ["1d20", "1d20", "2d10"]);
    assert.equal(sheet(foe).values.damage, 14);
    assert.throws(() => cast(t, foe, 0, 0), /已使用/);
  });
}

test("validation is free; custom ranges, radius, saves and concentration honor sheet overrides", () => {
  const { t, foe, add, sheet, v, prepare, dice, rolls, start } = scene();
  const ally = add("同伴", "玩家", 4);
  const near = add("近敌", "敌人", 7);
  prepare({
    name: "星光",
    level: 1,
    range: 25,
    radius: 10,
    rounds: 2,
    target: "cha",
    concentration: true,
    effect: "negate",
    side: "enemy",
    flat: 6,
  });
  assert.throws(() => cast(t, foe, 0, 0), /超出/);
  assert.throws(() => cast(t, ally, 0, 0), /阵营/);
  assert.throws(() => cast(t, foe, 0, 10), /整数/);
  assert.equal(v.slotUsed1, 0);
  assert.deepEqual(rolls, []);
  foe.x = 5;
  dice.push(2, 20);
  cast(t, foe, 0, 1);
  assert.deepEqual(
    [foe, near, ally].map((f) => sheet(f).values.damage),
    [6, 0, 0],
  );
  assert.equal(v.concentration, "星光");
  assert.equal(spellEffects(t).length, 1);
  t.visible.delete(foe.id);
  assert.equal(spellEffects(t).length, 0);
  start(3, near);
  assert.equal(v.concentration, "星光");
  start(3);
  assert.equal(v.concentration, "");
});

test("bless improves attacks and concentration, including damage absorbed by temporary HP; failed save removes every recipient", () => {
  const { t, v, actor, add, prepare, dice, rolls } = scene();
  const friend = add("同伴", "玩家", 1);
  add("同伴二", "玩家", 2);
  add("同伴三", "玩家", 3);
  prepare("bless");
  t.patch(t.card, { tempHp: 10 });
  cast(t, friend, 0, 0);
  assert.equal(spellEffects(t).length, 3);
  dice.push(3, 7, 4, 2, 1);
  assert.equal(spellAttackBonus(t, friend), 3);
  dealDamage(t, actor, 5, false);
  assert.equal(v.concentration, "祝福术");
  assert.equal(v.tempHp, 5);
  dealDamage(t, actor, 5, false);
  assert.equal(v.concentration, "");
  assert.equal(spellAttackBonus(t, friend), 0);
  assert.deepEqual(rolls, ["1d4", "1d20", "1d4", "1d20", "1d4"]);
  assert.equal(spellEffects(t).length, 0);
});

test("manual concentration changes invalidate benefits immediately without clearing replacement spells", () => {
  const { t, v, actor, prepare, start, add } = scene();
  const friend = add("队友", "玩家", 1);
  prepare("bless");
  cast(t, actor, 0, 0);
  t.visible.delete(actor.id);
  assert.deepEqual(spellEffects(t), []);
  t.visible.add(actor.id);
  t.patch(t.card, { concentration: "" });
  assert.equal(spellAttackBonus(t, friend), 0);
  assert.deepEqual(spellEffects(t), []);
  start(2);
  assert.deepEqual(t.b.effects, []);
  cast(t, friend, 0, 0);
  t.patch(t.card, { concentration: "别的专注法术" });
  assert.equal(spellAttackBonus(t, friend), 0);
  clearSpells(t);
  assert.equal(v.concentration, "别的专注法术");
  assert.deepEqual(t.b.effects, []);
});

test("only visible combatants can be targeted; a downed caster loses concentration without a roll", () => {
  const { t, v, actor, foe, prepare, add, rolls } = scene();
  const friend = add("不可见队友", "玩家", 1);
  t.visible.delete(friend.id);
  prepare("bless");
  assert.throws(() => cast(t, { ...foe, faction: actor.faction }, 0, 0), /可见/);
  cast(t, actor, 0, 0);
  assert.deepEqual(
    t.b.effects?.map((e) => e.target),
    [actor.id],
  );
  assert.doesNotMatch(t.b.log.join(""), /不可见队友/);
  dealDamage(t, actor, actor.hp, false);
  assert.equal(v.concentration, "");
  assert.deepEqual(t.b.effects, []);
  assert.deepEqual(rolls, []);
});

test("hold person breaks prior concentration, prevents actions, forces a failed DEX save and repeats WIS at turn end", () => {
  const { t, v, foe, actor, sheet, prepare, dice, start, rolls } = scene();
  prepare("detectMagic", "holdPerson", "sacredFlame");
  cast(t, actor, 0, 0);
  t.patch(sheet(foe), { concentration: "敌方法术" });
  start(2);
  dice.push(1);
  cast(t, foe, 1, 0);
  assert.equal(held(t, foe), true);
  assert.equal(sheet(foe).values.concentration, "");
  assert.equal(v.concentration, "人类定身术");
  assert.equal(spellEffects(t).length, 1);
  start(3);
  dice.push(9, 20);
  cast(t, foe, 2, 0);
  assert.equal(sheet(foe).values.damage, 9);
  start(3, foe);
  endTurnSpells(t);
  assert.deepEqual(rolls, ["1d20", "2d8", "1d20"]);
  assert.equal(held(t, foe), false);
  assert.equal(v.concentration, "");
});

test("shield lasts until caster turn; guiding bolt grants advantage once and expires at end of next turn", () => {
  const { t, actor, foe, prepare, dice, start } = scene();
  prepare("shield", "guidingBolt");
  cast(t, actor, 0, 0);
  assert.equal(t.card.values.spentReaction, true);
  start(2, foe);
  assert.equal(spellAC(t, actor), 5);
  start(2);
  assert.equal(spellAC(t, actor), 0);
  dice.push(13, 5, 12, 7);
  cast(t, foe, 1, 0);
  assert.equal(guided(t, foe), true);
  assert.equal(guided(t, foe), false);
  start(3);
  cast(t, foe, 1, 0);
  start(4);
  assert.equal(spellEffects(t).length, 1);
  endTurnSpells(t);
  assert.equal(guided(t, foe), false);
});

test("2024: ranger uses favored enemy before slots, resists mark concentration loss, and an explicit slot bypasses the pool", () => {
  const { t, v, actor, foe, prepare, dice, rolls, start } = scene();
  t.patch(t.card, { classId: "ranger", level: 13, classSpent: 0 });
  prepare("huntersMark", "fireBolt");
  cast(t, foe, 0, 0);
  assert.equal(marked(t, actor, foe), true);
  assert.equal(v.classSpent, 1);
  assert.equal(v.slotUsed1, 0);
  checkConcentration(t, actor, 10);
  dice.push(18, 10, 4);
  cast(t, foe, 1, 0);
  assert.deepEqual(rolls, ["1d20", "3d10", "1d6"]);
  start(2);
  cast(t, foe, 0, 3);
  assert.equal(v.slotUsed3, 1);
  assert.equal(t.b.effects?.[0]?.expires, 4802);
  clearSpells(t);
  assert.equal(v.concentration, "");
  assert.equal(marked(t, actor, foe), false);
});

test("2024: fire bolt and Hunter's Mark resolve fire and force separately for one hit", () => {
  const { t, foe, prepare, sheet, dice, rolls } = scene();
  foe.npc = true;
  t.patch(sheet(foe), {
    monsterNpc: true,
    monsterDefenses: [
      { damageType: "fire", effect: "immune" },
      { damageType: "force", effect: "vulnerable" },
    ],
  });
  prepare("huntersMark", "fireBolt");
  cast(t, foe, 0, 1);
  dice.push(18, 11, 3);
  cast(t, foe, 1, 0);
  assert.deepEqual(rolls, ["1d20", "2d10", "1d6"]);
  assert.equal(sheet(foe).values.damage, 6);
});

test("2014: any non-action-cantrip prevents a bonus spell; 2024 allows a slotless bonus cantrip", () => {
  for (const e of ["2014", "2024"] as const) {
    const { t, actor, prepare } = scene(e);
    prepare("detectMagic", { name: "微光", effect: "other", timing: "bonus" });
    cast(t, actor, 0, 0);
    if (e === "2014") assert.throws(() => cast(t, actor, 1, 0), /附赠动作/);
    else cast(t, actor, 1, 0);
  }
});

test("pact auto-costs use pact rank, but an explicit normal slot never silently uses a pact slot", () => {
  const { t, foe, v, prepare, dice, rolls } = scene();
  t.patch(t.card, { classId: "warlock" });
  prepare("guidingBolt");
  assert.throws(() => cast(t, foe, 0, 1), /不可用/);
  dice.push(19, 18);
  cast(t, foe, 0, 0);
  assert.deepEqual(rolls, ["1d20", "7d6"]);
  assert.equal(v.pactUsed, 1);
});
