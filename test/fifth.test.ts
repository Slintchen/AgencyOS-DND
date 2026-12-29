import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test, { type TestContext } from "node:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ModuleContext } from "@agencyos/module-sdk";
import dnd5e from "../index.js";
import { buildApp } from "@host/app";
import { sheetTemplateOf } from "@host/sheets";

async function expedition(
  t: TestContext,
  afterWrite?: (id: string) => void,
  raceWrite?: (id: string) => boolean,
) {
  assert.equal(dnd5e.id, "dnd5e");
  const dbName = `triangle_dnd5e_${randomUUID().replaceAll("-", "")}`;
  // Observe the host capability independently of the module's responses.
  let playerSight = false;
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI!,
    logger: false,
    installed: [{
      ...dnd5e,
      register(ctx: ModuleContext) {
        const map = ctx.tactical;
        playerSight = !!map && "visibleTokens" in map && typeof map.visibleTokens === "function";
        if (afterWrite || raceWrite) {
          // Exercise a real competing version or lose only the acknowledgement.
          const sheets = Object.create(ctx.sheets) as ModuleContext["sheets"];
          Object.defineProperty(sheets, "update", {
            value: async (...args: Parameters<typeof ctx.sheets.update>) => {
              if (raceWrite?.(args[0]))
                await ctx.sheets.update(args[0], { tempHp: 8 }, args[2]);
              const updated = await ctx.sheets.update(...args);
              afterWrite?.(updated.id);
              return updated;
            },
          });
          return dnd5e.register({ ...ctx, sheets });
        }
        return dnd5e.register(ctx);
      },
    }],
    openHosting: true,
  });
  t.after(async () => {
    try {
      assert.equal(db.databaseName, dbName);
      await db.dropDatabase();
    } finally {
      await app.close();
    }
  });
  const req = async (
    method: "GET" | "POST" | "PATCH" | "PUT",
    path: string,
    token: string,
    payload?: object,
    status = 200,
  ) => {
    const response = await app.inject({
      method,
      url: `/api/v1${path}`,
      headers: token ? { authorization: `Bearer ${token}` } : {},
      ...(payload ? { payload } : {}),
    });
    assert.equal(
      response.statusCode,
      status,
      `${method} ${path}: ${response.body.slice(0, 600)}`,
    );
    return status >= 400 ? response.json().error : response.json().data;
  };
  const account = async (displayName: string) =>
    (
      await req(
        "POST",
        "/auth/register",
        "",
        {
          displayName,
          email: `${randomUUID()}@dnd5e.test`,
          password: randomUUID(),
        },
        201,
      )
    ).token as string;
  const host = await account("主持"),
    player = await account("先锋"),
    other = await account("同伴");
  const create = (year: string, token: string, name: string, values = {}) =>
    req(
      "POST",
      "/sheets",
      token,
      { module: dnd5e.id, kind: `adventurer${year}`, name, values },
      201,
    );
  const deploy = async (tp: string, lineup: { id: string }[]) => {
    const path = tp + "/tactical";
    let grid = await req("GET", path, host);
    const change = async (action: object) => {
      grid = await req("POST", path, host, { action, version: grid.version });
    };
    await change({ op: "settings", settings: { ...grid.settings, enabled: true } });
    const blank = Array(65).fill(0);
    await change({ op: "publish", scenes: [{
      id: "bridge", name: "冰桥", width: 13, height: 5, ground: Array(65).fill(1),
      rugs: blank, objects: blank, props: blank, blocked: blank,
    }] });
    for (const [x, fighter] of lineup.entries())
      await change({ op: "deploy", scene: "bridge", id: fighter.id, x, y: 0 });
  };
  return { req, create, account, host, player, other, playerSight, deploy };
}

