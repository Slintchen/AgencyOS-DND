import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { defaults, type Edition, type Values } from "../core.js";
import { immobilized, vitality } from "../vitality.js";

// Exercise the same patches a generic client would see, retaining prior values across actions.
function sheet(values: Values = {}, edition: Edition = "2024") {
  const part = vitality(edition);
  const v: Record<string, unknown> = {
    ...defaults(part),
    classId: "fighter",
    level: 1,
    con: 13,
    concentration: "",
    ...values,
  };
  const compute = () => part.compute(v);
  const run = async (action: string, params: Values = {}, faces: number[] = [], item?: Values) => {
    const rolls: string[] = [];
    const queue = [...faces];
    const call = {
      action,
      params,
      item,
      sheet: { values: v, computed: compute() },
      roll: async (expression: string) => {
        rolls.push(expression);
        const [count, sides] = expression.split("d").map(Number);
        const dice = queue.splice(0, count);
        assert.equal(dice.length, count);
        assert.ok(dice.every((face) => face >= 1 && face <= sides));
        return { total: dice.reduce((a, b) => a + b), terms: [{ faces: dice }] };
      },
    } as unknown as SheetActionCall;
    const { message, patch } = await part.run!(call);
    assert.equal(queue.length, 0);
    Object.assign(v, patch);
    return { message, patch, rolls };
  };
  return { v, compute, run };
}

test("2024: temporary HP replace rather than stack; damage is adjusted before absorption and concentration", async () => {
  const { v, run, compute } = sheet({ concentration: "守护" });
  assert.equal(compute().hp, 11);
  await run("grantTempHp", { amount: 50 });
  await run("grantTempHp", { amount: 45 });
  assert.equal(v.tempHp, 50);
  const { message } = await run("takeDamage", { amount: 51, mitigation: "resist" });
  assert.match(message, /DC 12/);
  assert.equal(v.tempHp, 25);
  assert.equal(compute().hp, 11);
  await run("grantTempHp", { amount: 5, replace: true });
  await run("takeDamage", { amount: 9, mitigation: "both" });
  assert.equal(v.tempHp, 0);
  assert.equal(v.damage, 3);
  const immune = await run("takeDamage", { amount: 99999, mitigation: "immune" });
  assert.equal(immune.patch, undefined);
  await run("takeDamage", { amount: 4, mitigation: "vulnerable" });
  assert.equal(v.concentration, "");
  assert.equal(compute().hp, 0);
  assert.equal(compute().incapacitated, true);
  assert.equal(v.deathFailures, 0);
});

test("2024: concentration DC caps at 30 and nonlethal melee retains one HP", async () => {
  const { run, compute, v } = sheet({ hpAdjustment: 100, concentration: "守护", diesAtZero: true });
  assert.match((await run("takeDamage", { amount: 81 })).message, /DC 30/);
  await run("takeDamage", { amount: 30, knockout: true });
  assert.equal(compute().hp, 1);
  assert.equal(v.dead, false);
  assert.equal(v.concentration, "");
  assert.equal(immobilized(v, "2024"), true);
  await run("firstAid");
  assert.equal(compute().incapacitated, false);
  await run("takeDamage", { amount: 1 });
  assert.equal(v.dead, true);
});

test("2024: overflow uses remaining HP, maximum HP and temporary HP; dead characters cannot heal or rest", async () => {
  const { v, run, compute } = sheet({ damage: 5, tempHp: 2, exhaustion: 1 });
  await run("takeDamage", { amount: 19 });
  assert.equal(v.dead, true);
  for (const action of ["heal", "deathSave", "shortRest", "longRest"])
    await assert.rejects(run(action, { amount: 1 }), /死亡/);
  assert.equal(vitality("2024").actions.find((a) => a.id === "revive")?.run, "host");
  await run("revive", { amount: 1 });
  assert.equal(compute().hp, 1);
  assert.equal(v.exhaustion, 0);
  await run("takeDamage", { amount: 11 });
  assert.equal(v.dead, false);
  await run("takeDamage", { amount: 11 });
  assert.equal(v.dead, true);
});

