import assert from "node:assert/strict";
import test from "node:test";
import type { SheetActionCall } from "@agencyos/module-sdk";
import { defaults, type Edition, type Values } from "../core.js";
import { magic, restoreMagic } from "../magic.js";

function character(changes: Values = {}, edition: Edition = "2024") {
  const part = magic(edition);
  const v: Record<string, unknown> = {
    ...defaults(part),
    classId: "wizard",
    level: 1,
    int: 16,
    wis: 14,
    cha: 12,
    con: 12,
    ...changes,
  };
  const rolls: string[] = [];
  const computed = { incapacitated: false };
  async function act(
    action: string,
    params: Values = {},
    item: Values | null = null,
    dice: number[] = [],
  ) {
    return part.run!({
      action,
      params,
      sheet: { values: v, computed },
      item,
      roll: async (expression: string) => {
        rolls.push(expression);
        const total = dice.shift();
        assert.notEqual(total, undefined, `unexpected roll ${expression}`);
        return { total };
      },
    } as unknown as SheetActionCall);
  }
  async function sample(name: string): Promise<Record<string, unknown>> {
    const { patch } = await act("addSpell", { sample: name });
    const list = patch!.spells as Record<string, unknown>[];
    return list.at(-1)!;
  }
  return { part, v, rolls, computed, act, sample, stats: () => part.compute(v) };
}

test("2024: caster type, ability, prepared count and 1–20 spell slot progression", () => {
  const { stats, v, part } = character();
  assert.equal(part.groups.flatMap((g) => g.fields).length <= 30, true);
  assert.deepEqual(stats(), {
    spellAttack: 5,
    spellDC: 13,
    spellProfile: "智力 · 职业戏法 0/3 · 已准备 0/4（不含额外法术）",
    slotSummary: "1环 2/2",
  });
  for (const classId of ["paladin", "ranger"]) {
    v.classId = classId;
    assert.equal(stats().slotSummary, "1环 2/2");
    assert.equal(stats().spellAttack, classId === "ranger" ? 4 : 3);
  }
  v.level = 20;
  assert.match(String(stats().slotSummary), /5环 2\/2$/);
  for (const classId of ["bard", "cleric", "druid", "sorcerer", "wizard"]) {
    v.classId = classId;
    assert.match(
      String(stats().slotSummary),
      /5环 3\/3 · 6环 2\/2 · 7环 2\/2 · 8环 1\/1 · 9环 1\/1$/,
    );
    assert.match(
      String(stats().spellProfile),
      classId === "wizard" ? /已准备 0\/25/ : /已准备 0\/22/,
    );
  }
  v.classId = "fighter";
  assert.equal(stats().slotSummary, "无法术位");
  Object.assign(v, { casterLevel: 3, pactLevel: 2, spellAbility: "int" });
  assert.equal(stats().slotSummary, "1环 4/4 · 2环 2/2 · 契约 1环 2/2");
  assert.equal(stats().spellDC, 17);
});

test("2024: every example creates a complete SDK row without overwriting previous spells", async () => {
  const { part, v, sample, act } = character();
  const spells = part.groups.flatMap((g) => g.fields).find((f) => f.id === "spells");
  const sampleField = part.actions.find((a) => a.id === "addSpell")!.params![0];
  assert.ok(spells?.type === "list" && sampleField.type === "choice");
  const list = [await sample("bless")];
  v.spells = list;
  for (const { value } of sampleField.options) {
    const { patch } = await act("addSpell", { sample: value });
    const next = patch!.spells as Values[];
    assert.equal(next[0], list[0]);
    assert.deepEqual(Object.keys(next[1]).sort(), spells.item.map((c) => c.id).sort());
    for (const col of spells.item)
      if (col.type === "choice") assert.ok(col.options.some((o) => o.value === next[1][col.id]));
  }
  assert.equal(list.length, 1);
  v.spells = Array(spells.maxItems!).fill(list[0]);
  await assert.rejects(sample("shield"), /已满/);
});

test("2024: cantrip scales by character level; critical doubles dice, not modifiers; misses skip damage", async () => {
  const { act, sample, rolls } = character({ level: 11, exhaustion: 1 });
  const bolt = { ...(await sample("fireBolt")), addMod: true };
  const hit = await act("castSpell", { mode: "adv", ac: 25 }, bolt, [9, 20, 33]);
  assert.deepEqual(rolls, ["1d20", "1d20", "6d10"]);
  assert.match(hit.message, /重击.*\+3 = 36/);
  assert.equal(hit.patch, undefined);
  const miss = await act("castSpell", { ac: 16 }, bolt, [10]);
  assert.match(miss.message, /\+5 = 15.*未命中/);
  assert.equal(rolls.length, 4);
  await assert.rejects(act("castSpell", { slot: 1 }, bolt), /普通法术位/);
});

