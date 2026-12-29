import type { SheetActionCall, SheetNumberField, SheetScalarField } from "@agencyos/module-sdk";
import { artifacts, changeGear, gearState, magicEffect } from "./artifacts.js";
import { inspirationRoll, useInspiration } from "./checks.js";
import { classLevel, classLevels, martialDie } from "./classes.js";
import {
  abilities,
  d20,
  fail,
  labels,
  mod,
  mode,
  pb,
  penalty,
  rows,
  signed,
  type Ability,
  type Edition,
  type Part,
  type Values,
} from "./core.js";

type ArmorWeight = "none" | "light" | "medium" | "heavy";
type Armor = {
  name: string;
  category: ArmorWeight;
  base: number;
  lb: number;
  noisy?: boolean;
  strength?: number;
};
const armors: Record<string, Armor> = {
  none: { name: "无甲", category: "none", base: 10, lb: 0 },
  padded: { name: "布甲", category: "light", base: 11, lb: 8, noisy: true },
  leather: { name: "皮甲", category: "light", base: 11, lb: 10 },
  studded: { name: "镶钉皮甲", category: "light", base: 12, lb: 13 },
  hide: { name: "兽皮甲", category: "medium", base: 12, lb: 12 },
  chainShirt: { name: "链甲衫", category: "medium", base: 13, lb: 20 },
  scale: { name: "鳞甲", category: "medium", base: 14, lb: 45, noisy: true },
  breastplate: { name: "胸甲", category: "medium", base: 14, lb: 20 },
  halfPlate: {
    name: "半身板甲",
    category: "medium",
    base: 15,
    lb: 40,
    noisy: true,
  },
  ring: { name: "环甲", category: "heavy", base: 14, lb: 40, noisy: true },
  chainMail: {
    name: "链甲",
    category: "heavy",
    base: 16,
    lb: 55,
    noisy: true,
    strength: 13,
  },
  splint: {
    name: "条板甲",
    category: "heavy",
    base: 17,
    lb: 60,
    noisy: true,
    strength: 15,
  },
  plate: {
    name: "全身板甲",
    category: "heavy",
    base: 18,
    lb: 65,
    noisy: true,
    strength: 15,
  },
};

export function armorWeight(v: Values): ArmorWeight {
  return v.armor === "custom"
    ? (v.customCategory as ArmorWeight)
    : armors[String(v.armor ?? "none")].category;
}

function defense(v: Values, edition: Edition, magicAC: number) {
  const armor = armors[String(v.armor)];
  const category = armorWeight(v);
  const notes: string[] = [];
  let ac = armor?.base ?? Number(v.customAc);
  if (armor && category !== "heavy") {
    const dex = mod(v, "dex");
    ac += category === "medium" ? Math.min(2, dex) : dex;
    if (category === "none") {
      // Unarmored Defense never stacks. In 2014 only the first source applies.
      const sources = classLevels(v).filter(
        ({ classId }) => classId === "barbarian" || classId === "monk",
      );
      const bonuses = (edition === "2014" ? sources.slice(0, 1) : sources).map(({ classId }) =>
        classId === "barbarian" ? mod(v, "con") : v.shield ? 0 : mod(v, "wis"),
      );
      ac += Math.max(0, ...bonuses);
    }
  }
  if (armor?.noisy) notes.push("隐匿劣势");
  const legacy = edition === "2014";
  const ignoresWeight = legacy && v.species === "dwarf";
  if (armor?.strength && Number(v.str) < armor.strength && !ignoresWeight)
    notes.push(`力量不足 ${armor.strength}，速度手动减 10 尺`);
  if ((category !== "none" && !v.armorTrained) || (legacy && v.shield && !v.shieldTrained))
    notes.push("未受训：力量、敏捷相关 d20 手选劣势，无法施法");
  if (!legacy && v.shield && !v.shieldTrained) notes.push("盾未受训，不加 AC");
  const shield = v.shield && (legacy || v.shieldTrained) ? 2 : 0;
  const bonus = Number(v.acBonus);
  return {
    ac: ac + shield + bonus + magicAC,
    armorHint: [
      `${armor?.name ?? "自定防御"} ${ac}，盾 +${shield}，其他 ${signed(bonus)}`,
      ...(magicAC ? [`内置装备 +${magicAC}`] : []),
      ...notes,
    ].join("；"),
  };
}

