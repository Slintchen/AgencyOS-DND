import type {
  SheetActionCall,
  SheetChoiceField,
  SheetField,
  SheetScalarField,
} from "@agencyos/module-sdk";
import { inspirationRoll, saveBonus, useInspiration } from "./checks.js";
import { classLevel, classLevels } from "./classes.js";
import { areaSides, falseLifeGrowth, spellProfiles } from "./spell-profiles.js";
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

// Each digit is the capacity of one rank, starting at rank 1. Track *spent* slots,
// so levelling up never silently refreshes the existing ones.
const slots = [
  "",
  "2",
  "3",
  "42",
  "43",
  "432",
  "433",
  "4331",
  "4332",
  "43331",
  "43332",
  "433321",
  "433321",
  "4333211",
  "4333211",
  "43332111",
  "43332111",
  "433321111",
  "433331111",
  "433332111",
  "433332211",
];
const ranks = Array.from({ length: 9 }, (_, i) => i + 1);
const arcana = ranks.slice(5);
const casting: Record<string, Ability> = {
  artificer: "int",
  bard: "cha",
  cleric: "wis",
  druid: "wis",
  paladin: "cha",
  ranger: "wis",
  sorcerer: "cha",
  warlock: "cha",
  wizard: "int",
};
const paladinOrRanger = (job: string) => job === "ranger" || job === "paladin";

function casters(v: Values, edition: Edition) {
  return classLevels(v).filter(
    ({ classId, level }) =>
      casting[classId] && !(edition === "2014" && paladinOrRanger(classId) && level === 1),
  );
}

export function pools(v: Values, edition: Edition) {
  // Pact Magic has its own pool. With just one Spellcasting class, use its
  // normal table even on a multiclass card (e.g. 2014 paladin 3 / fighter 2).
  const jobs = casters(v, edition).filter(({ classId }) => classId !== "warlock");
  let full = 0,
    half = 0;
  for (const { classId, level } of jobs) {
    // Artificer starts casting at level 1 and rounds up independently, even in 2014.
    if (classId === "artificer") full += Math.ceil(level / 2);
    else if (paladinOrRanger(classId)) half += level;
    else full += level;
  }
  const round = edition === "2014" && jobs.length > 1 ? Math.floor : Math.ceil;
  const standard = full + round(half / 2);
  const caster = Number(v.casterLevel) >= 0 ? Number(v.casterLevel) : standard;
  const pact = Number(v.pactLevel) >= 0 ? Number(v.pactLevel) : classLevel(v, "warlock");
  return {
    standard: slots[caster],
    pact,
    pactRank: Math.min(5, Math.ceil(pact / 2)),
    pactMax: pact >= 17 ? 4 : pact >= 11 ? 3 : pact >= 2 ? 2 : pact,
  };
}

// The preparation reference is for the base class only. Count granted spells
// separately, without hard caps that would block features or a DM ruling.
const warlockSpells = [2, 3, 4, 5, 6, 7, 8, 9, 10, 10, 11, 11, 12, 12, 13, 13, 14, 14, 15, 15];
function classSpells(v: Values, edition: Edition, job: string, level: number) {
  const index = level - 1;
  if (!casting[job]) return 0;
  if (job === "warlock") return warlockSpells[index];
  if (edition === "2014") {
    if (job === "bard")
      return [4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 15, 16, 18, 19, 19, 20, 22, 22, 22][index];
    if (job === "ranger") return level === 1 ? 0 : Math.ceil(level / 2) + 1;
    if (job === "sorcerer")
      return [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 12, 13, 13, 14, 14, 15, 15, 15, 15][index];
    if (job === "paladin" && level === 1) return 0;
    const halfPrepared = job === "paladin" || job === "artificer";
    return Math.max(1, mod(v, casting[job]) + (halfPrepared ? Math.floor(level / 2) : level));
  }
  if (paladinOrRanger(job) || job === "artificer")
    return [2, 3, 4, 5, 6, 6, 7, 7, 9, 9, 10, 10, 11, 11, 12, 12, 14, 14, 15, 15][index];
  if (job === "wizard")
    return [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 18, 19, 21, 22, 23, 24, 25][index];
  if (job === "sorcerer" && level <= 2) return level * 2;
  return [4, 5, 6, 7, 9, 10, 11, 12, 14, 15, 16, 16, 17, 17, 18, 18, 19, 20, 21, 22][index];
}