for (const year of ["2014", "2024"]) {
  test(`DND-16 · ${year} 同卡跨桌：增援、接替、再开战与冒险总览`, async (t) => {
    let lost = "", unavailable = "";
    const { req, create, host, player, other, deploy } = await expedition(t, (id) => {
      if (id !== lost) return;
      lost = "";
      throw new Error("lost loot acknowledgement");
    }, (id) => {
      if (id !== unavailable) return false;
      unavailable = "";
      throw new Error("loot sheet unavailable before write");
    });
    const hero = await create(year, player, "巡林人", {
      initiativeAdjustment: 50, armor: "none", shield: false, dex: 10,
      inventory: [{ name: "手环", quantity: 1, lb: 0, attuned: false, equipped: true,
        magicEffect: "defenseBracers", note: "" }],
    });
    const ally = await create(year, other, "向导");
    const guard = await create(year, host, "哨兵", { monsterNpc: true, monsterCr: "1" });
    const sheet = () => req("GET", `/sheets/${hero.id}`, player);
    const open = async (title: string, mapped: boolean) => {
      const table = await req("POST", "/tables", host, {
        module: dnd5e.id, ruleSet: year, title,
      }, 201);
      const tp = `/tables/${table.id}`;
      await req("POST", tp + "/join", player, { sheetId: hero.id });
      await req("POST", tp + "/join", other, { sheetId: ally.id });
      await req("POST", tp + "/sheets", host, { sheetId: guard.id });
      if (mapped) await deploy(tp, [hero, guard, ally]);
      await req("POST", tp + "/start", host, {});
      const gear = (op: string) => req("POST", `/sheets/${hero.id}/actions/gearState`, player,
        { tableId: table.id, item: hero.values.inventory[0].id, params: { op } }, 201);
      return { tp, ep: `/dnd5e${tp}/encounter`, loot: `/dnd5e${tp}/loot`, gear };
    };
    const start = (mapped: boolean) => ({
      op: "start", mode: "manual",
      fighters: [hero, guard].map(({ id }, x) => ({
        id, ...(mapped ? {} : { x, y: 0 }), faction: x ? "卫队" : "旅团", surprised: false,
      })),
    });
    const { tp, ep, loot, gear } = await open("渡口", false);
    let b = await req("POST", ep, host, { ...start(false), version: 0 });
    const send = async (body: object) => {
      b = await req("POST", ep, host, { version: b.version, ...body });
    };
    const seat = (id: string) => b.roster.find((s: { id: string }) => s.id === id);
    assert.equal(b.current, hero.id);
    await send({ op: "pause", paused: true });
    const add = {
      op: "reinforce", target: ally.id, version: b.version, cardVersion: seat(ally.id).cardVersion,
      faction: "旅团", x: 2, y: 0, initiative: 99, reason: "水下暗道",
    };
    await send(add);
    await req("POST", ep, host, add, 409);
    await send({ op: "pause", paused: false });
    await send({ op: "next" });
    assert.equal(b.current, guard.id);
    await send({ op: "next" });
    assert.deepEqual([b.round, b.current], [2, ally.id]);
    await send({ op: "pause", paused: true });
    await send({ op: "withdraw", target: ally.id, cardVersion: seat(ally.id).cardVersion,
      reason: "另寻渡船" });
    b = await req("GET", ep, host);
    assert.deepEqual([b.current, b.pendingTurn], [hero.id, "next"]);
    assert.equal(b.turn, undefined);
    await send({ op: "pause", paused: false });
    assert.deepEqual([b.round, b.turn.actor], [2, hero.id]);
    await send({ op: "exit" });

    const difficulty = b.advanced.difficulty;
    assert.deepEqual([difficulty.edition, difficulty.partySize, difficulty.canSettle], [year, 1, true]);
    assert.deepEqual([difficulty.baseXp, difficulty.adjustedXp], [200, year === "2014" ? 300 : 200]);
    const settle = {
      op: "settleXp", version: b.version, estimateKey: difficulty.estimateKey,
      outcome: "victory", totalXp: 200, note: "主持核对完毕", confirm: true,
    };
    await req("POST", ep, player, settle, 403);
    await gear("attune");
    const before = await sheet();
    assert.equal(before.values.ac, hero.values.ac + 2);
    assert.match(before.values.loadHint, /已同调 1\/3/);
    assert.equal(before.values.inventory[0].attuned, true);
    await req("POST", ep, host, settle, 409);
    const updated = (await req("GET", ep, host)).advanced.difficulty;
    assert.notEqual(updated.estimateKey, settle.estimateKey);
    await send({ ...settle, estimateKey: updated.estimateKey });
    await req("POST", ep, host, { ...settle, estimateKey: updated.estimateKey, version: b.version }, 409);
    assert.equal(b.advanced.difficulty.settled, true);
    assert.equal(b.advanced.difficulty.canSettle, false);
    assert.equal(b.advanced.difficulty.ledger[0].perCharacter, 200);
    assert.equal((await sheet()).version, before.version);
    assert.equal((await req("GET", ep, player)).advanced, undefined);

    // 在两场遭遇之间交换。只把一部分战利品写卡；剩余库存属于本桌。
    const coin = { name: "渡资", qty: 1 };
    const gems = { name: "月石", qty: 3 };
    const keep = { name: gems.name, qty: 2 };
    const items = (v: { players: { id: string; items?: object[] }[] }, id: string) =>
      v.players.find((p) => p.id === id)?.items;
    const take = (token: string, body: object, status = 200) => req("POST", loot, token, body, status);
    await take(host, { version: 0, op: "drop", item: coin });
    await take(player, { version: 1, op: "pickup", actor: hero.id, item: coin });
    await take(host, { version: 2, op: "drop", item: gems });
    await take(host, { version: 3, op: "assign", to: ally.id, item: gems });
    const offer = await take(player, {
      version: 4, op: "offer", actor: hero.id, to: ally.id, give: coin, want: gems,
    });
    const accept = { version: offer.version, op: "accept", actor: ally.id, id: offer.offers[0].id };
    const traded = await take(other, accept);
    await take(other, accept, 409);
    assert.deepEqual(items(traded, ally.id), [coin]);
    assert.equal(items(traded, hero.id), undefined);
    const preview = await take(player, {
      version: traded.version, op: "preview", actor: hero.id, items: [keep],
    });
    assert.deepEqual(items(preview, hero.id), [gems]);
    assert.deepEqual(preview.preview.items, [keep]);
    assert.equal(preview.preview.after, preview.preview.before + 1);
    assert.equal(preview.preview.cardVersion, before.version);
    assert.equal((await sheet()).version, before.version);
    const confirm = {
      op: "confirm", actor: hero.id, version: preview.version,
      cardVersion: preview.preview.cardVersion, id: preview.preview.id,
    };
    await take(other, confirm, 403);
    lost = hero.id;
    await take(player, confirm, 500);
    assert.equal(lost, "");
    const recovered = await req("GET", loot, player);
    assert.equal(recovered.settlement.id, confirm.id);
    assert.equal(recovered.settlement.status, "applied");
    assert.deepEqual(recovered.settlement.items, [keep]);
    assert.deepEqual(items(recovered, hero.id), [{ name: gems.name, qty: 1 }]);
    const replay = await take(player, confirm);
    assert.deepEqual(replay.settlement, recovered.settlement);
    assert.equal(replay.version, recovered.version);
    const bag = await sheet();
    assert.equal(bag.version, before.version + 1);
    assert.equal(bag.values.inventory.length, before.values.inventory.length + 1);
    const row = bag.values.inventory.at(-1);
    assert.deepEqual(bag.values.inventory[0], before.values.inventory[0]);
    assert.deepEqual([row.name, row.quantity, row.attuned, row.equipped, row.magicEffect],
      [gems.name, 2, false, false, "none"]);
    const peer = await req("GET", loot, other);
    assert.equal(peer.settlement, undefined);
    assert.equal(items(peer, hero.id), undefined);

    // 另一位玩家在写卡前中断：GET 只能核实，不能代替本人续办。
    const plan = await take(other, { version: peer.version, op: "preview", actor: ally.id, items: [coin] });
    unavailable = ally.id;
    await take(other, { version: plan.version, op: "confirm", actor: ally.id,
      cardVersion: plan.preview.cardVersion, id: plan.preview.id }, 500);
    assert.equal(unavailable, "");
    const pending = await req("GET", loot, other);
    assert.equal(pending.settlement.status, "pending");
    assert.equal((await req("GET", `/sheets/${ally.id}`, other)).version, plan.preview.cardVersion);
    const recover = { op: "recover", actor: ally.id, id: plan.preview.id, version: pending.version };
    await take(player, recover, 403);
    const done = await take(other, recover);
    assert.equal(done.settlement.status, "applied");
    assert.deepEqual(items(done, ally.id), []);
    const again = await take(other, { ...recover, version: done.version });
    assert.deepEqual(again.settlement, done.settlement);
    assert.equal(again.version, done.version);
    const purse = await req("GET", `/sheets/${ally.id}`, other);
    assert.equal(purse.version, plan.preview.cardVersion + 1);
    assert.equal(purse.values.inventory.length, 1);
    assert.equal(purse.values.inventory[0].name, coin.name);

    const restart = { ...start(false), version: b.version };
    await send(restart);
    await req("POST", ep, host, restart, 409);
    b = await req("GET", ep, host);
    assert.deepEqual([b.round, b.current, b.fighters.length], [1, hero.id, 2]);
    assert.equal(seat(ally.id).id, ally.id);
    assert.equal(b.advanced.difficulty.ledger.length, 1);
    assert.equal(b.advanced.difficulty.ledger[0].totalXp, 200);
    assert.deepEqual(items(await req("GET", loot, host), hero.id), [{ name: gems.name, qty: 1 }]);
    assert.doesNotMatch(JSON.stringify(await req("GET", ep, player)), /水下暗道|另寻渡船|rulings|主持核对完毕/);
    await send({ op: "exit" });
    await req("POST", tp + "/end", host, {});
    await req("GET", ep, host, undefined, 409);
    await req("GET", loot, player, undefined, 409);

    const second = await open("山口", true);
    const empty = await req("GET", second.loot, player);
    assert.deepEqual([empty.version, empty.pool, empty.offers, items(empty, hero.id)], [0, [], [], []]);
    assert.equal(empty.settlement, undefined);
    const arriving = await sheet();
    await req("POST", second.loot, player, {
      ...confirm, version: empty.version, cardVersion: arriving.version,
    }, 409);
    assert.equal((await sheet()).version, arriving.version);
    assert.deepEqual(arriving.values.inventory, bag.values.inventory);
    assert.equal(arriving.values.ac, hero.values.ac + 2);
    await second.gear("unequip");
    const unequipped = (await sheet()).values;
    assert.equal(unequipped.ac, hero.values.ac);
    assert.equal(unequipped.inventory[0].attuned, true);
    assert.equal(unequipped.inventory[0].equipped, false);
    assert.deepEqual(unequipped.inventory.at(-1), row);
    const fresh = await req("GET", second.ep, host);
    assert.deepEqual([fresh.version, fresh.round, fresh.fighters, fresh.log], [0, 0, [], []]);
    assert.deepEqual(fresh.advanced.difficulty.ledger, []);
    assert.equal(fresh.rulings, undefined);
    const battle = await req("POST", second.ep, host, {
      ...start(true), version: fresh.version, boardVersion: fresh.boardVersion,
    });
    assert.deepEqual([battle.board, battle.round, battle.current], [true, 1, hero.id]);
    const overview = (token: string) => req("GET", "/dnd5e/overview", token);
    const stats = await overview(player);
    assert.deepEqual([stats.lives, stats.adventures, stats.completed, stats.active, stats.battles],
      [1, 2, 1, 1, 3]);
    assert.equal((await overview(host)).battles, 3);
    assert.equal((await overview(other)).battles, 0);
    await req("POST", second.ep, host, { op: "exit", version: battle.version });
    await req("POST", second.tp + "/end", host, {});
    assert.equal((await overview(player)).completed, 2);
  });

  test(`DND-16 · ${year} 法术与职业回合、传奇动作、召唤到期和 NPC 战术`, async (t) => {
    const { req, create, host, player, other } = await expedition(t);
    const priest = await create(year, player, "祭司", {
      classId: "cleric", level: 5, wis: 16, hpAdjustment: 200, initiativeAdjustment: 50,
    });
    const monk = await create(year, other, "行僧", {
      classId: "monk", level: 3, subclass: "慈悲之道", wis: 14, damage: 10, hpAdjustment: 80,
    });
    const boss = await create(year, host, "山王", {
      monsterNpc: true, monsterLegendary: true, monsterLair: true, hpAdjustment: 100,
      initiativeAdjustment: -40,
    });
    const pet = await create(year, host, "灵卫", { monsterNpc: true });
    const table = await req("POST", "/tables", host, {
      module: dnd5e.id, ruleSet: year, title: "山王的大厅",
    }, 201);
    const tp = `/tables/${table.id}`;
    const ep = `/dnd5e${tp}/encounter`;
    await req("POST", tp + "/join", player, { sheetId: priest.id });
    await req("POST", tp + "/join", other, { sheetId: monk.id });
    for (const npc of [boss, pet]) await req("POST", tp + "/sheets", host, { sheetId: npc.id });
    await req("POST", tp + "/start", host, {});
    for (const sample of ["shieldOfFaith", "fireball"])
      await req("POST", `/sheets/${priest.id}/actions/addSpell`, player,
        { tableId: table.id, params: { sample } }, 201);
    const read = (token = host) => req("GET", ep, token);
    const rolls = async () => (await req("GET", tp + "/rolls?limit=100", host)).items;
    const values = async (id: string, token: string) => (await req("GET", `/sheets/${id}`, token)).values;
    let b = await req("POST", ep, host, {
      version: 0, op: "start", mode: "manual",
      fighters: [priest, boss, monk].map(({ id }, x) => ({
        id, x, y: 0, faction: id === boss.id ? "山王" : "旅团", surprised: false,
      })),
    });
    const send = async (body: object, token = host) => {
      b = await req("POST", ep, token, { version: b.version, ...body });
    };
    const next = async (id: string) => {
      await send({ op: "next" });
      assert.equal(b.current, id);
    };
    const bolt = () => b.advanced.legendary.find((a: { ability: string }) => a.ability === "bolt");
    const lightning = () => ({
      op: "legendary", ability: "bolt", version: b.version, source: boss.id,
      sourceVersion: bolt().sourceVersion, target: priest.id,
      cardVersion: bolt().targets.find((p: { id: string }) => p.id === priest.id).cardVersion,
    });
    assert.deepEqual([b.current, bolt().remaining, bolt().available], [priest.id, 2, true]);
    const command = lightning();
    const original = await rolls();
    await req("POST", ep, player, command, 403);
    await req("POST", ep, host, { ...command, sourceVersion: command.sourceVersion + 1 }, 409);
    await req("POST", ep, host, { ...command, cardVersion: command.cardVersion + 1 }, 409);
    assert.deepEqual(await rolls(), original);
    await send(command);
    assert.deepEqual([b.current, bolt().remaining, bolt().available], [priest.id, 1, false]);
    await req("POST", ep, host, lightning(), 409);
    assert.equal((await rolls()).length, original.length + 2);

    const own = await read(player);
    assert.equal(own.advanced, undefined);
    assert.equal((await read(other)).turn, undefined);
    const [shield, fire] = own.turn.spells;
    assert.deepEqual([shield.name, shield.timing, shield.target], ["虔诚护盾", "bonus", "ally"]);
    assert.match(shield.description, /AC \+2/);
    assert.deepEqual([fire.shape, fire.area.damaging], ["radius", true]);
    const area = fire.area.previews.find((p: { target: string }) => p.target === boss.id);
    const targetIds = (indices: number[]) => indices.map((i) => own.turn.targets[i].id).sort();
    assert.deepEqual(targetIds(area.affected), [priest.id, boss.id, monk.id].sort());
    assert.deepEqual(targetIds(area.friendly), [priest.id, monk.id].sort());
    const cast = { op: "cast", actor: priest.id, cardVersion: own.turn.cardVersion,
      version: own.version, target: priest.id, spell: shield.index, slot: 1 };
    await send(cast, player);
    await req("POST", ep, player, cast, 409);
    assert.match(b.turn.effects.join(" "), /虔诚护盾/);
    const casting = await values(priest.id, player);
    assert.deepEqual([casting.slotUsed1, casting.concentration, casting.spentBonus], [1, "虔诚护盾", true]);
    await next(monk.id);
    const turn = (await read(other)).turn;
    const heal = turn.talents.find((a: { name: string }) => a.name === "医治之手 → 行僧");
    assert.equal(heal.available, true);
    await send({ op: "talent", actor: monk.id, cardVersion: turn.cardVersion, talent: heal.id }, other);
    const healed = await values(monk.id, other);
    assert.deepEqual([healed.spentAction, healed.classSpent], [true, 1]);
    assert.ok(healed.damage >= (year === "2014" ? 4 : 2) && healed.damage <= 7);
    await next(boss.id);
    await send({ op: "pause", paused: true });
    const petVersion = () => b.roster.find((r: { id: string }) => r.id === pet.id).cardVersion;
    assert.ok(b.advanced.summons.candidates.includes(pet.id));
    const summon = {
      version: b.version, op: "summon", target: pet.id, cardVersion: petVersion(),
      summoner: priest.id, rounds: 1, initiative: 99, x: 3, y: 0, reason: "灵卫密约",
    };
    await req("POST", ep, player, summon, 403);
    await send(summon);
    b = await read();
    assert.deepEqual(b.advanced.summons.active, [
      { target: pet.id, summoner: priest.id, firstRound: 2, lastRound: 2 },
    ]);
    await send({ op: "pause", paused: false });
    await next(pet.id);
    assert.deepEqual([b.round, bolt().remaining], [2, 2]);
    await next(priest.id);
    await next(monk.id);
    await next(boss.id);
    await next(pet.id);
    assert.deepEqual([b.round, b.paused, b.turn], [3, true, undefined]);
    assert.ok(b.advanced.summons.active[0].expired);
    await req("POST", ep, host, { version: b.version, op: "pause", paused: false }, 409);
    await send({ op: "releaseSummon", target: pet.id, cardVersion: petVersion(),
      reason: "约期已满", dismiss: true });
    assert.deepEqual(b.advanced.summons.active, []);
    assert.equal(b.current, priest.id);
    const tactic = () => b.advanced.strategy.npcs.find((n: { id: string }) => n.id === boss.id);
    assert.equal(tactic().strategy, "nearest");
    const strategy = { op: "strategy", version: b.version, target: boss.id,
      cardVersion: tactic().cardVersion, strategy: "weakest" };
    await req("POST", ep, other, strategy, 403);
    await send(strategy);
    assert.deepEqual([tactic().strategy, tactic().cardVersion], ["weakest", strategy.cardVersion]);
    await send({ op: "pause", paused: false, mode: "npc" });
    await next(monk.id);
    await next(priest.id);
    b = await read();
    assert.match(tactic().decision, /行僧/);
    const publicView = await read(player);
    assert.equal(publicView.advanced, undefined);
    assert.doesNotMatch(JSON.stringify(publicView), /追击弱敌|灵卫密约|约期已满/);
    await send({ op: "exit" });
    assert.equal((await values(priest.id, player)).concentration, "");
    await req("POST", tp + "/end", host, {});
  });
}

