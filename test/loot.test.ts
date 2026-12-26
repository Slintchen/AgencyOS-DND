import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { ModuleContext } from "@agencyos/module-sdk";
import { lootRoutes, parseLoot, type LootView } from "../loot-api.js";
import { registerLoot } from "../loot.js";

const [alice, bob, eve, npc] = Array.from({ length: 4 }, () => randomUUID());
const item = (name: string, qty = 1) => ({ name, qty });
const coin = item("金币");
const gem = item("宝石");
const inventory = (v: LootView, id: string) => v.players.find((p) => p.id === id)?.items;
type Handler = (
  req: { user: { id: string }; params: { id: string }; body?: unknown },
  reply: { header(name: string, value: string): void },
) => Promise<{ data: LootView }>;

// Use the registered handlers directly. As in Mongo, reads are independent snapshots;
// a failed compare-and-set never mutates the persisted document.
async function fixture(ruleSet = "2024") {
  const handlers = new Map<string, Handler>();
  const ids = [alice, bob, eve];
  const cards = [alice, bob, eve, npc].map((id, i) => ({
    id,
    ownerId: ["a", "b", "e", "dm"][i],
    name: ["艾莉", "鲍勃", "伊芙", "隐秘怪物"][i],
    module: "dnd5e",
    kind: `adventurer${ruleSet}`,
    values: { secret: "私有原稿" },
  }));
  const table = {
    id: randomUUID(),
    status: "active",
    ruleSet,
    participantIds: ["a", "b", "e"],
    seats: ids.map((sheetId, i) => ({ sheetId, userId: cards[i].ownerId })),
    npcs: [{ sheetId: npc, userId: "dm" }],
  };
  const hosts = new Set(["dm"]);
  const docs = new Map<string, { version: number }>();
  const collection = {
    async findOne({ _id }: { _id: string }) {
      return structuredClone(docs.get(_id));
    },
    async updateOne(
      filter: { _id: string; version: number },
      update: { $set: { version: number } },
      options: { upsert: boolean },
    ) {
      const old = docs.get(filter._id);
      assert.equal("_id" in update.$set, false);
      assert.equal(update.$set.version, filter.version + 1);
      if (old?.version !== filter.version) {
        if (!options.upsert) return { matchedCount: 0, upsertedCount: 0 };
        if (old) throw Object.assign(new Error("duplicate key"), { code: 11000 });
      }
      docs.set(filter._id, structuredClone(update.$set));
      return old ? { matchedCount: 1 } : { upsertedCount: 1 };
    },
  };
  const register = (method: string) => (path: string, handler: Handler) => {
    assert.equal(path, "/api/v1/dnd5e/tables/:id/loot");
    handlers.set(method, handler);
  };
  await registerLoot({
    app: { get: register("get"), post: register("post") },
    storage: { collection: () => collection },
    tables: {
      async find({ id }: { id: string }, [key]: string[]) {
        const access = {
          host: hosts.has(id),
          member: table.participantIds.includes(id),
          secrets: true,
        };
        return key === table.id ? [{ table, access }] : [];
      },
    },
    sheets: {
      async get(id: string) {
        return cards.find((c) => c.id === id);
      },
    },
  } as unknown as ModuleContext);
  async function request(user: string, body?: unknown, id = table.id) {
    let cache = "";
    const handler = handlers.get(body === undefined ? "get" : "post")!;
    const response = await handler(
      { user: { id: user }, params: { id }, body },
      {
        header(name, value) {
          if (name === "Cache-Control") cache = value;
        },
      },
    );
    assert.equal(cache, "private, no-store");
    return response.data;
  }
  function send(user: string, command: object) {
    return request(user, { version: docs.get(table.id)?.version ?? 0, ...command });
  }
  const drop = (value = coin) => send("dm", { op: "drop", item: value });
  async function grant(to: string, value = coin) {
    await drop(value);
    return send("dm", { op: "assign", to, item: value });
  }
  return { request, send, grant, drop, table, cards, hosts };
}