const masteries = {
  cleave: "横扫：每回合一次，命中后可再攻目标旁 5 尺内且触及的另一敌人，正属性不加伤害",
  graze: "擦伤：未命中也可造成属性调整值的伤害",
  nick: "快刃：每回合一次，轻型武器额外攻击可并入攻击动作",
  push: "推击：命中大型或更小目标可直线推远至多 10 尺",
  sap: "削弱：命中后，在你的下回合开始前，目标下次攻击有劣势",
  slow: "迟缓：命中并造成伤害，目标速度减 10 尺至你的下回合开始，不叠加",
  topple: "绊倒：命中后可让目标作体质豁免，失败倒地",
  vex: "追击：命中并造成伤害，至你的下回合结束前对其下次攻击有优势",
};
type Weapon = {
  name: string;
  die: number;
  damage: string;
  lb: number;
  ability: "str" | "dex" | "finesse";
  mastery?: keyof typeof masteries;
  versatile?: number;
  count?: number;
  heavy?: boolean;
  hands?: boolean;
};
// SRD data: die is a number of sides; zero denotes one point of flat base damage.
// prettier-ignore
const weapons: Record<string, Weapon> = {
  longsword: { name: "长剑", die: 8, damage: "挥砍", lb: 3, ability: "str", mastery: "sap", versatile: 10 },
  club: { name: "木棒", die: 4, damage: "钝击", lb: 2, ability: "str", mastery: "slow" },
  dagger: { name: "匕首", die: 4, damage: "穿刺", lb: 1, ability: "finesse", mastery: "nick" },
  greatclub: { name: "巨棒", die: 8, damage: "钝击", lb: 10, ability: "str", mastery: "push", hands: true },
  handaxe: { name: "手斧", die: 6, damage: "挥砍", lb: 2, ability: "str", mastery: "vex" },
  javelin: { name: "标枪", die: 6, damage: "穿刺", lb: 2, ability: "str", mastery: "slow" },
  hammer: { name: "轻锤", die: 4, damage: "钝击", lb: 2, ability: "str", mastery: "nick" },
  mace: { name: "硬头锤", die: 6, damage: "钝击", lb: 4, ability: "str", mastery: "sap" },
  staff: { name: "长棍", die: 6, damage: "钝击", lb: 4, ability: "str", mastery: "topple", versatile: 8 },
  sickle: { name: "镰刀", die: 4, damage: "挥砍", lb: 2, ability: "str", mastery: "nick" },
  spear: { name: "矛", die: 6, damage: "穿刺", lb: 3, ability: "str", mastery: "sap", versatile: 8 },
  dart: { name: "飞镖", die: 4, damage: "穿刺", lb: 0.25, ability: "finesse", mastery: "vex" },
  lightCrossbow: { name: "轻弩", die: 8, damage: "穿刺", lb: 5, ability: "dex", mastery: "slow", hands: true },
  shortbow: { name: "短弓", die: 6, damage: "穿刺", lb: 2, ability: "dex", mastery: "vex", hands: true },
  sling: { name: "投石索", die: 4, damage: "钝击", lb: 0, ability: "dex", mastery: "slow" },
  battleaxe: { name: "战斧", die: 8, damage: "挥砍", lb: 4, ability: "str", mastery: "topple", versatile: 10 },
  flail: { name: "连枷", die: 8, damage: "钝击", lb: 2, ability: "str", mastery: "sap" },
  glaive: { name: "长柄刀", die: 10, damage: "挥砍", lb: 6, ability: "str", mastery: "graze", heavy: true, hands: true },
  greataxe: { name: "巨斧", die: 12, damage: "挥砍", lb: 7, ability: "str", mastery: "cleave", heavy: true, hands: true },
  greatsword: { name: "巨剑", die: 6, count: 2, damage: "挥砍", lb: 6, ability: "str", mastery: "graze", heavy: true, hands: true },
  halberd: { name: "戟", die: 10, damage: "挥砍", lb: 6, ability: "str", mastery: "cleave", heavy: true, hands: true },
  lance: { name: "骑枪", die: 10, damage: "穿刺", lb: 6, ability: "str", mastery: "topple", heavy: true },
  maul: { name: "巨锤", die: 6, count: 2, damage: "钝击", lb: 10, ability: "str", mastery: "topple", heavy: true, hands: true },
  morningstar: { name: "钉头棒", die: 8, damage: "穿刺", lb: 4, ability: "str", mastery: "sap" },
  pike: { name: "长枪", die: 10, damage: "穿刺", lb: 18, ability: "str", mastery: "push", heavy: true, hands: true },
  rapier: { name: "刺剑", die: 8, damage: "穿刺", lb: 2, ability: "finesse", mastery: "vex" },
  scimitar: { name: "弯刀", die: 6, damage: "挥砍", lb: 3, ability: "finesse", mastery: "nick" },
  shortsword: { name: "短剑", die: 6, damage: "穿刺", lb: 2, ability: "finesse", mastery: "vex" },
  trident: { name: "三叉戟", die: 8, damage: "穿刺", lb: 4, ability: "str", mastery: "topple", versatile: 10 },
  warhammer: { name: "战锤", die: 8, damage: "钝击", lb: 5, ability: "str", mastery: "push", versatile: 10 },
  warPick: { name: "战镐", die: 8, damage: "穿刺", lb: 2, ability: "str", mastery: "sap", versatile: 10 },
  whip: { name: "鞭", die: 4, damage: "挥砍", lb: 3, ability: "finesse", mastery: "slow" },
  blowgun: { name: "吹箭筒", die: 0, damage: "穿刺", lb: 1, ability: "dex", mastery: "vex" },
  handCrossbow: { name: "手弩", die: 6, damage: "穿刺", lb: 3, ability: "dex", mastery: "vex" },
  heavyCrossbow: { name: "重弩", die: 10, damage: "穿刺", lb: 18, ability: "dex", mastery: "push", heavy: true, hands: true },
  longbow: { name: "长弓", die: 8, damage: "穿刺", lb: 2, ability: "dex", mastery: "slow", heavy: true, hands: true },
  unarmed: { name: "徒手打击", die: 0, damage: "钝击", lb: 0, ability: "str" },
};

