import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { checks, saveBonus } from "../checks.js";
import { defaults, type Edition, type Values } from "../core.js";

function character(edition: Edition, overrides: Values = {}) {
  const part = checks(edition);
  const values: Record<string, unknown> = {
    ...defaults(part),
    classId: "fighter",
    level: 1,
    str: 17,
    dex: 14,
    con: 13,
    int: 10,
    wis: 12,
    cha: 8,
    ...overrides,
  };
  const compute = () => part.compute(values);
  const run = async (action: string, input: Values = {}, faces: number[] = []) => {
    const decl = part.actions.find((a) => a.id === action);
    assert.ok(decl);
    const params = Object.fromEntries(
      (decl.params ?? []).map((p) => [
        p.id,
        p.default ?? (p.type === "choice" ? p.options[0].value : false),
      ]),
    );
    const rolls: string[] = [];
    const result = await part.run!({
      action,
      params: { ...params, ...input },
      sheet: { values },
      roll: async (expression: string) => {
        const total = faces[rolls.length];
        assert.ok(
          total >= 1 && total <= Number(expression.slice(2)),
          `unexpected roll ${expression}`,
        );
        rolls.push(expression);
        return { total };
      },
    } as unknown as SheetActionCall);
    assert.equal(rolls.length, faces.length);
    Object.assign(values, result.patch);
    return { ...result, rolls };
  };
  return { part, compute, run, values };
}

test("2024: all 18 skills use the same training on the sheet and in a roll", async () => {
  const { part, run, compute, values } = character("2024");
  const fields = part.groups.flatMap((g) => g.fields);
  assert.ok(fields.length <= 38);
  const skills = fields.filter((f) => f.id.startsWith("skill_"));
  assert.equal(skills.length, 18);
  assert.deepEqual(
    skills.filter((f) => values[f.id] === "trained").map((f) => f.id),
    [
      "skill_athletics",
      "skill_insight",
      "skill_perception",
      "skill_survival",
      "skill_intimidation",
    ],
  );
  const bonuses = [5, 2, 2, 2, 0, 0, 0, 0, 0, 1, 3, 1, 3, 3, -1, 1, -1, -1];
  for (const [index, skill] of skills.entries()) {
    const total = bonuses[index] + 10;
    const result = await run("rollSkill", { skill: skill.id.slice(6), dc: total }, [10]);
    assert.deepEqual(result.rolls, ["1d20"]);
    assert.equal(result.patch, undefined);
    assert.ok(result.message.endsWith(`= ${total}，DC ${total}：成功`));
  }
  assert.equal(compute().passivePerception, 13);
  Object.assign(values, {
    level: 5,
    skill_perception: "expert",
    perceptionMode: "adv",
    passiveAdjustment: 2,
  });
  assert.equal(compute().passivePerception, 24);
  assert.match(String(compute().skillTotals), /察觉\+7/);
  values.perceptionMode = "dis";
  assert.equal(compute().passivePerception, 14);
});

test("2024: alternate ability, advantage, exhaustion, bonus and expertise are each applied once", async () => {
  const { run } = character("2024", { level: 5, skill_intimidation: "expert", exhaustion: 2 });
  const result = await run(
    "rollSkill",
    { skill: "intimidation", ability: "str", mode: "adv", bonus: -1, dc: 18 },
    [4, 14],
  );
  assert.deepEqual(result.rolls, ["1d20", "1d20"]);
  assert.match(result.message, /力量（威吓）检定.*优势.*= 18.*力竭 −4.*DC 18：成功/);
  const tool = await run("rollAbility", { ability: "dex", training: "half", mode: "dis" }, [13, 4]);
  assert.match(tool.message, /敏捷检定.*劣势.*= 3/);
  assert.doesNotMatch(tool.message, /DC|成功|失败/);
});

test("2024: saves and concentration share class and manual proficiency, not exhaustion; no automatic 1/20", async () => {
  const { values, compute, run } = character("2024", {
    level: 9,
    saveAdjustment: 2,
    exhaustion: 1,
  });
  assert.equal(saveBonus(values, "con"), 7);
  assert.match(String(compute().saveTotals), /体质\+7/);
  assert.match((await run("rollSave", { ability: "con", dc: 6 }, [1])).message, /DC 6：成功/);
  values.save_con = "none";
  assert.equal(saveBonus(values, "con"), 3);
  assert.match((await run("rollSave", { ability: "con", dc: 22 }, [20])).message, /DC 22：失败/);
  values.save_dex = "trained";
  assert.equal(saveBonus(values, "dex"), 8);
  values.classId = "wizard";
  assert.equal(saveBonus(values, "wis"), 7);
});

