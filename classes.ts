import {
  abilities,
  fail,
  labels,
  mod,
  rows,
  type Ability,
  type Edition,
  type Part,
  type Values,
} from "./core.js";

const careers: Record<string, { name: string; die: number; saves: Ability[] }> = {
  barbarian: { name: "野蛮人", die: 12, saves: ["str", "con"] },
  bard: { name: "吟游诗人", die: 8, saves: ["dex", "cha"] },
  cleric: { name: "牧师", die: 8, saves: ["wis", "cha"] },
  druid: { name: "德鲁伊", die: 8, saves: ["int", "wis"] },
  fighter: { name: "战士", die: 10, saves: ["str", "con"] },
  monk: { name: "武僧", die: 8, saves: ["str", "dex"] },
  paladin: { name: "圣武士", die: 10, saves: ["wis", "cha"] },
  ranger: { name: "游侠", die: 10, saves: ["str", "dex"] },
  rogue: { name: "游荡者", die: 8, saves: ["dex", "int"] },
  sorcerer: { name: "术士", die: 6, saves: ["con", "cha"] },
  warlock: { name: "邪术师", die: 8, saves: ["wis", "cha"] },
  wizard: { name: "法师", die: 6, saves: ["int", "wis"] },
  artificer: { name: "奇械师", die: 8, saves: ["con", "int"] },
};

function career(v: Values) {
  return careers[String(v.classId ?? "fighter")];
}

const classOptions = Object.entries(careers).map(([value, entry]) => ({
  value,
  label: entry.name,
}));

// Old cards have no multiclass list. Only the secondary levels are stored so a
// change to total level can never leave two conflicting primary levels behind.
export function classLevel(v: Values, id?: string): number {
  const other = rows(v, "multiclass");
  if (id !== undefined && id !== (v.classId ?? "fighter"))
    return Number(other.find((row) => row.classId === id)?.level ?? 0);
  return Number(v.level) - other.reduce((sum, row) => sum + Number(row.level), 0);
}

export function validateMulticlass(v: Values): void {
  if (v.multiclass === undefined) return;
  if (!Array.isArray(v.multiclass)) fail("兼职应为副职列表。");
  if (!v.multiclass.length) return;
  if (typeof v.classId !== "string" || !Object.hasOwn(careers, v.classId)) fail("请选择主职。");
  if (typeof v.level !== "number" || !Number.isInteger(v.level) || v.level < 1 || v.level > 20)
    fail("总等级须为 1 至 20 的整数。");
  const seen = new Set([v.classId]);
  for (const row of rows(v, "multiclass")) {
    if (!row || typeof row.classId !== "string" || !Object.hasOwn(careers, row.classId))
      fail("请选择有效的副职。");
    if (seen.has(row.classId)) fail("主职与副职不能重复，同一职业请合并等级。");
    seen.add(row.classId);
    if (typeof row.level !== "number" || !Number.isInteger(row.level) || row.level < 1)
      fail("每项副职等级须为正整数。");
  }
  if (classLevel(v) < 1) fail("副职等级之和须小于总等级，请为主职保留至少 1 级。");
}

export function classLevels(v: Values) {
  const entry = (classId: string, level: number) => ({ classId, level, ...careers[classId] });
  return [
    entry(String(v.classId ?? "fighter"), classLevel(v)),
    ...rows(v, "multiclass").map((row) => entry(String(row.classId), Number(row.level))),
  ];
}

export function hitDie(v: Values): number {
  return career(v).die;
}

export function saves(v: Values, edition: Edition = "2024"): Ability[] {
  if (classLevel(v, "monk") >= 14) return [...abilities];
  const trained = new Set(career(v).saves);
  if (classLevel(v, "rogue") >= 15) {
    trained.add("wis");
    if (edition === "2024") trained.add("cha");
  }
  return [...trained];
}

// Before exhaustion. The same fixed-gain calculation applies in both editions.
export function maxHp(v: Values, _edition: Edition): number {
  const con = mod(v, "con");
  let base = hitDie(v) + con;
  for (const [index, { die, level }] of classLevels(v).entries()) {
    const gain = Math.max(1, die / 2 + 1 + con);
    base += (level - Number(index === 0)) * gain;
  }
  return Math.max(1, base + Number(v.hpAdjustment ?? 0));
}

const xpByLevel = [
  0, 300, 900, 2700, 6500, 14000, 23000, 34000, 48000, 64000, 85000, 100000, 120000, 140000, 165000,
  195000, 225000, 265000, 305000, 355000,
];