function spellCounts(v: Values, edition: Edition, job: string, level: number) {
  const base = job === "wizard" || job === "cleric" ? 3 : job === "sorcerer" ? 4 : 2;
  const cantrips =
    !casting[job] || paladinOrRanger(job)
      ? 0
      : base + Number(level >= (job === "artificer" ? 14 : 4)) + Number(level >= 10);
  const known = edition === "2014" && ["bard", "ranger", "sorcerer", "warlock"].includes(job);
  return { cantrips, kind: known ? "已知" : "已准备", count: classSpells(v, edition, job, level) };
}

function profile(v: Values, ability: Ability | undefined, edition: Edition) {
  const label = ability ? labels[ability] : "无默认施法属性";
  const spells = rows(v, "spells").filter(
    (s) => s.prepared && s.source === "class" && String(s.name).trim(),
  );
  const zero = spells.filter((s) => s.level === 0).length;
  if (rows(v, "multiclass").length) {
    const refs = casters(v, edition).map(({ classId, level, name }) => {
      const { cantrips, kind, count } = spellCounts(v, edition, classId, level);
      return `${name} ${level}级（${labels[casting[classId]]}）戏法 ${cantrips}，${kind} ${count}`;
    });
    return `${label} · 已登记职业戏法 ${zero}，法术 ${spells.length - zero} · ${refs.join("；") || "无基础施法职业"}`;
  }
  const { cantrips, kind, count } = spellCounts(v, edition, String(v.classId), classLevel(v));
  return `${label} · 职业戏法 ${zero}/${cantrips} · ${kind} ${spells.length - zero}/${count}（不含额外法术）`;
}

export function bonuses(v: Values, ability: Ability | undefined) {
  const bonus = ability ? mod(v, ability) + pb(v) : 0;
  return {
    spellAttack: bonus + Number(v.spellAttackAdjustment),
    spellDC: 8 + bonus + Number(v.spellDCAdjustment),
  };
}

export function abilityOf(v: Values, edition: Edition, row?: Values) {
  if (row && row.ability !== "auto") return row.ability as Ability;
  if (v.spellAbility !== "auto") return v.spellAbility as Ability;
  if (row?.source === "arcanum") return casting.warlock;
  return casting[casters(v, edition)[0]?.classId ?? String(v.classId)];
}

const spent = (v: Values, rank: number) => Number(v[`slotUsed${rank}`] ?? 0);
const arcaneKey = (rank: number) => `arcanumUsed${rank}`;

function summary(v: Values, edition: Edition) {
  const { standard, pact, pactRank, pactMax } = pools(v, edition);
  const parts = Array.from(
    standard,
    (max, i) => `${i + 1}环 ${Math.max(0, Number(max) - spent(v, i + 1))}/${max}`,
  );
  if (pact)
    parts.push(`契约 ${pactRank}环 ${Math.max(0, pactMax - Number(v.pactUsed))}/${pactMax}`);
  for (const rank of arcana)
    if (pact >= 2 * rank - 1) parts.push(`秘奥 ${rank}环 ${v[arcaneKey(rank)] ? 0 : 1}/1`);
  return parts.join(" · ") || "无法术位";
}

export function restoreMagic(
  _v: Values,
  rest: "short" | "long",
  _edition: Edition,
): Record<string, unknown> {
  const patch: Record<string, unknown> = { pactUsed: 0 };
  if (rest === "long") {
    patch.concentration = "";
    patch.arcaneRecoveryUsed = false;
    patch.cunningUsed = false;
    for (const rank of ranks) patch[`slotUsed${rank}`] = 0;
    for (const rank of arcana) patch[arcaneKey(rank)] = false;
  }
  return patch;
}