test("DND-06 · 双版增援与退场：重试、跨轮、专注冲突和名单隔离", async (t) => {
  let interrupt = "", competing = "";
  const { req, create, host, player, other, deploy } = await expedition(t, (id) => {
    if (interrupt !== id) return;
    interrupt = "";
    throw new Error("lost reinforcement acknowledgement");
  }, (id) => {
    if (competing !== id) return false;
    competing = "";
    return true;
  });
  for (const year of ["2014", "2024"]) {
    const mapped = year === "2014";
    const hero = await create(year, player, "祭司", {
      classId: "cleric", wis: 16, initiativeAdjustment: 50,
    });
    const ally = await create(year, other, "信使");
    const guard = await create(year, host, "门卫", {
      monsterNpc: true, monsterFlame: true, monsterFlameReady: false,
    });
    const table = await req("POST", "/tables", host, {
      module: dnd5e.id, ruleSet: year, title: "城门增援",
    }, 201);
    const tp = `/tables/${table.id}`;
    await req("POST", tp + "/join", player, { sheetId: hero.id });
    await req("POST", tp + "/join", other, { sheetId: ally.id });
    await req("POST", tp + "/sheets", host, { sheetId: guard.id });
    if (mapped) await deploy(tp, [hero, guard, ally]);
    await req("POST", tp + "/start", host, {});
    await req("POST", `/sheets/${hero.id}/actions/addSpell`, player,
      { tableId: table.id, params: { sample: "bless" } }, 201);
    const ep = "/dnd5e" + tp + "/encounter";
    const rolls = async () => (await req("GET", tp + "/rolls?limit=100", host)).items;
    const read = () => req("GET", ep, host);
    const sheet = () => req("GET", `/sheets/${hero.id}`, player);
    const counts = () => Promise.all([host, player, other].map(async (token) =>
      (await req("GET", "/dnd5e/overview", token)).battles));
    let b = await req("POST", ep, host, {
      version: 0, op: "start", mode: "manual",
      fighters: [hero, guard].map(({ id }, x) => ({
        id, ...(mapped ? {} : { x, y: 0 }), faction: x ? "守军" : "旅团", surprised: false,
      })),
    });
    const send = async (body: object, status = 200) => {
      const result = await req("POST", ep, host,
        { version: b.version, boardVersion: b.boardVersion, ...body }, status);
      if (status === 200) b = result;
    };
    const seat = (id: string) => b.roster.find((s: { id: string }) => s.id === id);
    const reason = "暗号：城门已开";
    const withdraw = (target: string) => ({ op: "withdraw", reason, target,
      version: b.version, boardVersion: b.boardVersion, cardVersion: seat(target).cardVersion });
    assert.equal(b.current, hero.id);
    await send({ op: "cast", actor: hero.id, cardVersion: b.turn.cardVersion,
      target: hero.id, spell: 0, slot: 1 });
    assert.equal((await sheet()).values.concentration, "祝福术");
    const beforeRolls = await rolls();
    const beforeCounts = await counts();
    const fields = { op: "reinforce", target: ally.id, reason, faction: "旅团", initiative: 99 };
    await send({ ...fields, cardVersion: ally.version }, 409);
    await send({ op: "pause", paused: true });
    const add = { ...fields, version: b.version, boardVersion: b.boardVersion,
      cardVersion: seat(ally.id).cardVersion, ...(mapped ? {} : { x: 2, y: 0 }) };
    await req("POST", ep, other, add, 403);
    await req("POST", ep, player, withdraw(hero.id), 403);
    await send(withdraw(hero.id), 409);
    await send({ ...add, reason: " " }, 400);
    await send({ ...add, initiative: 1000 }, 400);
    await send({ ...add, npc: true }, 400);
    await send({ ...add, cardVersion: add.cardVersion + 1 }, 409);
    await send({ ...add, target: randomUUID() }, 409);
    await send({ ...add, x: 1, y: 0 }, 409);
    if (mapped) {
      await send({ ...add, boardVersion: undefined }, 409);
      await send({ ...add, boardVersion: b.boardVersion - 1 }, 409);
      interrupt = ally.id;
      await send(add, 500);
      assert.equal(interrupt, "");
      b = await read();
      assert.ok(b.rulingPending);
      assert.equal(b.fighters.length, 2);
      await send({ op: "pause", paused: true }, 409);
      b = await read();
    } else await send(add);
    await send(add, 409);
    assert.equal(b.fighters.length, 3);
    assert.equal(b.fighters.at(-1).firstRound, 2);
    assert.equal(b.current, hero.id);
    assert.equal(seat(ally.id).cardVersion, add.cardVersion + 1);
    await send({ ...fields, cardVersion: seat(ally.id).cardVersion, ...(mapped ? {} : { x: 3, y: 0 }) }, 409);
    const leave = withdraw(hero.id);
    if (!mapped) competing = hero.id;
    await send(leave, mapped ? 200 : 409);
    b = await read();
    assert.equal(competing, "");
    assert.equal(b.current, guard.id);
    assert.equal(b.pendingTurn, "next");
    assert.equal(b.rulings.length, 2);
    assert.equal(b.rulings.at(-1).status, mapped ? "applied" : "conflict");
    assert.equal(b.rulings.at(-1).reason, reason);
    assert.equal(b.fighters.length, 2);
    assert.ok(seat(hero.id));
    if (mapped) assert.equal(seat(hero.id).token.x, 0);
    const v = (await sheet()).values;
    assert.equal(v.slotUsed1, 1);
    assert.equal(v.concentration, mapped ? "" : "祝福术");
    if (!mapped) {
      assert.equal(v.tempHp, 8);
      assert.match(b.rulings.at(-1).summary, /专注清理冲突/);
    }
    await send(leave, 409);
    await send(withdraw(hero.id), 409);
    assert.deepEqual(await rolls(), beforeRolls);
    const publicView = await req("GET", ep, other);
    assert.deepEqual(publicView.roster, []);
    assert.doesNotMatch(JSON.stringify(publicView), /暗号|rulings|pendingTurn|清理冲突/);
    await send({ op: "pause", paused: false });
    assert.equal(b.current, guard.id);
    assert.equal(b.pendingTurn, undefined);
    const reaction = () => req("POST", `/sheets/${ally.id}/actions/spend`, other,
      { tableId: table.id, params: { cost: "spentReaction" } }, 409);
    assert.match((await reaction()).message, /增援/);
    const afterRolls = await rolls();
    assert.equal(afterRolls.length, beforeRolls.length + 1);
    const charge = afterRolls.find((r: { id: string }) =>
      !beforeRolls.some((p: { id: string }) => p.id === r.id));
    assert.equal(charge.expression, "1d6");
    await send({ op: "pause", paused: true });
    await send({ op: "pause", paused: false });
    assert.deepEqual(await rolls(), afterRolls);
    await send({ op: "next" });
    assert.equal(b.current, ally.id);
    assert.equal(b.round, 2);
    assert.equal(b.turn.effects.length, 0);
    await send({ op: "pause", paused: true });
    await send(withdraw(guard.id));
    await send({ op: "pause", paused: false });
    assert.equal(b.current, "");
    assert.match(b.reason, /已无对立阵营/);
    assert.deepEqual(await counts(), beforeCounts);
    await req("POST", tp + "/end", host, {});
  }
});

