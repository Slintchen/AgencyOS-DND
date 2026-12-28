import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { advance, begin, type Fighter } from "../battle.js";
import { parseCommand } from "../encounter-api.js";
import { applyRuling, matchesPatch } from "../rulings.js";
import { reinforce, resumeSuccessor, withdraw } from "../roster.js";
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

test("Reinforcements join the next stable order without stealing turns or refreshing actions", () => {
  const t = paused("2014");
  const { b } = t;
  const extra = { ...b.fighters[1], id: "丁", x: 8, initiative: 100 };
  reinforce(b, extra);
  assert.equal(b.fighters.at(-1)?.firstRound, 2);
  assert.throws(() => reinforce(b, extra), /已经参战/);
  assert.equal(t.card.values.spentAction, true);
  for (const id of ["乙", "丙", "丁"]) {
    advance(b);
    assert.equal(b.current, id);
  }
  assert.equal(b.round, 2);
});

test("Paused withdrawals select one successor; defer the next round until resume", () => {
  const t = paused();
  const { b } = t;
  advance(b);
  const leave = () => withdraw({ ...t, actor: b.fighters.find((f) => f.id === b.current)! });
  leave();
  assert.equal(b.current, "丙");
  assert.equal(b.pendingTurn, "next");
  leave();
  assert.equal(b.pendingTurn, "round");
  assert.equal(b.round, 1);
  assert.throws(leave, /最后一名玩家/);
  reinforce(b, { ...t.actor, id: "丁", npc: true, x: 4, faction: "敌", initiative: 50 });
  assert.ok(resumeSuccessor(b));
  assert.equal(b.current, "丁");
  assert.equal(resumeSuccessor(b), false);
  assert.equal(b.round, 2);
});

test("Withdrawal prunes only related effects and flags and respects independent concentration edits", () => {
  const t = paused();
  const { b, cards } = t;
  const effect = { name: "守护", kind: "bless" as const, concentration: true, expires: 10, dc: 12 };
  b.effects = [
    { ...effect, caster: "甲", target: "乙" }, { ...effect, caster: "甲", target: "丙" },
    { ...effect, caster: "乙", target: "甲" }, { ...effect, caster: "丙", target: "乙" },
  ];
  b.talents = { 甲: { attacked: true }, 乙: { extra: 2 } };
  b.spentSpell = "slot";
  cards.get("丙")!.values.concentration = "另一法术";
  withdraw({ ...t, actor: b.fighters[1] });
  assert.equal(b.current, "甲");
  assert.equal(b.spentSpell, "slot");
  assert.deepEqual(b.talents, { 甲: { attacked: true } });
  assert.deepEqual(b.effects, [{ ...effect, caster: "甲", target: "丙" }]);
  assert.deepEqual([...cards.values()].map((c) => c.values.concentration), ["守护", "", "另一法术"]);
});

test("Roster changes require pause, valid placement, a living entrant and a free roster slot", () => {
  const { b, actor } = paused();
  const extra = { ...actor, id: "援军", x: 42 };
  assert.throws(() => reinforce(b, { ...extra, dead: true }), /生命/);
  assert.throws(() => reinforce(b, { ...extra, x: 1 }), /占用/);
  b.paused = false;
  assert.throws(() => reinforce(b, extra), /暂停/);
  b.paused = true;
  for (let x = 3; x < 40; x++) reinforce(b, { ...extra, id: String(x), x });
  assert.throws(() => reinforce(b, extra), /40/);
});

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