function recover(v: Values, params: Values, edition: Edition) {
  const wizard = classLevel(v, "wizard");
  if (!wizard || v.arcaneRecoveryUsed)
    fail("仅法师可在短休结束时使用一次奥术回想，请确认职业和剩余次数。");
  const patch: Record<string, unknown> = { arcaneRecoveryUsed: true };
  let total = 0;
  for (const rank of ranks.slice(0, 5)) {
    const n = Number(params[`rank${rank}`] ?? 0);
    if (!n) continue;
    if (n > spent(v, rank) || !pools(v, edition).standard[rank - 1])
      fail(`${rank} 环没有这么多已用法术位。`);
    total += n * rank;
    patch[`slotUsed${rank}`] = spent(v, rank) - n;
  }
  const max = Math.ceil(wizard / 2);
  if (!total || total > max) fail(`请选择要恢复的法术位，合计不超过 ${max} 环。`);
  return {
    patch,
    message: `奥术回想恢复合计 ${total} 环 · ${summary({ ...v, ...patch }, edition)}`,
  };
}

function cunning(v: Values, edition: Edition) {
  const { pact, pactMax } = pools(v, edition);
  const required = edition === "2014" ? 20 : 2;
  const name = edition === "2014" ? "魔能大师" : "秘法机巧";
  if (pact < required || v.cunningUsed || !v.pactUsed)
    fail(`需至少 ${required} 级邪术师、已用契约位及可用的${name}。`);
  const count = Math.min(Number(v.pactUsed), pact === 20 ? pactMax : Math.ceil(pactMax / 2));
  return {
    patch: { pactUsed: Number(v.pactUsed) - count, cunningUsed: true },
    message: `${name}恢复 ${count} 个契约位。`,
  };
}

const spellLimit = 150;
const statOptions = abilities.map((value) => ({ value, label: labels[value] }));
const targets = [
  { value: "none", label: "无 / 主持裁定" },
  { value: "attack", label: "法术攻击" },
  ...statOptions.map(({ value, label }) => ({ value, label: `目标${label}豁免` })),
];
const sides = [4, 6, 8, 10, 12, 20].map((n) => ({ value: String(n), label: `d${n}` }));
const columns: SheetScalarField[] = [
  { id: "name", type: "text", maxLength: 60, label: "法术名" },
  { id: "level", type: "integer", min: 0, max: 9, label: "基础环阶 · 0 为戏法" },
  { id: "prepared", type: "boolean", default: true, label: "已准备 / 可用" },
  {
    id: "source",
    type: "choice",
    label: "来源",
    options: [
      { value: "class", label: "职业" },
      { value: "extra", label: "额外准备" },
      { value: "granted", label: "特性 / 物品（可免位）" },
      { value: "arcanum", label: "邪术师秘奥" },
    ],
  },
  {
    id: "ability",
    type: "choice",
    label: "施法属性",
    options: [{ value: "auto", label: "随角色" }, ...statOptions],
  },
  { id: "concentration", type: "boolean", label: "需要专注" },
  { id: "ritual", type: "boolean", label: "仪式标签" },
  { id: "target", type: "choice", label: "判定", options: targets },
  {
    id: "effect",
    type: "choice",
    label: "效果",
    options: [
      { value: "damage", label: "伤害" },
      { value: "half", label: "伤害 · 豁免成功减半" },
      { value: "negate", label: "伤害 · 豁免成功无伤" },
      { value: "heal", label: "治疗" },
      { value: "other", label: "其他" },
    ],
  },
  { id: "dice", type: "integer", label: "基础骰数 · 0 可不掷", min: 0, max: 20 },
  { id: "sides", type: "choice", label: "骰面", options: sides },
  { id: "growth", type: "integer", label: "每升环 / 戏法成长增加骰数", min: 0, max: 3 },
  { id: "flat", type: "integer", label: "效果固定修正", min: -50, max: 50 },
  { id: "addMod", type: "boolean", label: "效果另加施法属性调整值" },
  { id: "range", type: "integer", label: "射程（尺）· -1 自动", min: -1, max: 5280, default: -1 },
  {
    id: "radius",
    type: "integer",
    label: "半径 / 锥线长度 / 立方边长（尺）· -1 自动，0 单体",
    min: -1,
    max: 600,
    default: -1,
  },
  {
    id: "rounds",
    type: "integer",
    label: "持续轮数 · -1 自动，0 瞬发",
    min: -1,
    max: 14400,
    default: -1,
  },
  {
    id: "timing",
    type: "choice",
    label: "施法时机",
    options: [
      { value: "auto", label: "随示例 / 动作" },
      { value: "action", label: "动作" },
      { value: "bonus", label: "附赠动作" },
      { value: "reaction", label: "反应（时机由主持裁定）" },
    ],
  },
  {
    id: "side",
    type: "choice",
    label: "作用对象与形状（锥线从自身朝目标，其余以目标为中心）",
    options: [
      { value: "auto", label: "随示例 / 效果" },
      { value: "enemy", label: "敌方" },
      { value: "ally", label: "友方（含自己）" },
      { value: "self", label: "自身" },
      { value: "any", label: "不分敌我" },
      ...areaSides.map(({ value, label }) => ({ value, label })),
    ],
  },
  {
    id: "notes",
    type: "text",
    label: "施法时间、距离、成分、持续与效果备注",
    multiline: true,
    maxLength: 600,
  },
];

