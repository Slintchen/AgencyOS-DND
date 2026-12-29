import type { ModuleSheet } from "@agencyos/module-sdk";
import { z } from "zod";
import type { Battle } from "./battle.js";
import { fail } from "./core.js";

const count = z.int().nonnegative();
const edition = z.enum(["2014", "2024"]);
const estimateKey = z.string().min(1).max(8192);
const decision = {
  outcome: z.enum(["victory", "defeat", "retreat", "other"]),
  totalXp: count.max(99999999),
  note: z.string().trim().min(1).max(240),
};
export const difficultyCommand = z.strictObject({
  op: z.literal("settleXp"), version: count, boardVersion: count.optional(),
  estimateKey, ...decision, confirm: z.literal(true),
});

const record = z.strictObject({
  ...decision, version: count, round: count, hostId: z.string(), at: z.iso.datetime(),
  edition, baseXp: count, partySize: count, recipients: z.array(z.uuid()).min(1).max(40),
  perCharacter: count, remainder: count,
});
export type XpRecord = z.infer<typeof record>;
const ledgerLimit = 120;
export const difficultySchema = z.strictObject({
  edition, estimateKey, partySize: count, enemies: count, baseXp: count,
  multiplier: z.number().positive(), adjustedXp: z.number().nonnegative(),
  thresholds: z.array(z.strictObject({ label: z.string(), xp: count })).max(4),
  rating: z.string(), warnings: z.array(z.string()),
  canSettle: z.boolean(), settled: z.boolean(), ledger: z.array(record).max(ledgerLimit),
});

// Optional DM estimates, not a ruling. 2014 difficulty thresholds are lower bounds;
// the 2024 budgets are upper bounds and never use a group-size multiplier.
const rules = {
  "2014": {
    labels: ["简单", "中等", "困难", "致命"],
    levels: [
      [25, 50, 75, 100], [50, 100, 150, 200], [75, 150, 225, 400],
      [125, 250, 375, 500], [250, 500, 750, 1100], [300, 600, 900, 1400],
      [350, 750, 1100, 1700], [450, 900, 1400, 2100], [550, 1100, 1600, 2400],
      [600, 1200, 1900, 2800], [800, 1600, 2400, 3600], [1000, 2000, 3000, 4500],
      [1100, 2200, 3400, 5100], [1250, 2500, 3800, 5700], [1400, 2800, 4300, 6400],
      [1600, 3200, 4800, 7200], [2000, 3900, 5900, 8800], [2100, 4200, 6300, 9500],
      [2400, 4900, 7300, 10900], [2800, 5700, 8500, 12700],
    ],
  },
  "2024": {
    labels: ["低", "中", "高"],
    levels: [
      [50, 75, 100], [100, 150, 200], [150, 225, 400], [250, 375, 500],
      [500, 750, 1100], [600, 1000, 1400], [750, 1300, 1700], [1000, 1700, 2100],
      [1300, 2000, 2600], [1600, 2300, 3100], [1900, 2900, 4100], [2200, 3700, 4700],
      [2600, 4200, 5400], [2900, 4900, 6200], [3300, 5400, 7800], [3800, 6100, 9800],
      [4500, 7200, 11700], [5000, 8700, 14200], [5500, 10700, 17200], [6400, 13200, 22000],
    ],
  },
};

// Standard CR awards coincide. Never evaluate notes, fractions or arbitrary expressions.
const awards = [
  10, 200, 450, 700, 1100, 1800, 2300, 2900, 3900, 5000, 5900,
  7200, 8400, 10000, 11500, 13000, 15000, 18000, 20000, 22000, 25000,
  33000, 41000, 50000, 62000, 75000, 90000, 105000, 120000, 135000, 155000,
];
function award(cr: unknown) {
  if (typeof cr !== "string") return;
  const value = cr.trim();
  if (value === "1/8") return 25;
  if (value === "1/4") return 50;
  if (value === "1/2") return 100;
  if (/^(?:0|[1-9]|[12]\d|30)$/.test(value)) return awards[Number(value)];
}

function legacyMultiplier(enemies: number, party: number) {
  if (!enemies || !party) return 1;
  const step = [0, 1, 2, 6, 10, 14, Infinity].findIndex((limit) => enemies <= limit);
  const shift = party < 3 ? 1 : party >= 6 ? -1 : 0;
  return [0.5, 1, 1.5, 2, 2.5, 3, 4, 5][step + shift];
}