for (const edition of ["2014", "2024"]) {
  test(`${edition}: 池、分配、拾取、双向交换与隐私`, async () => {
    const { request, send, grant, drop, cards } = await fixture(edition);
    const before = structuredClone(cards);
    await grant(alice, item(" 金币 ", 4));
    await drop(gem);
    const pickup = await send("b", { op: "pickup", actor: bob, item: gem });
    assert.equal(pickup.me, bob);
    assert.deepEqual(pickup.pool, []);
    assert.equal(inventory(pickup, alice), undefined);
    assert.deepEqual(
      pickup.players.map((p) => p.name),
      ["艾莉", "鲍勃", "伊芙"],
    );
    const offer = { op: "offer", actor: alice, to: bob, give: item("金币", 3), want: gem };
    const proposed = await send("a", offer);
    assert.deepEqual(inventory(proposed, alice), [item("金币", 4)]);
    const [{ id }] = proposed.offers;
    const third = await request("e");
    assert.deepEqual(third.offers, []);
    assert.equal(JSON.stringify(third).includes("金币"), false);
    assert.equal(JSON.stringify(third).includes("私有原稿"), false);
    assert.deepEqual((await request("dm")).offers, proposed.offers);
    const accepted = await send("b", { op: "accept", actor: bob, id });
    assert.deepEqual(accepted.offers, []);
    assert.deepEqual(inventory(accepted, bob), [offer.give]);
    assert.deepEqual(inventory(await request("dm"), alice), [coin, gem]);
    assert.deepEqual(cards, before);
    await assert.rejects(send("b", { op: "accept", actor: bob, id }), { status: 403 });
  });
}

test("身份、当前卡、桌状态和模块边界，主持仅能以本人的玩家身份交易", async () => {
  const { request, send, grant, table, cards, hosts } = await fixture();
  await assert.rejects(request("observer"), { status: 403 });
  await assert.rejects(request("dm", undefined, randomUUID()), { status: 403 });
  await assert.rejects(send("a", { op: "drop", item: coin }), { status: 403 });
  await assert.rejects(send("a", { op: "assign", to: alice, item: coin }), { status: 403 });
  await assert.rejects(send("a", { op: "pickup", actor: bob, item: coin }), { status: 403 });
  await assert.rejects(send("dm", { op: "pickup", actor: npc, item: coin }), { status: 403 });
  await assert.rejects(send("dm", { op: "assign", to: npc, item: coin }), { status: 409 });
  await grant(alice);
  hosts.add("a");
  const {
    offers: [{ id }],
  } = await send("a", { op: "offer", actor: alice, to: bob, give: coin });
  await assert.rejects(send("a", { op: "accept", actor: bob, id }), { status: 403 });
  for (const change of [{ ownerId: "e" }, { module: "other" }, { kind: "adventurer2014" }]) {
    const original = { ...cards[0] };
    Object.assign(cards[0], change);
    assert.equal((await request("a")).me, undefined);
    assert.deepEqual((await request("b")).offers, []);
    await assert.rejects(send("b", { op: "accept", actor: bob, id }), { status: 403 });
    Object.assign(cards[0], original);
  }
  table.seats.shift();
  assert.deepEqual((await request("dm")).offers, []);
  await assert.rejects(send("b", { op: "accept", actor: bob, id }), { status: 403 });
  for (const status of ["recruiting", "ended"]) {
    table.status = status;
    await assert.rejects(request("dm"), { status: 409 });
    await assert.rejects(send("dm", { op: "drop", item: coin }), { status: 409 });
  }
});

test("报价不探测对方库存，拒绝、取消、赠送和重复承诺均不复制物品", async () => {
  const { request, send, grant } = await fixture();
  const gift = { op: "offer", actor: alice, to: bob, give: coin };
  await assert.rejects(send("a", gift), { status: 409 });
  await grant(alice);
  for (const change of [{ to: alice }, { to: npc }, { want: item(" 金币 ") }])
    await assert.rejects(send("a", { ...gift, ...change }), { status: 409 });
  const {
    offers: [{ id }],
  } = await send("a", { ...gift, want: gem });
  const initial = await request("dm");
  await assert.rejects(send("b", { op: "accept", actor: bob, id }), { status: 409 });
  await assert.rejects(send("e", { op: "accept", actor: eve, id }), { status: 403 });
  await assert.rejects(send("b", { op: "cancel", actor: bob, id }), { status: 403 });
  await assert.rejects(send("a", { op: "reject", actor: alice, id }), { status: 403 });
  assert.deepEqual(await request("dm"), initial);
  await send("b", { op: "reject", actor: bob, id });
  for (let i = 0; i < 10; i++) await send("a", gift);
  await assert.rejects(send("a", gift), { status: 409 });
  const { offers } = await request("b");
  await send("a", { op: "cancel", actor: alice, id: offers[0].id });
  await send("b", { op: "accept", actor: bob, id: offers[1].id });
  await assert.rejects(send("b", { op: "accept", actor: bob, id: offers[2].id }), { status: 409 });
  const final = await request("dm");
  assert.deepEqual(inventory(final, alice), []);
  assert.deepEqual(inventory(final, bob), [coin]);
  assert.equal(final.offers.length, 8);
});

