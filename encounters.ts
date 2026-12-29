import {
  ApiError,
  type AuthUser,
  type DiceRollDoc,
  type GenericTable,
  type ModuleContext,
  type ModuleSheet,
  type SheetActionCall,
} from "@agencyos/module-sdk";
import {
  advance,
  begin,
  checkEnd,
  surprisedTurn,
  takesTurn,
  type Battle,
  type Fighter,
} from "./battle.js";
import {
  moduleId,
  overviewPath,
  parseCommand,
  path,
  type Command,
  type RulingRecord,
} from "./encounter-api.js";
import { history, overview, startHistory, type BattleSummary } from "./overview.js";
import { reinforce, resumeSuccessor, withdraw } from "./roster.js";
import { act } from "./automation.js";
import { battleBoard } from "./battle-board.js";
import { fail, penalty, rows, type Edition } from "./core.js";
import { applyRuling, matchesPatch } from "./rulings.js";
import { health } from "./vitality.js";
import { execute, preview, type Turn } from "./turn.js";
import {
  clearSpells,
  endTurnSpells,
  held,
  tickSpells,
} from "./combat-spells.js";
import { tickTalents } from "./talents.js";
import { rechargeMonster } from "./monster-actions.js";
import { legendaryOptions, useLegendary } from "./legendary.js";
import { clearStrategy, setStrategy, strategyView } from "./strategy.js";
import {
  pauseForSummons, releaseSummon, summon, summonView, withdrawSummons,
} from "./summons.js";
import { difficultyView, settleXp } from "./difficulty.js";

type Change = { id: string; version: number; patch: Record<string, unknown> };
// Some hosts expose board() without a per-player visibility query.
type EncounterMap = NonNullable<ModuleContext["tactical"]> & {
  visibleTokens?(tableId: string, userId: string): Promise<{
    version: number;
    ids: readonly string[];
  } | null>;
};
type State = {
  _id: string;
  history?: ReturnType<typeof startHistory>;
  version: number;
  b: Battle;
  rulings?: RulingRecord[];
  pendingRuling?: { record: RulingRecord; after: Battle; cleanup?: boolean };
  pending?: Change[];
  _pendingDice?: DiceRollDoc[];
};
const conflict = () =>
  new ApiError(409, "DND5E_VERSION", "冒险进度已变化，请刷新后再操作。");
const forbidden = () =>
  new ApiError(
    403,
    "DND5E_FORBIDDEN",
    "只有本桌主持或获准的玩家可执行该操作。",
  );
