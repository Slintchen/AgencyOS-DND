import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { defaults, type Edition, type Values } from "../core.js";
import { armorWeight, gear } from "../gear.js";

function fixture(edition: Edition = "2024", extra: Values = {}) {
  const part = gear(edition);
  const values = {
    ...defaults(part),
    str: 17,
    dex: 14,
    con: 13,
    wis: 12,
    level: 1,
    classId: "fighter",
    ...extra,
  };
  const rolls: string[] = [];
  const run = (action: string, dice: number[], params: Values = {}, item: Values | null = null) => {
    const declaration = part.actions.find((a) => a.id === action)!;
    const initial = Object.fromEntries(
      declaration.params!.map((field) => [field.id, field.default]),
    );
    return part.run!({
      action,
      sheet: { values },
      params: { ...initial, ...params },
      item,
      async roll(expression: string) {
        rolls.push(expression);
        assert.ok(dice.length, `unexpected roll ${expression}`);
        return { total: dice.shift() };
      },
    } as unknown as SheetActionCall);
  };
  return {
    part,
    values,
    rolls,
    run,
    compute: (patch: Values = {}) => part.compute({ ...values, ...patch }),
  };
}

test("fifth gear: default fighter, defense formulas and training warnings", () => {
  const { part, values, compute } = fixture();
  assert.ok(part.groups.flatMap((g) => g.fields).length <= 28);
  assert.equal(armorWeight(values), "heavy");
  assert.equal(compute().ac, 18);
  assert.equal(compute({ armor: "leather", dex: 18 }).ac, 17);
  assert.equal(compute({ armor: "scale", dex: 18 }).ac, 18);
  assert.equal(compute({ armor: "scale", dex: 8 }).ac, 15);
  assert.equal(compute({ armor: "plate", dex: 8, shieldTrained: false }).ac, 18);
  assert.match(
    String(compute({ str: 10, armorTrained: false }).armorHint),
    /隐匿劣势.*速度.*无法施法/,
  );
  const custom = { ...values, armor: "custom", customCategory: "light", customAc: 15, acBonus: 1 };
  assert.equal(armorWeight(custom), "light");
  assert.equal(compute(custom).ac, 18);
  assert.equal(compute({ armor: "none", classId: "monk", wis: 16, shield: false }).ac, 15);
  assert.equal(compute({ armor: "none", classId: "monk", wis: 16 }).ac, 14);
  assert.equal(compute({ armor: "none", classId: "barbarian", con: 18 }).ac, 18);
});

test("fifth gear: attack and damage are separate; natural 1/20 override AC; critical doubles dice only", async () => {
  const { compute, run, rolls } = fixture();
  assert.match(String(compute().mainAttack), /命中 \+5.*1d8\+3.*削弱/);
  assert.match((await run("quickAttack", [1], { targetAc: 2 })).message, /自动未命中/);
  assert.match(
    (await run("quickAttack", [1, 20], { mode: "adv", targetAc: 35 })).message,
    /自然 20，重击/,
  );
  assert.match(
    (await run("quickDamage", [11], { critical: true, bonus: 2 })).message,
    /= 16 点挥砍/,
  );
  assert.deepEqual(rolls, ["1d20", "1d20", "1d20", "2d8"]);
});

test("fifth gear: finesse, non-proficiency, exhaustion, two hands, mastery DC, extra attacks", async () => {
  const { compute, run, rolls } = fixture("2024", { dex: 18, exhaustion: 1 });
  const dagger = { weapon: "dagger", proficient: false, mastered: true };
  assert.match(
    (await run("weaponAttack", [15, 10], { targetAc: 12, mode: "dis" }, dagger)).message,
    /\+2 = 12 对 AC 12：命中.*快刃/,
  );
  assert.match((await run("weaponDamage", [3], { offhand: true }, dagger)).message, /= 3 点穿刺/);
  assert.match(
    String(compute({ mainWeapon: "staff", mainTwoHands: true }).mainAttack),
    /1d8\+3.*绊倒.*DC 13.*卸盾/,
  );
  assert.match(String(compute({ mainWeapon: "longbow", dex: 12 }).mainAttack), /敏捷不足 13/);
  assert.match(
    (await run("weaponDamage", [17], { critical: true }, { weapon: "greatsword" })).message,
    /4d6.*20 点/,
  );
  assert.deepEqual(rolls, ["1d20", "1d20", "1d4", "4d6"]);
});

test("fifth gear: unarmored monks can use Dexterity and the edition's martial arts die", () => {
  const monk = { classId: "monk", armor: "none", shield: false, dex: 18, mainWeapon: "unarmed" };
  assert.match(String(fixture("2024", monk).compute().mainAttack), /敏捷.*1d6\+4/);
  assert.match(String(fixture("2014", monk).compute().mainAttack), /敏捷.*1d4\+4/);
  assert.match(String(fixture("2024", monk).compute({ level: 17 }).mainAttack), /1d12\+4/);
  assert.match(String(fixture("2024", monk).compute({ shield: true }).mainAttack), /力量.*1\+3/);
});

test("fifth gear: custom dice obey roll limits; fixed damage uses no dice and cannot go negative", async () => {
  const { run, rolls } = fixture("2024", { str: 4 });
  const custom = {
    weapon: "custom",
    name: "霜刃",
    ability: "wis",
    damageBonus: 2,
    damageType: "寒冷",
    dice: 50,
    die: 1000,
  };
  assert.match(
    (await run("weaponDamage", [1200], { critical: true }, custom)).message,
    /霜刃.*1203 点寒冷/,
  );
  assert.match(
    (await run("weaponDamage", [], { critical: true, offhand: true }, { weapon: "unarmed" }))
      .message,
    /= 0 点钝击/,
  );
  assert.deepEqual(rolls, ["100d1000"]);
});

