import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { ApiError, type ModuleContext } from "@agencyos/module-sdk";
import { sheetTemplateOf, valueSchema } from "@host/sheets";
import dnd5e from "../index.js";
import { parseLoot, type LootView } from "../loot-api.js";
import { registerLoot } from "../loot.js";
import type { Plan } from "../settlement.js";

const actor = randomUUID();
const { kinds } = sheetTemplateOf(dnd5e.sheets, true);
const other = randomUUID();
const item = { name: "同名戒指", qty: 2 };
const preview = { op: "preview", actor, items: [item] };
const ring = () => ({
  id: randomUUID(),
  name: item.name,
  quantity: 1,
  magicEffect: "defenseBracers",
  equipped: true,
  attuned: true,
  lb: 1,
  note: "私稿",
});
const stock = (view: LootView, id: string = actor) => view.players.find((p) => p.id === id)?.items;
const stale = { code: "DND5E_VERSION" };
const denied = { code: "DND5E_FORBIDDEN" };
const invalid = { code: "DND5E_LOOT_RULE" };
type Handler = (
  req: { user: { id: string }; params: { id: string }; body?: object },
  reply: { header(name: string, value: string): void },
) => Promise<{ data: LootView }>;

// Simulate only the Mongo equality predicates and dotted updates used by these
// handlers. Ledger and sheet snapshots are independent, as are their failures.
async function fixture(ruleSet = "2024") {
  const table = {
    id: randomUUID(),
    ruleSet,
    status: "active",
    participantIds: ["a", "b"],
    seats: [
      { sheetId: actor, userId: "a" },
      { sheetId: other, userId: "b" },
    ],
  };
  const cards = table.seats.map(({ sheetId, userId }) => ({
    id: sheetId,
    ownerId: userId,
    name: userId,
    module: "dnd5e",
    kind: `adventurer${ruleSet}`,
    version: 17,
    values: { inventory: [ring()], gold: 10 },
  }));
  const card = cards[0];
  const inventory = kinds
    .find((kind) => kind.id === card.kind)
    ?.groups.flatMap((group) => group.fields)
    .find((field) => field.id === "inventory");
  assert.ok(inventory);
  const schema = valueSchema(inventory);
  const hooks = { before() {}, after() {}, writes: 0, failReceipt: false };
  const handlers = new Map<string, Handler>();
  const register = (method: string) => (_path: string, fn: Handler) => handlers.set(method, fn);
  const doc = {
    version: 4,
    previews: {} as Record<string, Plan>,
    pool: [],
    offers: [],
    inventory: { [actor]: [item, { name: "金币", qty: 1 }] },
  };
  const path = `previews.${actor}`;
  const collection = {
    async findOne() {
      return structuredClone(doc);
    },
    async updateOne(filter: Record<string, unknown>, { $set }: { $set: Record<string, unknown> }) {
      if (
        filter.version !== doc.version ||
        (filter[`${path}.id`] && filter[`${path}.id`] !== doc.previews[actor]?.id)
      )
        return { matchedCount: 0 };
      if (hooks.failReceipt && hooks.writes) throw Error("ledger offline");
      if ($set[path]) doc.previews[actor] = structuredClone($set[path]) as Plan;
      else Object.assign(doc, structuredClone($set));
      return { matchedCount: 1 };
    },
  };
  await registerLoot({
    app: { get: register("get"), post: register("post") },
    storage: { collection: () => collection },
    tables: {
      async find({ id }: { id: string }) {
        return [
          { table, access: { member: table.participantIds.includes(id), host: id === "dm" } },
        ];
      },
    },
    sheets: {
      async get(id: string) {
        return structuredClone(cards.find((c) => c.id === id));
      },
      async update(id: string, patch: typeof card.values, opts: { version: number }) {
        assert.equal(id, actor);
        assert.deepEqual(Object.keys(patch), ["inventory"]);
        schema.parse(patch.inventory);
        hooks.before();
        if (opts.version !== card.version) throw new ApiError(409, "SHEET_VERSION", "卡已变化");
        Object.assign(card.values, structuredClone(patch));
        card.version++;
        hooks.writes++;
        hooks.after();
        return structuredClone(card);
      },
    },
  } as unknown as ModuleContext);
  async function send(command?: object, user = "a") {
    const fn = handlers.get(command ? "post" : "get")!;
    const body = command && { version: doc.version, ...command };
    const response = await fn(
      { user: { id: user }, params: { id: table.id }, body },
      { header() {} },
    );
    return response.data;
  }
  async function prepare() {
    const { version, preview: plan } = await send(preview);
    assert.ok(plan);
    return { version, op: "confirm", actor, id: plan.id, cardVersion: plan.cardVersion };
  }
  return { send, prepare, card, hooks, table, doc };
}