const modernWeapons: Record<string, Weapon> = {
  ...weapons,
  musket: {
    name: "火枪",
    die: 12,
    damage: "穿刺",
    lb: 10,
    ability: "dex",
    mastery: "slow",
    hands: true,
  },
  pistol: {
    name: "手枪",
    die: 10,
    damage: "穿刺",
    lb: 3,
    ability: "dex",
    mastery: "vex",
  },
};

const legacyWeapons: Record<string, Weapon> = {
  ...weapons,
  lance: { ...weapons.lance, die: 12, heavy: false },
  trident: { ...weapons.trident, die: 6, versatile: 8 },
  warPick: { ...weapons.warPick, versatile: undefined },
  warhammer: { ...weapons.warhammer, lb: 2 },
  net: { name: "捕网", die: 0, damage: "束缚", lb: 3, ability: "dex" },
};

const arsenal = (edition: Edition) => (edition === "2014" ? legacyWeapons : modernWeapons);

function weaponProfile(v: Values, row: Values, edition: Edition, archery: number) {
  const weapon = arsenal(edition)[String(row.weapon)];
  const name = String(row.name ?? "").trim() || weapon?.name || "自定武器";
  const martialArts =
    row.weapon === "unarmed" && classLevel(v, "monk") > 0 && armorWeight(v) === "none" && !v.shield;
  const preferred = martialArts ? "finesse" : (weapon?.ability ?? "str");
  const auto =
    preferred === "finesse" ? (Number(v.dex) > Number(v.str) ? "dex" : "str") : preferred;
  const ability = !row.ability || row.ability === "auto" ? auto : (row.ability as Ability);
  const modifier = mod(v, ability);
  const bow = row.weapon === "longbow" || row.weapon === "shortbow" ? archery : 0;
  const hit =
    modifier +
    (row.proficient || bow ? pb(v) : 0) +
    Number(row.hitBonus ?? 0) -
    penalty(v, edition);
  const damage = modifier + Number(row.damageBonus ?? 0) + bow;
  const die = martialArts
    ? martialDie(v, edition)
    : row.twoHands && weapon?.versatile
      ? weapon.versatile
      : (weapon?.die ?? Number(row.die));
  const count = weapon ? (weapon.count ?? 1) : Number(row.dice);
  const damageType = weapon?.damage ?? (String(row.damageType).trim() || "自定");
  const mastery = edition === "2024" && row.mastered ? weapon?.mastery : undefined;
  const notes: string[] = [];
  const heavyDisadvantage =
    !!weapon?.heavy &&
    (edition === "2014" ? v.size === "small" || v.size === "tiny" : Number(v[preferred]) < 13);
  if (mastery) {
    const extra =
      mastery === "topple"
        ? `（DC ${8 + pb(v) + modifier}）`
        : mastery === "graze"
          ? `（${Math.max(0, modifier)} 点）`
          : "";
    notes.push(masteries[mastery] + extra);
  }
  if (v.shield && (weapon?.hands || (weapon?.versatile && row.twoHands)))
    notes.push("双手攻击请先确认已卸盾");
  if (row.weapon === "lance")
    notes.push(edition === "2014" ? "未骑乘需双手，攻击 5 尺内目标有劣势" : "未骑乘需双手");
  if (row.weapon === "net") notes.push("捕网不造成伤害，命中后由主持判定束缚");
  if (weapon?.heavy) {
    if (edition === "2014") {
      if (v.size === "small" || v.size === "tiny")
        notes.push("小型或更小角色使用重型武器，手选劣势");
    } else if (Number(v[preferred]) < 13)
      notes.push(`重型武器${preferred === "dex" ? "敏捷" : "力量"}不足 13，手选劣势`);
  }
  if (edition === "2014" && Number(v.exhaustion) >= 3) notes.push("力竭达 3 级，攻击手选劣势");
  const formula =
    row.weapon === "net" ? "无" : `${die ? `${count}d${die}` : "1"}${signed(damage)} ${damageType}`;
  const summary = [
    `${name} · ${labels[ability]}，命中 ${signed(hit)}，伤害 ${formula}`,
    ...notes,
  ].join("；");
  return {
    name,
    hit,
    damage,
    modifier,
    count,
    die,
    damageType,
    heavyDisadvantage,
    summary,
    notes,
  };
}

