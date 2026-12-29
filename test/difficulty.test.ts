import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Battle } from "../battle.js";
import { difficultyCommand, difficultySchema, difficultyView, settleXp } from "../difficulty.js";

function encounter(edition: Battle["edition"], levels: number[], foes: string[]) {
  const b: Battle = {
    edition, mode: "manual", round: 3, current: "", reason: "主持手动离开战斗轮", log: [], fighters: [],
  };
  const cards = new Map<string, ModuleSheet>();
  for (const [x, value] of [...levels, ...foes].entries()) {
    const npc = typeof value === "string";
    const id = randomUUID();
    const name = `${npc ? "守卫" : "冒险者"}${x}`;
    b.fighters.push({
      id, name, npc, faction: npc ? "守军" : "探险队", x, y: 0, surprised: false,
      initiative: 1, bonus: 0, hp: npc ? 0 : 8, dead: npc, disabled: npc, speed: 30,
    });
    cards.set(id, {
      id, name, module: "dnd5e", kind: `adventurer${edition}`, ownerId: randomUUID(), version: 3,
      values: npc ? { monsterCr: value, xp: 91000, level: 1 } : { level: value, xp: 2000 },
      computed: {}, createdAt: new Date(), updatedAt: new Date(),
    });
  }
  const view = () => difficultySchema.parse(difficultyView(b, cards));
  const cmd = difficultyCommand.parse({
    op: "settleXp", version: 11, estimateKey: view().estimateKey,
    outcome: "retreat", totalXp: 101, note: "  赶走守卫  ", confirm: true,
  });
  return { b, cards, view, cmd };
}

test("same party and creatures: 2014 lower thresholds and 2024 upper budgets never mix", () => {
  const old = encounter("2014", [1, 1, 1, 1], ["1/2", "1/2"]).view();
  assert.deepEqual(old.thresholds.map((t) => t.xp), [100, 200, 300, 400]);
  assert.deepEqual([old.baseXp, old.multiplier, old.adjustedXp, old.rating], [200, 1.5, 300, "困难"]);
  const modern = encounter("2024", [1, 1, 1, 1], ["1/2", "1/2"]).view();
  assert.deepEqual(modern.thresholds.map((t) => t.xp), [200, 300, 400]);
  assert.deepEqual([modern.baseXp, modern.multiplier, modern.adjustedXp, modern.rating], [200, 1, 200, "低"]);
  assert.equal(encounter("2024", [1, 1, 1, 1], ["1", "1/8"]).view().rating, "中");
  assert.equal(encounter("2024", [1, 1, 1, 1], ["1", "1"]).view().rating, "高");
  assert.equal(encounter("2024", [1, 1, 1, 1], ["2"]).view().rating, "超出高难预算");
});

