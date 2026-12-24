import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { classes, hitDie, maxHp, restoreFeatures, saves } from "../classes.js";
import { defaults } from "../core.js";
import { magic } from "../magic.js";

for (const edition of ["2014", "2024"] as const) {
  const career = classes(edition);
  const spells = magic(edition);
  const modern = edition === "2024";
  const card = {
    ...defaults(career),
    ...defaults(spells),
    classId: "artificer",
    level: 1,
    int: 16,
    con: 14,
  };

  test(`${edition}: artificer training, features and per-class resource recovery`, async () => {
    assert.equal(hitDie(card), 8);
    assert.deepEqual(saves(card, edition), ["con", "int"]);
    const start = career.compute(card);
    assert.match(String(start.classTraining), /轻甲、中甲、盾.*盗贼工具、修补工具/);
    assert.match(String(start.classSkills), /选 2：奥秘.*巧手/);
    assert.equal(String(start.classResources).includes("工艺魔法 3/3"), modern);
    const veteran = { ...card, level: 14, fourthSpent: 2 };
    const result = career.compute(veteran);
    assert.match(
      String(result.classProgress),
      modern ? /仿制魔法物品.*进阶奇械术/ : /物品注法.*工具专精/,
    );
    assert.match(String(result.classResources), /灵光一闪 1\/3/);
    assert.equal(restoreFeatures(veteran, "short", edition).fourthSpent, modern ? 1 : undefined);
    assert.equal(restoreFeatures(veteran, "long", edition).fourthSpent, 0);
    const use = (level: number) =>
      career.run!({
        action: "useClassFeature",
        sheet: { values: { ...veteran, level } },
        params: { slot: "fourthSpent", amount: 1 },
      } as unknown as SheetActionCall);
    await assert.rejects(use(6), /没有这项资源/);
    assert.deepEqual((await use(7)).patch, { fourthSpent: 3 });
  });

  test(`${edition}: artificer slots start at level 1, with independent spell and cantrip progression`, async () => {
    const stats = spells.compute(card);
    assert.equal(stats.spellAttack, 5);
    assert.equal(stats.spellDC, 13);
    assert.equal(stats.slotSummary, "1环 2/2");
    assert.match(String(stats.spellProfile), modern ? /已准备 0\/2/ : /已准备 0\/3/);
    for (const [level, cantrips] of [
      [4, 2],
      [9, 2],
      [10, 3],
      [13, 3],
      [14, 4],
      [20, 4],
    ]) {
      const { spellProfile } = spells.compute({ ...card, level });
      assert.ok(String(spellProfile).includes(`职业戏法 0/${cantrips}`));
    }
    const last = spells.compute({ ...card, level: 20 });
    assert.match(String(last.slotSummary), /5环 2\/2$/);
    assert.match(String(last.spellProfile), modern ? /已准备 0\/15/ : /已准备 0\/13/);
    const ritual = (prepared: boolean) =>
      spells.run!({
        action: "castSpell",
        sheet: { values: card, computed: {} },
        params: { method: "ritual" },
        item: {
          name: "侦测魔法",
          source: "class",
          level: 1,
          ability: "auto",
          target: "none",
          ritual: true,
          prepared,
        },
      } as unknown as SheetActionCall);
    assert.equal((await ritual(true)).patch, undefined);
    await assert.rejects(ritual(false), /尚未准备/);
  });

  test(`${edition}: secondary artificer rounds up separately and does not replace starting saves`, () => {
    const mixed = {
      ...card,
      classId: "wizard",
      level: 7,
      multiclass: [
        { classId: "artificer", level: 3 },
        { classId: "paladin", level: 3 },
      ],
      slotUsed1: 1,
    };
    assert.deepEqual(saves(mixed, edition), ["int", "wis"]);
    assert.equal(maxHp(mixed, edition), 8 + 3 * 7 + 3 * 8);
    assert.match(String(career.compute(mixed).classProgress), /【奇械师】.*3级 子职/);
    const stats = spells.compute(mixed);
    assert.match(String(stats.spellProfile), /奇械师 3级（智力）戏法 2，已准备 4/);
    assert.equal(stats.slotSummary, modern ? "1环 3/4 · 2环 3/3 · 3环 2/2" : "1环 3/4 · 2环 3/3");
  });

  test(`${edition}: all 13 careers are available in both selectors and fit a multiclass card`, () => {
    const fields = career.groups.flatMap((group) => group.fields);
    const main = fields.find((field) => field.id === "classId");
    const list = fields.find((field) => field.id === "multiclass");
    assert.ok(main?.type === "choice" && list?.type === "list");
    const other = list.item.find((field) => field.id === "classId");
    assert.ok(other?.type === "choice");
    assert.deepEqual(other.options, main.options);
    assert.equal(main.options.length, 13);
    const multiclass = other.options
      .filter(({ value }) => value !== card.classId)
      .map(({ value }) => ({ classId: value, level: 1 }));
    assert.equal(multiclass.length, list.maxItems);
    const mixed = { ...card, level: 20, wis: 16, cha: 12, multiclass };
    for (const part of [career, spells]) {
      const result = part.compute(mixed);
      for (const field of part.groups.flatMap((group) => group.fields)) {
        if (field.type !== "text" || !("computed" in field)) continue;
        const value = String(result[field.id]);
        assert.doesNotMatch(value, /NaN|undefined/);
        assert.ok(value.length <= (field.maxLength ?? 200), field.id);
      }
    }
  });
}