test("2024: initiative writes the adjusted, possibly negative total for turn ordering", async () => {
  const { compute, run } = character("2024", {
    initiativeTrained: true,
    initiativeAdjustment: 3,
    level: 5,
    exhaustion: 5,
  });
  assert.equal(compute().initiative, 8);
  const result = await run("rollInitiative", { mode: "dis", bonus: -2 }, [20, 1]);
  assert.deepEqual(result.patch, { initiativeRoll: -3 });
  assert.match(result.message, /先攻.*= -3/);
});

test("2024: Heroic Inspiration is awarded by the host, never stacked, and rerolls only one chosen die", async () => {
  const { part, run, values } = character("2024");
  assert.equal(part.actions.find((a) => a.id === "grantInspiration")?.run, "host");
  await assert.rejects(run("spendInspiration"), { status: 409, code: "FIFTH_RULE" });
  await run("grantInspiration");
  await assert.rejects(run("grantInspiration"), /不能叠加/);
  await run("rollSave", {}, [12]);
  assert.equal(values.inspiration, true);
  const result = await run("spendInspiration", { die: "d8" }, [3]);
  assert.deepEqual(result.rolls, ["1d8"]);
  assert.match(result.message, /d8 得 3/);
  assert.deepEqual(result.patch, { inspiration: false });
  await assert.rejects(run("spendInspiration"), /没有可用/);
});

test("2014: acolyte defaults, manual exhaustion disadvantage, inspiration grants advantage before the roll", async () => {
  const { run, values } = character("2014", { exhaustion: 3 });
  assert.equal(values.skill_religion, "trained");
  assert.equal(values.skill_intimidation, "none");
  assert.equal(values.skill_athletics, "none");
  await assert.rejects(run("rollInitiative", { useInspiration: true }), /没有可用/);
  await run("grantInspiration");
  const initiative = await run("rollInitiative", { mode: "dis", useInspiration: true }, [12]);
  assert.deepEqual(initiative.patch, { initiativeRoll: 14, inspiration: false });
  await run("grantInspiration");
  const save = await run("rollSave", { useInspiration: true, dc: 20 }, [2, 15]);
  assert.match(save.message, /消耗灵感.*优势.*= 20，DC 20：成功/);
  assert.equal(values.inspiration, false);
  await run("grantInspiration");
  const separate = await run("spendInspiration");
  assert.deepEqual(separate.rolls, []);
  assert.deepEqual(separate.patch, { inspiration: false });
});

test("Bard: half proficiency only on untrained skills in 2024; also initiative and ability checks in 2014", async () => {
  for (const edition of ["2024", "2014"] as const) {
    const { compute, run } = character(edition, { classId: "bard", level: 5 });
    assert.match(String(compute().skillTotals), /奥秘\+1/);
    assert.equal(compute().passivePerception, 14);
    const expected = edition === "2024" ? 2 : 3;
    assert.equal(compute().initiative, expected);
    assert.ok(
      (await run("rollAbility", { ability: "dex" }, [10])).message.endsWith(`= ${10 + expected}`),
    );
  }
});

test("Rogue: edition-specific Reliable Talent threshold, no floor on untrained checks or saves, high-level saves differ", async () => {
  for (const edition of ["2024", "2014"] as const) {
    const level = edition === "2024" ? 7 : 11;
    const { values, run, compute } = character(edition, { classId: "rogue", level: level - 1 });
    const skill = { skill: "perception", dc: 14 };
    assert.match((await run("rollSkill", skill, [1])).message, /失败/);
    values.level = level;
    assert.match((await run("rollSkill", skill, [1])).message, /可靠才能.*成功/);
    assert.doesNotMatch((await run("rollSkill", { skill: "arcana" }, [1])).message, /可靠才能/);
    assert.doesNotMatch((await run("rollSave", { ability: "dex" }, [1])).message, /可靠才能/);
    values.level = 15;
    assert.match(String(compute().saveTotals), edition === "2024" ? /魅力\+4/ : /魅力-1/);
  }
});