export function examples(edition: Edition) {
  const healing = edition === "2014" ? 1 : 2;
  return {
    fireBolt: {
      name: "火焰箭",
      range: 120,
      target: "attack",
      dice: 1,
      sides: "10",
      growth: 1,
      notes: "动作 · 120 尺 · 火焰",
    },
    sacredFlame: {
      name: "圣火术",
      range: 60,
      target: "dex",
      dice: 1,
      sides: "8",
      growth: 1,
      notes: "动作 · 60 尺 · 光耀；豁免成功无伤害",
    },
    eldritchBlast: {
      name: "魔能爆",
      range: 120,
      target: "attack",
      dice: 1,
      sides: "10",
      notes: "动作 · 120 尺 · 力场。此处仅结算一束，5 / 11 / 17 级起共 2 / 3 / 4 束，各自攻击。",
    },
    detectMagic: {
      name: "侦测魔法",
      range: 0,
      side: "self",
      rounds: 100,
      effect: "other",
      level: 1,
      ritual: true,
      concentration: true,
      notes: "动作 · 自身 · 至多 10 分钟",
    },
    bless: {
      name: "祝福术",
      range: 30,
      side: "ally",
      rounds: 10,
      effect: "other",
      level: 1,
      concentration: true,
      notes: "动作 · 30 尺 · 至多 1 分钟；攻击与豁免另掷 d4，升环增加目标",
    },
    cureWounds: {
      name: "疗伤术",
      range: 5,
      level: 1,
      effect: "heal",
      dice: healing,
      sides: "8",
      growth: healing,
      addMod: true,
      notes: "动作 · 触及",
    },
    healingWord: {
      name: "治愈真言",
      range: 60,
      timing: "bonus",
      level: 1,
      effect: "heal",
      dice: healing,
      sides: "4",
      growth: healing,
      addMod: true,
      notes: "附赠动作 · 60 尺",
    },
    huntersMark: {
      name: "猎人印记",
      range: 90,
      timing: "bonus",
      rounds: 600,
      effect: "other",
      side: "enemy",
      level: 1,
      concentration: true,
      notes: "附赠动作 · 90 尺 · 命中时另加 1d6；升环可延时",
    },
    shield: {
      name: "护盾术",
      level: 1,
      range: 0,
      side: "self",
      timing: "reaction",
      rounds: 1,
      effect: "other",
      notes: "反应 · 自身 · AC +5，至下个自己回合开始",
    },
    guidingBolt: {
      name: "曳光弹",
      range: 120,
      rounds: 1,
      level: 1,
      target: "attack",
      dice: 4,
      sides: "6",
      growth: 1,
      notes: "动作 · 120 尺 · 光耀",
    },
    holdPerson: {
      name: "人类定身术",
      range: 60,
      rounds: 10,
      side: "enemy",
      effect: "other",
      level: 2,
      target: "wis",
      concentration: true,
      notes: "动作 · 60 尺 · 至多 1 分钟；升环增加目标",
    },
    fireball: {
      name: "火球术",
      range: 150,
      radius: 20,
      side: "any",
      effect: "half",
      level: 3,
      target: "dex",
      dice: 8,
      sides: "6",
      growth: 1,
      notes: "动作 · 150 尺 · 半径 20 尺 · 火焰；豁免成功减半",
    },
    ...spellProfiles(edition),
  };
}