// Each entry marks a newly available feature, not an automatic activation of its effects.
type Track = Record<number, string>;
const revised: Record<string, Track> = {
  artificer: {
    1: "施法、工艺魔法（另获修复术）",
    2: "仿制魔法物品（手动登记方案与物品）",
    3: "子职",
    5: "子职",
    6: "魔法物品工艺师",
    7: "灵光一闪",
    9: "子职",
    10: "魔法物品熟稔",
    11: "储法物品（手动登记法术与次数）",
    14: "进阶奇械术",
    15: "子职",
    18: "魔法物品大师",
    20: "奇械之魂",
  },
  barbarian: {
    1: "狂暴、无甲防御、武器精通",
    2: "危险感知、鲁莽攻击",
    3: "子职、原初知识",
    5: "额外攻击、快速移动",
    6: "子职",
    7: "野性直觉、本能突进",
    9: "凶猛打击",
    10: "子职",
    11: "不屈狂暴",
    13: "强化凶猛打击",
    14: "子职",
    15: "持久狂暴",
    17: "强化凶猛打击",
    18: "不屈之力",
    20: "原初勇士（手调力量、体质）",
  },
  bard: {
    1: "吟游激励、施法",
    2: "专精、万事通",
    3: "子职",
    5: "激励之泉",
    6: "子职",
    7: "反迷惑",
    9: "专精",
    10: "魔法奥秘",
    14: "子职",
    18: "超凡激励",
    20: "创造真言",
  },
  cleric: {
    1: "施法、神圣职分",
    2: "引导神力",
    3: "子职",
    5: "灼烧亡灵",
    6: "子职",
    7: "祝福打击",
    10: "神圣干预",
    14: "强化祝福打击",
    17: "子职",
    20: "高等神圣干预",
  },
  druid: {
    1: "施法、德鲁伊语、原初职分",
    2: "荒野形态、野性伙伴",
    3: "子职",
    5: "野性复苏",
    6: "子职",
    7: "元素之怒",
    10: "子职",
    14: "子职",
    15: "强化元素之怒",
    18: "兽形施法",
    20: "大德鲁伊",
  },
  fighter: {
    1: "战斗风格、回气、武器精通",
    2: "动作如潮、战术思维",
    3: "子职",
    5: "额外攻击、战术移位",
    7: "子职",
    9: "不屈、战术大师",
    10: "子职",
    11: "三连击",
    13: "不屈提升、研判攻击",
    15: "子职",
    17: "动作如潮及不屈提升",
    18: "子职",
    20: "四连击",
  },
  monk: {
    1: "武艺、无甲防御",
    2: "专注点、无甲移动、超凡代谢",
    3: "拨挡攻击、子职",
    4: "缓落",
    5: "额外攻击、震慑拳",
    6: "强化打击、子职",
    7: "闪避",
    9: "轻身行走",
    10: "强化专注、自我复原",
    11: "子职",
    13: "拨挡能量",
    14: "全豁免熟练",
    15: "完美专注",
    17: "子职",
    18: "卓越防御",
    20: "身心合一（手调敏捷、感知）",
  },
  paladin: {
    1: "圣疗、施法、武器精通",
    2: "战斗风格、至圣斩",
    3: "引导神力、子职",
    5: "额外攻击、忠诚坐骑",
    6: "守护灵光",
    7: "子职",
    9: "斥退敌人",
    10: "勇气灵光",
    11: "光耀打击",
    14: "复原之触",
    15: "子职",
    18: "灵光扩展",
    20: "子职",
  },
  ranger: {
    1: "施法、宿敌、武器精通",
    2: "熟练探索者、战斗风格",
    3: "子职",
    5: "额外攻击",
    6: "游走",
    7: "子职",
    9: "专精",
    10: "不知疲倦",
    11: "子职",
    13: "不懈猎手",
    14: "自然面纱",
    15: "子职",
    17: "精准猎手",
    18: "野性感官",
    20: "宿敌杀手",
  },
  rogue: {
    1: "专精、偷袭、盗贼黑话、武器精通",
    2: "灵巧动作",
    3: "子职、稳固瞄准",
    5: "诡诈打击、反射闪避",
    6: "专精",
    7: "闪避、可靠才能",
    9: "子职",
    11: "强化诡诈打击",
    13: "子职",
    14: "险诈打击",
    15: "感知及魅力豁免熟练",
    17: "子职",
    18: "难以捉摸",
    20: "幸运一击",
  },
  sorcerer: {
    1: "施法、天生术法",
    2: "术法源泉、超魔",
    3: "子职",
    5: "术法复原",
    6: "子职",
    7: "术法化身",
    10: "超魔",
    14: "子职",
    17: "超魔",
    18: "子职",
    20: "术法登神",
  },
  warlock: {
    1: "魔能祈唤、契约魔法",
    2: "秘法机巧",
    3: "子职",
    6: "子职",
    9: "联络宗主",
    10: "子职",
    11: "秘奥六环",
    13: "秘奥七环",
    14: "子职",
    15: "秘奥八环",
    17: "秘奥九环",
    20: "魔能大师",
  },
  wizard: {
    1: "施法、仪式专家、奥术回想",
    2: "学者",
    3: "子职",
    5: "记忆法术",
    6: "子职",
    10: "子职",
    14: "子职",
    18: "法术精通",
    20: "招牌法术",
  },
};