function mainHand(v: Values, enhancement: number) {
  return {
    weapon: v.mainWeapon,
    proficient: v.mainProficient,
    mastered: v.mainMastered,
    twoHands: v.mainTwoHands,
    hitBonus: enhancement || v.mainMagic,
    damageBonus: enhancement || v.mainMagic,
  };
}

export function mainAttack(v: Values, edition: Edition) {
  const magic = artifacts(v, edition, armorWeight(v) === "none");
  return weaponProfile(v, mainHand(v, magic.weapon), edition, magic.archery);
}

async function strike(call: SheetActionCall, edition: Edition, backup?: Values) {
  const {
    params,
    sheet: { values: v },
  } = call;
  const magic = artifacts(v, edition, armorWeight(v) === "none");
  const row = backup ?? mainHand(v, magic.weapon);
  const profile = weaponProfile(v, row, edition, magic.archery);
  const { name, hit, damage, modifier, count, die, damageType, notes } = profile;
  const bonus = Number(params.bonus ?? 0);
  if (call.action === "quickAttack" || call.action === "weaponAttack") {
    const target = Number(params.targetAc ?? 0);
    const { spend, style } = inspirationRoll(v, params, edition);
    const result = await d20(call, `${name} · 攻击`, hit + bonus, style);
    const verdict =
      result.natural === 1
        ? "自然 1，自动未命中"
        : result.natural === 20
          ? "自然 20，重击！"
          : !target
            ? "请主持判定"
            : result.total >= target
              ? "命中"
              : "未命中";
    const message = [
      `${name} 攻击 ${result.text}${target ? ` 对 AC ${target}` : ""}：${verdict}`,
      ...notes,
    ].join("；");
    return spend ? { patch: { inspiration: false }, message: `消耗灵感；${message}` } : { message };
  }
  // Only damage dice double on a critical. Light-weapon follow-ups still take negative modifiers.
  if (row.weapon === "net") fail("捕网不造成伤害，命中后由主持判定束缚。");
  const expression = die ? `${count * (params.critical ? 2 : 1)}d${die}` : "";
  const base = expression ? (await call.roll(expression, { purpose: `${name} · 伤害` })).total : 1;
  const flat = damage + bonus - (params.offhand ? Math.max(0, modifier) : 0);
  const total = Math.max(0, base + flat);
  return {
    message: `${name}${params.critical ? "重击" : ""}伤害：${expression ? `${expression}［${base}］` : "1"} ${signed(flat)} = ${total} 点${damageType}`,
  };
}

