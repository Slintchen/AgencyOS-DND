import type { AuthUser, GenericTable, ModuleContext } from "@agencyos/module-sdk";
import type { Fighter } from "./battle.js";
import { moduleId, type Overview } from "./encounter-api.js";

const limit = 1000;
type Roster = Pick<Fighter, "id" | "npc">[];
type BattleHistory = { counts: Record<string, number>; limited: boolean };
export type BattleSummary = {
  _id: string;
  b?: { fighters: Roster };
  history?: Partial<BattleHistory>;
};

function players(table: GenericTable, fighters: Roster) {
  const cards = new Set(fighters.filter((f) => !f.npc).map((f) => f.id));
  return table.seats.filter((s) => cards.has(s.sheetId)).map((s) => s.userId);
}

export function history(table: GenericTable, record: BattleSummary): BattleHistory {
  if (record.history)
    return { counts: record.history.counts ?? {}, limited: !!record.history.limited };
  // Before counters, only the last roster survived. Never infer a previous host
  // from today's host or count starts in the truncated, partly user-written log.
  const fighters = record.b?.fighters ?? [];
  return {
    counts: Object.fromEntries(players(table, fighters).map((id) => [id, 1])),
    limited: fighters.length > 0,
  };
}

export function startHistory(table: GenericTable, previous: BattleSummary, fighters: Roster) {
  const prior = history(table, previous);
  const counts = { ...prior.counts };
  for (const id of new Set([...table.hostIds, ...players(table, fighters)]))
    counts[id] = (counts[id] ?? 0) + 1;
  return { counts, limited: prior.limited };
}

export async function overview(
  tables: Pick<ModuleContext["tables"], "involving">,
  user: AuthUser,
  read: (ids: string[], countsOnly: boolean) => Promise<BattleSummary[]>,
): Promise<Overview> {
  // SDK order is updatedAt descending. Former players and creators who
  // handed off a table may also be present; never show those tables.
  const entries = await tables.involving(user, { limit });
  const recent: Overview["recent"] = [];
  const cards = new Set<string>();
  const started = new Map<string, GenericTable>();
  const transferred: string[] = [];
  let active = 0,
    completed = 0,
    dungeons = 0,
    battles = 0;
  let limited = entries.length >= limit;
  for (const { table, access } of entries) {
    if (table.module !== moduleId) continue;
    if (table.createdBy === user.id) dungeons++;
    if (!access.host && !access.member) {
      // Only the creator's own already recorded count survives a handoff.
      if (table.createdBy === user.id) transferred.push(table.id);
      continue;
    }
    if (recent.length < 6)
      recent.push({
        id: table.id,
        title: table.title,
        edition: table.ruleSet ?? "",
        status: table.status,
        host: access.host,
        updatedAt: table.updatedAt.toISOString(),
      });
    // A recruiting table may end without ever starting.
    if (!table.startedAt || table.status === "recruiting") continue;
    started.set(table.id, table);
    const seat = access.member && table.seats.find((s) => s.userId === user.id);
    if (!seat) continue;
    cards.add(seat.sheetId);
    if (table.status === "ended") completed++;
    else active++;
  }
  if (started.size) {
    for (const record of await read([...started.keys()], false)) {
      const table = started.get(record._id);
      if (!table) continue;
      const tally = history(table, record);
      battles += tally.counts[user.id] ?? 0;
      limited ||= tally.limited;
    }
  }
  if (transferred.length) {
    for (const record of await read(transferred, true))
      battles += record.history?.counts?.[user.id] ?? 0;
  }
  return {
    adventures: active + completed,
    lives: cards.size,
    battles,
    dungeons,
    completed,
    active,
    limited,
    recent,
  };
}