const empty = (table: GenericTable): State => ({
  _id: table.id,
  version: 0,
  b: {
    edition: table.ruleSet as Edition,
    mode: "manual",
    round: 0,
    current: "",
    reason: "",
    log: [],
    fighters: [],
  },
});
const route = "/api/v1" + path.replace("{id}", ":id");
function stats(card: ModuleSheet, edition: Edition) {
  const { hp, dead, incapacitated } = health(card.values, edition);
  return {
    hp,
    dead,
    disabled: incapacitated,
    speed: Number(card.computed.walkFeet),
    bonus: Number(card.computed.initiative) - penalty(card.values, edition),
    exhausted: Number(card.values.exhaustion) > 0,
  };
}
function rulingTarget(card: ModuleSheet, edition: Edition) {
  return {
    cardVersion: card.version,
    hpMax: health(card.values, edition).hpMax,
    tempHp: card.values.tempHp,
    conditions: rows(card.values, "conditions").map(({ id, kind }) => ({ id, kind })),
  };
}
function seated(table: GenericTable) {
  return [
    ...table.seats.map((s) => ({ ...s, npc: false })),
    ...table.npcs.map((s) => ({ ...s, npc: true })),
  ];
}
function refresh(b: Battle, cards: Map<string, ModuleSheet>) {
  if (!b.current) return;
  for (const f of b.fighters) {
    const card = cards.get(f.id);
    if (!card) {
      if (b.paused) continue;
      b.current = "";
      b.reason = "参战卡已离桌，请重新确认遭遇。";
      return;
    }
    Object.assign(f, stats(card, b.edition));
  }
  if (!b.paused) checkEnd(b);
}
function position(b: Battle, cmd: Extract<Command, { op: "position" }>) {
  const actor = b.fighters.find((f) => f.id === cmd.id);
  if (
    !actor ||
    b.fighters.some(
      (f) => f !== actor && !f.dead && f.x === cmd.x && f.y === cmd.y,
    )
  )
    fail("找不到参战者或位置已被占用。");
  actor.x = cmd.x;
  actor.y = cmd.y;
  b.log.push(`${actor.name} 移至 (${actor.x}, ${actor.y})。`);
}
export async function encounters(ctx: ModuleContext) {
  const collection = ctx.storage.collection<State>(`${moduleId}Encounters`);
  const dice = ctx.dice.registerModule();
  await dice.recover(collection);
  const driver = ctx.autoCombat!;
  const tactical: EncounterMap | undefined = ctx.tactical;
  const readBoard = async (id: string) =>
    (await tactical?.board?.(id)) ?? null;
  // A GM's board snapshot is not evidence that a player can see the same target.
  async function sight(
    id: string,
    user: AuthUser,
    host: boolean,
    b: Battle,
    snapshot: Awaited<ReturnType<typeof readBoard>>,
  ) {
    if (host || (!b.board && !snapshot))
      return new Set(b.fighters.map((f) => f.id));
    if (!snapshot) return new Set<string>();
    const seen = await tactical?.visibleTokens?.(id, user.id);
    const ids = new Set(seen?.version === snapshot.version ? seen.ids : []);
    return new Set(snapshot.tokens.filter((t) => !t.hidden && ids.has(t.id)).map((t) => t.id));
  }
  function controls(
    table: GenericTable,
    user: AuthUser,
    host: boolean,
    actor: string,
  ) {
    return (
      host ||
      table.seats.some((s) => s.sheetId === actor && s.userId === user.id)
    );
  }
  async function access(user: AuthUser, id: string) {
    const [entry] = await ctx.tables.find(user, [id]);
    if (!entry || (!entry.access.host && !entry.access.member))
      throw forbidden();
    if (entry.table.status !== "active")
      fail("请先开始本桌，已结束的桌不可继续。");
    return entry;
  }
  async function load(table: GenericTable, ids?: Set<string>) {
    const cards = new Map<string, ModuleSheet>();
    await Promise.all(
      seated(table)
        .filter((s) => !ids || ids.has(s.sheetId))
        .map(async (s) => {
          const card = await ctx.sheets.get(s.sheetId);
          if (
            card?.ownerId === s.userId &&
            card.kind === `adventurer${table.ruleSet}`
          )
            cards.set(s.sheetId, card);
        }),
    );
    return cards;
  }
  async function view(user: AuthUser, id: string) {
    const {
      table,
      access: { host },
    } = await access(user, id);
    const state = (await collection.findOne({ _id: id })) ?? empty(table);
    const { b, version } = state;
    const cards = await load(
      table,
      host ? undefined : new Set(b.fighters.map((f) => f.id)),
    );
    if (!state.pending?.length) {
      refresh(b, cards);
      pauseForSummons(b);
    }
    const snapshot = await readBoard(id);
    const board = battleBoard(snapshot, b);
    const bound = board.active || b.board;
    const seen = await sight(id, user, host, b, snapshot);
    const visible = (id: string) =>
      host || !bound || (board.token(id)?.hidden === false && seen.has(id));
    const fighters = b.fighters.filter((f) => visible(f.id));
    // Historical entries are plain text; never try to redact by matching a name.
    const publicFrom =
      fighters.length === b.fighters.length
        ? (b.publicFrom ?? 0)
        : b.log.length;
    const issue =
      board.active && b.current ? board.issue(b.fighters) : undefined;
    const boardIssue = host ? issue : undefined;
    if (b.current && board.active && !issue)
      for (const f of b.fighters) Object.assign(f, board.position(f));
    const advanced = host && !state.pending?.length ? {
      difficulty: difficultyView(b, cards),
      ...(b.current ? {
        strategy: strategyView(b, cards),
        summons: summonView(b, cards, new Set(table.npcs.map((s) => s.sheetId))),
        ...(!issue ? { legendary: legendaryOptions(b, cards, seen) } : {}),
      } : {}),
    } : undefined;
    let turn;
    if (
      b.current &&
      !b.paused &&
      !issue &&
      !state.pending?.length &&
      controls(table, user, host, b.current) &&
      seen.has(b.current)
    ) {
      const actor = b.fighters.find((f) => f.id === b.current)!;
      const readonly = (): never => {
        throw new Error("Read-only turn preview");
      };
      turn = preview({
        b,
        actor,
        card: cards.get(actor.id)!,
        cards,
        visible: seen,
        roll: readonly,
        patch: readonly,
      }, host);
    }
    const roster = host
      ? seated(table)
          .filter((s) => cards.has(s.sheetId))
          .map((s) => ({
            id: s.sheetId,
            name: cards.get(s.sheetId)!.name,
            npc: s.npc,
            ...(b.current && b.paused && !state.pending?.length
              ? { cardVersion: cards.get(s.sheetId)!.version } : {}),
            ...(snapshot && board.token(s.sheetId)
              ? { token: board.token(s.sheetId) }
              : {}),
          }))
      : [];
    return {
      data: {
        version,
        mode: b.mode,
        board: board.active,
        paused: !!b.paused,
        ...(host && b.paused && b.pendingTurn ? { pendingTurn: b.pendingTurn } : {}),
        ...(snapshot && (host || turn)
          ? { boardVersion: snapshot.version }
          : {}),
        ...(turn ? { turn } : {}),
        ...(advanced ? { advanced } : {}),
        ...(boardIssue ? { boardIssue } : {}),
        round: b.round,
        current: !b.current || visible(b.current) ? b.current : "hidden",
        reason: b.reason,
        ...(host && state.rulings ? { rulings: state.rulings } : {}),
        ...(host && state.pendingRuling ? { rulingPending: true } : {}),
        log: host
          ? b.log
          : b.log.filter((_, i) => i >= publicFrom || b.narration?.includes(i)),
        roster,
        fighters: fighters.map(
          ({
            id,
            name,
            npc,
            faction,
            x,
            y,
            surprised,
            initiative,
            firstRound,
            hp,
            dead,
            disabled,
          }) => ({
            id,
            name,
            npc,
            faction,
            ...(!bound
              ? { x, y }
              : host && snapshot && board.token(id)
                ? board.position({ id })
                : {}),
            surprised,
            initiative,
            ...(firstRound !== undefined ? { firstRound } : {}),
            dead,
            disabled,
            ...(host || cards.get(id)?.ownerId === user.id ? { hp } : {}),
            ...(host && b.current && b.paused && !state.pending?.length && cards.has(id)
              ? { rulingTarget: rulingTarget(cards.get(id)!, b.edition) }
              : {}),
          }),
        ),
      },
    };
  }
  // One encounter CAS precedes every roll and sheet effect. Absolute patches are
  // fenced by their original sheet versions, including after a process restart.
  async function settle(state: State, table: GenericTable) {
    if (!state.pending?.length) return;
    let mismatch = false;
    for (const change of state.pending) {
      if (!seated(table).some((s) => s.sheetId === change.id)) {
        mismatch = true;
        continue;
      }
      const card = await ctx.sheets.get(change.id);
      if (card?.version === change.version) {
        try {
          await ctx.sheets.update(change.id, change.patch, {
            version: change.version,
          });
          continue;
        } catch (e) {
          if (!(e instanceof ApiError && e.code === "SHEET_VERSION")) throw e;
        }
      }
      const latest = await ctx.sheets.get(change.id);
      if (
        !latest ||
        (state.pendingRuling && latest.version !== change.version + 1) ||
        !matchesPatch(latest.values, change.patch)
      )
        mismatch = true;
    }
    // Ordinary rulings and reinforcements depend on a single confirmed write.
    // Withdrawal can clear several concentrations: never roll back the roster
    // after a partial cleanup or overwrite a concurrently edited sheet.
    const staged = state.pendingRuling;
    if (staged) {
      const record: RulingRecord = {
        ...staged.record,
        status: mismatch ? "conflict" : "applied",
      };
      if (mismatch && staged.cleanup) record.summary += "；已退场，请核对专注清理冲突";
      const result = await collection.updateOne(
        { _id: table.id, version: state.version, "pending.0": { $exists: true } },
        {
          $unset: { pending: "", pendingRuling: "" },
          ...(!mismatch || staged.cleanup ? { $set: { b: staged.after } } : {}),
          $push: { rulings: { $each: [record], $slice: -120 } },
        },
      );
      ctx.tactical?.invalidate(table.id);
      if (mismatch || !result.matchedCount) throw conflict();
      return;
    }
    if (mismatch) {
      state.b.mode = "manual";
      state.b.log.push(
        "卡片已被其他操作修改，部分效果未写入；已停止自律，请主持核对生命和回合标记。",
      );
    }
    await collection.updateOne(
      { _id: table.id, version: state.version, "pending.0": { $exists: true } },
      {
        $unset: { pending: "" },
        ...(mismatch ? { $set: { b: state.b } } : {}),
      },
    );
    ctx.tactical?.invalidate(table.id);
  }
  async function perform(user: AuthUser, id: string, cmd: Command) {
    const {
      table,
      access: { host },
    } = await access(user, id);
    const action = "actor" in cmd ? cmd : undefined;
    const advanced = cmd.op === "legendary" || cmd.op === "strategy" || cmd.op === "settleXp" ||
      cmd.op === "summon" || cmd.op === "releaseSummon";
    if (advanced && !host) throw forbidden();
    if ((cmd.op === "monster" || cmd.op === "rule") && !host) throw forbidden();
    if (
      action
        ? !controls(table, user, host, action.actor)
        : !host && (cmd.op !== "narrate" || cmd.kind !== "intent")
    )
      throw forbidden();
    const state = (await collection.findOne({ _id: id })) ?? empty(table);
    if (state.version !== cmd.version) throw conflict();
    if (state.pending?.length) {
      if (!host) throw conflict();
      await settle(state, table);
      throw conflict();
    }
    const cards = await load(table);
    const batch = dice.batch();
    const roll = (expression: string, purpose: string) =>
      batch.roll({
        tableId: id,
        actorId: user.id,
        expression,
        purpose,
        // On a map, even a roll's purpose can identify an unseen combatant.
        visibility: board.active ? "hosts" : "table",
      }).total;
    const changes = new Map<string, Change>();
    function patch(card: ModuleSheet, values: Record<string, unknown>) {
      const change = changes.get(card.id) ?? {
        id: card.id,
        version: card.version,
        patch: {},
      };
      Object.assign(change.patch, values);
      Object.assign(card.values, values);
      changes.set(card.id, change);
    }
    let b = state.b;
    const wasRunning = !!b.current;
    // An out-of-band sheet edit can invalidate the bond between two requests.
    // Apply the same pause as GET before validating any operation on the roster.
    if (b.summons?.length) {
      refresh(b, cards);
      pauseForSummons(b);
    }
    if (cmd.op === "pause") {
      if (!wasRunning) fail("当前不在战斗中。");
      if (!!b.paused === cmd.paused)
        fail(cmd.paused ? "战斗已暂停。" : "战斗尚未暂停。");
      if (cmd.paused && cmd.mode) fail("请在恢复战斗时选择模式。");
      b.paused = cmd.paused;
    }
    if (b.paused && (action || cmd.op === "next" || cmd.op === "mode" || cmd.op === "legendary"))
      fail("战斗已暂停，请先恢复。");
    refresh(b, cards);
    if (pauseForSummons(b) && cmd.op === "pause" && !cmd.paused)
      fail("请先解除或解散到期的召唤物。");
    const snapshot = await readBoard(id);
    const board = battleBoard(snapshot, b);
    if (advanced && (cmd.boardVersion !== snapshot?.version || (board.active && !snapshot)))
      throw conflict();
    if (b.current && board.active) b.board = true;
    if (
      action &&
      (!b.current ||
        action.actor !== b.current ||
        action.boardVersion !== snapshot?.version ||
        cards.get(action.actor)?.version !== action.cardVersion)
    )
      throw conflict();
    if (
      "boardVersion" in cmd &&
      cmd.boardVersion !== undefined &&
      snapshot?.version !== cmd.boardVersion
    )
      throw conflict();
    if (board.active && cmd.op === "position") fail("请直接在沙盘移动棋子。");
    if (
      board.active &&
      (action ||
        cmd.op === "legendary" ||
        cmd.op === "start" ||
        cmd.op === "mode" ||
        cmd.op === "next" ||
        (cmd.op === "pause" && !cmd.paused))
    ) {
      if (
        cmd.op === "start" &&
        cmd.fighters.some((f) => f.x !== undefined || f.y !== undefined)
      )
        fail("参战位置由沙盘确定，请勿手填坐标。");
      const issue = board.issue(cmd.op === "start" ? cmd.fighters : b.fighters);
      if (issue) fail(host ? issue : "沙盘状态已变化，请主持检查参战棋子。");
      if (cmd.op !== "start") {
        for (const fighter of b.fighters)
          Object.assign(fighter, board.position(fighter));
      }
    }
    function turnFor(
      b: Battle,
      id = b.current,
      visible = new Set(b.fighters.map((f) => f.id)),
    ): Turn {
      const actor = b.fighters.find((f) => f.id === id);
      const card = cards.get(id);
      if (!actor || !card) fail("参战卡已变化，请主持确认。");
      return { b, actor, card, cards, visible, roll, patch };
    }
    function finishTurn(b: Battle) {
      endTurnSpells(turnFor(b));
      advance(b);
    }
    // A legacy record only has its last roster. Freeze that lower bound before
    // editing it, without crediting another start to anyone.
    const legacyHistory = !state.history && (cmd.op === "reinforce" || cmd.op === "withdraw" ||
      cmd.op === "summon" || cmd.op === "releaseSummon")
      ? history(table, state) : undefined;
    let drive = false;
    let ruling: RulingRecord | undefined;
    if (cmd.op === "settleXp") {
      // GET also refreshes from live sheets. If that ended the encounter,
      // commit the end and the reviewed award together in this version's CAS.
      settleXp(b, cards, cmd, user.id);
    } else if (cmd.op === "narrate") {
      const actor = host
        ? "主持"
        : (cards.get(
            table.seats.find((s) => s.userId === user.id)?.sheetId ?? "",
          )?.name ?? "玩家");
      (b.narration ??= []).push(b.log.length);
      b.log.push(
        `${{ scene: "环境", intent: "宣言", result: "裁定" }[cmd.kind]} · ${actor}：${cmd.text}`,
      );
    } else if (cmd.op === "start") {
      if (b.current) fail("当前战斗还未结束。");
      const participants: Fighter[] = cmd.fighters.map((f) => {
        const card = cards.get(f.id);
        if (!card) fail("只能选择本桌同版角色卡。");
        return {
          ...f,
          ...board.position(f),
          name: card.name,
          npc: table.npcs.some((s) => s.sheetId === f.id),
          initiative: 0,
          ...stats(card, b.edition),
        };
      });
      if (
        new Set(participants.map((f) => f.id)).size !== participants.length ||
        new Set(participants.map((f) => `${f.x},${f.y}`)).size !==
          participants.length
      )
        fail("参战者或位置重复。");
      if (
        !participants.some((f) => !f.npc && !f.dead) ||
        new Set(
          participants.filter((f) => !f.dead && f.hp > 0).map((f) => f.faction),
        ).size < 2
      )
        fail("需要至少一位存活玩家及两个可战阵营。");
      const previous = b;
      b = begin(participants, b.edition, cmd.mode, (purpose) =>
        roll("1d20", purpose),
      );
      b.board = board.active;
      if (previous.xpLedger) b.xpLedger = previous.xpLedger;
      b.narration = previous.narration ?? [];
      // A new roster no longer tells us which previous combatants are hidden.
      b.publicFrom =
        previous.board || b.board
          ? previous.log.length
          : (previous.publicFrom ?? 0);
      b.log.unshift(...previous.log, "战斗开始");
      for (const f of b.fighters)
        patch(cards.get(f.id)!, {
          initiativeRoll: f.initiative,
          spentReaction: false,
        });
      drive = true;
    } else if (!wasRunning) fail("当前不在战斗中。");
    else if (cmd.op === "strategy") {
      if (!b.current || !b.paused) fail("请先暂停战斗，再调整策略。");
      if (cards.get(cmd.target)?.version !== cmd.cardVersion) throw conflict();
      setStrategy(b, cards, cmd);
    } else if (cmd.op === "legendary") {
      if (!b.current || cards.get(cmd.source)?.version !== cmd.sourceVersion ||
          cards.get(cmd.target)?.version !== cmd.cardVersion) throw conflict();
      useLegendary(turnFor(b, cmd.source), cmd);
      refresh(b, cards);
    } else if (cmd.op === "rule" || cmd.op === "reinforce" || cmd.op === "withdraw" ||
               cmd.op === "summon" || cmd.op === "releaseSummon") {
      if (!b.paused) fail("请先暂停战斗，再进行主持裁定。");
      const card = cards.get(cmd.target);
      if (cmd.boardVersion !== snapshot?.version || (board.active && !snapshot) ||
          !card || card.version !== cmd.cardVersion) throw conflict();
      let summary: string;
      if (cmd.op === "reinforce" || cmd.op === "summon") {
        if (board.active) {
          if (cmd.x !== undefined || cmd.y !== undefined) fail("增援坐标由沙盘确定。");
          const issue = board.issue([...b.fighters, { id: card.id }]);
          if (issue) fail(issue);
          for (const f of b.fighters) Object.assign(f, board.position(f));
        }
        const fighter = {
          id: card.id, name: card.name, npc: table.npcs.some((s) => s.sheetId === card.id),
          initiative: cmd.initiative, faction: cmd.op === "summon" ? "" : cmd.faction, surprised: false,
          ...board.position({ id: card.id, x: cmd.x, y: cmd.y }), ...stats(card, b.edition),
        };
        if (cmd.op === "summon") {
          if (!cards.has(cmd.summoner)) throw conflict();
          summary = summon(b, fighter, cmd);
        } else summary = reinforce(b, fighter);
        patch(card, { initiativeRoll: cmd.initiative });
      } else if (cmd.op === "withdraw") {
        summary = withdraw(turnFor(b, cmd.target));
        summary += withdrawSummons(b, turnFor);
      } else if (cmd.op === "releaseSummon") {
        summary = releaseSummon(turnFor(b, cmd.target), cmd.dismiss);
      } else {
        summary = applyRuling(turnFor(b, cmd.target), cmd.change);
      }
      if (cmd.op === "withdraw" || (cmd.op === "releaseSummon" && cmd.dismiss)) {
        for (const id of cards.keys())
          if (!b.fighters.some((f) => f.id === id)) clearStrategy(b, id);
      }
      refresh(b, cards);
      ruling = {
        version: cmd.version + 1, round: b.round, hostId: user.id,
        target: cmd.target, reason: cmd.reason, summary,
        at: new Date().toISOString(), status: "applied",
      };
    } else if (action) {
      const seen = await sight(id, user, host, b, snapshot);
      if (!seen.has(action.actor)) throw forbidden();
      execute(turnFor(b, action.actor, seen), action);
      refresh(b, cards);
    } else if (b.current) {
      switch (cmd.op) {
        case "exit":
          b.current = "";
          b.paused = false;
          b.reason = "主持手动离开战斗轮";
          break;
        case "pause":
          b.log.push(
            cmd.paused ? "主持暂停了战斗，改为自由裁定。" : "主持恢复了战斗。",
          );
          if (cmd.mode) b.mode = cmd.mode;
          drive = !cmd.paused;
          break;
        case "position":
          if (
            !b.paused &&
            b.fighters.some((f) => f.id === cmd.id && held(turnFor(b), f))
          )
            fail("定身期间不能移动，请暂停后由主持裁定。");
          position(b, cmd);
          break;
        case "mode":
          b.mode = cmd.mode;
          drive = true;
          break;
        case "next":
          finishTurn(b);
          drive = true;
          break;
      }
    }
    function enterTurn(turn: Battle) {
      if (!turn.current || pauseForSummons(turn, true)) return;
      const f = turn.fighters.find((f) => f.id === turn.current)!;
      const active = turnFor(turn);
      tickSpells(active);
      tickTalents(active);
      // A resume, mode change or pending write recovery is not a new turn.
      if (f.npc) rechargeMonster(active);
      const blocked = surprisedTurn(turn, f);
      patch(cards.get(f.id)!, {
        spentAction: blocked,
        spentBonus: blocked,
        // The surprise guard expires at the end of this turn, not at the next turn.
        spentReaction: false,
      });
      turn.log.push(
        `第 ${turn.round} 轮 · ${f.name}${blocked ? " 受突袭，本回合不能移动或行动" : f.hp === 0 ? " 请核对死亡豁免" : " 的回合"}`,
      );
    }
    if (drive && (cmd.op === "next" || cmd.op === "start")) enterTurn(b);
    if (drive && cmd.op === "pause" && b.current && !b.paused) {
      const pending = resumeSuccessor(b);
      if (!takesTurn(turnFor(b).actor)) {
        // A provisional successor never entered a turn, so it gets no end save.
        if (pending) advance(b);
        else finishTurn(b);
        enterTurn(b);
      } else if (pending) enterTurn(b);
    }
    pauseForSummons(b);
    if (drive && b.mode === "npc" && b.current && !b.paused) {
      b = await driver.drain<Battle, boolean>(b, {
        running: (s) =>
          !!s.current &&
          !s.paused &&
          s.mode === "npc" &&
          !!s.fighters.find((f) => f.id === s.current)?.npc,
        prepare: async (s) => structuredClone(s),
        decide: () => true,
        apply: (s) => {
          act(s, cards, roll, patch);
          if (s.paused) return;
          refresh(s, cards);
          if (s.current && !pauseForSummons(s)) {
            finishTurn(s);
            enterTurn(s);
          }
        },
        save: async (_, s, kind) => {
          if (kind === "pause") {
            s.mode = "manual";
            s.log.push("已达自律步数上限，请主持接管。");
          }
          return s;
        },
      });
    }
    if (wasRunning && !b.current) {
      delete b.pendingTurn;
      delete b.summons;
      const remaining = b.fighters.find((f) => cards.has(f.id));
      if (remaining && b.effects?.length) clearSpells(turnFor(b, remaining.id));
      b.log.push(`战斗结束 · ${b.reason}`);
    }
    const removed = b.log.length - 120;
    if (removed > 0) {
      b.log = b.log.slice(removed);
      b.publicFrom = Math.max(0, (b.publicFrom ?? 0) - removed);
      b.narration = (b.narration ?? [])
        .filter((i) => i >= removed)
        .map((i) => i - removed);
    }
    const next: State = {
      _id: id,
      version: cmd.version + 1,
      b,
      pending: [...changes.values()],
    };
    if (ruling && changes.size) next.pendingRuling = {
      record: ruling, after: b,
      ...(cmd.op === "withdraw" || (cmd.op === "releaseSummon" && cmd.dismiss) ? { cleanup: true } : {}),
    };
    // Rolls and patches are still only drafts. Reject a moved/disabled/new map
    // before the encounter CAS makes the result durable.
    if (
      (drive || action || ruling || advanced || cmd.op === "position") &&
      (await readBoard(id))?.version !== snapshot?.version
    )
      throw conflict();
    try {
      const saved = await collection.updateOne(
        { _id: id, version: cmd.version, "pending.0": { $exists: false } },
        {
          $set: {
            version: next.version,
            ...(next.pendingRuling ? { pendingRuling: next.pendingRuling } : { b }),
            pending: next.pending,
            // Only a committed start counts, in the same CAS as the battle itself.
            ...(cmd.op === "start"
              ? { history: startHistory(table, state, b.fighters) }
              : legacyHistory ? { history: legacyHistory } : {}),
          },
          $push: {
            _pendingDice: { $each: batch.drafts },
            ...(ruling && !next.pendingRuling
              ? { rulings: { $each: [ruling], $slice: -120 } }
              : {}),
          },
        },
        { upsert: cmd.version === 0 },
      );
      if (!saved.matchedCount && !saved.upsertedCount) throw conflict();
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw conflict();
      throw e;
    }
    await dice.settleCommitted(collection, id);
    await settle(next, table);
  }
  ctx.app.get("/api/v1" + overviewPath, async (req) => ({
    data: await overview(ctx.tables, req.user, (ids, countsOnly) =>
      collection
        .find<BattleSummary>(
          { _id: { $in: ids } },
          {
            projection: {
              [`history.counts.${req.user.id}`]: 1,
              ...(!countsOnly && {
                "history.limited": 1,
                "b.fighters.id": 1,
                "b.fighters.npc": 1,
              }),
            },
          },
        )
        .toArray(),
    ),
  }));
  ctx.app.get<{ Params: { id: string } }>(route, (req) =>
    view(req.user, req.params.id),
  );
  ctx.app.post<{ Params: { id: string } }>(
    route,
    { bodyLimit: 32768 },
    async (req) => {
      const { id } = req.params;
      const cmd = parseCommand(req.body);
      const {
        table,
        access: { host },
      } = await access(req.user, id);
      const seat = table.seats.find((s) => host || s.userId === req.user.id);
      if (!seat) fail("请先让玩家带卡入座。");
      const done = await ctx.sheets.platform.withWork(
        id,
        {
          actorId: req.user.id,
          sheetId: seat.sheetId,
          role: host ? "host" : "owner",
          seat: "player",
        },
        true,
        async () => {
          await perform(req.user, id, cmd);
          return true;
        },
      );
      if (!done) throw forbidden();
      return view(req.user, id);
    },
  );
  return {
    async guard(call: SheetActionCall) {
      const state = await collection.findOne({ _id: call.table.id });
      if (state?.pending?.length) throw conflict();
      const b = state?.b;
      if (!b?.current || b.paused) return;
      const f = b.fighters.find((f) => f.id === call.sheet.id);
      if (!f) return;
      if (call.action === "beginTurn" || call.action === "rollInitiative")
        fail("战斗中由主持推进先攻，自动刷新回合。");
      const combatAction = ["quickAttack", "weaponAttack", "castSpell", "spend"].includes(call.action);
      if (combatAction && (f.firstRound ?? 1) > b.round)
        fail("增援角色从下一轮开始行动或反应。");
      if (
        call.action === "spend" &&
        call.params.cost !== "spentReaction" &&
        b.current !== f.id
      )
        fail("还未轮到该角色。");
      if (
        surprisedTurn(b, f) &&
        b.fighters.indexOf(f) >=
          b.fighters.findIndex((a) => a.id === b.current) &&
        combatAction
      )
        fail("2014：受突袭者首回合结束前无法行动或反应。");
    },
    async changed(table: GenericTable) {
      const state = await collection.findOne({
        _id: table.id,
        "pending.0": { $exists: false },
      });
      if (!state?.b.current) return;
      refresh(
        state.b,
        await load(table, new Set(state.b.fighters.map((f) => f.id))),
      );
      if (!state.b.current) {
        state.b.log.push(`战斗结束 · ${state.b.reason}`);
        await collection.updateOne(
          { _id: table.id, version: state.version },
          { $set: { b: state.b }, $inc: { version: 1 } },
        );
      }
    },
  };
}