test("DND-05 · 双版暂停裁定、私有审计、写卡冲突与恢复", async (t) => {
  let interrupt = "", competing = "";
  const { req, create, host, player, other, deploy } = await expedition(t, (id) => {
    if (id !== interrupt) return;
    interrupt = "";
    throw new Error("lost ruling acknowledgement");
  }, (id) => {
    if (id !== competing) return false;
    competing = "";
    return true;
  });
  for (const year of ["2014", "2024"]) {
    const hero = await create(year, player, "先锋", { initiativeAdjustment: 0 });
    const guard = await create(year, host, "守卫", {
      initiativeAdjustment: 50, tempHp: 3, concentration: "守护",
      conditions: [{ kind: "prone", notes: "陷阱密记" }],
    });
    const scout = await create(year, host, "斥候", { initiativeAdjustment: -30 });
    const bench = await create(year, host, "候补");
    const table = await req("POST", "/tables", host, {
      module: dnd5e.id, ruleSet: year, title: "林间裁定",
    }, 201);
    const tp = `/tables/${table.id}`;
    await req("POST", tp + "/join", player, { sheetId: hero.id });
    for (const npc of [guard, scout, bench])
      await req("POST", tp + "/sheets", host, { sheetId: npc.id });
    const lineup = [guard, hero, scout];
    const mapped = year === "2014";
    if (mapped) await deploy(tp, lineup);
    await req("POST", tp + "/start", host, {});
    const ep = "/dnd5e" + tp + "/encounter";
    const sheet = () => req("GET", `/sheets/${guard.id}`, host);
    const rolls = () => req("GET", tp + "/rolls?limit=100", host);
    let b = await req("POST", ep, host, {
      version: 0, op: "start", mode: "manual",
      fighters: lineup.map(({ id }, x) => ({
        id, ...(mapped ? {} : { x, y: 0 }), faction: x === 1 ? "旅团" : "林卫", surprised: false,
      })),
    });
    const target = (id = guard.id) => b.fighters.find((f: { id: string }) => f.id === id);
    const send = async (payload: object) => {
      b = await req("POST", ep, host, { version: b.version, ...payload });
    };
    const reason = "密令：门后机关";
    const rule = (change: object, id = guard.id) => ({
      op: "rule", version: b.version, boardVersion: b.boardVersion, target: id,
      cardVersion: target(id).rulingTarget?.cardVersion ?? b.turn.cardVersion, reason, change,
    });
    assert.equal(b.current, guard.id);
    const before = await rolls();
    const hp = { kind: "hp", value: 2 };
    await req("POST", ep, host, rule(hp), 409);
    await send({ op: "pause", paused: true });
    const original = rule(hp);
    assert.equal(target().rulingTarget.hpMax, guard.values.hpMax);
    for (const token of [player, other]) await req("POST", ep, token, original, 403);
    await req("POST", ep, player, rule(hp, hero.id), 403);
    await req("POST", ep, host, { ...original, target: bench.id, cardVersion: bench.version }, 409);
    await req("POST", ep, host, { ...original, cardVersion: original.cardVersion - 1 }, 409);
    await req("POST", ep, host, { ...original, reason: "  " }, 400);
    await req("POST", ep, host, rule({ ...hp, dead: true }), 400);
    await req("POST", ep, host, rule({ ...hp, value: guard.values.hpMax + 1 }), 409);
    if (mapped) {
      await req("POST", ep, host, { ...original, boardVersion: undefined }, 409);
      await req("POST", ep, host, { ...original, boardVersion: b.boardVersion - 1 }, 409);
    }
    await send(original);
    assert.equal(target().hp, 2);
    assert.equal(target().rulingTarget.tempHp, 3);
    assert.equal((await sheet()).values.hp, 2);
    assert.equal(b.rulings.length, 1);
    assert.equal(b.rulings[0].reason, reason);
    await req("POST", ep, host, original, 409);
    await send(rule({ kind: "tempHp", value: 5 }, hero.id));
    assert.equal((await req("GET", `/sheets/${hero.id}`, player)).values.tempHp, 5);
    const oldRow = target().rulingTarget.conditions[0].id;
    interrupt = guard.id;
    const append = rule({ kind: "addCondition", condition: "prone" });
    await req("POST", ep, host, append, 500);
    assert.equal(interrupt, "");
    b = await req("GET", ep, host);
    assert.equal(b.rulingPending, true);
    assert.equal(target().rulingTarget, undefined);
    assert.equal(b.rulings.length, 2);
    await req("POST", ep, host, append, 409);
    assert.doesNotMatch(JSON.stringify(await req("GET", ep, player)), /rulingPending|密令/);
    await req("POST", ep, host, { op: "pause", paused: true, version: b.version }, 409);
    b = await req("GET", ep, host);
    assert.equal(b.paused, true);
    assert.equal(b.rulings.length, 3);
    assert.equal(b.rulings.at(-1).status, "applied");
    const conditions = target().rulingTarget.conditions;
    assert.equal(conditions.length, 2);
    assert.notEqual(conditions[1].id, oldRow);
    assert.equal((await sheet()).version, append.cardVersion + 1);
    await send(rule({ kind: "removeCondition", rowId: conditions[1].id }));
    assert.deepEqual((await sheet()).values.conditions, [{ id: oldRow, kind: "prone", notes: "陷阱密记" }]);
    await req("POST", ep, host, rule({ kind: "removeCondition", rowId: conditions[1].id }), 409);
    await send(rule({ kind: "addCondition", condition: "stunned" }));
    assert.equal(target().disabled, true);
    assert.equal((await sheet()).values.concentration, "");
    const oldScore = target().initiative;
    competing = guard.id;
    await req("POST", ep, host, rule({ kind: "initiative", value: -80 }), 409);
    assert.equal(competing, "");
    b = await req("GET", ep, host);
    assert.equal(b.rulings.at(-1).status, "conflict");
    assert.equal(target().initiative, oldScore);
    assert.equal(target().rulingTarget.tempHp, 8);
    await send(rule({ kind: "initiative", value: -80 }));
    assert.equal((await sheet()).values.initiativeRoll, -80);
    assert.equal(b.fighters[0].id, guard.id);
    const scoutVersion = target(scout.id).rulingTarget.cardVersion;
    await send(rule({ kind: "faction", value: "游侠" }, scout.id));
    assert.equal(target(scout.id).faction, "游侠");
    assert.equal(target(scout.id).rulingTarget.cardVersion, scoutVersion);
    assert.equal(b.rulings.length, 8);
    assert.doesNotMatch(JSON.stringify(b.log), /密令|陷阱密记/);
    const hidden = /rulings|rulingTarget|密令|陷阱密记|rulingPending/;
    assert.doesNotMatch(JSON.stringify(await req("GET", ep, player)), hidden);
    await send(rule({ kind: "hp", value: 0 }));
    await send({ op: "pause", paused: false });
    assert.equal(b.current, hero.id);
    assert.equal(b.round, 1);
    await send({ op: "next" });
    assert.equal(b.current, scout.id);
    await send({ op: "next" });
    assert.equal(b.round, 2);
    assert.equal(b.current, hero.id);
    assert.equal(b.fighters.at(-1).id, guard.id);
    assert.deepEqual(await rolls(), before);
    await send({ op: "pause", paused: true });
    await send(rule({ kind: "faction", value: "旅团" }, scout.id));
    await send({ op: "pause", paused: false });
    assert.equal(b.reason, "已无对立阵营");
    assert.doesNotMatch(JSON.stringify(await req("GET", ep, player)), hidden);
    await req("POST", tp + "/end", host, {});
  }
});

