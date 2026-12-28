import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { advance, begin, type Fighter } from "../battle.js";
import { parseCommand } from "../encounter-api.js";
import { applyRuling, matchesPatch } from "../rulings.js";
import type { Turn } from "../turn.js";
import { health } from "../vitality.js";

function paused(edition: "2014" | "2024" = "2024"): Turn {
  const fighters: Fighter[] = ["甲", "乙", "丙"].map((id, x) => ({
    id,
    name: id,
    faction: id,
    x,
    y: 0,
    npc: !!x,
    hp: 10,
    dead: false,
    disabled: false,
    speed: 30,
    initiative: 0,
    bonus: 0,
    surprised: false,
  }));
  const b = begin(fighters, edition, "manual", () => 10);
  b.paused = true;
  const cards = new Map<string, ModuleSheet>();
  for (const { id } of fighters) {
    cards.set(id, {
      id,
      name: id,
      ownerId: id,
      module: "dnd5e",
      kind: `adventurer${edition}`,
      version: 2,
      createdAt: new Date(),
      updatedAt: new Date(),
      computed: {},
      values: {
        level: 1,
        con: 10,
        classId: "fighter",
        tempHp: 4,
        damage: 0,
        exhaustion: 0,
        conditions: [],
        deathFailures: 0,
        deathSuccesses: 0,
        concentration: "守护",
        spentAction: true,
        spentBonus: true,
        spentReaction: true,
      },
    });
  }
  return {
    b,
    actor: b.fighters[0],
    card: cards.get(b.current)!,
    cards,
    visible: new Set(cards.keys()),
    patch: (sheet, values) => Object.assign(sheet.values, values),
    roll: () => assert.fail("A ruling cannot roll dice"),
  };
}

test("Changing initiative cannot repeat or skip turns; ties preserve prior order", () => {
  const t = paused();
  const { b, cards } = t;
  const last = b.fighters[2];
  applyRuling({ ...t, actor: last, card: cards.get(last.id)! }, { kind: "initiative", value: 999 });
  assert.equal(b.current, "甲");
  b.paused = false;
  for (const [round, id] of [
    [1, "乙"],
    [1, "丙"],
    [2, "丙"],
    [2, "甲"],
    [2, "乙"],
  ]) {
    advance(b);
    assert.deepEqual([b.round, b.current], [round, id]);
  }
  assert.equal(cards.get(last.id)!.values.initiativeRoll, 999);
});

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: final HP respects exhaustion, concentration and death saves, not damage mitigation`, () => {
    const t = paused(edition);
    const v = t.card.values;
    v.exhaustion = 4;
    const max = edition === "2014" ? 5 : 10;
    assert.throws(() => applyRuling(t, { kind: "hp", value: max + 1 }), /上限/);
    applyRuling(t, { kind: "hp", value: 0 });
    assert.equal(v.damage, max);
    assert.equal(v.tempHp, 4);
    assert.equal(v.concentration, "");
    assert.equal(health(v, edition).dead, false);
    Object.assign(v, { deathSuccesses: 1, deathFailures: 2, stable: true, knockedOut: true });
    applyRuling(t, { kind: "hp", value: 1 });
    assert.deepEqual(
      [v.deathSuccesses, v.deathFailures, v.stable, v.knockedOut],
      [0, 0, false, false],
    );
    assert.equal(health(v, edition).hp, 1);
    v.diesAtZero = true;
    applyRuling(t, { kind: "hp", value: 0 });
    assert.equal(v.dead, true);
    assert.throws(() => applyRuling(t, { kind: "hp", value: 1 }), /复活/);
    assert.deepEqual([v.spentAction, v.spentBonus, v.spentReaction], [true, true, true]);
  });
}

test("Incapacitation ends only the target's concentration, keeping independent effects", () => {
  const t = paused();
  const effect = {
    name: "守护",
    kind: "custom" as const,
    target: "丙",
    concentration: true,
    expires: 2,
    dc: 11,
  };
  t.b.effects = [
    { ...effect, caster: "甲" },
    { ...effect, caster: "乙" },
  ];
  applyRuling(t, { kind: "addCondition", condition: "prone" });
  assert.equal(t.b.effects.length, 2);
  applyRuling(t, { kind: "addCondition", condition: "stunned" });
  assert.deepEqual(t.b.effects, [{ ...effect, caster: "乙" }]);
  assert.equal(t.card.values.concentration, "");
  assert.equal(t.cards.get("乙")!.values.concentration, "守护");
  assert.deepEqual(
    t.b.log.filter((s) => s.includes("震慑")),
    [],
  );
});

test("Reject a full condition list, no-ops and unpaused rulings without mutations", () => {
  const t = paused();
  t.card.values.conditions = Array.from({ length: 40 }, () => ({
    id: crypto.randomUUID(),
    kind: "prone",
    notes: "",
  }));
  const snapshot = structuredClone(t.card.values);
  assert.throws(() => applyRuling(t, { kind: "addCondition", condition: "stunned" }), /已满/);
  assert.throws(() => applyRuling(t, { kind: "tempHp", value: 4 }), /没有变化/);
  t.b.paused = false;
  assert.throws(() => applyRuling(t, { kind: "tempHp", value: 5 }), /暂停/);
  assert.deepEqual(t.card.values, snapshot);
});

test("Recovery compares the exact condition rows and scalar changes", () => {
  const row = { id: crypto.randomUUID(), kind: "prone", notes: "一" };
  const patch = { conditions: [row], concentration: "" };
  assert.ok(matchesPatch(structuredClone(patch), patch));
  for (const diff of [{ id: crypto.randomUUID() }, { kind: "stunned" }, { notes: "二" }])
    assert.ok(!matchesPatch({ ...patch, conditions: [{ ...row, ...diff }] }, patch));
  assert.ok(!matchesPatch({ ...patch, concentration: "守护" }, patch));
  assert.ok(!matchesPatch({ ...patch, conditions: [] }, patch));
});

test("Rule commands require a bounded single change; never accept arbitrary sheet patches", () => {
  const cmd = {
    op: "rule",
    target: crypto.randomUUID(),
    cardVersion: 1,
    version: 1,
    reason: "核对",
  };
  for (const change of [
    { kind: "initiative", value: -1000 },
    { kind: "hp", value: -1 },
    { kind: "tempHp", value: 1.5 },
    { kind: "faction", value: " " },
    { kind: "addCondition", condition: "dead" },
    { kind: "removeCondition", rowId: "prone" },
    { kind: "hp", value: 2, patch: { spentAction: false } },
  ])
    assert.throws(() => parseCommand({ ...cmd, change }));
});
