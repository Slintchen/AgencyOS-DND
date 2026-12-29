import type { SheetAction, SheetChoiceField } from "@agencyos/module-sdk";
import { classLevel } from "./classes.js";
import { fail, rows, type Edition, type Values } from "./core.js";

type Slot = "weapon" | "armor" | "shield" | "wrists";
type Effect = { value: string; label: string; slot: Slot; bonus: number; attune: boolean };

// These are explicit enhancements of the current slots, not copies of the base equipment.
function enhancements(slot: Exclude<Slot, "wrists">, name: string): Effect[] {
  return [1, 2, 3].map((bonus) => ({
    value: `${slot}${bonus}`,
    label: `${name} +${bonus}（免同调）`,
    slot,
    bonus,
    attune: false,
  }));
}
const effects: Effect[] = [
  ...enhancements("weapon", "主手命中和伤害"),
  ...enhancements("armor", "身穿护甲 AC"),
  ...enhancements("shield", "所持盾牌 AC"),
  {
    value: "defenseBracers",
    label: "防御护腕 · 无甲无盾 AC +2（需同调）",
    slot: "wrists",
    bonus: 2,
    attune: true,
  },
  {
    value: "archeryBracers",
    label: "箭术护腕 · 长短弓熟练、伤害 +2（需同调）",
    slot: "wrists",
    bonus: 2,
    attune: true,
  },
];
const effectOf = (item: Values) => effects.find((effect) => effect.value === item.magicEffect);
export const magicEffect: SheetChoiceField = {
  id: "magicEffect",
  label: "内置装备效果",
  type: "choice",
  default: "none",
  options: [
    { value: "none", label: "无 / 手动裁定" },
    ...effects.map(({ value, label }) => ({ value, label })),
  ],
};

function attunement(v: Values) {
  const level = classLevel(v, "artificer");
  const limit = level >= 18 ? 6 : level >= 14 ? 5 : level >= 10 ? 4 : 3;
  // Retain legacy marks and count one slot per marked nonempty row, even when unequipped.
  const marked = rows(v, "inventory").filter(
    (row) => row.attuned === true && Number(row.quantity) > 0,
  );
  return { limit, marked };
}

export function artifacts(v: Values, edition: Edition, unarmored: boolean) {
  const { limit, marked } = attunement(v);
  const notes = new Set<string>([`已同调 ${marked.length}/${limit}`]);
  if (marked.length > limit) notes.add("超额，需同调的效果暂停");
  const slots = new Map<Slot, Effect | null>();
  for (const item of rows(v, "inventory")) {
    const effect = effectOf(item);
    if (!effect || item.equipped !== true) continue;
    if (item.quantity !== 1) {
      notes.add("装备须单件一行");
      continue;
    }
    // A form edit or an imported card may have bypassed the row actions. Never pick a
    // winner by inventory order or silently discard the player's other stored marks.
    if (slots.has(effect.slot)) {
      slots.set(effect.slot, null);
      notes.add("同槽冲突，暂停该槽");
      continue;
    }
    slots.set(effect.slot, effect);
    if (
      effect.attune &&
      (item.attuned !== true ||
        marked.length > limit ||
        marked.some((other) => other !== item && other.magicEffect === effect.value))
    ) {
      slots.set(effect.slot, null);
      notes.add("请核对护腕同调");
    }
  }
  let ac = 0;
  let weapon = 0;
  let archery = 0;
  const armor = slots.get("armor");
  const shield = slots.get("shield");
  const main = slots.get("weapon");
  const wrists = slots.get("wrists");
  if (armor) {
    if (unarmored) notes.add("无甲，不加护甲强化");
    else ac += armor.bonus;
  }
  if (shield) {
    if (v.shield !== true || (edition === "2024" && v.shieldTrained !== true))
      notes.add("盾未生效");
    else ac += shield.bonus;
  }
  if (main) {
    if (v.mainWeapon === "unarmed" || v.mainWeapon === "net") notes.add("徒手或捕网不计强化");
    else if (Number(v.mainMagic ?? 0) !== 0) notes.add("主手手填强化优先");
    else weapon = main.bonus;
  }
  if (wrists?.value === "defenseBracers") {
    if (unarmored && !v.shield) ac += wrists.bonus;
    else notes.add("防御护腕需无甲无盾");
  }
  if (wrists?.value === "archeryBracers") archery = wrists.bonus;
  if (ac) notes.add(`装备 AC +${ac}`);
  if (weapon) notes.add(`主手命中和伤害 +${weapon}`);
  if (archery) notes.add(`长短弓熟练、伤害 +${archery}`);
  return { ac, weapon, archery, hint: [...notes].join("；") };
}

export const gearState: SheetAction = {
  id: "gearState",
  label: "装备与同调",
  list: "inventory",
  run: "both",
  hint: "请先由主持确认穿戴条件、同调所需休息及解除限制。卸下不会解除同调。",
  params: [
    {
      id: "op",
      label: "操作",
      type: "choice",
      default: "equip",
      options: [
        { value: "equip", label: "装备" },
        { value: "unequip", label: "卸下" },
        { value: "attune", label: "同调" },
        { value: "unattune", label: "解除同调" },
      ],
    },
  ],
};

export function changeGear(v: Values, id: unknown, op: unknown) {
  const items = rows(v, "inventory");
  const item = items.find((row) => row.id === id);
  if (!item || typeof id !== "string" || !id) fail("物品已变更，请重读背包。");
  const effect = effectOf(item);
  if ((op === "equip" || op === "attune") && item.quantity !== 1)
    fail("请将一件物品单独登记一行。");
  let patch: Values;
  let label: string;
  switch (op) {
    case "equip":
      if (item.equipped) fail("该物品已装备。");
      if (
        effect &&
        items.some(
          (other) =>
            other.equipped && Number(other.quantity) > 0 && effectOf(other)?.slot === effect.slot,
        )
      )
        fail("同一部位已有装备，请先卸下。");
      patch = { equipped: true };
      label = "装备";
      break;
    case "unequip":
      if (!item.equipped) fail("该物品未装备。");
      patch = { equipped: false };
      label = "卸下";
      break;
    case "attune": {
      if (item.attuned) fail("该物品已同调。");
      if (effect && !effect.attune) fail("该内置强化不需要同调。");
      const { limit, marked } = attunement(v);
      if (marked.length >= limit) fail(`已达同调上限 ${limit} 件，请先解除其他同调。`);
      if (effect && marked.some((other) => other.magicEffect === effect.value))
        fail("不能重复同调同款物品。");
      patch = { attuned: true };
      label = "同调";
      break;
    }
    case "unattune":
      if (!item.attuned) fail("该物品未同调。");
      patch = { attuned: false };
      label = "解除同调";
      break;
    default:
      fail("请选择装备或同调操作。");
  }
  return {
    patch: { inventory: items.map((row) => (row === item ? { ...row, ...patch } : row)) },
    message: `${label}：${String(item.name ?? "").trim() || "物品"}`,
  };
}