const coins = [
  { id: "pp", label: "铂币 PP", cp: 1000 },
  { id: "gp", label: "金币 GP", cp: 100 },
  { id: "ep", label: "琥珀金 EP", cp: 50 },
  { id: "sp", label: "银币 SP", cp: 10 },
  { id: "cp", label: "铜币 CP", cp: 1 },
];
const coinLimit = 1_000_000;
const wealth = (v: Values) => coins.reduce((sum, coin) => sum + Number(v[coin.id]) * coin.cp, 0);

function pay(v: Values, params: Values) {
  const coin = coins.find((entry) => entry.id === params.coin)!;
  const amount = Number(params.amount);
  const from = Number(v[coin.id]);
  if (from >= amount)
    return {
      patch: { [coin.id]: from - amount },
      message: `支付 ${amount} ${coin.label}`,
    };
  if (!params.exchange) fail("此面额不足，请先兑换或允许自动换零。");
  let rest = wealth(v) - amount * coin.cp;
  if (rest < 0) fail("随身钱币总值不足。");
  const patch: Record<string, number> = {};
  for (const entry of coins) {
    patch[entry.id] = Math.min(coinLimit, Math.floor(rest / entry.cp));
    rest -= patch[entry.id] * entry.cp;
  }
  return { patch, message: `支付 ${amount} ${coin.label}，余款已换零` };
}

function useItem(v: Values, item: Values, amount: number) {
  const inventory = rows(v, "inventory");
  const entry = inventory.find((row) => row.id === item.id);
  if (!entry || Number(entry.quantity) < amount) fail("该物品数量不足，请检查背包。");
  const quantity = Number(entry.quantity) - amount;
  const used: Record<string, unknown> = { ...entry, quantity };
  if (!quantity && entry.attuned) used.attuned = false;
  if (!quantity && entry.equipped) used.equipped = false;
  return {
    patch: {
      inventory: inventory.map((row) => (row === entry ? used : row)),
    },
    message: `消耗 ${String(entry.name).trim() || "物品"} × ${amount}，剩余 ${quantity}`,
  };
}