test("2024: reject unavailable slots before rolling; apply save DC and upcast effects once", async () => {
  const { act, sample, v, rolls } = character({
    level: 7,
    slotUsed3: 3,
    spellDCAdjustment: 1,
    exhaustion: 1,
  });
  const spell = await sample("fireball");
  await assert.rejects(act("castSpell", { slot: 2 }, spell), /不能低于/);
  await assert.rejects(act("castSpell", {}, spell), /不可用/);
  await assert.rejects(act("castSpell", { slot: 5 }, spell), /不可用/);
  await assert.rejects(act("castSpell", { method: "free" }, spell), /特性或物品/);
  const { message, patch } = await act("castSpell", { slot: 4 }, spell, [29]);
  assert.deepEqual(patch, { slotUsed4: 1 });
  assert.equal(v.slotUsed4, 0);
  assert.match(message, /敏捷豁免 DC 15.*伤害参考/);
  assert.deepEqual(rolls, ["9d6"]);
  const heal = await act(
    "castSpell",
    { slot: 2 },
    { ...(await sample("cureWounds")), ability: "wis" },
    [20],
  );
  assert.match(heal.message, /治疗参考 4d8.*\+2 = 22/);
});

test("2024: wizard ritual exception, new concentration, incapacity and manual release", async () => {
  const { act, v, sample, computed } = character({ concentration: "祝福术" });
  const detect = { ...(await sample("detectMagic")), prepared: false };
  await assert.rejects(act("castSpell", {}, detect), /尚未准备/);
  const ritual = await act("castSpell", { method: "ritual" }, detect);
  assert.deepEqual(ritual.patch, { concentration: "侦测魔法" });
  assert.match(ritual.message, /替换「祝福术」/);
  v.classId = "cleric";
  await assert.rejects(act("castSpell", { method: "ritual" }, detect), /尚未准备/);
  const grant = { ...detect, source: "granted", prepared: true };
  assert.deepEqual((await act("castSpell", { method: "free" }, grant)).patch, ritual.patch);
  computed.incapacitated = true;
  await assert.rejects(act("castSpell", {}, grant), /失能/);
  assert.deepEqual((await act("endConcentration")).patch, { concentration: "" });
});

test("2024: concentration uses CON save proficiency, extra save bonus and exhaustion exactly once", async () => {
  const { act, v } = character({
    classId: "sorcerer",
    concentration: "祝福术",
    saveAdjustment: 2,
    exhaustion: 1,
  });
  assert.equal((await act("concentrationSave", { dc: 10 }, null, [7])).patch, undefined);
  assert.deepEqual((await act("concentrationSave", { dc: 10 }, null, [6])).patch, {
    concentration: "",
  });
  v.concentration = "";
  await assert.rejects(act("concentrationSave", { dc: 10 }), /没有专注/);
});

test("2024: pact slots scale to 5, mystic arcana track each rank separately; only pact slots return on short rest", async () => {
  const { act, sample, v, stats } = character({
    classId: "warlock",
    level: 11,
    pactUsed: 2,
    concentration: "祝福术",
  });
  assert.equal(stats().slotSummary, "契约 5环 1/3 · 秘奥 6环 1/1");
  const spell = await sample("guidingBolt");
  const hit = await act("castSpell", {}, spell, [13, 25]);
  assert.match(hit.message, /契约 5 环.*8d6/);
  assert.deepEqual(hit.patch, { pactUsed: 3 });
  Object.assign(v, hit.patch);
  await assert.rejects(act("castSpell", {}, spell), /契约位/);
  const high = { ...(await sample("shield")), source: "arcanum", level: 6 };
  await assert.rejects(act("castSpell", {}, { ...high, level: 7 }), /秘奥/);
  Object.assign(v, (await act("castSpell", {}, high)).patch, restoreMagic(v, "short", "2024"));
  assert.equal(v.pactUsed, 0);
  assert.equal(v.concentration, "祝福术");
  await assert.rejects(act("castSpell", {}, high), /秘奥/);
  Object.assign(v, restoreMagic(v, "long", "2024"));
  assert.equal(v.arcanumUsed6, false);
  assert.equal(v.concentration, "");
});