function addSpell(v: Values, pick: string, edition: Edition) {
  const spells = rows(v, "spells");
  if (spells.length >= spellLimit) fail("法术记录已满，请先清理旧记录。");
  const sample = examples(edition)[pick as keyof ReturnType<typeof examples>];
  const blank = Object.fromEntries(
    columns.map((f) => [
      f.id,
      f.default ??
        (f.type === "choice"
          ? f.options[0].value
          : f.type === "boolean"
            ? false
            : f.type === "text"
              ? ""
              : 0),
    ]),
  );
  return {
    patch: { spells: [...spells, { ...blank, ...sample }] },
    message: `记录法术「${sample.name}」，请按职业与特性核对可用性。`,
  };
}

// Validate all costs before posting dice to the shared log. Slot and concentration
// changes are returned together for one version-checked update by the module.
function cost(v: Values, spell: Values, params: Values, edition: Edition) {
  const { standard, pact, pactMax, pactRank } = pools(v, edition);
  const base = Number(spell.level);
  const selected = Number(params.slot ?? 0);
  const method = params.method ?? "auto";
  const ritual = method === "ritual";
  if (selected && (method !== "auto" || !base || spell.source === "arcanum"))
    fail("只有消耗普通法术位时才指定环阶。");
  if (!spell.prepared && !(ritual && spell.source === "class" && classLevel(v, "wizard") > 0))
    fail("此法术尚未准备或不可用。");
  if (spell.source === "arcanum") {
    if (method !== "auto" || base < 6 || pact < 2 * base - 1 || v[arcaneKey(base)])
      fail("该环秘奥尚未解锁、已用或施法方式不符。");
    return { label: `${base} 环秘奥`, rank: base, patch: { [arcaneKey(base)]: true } };
  }
  if (ritual) {
    if (!spell.ritual || !base) fail("此法术不支持仪式施放。");
    if (
      edition === "2014" &&
      spell.source === "class" &&
      !["artificer", "bard", "cleric", "druid", "wizard"].some((id) => classLevel(v, id) > 0)
    )
      fail("该职业默认不具备仪式施法；若另有特性，请按额外来源记录。");
    return { label: `${base} 环仪式 · 另需 10 分钟`, rank: base, patch: {} };
  }
  if (method === "free") {
    if (spell.source !== "granted")
      fail("只有特性或物品授予的法术可指定免位，次数请在相应资源中扣除。");
    return { label: `免位 ${base} 环 · 另扣特性或物品次数`, rank: base, patch: {} };
  }
  if (!base) {
    if (method !== "auto") fail("戏法不消耗法术位。");
    return { label: "戏法", rank: 0, patch: {} };
  }
  if (method === "pact" || (!standard && !selected && pact)) {
    if (pactRank < base || Number(v.pactUsed) >= pactMax) fail("契约位环阶不足或已用完。");
    return {
      label: `契约 ${pactRank} 环`,
      rank: pactRank,
      patch: { pactUsed: Number(v.pactUsed) + 1 },
    };
  }
  const rank = selected || base;
  if (rank < base) fail("法术位不能低于基础环阶。");
  if (!standard[rank - 1] || spent(v, rank) >= Number(standard[rank - 1]))
    fail(`${rank} 环法术位不可用，请检查剩余或指定升环。`);
  return { label: `${rank} 环`, rank, patch: { [`slotUsed${rank}`]: spent(v, rank) + 1 } };
}