const sizeFactors: Record<string, number> = {
  tiny: 0.5,
  small: 1,
  medium: 1,
  large: 2,
  huge: 4,
  gargantuan: 8,
};
function load(v: Values, edition: Edition, magicHint: string) {
  const catalog = arsenal(edition);
  const armor = armors[String(v.armor)]?.lb ?? Number(v.customArmorLb);
  const equipment = armor + (v.shield ? 6 : 0) + catalog[String(v.mainWeapon)].lb;
  const backup = rows(v, "weapons").reduce(
    (sum, row) => sum + (catalog[String(row.weapon)]?.lb ?? Number(row.lb)),
    0,
  );
  const items = rows(v, "inventory");
  const pack = items.reduce((sum, item) => sum + Number(item.quantity) * Number(item.lb), 0);
  const purse = coins.reduce((n, { id }) => n + Number(v[id]), 0) / 50;
  const carried = Math.round((equipment + backup + pack + purse) * 1000) / 1000;
  const size = String(v.size ?? "medium");
  const sizes = Object.keys(sizeFactors);
  const powerful = edition === "2024" && v.species === "goliath";
  const effectiveSize = powerful ? (sizes[sizes.indexOf(size) + 1] ?? size) : size;
  const capacity =
    Number(v.carryOverride) || 15 * Number(v.str) * (sizeFactors[effectiveSize] ?? 1);
  const weightHint =
    carried > capacity * 2
      ? "超出推拉上限，请卸下物品"
      : carried > capacity
        ? "超出承载，若改为推拉请手调速度至 5 尺或更低"
        : `尚可携带 ${Math.round((capacity - carried) * 1000) / 1000} 磅`;
  const loadHint = `${weightHint}；${magicHint}`;
  return { carried, capacity, loadHint, goldValue: wealth(v) / 100 };
}

function integer(
  id: string,
  label: string,
  min: number,
  max: number,
  initial = 0,
): SheetNumberField {
  return { id, label, type: "integer", min, max, default: initial };
}

const pound: SheetNumberField = {
  id: "lb",
  label: "单重（磅）",
  type: "number",
  min: 0,
  max: 100_000,
};
const quantity = integer("amount", "数量", 1, coinLimit, 1);
const bonus = integer("bonus", "本次额外调整", -100, 100);
const damageParams: SheetScalarField[] = [
  { id: "critical", type: "boolean", label: "重击（武器伤害骰翻倍）" },
  { id: "offhand", type: "boolean", label: "不加正属性伤害（如轻型额外攻击）" },
  bonus,
];
const categories = {
  none: "无甲",
  light: "轻甲",
  medium: "中甲",
  heavy: "重甲",
};