test("2024: magical cunning and arcane recovery are limited and refreshed separately from short-rest slots", async () => {
  const { act, v } = character({ level: 5, slotUsed1: 2, slotUsed2: 1 });
  await assert.rejects(act("arcaneRecovery", { rank1: 2, rank2: 1 }), /合计不超过/);
  await assert.rejects(act("arcaneRecovery", { rank2: 2 }), /已用/);
  Object.assign(
    v,
    (await act("arcaneRecovery", { rank1: 1, rank2: 1 })).patch,
    restoreMagic(v, "short", "2024"),
  );
  assert.equal(v.slotUsed1, 1);
  assert.equal(v.slotUsed2, 0);
  await assert.rejects(act("arcaneRecovery", { rank1: 1 }), /剩余次数/);
  Object.assign(v, { classId: "warlock", level: 11, pactUsed: 3 });
  Object.assign(v, (await act("magicalCunning")).patch);
  assert.equal(v.pactUsed, 1);
  await assert.rejects(act("magicalCunning"), /秘法机巧/);
  Object.assign(v, restoreMagic(v, "long", "2024"), { level: 20, pactUsed: 4 });
  assert.equal(v.slotUsed1, 0);
  assert.equal(v.arcaneRecoveryUsed, false);
  assert.equal((await act("magicalCunning")).patch?.pactUsed, 0);
});

test("2014: half casters start at level 2; known spells differ from preparation by ability", () => {
  const { stats, v } = character({ classId: "ranger" }, "2014");
  assert.equal(stats().slotSummary, "无法术位");
  assert.match(String(stats().spellProfile), /已知 0\/0/);
  v.classId = "paladin";
  assert.equal(stats().slotSummary, "无法术位");
  v.level = 2;
  assert.equal(stats().slotSummary, "1环 2/2");
  assert.match(String(stats().spellProfile), /已准备 0\/2/);
  v.level = 5;
  for (const [classId, count] of [
    ["wizard", 8],
    ["cleric", 7],
    ["druid", 7],
    ["paladin", 3],
    ["bard", 8],
    ["ranger", 4],
    ["sorcerer", 6],
    ["warlock", 6],
  ] as const) {
    v.classId = classId;
    assert.ok(String(stats().spellProfile).includes(`0/${count}（`));
  }
});

test("2014: healing dice, ritual permission and level 20 pact recovery", async () => {
  const { act, sample, v } = character({ classId: "ranger", level: 5 }, "2014");
  const heal = await act("castSpell", { slot: 2 }, await sample("healingWord"), [5]);
  assert.match(heal.message, /2d4.*\+2 = 7/);
  const detect = await sample("detectMagic");
  await assert.rejects(act("castSpell", { method: "ritual" }, detect), /仪式施法/);
  v.classId = "bard";
  assert.deepEqual((await act("castSpell", { method: "ritual" }, detect)).patch, {
    concentration: "侦测魔法",
  });
  Object.assign(v, { classId: "warlock", level: 19, pactUsed: 4 });
  await assert.rejects(act("magicalCunning"), /至少 20 级/);
  v.level = 20;
  assert.equal((await act("magicalCunning")).patch?.pactUsed, 0);
});

test("2014: inspiration on spell attack / CON save; exhaustion does not subtract the 2024 penalty", async () => {
  const { act, v, sample, rolls } = character({ exhaustion: 3, concentration: "祝福术" }, "2014");
  const spell = await sample("guidingBolt");
  await assert.rejects(act("castSpell", { useInspiration: true }, spell), /灵感/);
  v.inspiration = true;
  const result = await act("castSpell", { useInspiration: true }, spell, [3, 11, 15]);
  assert.match(result.message, /消耗灵感.*优势.*\+5 = 16/);
  assert.deepEqual(result.patch, { slotUsed1: 1, inspiration: false });
  const failure = await act(
    "concentrationSave",
    { useInspiration: true, mode: "dis", dc: 35 },
    null,
    [20],
  );
  assert.deepEqual(failure.patch, { concentration: "", inspiration: false });
  assert.deepEqual(rolls, ["1d20", "1d20", "4d6", "1d20"]);
});

test("custom spells: mixed pools are explicit, high-rank critical stays below SDK dice limits", async () => {
  const { act, sample, rolls, v, stats } = character({
    classId: "fighter",
    level: 20,
    pactLevel: 20,
    casterLevel: 20,
  });
  assert.ok(String(stats().slotSummary).length < 300);
  const spell = { ...(await sample("guidingBolt")), dice: 20, growth: 3, concentration: true };
  await assert.rejects(act("castSpell", {}, spell), /施法属性/);
  v.spellAbility = "int";
  assert.deepEqual((await act("castSpell", { slot: 9 }, spell, [20, 270])).patch, {
    slotUsed9: 1,
    concentration: "曳光弹",
  });
  assert.deepEqual((await act("castSpell", { method: "pact" }, spell, [1])).patch, {
    pactUsed: 1,
    concentration: "曳光弹",
  });
  assert.deepEqual(rolls, ["1d20", "88d6", "1d20"]);
});
