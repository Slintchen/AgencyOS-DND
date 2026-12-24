import assert from "node:assert/strict";
import test from "node:test";
import type { AuthUser, GenericTable, GenericTableEntry } from "@agencyos/module-sdk";
import { contract } from "../encounter-api.js";
import { overview, startHistory, type BattleSummary } from "../overview.js";

const me: AuthUser = { id: "me", email: "me@example.org", displayName: "甲", role: "gm" };
const time = new Date("2026-01-02T03:04:05.000Z");
const seats = [
  { userId: "me", sheetId: "hero" },
  { userId: "friend", sheetId: "ally" },
];
const roster = [
  { id: "hero", npc: false },
  { id: "monster", npc: true },
];

function entry(id: string, overrides: Partial<GenericTable> = {}): GenericTableEntry {
  const table: GenericTable = {
    id,
    module: "dnd5e",
    kind: "adventure",
    ruleSet: "2024",
    title: `桌 ${id}`,
    summary: "不公开",
    status: "active",
    hostIds: ["host"],
    participantIds: ["me", "friend"],
    playedIds: ["me", "friend"],
    private: true,
    seats,
    npcs: [{ userId: "npc-owner", sheetId: "monster" }],
    createdBy: "host",
    createdAt: time,
    updatedAt: time,
    startedAt: time,
    endedAt: null,
    version: 1,
    ...overrides,
  };
  const host = table.hostIds.includes(me.id),
    member = table.participantIds.includes(me.id);
  return { table, access: { host, member, played: member, viewer: true, secrets: host } };
}

function tables(entries: GenericTableEntry[]) {
  return {
    async involving(user: AuthUser, options?: { limit?: number }) {
      assert.equal(user, me);
      assert.deepEqual(options, { limit: 1000 });
      return entries;
    },
  };
}

test("overview is a GET-only module contract with no user selector", async () => {
  const routes = ((await contract()).routes ?? []).filter((r) => r.path === "/dnd5e/overview");
  assert.deepEqual(
    routes.map((r) => r.method),
    ["get"],
  );
  assert.equal(routes[0].requestBody, undefined);
  assert.equal(routes[0].response?.additionalProperties, false);
});

test("counts started player seats, distinct lives and creations, never cancelled starts or NPCs", async () => {
  const hosted = { participantIds: ["friend"], seats: seats.slice(1), hostIds: ["me"] };
  const result = await overview(
    tables([
      entry("now"),
      entry("then", { status: "ended", endedAt: time }),
      entry("old", { ruleSet: "2014", seats: [{ userId: "me", sheetId: "mage" }] }),
      entry("cancelled", { status: "ended", startedAt: null, endedAt: time }),
      entry("waiting", { ...hosted, status: "recruiting", startedAt: null, createdBy: "me" }),
      entry("inherited", { ...hosted, ruleSet: undefined }),
      entry("further", { ...hosted, createdBy: "me" }),
    ]),
    me,
    async (ids, countsOnly): Promise<BattleSummary[]> => {
      assert.equal(countsOnly, false);
      assert.deepEqual(ids, ["now", "then", "old", "inherited", "further"]);
      return [
        { _id: "now", history: { counts: { me: 2, friend: 20 } } },
        { _id: "then", history: { counts: { friend: 30 } } },
        { _id: "further", history: { counts: { me: 1 } } },
        { _id: "unrelated", history: { counts: { me: 50 } } },
      ];
    },
  );
  const { recent, ...totals } = result;
  assert.deepEqual(totals, {
    adventures: 3,
    lives: 2,
    battles: 3,
    dungeons: 2,
    completed: 1,
    active: 2,
    limited: false,
  });
  assert.deepEqual(
    recent.map((r) => r.id),
    ["now", "then", "old", "cancelled", "waiting", "inherited"],
  );
  assert.deepEqual(recent[5], {
    id: "inherited",
    title: "桌 inherited",
    edition: "",
    status: "active",
    host: true,
    updatedAt: time.toISOString(),
  });
  assert.equal(JSON.stringify(result).includes("friend"), false);
});

test("observer access and previous membership do not expose tables; a creator retains only personal counts", async () => {
  const left = { seats: seats.slice(1), participantIds: ["friend"] };
  const result = await overview(
    tables([
      entry("left", left),
      entry("transferred", { ...left, createdBy: "me" }),
      entry("elsewhere", { module: "other", createdBy: "me" }),
    ]),
    me,
    async (ids, countsOnly) => {
      assert.equal(countsOnly, true);
      assert.deepEqual(ids, ["transferred"]);
      return [{ _id: "transferred", history: { counts: { me: 4 } } }];
    },
  );
  assert.deepEqual(result, {
    adventures: 0,
    lives: 0,
    battles: 4,
    dungeons: 1,
    completed: 0,
    active: 0,
    limited: false,
    recent: [],
  });
});

test("each start credits its actual players and hosts once, and retrying the same version is stable", () => {
  const { table } = entry("battle");
  const initial = { _id: table.id, b: { fighters: [] } };
  const first = startHistory(table, initial, roster);
  assert.deepEqual(first, { counts: { me: 1, host: 1 }, limited: false });
  const previous = { ...initial, history: first };
  const next = () =>
    startHistory({ ...table, hostIds: ["newHost"] }, previous, [
      ...roster,
      { id: "ally", npc: false },
    ]);
  assert.deepEqual(next(), { counts: { me: 2, host: 1, newHost: 1, friend: 1 }, limited: false });
  assert.deepEqual(next(), next());
  assert.equal(previous.history.counts.me, 1);
});

test("legacy last roster is a lower bound, carried forward once without guessing the old host", async () => {
  const item = entry("legacy");
  const old: BattleSummary = { _id: item.table.id, b: { fighters: roster } };
  const summary = (record: BattleSummary) => overview(tables([item]), me, async () => [record]);
  assert.equal((await summary(old)).battles, 1);
  assert.equal((await summary(old)).limited, true);
  const history = startHistory(item.table, old, roster);
  assert.deepEqual(history, { counts: { me: 2, host: 1 }, limited: true });
  assert.equal((await summary({ ...old, history })).battles, 2);
  assert.equal((await summary({ ...old, b: { fighters: [] } })).limited, false);
});

test("the SDK cap is reported even when all entries are filtered, with no unscoped encounter query", async () => {
  const never = async () => assert.fail("unexpected encounter query");
  const left = entry("left", { participantIds: [], seats: [] });
  assert.equal((await overview(tables(Array(1000).fill(left)), me, never)).limited, true);
  assert.equal((await overview(tables([]), me, never)).limited, false);
});
