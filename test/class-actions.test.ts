import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "../battle.js";
import { classes, maxHp } from "../classes.js";
import { cast } from "../combat-spells.js";
import { defaults, type Edition, type Values } from "../core.js";
import { examples, magic } from "../magic.js";
import { dealDamage, strike } from "../strikes.js";
import { spellBonuses, tickTalents } from "../talents.js";
import { execute, preview, type Turn } from "../turn.js";

const rule = { status: 409, code: "DND5E_RULE" };

function scene(edition: Edition, classId: string, level: number, extras: Values = {}) {
  const cards = new Map<string, ModuleSheet>();
  const fighters = ["自己", "同伴", "甲敌", "乙敌"].map((id, i): Fighter => {
    const values = {
      ...defaults(classes(edition)),
      ...defaults(magic(edition)),
      classId: "fighter",
      level: 10,
      str: 12,
      dex: 16,
      con: 12,
      wis: 14,
      cha: 16,
      int: 10,
      mainWeapon: "unarmed",
      mainProficient: true,
      tempHp: 0,
      damage: 0,
      exhaustion: 0,
      ...(i ? {} : { classId, level, ...extras }),
    };
    cards.set(id, {
      id,
      name: id,
      module: "dnd5e",
      kind: `adventurer${edition}`,
      ownerId: id,
      version: 1,
      values,
      computed: { ac: 10 },
      createdAt: new Date(0),
      updatedAt: new Date(0),
    });
    return {
      id,
      name: id,
      npc: false,
      faction: i < 2 ? "友" : "敌",
      x: i % 2,
      y: i >> 1,
      surprised: false,
      initiative: 20 - i,
      bonus: 0,
      hp: maxHp(values, edition) - values.damage,
      dead: false,
      disabled: false,
      speed: 30,
    };
  });
  const [actor, friend, enemy, other] = fighters;
  const card = cards.get(actor.id)!;
  const rolls: string[] = [];
  const t: Turn = {
    actor,
    card,
    cards,
    visible: new Set(cards.keys()),
    b: { edition, mode: "manual", round: 1, current: actor.id, fighters, reason: "", log: [] },
    patch(sheet, patch) {
      Object.assign(sheet.values, patch);
    },
    roll(expr) {
      rolls.push(expr);
      return expr === "1d20" ? 12 : 3;
    },
  };
  const use = (talent: string) =>
    execute(t, { op: "talent", actor: actor.id, cardVersion: 1, version: 0, talent });
  const ready = (id: string) => preview(t)?.talents.some((m) => m.id === id && m.available);
  const next = () => {
    t.b.round++;
    tickTalents(t);
    t.patch(card, { spentAction: false, spentBonus: false });
  };
  return {
    t,
    use,
    ready,
    next,
    rolls,
    friend,
    ally: cards.get(friend.id)!,
    enemy,
    other,
    v: card.values,
  };
}