test("DND-03/04 · 双版主持动作、防御、回合充能与重试隔离", async (t) => {
  let interrupt = "";
  const { req, create, host, player, deploy } = await expedition(t, (id) => {
    if (id !== interrupt) return;
    interrupt = "";
    throw new Error("lost sheet update acknowledgement");
  });
  for (const year of ["2014", "2024"]) {
    // A player cannot gain NPC actions by ticking the quick-card checkbox.
    const hero = await create(year, player, "旅人", { monsterNpc: true, monsterFlame: true });
    const source = await create(year, host, "火蜥", {
      monsterNpc: true, monsterFlame: true, monsterMultiattack: true,
      monsterFlameReady: false, initiativeAdjustment: 50, monsterActions: "主持密记",
    });
    const actor = await create(year, host, "火蜥甲", { monsterTemplateId: source.id });
    const immune = year === "2014";
    const guard = await create(year, host, "冰卫", {
      monsterNpc: true, hpAdjustment: 100,
      monsterDefenses: [{ damageType: "fire", effect: immune ? "immune" : "vulnerable" }],
      conditions: [{ kind: "stunned", notes: "" }], // automatic failed DEX save
    });
    const table = await req("POST", "/tables", host, {
      module: dnd5e.id, ruleSet: year, title: "冰桥",
    }, 201);
    const tp = `/tables/${table.id}`;
    await req("POST", tp + "/join", player, { sheetId: hero.id });
    for (const npc of [actor, guard]) await req("POST", tp + "/sheets", host, { sheetId: npc.id });
    const lineup = [actor, guard, hero];
    const onBoard = year === "2014";
    if (onBoard) await deploy(tp, lineup);
    await req("POST", tp + "/start", host, {});
    const ep = "/dnd5e" + tp + "/encounter";
    const sheet = (id: string) => req("GET", `/sheets/${id}`, host);
    const rolls = async () => (await req("GET", tp + "/rolls?limit=100", host)).items;
    let b = await req("POST", ep, host, {
      version: 0, op: "start", mode: "manual",
      fighters: lineup.map(({ id }, x) => ({
        id, ...(onBoard ? {} : { x, y: 0 }), faction: x ? "旅团" : "火山", surprised: false,
      })),
    });
    assert.equal(b.board, onBoard);
    assert.equal(b.current, actor.id);
    assert.deepEqual(b.turn.monsterActions.map((o: { id: string }) => o.id).sort(), ["flame", "multiattack"]);
    const command = (ability: string) => ({
      op: "monster", ability, actor: actor.id, target: guard.id,
      version: b.version, cardVersion: b.turn.cardVersion,
      ...(onBoard ? { boardVersion: b.boardVersion } : {}),
    });
    const fire = command("flame");
    const before = await rolls();
    await req("POST", ep, player, fire, 403);
    await req("POST", ep, host, { ...fire, amount: 99 }, 400);
    await req("POST", ep, host, command("custom"), 400);
    await req("POST", ep, host, { ...fire, cardVersion: 0 }, 409);
    if (onBoard) {
      await req("POST", ep, host, { ...fire, boardVersion: undefined }, 409);
      await req("POST", ep, host, { ...fire, boardVersion: b.boardVersion - 1 }, 409);
    }
    assert.deepEqual(await rolls(), before);
    if (immune) {
      b = await req("POST", ep, host, fire);
    } else {
      interrupt = actor.id;
      await req("POST", ep, host, fire, 500);
      assert.equal(interrupt, "");
      const pending = await req("GET", ep, host);
      assert.equal(pending.version, fire.version + 1);
      assert.equal(pending.turn, undefined);
      assert.equal((await sheet(actor.id)).values.monsterFlameReady, false);
      assert.equal((await sheet(guard.id)).values.hp, guard.values.hp);
      const committed = await rolls();
      await req("POST", ep, host, fire, 409);
      // A command at the latest version drains pending effects and requires a reread.
      await req("POST", ep, host, { op: "next", version: pending.version }, 409);
      b = await req("GET", ep, host);
      assert.equal(b.current, actor.id);
      assert.equal(b.version, pending.version);
      assert.deepEqual(await rolls(), committed);
    }
    const fired = await rolls();
    assert.equal(fired.length, before.length + 1);
    const damage = fired.find((r: { id: string }) => !before.some((p: { id: string }) => p.id === r.id));
    assert.equal(damage.expression, "3d6");
    assert.equal((await sheet(guard.id)).values.hp, guard.values.hp - (immune ? 0 : 2 * damage.total));
    const spent = await sheet(actor.id);
    assert.equal(spent.version, fire.cardVersion + 1);
    assert.equal(spent.values.monsterFlameReady, false);
    assert.equal(spent.values.spentAction, true);
    assert.equal(b.turn.attack, false);
    await req("POST", ep, host, fire, 409);
    await req("POST", ep, host, command("multiattack"), 409);
    const pauseResume = async () => {
      for (const paused of [true, false]) {
        b = await req("POST", ep, host, { op: "pause", version: b.version, paused });
        assert.equal(b.paused, paused);
        assert.equal(b.current, actor.id);
      }
    };
    await pauseResume();
    assert.deepEqual(await rolls(), fired);
    assert.equal((await sheet(actor.id)).version, spent.version);
    const list = await req("GET", tp + "/sheets", player);
    assert.equal(list.find((s: { id: string }) => s.id === hero.id).values.monsterFlame, true);
    const npcs = list.filter((s: { id: string }) => s.id !== hero.id);
    assert.deepEqual(new Set(npcs.map((s: { id: string }) => s.id)), new Set([actor.id, guard.id]));
    const privateFields = /monsterActions|monsterFlame|monsterMultiattack|monsterDefenses|主持密记/;
    assert.doesNotMatch(JSON.stringify(npcs), privateFields);
    for (const url of [ep, `/sheets/${actor.id}`, `/sheets/${guard.id}`]) {
      assert.doesNotMatch(JSON.stringify(await req("GET", url, player)), privateFields);
    }
    for (let i = 0; i < 3; i++) {
      b = await req("POST", ep, host, { op: "next", version: b.version });
      if (b.current === hero.id) {
        const own = await req("GET", ep, player);
        assert.equal(own.turn?.monsterActions, undefined);
        await req("POST", ep, player, {
          ...fire, actor: hero.id, version: own.version, cardVersion: b.turn.cardVersion,
        }, 403);
      }
    }
    assert.equal(b.current, actor.id);
    const recharged = await rolls();
    assert.equal(recharged.length, fired.length + 1);
    const die = recharged.find((r: { id: string }) => !fired.some((p: { id: string }) => p.id === r.id));
    assert.equal(die.expression, "1d6");
    assert.equal((await sheet(actor.id)).values.monsterFlameReady, die.total >= 5);
    await pauseResume();
    assert.deepEqual(await rolls(), recharged);
    const pair = command("multiattack");
    b = await req("POST", ep, host, pair);
    assert.equal(b.turn.cardVersion, pair.cardVersion + 1);
    assert.equal(b.turn.action, false);
    assert.equal(b.turn.attack, false);
    const attacked = await rolls();
    // The stunned guard gives both attacks advantage. There are two d20 per attack.
    assert.equal(attacked.filter((r: { expression: string }) => r.expression === "1d20").length,
      recharged.filter((r: { expression: string }) => r.expression === "1d20").length + 4);
    await req("POST", ep, host, pair, 409);
    assert.deepEqual(await rolls(), attacked);
  }
});