test("2024: death saves use exhaustion and the kept natural face; stability resets both tracks", async () => {
  const { v, run, compute } = sheet({ damage: 11, exhaustion: 1 });
  await run("deathSave", {}, [11]);
  assert.equal(v.deathFailures, 1);
  await run("deathSave", { mode: "adv" }, [1, 12]);
  await run("deathSave", { bonus: 1 }, [11]);
  await run("deathSave", {}, [12]);
  assert.equal(v.stable, true);
  assert.equal(v.deathSuccesses, 0);
  assert.equal(v.deathFailures, 0);
  await assert.rejects(run("deathSave"), /稳定/);
  await run("grantTempHp", { amount: 10 });
  assert.equal(compute().hp, 0);
  await run("takeDamage", { amount: 1, critical: true });
  assert.equal(v.stable, false);
  assert.equal(v.deathFailures, 2);
  await run("deathSave", { bonus: -20 }, [20]);
  assert.equal(compute().hp, 1);
  assert.equal(v.deathFailures, 0);
  assert.equal(v.tempHp, 9);
});

test("2024: stabilization, natural one, fatal third failure, healing and manual overdraw", async () => {
  const { v, run, compute } = sheet({ damage: 99999, deathFailures: 2 });
  await assert.rejects(run("shortRest"), /至少 1/);
  await run("stabilize");
  assert.equal(v.deathFailures, 0);
  await run("heal", { amount: 1 });
  assert.equal(compute().hp, 1);
  assert.equal(v.stable, false);
  await run("takeDamage", { amount: 1, critical: true });
  assert.equal(v.deathFailures, 0);
  await run("deathSave", { bonus: 20 }, [1]);
  assert.equal(v.deathFailures, 2);
  await run("deathSave", {}, [9]);
  assert.equal(v.dead, true);
  assert.equal(v.deathFailures, 3);
});

test("2024: conditions clear concentration, preserve independent sources and distinguish movement from incapacitation", async () => {
  const row = { id: "first", kind: "stunned", notes: "" };
  const { run, compute, v } = sheet({ concentration: "守护", conditions: [row] });
  const { message } = await run("addCondition", { kind: "stunned", notes: "do not echo" });
  assert.doesNotMatch(message, /do not echo/);
  assert.equal(v.concentration, "");
  await run("removeCondition", {}, [], row);
  assert.equal(compute().incapacitated, true);
  assert.equal(immobilized(v, "2024"), false);
  await run("addCondition", { kind: "grappled", notes: "" });
  assert.equal(immobilized(v, "2024"), true);
  v.conditions = Array(40).fill(row);
  await assert.rejects(run("addCondition", { kind: "other" }), /已满/);
});

test("2024: short rest adds CON to each die (minimum one); extra dice do not refresh features twice", async () => {
  const feature = { refresh: "short", pool: { current: 0, max: 2 } };
  const { run, v } = sheet({
    level: 3,
    con: 6,
    damage: 12,
    classSpent: 2,
    pactUsed: 1,
    slotUsed1: 2,
    features: [feature],
  });
  const { rolls } = await run("shortRest", { dice: 2 }, [1, 7]);
  assert.deepEqual(rolls, ["2d10"]);
  assert.equal(v.hitDiceSpent, 2);
  assert.equal(v.damage, 6);
  assert.equal(v.classSpent, 1);
  assert.equal(v.pactUsed, 0);
  assert.equal(v.slotUsed1, 2);
  assert.deepEqual(v.features, [{ ...feature, pool: { current: 2, max: 2 } }]);
  await assert.rejects(run("spendHitDice", { dice: 2 }), /不足/);
  const { patch } = await run("spendHitDice", { dice: 1 }, [10]);
  assert.equal(patch?.features, undefined);
  assert.equal(v.classSpent, 1);
  assert.equal(v.hitDiceSpent, 3);
  assert.equal(v.damage, 0);
  await run("longRest");
  assert.equal(v.classSpent, 0);
  assert.equal(v.slotUsed1, 0);
});

