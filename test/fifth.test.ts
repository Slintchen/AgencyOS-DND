import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import fifth from "../index.js";
import { buildApp } from "@host/app";

test("远征手册 · 单模块双版、车卡与实桌裁定、地图、施法和休息", { timeout: 90000 }, async (t) => {
  const dbName = `triangle_fifth_${randomUUID().replaceAll("-", "")}`;
  const { app, db } = await buildApp({
    dbName,
    mongoUri: process.env.TEST_MONGODB_URI!,
    logger: false,
    installed: [fifth],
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
    method: "GET" | "POST" | "PATCH",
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
    assert.equal(response.statusCode, status, `${method} ${path}: ${response.body.slice(0, 600)}`);
    return status >= 400 ? response.json().error : response.json().data;
  };
  const account = async (displayName: string) =>
    (
      await req(
        "POST",
        "/auth/register",
        "",
        { displayName, email: `${randomUUID()}@fifth.test`, password: randomUUID() },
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
      { module: fifth.id, kind: `adventurer${year}`, name, values },
      201,
    );
  const hero = await create("2024", player, "松针", { journal: "私密日志" });
  const path = `/sheets/${hero.id}`;
  const read = async (token = player) => (await req("GET", path, token)).values;
  const change = (values: object, token = player) => req("PATCH", path, token, { values });
  assert.deepEqual(
    [hero.values.str, hero.values.hp, hero.values.ac, hero.values.walkFeet],
    [17, 12, 18, 30],
  );
  const npc = await create("2024", host, "岩壁守卫", { diesAtZero: true });
  const ally = await create("2024", other, "随行者");
  const table = await req(
    "POST",
    "/tables",
    host,
    { module: fifth.id, ruleSet: "2024", title: "山口" },
    201,
  );
  assert.equal(table.ruleSet, "2024");
  assert.equal(hero.kind, "adventurer2024");
  const wrong = await create("2014", player, "旧版先锋");
  const wrongNpc = await create("2014", host, "旧版守卫");
  const tp = `/tables/${table.id}`;
  const run = (action: string, params: object = {}, token = player, status = 201, item?: string) =>
    req(
      "POST",
      `${path}/actions/${action}`,
      token,
      { tableId: table.id, params, ...(item ? { item } : {}) },
      status,
    );
  assert.equal(
    (await req("POST", tp + "/join", player, { sheetId: wrong.id }, 400)).code,
    "TABLE_RULE_MISMATCH",
  );
  assert.equal(
    (await req("POST", tp + "/sheets", host, { sheetId: wrongNpc.id }, 400)).code,
    "TABLE_RULE_MISMATCH",
  );
  await req("PATCH", path, player, { kind: "adventurer2014" }, 400);
  await req("POST", tp + "/join", player, {}, 400);
  await req("POST", tp + "/join", player, { sheetId: hero.id });
  await req("POST", tp + "/join", other, { sheetId: ally.id });
  await req("POST", tp + "/sheets", host, { sheetId: npc.id });
  await change({ dmNotes: "只有主持" }, host);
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
  assert.equal(board.cards.find((c: { id: string }) => c.id === npc.id).bars[0].see, "hosts");
  assert.deepEqual(
    (await map(player)).cards.map((c: { id: string }) => c.id),
    [hero.id],
  );
  await req("POST", tp + "/start", host, {});
  await run("assignScores", { confirm: true }, player, 409);
  await run("ruling", { decision: "不应发送" }, player, 403);
  await run("takeDamage", { amount: 1 }, other, 403);
  assert.match((await run("ruling", { decision: "掩体有效" }, host)).messages[0].text, /掩体有效/);
  await run("rollInitiative");
  assert.ok((await read()).initiativeRoll >= 3);
  const attack = await run("quickAttack", { mode: "adv", targetAc: 14 });
  assert.equal(attack.rolls.length, 2);
  assert.doesNotMatch(JSON.stringify(attack), /私密日志|只有主持/);
  await run("quickDamage", { critical: true });
  await run("rollSkill", { skill: "athletics", dc: 12 });
  await run("rollSave", { ability: "dex" });
  await run("spend");
  assert.equal((await run("spend", {}, player, 409)).code, "FIFTH_RULE");
  await run("beginTurn");
  await run("grantTempHp", { amount: 3 });
  await run("takeDamage", { amount: 15 }, host);
  const down = (await map(player)).cards[0];
  assert.deepEqual([down.bars[0].current, down.movement, down.down], [0, 0, true]);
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
  await req("POST", tp + "/end", host, {});
  await run("quickAttack", {}, player, 409);

  const legacy = await create("2014", player, "旧版战士", { exhaustion: 2 });
  assert.deepEqual([legacy.values.str, legacy.values.walkFeet], [16, 15]);
  assert.equal(legacy.values.boost1, undefined);
  const old = await req(
    "POST",
    "/tables",
    host,
    { module: fifth.id, ruleSet: "2014", title: "旧路" },
    201,
  );
  const route = `/tables/${old.id}`;
  assert.equal(
    (await req("POST", route + "/join", player, { sheetId: hero.id }, 400)).code,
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
  assert.equal((await req("GET", `/sheets/${legacy.id}`, player)).values.str, 16);
  await req("POST", route + "/start", host, {});
  await req("POST", `/sheets/${legacy.id}/actions/longRest`, player, { tableId: old.id }, 201);
  assert.equal((await req("GET", `/sheets/${legacy.id}`, player)).values.exhaustion, 1);
  assert.equal((await read()).classId, "cleric");
  await req("POST", route + "/end", host, {});
});