for (const edition of ["2014", "2024"]) {
  test(`${edition}：勾选部分数量、本人确认、同名独立追加，不动原卡钱币和装备`, async () => {
    const { send, card, hooks } = await fixture(edition);
    const original = structuredClone(card.values.inventory[0]);
    const items = [
      { name: item.name, qty: 1 },
      { name: "金币", qty: 1 },
    ];
    const v = await send({ ...preview, items });
    assert.deepEqual(v.preview, { id: v.preview?.id, before: 1, after: 3, items, cardVersion: 17 });
    assert.equal(v.version, 4);
    assert.equal((await send()).preview, undefined);
    assert.deepEqual(stock(v), [item, items[1]]);
    assert.equal(hooks.writes, 0);
    const confirm = { op: "confirm", version: 4, actor, id: v.preview!.id, cardVersion: 17 };
    await assert.rejects(send(confirm, "dm"), denied);
    await assert.rejects(send(confirm, "b"), denied);
    await assert.rejects(send({ ...confirm, actor: other }, "b"), stale);
    const done = await send(confirm);
    assert.deepEqual(done.settlement, { id: confirm.id, status: "applied", items });
    assert.deepEqual(stock(done), [items[0]]);
    assert.deepEqual(card.values.inventory[0], original);
    assert.equal(card.values.gold, 10);
    assert.equal(new Set(card.values.inventory.map((r) => r.id)).size, 3);
    assert.deepEqual(
      card.values.inventory.slice(1).map(({ id: _, ...row }) => row),
      items.map(({ name, qty }) => ({
        name,
        quantity: qty,
        lb: 0,
        magicEffect: "none",
        equipped: false,
        attuned: false,
        note: "",
      })),
    );
    assert.equal((await send(confirm)).version, done.version);
    assert.equal(hooks.writes, 1);
    for (const user of ["dm", "a", "b"]) {
      const view = await send(undefined, user);
      assert.equal(!!view.settlement, user === "a");
      assert.doesNotMatch(JSON.stringify(view), /私稿|rowIds|ownerId/);
    }
  });
}

test("拒绝空选、重名、超量、超背包容量、替换预览和伪造卡版本", async () => {
  const { send, prepare, card, hooks } = await fixture();
  for (const items of [[], [item, { ...item, name: ` ${item.name} ` }], [{ ...item, qty: 0 }]])
    assert.throws(() => parseLoot({ version: 4, ...preview, items }), { code: "DND5E_LOOT" });
  await assert.rejects(send({ ...preview, items: [{ ...item, qty: 3 }] }), invalid);
  const replaced = await prepare();
  const confirm = await prepare();
  await assert.rejects(send(replaced), stale);
  await assert.rejects(send({ ...confirm, items: [item] }), { code: "DND5E_LOOT" });
  await assert.rejects(send({ ...confirm, cardVersion: 16 }), stale);
  card.version++;
  await assert.rejects(send(confirm), stale);
  await assert.rejects(send({ ...confirm, cardVersion: card.version }), stale);
  card.values.inventory = Array.from({ length: 100 }, ring);
  await assert.rejects(send(preview), invalid);
  assert.equal((await send()).version, 4);
  assert.equal(hooks.writes, 0);
});

test("写卡后丢确认，即使另改了卡，重读凭行号核实；重试不会二次发放", async () => {
  const { send, prepare, hooks, card } = await fixture();
  const confirm = await prepare();
  hooks.after = () => {
    throw Error("lost ack");
  };
  await assert.rejects(send(confirm), /lost ack/);
  card.version++;
  assert.equal((await send()).settlement?.status, "applied");
  assert.equal((await send(confirm)).settlement?.status, "applied");
  assert.equal(card.values.inventory.length, 2);
  assert.equal(hooks.writes, 1);
});

