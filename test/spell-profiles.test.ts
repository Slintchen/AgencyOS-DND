import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "../battle.js";
import {
  cast,
  checkConcentration,
  clearSpells,
  endTurnSpells,
  held,
  leaveSpells,
  savingThrow,
  spellAC,
  spellAttackBonus,
  spellEffects,
  spellOptions,
  tickSpells,
} from "../combat-spells.js";
import { defaults, type Edition, type Values } from "../core.js";
import { examples, magic } from "../magic.js";
import type { Turn } from "../turn.js";
import { health } from "../vitality.js";

function scene(edition: Edition) {
  const book = examples(edition);
  const cards = new Map<string, ModuleSheet>();
  const fighters: Fighter[] = [];
  const visible = new Set<string>();
  const dice: number[] = [];
  const rolls: string[] = [];
  function add(id: string, x: number, faction = "敌", y = 0) {
    const values = {
      ...defaults(magic(edition)),
      classId: "wizard",
      level: 9,
      int: 16,
      str: 10,
      dex: 10,
      wis: 10,
      cha: 10,
      con: 10,
      damage: 0,
      tempHp: 0,
      exhaustion: 0,
    };
    const f: Fighter = {
      id,
      name: id,
      x,
      y,
      faction,
      speed: 30,
      initiative: 1,
      bonus: 0,
      dead: false,
      disabled: false,
      npc: false,
      surprised: false,
      hp: health(values, edition).hp,
    };
    cards.set(id, { id, values, computed: { ac: 14 } } as unknown as ModuleSheet);
    visible.add(id);
    fighters.push(f);
    return f;
  }
  const actor = add("法师", 0, "友");
  const sheet = (f: Fighter) => cards.get(f.id)!;
  const t: Turn = {
    actor,
    cards,
    visible,
    card: sheet(actor),
    b: { edition, mode: "manual", current: actor.id, fighters, round: 1, reason: "", log: [] },
    patch: (c, patch) => {
      Object.assign(c.values, patch);
    },
    roll: (expression, purpose) => {
      rolls.push(expression);
      return dice.shift() ?? assert.fail(`unexpected ${expression}: ${purpose}`);
    },
  };
  function start(f: Fighter, round: number, ...spells: (keyof typeof book | Values)[]) {
    t.b.round = round;
    t.b.current = f.id;
    t.actor = f;
    t.card = sheet(f);
    tickSpells(t);
    t.patch(t.card, {
      spentAction: false,
      spentBonus: false,
      spentReaction: false,
      spells: spells.map((s) => ({
        prepared: true,
        source: "class",
        ability: "auto",
        level: 0,
        target: "none",
        dice: 0,
        flat: 0,
        growth: 0,
        effect: "damage",
        radius: -1,
        ...(typeof s === "string" ? book[s] : s),
      })),
    });
  }
  return { t, actor, add, sheet, start, dice, rolls };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: area variants fit the existing SDK row and preserve legacy side values`, () => {
    const fields = magic(edition).groups.flatMap((group) => group.fields);
    const spells = fields.find((field) => field.id === "spells");
    assert.ok(spells?.type === "list");
    assert.equal(spells.item.length, 20);
    const side = spells.item.find((column) => column.id === "side");
    assert.ok(side?.type === "choice");
    const choices = side.options.map((o) => o.value);
    assert.deepEqual(choices.slice(0, 5), ["auto", "enemy", "ally", "self", "any"]);
    const { t, actor, start } = scene(edition);
    start(actor, 1, ...choices.slice(5).map((value) => ({ name: value, side: value, radius: 15 })));
    const options = spellOptions(t);
    assert.equal(options.length, 9);
    for (const o of options) {
      assert.ok(o.shape);
      assert.equal(o.name.toLowerCase(), o.target + o.shape);
    }
  });

  test(`${edition}: line and radius use distinct defenses after individual saves`, () => {
    const { t, actor, add, sheet, start, dice, rolls } = scene(edition);
    const enemy = add("魔像", 5);
    enemy.npc = true;
    t.patch(sheet(enemy), {
      monsterNpc: true,
      monsterDefenses: [
        { damageType: "lightning", effect: "immune" },
        { damageType: "thunder", effect: "resist" },
      ],
    });
    start(actor, 1, "lightningBolt");
    dice.push(1, 32, 20, 19);
    cast(t, enemy, 0, 3);
    assert.equal(sheet(enemy).values.damage, 0);
    start(actor, 2, "shatter");
    assert.match(spellOptions(t)[0].description, /豁免劣势及物件伤害由主持裁定/);
    cast(t, enemy, 0, 2);
    assert.equal(sheet(enemy).values.damage, 4);
    assert.deepEqual(rolls, ["1d20", "8d6", "1d20", "3d8"]);
  });

  test(`${edition}: bane selects up to four at rank two, saves individually and ends together`, () => {
    const { t, actor, add, start, dice, rolls } = scene(edition);
    const first = add("首选", 6);
    const hidden = add("隐藏", 1);
    t.visible.delete(hidden.id);
    const a = add("甲", 2);
    const b = add("乙", 3);
    const c = add("丙", 4);
    add("超额", 5);
    start(actor, 1, { name: "Bane", level: 1 });
    dice.push(1, 20, 2, 3, 4, 12, 3, 1);
    cast(t, first, 0, 2);
    assert.deepEqual(
      t.b.effects?.map((e) => e.target),
      [first.id, b.id, c.id],
    );
    assert.doesNotMatch(t.b.log.join(""), /隐藏|超额/);
    assert.equal(spellAttackBonus(t, a), 0);
    assert.equal(spellAttackBonus(t, first), -4);
    assert.equal(savingThrow(t, b, "con", 10, "测试").success, false);
    checkConcentration(t, actor, 5);
    assert.equal(t.card.values.concentration, "");
    assert.deepEqual(t.b.effects, []);
    assert.equal(spellAttackBonus(t, c), 0);
    assert.deepEqual(rolls, ["1d20", "1d20", "1d20", "1d20", "1d4", "1d20", "1d4", "1d20"]);
  });

  test(`${edition}: faith stacks with shield but not itself; replacement and withdrawal clean up`, () => {
    const { t, actor, add, sheet, start } = scene(edition);
    const ally = add("牧师", 1, "友");
    start(actor, 1, { name: "Shield of Faith", level: 1 });
    const [o] = spellOptions(t);
    assert.deepEqual([o.range, o.rounds, o.timing, o.target], [60, 100, "bonus", "ally"]);
    assert.match(o.description, /AC \+2/);
    cast(t, ally, 0, 1);
    assert.equal(t.card.values.spentBonus, true);
    start(ally, 1, "shieldOfFaith");
    cast(t, ally, 0, 1);
    assert.equal(spellAC(t, ally), 2);
    start(ally, 2, "shield");
    cast(t, ally, 0, 1);
    assert.equal(spellAC(t, ally), 7);
    start(actor, 3, "detectMagic");
    cast(t, actor, 0, 1);
    assert.equal(sheet(actor).values.concentration, "侦测魔法");
    start(ally, 3);
    assert.equal(spellAC(t, ally), 2);
    leaveSpells(t, ally.id);
    assert.equal(sheet(ally).values.concentration, "");
    assert.equal(spellAC(t, ally), 0);
    assert.equal(spellEffects(t).length, 1);
    clearSpells(t);
    assert.equal(sheet(actor).values.concentration, "");
  });

  test(`${edition}: hold monster interrupts concentration and repeats WIS at turn end`, () => {
    const { t, actor, add, sheet, start, dice } = scene(edition);
    const foe = add("巨兽", 12);
    t.patch(sheet(foe), { concentration: "旧法术" });
    start(actor, 1, "holdMonster");
    const [o] = spellOptions(t);
    assert.equal(o.description.includes("不死生物"), edition === "2014");
    assert.match(o.description, /主持裁定/);
    dice.push(1, 20);
    cast(t, foe, 0, 5);
    assert.equal(sheet(foe).values.concentration, "");
    assert.equal(held(t, foe), true);
    start(foe, 1);
    endTurnSpells(t);
    assert.equal(held(t, foe), false);
    assert.equal(sheet(actor).values.concentration, "");
  });

  test(`${edition}: beacon snapshots allies, gives WIS advantage and maximizes only their healing`, () => {
    const { t, actor, add, start, sheet, dice, rolls } = scene(edition);
    const friend = add("近友", 2, "友");
    const far = add("远友", 8, "友");
    const hidden = add("隐藏", 1, "友");
    t.visible.delete(hidden.id);
    for (const f of [actor, friend, far, hidden]) t.patch(sheet(f), { damage: 20 });
    start(actor, 1, "beaconOfHope");
    assert.deepEqual(spellOptions(t)[0].area, {
      damaging: false,
      previews: [{ target: actor.id, affected: [0, 1], friendly: [0, 1] }],
    });
    cast(t, actor, 0, 3);
    friend.x = 10;
    dice.push(1, 20, 3);
    assert.equal(savingThrow(t, friend, "wis", 14, "测试").success, true);
    start(actor, 2, "massHealingWord");
    cast(t, friend, 0, 3);
    const damage = edition === "2014" ? 13 : 9;
    assert.deepEqual(
      [actor, friend, far, hidden].map((f) => sheet(f).values.damage),
      [damage, damage, 14, 20],
    );
    assert.deepEqual(rolls, ["1d20", "1d20", edition === "2014" ? "1d4" : "2d4"]);
    start(actor, 11);
    assert.equal(t.card.values.concentration, "");
    assert.deepEqual(t.b.effects, []);
  });

  test(`${edition}: false life upcasts with flat growth and never heals or adds to existing temporary HP`, () => {
    const { t, actor, start, dice, rolls } = scene(edition);
    t.patch(t.card, { tempHp: 5, damage: 10 });
    start(actor, 1, "falseLife");
    dice.push(4, 2);
    cast(t, actor, 0, 3);
    assert.equal(t.card.values.tempHp, 18);
    start(actor, 2, { name: "False Life", level: 1 });
    cast(t, actor, 0, 1);
    assert.equal(t.card.values.tempHp, 18);
    assert.equal(t.card.values.damage, 10);
    assert.deepEqual(rolls, Array(2).fill(edition === "2014" ? "1d4" : "2d4"));
  });

  test(`${edition}: mismatched rank, custom rolls and notes cannot trigger profile effects`, () => {
    const { t, actor, start } = scene(edition);
    start(
      actor,
      1,
      { name: "虔诚护盾", level: 2, effect: "other", rounds: 10, side: "ally" },
      { name: "虔诚护盾", level: 1, effect: "other", rounds: 10, flat: 3, side: "ally" },
      { name: "自创", level: 1, effect: "other", notes: "怪物定身术 · 虔诚护盾 · 虚假生命" },
    );
    for (const o of spellOptions(t)) {
      assert.match(o.description, /主持裁定/);
      assert.doesNotMatch(o.description, /AC|定身术|虚假生命/);
      cast(t, actor, o.index, 0);
      start(actor, t.b.round + 1, ...(t.card.values.spells as Values[]));
    }
    assert.equal(spellAC(t, actor), 0);
    assert.equal(held(t, actor), false);
    assert.equal(t.card.values.tempHp, 0);
  });

  test(`${edition}: configured shapes project for sparse cards and cone saves use shared damage`, () => {
    const { t, actor, add, start, sheet, dice, rolls } = scene(edition);
    const foe = add("敌手", 2);
    const ally = add("同伴", 3, "友", 1);
    const hidden = add("暗处", 1);
    t.visible.delete(hidden.id);
    start(actor, 1, { name: "Burning Hands", level: 1 }, "lightningBolt", "shatter");
    const options = spellOptions(t);
    assert.deepEqual(
      options.map((o) => o.shape),
      ["cone", "line", "radius"],
    );
    assert.deepEqual(options[0].area?.previews[0], {
      target: foe.id,
      affected: [1, 2],
      friendly: [2],
    });
    assert.equal(options[0].area?.damaging, true);
    assert.throws(() => cast(t, actor, 0, 1), /方向/);
    assert.equal(t.card.values.slotUsed1, 0);
    dice.push(1, 11, 20);
    cast(t, foe, 0, 1);
    assert.deepEqual(rolls, ["1d20", "3d6", "1d20"]);
    assert.deepEqual(
      [actor, foe, ally, hidden].map((f) => sheet(f).values.damage),
      [0, 11, 5, 0],
    );
  });
}