const classic: Record<string, Track> = {
  artificer: {
    1: "魔法工艺、施法",
    2: "物品注法（手动登记注法与物品）",
    3: "子职、称手工具",
    5: "子职",
    6: "工具专精",
    7: "灵光一闪",
    9: "子职",
    10: "魔法物品熟稔",
    11: "储法物品（手动登记法术与次数）",
    14: "魔法物品专家",
    15: "子职",
    18: "魔法物品大师",
    20: "奇械之魂",
  },
  barbarian: {
    1: "狂暴、无甲防御",
    2: "鲁莽攻击、危险感知",
    3: "子职",
    5: "额外攻击、快速移动",
    6: "子职",
    7: "野性直觉",
    9: "凶蛮重击（1骰）",
    10: "子职",
    11: "不屈狂暴",
    13: "凶蛮重击（2骰）",
    14: "子职",
    15: "持久狂暴",
    17: "凶蛮重击（3骰）",
    18: "不屈之力",
    20: "原初勇士（手调力量、体质）、无限狂暴",
  },
  bard: {
    1: "施法、吟游激励",
    2: "万事通、休憩之歌 d6",
    3: "子职、专精",
    5: "激励之泉",
    6: "反迷惑、子职",
    9: "休憩之歌 d8",
    10: "专精、魔法奥秘",
    13: "休憩之歌 d10",
    14: "魔法奥秘、子职",
    17: "休憩之歌 d12",
    18: "魔法奥秘",
    20: "超凡激励",
  },
  cleric: {
    1: "施法、子职",
    2: "引导神力、子职",
    5: "摧毁亡灵 CR 1/2",
    6: "引导神力提升、子职",
    8: "摧毁亡灵 CR 1、子职",
    10: "神圣干预",
    11: "摧毁亡灵 CR 2",
    14: "摧毁亡灵 CR 3",
    17: "摧毁亡灵 CR 4、子职",
    18: "引导神力提升",
    20: "强化神圣干预",
  },
  druid: {
    1: "德鲁伊语、施法",
    2: "荒野形态、子职",
    4: "荒野形态提升",
    6: "子职",
    8: "荒野形态提升",
    10: "子职",
    14: "子职",
    18: "不老之躯、兽形施法",
    20: "大德鲁伊（无限荒野形态）",
  },
  fighter: {
    1: "战斗风格、回气",
    2: "动作如潮",
    3: "子职",
    5: "额外攻击",
    7: "子职",
    9: "不屈",
    10: "子职",
    11: "三连击",
    13: "不屈提升",
    15: "子职",
    17: "动作如潮及不屈提升",
    18: "子职",
    20: "四连击",
  },
  monk: {
    1: "无甲防御、武艺",
    2: "气、无甲移动",
    3: "子职、拨挡飞弹",
    4: "缓落",
    5: "额外攻击、震慑拳",
    6: "气驭拳、子职",
    7: "闪避、心如止水",
    9: "轻身行走",
    10: "百毒不侵",
    11: "子职",
    13: "通晓言语",
    14: "全豁免熟练",
    15: "不老之躯",
    17: "子职",
    18: "空灵体",
    20: "超凡入圣",
  },
  paladin: {
    1: "神圣感知、圣疗",
    2: "战斗风格、施法、至圣斩",
    3: "神圣健康、子职、引导神力",
    5: "额外攻击",
    6: "守护灵光",
    7: "子职",
    10: "勇气灵光",
    11: "强化至圣斩",
    14: "净化之触",
    15: "子职",
    18: "灵光扩展",
    20: "子职",
  },
  ranger: {
    1: "宿敌、自然探索者",
    2: "战斗风格、施法",
    3: "子职、原初感知",
    5: "额外攻击",
    6: "宿敌及自然探索者提升",
    7: "子职",
    8: "大地行者",
    10: "自然探索者提升、遁入环境",
    11: "子职",
    14: "宿敌提升、消失",
    15: "子职",
    18: "野性感官",
    20: "宿敌杀手",
  },
  rogue: {
    1: "专精、偷袭、盗贼黑话",
    2: "灵巧动作",
    3: "子职",
    5: "反射闪避",
    6: "专精",
    7: "闪避",
    9: "子职",
    11: "可靠才能",
    13: "子职",
    14: "盲感",
    15: "感知豁免熟练",
    17: "子职",
    18: "难以捉摸",
    20: "幸运一击",
  },
  sorcerer: {
    1: "施法、子职",
    2: "术法源泉",
    3: "超魔",
    6: "子职",
    10: "超魔",
    14: "子职",
    17: "超魔",
    18: "子职",
    20: "术法复原",
  },
  warlock: {
    1: "子职、契约魔法",
    2: "魔能祈唤",
    3: "契约恩赐",
    6: "子职",
    10: "子职",
    11: "秘奥六环",
    13: "秘奥七环",
    14: "子职",
    15: "秘奥八环",
    17: "秘奥九环",
    20: "魔能大师",
  },
  wizard: {
    1: "施法、奥术回想",
    2: "子职",
    6: "子职",
    10: "子职",
    14: "子职",
    18: "法术精通",
    20: "招牌法术",
  },
};

