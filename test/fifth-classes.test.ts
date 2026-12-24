import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { classes, hitDie, maxHp, restoreFeatures, saves } from "../classes.js";
import { abilities, defaults, type Edition, type Values } from "../core.js";

const modern = classes("2024");
const base = { ...defaults(modern), con: 13, int: 16, cha: 16, wis: 18 };
const ruleError = { status: 409, code: "DND5E_RULE" };
function run(
  action: string,
  values: Values,
  params: Values,
  item?: Values,
  edition: Edition = "2024",
) {
  return classes(edition).run!({ action, sheet: { values }, params, item } as SheetActionCall);
}

const classesByDie: Record<string, number> = {
  artificer: 8,
  barbarian: 12,
  fighter: 10,
  paladin: 10,
  ranger: 10,
  bard: 8,
  cleric: 8,
  druid: 8,
  monk: 8,
  rogue: 8,
  warlock: 8,
  sorcerer: 6,
  wizard: 6,
};

test("2024: every career has level 1–20 guidance, fixed HP and safe computed text", () => {
  const fields = modern.groups.flatMap((group) => group.fields);
  const choice = fields.find((field) => field.id === "classId");
  assert.ok(choice?.type === "choice");
  assert.deepEqual(choice.options.map((o) => o.value).sort(), Object.keys(classesByDie).sort());
  for (const [classId, die] of Object.entries(classesByDie)) {
    for (let level = 1; level <= 20; level++) {
      const values = { ...base, classId, level };
      assert.equal(hitDie(values), die);
      assert.equal(maxHp(values, "2024"), die + 1 + (level - 1) * (die / 2 + 2));
      const computed = modern.compute(values);
      assert.match(String(computed.classProgress), /^1级 /);
      assert.equal(String(computed.classProgress).includes("子职"), level >= 3);
      assert.equal(String(computed.classProgress).includes("史诗恩惠"), level >= 19);
      for (const field of fields) {
        if (!("computed" in field) || field.type !== "text") continue;
        const text = String(computed[field.id]);
        assert.doesNotMatch(text, /[\r\n]|undefined|NaN/);
        assert.ok(text.length <= (field.maxLength ?? 200));
      }
    }
  }
  assert.equal(maxHp({ ...base, classId: "wizard", level: 5, con: 1 }, "2024"), 5);
  assert.equal(maxHp({ ...base, hpAdjustment: -9999 }, "2024"), 1);
  assert.equal(maxHp({ ...base, hpAdjustment: 15 }, "2024"), 26);
  assert.deepEqual(saves(base), ["str", "con"]);
  assert.deepEqual(saves({ classId: "rogue", level: 15 }), ["dex", "int", "wis", "cha"]);
  assert.deepEqual(saves({ classId: "monk", level: 14 }), abilities);
  assert.match(String(modern.compute({ ...base, level: 20 }).careerDetails), /攻击动作可攻 4 次/);
  assert.match(String(modern.compute(base).classTraining), /武器精通选 3 种/);
  assert.match(String(modern.compute({ ...base, level: 16 }).classTraining), /武器精通选 6 种/);
  assert.match(String(modern.compute({ ...base, classId: "monk" }).classTraining), /轻型军用武器/);
});

test("level up checks XP or an agreed milestone, does not overwrite damage or resources", async () => {
  await assert.rejects(run("levelUp", { ...base, xp: 299 }, { basis: "xp" }), ruleError);
  const sheet = { ...base, xp: 300, damage: 4, classSpent: 1 };
  assert.deepEqual((await run("levelUp", sheet, { basis: "xp" })).patch, { level: 2 });
  assert.deepEqual((await run("levelUp", base, { basis: "milestone" })).patch, { level: 2 });
  assert.deepEqual(
    (await run("levelUp", { ...base, level: 19, xp: 355000 }, { basis: "xp" })).patch,
    { level: 20 },
  );
  await assert.rejects(run("levelUp", { ...base, level: 20 }, { basis: "milestone" }), ruleError);
  await assert.rejects(run("other", base, {}), /Unknown class action/);
});

test("2024: class resources spend in stable slots and recover by rest, without granting locked features", async () => {
  const params = { slot: "secondarySpent", amount: 1 };
  await assert.rejects(run("useClassFeature", base, params), ruleError);
  const fighter = { ...base, level: 17, classSpent: 4, secondarySpent: 1, thirdSpent: 3 };
  assert.deepEqual((await run("useClassFeature", fighter, params)).patch, { secondarySpent: 2 });
  assert.deepEqual(restoreFeatures(fighter, "short", "2024"), { classSpent: 3, secondarySpent: 0 });
  assert.deepEqual(restoreFeatures(fighter, "long", "2024"), {
    classSpent: 0,
    secondarySpent: 0,
    thirdSpent: 0,
  });
  const paladin = { ...base, classId: "paladin", level: 2 };
  assert.deepEqual(
    (await run("useClassFeature", paladin, { slot: "classSpent", amount: 10 })).patch,
    { classSpent: 10 },
  );
  await assert.rejects(
    run("useClassFeature", paladin, { slot: "classSpent", amount: 11 }),
    ruleError,
  );
  await assert.rejects(run("useClassFeature", paladin, params), ruleError);
  assert.deepEqual(
    (await run("useClassFeature", paladin, { slot: "thirdSpent", amount: 1 })).patch,
    { thirdSpent: 1 },
  );
  const bard = { ...base, classId: "bard", classSpent: 3 };
  assert.deepEqual(restoreFeatures({ ...bard, level: 4 }, "short", "2024"), {});
  assert.deepEqual(restoreFeatures({ ...bard, level: 5 }, "short", "2024"), { classSpent: 0 });
  const monk = { ...base, classId: "monk", level: 5, classSpent: 3 };
  assert.deepEqual((await run("useClassFeature", monk, params)).patch, {
    secondarySpent: 1,
    classSpent: 0,
  });
  const sorcerer = { ...base, classId: "sorcerer", level: 5, classSpent: 5 };
  const recover = { slot: "thirdSpent", amount: 1 };
  const result = await run("useClassFeature", sorcerer, recover);
  assert.deepEqual(result.patch, { thirdSpent: 1, classSpent: 3 });
  await assert.rejects(
    run("useClassFeature", { ...sorcerer, ...result.patch }, recover),
    ruleError,
  );
});

