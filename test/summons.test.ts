import assert from "node:assert/strict";
import test from "node:test";
import type { ModuleSheet } from "@agencyos/module-sdk";
import { advance, begin, type Battle, type Fighter } from "../battle.js";
import { resumeSuccessor, withdraw } from "../roster.js";
import {
  pauseForSummons, releaseSummon, summon, summonCommands, summonsView,
  summonView, withdrawSummons, type SummonCommand,
} from "../summons.js";
import type { Turn } from "../turn.js";

function scene(edition: Battle["edition"] = "2024") {
  const fighters: Fighter[] = ["勇者", "术士", "卫兵", "影狼", "苍鹰"].map((name, x) => ({
    id: crypto.randomUUID(), name, x, y: 0, npc: x !== 0, faction: x ? "敌" : "友",
    hp: 10, dead: false, disabled: false, speed: 30, initiative: 30 - x, bonus: 0, surprised: false,
  }));
  const b = begin(fighters.slice(0, 3), edition, "manual", () => 10);
  b.paused = true;
  const [hero, caster, guard] = b.fighters;
  const [, , , wolf, hawk] = fighters;
  const cards = new Map<string, ModuleSheet>();
  for (const f of fighters) cards.set(f.id, {
    id: f.id, name: f.name, ownerId: f.id, version: 3, kind: `adventurer${edition}`, module: "dnd5e",
    computed: {}, createdAt: new Date(), updatedAt: new Date(),
    values: { level: 1, classId: "fighter", con: 10, damage: 0, exhaustion: 0, spentAction: true },
  });
  const npcs = new Set(fighters.filter((f) => f.npc).map((f) => f.id));
  function command(f = wolf, owner = hero): SummonCommand {
    return {
      op: "summon", target: f.id, summoner: owner.id, version: 7, cardVersion: 3,
      reason: "主持私有说明", rounds: 1, initiative: f.initiative, x: f.x, y: f.y,
    };
  }
  function turnFor(b: Battle, id: string): Turn {
    return {
      b, actor: b.fighters.find((f) => f.id === id)!, card: cards.get(id)!, cards,
      visible: new Set(cards.keys()), roll: () => assert.fail("No roll during a roster change"),
      patch: (card, patch) => Object.assign(card.values, patch),
    };
  }
  return { b, hero, caster, guard, wolf, hawk, cards, npcs, command, turnFor };
}

for (const edition of ["2014", "2024"] as const) {
  test(`${edition}: only living seated NPC candidates, no chains, inherited faction, no public details`, () => {
    const { b, hero, caster, guard, wolf, hawk, cards, npcs, command } = scene(edition);
    const view = () => summonsView.parse(summonView(b, cards, npcs));
    const other = cards.get(hawk.id)!;
    other.kind = edition === "2014" ? "adventurer2024" : "adventurer2014";
    assert.deepEqual(view().candidates, [wolf.id]);
    other.kind = `adventurer${edition}`;
    other.values.damage = 100;
    assert.deepEqual(view().candidates, [wolf.id]);
    other.values.damage = 0;
    const before = structuredClone(b.log);
    summon(b, wolf, command());
    assert.deepEqual(b.log, before);
    assert.equal(b.current, hero.id);
    assert.equal(b.fighters.at(-1)?.faction, hero.faction);
    assert.equal(b.fighters.at(-1)?.firstRound, 2);
    assert.deepEqual(view(), {
      active: [{ target: wolf.id, summoner: hero.id, firstRound: 2, lastRound: 2 }],
      summoners: [hero.id, caster.id, guard.id], candidates: [hawk.id],
    });
    assert.throws(() => summon(b, hawk, command(hawk, wolf)), /召唤者/);
    assert.throws(() => summon(b, wolf, command()), /已经参战/);
    assert.equal(b.summons?.length, 1);
    assert.equal(cards.get(wolf.id)?.values.spentAction, true);
  });

  test(`${edition}: expiration before the first turn of a round pauses exactly once for a successor`, () => {
    const { b, hero, caster, guard, wolf, command, turnFor, cards, npcs } = scene(edition);
    summon(b, wolf, command());
    b.paused = false;
    for (const id of [caster.id, guard.id, wolf.id, hero.id, caster.id, guard.id]) {
      advance(b);
      assert.equal(b.current, id);
      assert.equal(pauseForSummons(b, true), false);
    }
    advance(b);
    assert.equal(b.round, 3);
    assert.equal(b.current, wolf.id);
    assert.equal(pauseForSummons(b, true), true);
    assert.equal(b.paused, true);
    assert.equal(b.pendingTurn, "next");
    assert.equal(pauseForSummons(b), true);
    assert.match(summonsView.parse(summonView(b, cards, npcs)).active[0].expired!, /时限/);
    releaseSummon(turnFor(b, wolf.id), true);
    assert.equal(pauseForSummons(b), false);
    assert.equal(b.current, hero.id);
    b.paused = false;
    assert.ok(resumeSuccessor(b));
    assert.equal(resumeSuccessor(b), false);
    assert.equal(b.round, 3);
    advance(b);
    assert.equal(b.current, caster.id);
  });

  test(`${edition}: a dying PC keeps the bond; death during a turn stops play without renewing actions`, () => {
    const { b, hero, wolf, cards, command, turnFor } = scene(edition);
    summon(b, wolf, command());
    b.paused = false;
    hero.hp = 0;
    assert.equal(pauseForSummons(b), false);
    hero.dead = true;
    assert.equal(pauseForSummons(b), true);
    assert.equal(b.pendingTurn, undefined);
    releaseSummon(turnFor(b, wolf.id), false);
    assert.equal(b.fighters.at(-1)?.id, wolf.id);
    assert.equal(b.fighters.at(-1)?.firstRound, 2);
    assert.equal(cards.get(hero.id)?.values.spentAction, true);
    assert.equal(b.current, hero.id);
    assert.equal(resumeSuccessor(b), false);
    assert.equal(pauseForSummons(b), false);
    assert.throws(() => releaseSummon(turnFor(b, wolf.id), true), /不是本场召唤物/);
  });
}