test("并行首写、抢拾与过期重试只允许一次成功，桌间库存隔离", async () => {
  const { drop, request, send, table } = await fixture();
  async function oneWinner(promises: Promise<LootView>[]) {
    const results = await Promise.allSettled(promises);
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const failure = results.find((r) => r.status === "rejected");
    assert.equal(failure?.reason.code, "DND5E_VERSION");
  }
  await oneWinner([drop(), drop()]);
  await oneWinner([
    send("a", { op: "pickup", actor: alice, item: coin }),
    send("b", { op: "pickup", actor: bob, item: coin }),
  ]);
  await assert.rejects(send("dm", { version: 1, op: "drop", item: coin }), { status: 409 });
  const result = await request("dm");
  assert.equal(result.version, 2);
  assert.deepEqual(
    result.players.flatMap((p) => p.items ?? []),
    [coin],
  );
  table.id = randomUUID();
  const other = await request("dm");
  assert.equal(other.version, 0);
  assert.deepEqual(
    other.players.flatMap((p) => p.items ?? []),
    [],
  );
});

test("接受和取消同时发生，只结算一次且双方账目守恒", async () => {
  const { request, send, grant } = await fixture();
  await grant(alice);
  await grant(bob, gem);
  const proposed = await send("a", { op: "offer", actor: alice, to: bob, give: coin, want: gem });
  const [{ id }] = proposed.offers;
  const [accept, cancel] = await Promise.allSettled([
    send("b", { op: "accept", actor: bob, id }),
    send("a", { op: "cancel", actor: alice, id }),
  ]);
  assert.notEqual(accept.status, cancel.status);
  const final = await request("dm");
  assert.equal(final.version, proposed.version + 1);
  assert.deepEqual(final.offers, []);
  assert.deepEqual(inventory(final, alice), [accept.status === "fulfilled" ? gem : coin]);
  assert.deepEqual(inventory(final, bob), [accept.status === "fulfilled" ? coin : gem]);
});

test("接受时收件人超限，双方原有库存与报价均保留", async () => {
  const { request, send, grant } = await fixture();
  await grant(alice);
  await grant(bob, item("金币", 9999));
  await grant(bob, gem);
  await send("a", { op: "offer", actor: alice, to: bob, give: coin, want: gem });
  const before = await request("dm");
  await assert.rejects(send("b", { op: "accept", actor: bob, id: before.offers[0].id }), {
    status: 409,
  });
  assert.deepEqual(await request("dm"), before);
});

test("同名叠加与容量上限，超额时回滚池和库存", async () => {
  const { request, send, drop, grant } = await fixture();
  await grant(alice, item("金币", 9999));
  await drop();
  await drop(item(" 金币 ", 2));
  await assert.rejects(send("a", { op: "pickup", actor: alice, item: coin }), { status: 409 });
  assert.deepEqual((await request("dm")).pool, [item("金币", 3)]);
  for (let i = 0; i < 99; i++) await drop(item(String(i)));
  await assert.rejects(drop(gem), { status: 409 });
  await assert.rejects(drop(item("金币", 9999)), { status: 409 });
  assert.equal((await request("dm")).pool.length, 100);
});

test("契约注册与严格校验版本、指令、数量、名称、额外字段", () => {
  const routes = lootRoutes();
  assert.deepEqual(
    routes.map((r) => r.method),
    ["get", "post"],
  );
  assert.ok(routes.every((r) => r.path === "/dnd5e/tables/{id}/loot" && r.response));
  const valid = { version: 0, op: "drop", item: coin };
  assert.ok(routes[1].schema?.safeParse(valid).success);
  for (const change of [
    { op: "unknown" },
    { version: -1 },
    { version: undefined },
    { actor: alice },
    ...[0, -1, 0.5, 10000, NaN].map((qty) => ({ item: item("a", qty) })),
    ...["   ", "a".repeat(61), "x\n", "\u202e", "\ud800"].map((name) => ({ item: item(name) })),
    { item: { ...coin, owner: alice } },
  ])
    assert.throws(() => parseLoot({ ...valid, ...change }), { status: 400 });
});
