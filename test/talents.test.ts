import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "../battle.js";
import { classes, maxHp, restoreFeatures, spendClass } from "../classes.js";
import { defaults, type Edition, type Values } from "../core.js";
import {
  canAttack,
  onDefeat,
  passives,
  saveBonuses,
  spellBonuses,
  takeAttack,
  talentOptions,
  tickTalents,
  useTalent,
  weaponBonuses,
} from "../talents.js";
import type { Turn } from "../turn.js";

const blade = { melee: true, strength: true, finesse: false, ranged: false, die: 8 };
const ruleError = { status: 409, code: "DND5E_RULE" };
function turn(classId: string, level: number, edition: Edition = "2024", extras: Values = {}) {
  const values = {
    ...defaults(classes(edition)),
    classId,
    level,
    con: 12,
    int: 18,
    cha: 16,
    wis: 14,
    mainWeapon: "longsword",
    damage: 0,
    ...extras,
  };
  const card: ModuleSheet = {
    id: "a",
    values,
    module: "dnd5e",
    kind: edition,
    name: "A",
    ownerId: "a",
    version: 1,
    computed: {},
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const actor: Fighter = {
    id: "a",
    name: "A",
    npc: false,
    faction: "甲",
    x: 1,
    y: 1,
    hp: maxHp(values, edition) - values.damage,
    dead: false,
    disabled: false,
    speed: 30,
    initiative: 20,
    bonus: 0,
    surprised: false,
  };
  const friend = { ...actor, id: "b", name: "B", x: 2, initiative: 15 };
  const enemy = { ...actor, id: "c", name: "C", faction: "乙", x: 2, y: 2, initiative: 10 };
  const cards = new Map([[card.id, card]]);
  for (const f of [friend, enemy])
    cards.set(f.id, {
      ...card,
      id: f.id,
      name: f.name,
      ownerId: f.id,
      values: { ...values, classId: "fighter", subclass: "" },
    });
  const dice: string[] = [];
  const t: Turn = {
    b: {
      edition,
      round: 1,
      current: "a",
      fighters: [actor, friend, enemy],
      log: [],
      mode: "manual",
      reason: "",
    },
    actor,
    card,
    cards,
    visible: new Set(cards.keys()),
    roll(expression) {
      dice.push(expression);
      return 4;
    },
    patch(sheet, changes) {
      Object.assign(sheet.values, changes);
    },
  };
  return { t, friend, enemy, dice, v: card.values, ally: cards.get(friend.id)! };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: primary class resources, action surge and expiry`, () => {
    const { t, v, enemy, dice } = turn("fighter", 17, edition, { subclass: "勇士", damage: 18 });
    assert.deepEqual(
      talentOptions(t)
        .filter((o) => o.available)
        .map((o) => o.id),
      ["wind"],
    );
    assert.deepEqual(dice, []);
    assert.equal(weaponBonuses(t, enemy, blade).crit, 18);
    useTalent(t, "wind");
    assert.equal(v.damage, 0);
    assert.equal(v.spentBonus, true);
    assert.equal(v.classSpent, 1);
    assert.throws(() => useTalent(t, "wind"), ruleError);
    takeAttack(t);
    assert.throws(() => useTalent(t, "surge"), ruleError);
    takeAttack(t);
    takeAttack(t);
    assert.equal(canAttack(t), false);
    assert.throws(() => takeAttack(t), ruleError);
    useTalent(t, "surge");
    assert.equal(v.secondarySpent, 1);
    assert.equal(spellBonuses(t, 2).blocked, edition === "2024");
    assert.equal(spellBonuses(t, 2, undefined, "bonus").blocked, false);
    takeAttack(t);
    takeAttack(t);
    takeAttack(t);
    assert.throws(() => useTalent(t, "surge"), ruleError);
    tickTalents(t);
    assert.equal(spellBonuses(t, 2).blocked, false);
    assert.equal(restoreFeatures(v, "short", edition).secondarySpent, 0);
  });
  test(`${edition}: rage, reckless attacks, resistance and duration`, () => {
    const { t, enemy, v, dice } = turn("barbarian", 9, edition, {
      subclass: "狂战士",
      concentration: "祝福术",
    });
    useTalent(t, "rage");
    useTalent(t, "reckless");
    assert.equal(v.concentration, "");
    assert.equal(spellBonuses(t, 1).blocked, true);
    assert.equal(saveBonuses(t, t.actor, "str").advantage, true);
    const other = { ...t, actor: enemy, card: t.cards.get(enemy.id)! };
    assert.equal(weaponBonuses(other, t.actor, blade).resist, true);
    assert.equal(weaponBonuses(other, t.actor, blade).advantage, true);
    const attack = weaponBonuses(t, enemy, blade);
    assert.equal(attack.advantage, true);
    assert.equal(attack.damage(false, true, false).physical, edition === "2024" ? 7 : 3);
    assert.equal(weaponBonuses(t, enemy, blade).damage(false, true, false).physical, 3);
    assert.deepEqual(dice, edition === "2024" ? ["3d6"] : []);
    tickTalents(t);
    assert.equal(weaponBonuses(other, t.actor, blade).advantage, false);
    assert.equal(spellBonuses(t, 1).blocked, true);
    for (let i = 1; i < (edition === "2024" ? 100 : 10); i++) tickTalents(t);
    assert.equal(spellBonuses(t, 1).blocked, false);
    assert.equal(v.classSpent, 1);
    assert.equal(
      restoreFeatures(v, "short", edition).classSpent,
      edition === "2024" ? 0 : undefined,
    );
    assert.equal(restoreFeatures(v, "long", edition).classSpent, 0);
  });
  test(`${edition}: healing targets must be close, visible, friendly and alive`, () => {
    const { t, v, friend, ally } = turn("paladin", 11, edition, { subclass: "奉献之誓" });
    const hp = maxHp(ally.values, edition);
    t.patch(ally, { damage: hp, deathFailures: 2, knockedOut: true });
    friend.hp = 0;
    friend.disabled = true;
    t.visible.delete(friend.id);
    assert.throws(() => useTalent(t, "lay_1_5"), ruleError);
    t.visible.add(friend.id);
    friend.x = 3;
    assert.throws(() => useTalent(t, "lay_1_5"), ruleError);
    friend.x = 2;
    friend.dead = true;
    assert.throws(() => useTalent(t, "lay_1_5"), ruleError);
    friend.dead = false;
    assert.equal(v.classSpent, 0);
    useTalent(t, "lay_1_5");
    assert.equal(v.classSpent, 5);
    assert.equal(v[edition === "2024" ? "spentBonus" : "spentAction"], true);
    assert.equal(friend.hp, 5);
    assert.equal(friend.disabled, false);
    assert.equal(ally.values.deathFailures, 0);
    assert.equal(saveBonuses(t, friend, "con").bonus, 3);
    t.visible.delete(t.actor.id);
    assert.equal(saveBonuses(t, friend, "con").bonus, 0);
    t.visible.add(t.actor.id);
    t.b.effects = [
      {
        caster: "c",
        target: "a",
        name: "定身",
        kind: "hold",
        concentration: false,
        expires: 2,
        dc: 14,
      },
    ];
    assert.equal(saveBonuses(t, friend, "con").bonus, 0);
    t.b.effects = [];
    friend.x = 4;
    assert.equal(saveBonuses(t, friend, "con").bonus, 0);
  });
  test(`${edition}: sneak attack, evasion and subclass eligibility`, () => {
    const { t, enemy, dice } = turn("rogue", 7, edition, { subclass: "刺客" });
    const attack = () => weaponBonuses(t, enemy, { ...blade, finesse: true });
    assert.equal(attack().advantage, true);
    assert.equal(saveBonuses(t, t.actor, "dex").evasion, true);
    assert.equal(attack().damage(true, false, true).physical, 0);
    t.visible.delete("b");
    assert.equal(attack().damage(true, false, false).physical, 0);
    t.visible.add("b");
    assert.equal(attack().damage(true, false, false).physical, edition === "2024" ? 11 : 4);
    assert.equal(attack().damage(true, true, false).physical, 0);
    assert.deepEqual(dice, ["8d6"]);
    tickTalents(t);
    t.b.round++;
    assert.equal(attack().advantage, false);
    assert.equal(attack().damage(false, true, false).physical, 4);
    const life = turn("cleric", 1, edition, { subclass: "生命领域" });
    assert.equal(spellBonuses(life.t, 1).healing, edition === "2014" ? 3 : 0);
    assert.equal(spellBonuses(life.t, 0).healing, 0);
  });
}

test("no spent pool crossover, false substring match, underflow or leaked feature notes", () => {
  const { t, enemy, v } = turn("fighter", 6, "2024", {
    subclass: "考虑转为勇士",
    multiclass: [{ classId: "barbarian", level: 2 }],
    features: [{ name: "私人名", effect: "秘密", pool: { current: 1, max: 1 }, refresh: "manual" }],
  });
  assert.equal(weaponBonuses(t, enemy, blade).crit, 20);
  assert.throws(() => useTalent(t, "rage"), ruleError);
  assert.throws(() => useTalent(t, "feature_1"), ruleError);
  useTalent(t, "feature_0");
  assert.doesNotMatch(t.b.log.join(""), /秘密|私人名/);
  assert.throws(() => useTalent(t, "feature_0"), ruleError);
  takeAttack(t);
  assert.equal(canAttack(t), false);
  for (const n of [-1, 0, 1.5, NaN, Infinity, 4])
    assert.throws(() => spendClass(v, "2024", "classSpent", n), ruleError);
  assert.equal(v.classSpent, 0);
  assert.throws(
    () => useTalent(turn("barbarian", 20, "2024", { armor: "plate" }).t, "rage"),
    ruleError,
  );
});

test("buffs are consumed once and temporary HP never stack", () => {
  const { t, friend, ally, enemy, dice } = turn("bard", 5);
  useTalent(t, "inspire_1");
  const other = { ...t, actor: friend, card: ally };
  tickTalents(other);
  assert.equal(weaponBonuses(other, enemy, blade).attack, 4);
  assert.equal(weaponBonuses(other, enemy, blade).attack, 0);
  assert.deepEqual(dice, ["1d8"]);
  const flash = turn("artificer", 7);
  useTalent(flash.t, "flash_1");
  assert.equal(flash.v.fourthSpent, 1);
  assert.equal(saveBonuses(flash.t, flash.friend, "int").bonus, 4);
  assert.equal(saveBonuses(flash.t, flash.friend, "int").bonus, 0);
  const fiend = turn("warlock", 6, "2024", { subclass: "邪魔" });
  onDefeat(fiend.t, fiend.enemy);
  onDefeat(fiend.t, fiend.enemy);
  assert.equal(fiend.v.tempHp, 9);
  const moon = turn("druid", 6, "2024", { subclass: "月亮结社", tempHp: 22 });
  useTalent(moon.t, "shape");
  assert.equal(moon.v.tempHp, 22);
});

test("spell access and subclass bonuses respect source, rank and cooldown", () => {
  const { t, v } = turn("sorcerer", 7, "2024", { slotUsed3: 1 });
  useTalent(t, "innate");
  assert.equal(spellBonuses(t, 3, { name: "火球术", source: "class" }).dc, 1);
  assert.equal(spellBonuses(t, 3, { name: "火球术", source: "item" }).advantage, false);
  assert.throws(() => useTalent(t, "font_3"), ruleError);
  t.patch(t.card, { spentBonus: false });
  useTalent(t, "font_3");
  assert.equal(v.classSpent, 5);
  assert.equal(v.secondarySpent, 1);
  assert.equal(v.slotUsed3, 0);
  const wizard = turn("wizard", 10, "2014", { subclass: "塑能学派" });
  assert.equal(spellBonuses(wizard.t, 3, { name: "火球术" }).damage, 4);
  const necro = turn("wizard", 6, "2014", { subclass: "死灵学派", damage: 20 });
  necro.enemy.dead = true;
  onDefeat(necro.t, necro.enemy, 2);
  onDefeat(necro.t, necro.enemy, 3);
  assert.equal(necro.v.damage, 16);
  assert.match(passives(necro.t).join(""), /冷酷收割/);
});