type Cards = ReadonlyMap<string, ModuleSheet>;
export function difficultyView(b: Battle, cards: Cards): z.infer<typeof difficultySchema> {
  const rule = rules[b.edition];
  const players = b.fighters.filter((f) => !f.npc);
  const partySize = players.length;
  const sides = new Set(players.map((f) => f.faction));
  const foes = b.fighters.filter((f) => f.npc && !sides.has(f.faction));
  const enemies = foes.length;
  const warnings: string[] = [];
  const thresholds = rule.labels.map((label) => ({ label, xp: 0 }));
  const eligible = new Map<string, ModuleSheet>();
  for (const f of b.fighters) {
    const card = cards.get(f.id);
    if (card?.id === f.id && card.kind === `adventurer${b.edition}`)
      eligible.set(f.id, card);
  }
  const complete = eligible.size === b.fighters.length;
  if (!complete) warnings.push("参战卡缺失、重复或版次不符，无法结算。请核对本桌名单。");
  if (sides.size > 1) warnings.push("玩家分属不同阵营，仅统计与所有玩家敌对的 NPC。请主持核对分配。");

  let known = complete && sides.size === 1;
  for (const f of players) {
    const level = eligible.get(f.id)?.values.level;
    if (typeof level !== "number" || !Number.isInteger(level) || level < 1 || level > 20) {
      known = false;
      warnings.push(`${f.name} 的总等级无效，未计入难度预算。`);
      continue;
    }
    thresholds.forEach((entry, i) => { entry.xp += rule.levels[level - 1][i]; });
  }
  let baseXp = 0;
  let zeroCr = false;
  for (const f of foes) {
    const xp = award(eligible.get(f.id)?.values.monsterCr);
    if (xp === undefined) {
      known = false;
      warnings.push(`${f.name} 缺少标准挑战等级，未计入基础经验。`);
    } else {
      baseXp += xp;
      if (xp === 10) zeroCr = true;
    }
  }
  if (zeroCr) warnings.push("CR 0 暂按 10 XP 估算；无威胁的生物可由主持改为 0 XP。");
  if (b.fighters.some((f) => f.npc && sides.has(f.faction)))
    warnings.push("同阵营 NPC 不计入敌方经验或玩家人数。请主持核对协战影响。");
  if (b.fighters.length)
    warnings.push("仅按当前参战名单估算，含倒地者，不含已退场者。分波、弱小随从和实际奖励由主持裁定。");

  const legacy = b.edition === "2014";
  const multiplier = legacy ? legacyMultiplier(enemies, partySize) : 1;
  const adjustedXp = baseXp * multiplier;
  let rating = "待主持核对";
  if (!b.round) rating = "尚未开战";
  else if (known && !enemies) rating = "无敌方 NPC";
  else if (known) {
    rating = legacy
      ? [...thresholds].reverse().find((t) => adjustedXp >= t.xp)?.label ?? "低于简单"
      : thresholds.find((t) => baseXp <= t.xp)?.label ?? "超出高难预算";
  }

  // An encounter version alone does not cover edits to the underlying sheets.
  // This is an opaque compare-and-reject value, never a trusted input to the estimate.
  const key = JSON.stringify([b.edition, b.round, b.fighters.map((f) => {
    const card = eligible.get(f.id);
    const basis = f.npc ? award(card?.values.monsterCr) : card?.values.level;
    return [f.id, card?.version, f.npc, f.faction, basis];
  })]);
  const settled = !!b.xpSettled;
  return {
    edition: b.edition, estimateKey: key, partySize, enemies, baseXp, multiplier, adjustedXp,
    thresholds, rating, warnings, settled,
    canSettle: b.round > 0 && !b.current && !!b.reason && partySize > 0 && complete && !settled,
    ledger: (b.xpLedger ?? []).filter((entry) => entry.edition === b.edition),
  };
}

// The encounter handler checks host, version and boardVersion before the same CAS
// that stores this battle. No sheet patch, public narration, roll or automatic award.
export function settleXp(
  b: Battle, cards: Cards, cmd: z.infer<typeof difficultyCommand>, hostId: string,
): void {
  const view = difficultyView(b, cards);
  if (view.settled) fail("本场已经确认过经验，请查看主持账本。");
  if (!view.canSettle) fail("请结束战斗并核对同版参战名单，再确认经验。");
  if (cmd.estimateKey !== view.estimateKey) fail("参战卡或估算已变化，请刷新后重新确认。");
  const entry: XpRecord = {
    version: cmd.version + 1, round: b.round, hostId, at: new Date().toISOString(),
    edition: b.edition, outcome: cmd.outcome, note: cmd.note, totalXp: cmd.totalXp,
    partySize: view.partySize, baseXp: view.baseXp,
    recipients: b.fighters.filter((f) => !f.npc).map((f) => f.id),
    perCharacter: Math.floor(cmd.totalXp / view.partySize), remainder: cmd.totalXp % view.partySize,
  };
  b.xpLedger = [entry, ...view.ledger].slice(0, ledgerLimit);
  b.xpSettled = true;
}
