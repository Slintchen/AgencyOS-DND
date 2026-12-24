import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { abilities, defaults, type Values } from "../core.js";
import { origin, speed } from "../origin.js";

const modern = origin("2024");
const fighter = defaults(modern);
const audit = (values: Values) => String(modern.compute({ ...fighter, ...values }).scoreAudit);

test("2024: fighter starts from a standard array with the soldier's +2/+1, not a species bonus", () => {
  assert.equal(fighter.species, "human");
  assert.equal(fighter.background, "soldier");
  assert.deepEqual(
    abilities.map((id) => fighter[id]),
    [17, 14, 14, 10, 12, 8],
  );
  const computed = modern.compute(fighter);
  assert.match(String(computed.backgroundGuide), /运动、威吓/);
  assert.match(String(computed.scoreModifiers), /力量 \+3 .* 魅力 -1/);
  assert.match(String(computed.scoreSuggestion), /力量 17/);
  assert.match(audit({ species: "dwarf" }), /符合标准数组/);
  assert.match(audit({ boost2: "dex", str: 16, dex: 15 }), /符合标准数组/);
  assert.match(audit({ boost3: "str" }), /至多加 2/);
  assert.match(audit({ background: "sage" }), /背景不含力量/);
  assert.match(audit({ str: 16 }), /各用一次/);
  assert.match(audit({ scoreMethod: "manual", str: 30 }), /手调/);
});

test("2024: point buy uses base scores, nonlinear costs and a 27 point budget", () => {
  const cost = (values: Values) => audit({ scoreMethod: "pointBuy", ...values });
  assert.match(cost({}), /27\/27，已用完/);
  assert.match(cost({ str: 16 }), /25\/27，剩余 2/);
  assert.match(cost({ dex: 15 }), /29\/27，超出 2/);
  assert.match(cost({ str: 9 }), /8–15/);
  assert.match(cost({ str: 18 }), /8–15/);
});

test("2024: walking overrides replace, rather than add to, lineage speed before exhaustion", () => {
  assert.equal(speed({ species: "woodElf", exhaustion: 2 }, "2024"), 35);
  assert.equal(speed({ species: "goliath", speedOverride: -1 }, "2024"), 35);
  assert.equal(speed({ species: "dwarf" }, "2024"), 30);
  assert.equal(speed({ species: "gnome", speedOverride: 0 }, "2024"), 0);
  assert.equal(speed({ species: "human", speedOverride: 45 }, "2024"), 45);
});

test("generation drops exactly one minimum per group, stores only a pool and accepts permutations", async () => {
  const action = modern.actions.find((a) => a.id === "rollScores");
  assert.equal(action?.activeOnly, false);
  const samples = [
    [1, 1, 1, 1],
    [6, 6, 6, 6],
    [3, 2, 2, 4],
    [1, 5, 1, 5],
    [6, 3, 4, 1],
    [4, 3, 2, 5],
  ];
  const call = {
    action: "rollScores",
    sheet: { values: { ...fighter, motivation: "SECRET" } },
    async roll(expression: string) {
      assert.equal(expression, "4d6");
      const faces = samples.shift()!;
      return { total: faces.reduce((a, b) => a + b), terms: [{ faces }] };
    },
  } as unknown as SheetActionCall;
  const { patch, message } = await modern.run!(call);
  assert.equal(samples.length, 0);
  assert.doesNotMatch(message, /SECRET/);
  assert.deepEqual(patch, { scorePool: "3 / 18 / 9 / 11 / 13 / 12", scoreMethod: "rolled" });
  const assigned = { ...patch, str: 20, dex: 13, con: 13, int: 9, wis: 11, cha: 3 };
  assert.match(audit(assigned), /符合本次/);
  assert.match(audit({ ...assigned, cha: 11 }), /不符/);
  assert.match(audit({ ...assigned, str: 21 }), /3–18/);
  assert.match(audit({ scoreMethod: "rolled" }), /桌外/);
  await assert.rejects(modern.run!({ ...call, action: "other" }), /Unknown origin action/);
});

test("2014: species grants the increases, including flexible half-elf choices; background does not", () => {
  const legacy = origin("2014");
  const human = defaults(legacy);
  const check = (changes: Values) => String(legacy.compute({ ...human, ...changes }).scoreAudit);
  assert.equal(human.background, "acolyte");
  assert.deepEqual(
    abilities.map((a) => human[a]),
    [16, 15, 14, 11, 13, 9],
  );
  assert.match(check({ background: "custom" }), /符合标准数组/);
  assert.match(
    check({ species: "dwarf", str: 15, dex: 14, con: 15, int: 10, cha: 8 }),
    /符合标准数组/,
  );
  const half = { species: "halfElf", dex: 14, int: 10, wis: 12, cha: 10 };
  assert.match(check(half), /符合标准数组/);
  assert.match(
    check({ ...half, bonus_str: 0, bonus_wis: 1, str: 15, wis: 13, scoreMethod: "pointBuy" }),
    /27\/27/,
  );
  assert.match(check({ ...half, bonus_dex: 1 }), /半精灵须/);
  assert.match(check({ ...half, bonus_cha: 1 }), /半精灵须/);
  for (const species of ["gnome", "dwarf", "halfling"])
    assert.equal(speed({ species }, "2014"), 25);
  assert.equal(speed({ species: "halfOrc" }, "2014"), 30);
  assert.equal(speed({ species: "dwarf", speedOverride: 40 }, "2014"), 40);
});

test("both sheets stay within the field budget and expose only bounded single-line guidance for all presets", () => {
  for (const edition of ["2024", "2014"] as const) {
    const part = origin(edition);
    const values = defaults(part);
    const fields = part.groups.flatMap((g) => g.fields);
    assert.ok(fields.length <= 30);
    assert.equal(new Set(fields.map((f) => f.id)).size, fields.length);
    assert.equal(fields.find((f) => f.id === "motivation")?.see, "owner");
    const computed = fields
      .filter((f) => "computed" in f)
      .map((f) => f.id)
      .sort();
    for (const f of fields) {
      if (f.type !== "choice") continue;
      for (const option of f.options) {
        const results = part.compute({ ...values, motivation: "SECRET", [f.id]: option.value });
        assert.deepEqual(Object.keys(results).sort(), computed);
        for (const text of Object.values(results)) {
          assert.equal(typeof text, "string");
          assert.doesNotMatch(String(text), /[\r\n]|SECRET|NaN|undefined/);
          assert.ok(String(text).length <= 200);
        }
      }
    }
  }
});