for (const edition of ["2014", "2024"] as const) {
  const modern = edition === "2024";

  test(`${edition}: flurry adds only unarmed strikes; actual hit rolls, extra attack and bonus stay independent`, () => {
    const { t, use, ready, next, rolls, enemy, other, v } = scene(edition, "monk", 10);
    assert.equal(ready("flurry"), modern);
    assert.deepEqual(rolls, []);
    if (!modern) {
      assert.throws(() => use("flurry"), rule);
      strike(t, enemy);
      assert.throws(() => use("flurry"), rule);
      strike(t, enemy);
    }
    use("flurry");
    assert.equal(v.classSpent, 1);
    assert.equal(v.spentBonus, true);
    assert.throws(() => use("martial"), rule);
    assert.throws(() => use("flurry"), rule);
    const count = modern ? 3 : 2;
    for (let i = 0; i < count; i++) strike(t, other);
    assert.equal(!!v.spentAction, !modern);
    if (modern) {
      strike(t, enemy);
      strike(t, other);
    }
    assert.throws(() => strike(t, enemy), rule);
    assert.deepEqual(
      rolls,
      Array(count + 2)
        .fill(["1d20", modern ? "1d8" : "1d6"])
        .flat(),
    );
    next();
    strike(t, enemy);
    strike(t, other);
    use("flurry");
    t.patch(t.card, { mainWeapon: "longsword" });
    assert.throws(() => strike(t, enemy), rule);
    t.patch(t.card, { mainWeapon: "unarmed" });
    assert.equal(preview(t)?.attack, true);
    next();
    strike(t, enemy);
    strike(t, other);
    assert.equal(preview(t)?.attack, false);
  });

  test(`${edition}: martial arts is one free-of-points unarmed strike, not another Attack action`, () => {
    const { t, use, enemy, v } = scene(edition, "monk", 1);
    assert.throws(() => use("flurry"), rule);
    if (!modern) assert.throws(() => use("martial"), rule);
    strike(t, enemy);
    for (const patch of [{ shield: true }, { shield: false, armor: "plate" }]) {
      t.patch(t.card, patch);
      assert.throws(() => use("martial"), rule);
    }
    t.patch(t.card, { armor: "none" });
    use("martial");
    strike(t, enemy);
    assert.throws(() => strike(t, enemy), rule);
    assert.equal(v.classSpent, 0);
    assert.equal(v.spentBonus, true);
  });

  test(`${edition}: hands of healing revalidates targets, costs and exact primary school before rolling`, () => {
    const { t, ally, friend, use, ready, rolls, v } = scene(edition, "monk", 3, {
      subclass: "慈悲之道",
    });
    t.patch(ally, { damage: friend.hp, knockedOut: true, deathFailures: 2 });
    Object.assign(friend, { hp: 0, disabled: true });
    assert.equal(ready("mercy_1"), true);
    assert.throws(() => use("mercy_2"), rule);
    t.visible.delete(friend.id);
    assert.throws(() => use("mercy_1"), rule);
    t.visible.add(friend.id);
    friend.x = 2;
    assert.throws(() => use("mercy_1"), rule);
    friend.x = 1;
    for (const spent of [-1, 0.5, "0", 3]) {
      t.patch(t.card, { classSpent: spent });
      assert.throws(() => use("mercy_1"), rule);
    }
    assert.deepEqual(rolls, []);
    t.patch(t.card, { classSpent: 0 });
    use("mercy_1");
    assert.throws(() => use("mercy_1"), rule);
    assert.equal(friend.hp, 5);
    assert.equal(friend.disabled, false);
    assert.equal(ally.values.deathFailures, 0);
    assert.equal(v.classSpent, 1);
    assert.equal(v.spentAction, true);
    assert.deepEqual(rolls, [modern ? "1d6" : "1d4"]);
    for (const patch of [
      { subclass: "考虑转入慈悲之道", careerNotes: "慈悲之道", features: [{ name: "医治之手" }] },
      { subclass: "慈悲之道", multiclass: [{ classId: "fighter", level: 1 }] },
      {
        classId: "fighter",
        subclass: "慈悲之道",
        multiclass: [{ classId: "monk", level: 3 }],
        level: 4,
      },
    ]) {
      const invalid = scene(edition, "monk", 3, { damage: 9, ...patch });
      assert.throws(() => invalid.use("mercy_0"), rule);
      assert.equal(invalid.v.classSpent, 0);
      assert.deepEqual(invalid.rolls, []);
    }
  });

  test(`${edition}: glamour mantle spends inspiration, never stacks or exposes unseen targets`, () => {
    const { t, use, v, ally, friend, rolls } = scene(edition, "bard", 5, {
      subclass: " College of Glamour ",
    });
    assert.throws(() => use("mantle_0"), rule);
    t.visible.delete(friend.id);
    assert.ok(!preview(t)?.talents.some((o) => o.name.includes(friend.name)));
    assert.throws(() => use("mantle_1"), rule);
    t.visible.add(friend.id);
    friend.x = 13;
    assert.throws(() => use("mantle_1"), rule);
    friend.x = 12;
    t.patch(ally, { tempHp: 7 });
    use("mantle_1");
    assert.equal(ally.values.tempHp, modern ? 7 : 8);
    assert.equal(v.classSpent, 1);
    assert.equal(v.spentBonus, true);
    assert.throws(() => use("inspire_1"), rule);
    assert.deepEqual(rolls, modern ? ["1d8"] : []);
  });

  test(`${edition}: vow locks onto one visible foe for ten turns, with normal Attack action budget`, () => {
    const { t, use, ready, next, rolls, enemy, other, v } = scene(edition, "paladin", 5, {
      subclass: "复仇之誓",
      mainWeapon: "longsword",
    });
    enemy.x = modern ? 7 : 3;
    assert.throws(() => use("vow_2"), rule);
    enemy.x--;
    assert.equal(ready("vow_2"), true);
    t.visible.delete(enemy.id);
    assert.throws(() => use("vow_2"), rule);
    t.visible.add(enemy.id);
    assert.equal(v.secondarySpent, 0);
    use("vow_2");
    assert.equal(v.secondarySpent, 1);
    assert.equal(!!v.spentAction, modern);
    assert.equal(!!v.spentBonus, !modern);
    assert.equal(preview(t)?.attack, true);
    t.visible.delete(enemy.id);
    assert.doesNotMatch(preview(t)!.passives.join(""), /甲敌/);
    t.visible.add(enemy.id);
    enemy.x = 1;
    strike(t, other);
    strike(t, enemy);
    assert.throws(() => strike(t, enemy), rule);
    assert.deepEqual(rolls, ["1d20", "1d8", "1d20", "1d20", "1d8"]);
    for (let i = 0; i < 9; i++) next();
    assert.throws(() => use("vow_3"), rule);
    strike(t, enemy);
    assert.deepEqual(rolls.slice(-3), ["1d20", "1d20", "1d8"]);
    next();
    rolls.length = 0;
    strike(t, enemy);
    assert.deepEqual(rolls, ["1d20", "1d8"]);
  });

  test(`${edition}: vow also benefits attack spells, not a later reinforcement with the same card`, () => {
    const { t, use, next, enemy, other, rolls } = scene(edition, "paladin", 3, {
      subclass: "Oath of Vengeance",
      spells: [
        {
          ...examples(edition).fireBolt,
          level: 0,
          ability: "cha",
          source: "granted",
          prepared: true,
          effect: "damage",
          flat: 0,
        },
      ],
    });
    use("vow_2");
    enemy.x = other.x = 4;
    next();
    cast(t, enemy, 0, 0);
    assert.deepEqual(rolls, ["1d20", "1d20", "1d10"]);
    enemy.firstRound = 3;
    next();
    rolls.length = 0;
    cast(t, enemy, 0, 0);
    assert.deepEqual(rolls, ["1d20", "1d10"]);
  });

  test(`${edition}: no free attack or extra round on transfer; unseen and stale transfers fail`, () => {
    const { t, use, next, enemy, other, v, rolls } = scene(edition, "paladin", 3, {
      subclass: "复仇誓言",
      mainWeapon: "dagger",
    });
    use("vow_2");
    assert.throws(() => use("transfer_3"), rule);
    next();
    strike(t, enemy);
    dealDamage(t, enemy, enemy.hp, false);
    t.visible.delete(enemy.id);
    assert.throws(() => use("transfer_3"), rule);
    t.visible.add(enemy.id);
    if (!modern) {
      assert.throws(() => use("transfer_3"), rule);
      assert.equal(t.b.talents?.[t.actor.id].vow, undefined);
      return;
    }
    other.x = 7;
    assert.throws(() => use("transfer_3"), rule);
    other.x = 1;
    use("transfer_3");
    assert.throws(() => use("transfer_3"), rule);
    assert.equal(v.secondarySpent, 1);
    assert.equal(preview(t)?.attack, false);
    assert.match(preview(t)!.passives.join(""), /乙敌.*余 9 轮/);
    next();
    rolls.length = 0;
    strike(t, other);
    assert.deepEqual(rolls, ["1d20", "1d20", "1d4"]);
  });

  test(`${edition}: ordinary spell slots convert to points without borrowing pact slots or overflowing`, () => {
    const { use, t, v, rolls } = scene(edition, "sorcerer", 5, {
      classSpent: 2,
      slotUsed1: 4,
      slotUsed2: 2,
      pactLevel: 6,
      pactUsed: 0,
    });
    for (const id of ["convert_1", "convert_3", "convert_4", "convert_0"])
      assert.throws(() => use(id), rule);
    t.patch(t.card, { spentBonus: true });
    if (!modern) {
      assert.throws(() => use("convert_2"), rule);
      t.patch(t.card, { spentBonus: false });
    }
    use("convert_2");
    assert.equal(v.slotUsed2, 3);
    assert.equal(v.pactUsed, 0);
    assert.equal(v.classSpent, 0);
    assert.equal(v.spentBonus, true);
    assert.throws(() => use("convert_2"), rule);
    assert.deepEqual(rolls, []);
  });
}