function skillChoices(id: string, edition: Edition) {
  const modern = edition === "2024";
  const choices: Record<string, string> = {
    artificer: "选 2：奥秘、历史、调查、医药、自然、察觉、巧手",
    barbarian: "选 2：驯兽、运动、威吓、自然、察觉、生存",
    bard: "任选 3 项技能",
    cleric: "选 2：历史、洞悉、医药、游说、宗教",
    druid: "选 2：驯兽、奥秘、洞悉、医药、自然、察觉、宗教、生存",
    fighter: "选 2：体操、驯兽、运动、历史、洞悉、威吓、察觉、生存" + (modern ? "、游说" : ""),
    monk: "选 2：体操、运动、历史、洞悉、宗教、隐匿",
    paladin: "选 2：运动、洞悉、威吓、医药、游说、宗教",
    ranger: "选 3：驯兽、运动、洞悉、调查、自然、察觉、隐匿、生存",
    rogue:
      "选 4：体操、运动、欺瞒、洞悉、威吓、调查、察觉、游说、巧手、隐匿" + (modern ? "" : "、表演"),
    sorcerer: "选 2：奥秘、欺瞒、洞悉、威吓、游说、宗教",
    warlock: "选 2：奥秘、欺瞒、历史、威吓、调查、自然、宗教",
    wizard: "选 2：奥秘、历史、洞悉、调查、医药、宗教" + (modern ? "、自然" : ""),
  };
  return choices[id];
}

function classTraining(v: Values, edition: Edition) {
  const modern = edition === "2024";
  const common = "简易与军用武器；轻甲、中甲、盾";
  const heavy = "简易与军用武器；轻甲、中甲、重甲、盾";
  const swords = "简易武器、手弩、长剑、刺剑、短剑";
  const arcane = modern ? "简易武器；无护甲训练" : "匕首、飞镖、投石索、长棍、轻弩；无护甲训练";
  const training: Record<string, string> = {
    artificer:
      "简易武器" +
      (modern ? "" : "（枪械熟练可选）") +
      "；轻甲、中甲、盾；盗贼工具、修补工具、任选 1 种工匠工具",
    barbarian: common,
    bard: `${modern ? "简易武器" : swords}；轻甲；任选 3 种乐器`,
    cleric: "简易武器；轻甲、中甲、盾" + (modern ? "（守护者另加军用武器、重甲）" : ""),
    druid: modern
      ? "简易武器；轻甲、盾（卫士另加军用武器、中甲）；草药工具"
      : "木棒、匕首、飞镖、标枪、硬头锤、长棍、弯刀、镰刀、投石索、矛；轻甲、中甲、盾（非金属）；草药工具",
    fighter: heavy,
    monk: `简易武器、${modern ? "轻型军用武器" : "短剑"}；无护甲训练；任选 1 种工匠工具或乐器`,
    paladin: heavy,
    ranger: common,
    rogue: `${modern ? "简易武器、具有灵巧或轻型属性的军用武器" : swords}；轻甲；盗贼工具`,
    sorcerer: arcane,
    warlock: "简易武器；轻甲",
    wizard: arcane,
  };
  const level = classLevel(v);
  const mastery: Record<string, number> = {
    barbarian: 2 + Number(level >= 4) + Number(level >= 10),
    fighter: 3 + Number(level >= 4) + Number(level >= 10) + Number(level >= 16),
    paladin: 2,
    ranger: 2,
    rogue: 2,
  };
  const id = String(v.classId);
  return training[id] + (modern && mastery[id] ? `；武器精通选 ${mastery[id]} 种` : "");
}

