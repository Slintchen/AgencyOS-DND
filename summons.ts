import type { ModuleSheet } from "@agencyos/module-sdk";
import { z } from "zod";
import { takesTurn, type Battle, type Fighter } from "./battle.js";
import { fail } from "./core.js";
import { reinforce, withdraw } from "./roster.js";
import type { Turn } from "./turn.js";
import { health } from "./vitality.js";

const count = z.int().nonnegative();
const coordinate = count.max(255).optional();
const change = {
  version: count, boardVersion: count.optional(), target: z.uuid(), cardVersion: count,
  reason: z.string().trim().min(1).max(240),
};
export const summonCommands = [
  z.strictObject({
    ...change, op: z.literal("summon"), summoner: z.uuid(), rounds: z.int().min(1).max(100),
    initiative: z.int().min(-999).max(999), x: coordinate, y: coordinate,
  }),
  z.strictObject({ ...change, op: z.literal("releaseSummon"), dismiss: z.boolean() }),
] as const;
export type SummonCommand = z.infer<typeof summonCommands[0]>;
const binding = z.strictObject({
  target: z.uuid(), summoner: z.uuid(), firstRound: count, lastRound: count,
});
export type Summon = z.infer<typeof binding>;
export const summonsView = z.strictObject({
  active: z.array(binding.extend({ expired: z.string().optional() })).max(40),
  summoners: z.array(z.uuid()).max(40), candidates: z.array(z.uuid()),
});

// Bind only to an independent participant. This keeps dismissals one level deep
// and never grants a player control over an NPC or a second character sheet.
function canSummon(b: Battle, f: Fighter) {
  return !f.dead && f.hp > 0 && !b.summons?.some((s) => s.target === f.id);
}

function expiry(b: Battle, s: Summon) {
  const owner = b.fighters.find((f) => f.id === s.summoner);
  if (!owner) return "召唤者已退场";
  // A PC making death saves has not died. A downed NPC no longer takes turns.
  if (!takesTurn(owner)) return "召唤者已阵亡或退出行动";
  const target = b.fighters.find((f) => f.id === s.target);
  if (!target || !takesTurn(target)) return "召唤物已退场或退出行动";
  if (b.round > s.lastRound) return "召唤时限已到";
}

export function summonView(
  b: Battle,
  cards: Map<string, ModuleSheet>,
  npcIds: Set<string>,
): z.infer<typeof summonsView> {
  const active = b.current ? (b.summons ?? []).map((s) => {
    const expired = expiry(b, s);
    return expired ? { ...s, expired } : { ...s };
  }) : [];
  const choosing = !!b.current && b.paused && b.fighters.length < 40;
  const valid = (id: string) => cards.get(id)?.kind === `adventurer${b.edition}`;
  const summoners = choosing ? b.fighters
    .filter((f) => valid(f.id) && canSummon(b, f)).map((f) => f.id) : [];
  const candidates = choosing ? [...npcIds].filter((id) => {
    if (!valid(id) || b.fighters.some((f) => f.id === id)) return false;
    const { hp, dead } = health(cards.get(id)!.values, b.edition);
    return hp > 0 && !dead;
  }) : [];
  return { active, summoners, candidates };
}

// The encounter stages this snapshot together with the NPC initiative write.
// Neither a rejected placement nor a failed write may publish a new binding.
export function summon(b: Battle, fighter: Fighter, cmd: SummonCommand) {
  if (!fighter.npc || fighter.id !== cmd.target) fail("只能召唤本桌同版 NPC。");
  const owner = b.fighters.find((f) => f.id === cmd.summoner);
  if (!owner || !canSummon(b, owner)) fail("请选择存活且未被召唤的参战者作为召唤者。");
  const summary = reinforce(b, { ...fighter, faction: owner.faction });
  const lastRound = b.round + cmd.rounds;
  (b.summons ??= []).push({
    target: fighter.id, summoner: owner.id, firstRound: b.round + 1, lastRound,
  });
  return `${summary}；由${owner.name}召唤，持续至第 ${lastRound} 轮结束`;
}

export function releaseSummon(t: Turn, dismiss: boolean) {
  const { actor, b } = t;
  if (!b.current || !b.paused) fail("请先暂停战斗，再解除召唤。");
  if (!actor.npc || !b.summons?.some((s) => s.target === actor.id))
    fail("该角色不是本场召唤物。");
  const summary = dismiss ? withdraw(t) : `${actor.name} · 解除召唤，以普通 NPC 身份留场`;
  b.summons = b.summons.filter((s) => s.target !== actor.id);
  return summary;
}

// No sheet cleanup during an attack, a ruling or a read. Stop before the
// selected turn's refresh, or preserve a turn that has already begun.
export function pauseForSummons(b: Battle, entering = false): boolean {
  if (!b.current) {
    delete b.summons;
    return false;
  }
  if (!b.summons?.some((s) => expiry(b, s))) return false;
  b.paused = true;
  if (entering) b.pendingTurn ??= "next";
  return true;
}

// Called only after an explicit paused withdrawal, in the same cleanup draft.
// Reuse withdraw even for the cursor: it defers all refreshes until resume.
export function withdrawSummons(b: Battle, turnFor: (b: Battle, id: string) => Turn) {
  if (!b.summons?.length) return "";
  if (!b.current || !b.paused) fail("请先暂停战斗，再调整召唤物。");
  const present = new Set(b.fighters.map((f) => f.id));
  b.summons = b.summons.filter((s) => present.has(s.target));
  const dismissed = b.summons.filter((s) => !present.has(s.summoner));
  return dismissed.map((s) => `；${releaseSummon(turnFor(b, s.target), true)}`).join("");
}