test("DND-02 · 图鉴消息经宿主核对表单建卡，再按同版模板入桌", async (t) => {
  // Exercise the actual receiver and form, without importing the entire Web app into tsc.
  const web = resolve(process.env.AGENCYOS_ROOT || "../AgencyOS", "apps/web/src/platform/dungeon");
  const { archiveChannel } = await import(pathToFileURL(resolve(web, "archive/bridge.ts")).href);
  const { monsterCard } = await import(pathToFileURL(resolve(web, "monsters/card.ts")).href);
  const { archiveBridge } = await import(new URL("../card-library/archive.js", import.meta.url).href);
  const module = { ...dnd5e, state: "running", sheets: sheetTemplateOf(dnd5e.sheets, true) };
  const { req, host, create } = await expedition(t);
  for (const year of ["2014", "2024"]) {
    const old = year === "2014";
    const source = old ? "MM" : "XMM";
    const origin = "https://table.test";
    const messages: unknown[] = [];
    const frame = {
      location: { origin, hash: `#archive=monster&edition=${year}&request=pick` },
      parent: { postMessage(data: unknown, target: string) {
        assert.equal(target, origin);
        messages.push(data);
      } },
      document: { documentElement: { dataset: {} } },
      addEventListener() {}, removeEventListener() {},
    };
    const picker = archiveBridge(frame);
    const receive = archiveChannel(origin, frame, module.id, year, "pick", true);
    const next = () => receive({ source: frame, origin, data: messages.shift() });
    const unmount = picker.mount();
    assert.equal(next().type, "ready");
    const raw = {
      source, edition: old ? "classic" : "one", hp: { average: old ? 9 : 18 },
      ac: [{ ac: 13 }, { ac: 19, condition: "fog" }], speed: { walk: old ? 0 : 35, swim: 60 },
      str: 8, dex: 15, con: old ? 7 : 13, int: 12, wis: 10, cha: 9, cr: old ? 0 : "1/2",
      action: [{ name: "潮鸣", entries: ["不可传送的动作正文"] }],
    };
    assert.ok(picker.choose({ kind: "monster", name: "潮汐灯", edition: year, source, raw }));
    const result = next();
    unmount();
    assert.equal(result.type, "pick");
    const { source: book, ...fields } = result.monster;
    const form = new FormData();
    for (const [key, value] of Object.entries({
      ...fields, size: "medium", mainWeapon: "unarmed", initiativeAdjustment: 0,
      senses: "", actions: "", traits: "", diesAtZero: "on",
    })) form.set(key, String(value));
    const body = monsterCard(module, year, form, book);
    const base = await req("POST", "/sheets", host, body, 201);
    const copy = await create(year, host, "潮汐灯乙", { monsterTemplateId: base.id });
    for (const card of [base, copy]) {
      const v = card.values;
      assert.equal(card.kind, `adventurer${year}`);
      assert.deepEqual([v.hp, v.ac, v.walkFeet, v.monsterSource, v.monsterCr],
        [raw.hp.average, 13, raw.speed.walk, source, String(raw.cr)]);
      assert.deepEqual([v.str, v.dex, v.con, v.int, v.wis, v.cha], [8, 15, raw.con, 12, 10, 9]);
      assert.doesNotMatch(JSON.stringify(card), /潮鸣|不可传送的动作正文/);
    }
    const table = await req("POST", "/tables", host, {
      module: module.id, ruleSet: year, title: "潮汐塔",
    }, 201);
    await req("POST", `/tables/${table.id}/sheets`, host, { sheetId: copy.id });
  }
});

test("DND-01 · 两版均可用同一模板生成独立怪物，与旧 NPC 同桌开战", async (t) => {
  const { req, create, host, player } = await expedition(t);
  for (const year of ["2014", "2024"]) {
    const hero = await create(year, player, "引路人");
    const old = await create(year, host, "旧守卫", { monsterNpc: true });
    const source = await create(year, host, "雾港巡灯人", {
      monsterNpc: true,
      con: 12,
      hpAdjustment: 7,
      damage: 3,
      monsterTraits: "暗门口令",
      monsterActions: "潜入水下",
      monsterRecharge: [{ name: "雾灯", ready: false }],
    });
    const template = { monsterTemplateId: source.id };
    const a = await create(year, host, "巡灯人甲", template);
    const b = await create(year, host, "巡灯人乙", template);
    const table = await req("POST", "/tables", host, {
      module: dnd5e.id, ruleSet: year, title: "雾港",
    }, 201);
    const tp = `/tables/${table.id}`;
    await req("POST", tp + "/join", player, { sheetId: hero.id });
    for (const card of [old, a, b])
      await req("POST", tp + "/sheets", host, { sheetId: card.id });
    await req("POST", tp + "/start", host, {});
    const encounter = "/dnd5e" + tp + "/encounter";
    const started = await req("POST", encounter, host, {
      op: "start", version: 0, mode: "manual",
      fighters: [hero, old, a, b].map(({ id }, x) => ({
        id, x, y: 0, faction: x ? "守卫" : "旅团", surprised: false,
      })),
    });
    assert.equal(started.fighters.length, 4);
    const path = `/sheets/${a.id}`;
    await req("POST", path + "/actions/takeDamage", host, {
      tableId: table.id, params: { amount: 5 },
    }, 201);
    const wounded = await req("GET", path, host);
    const values = {
      conditions: [{ kind: "stunned", notes: "" }],
      monsterRecharge: [{ ...wounded.values.monsterRecharge[0], ready: false }],
    };
    await req("PATCH", path, host, { version: wounded.version, values });
    await req("PATCH", path, host, { version: wounded.version, values }, 409);
    const status = async (id: string) => {
      const { values: v } = await req("GET", "/sheets/" + id, host);
      return [v.hp, v.incapacitated, v.monsterRecharge[0].ready];
    };
    assert.deepEqual(await status(a.id), [13, true, false]);
    assert.deepEqual(await status(b.id), [18, false, true]);
    assert.deepEqual(await status(source.id), [15, false, false]);
    const battle = await req("GET", encounter, host);
    const fighter = (id: string) => battle.fighters.find((f: { id: string }) => f.id === id);
    assert.deepEqual([fighter(a.id).hp, fighter(a.id).disabled], [13, true]);
    assert.deepEqual([fighter(b.id).hp, fighter(b.id).disabled], [18, false]);
    assert.equal(fighter(old.id).npc, true);
    const sheets = await req("GET", tp + "/sheets", player);
    const npcs = sheets.filter((s: { id: string }) => s.id !== hero.id);
    assert.equal(npcs.length, 3);
    assert.doesNotMatch(JSON.stringify(npcs), /monsterTemplateId|monsterRecharge|monsterActions|monsterTraits/);
    for (const url of [path, encounter, tp + "/tactical"]) {
      const view = await req("GET", url, player);
      assert.doesNotMatch(JSON.stringify(view), /暗门口令|潜入水下|雾灯|monsterTemplateId|monsterRecharge/);
    }
    assert.doesNotMatch(JSON.stringify(sheets), /暗门口令|潜入水下|雾灯/);
  }
});