test("custom features use the selected row only and preserve manual counters", async () => {
  const features = ["short", "long", "manual", "one"].map((refresh, i) => ({
    id: String(i),
    name: "引路",
    refresh,
    effect: "不应写入聊天",
    pool: { current: 1, max: 3 },
  }));
  const sheet = { ...base, features };
  const action = await run("useFeature", sheet, { amount: 1 }, features[1]);
  assert.doesNotMatch(action.message, /不应写入聊天/);
  const amounts = (patch: Values) =>
    (patch.features as typeof features).map((row) => row.pool.current);
  assert.deepEqual(amounts(action.patch!), [1, 0, 1, 1]);
  assert.deepEqual(amounts(restoreFeatures(sheet, "short", "2024")), [3, 1, 1, 2]);
  assert.deepEqual(amounts(restoreFeatures(sheet, "long", "2024")), [3, 3, 1, 3]);
  assert.deepEqual(amounts(sheet), [1, 1, 1, 1]);
  await assert.rejects(run("useFeature", sheet, { amount: 2 }, features[0]), ruleError);
  await assert.rejects(run("useFeature", sheet, { amount: 1 }, { id: "gone" }), ruleError);
});

test("2014: career-specific subclass levels, choices, class dice and save progression", () => {
  const legacy = classes("2014");
  for (const classId of Object.keys(classesByDie)) {
    const subclassAt = ["cleric", "sorcerer", "warlock"].includes(classId)
      ? 1
      : ["druid", "wizard"].includes(classId)
        ? 2
        : 3;
    for (let level = 1; level <= 20; level++) {
      const v = { ...base, classId, level };
      const result = legacy.compute(v);
      assert.equal(String(result.classProgress).includes("子职"), level >= subclassAt);
      assert.doesNotMatch(String(result.classProgress), /史诗恩惠|武器精通/);
      assert.doesNotMatch(String(result.classTraining), /武器精通/);
      assert.doesNotMatch(Object.values(result).join(""), /undefined|NaN|[\n\r]/);
      assert.equal(maxHp(v, "2014"), maxHp(v, "2024"));
    }
  }
  assert.deepEqual(saves({ classId: "rogue", level: 15 }, "2014"), ["dex", "int", "wis"]);
  for (const [classId, skill, inClassic] of [
    ["fighter", "游说", false],
    ["rogue", "表演", true],
    ["wizard", "自然", false],
  ] as const) {
    assert.equal(
      String(legacy.compute({ ...base, classId }).classSkills).includes(skill),
      inClassic,
    );
    assert.equal(
      String(modern.compute({ ...base, classId }).classSkills).includes(skill),
      !inClassic,
    );
  }
  for (const part of [modern, legacy])
    assert.match(String(part.compute(base).classSkills), /选 2：.*察觉、生存/);
  const monk = { ...base, classId: "monk", level: 17 };
  assert.match(String(legacy.compute(monk).careerDetails), /武艺 d10/);
  assert.match(String(legacy.compute(monk).classTraining), /短剑/);
  assert.match(String(modern.compute(monk).careerDetails), /武艺 d12/);
});

test("2014: rage, channel divinity, wild shape, second wind and sorcery points recover differently", async () => {
  const legacy = classes("2014");
  const fighter = { ...base, level: 10, classSpent: 1 };
  assert.deepEqual(restoreFeatures(fighter, "short", "2014"), { classSpent: 0, secondarySpent: 0 });
  const params = { slot: "classSpent", amount: 1 };
  await assert.rejects(run("useClassFeature", fighter, params, undefined, "2014"), ruleError);
  assert.deepEqual((await run("useClassFeature", fighter, params)).patch, { classSpent: 2 });
  const barbarian = { ...base, classId: "barbarian", level: 6, classSpent: 4 };
  assert.deepEqual(restoreFeatures(barbarian, "short", "2014"), {});
  assert.deepEqual(restoreFeatures(barbarian, "short", "2024"), { classSpent: 3 });
  for (const classId of ["barbarian", "druid"]) {
    const v = { ...base, classId, level: 20 };
    assert.match(String(legacy.compute(v).classProgress), /无限/);
    assert.deepEqual(restoreFeatures(v, "long", "2014"), {});
  }
  for (const classId of ["cleric", "druid"]) {
    const v = { ...base, classId, level: 6, classSpent: 2 };
    assert.equal(restoreFeatures(v, "short", "2014").classSpent, 0);
    assert.equal(restoreFeatures(v, "short", "2024").classSpent, 1);
  }
  const sorcerer = { ...base, classId: "sorcerer", level: 20, classSpent: 9 };
  assert.deepEqual(restoreFeatures(sorcerer, "short", "2014"), { classSpent: 5 });
  assert.deepEqual(restoreFeatures({ ...sorcerer, level: 19 }, "short", "2014"), {});
  assert.deepEqual(restoreFeatures(sorcerer, "long", "2014"), { classSpent: 0 });
  assert.deepEqual(restoreFeatures(sorcerer, "short", "2024"), {});
});
