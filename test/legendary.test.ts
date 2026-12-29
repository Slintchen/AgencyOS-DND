import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { advance, begin, type Fighter } from "../battle.js";
import {
  legendaryCommand, legendaryOptions, legendaryView, useLegendary, type LegendaryCommand,
} from "../legendary.js";
import { reinforce, withdraw } from "../roster.js";
import type { Turn } from "../turn.js";

function scene(dice: number[] = [], edition: "2014" | "2024" = "2024") {
  const fighters: Fighter[] = ["斥候", "法师", "卫士", "守卫", "领主"].map((name, x) => ({
    id: randomUUID(), name, faction: x < 3 ? "冒险者" : "怪物", npc: x >= 3, x, y: 0,
    hp: 10, dead: false, disabled: false, speed: 30, initiative: 0, bonus: 0, surprised: false,
  }));
  const b = begin(fighters, edition, "manual", () => 10);
  const [target, , , guard, actor] = b.fighters;
  const cards = new Map<string, ModuleSheet>();
  for (const { id, npc, name } of fighters) {
    cards.set(id, {
      id, name, ownerId: id, module: "dnd5e", kind: `adventurer${edition}`,
      version: npc ? 4 : 2, createdAt: new Date(), updatedAt: new Date(), computed: {},
      values: {
        classId: "fighter", level: 1, str: 10, dex: 14, con: 10, int: 10, wis: 10, cha: 10,
        damage: 0, tempHp: 0, exhaustion: 0, conditions: [], deathFailures: 0, deathSuccesses: 0,
        monsterNpc: npc, monsterLegendary: actor.id === id, monsterLair: actor.id === id,
      },
    });
  }
  const card = cards.get(actor.id)!;
  const other = cards.get(target.id)!;
  const rolls: string[] = [];
  const patches: string[] = [];
  const t: Turn = {
    b, actor, card, cards, visible: new Set(cards.keys()),
    patch(sheet, patch) {
      patches.push(sheet.id);
      Object.assign(sheet.values, patch);
    },
    roll(expression, purpose) {
      rolls.push(expression);
      return dice.shift() ?? assert.fail(`Unexpected roll: ${expression} ${purpose}`);
    },
  };
  const preview = () => legendaryOptions(t.b, cards, t.visible);
  const cmd: LegendaryCommand = {
    op: "legendary", version: 1, source: actor.id, sourceVersion: card.version,
    ability: "bolt", target: target.id, cardVersion: other.version,
  };
  const use = (ability: LegendaryCommand["ability"] = "bolt") => useLegendary(t, { ...cmd, ability });
  return { t, b, actor, card, target, other, guard, preview, cmd, use, rolls, patches };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: explicit off-turn options, separate saves, HP and action economy`, () => {
    const { b, actor, card, target, other, preview, use, rolls, patches } = scene([11, 9, 1, 3], edition);
    target.x = actor.x + 6;
    target.y = 6;
    other.values.tempHp = 2;
    card.values.spentAction = true;
    const before = structuredClone(b);
    const [bolt, rift] = legendaryView.parse(preview());
    assert.deepEqual(b, before);
    assert.deepEqual(rolls, []);
    assert.deepEqual([bolt.range, rift.range, bolt.remaining, rift.remaining], [30, 60, 2, 1]);
    assert.deepEqual(bolt.targets[0], { id: target.id, feet: 30, cardVersion: other.version });
    use();
    assert.equal(target.hp, 8);
    assert.equal(other.values.tempHp, 0);
    assert.match(b.log.join("\n"), /敏捷豁免 13 对 DC 13，成功/);
    assert.match(b.log.at(-1)!, /传奇·雷击：闪电伤害 4 点/);
    target.x = actor.x + 12;
    use("rift");
    assert.match(b.log.join("\n"), /力量豁免 .*对 DC 13，失败/);
    assert.match(b.log.at(-1)!, /巢穴·地裂：钝击伤害 3 点/);
    assert.equal(target.hp, 5);
    assert.equal(b.current, target.id);
    assert.deepEqual(rolls, ["1d20", "2d6", "1d20", "2d6"]);
    assert.deepEqual(patches, [target.id, target.id]);
  });

  test(`${edition}: replay, pause, reload, extra turns and round rollover`, () => {
    const { t, target, other, preview, use, rolls } = scene([2, 3, 2, 3, 2, 3, 2, 3], edition);
    target.npc = true;
    other.values.monsterNpc = true;
    other.values.monsterDefenses = [{ damageType: "lightning", effect: "immune" }];
    use();
    assert.equal(target.hp, 10);
    assert.throws(() => use(), /此回合/);
    use("rift");
    t.b.paused = true;
    t.b = structuredClone(t.b);
    t.actor = t.b.fighters.find((f) => f.id === t.actor.id)!;
    t.b.paused = false;
    assert.throws(() => use(), /此回合/);
    assert.throws(() => use("rift"), /本轮/);
    advance(t.b);
    assert.equal(preview()[0].remaining, 1);
    use();
    advance(t.b);
    assert.throws(() => use(), /本轮/);
    assert.throws(() => use("rift"), /本轮/);
    assert.deepEqual(rolls, ["1d20", "2d6", "1d20", "2d6", "1d20", "2d6"]);
    for (let step = 0; step < 3; step++) advance(t.b);
    assert.equal(t.b.round, 2);
    assert.deepEqual(preview().map((o) => [o.remaining, o.available]), [[2, true], [1, true]]);
    use("rift");
    assert.deepEqual(preview().map((o) => o.remaining), [2, 0]);
    assert.equal(t.b.legendary?.round, 2);
  });

  test(`${edition}: first-round surprise respects the edition`, () => {
    const { actor, b, preview } = scene([], edition);
    actor.surprised = true;
    assert.equal(preview().every((o) => o.available), edition === "2024");
    b.round++;
    assert.ok(preview().every((o) => o.available));
  });
}

test("old cards, free text, PC seats and non-boolean switches never grant an option", () => {
  for (const kind of ["old", "text", "pc", "other"]) {
    const { card, actor, use, preview, rolls } = scene();
    if (kind === "old") delete card.values.monsterNpc;
    if (kind === "text") card.values.monsterLegendary = card.values.monsterLair = "true";
    if (kind === "pc") actor.npc = false;
    if (kind === "other") card.values.monsterLegendary = card.values.monsterLair = false;
    card.values.monsterActions = "雷击 bolt 地裂 rift 99d6";
    assert.deepEqual(preview(), []);
    assert.throws(() => use());
    assert.throws(() => use("rift"));
    assert.deepEqual(rolls, []);
  }
});

test("invalid windows, sources and targets reject before dice, patches or spending", () => {
  for (const invalid of [
    "self", "pause", "pending", "ended", "auto", "missingCurrent", "disabled", "fallen", "dead",
    "held", "hidden", "tooEarly", "hiddenTarget", "ally", "down", "killed", "outside", "waiting",
    "sourceVersion", "targetVersion", "wrongSource", "unknownTarget",
  ]) {
    const { b, actor, guard, target, t, cmd, rolls, patches, use } = scene();
    switch (invalid) {
      case "self": b.current = actor.id; break;
      case "pause": b.paused = true; break;
      case "pending": b.pendingTurn = "next"; break;
      case "ended": b.reason = "结束"; break;
      case "auto": b.mode = "npc"; break;
      case "missingCurrent": b.current = randomUUID(); break;
      case "disabled": actor.disabled = true; break;
      case "fallen": actor.hp = 0; break;
      case "dead": actor.dead = true; break;
      case "held": b.effects = [{ caster: target.id, target: actor.id, name: "定身", kind: "hold",
        concentration: false, expires: 3, dc: 13 }]; break;
      case "hidden": t.visible.delete(actor.id); break;
      case "tooEarly": actor.firstRound = 2; break;
      case "hiddenTarget": t.visible.delete(target.id); break;
      case "ally": target.faction = actor.faction; break;
      case "down": target.hp = 0; break;
      case "killed": target.dead = true; break;
      case "outside": target.y = 13; break;
      case "waiting": target.firstRound = 2; break;
      case "sourceVersion": cmd.sourceVersion++; break;
      case "targetVersion": cmd.cardVersion++; break;
      case "wrongSource": cmd.source = guard.id; break;
      case "unknownTarget": cmd.target = randomUUID(); break;
    }
    assert.throws(() => use(), invalid);
    assert.throws(() => use("rift"), invalid);
    assert.deepEqual(rolls, [], invalid);
    assert.deepEqual(patches, [], invalid);
    assert.equal(b.legendary, undefined, invalid);
  }
});

test("withdrawal and reinforcement preserve the round ledger; each NPC owns its own budget", () => {
  const { t, actor, b, guard, use, preview, cmd } = scene([1, 2, 1, 2]);
  const second = t.cards.get(guard.id)!;
  second.values.monsterLegendary = true;
  use();
  assert.deepEqual(preview().map((o) => o.remaining), [2, 1, 1]);
  useLegendary({ ...t, actor: guard, card: second }, { ...cmd, source: guard.id });
  b.paused = true;
  withdraw(t);
  assert.throws(() => use());
  reinforce(b, actor);
  t.actor = b.fighters.at(-1)!;
  b.paused = false;
  assert.throws(() => use(), /增援/);
  assert.deepEqual(preview().map((o) => o.remaining), [1, 1, 1]);
  b.round++;
  assert.deepEqual(preview().map((o) => o.remaining), [2, 2, 1]);
});

test("successful evasion still spends a bolt; a strength save cannot use dexterity evasion", () => {
  const { other, use, rolls, preview } = scene([18, 17, 9]);
  Object.assign(other.values, { classId: "rogue", level: 7 });
  use();
  assert.equal(other.values.damage, 0);
  assert.equal(preview()[0].remaining, 1);
  use("rift");
  assert.equal(other.values.damage, 4);
  assert.deepEqual(rolls, ["1d20", "1d20", "2d6"]);
});

test("downing the active PC clears concentration but does not advance the cursor", () => {
  const { b, target, other, use, rolls } = scene([1, 10]);
  other.values.concentration = "祝福术";
  b.effects = [{ caster: target.id, target: b.fighters[1].id, name: "祝福术", kind: "bless",
    concentration: true, expires: 3, dc: 13 }];
  use("rift");
  assert.equal(target.hp, 0);
  assert.equal(target.dead, false);
  assert.equal(other.values.concentration, "");
  assert.deepEqual(b.effects, []);
  assert.equal(b.current, target.id);
  assert.deepEqual(rolls, ["1d20", "2d6"]);
});

test("strict command cannot customize effects or omit either card version", () => {
  const { cmd } = scene();
  assert.deepEqual(legendaryCommand.parse(cmd), cmd);
  for (const change of [{ damage: "8d6" }, { actor: cmd.source }, { ability: "text" },
    { cardVersion: undefined }, { sourceVersion: undefined }, { version: -1 }, { boardVersion: 1.5 }])
    assert.equal(legendaryCommand.safeParse({ ...cmd, ...change }).success, false);
});