function progress(id: string, level: number, edition: Edition) {
  const track = edition === "2024" ? revised[id] : classic[id];
  const result: string[] = [];
  for (let n = 1; n <= level; n++) {
    const features: string[] = [];
    if (track[n]) features.push(track[n]);
    if (
      [4, 8, 12, 16].includes(n) ||
      (id === "fighter" && [6, 14].includes(n)) ||
      (id === "rogue" && n === 10)
    )
      features.push("属性提升或专长");
    if (n === 19) features.push(edition === "2024" ? "史诗恩惠或专长" : "属性提升或专长");
    if (features.length) result.push(`${n}级 ${features.join("、")}`);
  }
  return result.join("；");
}

const counters = ["classSpent", "secondarySpent", "thirdSpent", "fourthSpent"] as const;
const refreshLabels = { short: "短休回满", one: "短休回1", long: "长休回满" };
type Pool = {
  key: (typeof counters)[number];
  name: string;
  max: number;
  spent: number;
  refresh: keyof typeof refreshLabels;
};

// Assign each counter to a stable slot even when a lower-level feature is not yet available.
export function resources(v: Values, edition: Edition, id = String(v.classId)) {
  const modern = edition === "2024";
  const level = classLevel(v, id);
  const pools: Pool[] = [];
  function add(slot: 1 | 2 | 3 | 4, name: string, max: number, refresh: Pool["refresh"] = "long") {
    const key = counters[slot - 1];
    pools.push({ key, name, max, refresh, spent: Number(v[key] ?? 0) });
  }
  const available = (a: Ability) => Math.max(1, mod(v, a));
  switch (id) {
    case "artificer":
      if (modern) add(1, "工艺魔法", available("int"));
      if (modern && level >= 6) {
        add(2, "汲取魔法物品（额外法术位手记）", 1);
        add(3, "转变魔法物品", 1);
      }
      if (level >= 7) add(4, "灵光一闪", available("int"), modern && level >= 14 ? "one" : "long");
      break;
    case "barbarian":
      if (!modern && level === 20) break;
      add(1, "狂暴", 2 + [3, 6, 12, 17].filter((n) => level >= n).length, modern ? "one" : "long");
      if (modern && level >= 15) add(2, "持久狂暴·先攻回满", 1);
      break;
    case "bard":
      add(1, "吟游激励", available("cha"), level >= 5 ? "short" : "long");
      break;
    case "cleric":
      if (level >= 2) {
        const uses = level >= 18 ? 3 : level >= 6 ? 2 : 1;
        add(1, "引导神力", modern ? uses + 1 : uses, modern ? "one" : "short");
      }
      if (level >= 10) add(2, "神圣干预（特殊冷却手调）", 1);
      break;
    case "druid":
      if (!modern) {
        if (level >= 2 && level < 20) add(1, "荒野形态", 2, "short");
        break;
      }
      if (level >= 2) add(1, "荒野形态", level >= 17 ? 4 : level >= 6 ? 3 : 2, "one");
      if (level >= 5) add(2, "野性复苏·换法术位", 1);
      break;
    case "fighter":
      if (modern) add(1, "回气", level >= 10 ? 4 : level >= 4 ? 3 : 2, "one");
      else add(1, "回气", 1, "short");
      if (level >= 2) add(2, "动作如潮", level >= 17 ? 2 : 1, "short");
      if (level >= 9) add(3, "不屈", level >= 17 ? 3 : level >= 13 ? 2 : 1);
      break;
    case "monk":
      if (level >= 2) {
        add(1, modern ? "专注点" : "气", level, "short");
        if (modern) add(2, "超凡代谢·先攻回满", 1);
      }
      break;
    case "paladin":
      add(1, "圣疗点", 5 * level);
      if (!modern) {
        if (level >= 3) add(2, "引导神力", 1, "short");
        add(3, "神圣感知", Math.max(0, 1 + mod(v, "cha")));
        if (level >= 14) add(4, "净化之触", available("cha"));
        break;
      }
      if (level >= 3) add(2, "引导神力", level >= 11 ? 3 : 2, "one");
      if (level >= 2) add(3, "至圣斩免位", 1);
      if (level >= 5) add(4, "忠诚坐骑免位", 1);
      break;
    case "ranger":
      if (!modern) break;
      add(1, "猎人印记免位", 2 + Math.floor((level - 1) / 4));
      if (level >= 10) add(2, "不知疲倦", available("wis"));
      if (level >= 14) add(3, "自然面纱", available("wis"));
      break;
    case "rogue":
      if (level === 20) add(1, "幸运一击", 1, "short");
      break;
    case "sorcerer":
      if (level >= 2) add(1, "术法点", level);
      if (!modern) break;
      add(2, "天生术法", 2);
      if (level >= 5) add(3, "术法复原·短休结束时", 1);
      break;
    case "warlock":
      if (modern && level >= 9) add(1, "联络宗主免位", 1);
      break;
    case "wizard":
      if (level === 20) {
        add(1, "第一招牌法术免位", 1, "short");
        add(2, "第二招牌法术免位", 1, "short");
      }
      break;
  }
  return pools;
}