test("NPC automation stays paused until every expired binding is resolved; keeping the cursor does not skip it", () => {
  const { b, wolf, hawk, command, turnFor } = scene();
  summon(b, wolf, command());
  summon(b, hawk, command(hawk));
  b.mode = "npc";
  b.paused = false;
  for (let i = 0; i < 8; i++) advance(b);
  assert.equal(b.round, 3);
  assert.equal(b.current, wolf.id);
  assert.ok(pauseForSummons(b, true));
  releaseSummon(turnFor(b, wolf.id), false);
  b.paused = false;
  assert.ok(pauseForSummons(b));
  assert.equal(b.paused, true);
  releaseSummon(turnFor(b, hawk.id), true);
  assert.equal(pauseForSummons(b), false);
  assert.equal(b.paused, true);
  b.paused = false;
  assert.ok(resumeSuccessor(b));
  assert.equal(b.current, wolf.id);
  assert.equal(b.round, 3);
  assert.equal(resumeSuccessor(b), false);
});

test("Withdrawing a summoner dismisses only their NPCs, clears effects and advances no extra round", () => {
  const { b, hero, caster, guard, wolf, hawk, cards, command, turnFor } = scene();
  summon(b, wolf, command(wolf, caster));
  summon(b, hawk, command(hawk, caster));
  b.board = true;
  b.effects = [{
    name: "祝福", kind: "bless", caster: hero.id, target: wolf.id, concentration: true, expires: 5, dc: 10,
  }];
  b.talents = { [wolf.id]: { attacked: true }, [guard.id]: { extra: 1 } };
  cards.get(hero.id)!.values.concentration = "祝福";
  for (let i = 0; i < 3; i++) advance(b);
  assert.equal(b.current, wolf.id);
  withdraw(turnFor(b, caster.id));
  const summary = withdrawSummons(b, turnFor);
  assert.match(summary, /影狼.*苍鹰/);
  assert.equal(withdrawSummons(b, turnFor), "");
  assert.deepEqual(b.summons, []);
  assert.deepEqual(b.fighters, [hero, guard]);
  assert.deepEqual(b.effects, []);
  assert.deepEqual(b.talents, { [guard.id]: { extra: 1 } });
  assert.equal(cards.get(hero.id)?.values.concentration, "");
  assert.equal(b.publicFrom, b.log.length);
  assert.equal(b.current, hero.id);
  assert.ok(resumeSuccessor(b));
  assert.equal(b.round, 2);
});

test("Ordinary NPC withdrawal removes the binding; an ended encounter forgets all bindings", () => {
  const { b, wolf, hawk, command, turnFor } = scene();
  summon(b, wolf, command());
  summon(b, hawk, command(hawk));
  b.fighters.at(-1)!.hp = 0;
  assert.equal(pauseForSummons(b), true);
  withdraw(turnFor(b, hawk.id));
  assert.equal(withdrawSummons(b, turnFor), "");
  assert.deepEqual(b.summons?.map((s) => s.target), [wolf.id]);
  assert.equal(pauseForSummons(b), false);
  b.current = "";
  assert.equal(pauseForSummons(b), false);
  assert.equal(b.summons, undefined);
});

test("Invalid placement, seats, ownership and pause state never leave a partial summon", () => {
  const { b, hero, wolf, hawk, command, turnFor } = scene();
  assert.throws(() => summon(b, { ...wolf, npc: false }, command()), /NPC/);
  assert.throws(() => summon(b, wolf, command(hawk)), /NPC/);
  assert.throws(() => summon(b, { ...wolf, x: hero.x }, command()), /占用/);
  assert.throws(() => summon(b, { ...wolf, dead: true }, command()), /生命/);
  assert.throws(() => summon(b, wolf, command(wolf, hawk)), /召唤者/);
  hero.dead = true;
  assert.throws(() => summon(b, wolf, command()), /召唤者/);
  hero.dead = false;
  b.paused = false;
  assert.throws(() => summon(b, wolf, command()), /暂停/);
  assert.throws(() => releaseSummon(turnFor(b, hero.id), true), /暂停/);
  assert.equal(b.summons, undefined);
  assert.equal(b.fighters.length, 3);
});

test("Commands require target and version, bounded duration and an explicit release choice", () => {
  const { command } = scene();
  const [add, release] = summonCommands;
  const cmd = command();
  assert.ok(add.safeParse({ ...cmd, rounds: 100, boardVersion: 0 }).success);
  for (const bad of [
    { rounds: 0 }, { rounds: 101 }, { rounds: 1.5 }, { cardVersion: undefined }, { version: -1 },
    { reason: "  " }, { summoner: "" }, { faction: "敌" }, { initiative: 1000 }, { x: 256 },
  ]) assert.equal(add.safeParse({ ...cmd, ...bad }).success, false);
  const body = { op: "releaseSummon", target: cmd.target, version: 1, cardVersion: 2, reason: "测试" };
  assert.equal(release.safeParse(body).success, false);
  assert.ok(release.safeParse({ ...body, dismiss: false }).success);
  assert.equal(release.safeParse({ ...body, dismiss: "false" }).success, false);
});