// The encounter selector can preview a higher slot explicitly; auto uses the
// lowest payable rank, preferring an ordinary slot to a pact slot on ties.
export function combatCost(v: Values, spell: Values, slot: number, edition: Edition) {
  if (!Number.isInteger(slot) || slot < 0 || slot > 9) fail("法术位应为 0 至 9 的整数。");
  if (!slot && spell.level && spell.source !== "arcanum") {
    const { standard, pactMax, pactRank } = pools(v, edition);
    const rank = ranks.find(
      (n) => n >= Number(spell.level) && spent(v, n) < Number(standard[n - 1]),
    );
    if (
      pactRank >= Number(spell.level) &&
      Number(v.pactUsed) < pactMax &&
      (!rank || pactRank < rank)
    )
      return cost(v, spell, { method: "pact" }, edition);
    if (rank) slot = rank;
  }
  return cost(v, spell, { slot }, edition);
}

export function spellDice(
  v: Values,
  spell: Values,
  ability: Ability,
  rank: number,
  critical: boolean,
) {
  const scale = rank
    ? rank - Number(spell.level)
    : [5, 11, 17].filter((n) => Number(v.level) >= n).length;
  const effect = spell.effect === "other" ? "效果" : spell.effect === "heal" ? "治疗" : "伤害";
  const count =
    (Number(spell.dice ?? 0) + Number(spell.growth ?? 0) * scale) *
    (critical && effect === "伤害" ? 2 : 1);
  const bonus = Number(spell.flat ?? 0) + (spell.addMod ? mod(v, ability) : 0);
  return { count, effect, bonus, expression: `${count}d${spell.sides}` };
}

async function cast(call: SheetActionCall, edition: Edition) {
  const {
    sheet: { values: v, computed },
    item: spell,
    params,
  } = call;
  if (!spell || !String(spell.name).trim()) fail("请选择具名法术。");
  if (computed.incapacitated) fail("失能期间不能施法。");
  const { label, rank, patch } = cost(v, spell, params, edition);
  const ability = abilityOf(v, edition, spell);
  if (!ability) fail("请为此法术或角色指定施法属性。");
  const { spellAttack, spellDC } = bonuses(v, ability);
  const details = [`施放「${spell.name}」· ${label}`];
  if (spell.concentration) {
    Object.assign(patch, { concentration: spell.name });
    details.push(v.concentration ? `替换「${v.concentration}」的专注` : "开始专注");
  }
  let critical = false;
  let missed = false;
  if (spell.target === "attack") {
    const { style, spend } = inspirationRoll(v, params, edition);
    if (spend) {
      Object.assign(patch, { inspiration: false });
      details.push("消耗灵感");
    }
    const hit = await d20(call, "法术攻击", spellAttack - penalty(v, edition), style);
    critical = hit.natural === 20;
    const ac = Number(params.ac ?? 0);
    missed = !critical && (hit.natural === 1 || (ac > 0 && hit.total < ac));
    details.push(
      `攻击 ${hit.text}${ac ? ` 对 AC ${ac}` : ""}（${critical ? "重击" : missed ? "未命中" : ac ? "命中" : "请核对命中"}）`,
    );
  } else if (spell.target !== "none")
    details.push(`目标进行${labels[spell.target as Ability]}豁免 DC ${spellDC}`);
  const { count, bonus: base, effect, expression } = spellDice(v, spell, ability, rank, critical);
  const bonus = base + falseLifeGrowth(spell, edition, rank);
  if (!missed && (count || bonus)) {
    const dice = count ? (await call.roll(expression, { purpose: `法术${effect}` })).total : 0;
    const total = spell.effect === "other" ? dice + bonus : Math.max(0, dice + bonus);
    details.push(
      `${effect}参考 ${count ? `${expression}［${dice}］ ` : ""}${signed(bonus)} = ${total}，由主持结算`,
    );
  }
  return { message: details.join(" · "), ...(Object.keys(patch).length ? { patch } : {}) };
}