export function martialDie(v: Values, edition: Edition): number {
  const level = classLevel(v, "monk");
  const die = level >= 17 ? 10 : level >= 11 ? 8 : level >= 5 ? 6 : 4;
  return edition === "2024" ? die + 2 : die;
}

function classNotes(v: Values, edition: Edition) {
  const jobs = classLevels(v);
  const notes = [
    jobs.length === 1
      ? `生命骰 d${hitDie(v)}`
      : jobs.map(({ name, level, die }) => `${name} ${level}级（d${die}）`).join(" / "),
    `豁免：${saves(v, edition)
      .map((a) => labels[a])
      .join("、")}`,
  ];
  if (
    jobs.some(
      ({ classId, level }) =>
        level >= 5 && ["barbarian", "fighter", "monk", "paladin", "ranger"].includes(classId),
    )
  ) {
    const fighter = classLevel(v, "fighter");
    const attacks = fighter >= 20 ? 4 : fighter >= 11 ? 3 : 2;
    notes.push(`攻击动作可攻 ${attacks} 次`);
  }
  const modern = edition === "2024";
  for (const { classId, level } of jobs)
    switch (classId) {
      case "barbarian":
        notes.push(`狂暴伤害 +${level >= 16 ? 4 : level >= 9 ? 3 : 2}`);
        break;
      case "bard":
        notes.push(`激励 d${6 + 2 * Math.min(3, Math.floor(level / 5))}`);
        break;
      case "fighter":
        notes.push(`回气治疗 1d10+${level}`);
        break;
      case "monk":
        notes.push(`武艺 d${martialDie(v, edition)}`);
        break;
      case "rogue":
        notes.push(`偷袭 ${Math.ceil(level / 2)}d6（每回合至多一次）`);
        break;
      case "warlock": {
        const unlocks = modern ? [1, 2, 2, 5, 5, 7, 9, 12, 15, 18] : [2, 2, 5, 7, 9, 12, 15, 18];
        notes.push(`祈唤 ${unlocks.filter((n) => level >= n).length} 项`);
        break;
      }
      case "sorcerer": {
        const upgrades = Number(level >= 10) + Number(level >= 17);
        if (level >= (modern ? 2 : 3)) notes.push(`超魔 ${2 + upgrades * (modern ? 2 : 1)} 项`);
        break;
      }
    }
  return notes.join("；");
}

export function restoreFeatures(
  v: Values,
  rest: "short" | "long",
  edition: Edition,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const pool of resources(v, edition)) {
    if (rest === "long" || pool.refresh === "short") patch[pool.key] = 0;
    else if (pool.refresh === "one")
      patch[pool.key] = Math.max(0, Math.min(pool.max, pool.spent) - 1);
    else if (edition === "2014" && classLevel(v, "sorcerer") === 20)
      patch[pool.key] = Math.max(0, Math.min(pool.max, pool.spent) - 4);
  }
  const features = rows(v, "features");
  if (features.length) {
    patch.features = features.map((row) => {
      const pool = row.pool as { current: number; max: number };
      if (row.refresh === "one" && rest === "short")
        return { ...row, pool: { ...pool, current: Math.min(pool.max, pool.current + 1) } };
      if (row.refresh === "manual" || (rest === "short" && row.refresh === "long")) return row;
      return { ...row, pool: { ...pool, current: pool.max } };
    });
  }
  return patch;
}

export function spendClass(v: Values, edition: Edition, key: string, amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 1) fail("消耗数量必须是正整数。");
  const pool = resources(v, edition).find((p) => p.key === key);
  if (!pool) fail("此职业与等级没有这项资源，请核对职业资源编号。");
  if (!Number.isSafeInteger(pool.max) || !Number.isSafeInteger(pool.spent) || pool.spent < 0)
    fail("职业资源记录异常，请核对已用数。");
  const spent = pool.spent + amount;
  if (spent > pool.max) fail(`${pool.name}不足，当前可用 ${Math.max(0, pool.max - pool.spent)}。`);
  const patch: Record<string, unknown> = { [key]: spent };
  let extra = "";
  if (
    edition === "2024" &&
    (v.classId === "monk" || v.classId === "barbarian") &&
    key === "secondarySpent"
  ) {
    patch.classSpent = 0;
    extra = v.classId === "monk" ? "专注点已回满，另结算武艺骰加等级的治疗。" : "狂暴次数已回满。";
  }
  if (v.classId === "sorcerer" && key === "thirdSpent") {
    const used = Math.min(classLevel(v), Number(v.classSpent));
    if (!used) fail("术法点已满，无需使用术法复原。");
    const restored = Math.min(used, Math.floor(classLevel(v) / 2));
    patch.classSpent = used - restored;
    extra = `恢复 ${restored} 术法点。`;
  }
  return {
    patch,
    message: `${pool.name}消耗 ${amount}，剩余 ${pool.max - spent}/${pool.max}。${extra}`,
  };
}

