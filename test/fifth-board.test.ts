import assert from "node:assert/strict";
import test from "node:test";
import type {
  AutoCombatAdapter,
  ModuleContext,
  ModuleSheet,
  SheetActionCall,
} from "@agencyos/module-sdk";
import { act } from "../automation.js";
import { begin, type Fighter } from "../battle.js";
import { encounters } from "../encounters.js";

function fighter(id: string, x: number, npc = false): Fighter {
  return {
    id,
    name: id,
    faction: id,
    npc,
    x,
    y: x,
    surprised: false,
    initiative: 0,
    bonus: 0,
    hp: 10,
    dead: false,
    disabled: false,
    speed: 30,
  };
}

function card(id: string): ModuleSheet {
  return {
    id,
    module: "dnd5e",
    ownerId: id === pc ? "player" : "dm",
    name: id === pc ? "游侠" : "山猫",
    kind: "adventurer2024",
    version: 1,
    values: {
      level: 1,
      con: 10,
      str: 12,
      dex: 10,
      damage: 0,
      tempHp: 0,
      exhaustion: 0,
      mainWeapon: "club",
    },
    computed: { initiative: 0, walkFeet: 30, ac: 10 },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

test("Board NPC waits for the DM without moving or rolling, even with tied distant targets", () => {
  const encounter = begin(
    [fighter("wolf", 1, true), fighter("a", 5), { ...fighter("b", 5), y: 1 }],
    "2024",
    "npc",
    () => 10,
  );
  encounter.board = true;
  const cards = new Map(encounter.fighters.map(({ id }) => [id, card(id)]));
  const before = structuredClone(encounter.fighters);
  act(encounter, cards, () => assert.fail("Nothing is in range"));
  assert.deepEqual(encounter.fighters, before);
  assert.equal(encounter.paused, true);
  assert.equal(encounter.current, "wolf");
  assert.match(encounter.log.at(-1)!, /沙盘/);
});

const pc = "b959697b-1412-43bf-b788-78f4fe802aaa";
const npc = "cefb54c4-4c46-4d17-8a5b-1feb8eaa8fe7";
const start = {
  op: "start",
  mode: "manual",
  fighters: [
    { id: npc, faction: "敌方", surprised: false },
    { id: pc, faction: "旅团", surprised: false },
  ],
};
type Board = Awaited<ReturnType<NonNullable<ModuleContext["tactical"]>["board"]>>;
type Snapshot = {
  version: number;
  advanced?: { difficulty: { estimateKey: string; canSettle: boolean; settled: boolean } };
  turn?: { actor: string; cardVersion: number; attack: boolean };
  board: boolean;
  paused: boolean;
  boardVersion?: number;
  boardIssue?: string;
  current: string;
  round: number;
  mode: string;
  log: string[];
  roster: { id: string; token?: { x: number; y: number; scene: string; hidden: boolean } }[];
  fighters: { id: string; x?: number; y?: number }[];
};
type Handler = (r: {
  user: { id: string };
  params: { id: string };
  body?: object;
}) => Promise<{ data: Snapshot }>;

// Exercise the module routes with a deterministic, in-memory SDK boundary.
async function room(visibleTokens?: (id: string, user: string) => Promise<{
  version: number;
  ids: string[];
} | null>) {
  const table = {
    id: "table",
    hostIds: ["dm"],
    status: "active",
    ruleSet: "2024",
    seats: [{ sheetId: pc, userId: "player" }],
    npcs: [{ sheetId: npc, userId: "dm" }],
  };
  const board = {
    version: 4,
    tokens: [
      { id: pc, x: 2, y: 3, scene: "secret", hidden: false },
      { id: npc, x: 5, y: 4, scene: "secret", hidden: false },
    ],
  };
  const maps = { read: (): Board => structuredClone(board) };
  const cards = [pc, npc].map(card);
  let get!: Handler, post!: Handler;
  let record: { version: number; pending?: unknown[] } | undefined;
  const effects = { rolls: 0, updates: 0 };
  const collection = {
    findOne: async () => structuredClone(record),
    updateOne: async (_: unknown, change: { $set?: { version: number }; $unset?: object }) => {
      if (change.$set) record = structuredClone(change.$set);
      if (change.$unset && record) delete record.pending;
      return { matchedCount: 1 };
    },
  };
  const api = await encounters({
    app: {
      get: (url: string, fn: Handler) => {
        if (url.endsWith("/encounter")) get = fn;
      },
      post: (_: string, _options: unknown, fn: Handler) => {
        post = fn;
      },
    },
    storage: { collection: () => collection },
    tables: {
      find: async (user: { id: string }) => [
        { table, access: { host: user.id === "dm", member: true } },
      ],
    },
    tactical: { board: async () => maps.read(), invalidate: () => {}, visibleTokens },
    sheets: {
      platform: {
        withWork: async (
          _id: string,
          _actor: unknown,
          _write: boolean,
          work: () => Promise<boolean>,
        ) => work(),
      },
      get: async (id: string) => structuredClone(cards.find((c) => c.id === id)),
      update: async (id: string, patch: object) => {
        effects.updates++;
        const card = cards.find((c) => c.id === id)!;
        Object.assign(card.values, patch);
        card.version++;
      },
    },
    dice: {
      registerModule: () => ({
        recover: async () => {},
        settleCommitted: async () => {},
        batch: () => ({
          drafts: [],
          roll: () => {
            effects.rolls++;
            return { total: 1 };
          },
        }),
      }),
    },
    autoCombat: {
      async drain<S, A>(s: S, adapter: AutoCombatAdapter<S, A>) {
        for (let i = 0; i < 4 && adapter.running(s); i++) {
          const draft = await adapter.prepare(s);
          const action = adapter.decide(draft);
          if (action === null) break;
          await adapter.apply(draft, action);
          s = await adapter.save(s, draft, "auto");
        }
        return s;
      },
    },
  } as unknown as ModuleContext);
  const req = (id: string) => ({ user: { id }, params: { id: table.id } });
  return {
    board,
    maps,
    cards,
    effects,
    read: async (id = "dm") => (await get(req(id))).data,
    send: async (body: object, id = "dm") =>
      (await post({ ...req(id), body: { version: record?.version ?? 0, ...body } })).data,
    guard: () =>
      api.guard({ table, sheet: cards[0], action: "beginTurn" } as unknown as SheetActionCall),
  };
}

test("XP confirmation follows the refreshed end shown after an external sheet edit", async () => {
  const { read, send, cards, effects } = await room();
  const running = await send(start);
  const settle = (view: Snapshot) => send({
    op: "settleXp", boardVersion: view.boardVersion, estimateKey: view.advanced!.difficulty.estimateKey,
    outcome: "victory", totalXp: 25, note: "核对战果", confirm: true,
  });
  await assert.rejects(settle(running), /结束战斗/);
  const enemy = cards.find((c) => c.id === npc)!;
  enemy.values.damage = 999;
  enemy.version++;
  const finished = await read();
  assert.equal(finished.current, "");
  assert.equal(finished.advanced!.difficulty.canSettle, true);
  await assert.rejects(settle(running), /估算已变化/);
  const before = { ...effects };
  const settled = await settle(finished);
  assert.equal(settled.advanced!.difficulty.settled, true);
  assert.equal(settled.log.filter((line) => line.startsWith("战斗结束")).length, 1);
  await assert.rejects(settle(settled), /已经确认/);
  assert.deepEqual(effects, before);
});

test("Withdrawal cannot make historical names visible even when every remaining token is seen", async () => {
  const { read, send, board } = await room(async () => ({ version: 4, ids: [pc] }));
  await send(start);
  await send({ op: "narrate", kind: "scene", text: "雾里传来脚步声" });
  await send({ op: "pause", paused: true });
  assert.match((await read()).log.join(""), /山猫/);
  board.tokens[1].hidden = true;
  await send({ op: "withdraw", target: npc, boardVersion: 4, cardVersion: 2, reason: "隐匿" });
  const after = await read("player");
  assert.deepEqual(after.fighters.map((f) => f.id), [pc]);
  assert.match(after.log.join(""), /脚步声/);
  assert.doesNotMatch(JSON.stringify(after), /山猫|隐匿|pendingTurn/);
  const add = { op: "reinforce", target: npc, boardVersion: 4, cardVersion: 2,
    faction: "敌方", initiative: 18, reason: "伏击" };
  await assert.rejects(send(add), /隐藏/);
  board.tokens[1].hidden = false;
  board.tokens[1].scene = "other";
  await assert.rejects(send(add), /同一场景/);
  board.tokens[1].scene = "secret";
  board.version++;
  await assert.rejects(send(add), /进度已变化/);
});

test("Only the DM sees board squares; no manual position or stale coordinate fallback", async () => {
  const { board, read, send } = await room();
  const initial = await read();
  assert.equal(initial.board, true);
  assert.equal(initial.boardVersion, 4);
  assert.equal(initial.roster[0].token?.x, 2);
  const battle = await send(start);
  assert.equal(battle.fighters[0].x, 5);
  board.tokens[1].x = 9;
  assert.equal((await read()).fighters[0].x, 9);
  await assert.rejects(send({ op: "position", id: npc, x: 1, y: 2 }), /沙盘/);
  const player = await read("player");
  assert.deepEqual(player.roster, []);
  // This fixture models SDK 0.3.8: board(), but no player visibility query.
  assert.deepEqual(player.fighters, []);
  assert.doesNotMatch(JSON.stringify(player), /"x"|"y"|secret|boardVersion/);
  board.tokens[1].hidden = true;
  assert.doesNotMatch(JSON.stringify(await read("player")), /山猫|cefb54c4/);
  assert.match((await read()).boardIssue!, /隐藏/);
  await assert.rejects(send({ op: "next" }), /隐藏/);
  await send({ op: "narrate", kind: "result", text: "谈判开始" });
  const publicLog = (await read("player")).log.join(" ");
  assert.match(publicLog, /谈判开始/);
  assert.doesNotMatch(publicLog, /山猫|cefb54c4/);
});

test("Only a matching player visibility snapshot can reveal an NPC on the board", async () => {
  const sight = { version: 4, ids: [pc, npc] };
  const { board, read, send } = await room(async (id, user) => {
    assert.equal(id, "table");
    assert.equal(user, "player");
    return sight;
  });
  await send(start);
  const view = await read("player");
  assert.ok(view.fighters.some((f) => f.id === npc));
  assert.doesNotMatch(JSON.stringify(view), /"x"|"y"|secret|boardVersion/);
  board.version++;
  assert.deepEqual((await read("player")).fighters, []);
  sight.version = board.version;
  sight.ids = [pc];
  assert.doesNotMatch(JSON.stringify(await read("player")), /山猫|cefb54c4/);
});

test("A visible player can strike only a visible NPC on the current board", async () => {
  const sight = { version: 4, ids: [pc] };
  const { board, read, send, effects } = await room(async () => sight);
  board.tokens[1].x = 3;
  await send(start);
  await send({ op: "next" });
  const turn = (await read("player")).turn!;
  assert.equal(turn.actor, pc);
  const hit = {
    op: "strike", actor: pc, target: npc,
    cardVersion: turn.cardVersion, boardVersion: board.version,
  };
  const before = { ...effects };
  await assert.rejects(send(hit, "player"), /可见/);
  assert.deepEqual(effects, before);
  sight.ids.push(npc);
  const struck = await send(hit, "player");
  assert.equal(struck.turn?.attack, false);
  assert.equal(effects.rolls, before.rolls + 1);
});

test("Reject stale DM screens and a board changed after rolling, before saving any effects", async () => {
  const { board, maps, effects, send, read } = await room();
  await assert.rejects(send({ ...start, boardVersion: 3 }), { code: "DND5E_VERSION" });
  board.tokens[1].scene = "other";
  await assert.rejects(send(start), /场景/);
  board.tokens[1].scene = "secret";
  board.tokens[1].hidden = true;
  await assert.rejects(send(start), /隐藏/);
  board.tokens[1].hidden = false;
  const manual = { ...start, fighters: start.fighters.map((f, x) => ({ ...f, x, y: 0 })) };
  await assert.rejects(send(manual), /沙盘/);
  assert.equal(effects.rolls, 0);
  maps.read = () => ({ ...structuredClone(board), version: effects.rolls ? 5 : 4 });
  await assert.rejects(send({ ...start, boardVersion: 4 }), { code: "DND5E_VERSION" });
  assert.equal(effects.updates, 0);
  assert.equal((await read()).version, 0);
  await send(start);
  maps.read = () => null;
  await assert.rejects(send({ op: "next" }), /沙盘/);
  assert.equal((await send({ op: "exit" })).current, "");
  assert.equal((await send(manual)).board, false);
});

test("Pausing freezes the initiative cursor and lifts sheet turn restrictions, with or without a map", async () => {
  for (const mapped of [true, false]) {
    const { maps, effects, send, guard } = await room();
    if (!mapped) maps.read = () => null;
    const initial = await send(
      mapped ? start : { ...start, fighters: start.fighters.map((f, x) => ({ ...f, x, y: 0 })) },
    );
    await assert.rejects(guard(), /主持推进/);
    const pause = { op: "pause", paused: true };
    await assert.rejects(send(pause, "player"), { code: "DND5E_FORBIDDEN" });
    const before = { ...effects };
    const stopped = await send(pause);
    assert.equal(stopped.paused, true);
    assert.equal(stopped.current, initial.current);
    await guard();
    await assert.rejects(send({ op: "next" }), /暂停/);
    await assert.rejects(send({ op: "mode", mode: "npc" }), /暂停/);
    await send({ op: "narrate", kind: "intent", text: "要求谈判" }, "player");
    if (!mapped) await send({ op: "position", id: npc, x: 3, y: 4 });
    const resumed = await send({ op: "pause", paused: false });
    assert.equal(resumed.current, initial.current);
    assert.equal(resumed.paused, false);
    assert.deepEqual(effects, before);
    await assert.rejects(guard(), /主持推进/);
    await send(pause);
    const exit = await send({ op: "exit" });
    assert.equal(exit.paused, false);
    assert.equal(exit.current, "");
  }
});

test("Out-of-range NPC waits on its own turn; DM can resume after moving or take over", async () => {
  for (const manual of [false, true]) {
    const { board, effects, send } = await room();
    const waiting = await send({ ...start, mode: "npc" });
    assert.equal(waiting.current, npc);
    assert.equal(waiting.paused, true);
    assert.equal(waiting.mode, "npc");
    assert.equal(effects.rolls, 2);
    if (!manual) {
      board.tokens[1].x = 3;
      board.version++;
    }
    const resumed = await send({
      op: "pause",
      paused: false,
      boardVersion: board.version,
      ...(manual ? { mode: "manual" } : {}),
    });
    assert.equal(resumed.paused, false);
    assert.equal(resumed.current, manual ? npc : pc);
    assert.equal(resumed.mode, manual ? "manual" : "npc");
    assert.equal(effects.rolls, manual ? 2 : 3);
  }
});
