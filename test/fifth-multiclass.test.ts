import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { checks } from "../checks.js";
import {
  classes,
  classLevel,
  martialDie,
  maxHp,
  restoreFeatures,
  saves,
  validateMulticlass,
} from "../classes.js";
import { abilities, defaults, pb, type Edition, type Part, type Values } from "../core.js";
import { gear } from "../gear.js";
import { magic } from "../magic.js";
import { vitality } from "../vitality.js";

const other = (classId: string, level: number) => ({ classId, level });
const base = {
  ...defaults(classes("2024")),
  str: 8,
  dex: 14,
  con: 12,
  int: 16,
  wis: 18,
  cha: 10,
  classId: "fighter",
  level: 5,
  multiclass: [other("wizard", 3)],
};

function act(part: Part, values: Values, action: string, params: Values, rolls: string[] = []) {
  return part.run!({
    action,
    params,
    sheet: { values, computed: part.compute(values) },
    async roll(expression: string) {
      rolls.push(expression);
      const count = Number(expression.split("d")[0]);
      return { total: 2 * count, terms: [{ faces: Array(count).fill(2) }] };
    },
  } as unknown as SheetActionCall);
}

for (const edition of ["2014", "2024"] as const) {
  const part = classes(edition);
  test(`${edition}: secondary list is optional, editable, distinct and leaves the first level intact`, () => {
    const list = part.groups.flatMap((g) => g.fields).find((f) => f.id === "multiclass");
    assert.ok(list?.type === "list");
    assert.equal(list.edit, "both");
    assert.equal(list.maxItems, 12);
    assert.deepEqual(
      list.item.map((c) => c.id),
      ["classId", "level"],
    );
    assert.deepEqual(
      part.compute({ ...base, multiclass: undefined }),
      part.compute({ ...base, multiclass: [] }),
    );
    assert.doesNotThrow(() => validateMulticlass(base)); // no ability-score prerequisites
    assert.equal(classLevel(base), 2);
    assert.equal(classLevel(base, "fighter"), 2);
    assert.equal(classLevel(base, "wizard"), 3);
    assert.equal(classLevel(base, "cleric"), 0);
    for (const multiclass of [
      [other("fighter", 2)],
      [other("wizard", 1), other("wizard", 2)],
      [other("wizard", 3), other("cleric", 2)],
      [other("wizard", 0)],
      [other("wizard", 1.5)],
      [other("notAClass", 1)],
      [other("constructor", 1)],
      [null],
      "wizard",
    ])
      assert.throws(() => part.compute({ ...base, multiclass }), {
        status: 409,
        code: "DND5E_RULE",
      });
  });

  test(`${edition}: fixed HP, first-class saves and individual unlocks use class levels; XP and proficiency use total`, async () => {
    const result = part.compute(base);
    assert.equal(maxHp(base, edition), 11 + 7 + 3 * 5);
    assert.equal(pb(base), 3);
    assert.deepEqual(saves(base, edition), ["str", "con"]);
    assert.match(String(result.careerDetails), /战士 2级.*法师 3级.*回气治疗 1d10\+2/);
    assert.match(String(result.classProgress), /【战士】.*动作如潮.*【法师】.*施法/);
    assert.doesNotMatch(String(result.classProgress), /额外攻击|属性提升/);
    assert.match(String(result.xpProgress), /6 级需 14000/);
    const up = await act(part, { ...base, xp: 14000 }, "levelUp", { basis: "xp" });
    assert.deepEqual(up.patch, { level: 6 });
    assert.equal(classLevel({ ...base, ...up.patch }), 3);
    const secondary = { ...base, level: 17, multiclass: [other("monk", 14), other("rogue", 2)] };
    assert.deepEqual(saves(secondary, edition), abilities);
    assert.doesNotMatch(String(part.compute(secondary).classResources), /动作如潮|不屈/);
    assert.match(String(part.compute(secondary).classResources), /副职上限参考.*武僧.*14/);
    assert.equal(martialDie(secondary, edition), edition === "2014" ? 8 : 10);
    assert.equal(
      restoreFeatures({ ...base, classId: "sorcerer", level: 20, classSpent: 7 }, "short", edition)
        .classSpent,
      undefined,
    );
  });

  test(`${edition}: hit dice spend across classes without gaining a second first-level maximum`, async () => {
    const health = vitality(edition);
    const card = { ...defaults(health), ...base, damage: 22 };
    assert.equal(health.compute(card).hitDiceLeft, "2d10 + 3d6 / 5 枚");
    const rolls: string[] = [];
    const rest = await act(health, card, "shortRest", { dice: 3 }, rolls);
    assert.deepEqual(rolls, ["2d10", "1d6"]);
    assert.equal(rest.patch?.damage, 13);
    const next = { ...card, ...rest.patch };
    assert.equal(health.compute(next).hitDiceLeft, "2d6 / 5 枚");
    await act(health, next, "spendHitDice", { dice: 2 }, rolls);
    assert.equal(rolls.at(-1), "2d6");
    assert.equal(
      (await act(health, next, "longRest", {})).patch?.hitDiceSpent,
      edition === "2014" ? 1 : 0,
    );
  });

  test(`${edition}: secondary class checks and defenses respect unlocks and avoid stacking`, async () => {
    const skills = checks(edition);
    const card = { ...defaults(skills), ...base, skill_perception: "none" };
    assert.equal(skills.compute({ ...card, multiclass: [other("bard", 2)] }).passivePerception, 15);
    assert.equal(
      skills.compute({ ...card, classId: "bard", multiclass: [other("wizard", 4)] })
        .passivePerception,
      14,
    );
    const params = { skill: "athletics", ability: "default", bonus: 0 };
    const skill = await act(
      skills,
      { ...card, level: 12, multiclass: [other("rogue", 8)] },
      "rollSkill",
      params,
    );
    assert.equal(skill.message.includes("可靠才能"), edition === "2024");
    const armor = gear(edition);
    const defense = armor.compute({
      ...defaults(armor),
      ...base,
      armor: "none",
      shield: false,
      multiclass: [other("barbarian", 1), other("monk", 1)],
    });
    assert.equal(defense.ac, edition === "2014" ? 13 : 16);
  });

  test(`${edition}: spellcasting uses separate class references, combined slots, independent pact and limited wizard recovery`, async () => {
    const spells = magic(edition);
    const card = {
      ...defaults(spells),
      ...base,
      level: 10,
      multiclass: [other("wizard", 2), other("paladin", 3), other("warlock", 3)],
    };
    const result = spells.compute(card);
    assert.equal(result.spellAttack, 7);
    assert.match(String(result.spellProfile), /法师 2级（智力）.*圣武士 3级（魅力）.*邪术师 3级/);
    assert.equal(
      result.slotSummary,
      edition === "2014" ? "1环 4/4 · 2环 2/2 · 契约 2环 2/2" : "1环 4/4 · 2环 3/3 · 契约 2环 2/2",
    );
    assert.equal(
      spells.compute({ ...card, multiclass: [other("paladin", 3)] }).slotSummary,
      "1环 3/3",
    );
    assert.equal(spells.compute({ ...card, casterLevel: 1, pactLevel: 0 }).slotSummary, "1环 2/2");
    await assert.rejects(
      act(spells, { ...card, slotUsed2: 1 }, "arcaneRecovery", { rank2: 1 }),
      /不超过 1 环/,
    );
    assert.equal(
      (await act(spells, { ...card, slotUsed1: 1 }, "arcaneRecovery", { rank1: 1 })).patch
        ?.slotUsed1,
      0,
    );
  });
}

test("all twelve classes fit the declared computed field limits", () => {
  for (const edition of ["2024", "2014"] as Edition[]) {
    const jobs = [
      "barbarian",
      "bard",
      "cleric",
      "druid",
      "monk",
      "paladin",
      "ranger",
      "rogue",
      "sorcerer",
      "warlock",
      "wizard",
    ];
    for (const part of [classes(edition), magic(edition), vitality(edition)]) {
      const values = {
        ...defaults(part),
        ...base,
        level: 20,
        multiclass: jobs.map((job, i) => other(job, i < 8 ? 2 : 1)),
      };
      const computed = part.compute(values);
      for (const field of part.groups.flatMap((g) => g.fields)) {
        if (field.type !== "text" || !("computed" in field)) continue;
        const text = String(computed[field.id]);
        assert.ok(text.length <= (field.maxLength ?? 200), field.id);
        assert.doesNotMatch(text, /NaN|undefined|[\r\n]/);
      }
    }
  }
});
