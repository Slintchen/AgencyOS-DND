import { ApiError, type ModuleSheet } from "@agencyos/module-sdk";
import { z } from "zod";
import { surprisedTurn, takesTurn, type Battle } from "./battle.js";
import { held, savingThrow } from "./combat-spells.js";
import { fail, labels } from "./core.js";
import { damageTypes } from "./damage.js";
import { dealDamage } from "./strikes.js";
import type { Turn } from "./turn.js";

const count = z.int().nonnegative();
const ability = z.enum(["bolt", "rift"]);
export const legendaryCommand = z.strictObject({
  op: z.literal("legendary"), ability, version: count, boardVersion: count.optional(),
  source: z.uuid(), sourceVersion: count, target: z.uuid(), cardVersion: count,
});
export type LegendaryCommand = z.infer<typeof legendaryCommand>;

export const legendaryView = z.array(z.strictObject({
  source: z.uuid(), sourceVersion: count, ability, name: z.string(), description: z.string(),
  range: count, remaining: count, maximum: count, available: z.boolean(), reason: z.string(),
  targets: z.array(z.strictObject({ id: z.uuid(), cardVersion: count, feet: count })).max(40),
})).max(80);
type Option = z.infer<typeof legendaryView>[number];

// A round has at most one turn per participant. Record which windows paid for
// a bolt, not a mutable counter on the template or on the current turn's card.
export type LegendaryState = {
  round: number;
  uses: { source: string; bolts: string[]; rift: boolean }[];
};

const actions = {
  bolt: {
    flag: "monsterLegendary", name: "传奇·雷击", range: 30, maximum: 2,
    save: "dex", type: "lightning", timing: "每轮 2 点，每次 1 点，同一他人回合限一次。",
  },
  rift: {
    flag: "monsterLair", name: "巢穴·地裂", range: 60, maximum: 1,
    save: "str", type: "bludgeoning", timing: "每轮限一次。",
  },
} as const;
const dc = 13;

function windowIssue(t: Turn) {
  const { actor, b } = t;
  if (b.paused || b.pendingTurn) return "战斗已暂停，请先恢复。";
  if (b.mode !== "manual") return "请切换至手动模式。";
  if (actor.id === b.current) return "仅可在其他角色的回合使用。";
  if ((actor.firstRound ?? 1) > b.round) return "增援尚未进入首轮。";
  if (actor.dead || actor.hp <= 0 || actor.disabled || held(t, actor)) return "怪物当前无法行动。";
  if (surprisedTurn(b, actor)) return "受突袭的怪物首轮不能使用。";
  return "";
}

function targetsFor(t: Turn, range: number): Option["targets"] {
  const { actor, b, cards, visible } = t;
  return b.fighters.flatMap((f) => {
    const card = cards.get(f.id);
    if (!card || !visible.has(f.id) || f.faction === actor.faction || f.dead || f.hp <= 0 ||
        (f.firstRound ?? 1) > b.round) return [];
    const feet = 5 * Math.max(Math.abs(actor.x - f.x), Math.abs(actor.y - f.y));
    return feet <= range ? [{ id: f.id, cardVersion: card.version, feet }] : [];
  });
}

function optionsFor(t: Turn): Option[] {
  const { actor, card, b } = t;
  if (!actor.npc || !t.visible.has(actor.id) || card.values.monsterNpc !== true) return [];
  const spent = b.legendary?.round === b.round
    ? b.legendary.uses.find((u) => u.source === actor.id) : undefined;
  const blocked = windowIssue(t);
  const options: Option[] = [];
  for (const id of ability.options) {
    const { flag, name, range, maximum, save, type, timing } = actions[id];
    if (card.values[flag] !== true) continue;
    const remaining = maximum - (id === "bolt" ? spent?.bolts.length ?? 0 : Number(!!spent?.rift));
    const targets = targetsFor(t, range);
    const reason = blocked || (remaining <= 0 && "本轮次数已用尽。") ||
      (id === "bolt" && spent?.bolts.includes(b.current) && "此回合已使用传奇动作。") ||
      (!targets.length && "射程内没有可见且站立的敌手。") || "";
    options.push({
      source: actor.id, sourceVersion: card.version, ability: id, name, range,
      description: `主持在其他角色回合手动触发。${timing}${range} 尺内单个敌手，${labels[save]}豁免 DC ${dc}，2d6 ${damageTypes[type]}伤害，成功减半。`,
      maximum, remaining, targets, available: !reason, reason,
    });
  }
  return options;
}

function running(b: Battle) {
  return !b.reason && b.round > 0 && b.fighters.some((f) => f.id === b.current && takesTurn(f));
}

export function legendaryOptions(b: Battle, cards: Map<string, ModuleSheet>, visible: Set<string>) {
  if (!running(b)) return [];
  const readonly = (): never => { throw new Error("Read-only legendary preview"); };
  return b.fighters.flatMap((actor) => {
    const card = cards.get(actor.id);
    return card ? optionsFor({ b, cards, visible, actor, card, roll: readonly, patch: readonly }) : [];
  });
}

// The encounter fences the host, battle and board versions before constructing
// this off-turn context. Recompute the window and targets before rolling.
export function useLegendary(t: Turn, cmd: LegendaryCommand): void {
  const { b, actor, cards, card } = t;
  if (!running(b) || !b.fighters.includes(actor) || actor.id !== cmd.source ||
      cards.get(actor.id) !== card || card.version !== cmd.sourceVersion ||
      cards.get(cmd.target)?.version !== cmd.cardVersion)
    throw new ApiError(409, "DND5E_VERSION", "参战卡或回合已变化，请刷新后再操作。");
  const option = optionsFor(t).find((o) => o.ability === cmd.ability);
  if (!option) fail("请选择快速 NPC 已启用的传奇或巢穴动作。");
  if (!option.available) fail(option.reason);
  const target = b.fighters.find((f) => f.id === cmd.target);
  if (!target || !option.targets.some((f) => f.id === target.id))
    fail("请选择射程内可见且站立的敌手。");

  const { name, save, type } = actions[cmd.ability];
  const purpose = `${actor.name} → ${target.name} · ${name}`;
  const { success, evasion } = savingThrow(t, target, save, dc, name);
  let amount = 0;
  if (!(success && evasion)) {
    amount = t.roll("2d6", `${purpose} · ${damageTypes[type]}伤害`);
    if (success || evasion) amount = Math.floor(amount / 2);
  }
  const damage = dealDamage(t, target, amount, false, undefined, type);
  b.log.push(`${purpose}：${evasion ? "闪避，" : ""}${damageTypes[type]}伤害 ${damage} 点。`);

  // Even an immune target or a successful evasion consumes the window. A new
  // round reclaims the entire ledger together, and reads never mutate it.
  if (b.legendary?.round !== b.round) b.legendary = { round: b.round, uses: [] };
  let spent = b.legendary.uses.find((u) => u.source === actor.id);
  if (!spent) {
    spent = { source: actor.id, bolts: [], rift: false };
    b.legendary.uses.push(spent);
  }
  if (cmd.ability === "bolt") spent.bolts.push(b.current);
  else spent.rift = true;
}