test(
  "远征手册 · 单模块双版、车卡与实桌裁定、地图、施法和休息",
  { timeout: 90000 },
  async (t) => {
    const { req, create, account, host, player, other, playerSight } = await expedition(t);
    t.diagnostic(`宿主玩家视野查询：${playerSight ? "可用" : "缺失，验证拒绝玩家操作及主持代办"}`);
    const hero = await create("2024", player, "松针", { journal: "私密日志" });
    const path = `/sheets/${hero.id}`;
    const read = async (token = player) =>
      (await req("GET", path, token)).values;
    const change = (values: object, token = player) =>
      req("PATCH", path, token, { values });
    assert.deepEqual(
      [hero.values.str, hero.values.hp, hero.values.ac, hero.values.walkFeet],
      [17, 12, 18, 30],
    );
    const npc = await create("2024", host, "岩壁守卫", {
      diesAtZero: true,
      level: 12,
    });
    const ally = await create("2024", other, "随行者");
    const table = await req(
      "POST",
      "/tables",
      host,
      { module: dnd5e.id, ruleSet: "2024", title: "山口" },
      201,
    );
    assert.equal(table.ruleSet, "2024");
    assert.equal(hero.kind, "adventurer2024");
    const wrong = await create("2014", player, "旧版先锋");
    const wrongNpc = await create("2014", host, "旧版守卫", { level: 12 });
    const tp = `/tables/${table.id}`;
    assert.equal(table.allowMulticlass, false);
    for (const year of ["2014", "2024"]) {
      const mix = {
        classId: "fighter",
        level: 5,
        multiclass: [{ classId: "wizard", level: 3 }],
      };
      const adventurer = await create(year, player, "兼修奥术", mix);
      const helper = await create(year, host, "奥术向导", mix);
      assert.equal(adventurer.values.multiclass[0].level, 3);
      const launch = (allowMulticlass: boolean) =>
        req(
          "POST",
          "/tables",
          host,
          {
            module: dnd5e.id,
            ruleSet: year,
            allowMulticlass,
            title: `边境 ${year}`,
          },
          201,
        );
      const on = await launch(true),
        off = await launch(false);
      assert.equal(on.allowMulticlass, true);
      for (const [suffix, sheet, token] of [
        ["join", adventurer, player],
        ["sheets", helper, host],
      ] as const) {
        assert.equal(
          (
            await req(
              "POST",
              `/tables/${off.id}/${suffix}`,
              token,
              { sheetId: sheet.id },
              400,
            )
          ).code,
          "TABLE_RULE_MISMATCH",
        );
        await req("POST", `/tables/${on.id}/${suffix}`, token, {
          sheetId: sheet.id,
        });
      }
      const single = await create(year, player, "游历者");
      await req("POST", `/tables/${off.id}/join`, player, {
        sheetId: single.id,
      });
      assert.equal(
        (
          await req(
            "PATCH",
            `/sheets/${single.id}`,
            player,
            { values: mix },
            400,
          )
        ).code,
        "TABLE_RULE_MISMATCH",
      );
      await req("POST", `/tables/${off.id}/leave`, player, {});
      await req("PATCH", `/sheets/${single.id}`, player, { values: mix });
    }
    const run = (
      action: string,
      params: object = {},
      token = player,
      status = 201,
      item?: string,
    ) =>
      req(
        "POST",
        `${path}/actions/${action}`,
        token,
        { tableId: table.id, params, ...(item ? { item } : {}) },
        status,
      );
    assert.equal(
      (await req("POST", tp + "/join", player, { sheetId: wrong.id }, 400))
        .code,
      "TABLE_RULE_MISMATCH",
    );
    assert.equal(
      (await req("POST", tp + "/sheets", host, { sheetId: wrongNpc.id }, 400))
        .code,
      "TABLE_RULE_MISMATCH",
    );
    await req("PATCH", path, player, { kind: "adventurer2014" }, 400);
    await req("POST", tp + "/join", player, {}, 400);
    await req("POST", tp + "/join", player, { sheetId: hero.id });
    await req("POST", tp + "/join", other, { sheetId: ally.id });
    await req("POST", tp + "/sheets", host, { sheetId: npc.id });
    await change({ dmNotes: "只有主持" }, host);
    const original = `/dnd5e${path}/original`;
    const sheetVersion = (await req("GET", path, player)).version;
    const raw = {
      schemaVersion: 1,
      id: randomUUID(),
      name: "松针",
      player: "先锋",
      notes: "原稿秘密",
      edition: "2024",
      abilities: { str: 17, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      selections: [],
      revision: 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const save = { version: 0, sheetVersion, json: JSON.stringify(raw) };
    assert.deepEqual(await req("GET", original, player), {
      version: 0,
      json: null,
    });
    await req(
      "PUT",
      original,
      player,
      { ...save, json: JSON.stringify({ ...raw, edition: "2014" }) },
      400,
    );
    await req(
      "PUT",
      original,
      player,
      { ...save, sheetVersion: sheetVersion + 1 },
      409,
    );
    assert.equal((await req("PUT", original, player, save)).version, 1);
    await req("PUT", original, player, save, 409);
    for (const token of [host, other]) {
      await req("GET", original, token, undefined, 404);
      await req("PUT", original, token, save, 404);
    }
    assert.equal((await req("GET", original, player)).json, save.json);
    assert.doesNotMatch(
      JSON.stringify(await req("GET", path, host)),
      /原稿秘密/,
    );
    assert.equal(
      (await req("PUT", original, player, { ...save, version: 1, json: null }))
        .version,
      2,
    );
    await req("PUT", original, player, save, 409);
    assert.equal((await req("GET", original, player)).json, null);
    assert.equal((await read(host)).dmNotes, "只有主持");
    assert.equal((await read()).dmNotes, undefined);
    assert.equal((await read(other)).journal, undefined);
    await req("PATCH", path, player, { values: { dmNotes: "越权" } }, 403);
    await run("quickAttack", {}, player, 409);
    const rolled = await run("rollScores");
    assert.equal(rolled.rolls.length, 6);
    assert.equal((await read()).str, 17);
    await run("assignScores", { source: "rolled" }, player, 409);
    await run("assignScores", { source: "rolled", confirm: true });
    assert.match((await read()).scoreAudit, /符合本次掷骰记录/);
    await run("assignScores", { confirm: true });
    assert.equal((await read()).str, 17);
    const map = async (token: string) => req("GET", tp + "/tactical", token);
    const board = await map(host);
    assert.equal(board.cards.length, 3);
    assert.equal(
      board.cards.find((c: { id: string }) => c.id === npc.id).bars[0].see,
      "hosts",
    );
    assert.deepEqual(
      (await map(player)).cards.map((c: { id: string }) => c.id),
      [hero.id],
    );
    await req("POST", tp + "/start", host, {});
    await run("assignScores", { confirm: true }, player, 409);
    await run("ruling", { decision: "不应发送" }, player, 403);
    await run("takeDamage", { amount: 1 }, other, 403);
    assert.match(
      (await run("ruling", { decision: "掩体有效" }, host)).messages[0].text,
      /掩体有效/,
    );
    await run("rollInitiative");
    assert.ok((await read()).initiativeRoll >= 3);
    const attack = await run("quickAttack", { mode: "adv", targetAc: 14 });
    assert.equal(attack.rolls.length, 2);
    assert.doesNotMatch(JSON.stringify(attack), /私密日志|只有主持/);
    await run("quickDamage", { critical: true });
    await run("rollSkill", { skill: "athletics", dc: 12 });
    await run("rollSave", { ability: "dex" });
    await run("spend");
    assert.equal((await run("spend", {}, player, 409)).code, "DND5E_RULE");
    await run("beginTurn");
    await run("grantTempHp", { amount: 3 });
    await run("takeDamage", { amount: 15 }, host);
    const down = (await map(player)).cards[0];
    assert.deepEqual(
      [down.bars[0].current, down.movement, down.down],
      [0, 0, true],
    );
    await run("stabilize", {}, host);
    await run("heal", { amount: 3 });
    await run("shortRest", { dice: 1 });
    await run("longRest");
    assert.equal((await read()).hp, 12);
    await run("levelUp", { basis: "milestone" });
    assert.equal((await read()).hpMax, 20);
    await change({ classId: "cleric", wis: 16 });
    await run("addSpell", { sample: "bless" });
    const spell = (await read()).spells[0];
    for (let i = 1; i <= 3; i++) {
      await run("castSpell", {}, player, 201, spell.id);
      assert.equal((await read()).slotUsed1, i);
    }
    await run("castSpell", {}, player, 409, spell.id);
    assert.equal((await read()).concentration, spell.name);
    await run("takeDamage", { amount: (await read()).hp });
    assert.equal((await read()).concentration, "");
    await run("heal", { amount: 1 });
    await run("longRest");
    assert.equal((await read()).slotUsed1, 0);
    const enemy = await create("2024", host, "山道伏兵", {
      diesAtZero: true,
      level: 12,
    });
    const beforeBattle = (await read()).hp;
    await req("POST", tp + "/sheets", host, { sheetId: enemy.id });
    const ep = "/dnd5e" + tp + "/encounter";
    const post = (version: number, cmd: object, actor = host, status = 200) =>
      req("POST", ep, actor, { version, ...cmd }, status);
    const placement = (
      id: string,
      x: number,
      faction: string,
      surprised = false,
    ) => ({
      id,
      x,
      y: 2,
      faction,
      surprised,
    });
    const fighters = [
      placement(hero.id, 2, "前锋", true),
      placement(npc.id, 35, "守卫"),
      placement(enemy.id, 36, "伏兵"),
    ];
    const start = { op: "start", mode: "manual", fighters };
    const stranger = await account("外人");
    const loot = `/dnd5e${tp}/loot`;
    const coin = { name: "银币", qty: 1 };
    const key = { name: "铜钥匙", qty: 1 };
    const drop = { version: 0, op: "drop", item: coin };
    await req("GET", loot, stranger, undefined, 403);
    await req("POST", loot, player, drop, 403);
    await req("POST", loot, host, drop);
    await req("POST", loot, player, {
      version: 1,
      op: "pickup",
      actor: hero.id,
      item: coin,
    });
    await req("POST", loot, host, { ...drop, version: 2, item: key });
    await req("POST", loot, host, {
      version: 3,
      op: "assign",
      to: ally.id,
      item: key,
    });
    const trade = await req("POST", loot, player, {
      version: 4,
      op: "offer",
      actor: hero.id,
      to: ally.id,
      give: coin,
      want: key,
    });
    assert.equal(
      trade.players.find((p: { id: string }) => p.id === ally.id).items,
      undefined,
    );
    const accept = {
      version: 5,
      op: "accept",
      actor: ally.id,
      id: trade.offers[0].id,
    };
    await req("POST", loot, player, accept, 403);
    await req("POST", loot, other, accept);
    await req("POST", loot, other, accept, 409);
    const result = await req("GET", loot, host);
    assert.deepEqual(result.offers, []);
    assert.deepEqual(
      result.players.find((p: { id: string }) => p.id === hero.id).items,
      [key],
    );
    assert.deepEqual(
      result.players.find((p: { id: string }) => p.id === ally.id).items,
      [coin],
    );
    await req("GET", ep, stranger, undefined, 403);
    assert.equal((await req("GET", ep, host)).roster.length, 4);
    await post(0, start, player, 403);
    await post(0, { op: "narrate", kind: "result", text: "越权" }, player, 403);
    await post(0, { op: "narrate", kind: "scene", text: "山口有一扇门" });
    await post(1, { op: "narrate", kind: "intent", text: "推门" }, player);
    const ruling = await post(2, {
      op: "narrate",
      kind: "result",
      text: "门开了",
    });
    assert.match(ruling.log.join(" "), /山口.*推门.*门开了/);
    await post(
      3,
      { ...start, fighters: [fighters[0], fighters[0]] },
      host,
      409,
    );
    await post(
      3,
      { ...start, fighters: [fighters[0], placement(wrongNpc.id, 1, "旧")] },
      host,
      409,
    );
    let battle = await post(3, start);
    assert.equal(battle.round, 1);
    assert.match(battle.log.join(" "), /受突袭劣势/);
    const publicView = await req("GET", ep, player);
    assert.deepEqual(publicView.roster, []);
    assert.equal(
      publicView.fighters.filter((f: { hp?: number }) => f.hp !== undefined)
        .length,
      1,
    );
    assert.doesNotMatch(JSON.stringify(publicView), /私密日志|只有主持|随行者/);
    await post(3, start, host, 409);
    const overview = (token: string) => req("GET", "/dnd5e/overview", token);
    await req("GET", "/dnd5e/overview", "", undefined, 401);
    const personal = await overview(player);
    assert.deepEqual(
      [
        personal.adventures,
        personal.lives,
        personal.battles,
        personal.active,
        personal.dungeons,
      ],
      [1, 1, 1, 1, 0],
    );
    assert.doesNotMatch(
      JSON.stringify(personal),
      /松针|守卫|伏兵|私密日志|只有主持|sheetId/,
    );
    assert.equal((await overview(host)).dungeons, 5);
    assert.equal((await overview(host)).battles, 1);
    assert.equal((await overview(other)).battles, 0);
    assert.deepEqual((await overview(stranger)).recent, []);
    await post(4, { op: "exit" }, player, 403);
    for (let i = 0; i < 3; i++)
      battle = await post(battle.version, { op: "next" });
    assert.equal(battle.round, 2);
    assert.equal(battle.current, publicView.current);
    while (battle.current !== hero.id && battle.round === 2)
      battle = await post(battle.version, { op: "next" });
    const own = await req("GET", ep, player);
    assert.equal(own.turn.actor, hero.id);
    assert.equal((await req("GET", ep, other)).turn, undefined);
    const cast = {
      op: "cast",
      actor: hero.id,
      cardVersion: own.turn.cardVersion,
      spell: 0,
      slot: 1,
      target: hero.id,
    };
    await post(battle.version, cast, other, 403);
    await post(
      battle.version,
      { ...cast, cardVersion: cast.cardVersion - 1 },
      player,
      409,
    );
    await post(
      battle.version,
      { ...cast, op: "cast", target: enemy.id },
      player,
      409,
    );
    battle = await post(battle.version, cast, player);
    assert.equal(battle.turn.action, false);
    assert.match(battle.turn.effects.join(" "), /祝福术/);
    await post(own.version, cast, player, 409);
    assert.equal((await read()).slotUsed1, 1);
    battle = await post(battle.version, { op: "exit" });
    assert.equal((await read()).concentration, "");
    assert.equal(battle.current, "");
    assert.match(battle.reason, /主持/);
    battle = await post(battle.version, { ...start, mode: "npc" });
    assert.equal(battle.current, hero.id);
    battle = await post(battle.version, { op: "next" });
    assert.equal(battle.current, hero.id);
    assert.match(
      battle.log.join(" "),
      /岩壁守卫 · .*山道伏兵|山道伏兵 · .*岩壁守卫/,
    );
    assert.equal((await read()).hp, beforeBattle);
    battle = await post(battle.version, { op: "exit" });
    for (const id of [npc.id, enemy.id])
      await req(
        "POST",
        `/sheets/${id}/actions/longRest`,
        host,
        { tableId: table.id },
        201,
      );
    const last = await post(battle.version, start);
    assert.ok(last.current);
    await run("takeDamage", { amount: 1000 }, host);
    const final = await req("GET", ep, player);
    assert.equal(final.current, "");
    assert.match(final.reason, /所有玩家角色阵亡/);
    await req("POST", tp + "/end", host, {});
    await req("GET", loot, player, undefined, 409);
    await req("GET", ep, host, undefined, 409);
    const ended = await overview(player);
    assert.deepEqual([ended.active, ended.completed, ended.battles], [0, 1, 3]);
    assert.equal((await overview(host)).battles, 3);
    await run("quickAttack", {}, player, 409);

    const legacy = await create("2014", player, "旧版战士", { exhaustion: 2 });
    assert.deepEqual([legacy.values.str, legacy.values.walkFeet], [16, 15]);
    assert.equal(legacy.values.boost1, undefined);
    const old = await req(
      "POST",
      "/tables",
      host,
      { module: dnd5e.id, ruleSet: "2014", title: "旧路" },
      201,
    );
    const route = `/tables/${old.id}`;
    assert.equal(
      (await req("POST", route + "/join", player, { sheetId: hero.id }, 400))
        .code,
      "TABLE_RULE_MISMATCH",
    );
    await req("POST", route + "/join", player, { sheetId: legacy.id });
    await req(
      "POST",
      `/sheets/${legacy.id}/actions/assignScores`,
      player,
      { tableId: old.id, params: { confirm: true } },
      201,
    );
    assert.equal(
      (await req("GET", `/sheets/${legacy.id}`, player)).values.str,
      16,
    );
    await req("POST", route + "/sheets", host, { sheetId: wrongNpc.id });
    const tactical = route + "/tactical";
    let grid = await req("GET", tactical, host);
    async function move(action: object) {
      grid = await req("POST", tactical, host, {
        version: grid.version,
        action,
      });
    }
    const blank = Array(65).fill(0);
    await move({
      op: "settings",
      settings: { ...grid.settings, enabled: true },
    });
    await move({
      op: "publish",
      scenes: [
        {
          id: "pass",
          name: "山口",
          width: 13,
          height: 5,
          ground: Array(65).fill(1),
          rugs: blank,
          objects: blank,
          props: blank,
          blocked: blank,
        },
      ],
    });
    await move({ op: "deploy", scene: "pass", id: legacy.id, x: 1, y: 2 });
    await move({ op: "deploy", scene: "pass", id: wrongNpc.id, x: 3, y: 2 });
    await req("POST", route + "/start", host, {});
    const oldBattle = "/dnd5e" + route + "/encounter";
    const placed = [
      { id: legacy.id, faction: "甲", surprised: true },
      { id: wrongNpc.id, faction: "乙", surprised: false },
    ];
    await req(
      "POST",
      oldBattle,
      host,
      {
        ...start,
        version: 0,
        fighters: placed,
        boardVersion: grid.version - 1,
      },
      409,
    );
    await req(
      "POST",
      oldBattle,
      host,
      {
        ...start,
        version: 0,
        fighters: placed.map((f) => ({ ...f, x: 1, y: 2 })),
      },
      409,
    );
    let first = await req("POST", oldBattle, host, {
      version: 0,
      ...start,
      fighters: placed,
      boardVersion: grid.version,
    });
    assert.ok(first.board && !first.paused);
    const suspend = { version: first.version, op: "pause", paused: true };
    await req("POST", oldBattle, player, suspend, 403);
    const paused = await req("POST", oldBattle, host, suspend);
    assert.ok(paused.paused);
    await req(
      "POST",
      oldBattle,
      host,
      { version: paused.version, op: "next" },
      409,
    );
    await move({ op: "manage", id: wrongNpc.id, hidden: true });
    const redacted = await req("GET", oldBattle, player);
    assert.doesNotMatch(
      JSON.stringify(redacted),
      /旧版守卫|"x":|"y":|boardVersion/,
    );
    assert.deepEqual(redacted.fighters.map((f: { id: string }) => f.id), playerSight ? [legacy.id] : []);
    await req(
      "POST",
      oldBattle,
      host,
      { version: paused.version, op: "pause", paused: false },
      409,
    );
    await move({ op: "manage", id: wrongNpc.id, hidden: false });
    await move({ op: "move", id: wrongNpc.id, scene: "pass", x: 4, y: 3 });
    first = await req("POST", oldBattle, host, {
      version: paused.version,
      op: "pause",
      paused: false,
      mode: "manual",
    });
    assert.equal(
      first.fighters.find((f: { id: string }) => f.id === wrongNpc.id).x,
      4,
    );
    assert.equal(first.current, paused.current);
    const react = async (status: number) =>
      req(
        "POST",
        `/sheets/${legacy.id}/actions/spend`,
        player,
        { tableId: old.id, params: { cost: "spentReaction" } },
        status,
      );
    await react(409);
    if (first.current !== legacy.id)
      first = await req("POST", oldBattle, host, {
        version: first.version,
        op: "next",
      });
    assert.equal(first.current, legacy.id);
    await react(409);
    const after = await req("POST", oldBattle, host, {
      version: first.version,
      op: "next",
    });
    await react(201);
    let next = after;
    if (next.current !== legacy.id)
      next = await req("POST", oldBattle, host, {
        version: next.version,
        op: "next",
      });
    const viewer = await req("GET", oldBattle, player);
    if (!playerSight) {
      assert.deepEqual(viewer.fighters, []);
      assert.equal(viewer.turn, undefined);
      assert.equal(viewer.current, "hidden");
    }
    const operator = playerSight ? player : host;
    const current = playerSight ? viewer : await req("GET", oldBattle, host);
    assert.equal(current.turn.actor, legacy.id);
    const hit = {
      version: next.version,
      op: "strike",
      actor: legacy.id,
      target: wrongNpc.id,
      cardVersion: current.turn.cardVersion,
      boardVersion: grid.version,
    };
    if (!playerSight) await req("POST", oldBattle, player, hit, 403);
    await req("POST", oldBattle, operator, hit, 409);
    await move({ op: "move", id: wrongNpc.id, scene: "pass", x: 2, y: 2 });
    await req("POST", oldBattle, operator, hit, 409);
    const adjacent = { ...hit, boardVersion: grid.version };
    if (!playerSight) await req("POST", oldBattle, player, adjacent, 403);
    const struck = await req("POST", oldBattle, operator, adjacent);
    assert.equal(struck.turn.attack, false);
    assert.equal(struck.turn.action, false);
    await req("POST", oldBattle, host, { version: struck.version, op: "exit" });
    await req(
      "POST",
      `/sheets/${legacy.id}/actions/longRest`,
      player,
      { tableId: old.id },
      201,
    );
    assert.equal(
      (await req("GET", `/sheets/${legacy.id}`, player)).values.exhaustion,
      1,
    );
    assert.equal((await read()).classId, "cleric");
    await req("POST", route + "/end", host, {});
  },
);
