import type { Fighter } from "./battle.js";
import { savingThrow } from "./combat-spells.js";
import { fail } from "./core.js";
import { canStrike, dealDamage, strikePair, weapon } from "./strikes.js";
import type { Turn } from "./turn.js";

type MonsterOption = {
  id: "multiattack" | "flame";
  name: string;
  range: number;
  available: boolean;
  description: string;
};

const flame = "烈焰喷吐";
const flameRange = 30;
const flameDC = 13;

function isMonster(t: Turn) {
  return t.actor.npc && t.card.values.monsterNpc === true;
}

export function monsterOptions(t: Turn): MonsterOption[] {
  if (!isMonster(t) || t.b.mode !== "manual") return [];
  const v = t.card.values;
  const available = !v.spentAction && t.visible.has(t.actor.id) && canStrike(t);
  const options: MonsterOption[] = [];
  if (v.monsterMultiattack === true)
    options.push({
      id: "multiattack",
      name: "多重攻击",
      range: weapon(t).range,
      available,
      description: "消耗一个动作，对同一可见敌手进行两次主手攻击。目标倒下即停止，不叠加额外攻击。",
    });
  if (v.monsterFlame === true)
    options.push({
      id: "flame",
      name: flame,
      range: flameRange,
      available: available && v.monsterFlameReady !== false,
      description: `消耗一个动作和充能。单体敏捷豁免 DC ${flameDC}，3d6 火焰伤害，成功减半。回合开始时掷 1d6，5–6 恢复。`,
    });
  return options;
}

export function useMonsterAction(t: Turn, target: Fighter, ability: MonsterOption["id"]): void {
  const option = monsterOptions(t).find((o) => o.id === ability);
  if (!option) fail("请在手动模式下选择此怪物已启用的动作。");
  if (!option.available) fail("当前无法行动，或怪物动作、充能已用尽。");
  if (ability === "multiattack") return strikePair(t, target);

  const { actor, b } = t;
  if (!b.fighters.includes(target) || !t.visible.has(target.id) || !t.cards.has(target.id))
    fail("请选择可见的参战目标。");
  if (target.dead || target.hp <= 0 || target.faction === actor.faction)
    fail("烈焰喷吐应指定生命大于零的敌手。");
  const gap = 5 * Math.max(Math.abs(actor.x - target.x), Math.abs(actor.y - target.y));
  if (gap > flameRange) fail(`目标距离 ${gap} 尺，超出${flame}射程 ${flameRange} 尺。`);

  t.patch(t.card, { spentAction: true, monsterFlameReady: false });
  const { success, evasion } = savingThrow(t, target, "dex", flameDC, flame);
  const purpose = `${actor.name} → ${target.name} · ${flame}`;
  let amount = 0;
  if (!(success && evasion)) {
    amount = t.roll("3d6", `${purpose} · 火焰伤害`);
    if (success || evasion) amount = Math.floor(amount / 2);
  }
  const damage = dealDamage(t, target, amount, false, undefined, "fire");
  b.log.push(`${purpose}：${evasion ? "闪避，" : ""}火焰伤害 ${damage} 点。`);
}

// The encounter calls this once on turn entry, never on preview or resume.
export function rechargeMonster(t: Turn): void {
  const { actor, b, card } = t;
  if (
    !isMonster(t) ||
    card.values.monsterFlame !== true ||
    card.values.monsterFlameReady !== false ||
    b.paused || b.reason || b.current !== actor.id || actor.dead || actor.hp <= 0
  ) return;
  const purpose = `${actor.name} · ${flame}充能`;
  const face = t.roll("1d6", purpose);
  const ready = face >= 5;
  if (ready) t.patch(card, { monsterFlameReady: true });
  b.log.push(`${purpose}：d6［${face}］，${ready ? "已恢复" : "未恢复"}。`);
}