export function gear(edition: Edition): Part {
  const modern = edition === "2024";
  const options = Object.entries(arsenal(edition)).map(([value, w]) => {
    const dice = w.die
      ? `${w.count ?? 1}d${w.die}${w.versatile ? `/d${w.versatile}` : ""}`
      : value === "net"
        ? ""
        : "1";
    const mastery = modern && w.mastery ? ` · ${masteries[w.mastery].split("：")[0]}` : "";
    return {
      value,
      label: `${w.name} · ${dice}${w.damage}${mastery} · ${w.lb} 磅`,
    };
  });
  const attackParams: SheetScalarField[] = [
    mode,
    integer("targetAc", "目标 AC（0 交主持判定）", 0, 100),
    bonus,
  ];
  if (!modern) attackParams.push(useInspiration);
  return {
    groups: [
      {
        id: "defense",
        label: "护甲与防御",
        hint: "先选护甲与盾，按职业和特性核对训练。无甲自动择高应用野蛮人体质或无盾武僧感知；自定基础 AC 需包含属性，不含盾。隐匿、速度等提示请手动处理。",
        fields: [
          { id: "ac", label: "护甲等级 AC", type: "integer", computed: true },
          {
            id: "armor",
            label: "身穿护甲",
            type: "choice",
            default: "chainMail",
            edit: "both",
            options: [
              ...Object.entries(armors).map(([value, a]) => ({
                value,
                label: `${a.name} · ${categories[a.category]} ${a.base}${a.category === "heavy" ? "" : a.category === "medium" ? "+敏捷（至多 +2）" : "+敏捷"} · ${a.lb} 磅`,
              })),
              { value: "custom", label: "自定防御（使用下方三项）" },
            ],
          },
          {
            id: "armorTrained",
            label: "受过此护甲训练",
            type: "boolean",
            edit: "both",
            default: true,
          },
          {
            id: "shield",
            label: "装备盾牌",
            type: "boolean",
            edit: "both",
            default: true,
          },
          {
            id: "shieldTrained",
            label: "受过盾牌训练",
            type: "boolean",
            edit: "both",
            default: true,
          },
          {
            ...integer("acBonus", "额外 AC（魔法、防御风格等）", -30, 50),
            edit: "both",
          },
          { id: "armorHint", label: "防御结算", type: "text", computed: true },
          {
            id: "customCategory",
            label: "自定 · 护甲类别",
            type: "choice",
            edit: "both",
            options: Object.entries(categories).map(([value, label]) => ({
              value,
              label,
            })),
          },
          {
            ...integer("customAc", "自定 · 基础 AC", 0, 100, 10),
            edit: "both",
          },
          {
            ...pound,
            id: "customArmorLb",
            label: "自定 · 护甲重量（磅）",
            edit: "both",
          },
        ],
      },
      {
        id: "arsenal",
        label: "武器与攻击",
        hint: `主手用快速攻击；其余武器加行后保存，逐行掷骰。按角色勾选熟练${modern ? "及已选精通（只提示）" : ""}；灵巧默认取力量、敏捷较高者。先攻击，命中后再掷伤害，重击请勾选。优劣势、弹药、额外骰与目标状态另行结算。`,
        fields: [
          {
            id: "mainWeapon",
            label: "主手武器",
            type: "choice",
            options,
            edit: "both",
          },
          {
            id: "mainProficient",
            label: "主手熟练",
            type: "boolean",
            default: true,
            edit: "both",
          },
          ...(modern
            ? [
                {
                  id: "mainMastered",
                  label: "主手已选精通",
                  type: "boolean",
                  default: true,
                  edit: "both",
                } as const,
              ]
            : []),
          {
            id: "mainTwoHands",
            label: "主手两用武器双手持握",
            type: "boolean",
            edit: "both",
          },
          {
            ...integer("mainMagic", "主手强化（命中和伤害）", -10, 10),
            edit: "both",
          },
          { id: "mainAttack", label: "主手结算", type: "text", computed: true },
          {
            id: "weapons",
            label: "其他武器（不要重复登记主手）",
            type: "list",
            edit: "both",
            maxItems: 30,
            item: [
              {
                id: "weapon",
                label: "预设",
                type: "choice",
                options: [...options, { value: "custom", label: "自定武器" }],
              },
              {
                id: "name",
                label: "别名（可留空）",
                type: "text",
                maxLength: 40,
              },
              {
                id: "ability",
                label: "使用属性",
                type: "choice",
                options: [
                  { value: "auto", label: "自动（自定默认力量）" },
                  ...abilities.map((value) => ({
                    value,
                    label: labels[value],
                  })),
                ],
              },
              {
                id: "proficient",
                label: "熟练",
                type: "boolean",
                default: true,
              },
              ...(modern
                ? [
                    {
                      id: "mastered",
                      label: "已选精通",
                      type: "boolean",
                    } as const,
                  ]
                : []),
              { id: "twoHands", label: "两用武器双手持握", type: "boolean" },
              integer("hitBonus", "命中调整", -50, 50),
              integer("damageBonus", "伤害调整", -50, 50),
              integer("dice", "自定 · 骰数", 1, 50, 1),
              integer("die", "自定 · 骰面", 2, 1000, 6),
              {
                id: "damageType",
                label: "自定 · 伤害类型",
                type: "text",
                maxLength: 20,
              },
              { ...pound, label: "自定 · 重量（磅）" },
            ],
          },
        ],
      },
      {
        id: "pack",
        label: "物品、钱币与负重",
        hint: "负重含防具、盾、主手、其他武器、背包与钱币（50 枚一磅）。装备单件一行，显式选择效果再装备；当前武器、防具和盾的强化请填零重，勿重复手加。未建模效果交主持裁定。物品按行消耗，数量归零后保留。收入直接改钱币；支付默认只扣指定面额。",
        fields: [
          {
            id: "inventory",
            label: "背包与消耗品",
            type: "list",
            edit: "both",
            maxItems: 100,
            item: [
              { id: "name", label: "名称", type: "text", maxLength: 60 },
              integer("quantity", "数量", 0, coinLimit, 1),
              pound,
              magicEffect,
              { id: "equipped", label: "已装备", type: "boolean" },
              { id: "attuned", label: "已同调", type: "boolean" },
              {
                id: "note",
                label: "用途、充能或持有位置",
                type: "text",
                maxLength: 200,
              },
            ],
          },
          ...coins.map(({ id, label }) => ({
            ...integer(id, label, 0, coinLimit),
            edit: "both" as const,
          })),
          {
            id: "goldValue",
            label: "合计（金币）",
            type: "number",
            computed: true,
          },
          {
            id: "carried",
            label: "当前负重（磅）",
            type: "number",
            computed: true,
          },
          {
            id: "capacity",
            label: "承载上限（磅）",
            type: "number",
            computed: true,
          },
          {
            id: "carryOverride",
            label: "自定承载（磅，0 按力量和体型）",
            type: "number",
            min: 0,
            max: 1_000_000,
            edit: "both",
          },
          { id: "loadHint", label: "负重、同调与装备效果", type: "text", computed: true },
        ],
      },
    ],
    actions: [
      {
        id: "quickAttack",
        label: "主手快速攻击",
        group: "arsenal",
        run: "both",
        params: attackParams,
      },
      {
        id: "quickDamage",
        label: "主手伤害",
        group: "arsenal",
        run: "both",
        params: damageParams,
      },
      {
        id: "weaponAttack",
        label: "武器攻击",
        list: "weapons",
        run: "both",
        params: attackParams,
      },
      {
        id: "weaponDamage",
        label: "武器伤害",
        list: "weapons",
        run: "both",
        params: damageParams,
      },
      {
        id: "useItem",
        label: "消耗物品",
        list: "inventory",
        run: "both",
        params: [quantity],
      },
      gearState,
      {
        id: "pay",
        label: "支付钱币",
        group: "pack",
        run: "both",
        params: [
          {
            id: "coin",
            label: "面额",
            type: "choice",
            default: "gp",
            options: coins.map(({ id, label }) => ({ value: id, label })),
          },
          quantity,
          {
            id: "exchange",
            label: "面额不足时允许余款按大面额重整",
            type: "boolean",
          },
        ],
      },
    ],
    compute(v) {
      const magic = artifacts(v, edition, armorWeight(v) === "none");
      return {
        ...defense(v, edition, magic.ac),
        ...load(v, edition, magic.hint),
        mainAttack: weaponProfile(v, mainHand(v, magic.weapon), edition, magic.archery).summary,
      };
    },
    async run(call) {
      const v = call.sheet.values;
      switch (call.action) {
        case "quickAttack":
        case "quickDamage":
          return strike(call, edition);
        case "weaponAttack":
        case "weaponDamage":
          return strike(call, edition, call.item ?? fail("请选择武器。"));
        case "pay":
          return pay(v, call.params);
        case "useItem":
          return useItem(v, call.item ?? fail("请选择物品。"), Number(call.params.amount));
        case "gearState":
          return changeGear(v, call.item?.id, call.params.op);
        default:
          throw new Error(`Unknown gear action: ${call.action}`);
      }
    },
  };
}
