import { armorType } from "../upstream/src/core/automation/equipment.ts";
import {
  automaticWeaponAbility,
  weaponType,
} from "../upstream/src/core/automation/weapons.ts";
import { armor } from "./schema.js";

const types = new Map(
  Object.entries({
    B: "钝击",
    P: "穿刺",
    S: "挥砍",
    A: "强酸",
    C: "冷冻",
    F: "火焰",
    O: "力场",
    L: "闪电",
    N: "暗蚀",
    I: "毒素",
    Y: "心灵",
    R: "光耀",
    T: "雷鸣",
  }),
);
const aliases = new Map(
  Object.entries({
    lightHammer: "hammer",
    quarterstaff: "staff",
    crossbowLight: "lightCrossbow",
    crossbowHeavy: "heavyCrossbow",
    crossbowHand: "handCrossbow",
    paddedArmor: "padded",
    leatherArmor: "leather",
    studdedLeatherArmor: "studded",
    hideArmor: "hide",
    scaleMail: "scale",
    halfPlateArmor: "halfPlate",
    ringMail: "ring",
    splintArmor: "splint",
    plateArmor: "plate",
  }),
);

export function standard(entry, options) {
  if (
    entry.packId !== "kiwee" ||
    !["PHB", "XPHB", "DMG", "XDMG"].includes(entry.source)
  )
    return;
  const normalized = (name) => name.toLowerCase().replace(/[- ,()]/g, "");
  const english = normalized(entry.english || "");
  const alias = Array.from(aliases).find(
    ([key]) => normalized(key) === english,
  )?.[1];
  return Object.keys(options).find(
    (key) =>
      key === alias ||
      normalized(key) === english ||
      (Array.isArray(options[key]) ? options[key][0] : options[key]) ===
        entry.name,
  );
}

// The sheet already counts the weight of worn armor, shield and each weapon.
// Send only the remaining copies to inventory, rather than charging twice.
export function equipment(items, stats, options, sync, warn) {
  const weapons = [],
    inventory = [];
  for (const row of items) {
    const { entry, equipped, attuned } = row;
    const { name, raw } = entry;
    const manual = entry.packId === "agencyos";
    let quantity = row.quantity;
    const worn = armorType(entry);
    if (worn === "S" && equipped && !sync.shield) {
      sync.shield = true;
      quantity--;
    } else if (worn && equipped && !sync.armor) {
      const key = manual ? raw.tableArmor : standard(entry, armor);
      if (
        Object.hasOwn(armor, key) &&
        armor[key][1] === worn &&
        armor[key][2] === raw.ac
      ) {
        sync.armor = key;
        quantity--;
      } else warn("非标准护甲作为物品登记，请在桌卡另行核对防御。");
    } else if (weaponType(entry) || (manual && raw.tableWeapon)) {
      const key =
        (manual ? raw.tableWeapon : standard(entry, options.weapons)) ||
        "custom";
      const bonus = !raw.reqAttune || attuned;
      const amount = (field) => (bonus ? Number(raw[field] ?? 0) : 0);
      const hitBonus = amount("bonusWeapon") + amount("bonusWeaponAttack");
      const damageBonus = amount("bonusWeapon") + amount("bonusWeaponDamage");
      if (
        key !== "custom" &&
        equipped &&
        !sync.mainWeapon &&
        !row.weaponAbility &&
        hitBonus === damageBonus &&
        Math.abs(hitBonus) <= 10
      ) {
        sync.mainWeapon = key;
        sync.mainMagic = hitBonus;
        quantity--;
      } else {
        const dice = /^(\d+)d(\d+)$/i.exec(raw.dmg1 ?? "");
        if (key !== "custom" || dice) {
          const item = { weapon: key, hitBonus, damageBonus };
          if (raw.tableAlias || name !== options.weapons[key]) item.name = name;
          if (row.weaponAbility || key === "custom")
            item.ability =
              row.weaponAbility ??
              (weaponType(entry)
                ? automaticWeaponAbility(entry, stats)
                : "auto");
          if (key === "custom") {
            item.dice = Number(dice[1]);
            item.die = Number(dice[2]);
            item.damageType = types.get(raw.dmgType) ?? raw.dmgType ?? "";
            if (raw.weight !== undefined) item.lb = raw.weight;
          }
          weapons.push(item);
          quantity--;
        } else warn("复杂武器公式仅按物品登记，攻击与伤害请在桌卡核对。");
      }
      if (raw.attackBonus !== undefined)
        warn("手写攻击公式不折算成固定加值，请核对武器命中与伤害。");
    }
    if (quantity)
      inventory.push({
        name,
        quantity,
        attuned: !!attuned,
        ...(raw.weight !== undefined && { lb: raw.weight }),
      });
    else if (attuned) warn("已装备物品的同调请单独核对，未重复加入背包。");
  }
  if (weapons.length) sync.weapons = weapons;
  if (inventory.length) sync.inventory = inventory;
}