test("only 2014 shifts groups and outlying party sizes; preserves half XP for estimates", () => {
  for (const [size, count, factor] of [
    [1, 1, 1.5], [2, 15, 5], [3, 1, 1], [3, 3, 2], [4, 6, 2], [5, 7, 2.5],
    [5, 10, 2.5], [5, 11, 3], [5, 14, 3], [5, 15, 4], [6, 1, 0.5], [7, 2, 1],
  ]) {
    const players = Array(size).fill(1);
    const enemies = Array(count).fill("1/8");
    assert.equal(encounter("2014", players, enemies).view().adjustedXp, 25 * count * factor);
    assert.equal(encounter("2024", players, enemies).view().adjustedXp, 25 * count);
  }
});

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: total levels, exact CR, no allied awards or sheet XP`, () => {
    const { b, cards, view } = encounter(edition, [1, 5, 20], ["0", "1/8", "1/4", " 1/2 ", "30", "20"]);
    cards.get(b.fighters[1].id)!.values.multiclass = [{ classId: "wizard", level: 2 }];
    b.fighters.at(-1)!.faction = "探险队";
    const v = view();
    assert.deepEqual(v.thresholds.map((t) => t.xp),
      edition === "2014" ? [3075, 6250, 9325, 13900] : [6950, 14025, 23200]);
    assert.equal(v.baseXp, 155185);
    assert.equal(v.enemies, 5);
    assert.equal(v.partySize, 3);
    assert.match(v.warnings.join(""), /CR 0/);
    assert.match(v.warnings.join(""), /同阵营/);
  });

  test(`${edition}: malformed CR, missing levels and split sides require review, manual zero allowed`, () => {
    const { b, cards, view } = encounter(edition, [1, 2], ["1", "1/0", "1+2", "", "31", "1d6", "1e0"]);
    assert.equal(view().baseXp, 200);
    assert.equal(view().rating, "待主持核对");
    b.fighters[0].faction = "守军";
    delete cards.get(b.fighters[1].id)!.values.level;
    const v = view();
    assert.match(v.warnings.join(""), /不同阵营/);
    assert.match(v.warnings.join(""), /总等级无效/);
    assert.equal(v.baseXp, 0);
    const cmd = difficultyCommand.parse({
      op: "settleXp", version: 2, estimateKey: v.estimateKey,
      outcome: "defeat", totalXp: 0, note: "未达成目标", confirm: true,
    });
    settleXp(b, cards, cmd, "host");
    assert.equal(view().ledger[0].totalXp, 0);
  });

  test(`${edition}: confirm once, distribute explicit XP on the private ledger without touching sheets`, () => {
    const { b, cards, view, cmd } = encounter(edition, [3, 2, 1], ["1", "1"]);
    const before = structuredClone(cards);
    assert.equal(view().canSettle, true);
    settleXp(b, cards, cmd, "host");
    const v = view();
    assert.equal(v.canSettle, false);
    assert.equal(v.settled, true);
    const [entry] = v.ledger;
    assert.deepEqual(entry, {
      version: 12, hostId: "host", at: entry.at, round: 3, edition, outcome: "retreat", note: "赶走守卫",
      baseXp: 400, totalXp: 101, partySize: 3, perCharacter: 33, remainder: 2,
      recipients: b.fighters.slice(0, 3).map((f) => f.id),
    });
    assert.throws(() => settleXp(b, cards, { ...cmd, version: 12 }, "other"), /已经确认/);
    assert.equal(view().ledger.length, 1);
    assert.deepEqual(b.log, []);
    assert.deepEqual(cards, before);
  });

  test(`${edition}: block missing and wrong-edition cards, duplicates, unstarted, active and stale`, () => {
    const { b, cards, cmd, view } = encounter(edition, [3], ["2"]);
    const pc = b.fighters[0];
    const npc = cards.get(b.fighters[1].id)!;
    const reject = () => {
      assert.throws(() => settleXp(b, cards, cmd, "host"));
      assert.equal(b.xpLedger, undefined);
    };
    b.round = 0;
    reject();
    b.round = 3;
    b.current = pc.id;
    reject();
    b.current = "";
    b.fighters.push(pc);
    assert.equal(view().canSettle, false);
    reject();
    b.fighters.pop();
    cards.delete(npc.id);
    reject();
    cards.set(npc.id, { ...npc, kind: edition === "2014" ? "adventurer2024" : "adventurer2014" });
    assert.equal(view().baseXp, 0);
    assert.equal(view().canSettle, false);
    reject();
    cards.set(npc.id, { ...npc, version: npc.version + 1 });
    reject();
    cards.set(npc.id, npc);
    npc.values.monsterCr = "3";
    reject();
    b.fighters.shift();
    assert.equal(view().canSettle, false);
    reject();
  });
}

test("request requires an explicit integer award, outcome, acknowledgement and exact preview", () => {
  const { cmd } = encounter("2024", [2], ["1"]);
  for (const invalid of [
    { totalXp: -1 }, { totalXp: 0.5 }, { totalXp: undefined }, { totalXp: 100000000 },
    { confirm: false }, { confirm: undefined }, { outcome: "win" }, { note: "  " },
    { estimateKey: undefined }, { recipients: [] }, { baseXp: 1 }, { edition: "2014" },
  ]) assert.equal(difficultyCommand.safeParse({ ...cmd, ...invalid }).success, false);
});

test("ledger carries only this edition, newest first, capped at 120 entries", () => {
  const { b, cards, cmd, view } = encounter("2024", [5], ["3"]);
  settleXp(b, cards, cmd, "host");
  const [entry] = view().ledger;
  const next = encounter("2024", [4], ["1"]);
  next.b.xpLedger = [{ ...entry, edition: "2014" }, ...Array(120).fill(entry)];
  assert.equal(next.view().ledger.length, 120);
  settleXp(next.b, next.cards, { ...next.cmd, version: 33 }, "host");
  const { ledger } = next.view();
  assert.equal(ledger.length, 120);
  assert.equal(ledger[0].version, 34);
  assert.equal(ledger[1].version, 12);
  assert.ok(ledger.every((row) => row.edition === "2024"));
});