const amountParam = {
  id: "amount",
  type: "integer",
  label: "消耗数量",
  min: 1,
  max: 999,
  default: 1,
} as const;

export function classes(edition: Edition): Part {
  return {
    groups: [
      {
        id: "career",
        label: "职业与升级",
        hint: "主职是角色第 1 级的职业。按各职业等级计算固定生命成长与特性，按总等级计算经验和熟练加值。副职训练、子职、专长及掷骰升级差额请按主持裁定登记。经验不自动升级。",
        fields: [
          {
            id: "classId",
            type: "choice",
            edit: "both",
            label: "主职",
            default: "fighter",
            options: classOptions,
          },
          {
            id: "level",
            type: "integer",
            edit: "both",
            label: "总等级",
            min: 1,
            max: 20,
            default: 1,
          },
          {
            id: "multiclass",
            type: "list",
            edit: "both",
            label: "兼职 · 副职与等级",
            hint: "单职业留空。每项副职只填一次，主职等级 = 总等级 − 副职等级之和，至少保留 1 级。升副职时请同时增加总等级。是否允许带兼职入座由本桌主持决定。",
            maxItems: classOptions.length - 1,
            item: [
              { id: "classId", type: "choice", label: "副职", options: classOptions },
              { id: "level", type: "integer", label: "副职等级", min: 1, max: 19, default: 1 },
            ],
          },
          { id: "xp", type: "integer", edit: "both", label: "累计经验 XP", min: 0, max: 99999999 },
          { id: "xpProgress", type: "text", computed: true, label: "下一级" },
          { id: "careerDetails", type: "text", computed: true, label: "职业速查", maxLength: 500 },
          {
            id: "classSkills",
            type: "text",
            computed: true,
            label: "初始职业技能熟练",
            hint: "在技能区手选，注意不要与背景或物种重复。默认战士选择察觉、生存。",
          },
          {
            id: "classTraining",
            type: "text",
            computed: true,
            label: "主职装备与工具训练",
            hint: "在装备区核对训练与熟练；子职、专长等额外来源另计。",
          },
          {
            id: "classProgress",
            type: "text",
            computed: true,
            label: "已解锁特性与选择",
            maxLength: 1000,
          },
          { id: "subclass", type: "text", edit: "both", label: "子职 / 流派", maxLength: 100 },
          {
            id: "careerNotes",
            type: "text",
            edit: "both",
            label: "专长、职业选择与兼职备注",
            multiline: true,
            maxLength: 2000,
          },
          {
            id: "hpAdjustment",
            type: "integer",
            edit: "both",
            label: "生命上限总修正",
            min: -9999,
            max: 9999,
            hint: "只填相对固定成长的差额，含物种、专长和掷骰偏差。体质调整值自动计入每一级，最低上限 1。",
          },
        ],
      },
      {
        id: "classPools",
        label: "职业资源",
        hint:
          "主职按编号消耗。副职资源请在下方「自定义特性与次数」登记，重复特性与共享次数由主持裁定。长休全部回满；短休按标注恢复。" +
          (edition === "2024"
            ? "先攻回满与术法复原在触发时自行点击。"
            : "20 级术士短休另回 4 点术法点。") +
          "其他效果（如回气治疗、免位施法）另行结算。换职业后请清零已用数，超额时按耗尽显示。",
        fields: [
          {
            id: "classResources",
            type: "text",
            computed: true,
            label: "当前可用 / 上限",
            maxLength: 1000,
          },
          ...counters.map((id, i) => ({
            id,
            label: `资源 ${i + 1} 已用`,
            type: "integer" as const,
            edit: "both" as const,
            min: 0,
            max: 100,
          })),
          {
            id: "features",
            type: "list",
            label: "自定义特性与次数",
            edit: "both",
            maxItems: 60,
            hint: "每行记录一项子职、专长或其他特性。被动特性可设为 0/0。手动恢复不会随休息刷新。",
            item: [
              { id: "name", label: "特性名称", type: "text", maxLength: 80 },
              {
                id: "pool",
                label: "剩余 / 上限",
                type: "resource",
                max: 999,
                default: { current: 1, max: 1 },
              },
              {
                id: "refresh",
                label: "恢复",
                type: "choice",
                default: "long",
                options: [
                  { value: "long", label: "长休回满" },
                  { value: "short", label: "短休或长休回满" },
                  { value: "one", label: "短休回 1，长休回满" },
                  { value: "manual", label: "仅手动" },
                ],
              },
              {
                id: "effect",
                label: "触发时机与效果",
                type: "text",
                multiline: true,
                maxLength: 1000,
              },
            ],
          },
        ],
      },
    ],
    actions: [
      {
        id: "levelUp",
        label: "升一级",
        group: "career",
        run: "both",
        hint: "提升主职与总等级各 1 级，副职等级不变；里程碑须先征得主持同意。",
        params: [
          {
            id: "basis",
            label: "升级依据",
            type: "choice",
            options: [
              { value: "xp", label: "经验达标" },
              { value: "milestone", label: "主持确认的里程碑" },
            ],
          },
        ],
      },
      {
        id: "useClassFeature",
        label: "消耗职业资源",
        group: "classPools",
        run: "both",
        params: [
          {
            id: "slot",
            label: "资源编号",
            type: "choice",
            options: counters.map((value, i) => ({ value, label: `资源 ${i + 1}` })),
          },
          amountParam,
        ],
      },
      { id: "useFeature", label: "使用特性", list: "features", run: "both", params: [amountParam] },
    ],
    compute(v) {
      validateMulticlass(v);
      const jobs = classLevels(v);
      const level = Number(v.level);
      const next = xpByLevel[level];
      const gap = next - Number(v.xp);
      const available = resources(v, edition).map((pool) => {
        const n = counters.indexOf(pool.key) + 1;
        return `${n}. ${pool.name} ${Math.max(0, pool.max - pool.spent)}/${pool.max}（${refreshLabels[pool.refresh]}）`;
      });
      const extra = jobs
        .slice(1)
        .flatMap(({ classId, name }) =>
          resources(v, edition, classId).map(
            (pool) => `${name}·${pool.name} ${pool.max}（${refreshLabels[pool.refresh]}）`,
          ),
        );
      return {
        xpProgress:
          level === 20
            ? "已达 20 级"
            : `${level + 1} 级需 ${next} XP，${gap > 0 ? `还差 ${gap}` : "已达标"}`,
        careerDetails: classNotes(v, edition),
        classSkills: skillChoices(String(v.classId), edition),
        classTraining: classTraining(v, edition),
        classProgress: jobs
          .map(
            ({ classId, level, name }) =>
              (jobs.length > 1 ? `【${name}】` : "") + progress(classId, level, edition),
          )
          .join("；"),
        classResources: [
          available.join("；") || "当前没有主职计次资源。法术位另记，其他特性可在下方添加。",
          ...(extra.length ? [`副职上限参考（手动登记）：${extra.join("；")}`] : []),
        ].join(" · "),
      };
    },
    async run({ action, sheet, params, item }) {
      const v = sheet.values;
      switch (action) {
        case "levelUp": {
          const level = Number(v.level);
          if (level >= 20) fail("已达 20 级，不能继续升级。");
          const milestone = params.basis === "milestone";
          if (!milestone && Number(v.xp) < xpByLevel[level])
            fail(`经验不足，升至 ${level + 1} 级需要 ${xpByLevel[level]} XP。`);
          return {
            patch: { level: level + 1 },
            message: `${career(v).name}按${milestone ? "里程碑" : "经验"}升至 ${classLevel(v) + 1} 级（总等级 ${level + 1}），请核对新增特性与选择。`,
          };
        }
        case "useClassFeature":
          return spendClass(v, edition, String(params.slot), Number(params.amount));
        case "useFeature": {
          const features = rows(v, "features");
          const feature = item && features.find((row) => row.id === item.id);
          if (!feature || !String(feature.name).trim()) fail("请先填写特性名称。");
          const pool = feature.pool as { current: number; max: number };
          const amount = Number(params.amount);
          if (!Number.isSafeInteger(amount) || amount < 1) fail("消耗数量必须是正整数。");
          const current = pool.current - amount;
          if (current < 0) fail("这项特性的剩余次数不足。");
          return {
            patch: {
              features: features.map((row) =>
                row === feature ? { ...row, pool: { ...pool, current } } : row,
              ),
            },
            message: `使用${feature.name}，剩余 ${current}/${pool.max}。`,
          };
        }
        default:
          throw new Error(`Unknown class action: ${action}`);
      }
    },
  };
}