test("2024: Wild Resurgence only when empty and once per turn; Font of Inspiration restores one use", () => {
  for (const job of ["druid", "bard"]) {
    assert.throws(() => scene("2014", job, 5, { classSpent: 2 }).use("convert_1"), rule);
    assert.throws(() => scene("2024", job, 4, { classSpent: 2 }).use("convert_1"), rule);
    const { t, use, v, next } = scene("2024", job, 5, { classSpent: 1 });
    if (job === "druid") assert.throws(() => use("convert_1"), rule);
    t.patch(t.card, { classSpent: 2 });
    use("convert_1");
    assert.equal(v.classSpent, 1);
    assert.equal(v.slotUsed1, 1);
    assert.ok(!v.spentBonus && !v.spentAction);
    if (job === "druid") {
      use("shape");
      assert.throws(() => use("convert_2"), rule);
      next();
    }
    use("convert_2");
    assert.equal(v.classSpent, job === "druid" ? 1 : 0);
    assert.equal(v.slotUsed2, 1);
  }
});

test("maximum roster and manual features fit the talent projection without clipping or duplicate IDs", () => {
  const { t, friend, ally } = scene("2024", "bard", 20, {
    classSpent: 1,
    subclass: "魅惑学院",
    features: Array.from({ length: 60 }, () => ({ name: "自定义", pool: { current: 1, max: 1 } })),
  });
  t.b.fighters.length = 2;
  for (let i = 2; i < 40; i++) {
    const id = `友军${i}`;
    t.b.fighters.push({ ...friend, id, name: id });
    t.cards.set(id, { ...ally, id, name: id });
    t.visible.add(id);
  }
  const ids = preview(t)!.talents.map((o) => o.id);
  assert.equal(ids.length, 39 * 2 + 9 + 60);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length <= 160);
});

test("2024: Sorcery Incarnate requires level seven, exhausted Innate Sorcery and two available points", () => {
  const testCase = { secondarySpent: 2, classSpent: 5 };
  for (const invalid of [
    scene("2014", "sorcerer", 7, testCase),
    scene("2024", "sorcerer", 6, { secondarySpent: 2 }),
    scene("2024", "sorcerer", 7, { secondarySpent: 1 }),
    scene("2024", "sorcerer", 7, { ...testCase, classSpent: 6 }),
  ])
    assert.throws(() => invalid.use("incarnate"), rule);
  const { t, use, next, v } = scene("2024", "sorcerer", 7, testCase);
  use("incarnate");
  assert.equal(v.classSpent, 7);
  assert.equal(v.secondarySpent, 2);
  assert.equal(v.spentBonus, true);
  assert.equal(spellBonuses(t, 2, { name: "火球术", source: "item" }).advantage, false);
  assert.equal(spellBonuses(t, 2, { name: "火球术", source: "class" }).dc, 1);
  for (let i = 0; i < 10; i++) next();
  assert.equal(spellBonuses(t, 2).dc, 0);
});