export function magic(edition: Edition): Part {
  const legacy = edition === "2014";
  const rollParams: SheetScalarField[] = legacy ? [mode, useInspiration] : [mode];
  const sample: SheetChoiceField = {
    id: "sample",
    label: "选择并追加到列表",
    type: "choice",
    options: Object.entries(examples(edition)).map(([value, s]) => ({ value, label: s.name })),
  };
  const counters: SheetField[] = ranks.map((rank) => ({
    id: `slotUsed${rank}`,
    type: "integer",
    min: 0,
    max: 4,
    label: `${rank} 环已用`,
    edit: "both",
  }));
  return {
    groups: [
      {
        id: "spellcasting",
        label: "施法与专注",
        hint: "施法属性默认按主职、副职顺序取首个施法职业。各职业分别核对准备数与可学环阶，不同施法属性请在法术行指定。子职与特殊来源可手动覆盖，施法资格及效果由主持裁定。受伤后按提示进行专注豁免。",
        fields: [
          {
            id: "spellProfile",
            type: "text",
            computed: true,
            label: "施法属性与各职业参考",
            maxLength: 500,
          },
          {
            id: "spellAbility",
            type: "choice",
            label: "施法属性",
            edit: "both",
            options: [{ value: "auto", label: "随职业" }, ...statOptions],
          },
          { id: "spellAttack", type: "integer", computed: true, label: "法术攻击加值（未扣力竭）" },
          { id: "spellDC", type: "integer", computed: true, label: "法术豁免 DC" },
          {
            id: "spellAttackAdjustment",
            type: "integer",
            min: -20,
            max: 20,
            edit: "both",
            label: "法术攻击额外修正",
          },
          {
            id: "spellDCAdjustment",
            type: "integer",
            min: -20,
            max: 20,
            edit: "both",
            label: "法术 DC 额外修正",
          },
          {
            id: "concentration",
            type: "text",
            maxLength: 60,
            edit: "both",
            label: "正在专注（空白为无）",
          },
        ],
      },
      {
        id: "spellbook",
        label: "法术记录",
        hint: "桌卡按行施放只给参考值；遭遇内自动结算，只有该路径计入每回合施法限制。-1 随同名同环示例，无示例默认动作、60 尺、单体、瞬发（专注 10 轮）；伤害默认对敌，治疗对友。自填持续效果由主持裁定。",
        fields: [
          {
            id: "spells",
            type: "list",
            label: "戏法与法术",
            item: columns,
            edit: "both",
            maxItems: spellLimit,
          },
        ],
      },
      {
        id: "spellSlots",
        label: "法术位与契约",
        hint: "普通位自动合并各基础施法职业，契约位单列。奥法骑士、诡术师等子职请手填合计等效等级。记录的是已用数量。普通位和秘奥长休恢复，契约位短休也恢复。覆盖等级填 -1 跟随职业，0 关闭，1–20 指定。",
        fields: [
          { id: "slotSummary", type: "text", label: "剩余 / 上限", computed: true, maxLength: 300 },
          {
            id: "casterLevel",
            type: "integer",
            min: -1,
            max: 20,
            default: -1,
            edit: "both",
            label: "普通位 · 等效全施法等级",
          },
          {
            id: "pactLevel",
            type: "integer",
            min: -1,
            max: 20,
            default: -1,
            edit: "both",
            label: "契约 · 邪术师等级",
          },
          ...counters,
          { id: "pactUsed", type: "integer", min: 0, max: 4, label: "契约位已用", edit: "both" },
          ...arcana.map((n): SheetField => ({
            id: arcaneKey(n),
            type: "boolean",
            label: `${n} 环秘奥已用`,
            edit: "both",
          })),
          { id: "arcaneRecoveryUsed", type: "boolean", label: "奥术回想已用", edit: "both" },
          {
            id: "cunningUsed",
            type: "boolean",
            label: legacy ? "魔能大师已用" : "秘法机巧已用",
            edit: "both",
          },
        ],
      },
    ],
    actions: [
      {
        id: "addSpell",
        group: "spellbook",
        label: "追加示例法术",
        run: "both",
        activeOnly: false,
        params: [sample],
      },
      {
        id: "castSpell",
        list: "spells",
        label: "施法",
        run: "both",
        hint: "默认用本环；仅有契约位时自动用契约。仪式额外用时，免位需手扣对应特性或物品。新专注替换旧专注。",
        params: [
          {
            id: "method",
            type: "choice",
            label: "施法方式",
            options: [
              { value: "auto", label: "常规 / 戏法 / 秘奥" },
              { value: "pact", label: "契约位" },
              { value: "ritual", label: "仪式" },
              { value: "free", label: "特性或物品免位" },
            ],
          },
          { id: "slot", type: "integer", min: 0, max: 9, label: "普通位指定环阶 · 0 自动" },
          ...rollParams,
          { id: "ac", type: "integer", min: 0, max: 100, label: "目标 AC · 0 由主持判定" },
        ],
      },
      {
        id: "concentrationSave",
        group: "spellcasting",
        label: "专注豁免",
        run: "both",
        params: [
          {
            id: "dc",
            type: "integer",
            min: 1,
            max: legacy ? 99999 : 30,
            default: 10,
            label: "体质豁免 DC",
          },
          ...rollParams,
        ],
      },
      { id: "endConcentration", group: "spellcasting", label: "结束专注", run: "both" },
      {
        id: "arcaneRecovery",
        group: "spellSlots",
        label: "法师 · 奥术回想",
        run: "both",
        hint: `短休结束时选择恢复数量，总环阶不超过法师等级一半（向上取整）。${legacy ? "每日一次，长休代重置，跨日请手调。" : "长休恢复。"}`,
        params: ranks.slice(0, 5).map((n) => ({
          id: `rank${n}`,
          type: "integer",
          min: 0,
          max: 4,
          label: `恢复 ${n} 环数量`,
        })),
      },
      {
        id: "magicalCunning",
        group: "spellSlots",
        label: legacy ? "邪术师 · 魔能大师" : "邪术师 · 秘法机巧",
        run: "both",
        hint: legacy
          ? "20 级，花费 1 分钟恢复全部契约位。长休恢复使用次数。"
          : "至少 2 级，花费 1 分钟，恢复至多一半契约位（向上取整），20 级恢复全部。长休恢复使用次数。",
      },
    ],
    compute(v) {
      const ability = abilityOf(v, edition);
      return {
        spellProfile: profile(v, ability, edition),
        slotSummary: summary(v, edition),
        ...bonuses(v, ability),
      };
    },
    async run(call) {
      const v = call.sheet.values;
      switch (call.action) {
        case "addSpell":
          return addSpell(v, String(call.params.sample), edition);
        case "castSpell":
          return cast(call, edition);
        case "arcaneRecovery":
          return recover(v, call.params, edition);
        case "magicalCunning":
          return cunning(v, edition);
        case "endConcentration":
          if (!v.concentration) fail("当前没有专注法术。");
          return { patch: { concentration: "" }, message: `结束对「${v.concentration}」的专注。` };
        case "concentrationSave": {
          if (!v.concentration) fail("当前没有专注法术。");
          const { style, spend } = inspirationRoll(v, call.params, edition);
          const save = await d20(
            call,
            "专注体质豁免",
            saveBonus(v, "con", edition) - penalty(v, edition),
            style,
          );
          const success = save.total >= Number(call.params.dc);
          const patch = {
            ...(spend ? { inspiration: false } : {}),
            ...(!success ? { concentration: "" } : {}),
          };
          return {
            message: `${spend ? "消耗灵感 · " : ""}「${v.concentration}」专注豁免 ${save.text} 对 DC ${call.params.dc}，${success ? "维持" : "失去"}专注。`,
            ...(success && !spend ? {} : { patch }),
          };
        }
        default:
          throw new Error(`Unknown spell action: ${call.action}`);
      }
    },
  };
}
