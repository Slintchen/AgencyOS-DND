import { rows, type Values } from "./core.js";

export const damageTypes = {
  acid: "强酸",
  bludgeoning: "钝击",
  cold: "寒冷",
  fire: "火焰",
  force: "力场",
  lightning: "闪电",
  necrotic: "黯蚀",
  piercing: "穿刺",
  poison: "毒素",
  psychic: "心灵",
  radiant: "光耀",
  slashing: "挥砍",
  thunder: "雷鸣",
} as const;

export type DamageType = keyof typeof damageTypes;
export type DamagePart = { amount: number; type?: DamageType; resisted?: boolean };

// Saving throws are resolved by the source. Combine a hit's same-type dice
// before rounding, then return one amount for HP, concentration and defeat.
export function damageTaken(v: Values, npc: boolean, parts: readonly DamagePart[]): number {
  const defenses =
    npc && v.monsterNpc === true && Array.isArray(v.monsterDefenses)
      ? rows(v, "monsterDefenses")
      : [];
  const petrified = rows(v, "conditions").some((r) => r.kind === "petrified");
  const groups = new Map<DamageType | undefined, DamagePart>();
  for (const { type, amount, resisted } of parts) {
    if (amount <= 0) continue;
    const group = groups.get(type) ?? { amount: 0, type, resisted: petrified };
    group.amount += amount;
    group.resisted ||= !!resisted;
    groups.set(type, group);
  }
  let total = 0;
  for (const { type, amount, resisted } of groups.values()) {
    const effects = new Set(
      type && Object.hasOwn(damageTypes, type)
        ? defenses.filter((r) => r?.damageType === type).map((r) => r.effect)
        : [],
    );
    if (effects.has("immune")) continue;
    const damage = resisted || effects.has("resist") ? Math.floor(amount / 2) : amount;
    total += effects.has("vulnerable") ? damage * 2 : damage;
  }
  return total;
}