test("fifth gear: inventory consumption preserves row ids, other stacks, and the input snapshot", async () => {
  const arrows = { id: "one", name: "箭", quantity: 2, lb: 0.05 };
  const potion = { id: "two", name: "药剂", quantity: 1, lb: 0.5 };
  const { compute, run } = fixture("2024", {
    inventory: [arrows, potion],
    gp: 50,
    weapons: [{ weapon: "dagger" }, { weapon: "custom", lb: 2 }],
  });
  assert.equal(compute().carried, 68.6);
  assert.equal(compute({ species: "goliath" }).capacity, 510);
  assert.equal(compute({ size: "tiny" }).capacity, 127.5);
  assert.match(String(compute({ carryOverride: 60 }).loadHint), /超出/);
  assert.match(String(compute({ carryOverride: 30 }).loadHint), /推拉上限/);
  assert.match(
    String(
      compute({ inventory: Array.from({ length: 4 }, () => ({ ...potion, attuned: true })) })
        .loadHint,
    ),
    /同调 4\/3/,
  );
  await assert.rejects(run("useItem", [], { amount: 3 }, arrows), /不足/);
  const { patch } = await run("useItem", [], { amount: 2 }, arrows);
  assert.deepEqual(patch?.inventory, [{ ...arrows, quantity: 0 }, potion]);
  assert.equal(arrows.quantity, 2);
  assert.equal(compute(patch).carried, 68.5);
});

test("fifth gear: no implicit exchange, exact denomination rates and bounded change", async () => {
  const { compute, run } = fixture("2024", { pp: 1, gp: 1, sp: 2, ep: 1, cp: 5 });
  assert.equal(compute().goldValue, 11.75);
  assert.deepEqual((await run("pay", [], { coin: "sp" })).patch, { sp: 1 });
  await assert.rejects(run("pay", [], { amount: 2 }), /面额不足/);
  await assert.rejects(run("pay", [], { amount: 12, exchange: true }), /总值不足/);
  assert.equal(
    compute((await run("pay", [], { amount: 2, exchange: true })).patch).goldValue,
    9.75,
  );
  const max = fixture("2024", { pp: 1_000_000, gp: 1_000_000, ep: 1_000_000, sp: 1_000_000 });
  const change = (await max.run("pay", [], { coin: "cp", exchange: true })).patch!;
  assert.equal(max.compute(change).goldValue, 11_599_999.99);
  assert.ok(Object.values(change).every((value) => Number(value) <= 1_000_000));
});

test("fifth gear: 2014 armor, dwarf, mastery exclusion, old dice, size and exhaustion rules", async () => {
  const { part, compute, run, rolls } = fixture("2014", {
    str: 10,
    exhaustion: 3,
    shieldTrained: false,
    species: "dwarf",
    size: "small",
  });
  assert.equal(compute().ac, 18);
  assert.match(String(compute().armorHint), /未受训/);
  assert.doesNotMatch(String(compute().armorHint), /速度/);
  assert.match(String(compute({ species: "human" }).armorHint), /速度/);
  assert.doesNotMatch(JSON.stringify(part.groups), /mastered|精通|火枪|手枪/i);
  assert.match(String(compute({ mainWeapon: "longbow" }).mainAttack), /命中 \+4.*小型.*力竭/);
  assert.match(String(compute({ mainWeapon: "lance" }).mainAttack), /1d12.*5 尺/);
  assert.match(String(compute({ mainWeapon: "trident", mainTwoHands: true }).mainAttack), /1d8/);
  await assert.rejects(run("weaponDamage", [], {}, { weapon: "net" }), /不造成伤害/);
  assert.deepEqual(rolls, []);
});

test("fifth gear: 2014 attacks spend inspiration once and cancel disadvantage", async () => {
  const { run, rolls } = fixture("2014", { inspiration: true });
  const attack = await run("quickAttack", [13, 14], { useInspiration: true });
  assert.deepEqual(attack.patch, { inspiration: false });
  assert.match(attack.message, /消耗灵感.*优势.*19/);
  const cancelled = await run(
    "weaponAttack",
    [7],
    { useInspiration: true, mode: "dis" },
    { weapon: "dagger" },
  );
  assert.doesNotMatch(cancelled.message, /取|劣势/);
  assert.equal(rolls.length, 3);
  await assert.rejects(
    fixture("2014").run("quickAttack", [], { useInspiration: true }),
    /没有可用/,
  );
});

test("fifth gear: each preset computes bounded, single-line summaries under extreme inputs", () => {
  for (const edition of ["2024", "2014"] as const) {
    const { part, compute } = fixture(edition, {
      level: 20,
      str: 1,
      dex: 1,
      mainTwoHands: true,
      mainMagic: -10,
      exhaustion: 6,
      size: "tiny",
    });
    const field = part.groups.flatMap((g) => g.fields).find((f) => f.id === "mainWeapon");
    assert.ok(field?.type === "choice");
    for (const { value } of field.options) {
      const computed = compute({ mainWeapon: value });
      assert.ok(Number.isFinite(computed.carried));
      assert.ok(typeof computed.mainAttack === "string" && computed.mainAttack.length <= 200);
      assert.doesNotMatch(computed.mainAttack, /NaN|undefined|[\r\n]/);
    }
  }
});
