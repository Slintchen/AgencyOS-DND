import type { SpellEffect } from "./combat-spells.js";
import type { TalentState } from "./talents.js";
import type { LegendaryState } from "./legendary.js";
import type { StrategyState } from "./strategy.js";
import type { Summon } from "./summons.js";
import type { XpRecord } from "./difficulty.js";

export type Fighter = {
  id: string;
  name: string;
  npc: boolean;
  faction: string;
  x: number;
  y: number;
  surprised: boolean;
  initiative: number;
  firstRound?: number;
  bonus: number;
  hp: number;
  dead: boolean;
  disabled: boolean;
  exhausted?: boolean;
  speed: number;
};

export type Battle = {
  edition: "2014" | "2024";
  mode: "manual" | "npc";
  board?: boolean;
  paused?: boolean;
  round: number;
  current: string;
  // A withdrawal selects a successor while paused, without starting its turn.
  pendingTurn?: "next" | "round";
  fighters: Fighter[];
  reason: string;
  log: string[];
  // Only explicitly public narration can be shown when the roster is redacted.
  narration?: number[];
  publicFrom?: number;
  effects?: SpellEffect[];
  talents?: TalentState;
  summons?: Summon[];
  legendary?: LegendaryState;
  strategy?: StrategyState;
  xpLedger?: XpRecord[];
  xpSettled?: boolean;
  spentSpell?: "bonus" | "slot" | "both" | "cantrip";
};

// A downed PC still gets a turn for death saves. Keep even eliminated participants
// on the roster so a last PC death and the initiative cursor remain observable.
export function takesTurn(f: Fighter): boolean {
  return !f.dead && (!f.npc || f.hp > 0);
}

export function surprisedTurn(b: Battle, f: Fighter): boolean {
  return b.edition === "2014" && b.round === 1 && f.surprised;
}

export function begin(
  fighters: Fighter[],
  edition: Battle["edition"],
  mode: Battle["mode"],
  roll: (purpose: string) => number,
): Battle {
  const b: Battle = {
    edition,
    mode,
    round: 1,
    current: "",
    fighters: fighters.map((f) => ({ ...f })),
    reason: "",
    log: [],
  };
  for (const f of b.fighters) {
    if (!takesTurn(f)) continue;
    const purpose = `${f.name} · 先攻`;
    const first = roll(purpose);
    let face = first;
    let dice = `d20［${first}］`;
    const causes: string[] = [];
    if (edition === "2014" && f.exhausted) causes.push("力竭");
    if (edition === "2024" && f.surprised) causes.push("受突袭");
    if (edition === "2024" && f.disabled) causes.push("失能");
    if (causes.length) {
      const second = roll(`${purpose} · 劣势第二骰`);
      face = Math.min(first, second);
      dice = `${causes.join("、")}劣势［${first}、${second}］取 ${face}`;
    }
    f.initiative = face + f.bonus;
    const modifier = f.bonus >= 0 ? `+${f.bonus}` : String(f.bonus);
    const note = surprisedTurn(b, f)
      ? "（受突袭，首回合不能移动或行动，结束前不能反应）"
      : "";
    b.log.push(`${purpose}：${dice} ${modifier} = ${f.initiative}${note}`);
  }
  // Stable sort preserves the DM's order on ties, including mixed PC/NPC ties.
  b.fighters.sort((a, z) => z.initiative - a.initiative);
  advance(b);
  return b;
}

export function checkEnd(b: Battle): void {
  if (b.reason) return;
  const players = b.fighters.filter((f) => !f.npc);
  const remaining = b.fighters.filter(takesTurn);
  if (players.length && players.every((f) => f.dead))
    b.reason = "所有玩家角色阵亡";
  else if (new Set(remaining.map((f) => f.faction)).size < 2)
    b.reason = "已无对立阵营";
  else if (remaining.every((f) => f.disabled && f.hp > 0))
    b.reason = "所有参战者均已失能";
  if (b.reason) b.current = "";
}

export function advance(b: Battle): void {
  checkEnd(b);
  if (b.reason) return;
  const start = b.fighters.findIndex((f) => f.id === b.current);
  // A mid-round ruling changes scores, not this round's remaining turns.
  const next = b.fighters.find((f, index) =>
    index > start && (f.firstRound ?? 1) <= b.round && takesTurn(f));
  if (next) {
    b.current = next.id;
    return;
  }
  b.round++;
  b.fighters.sort((a, z) => z.initiative - a.initiative);
  b.current = b.fighters.find(takesTurn)!.id;
}

export function chooseTarget(
  b: Battle,
  actor: Fighter,
  pick: (length: number, distance: number) => number,
): Fighter | undefined {
  if (
    b.reason ||
    actor.dead ||
    actor.hp <= 0 ||
    actor.disabled ||
    surprisedTurn(b, actor)
  )
    return undefined;
  let closest = Infinity;
  const candidates: Fighter[] = [];
  for (const f of b.fighters) {
    if (f.faction === actor.faction || f.dead || f.hp <= 0) continue;
    // On the square grid, a diagonal costs the same five feet as an orthogonal step.
    const distance = Math.max(Math.abs(f.x - actor.x), Math.abs(f.y - actor.y));
    if (distance < closest) {
      closest = distance;
      candidates.length = 0;
    }
    if (distance === closest) candidates.push(f);
  }
  return candidates.length > 1
    ? candidates[pick(candidates.length, closest)]
    : candidates[0];
}