test("2024: ranger short-rest recovery, human long rest and action flags", async () => {
  const { v, run } = sheet({
    classId: "ranger",
    level: 10,
    species: "human",
    exhaustion: 3,
    tempHp: 5,
    concentration: "守护",
    hitDiceSpent: 10,
    damage: 4,
    spentAction: true,
    spentBonus: true,
    spentReaction: true,
  });
  await run("shortRest");
  assert.equal(v.exhaustion, 2);
  assert.equal(v.concentration, "守护");
  assert.equal(v.tempHp, 5);
  await run("longRest");
  assert.equal(v.exhaustion, 1);
  assert.equal(v.concentration, "");
  assert.equal(v.inspiration, true);
  for (const key of ["damage", "hitDiceSpent", "tempHp"]) assert.equal(v[key], 0);
  for (const key of ["spentAction", "spentBonus", "spentReaction"]) assert.equal(v[key], false);
});

test("2024: exhaustion death also works for manually edited fields", async () => {
  const { v, compute, run } = sheet({ exhaustion: 5, concentration: "守护" });
  await run("gainExhaustion");
  assert.equal(v.dead, true);
  assert.equal(v.concentration, "");
  assert.equal(compute().hp, 0);
  assert.equal(sheet({ exhaustion: 6 }).compute().lifeStatus, "死亡");
});

test("2014: severe exhaustion caps HP without dealing damage and reviving uses the new maximum", async () => {
  const { v, compute, run } = sheet({ exhaustion: 3, damage: 8, concentration: "守护" }, "2014");
  await run("gainExhaustion");
  assert.equal(compute().hpMax, 5);
  assert.equal(compute().hp, 3);
  assert.equal(v.concentration, "守护");
  await run("takeDamage", { amount: 8 });
  assert.equal(v.dead, true);
  await run("revive", { amount: 1 });
  assert.equal(v.exhaustion, 3);
  assert.equal(compute().hp, 1);
  assert.equal(compute().hpMax, 11);
  await run("gainExhaustion");
  await run("takeDamage", { amount: 1 });
  await run("deathSave", { mode: "dis" }, [10, 15]);
  assert.equal(v.deathSuccesses, 1);
});

test("2014: no concentration DC ceiling, stunned halts movement and knockout leaves a stable creature at zero", async () => {
  const { run, v, compute } = sheet({ hpAdjustment: 100, concentration: "守护" }, "2014");
  assert.match((await run("takeDamage", { amount: 81 })).message, /DC 40/);
  await run("addCondition", { kind: "stunned", notes: "" });
  assert.equal(immobilized(v, "2014"), true);
  await run("takeDamage", { amount: 30, knockout: true });
  assert.equal(compute().hp, 0);
  assert.equal(v.stable, true);
  assert.equal(
    vitality("2014").actions.some((a) => a.id === "firstAid"),
    false,
  );
  await assert.rejects(run("longRest"), /至少 1/);
  await run("shortRest", { dice: 1 }, [1]);
  assert.equal(compute().hp, 2);
  assert.equal(v.knockedOut, false);
  assert.equal(v.stable, false);
});

test("2014: healing can be zero without breaking stability; long rest returns at least one hit die", async () => {
  const { run, v, compute } = sheet({ con: 6, damage: 8, stable: true }, "2014");
  await run("shortRest", { dice: 1 }, [1]);
  assert.equal(v.stable, true);
  assert.equal(compute().hp, 0);
  assert.equal(v.hitDiceSpent, 1);
  await run("heal", { amount: 1 });
  await run("longRest");
  assert.equal(v.hitDiceSpent, 0);
});

test("2014: half hit dice rounded down; no automatic human inspiration or ranger relief", async () => {
  const { v, run } = sheet(
    {
      level: 11,
      hitDiceSpent: 11,
      exhaustion: 4,
      classId: "ranger",
      species: "human",
      inspiration: false,
    },
    "2014",
  );
  await run("shortRest");
  assert.equal(v.exhaustion, 4);
  await run("longRest", { underfed: true });
  assert.equal(v.exhaustion, 4);
  assert.equal(v.inspiration, false);
  assert.equal(v.hitDiceSpent, 6);
  await run("longRest");
  assert.equal(v.hitDiceSpent, 1);
  assert.equal(v.exhaustion, 3);
});