test("回执落盘失败后原样重发确认，核对已有行而不是再次写卡", async () => {
  const { send, prepare, hooks } = await fixture();
  const confirm = await prepare();
  hooks.failReceipt = true;
  await assert.rejects(send(confirm), /ledger offline/);
  hooks.failReceipt = false;
  const result = await send(confirm);
  assert.equal(result.settlement?.status, "applied");
  assert.equal(
    stock(result)?.some((x) => x.name === item.name),
    false,
  );
  assert.equal(hooks.writes, 1);
});

test("双端同时确认同一预览，只扣一份库存、追加一行", async () => {
  const { send, prepare, hooks, card } = await fixture();
  const confirm = await prepare();
  const replies = await Promise.allSettled([send(confirm), send(confirm)]);
  assert.ok(replies.some((r) => r.status === "fulfilled"));
  for (const reply of replies) {
    if (reply.status === "rejected") assert.equal(reply.reason.code, stale.code);
  }
  const done = await send(confirm);
  assert.equal(done.settlement?.status, "applied");
  assert.equal(
    stock(done)?.some((x) => x.name === item.name),
    false,
  );
  assert.equal(card.values.inventory.length, 2);
  assert.equal(hooks.writes, 1);
});

test("写卡前断线，GET 不写，本人续办前复核身份，预留期间不能交易", async () => {
  const { send, prepare, hooks, table } = await fixture();
  const confirm = await prepare();
  hooks.before = () => {
    throw Error("disconnected");
  };
  await assert.rejects(send(confirm), /disconnected/);
  const recover = { op: "recover", id: confirm.id, actor };
  assert.equal((await send()).settlement?.status, "pending");
  await assert.rejects(send({ op: "offer", actor, to: other, give: item }), invalid);
  await assert.rejects(send(preview), invalid);
  await assert.rejects(send(recover, "b"), denied);
  table.participantIds = ["b"];
  await assert.rejects(send(recover), denied);
  table.participantIds.push("a");
  assert.equal(hooks.writes, 0);
  hooks.before = () => {};
  assert.equal((await send(recover)).settlement?.status, "applied");
  assert.equal(hooks.writes, 1);
});

test("卡在落笔时抢先更新，确认冲突后只退一次库存，不覆盖卡", async () => {
  const { send, prepare, hooks, card } = await fixture();
  const confirm = await prepare();
  hooks.before = () => {
    card.version++;
    card.values.inventory = [];
  };
  const result = await send(confirm);
  assert.equal(result.settlement?.status, "conflict");
  assert.deepEqual(
    stock(await send(confirm))?.find((x) => x.name === item.name),
    item,
  );
  assert.equal(hooks.writes, 0);
  assert.deepEqual(card.values.inventory, []);
});

test("丢确认后又删除新行，无法证明未写入，隔离待核对而非自动退款", async () => {
  const { send, prepare, hooks, card } = await fixture();
  const confirm = await prepare();
  hooks.after = () => {
    throw Error("lost ack");
  };
  await assert.rejects(send(confirm), /lost ack/);
  card.values.inventory.pop();
  card.version++;
  assert.equal((await send()).settlement?.status, "review");
  assert.equal(
    stock(await send(confirm))?.some((x) => x.name === item.name),
    false,
  );
  await assert.rejects(send(preview), invalid);
  assert.equal(hooks.writes, 1);
});

test("同一堆物品同时写回和接受交易，双方连同背包只有一份", async () => {
  for (const tradeFirst of [true, false]) {
    const { send, prepare, hooks, card } = await fixture();
    const offer = await send({ op: "offer", actor, give: item, to: other });
    const confirm = await prepare();
    const trade = () => send({ op: "accept", actor: other, id: offer.offers[0].id }, "b");
    const results = await Promise.allSettled(
      tradeFirst ? [trade(), send(confirm)] : [send(confirm), trade()],
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    const final = await send(undefined, "dm");
    const amount = (id: string) => stock(final, id)?.find((x) => x.name === item.name)?.qty ?? 0;
    assert.equal(amount(actor) + amount(other) + (card.values.inventory[1]?.quantity ?? 0), 2);
    assert.equal(hooks.writes, tradeFirst ? 0 : 1);
  }
});
