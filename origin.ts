import type { SheetActionCall, SheetChoiceField, SheetField } from "@agencyos/module-sdk";
import {
  abilities,
  fail,
  labels,
  mod,
  signed,
  type Ability,
  type Edition,
  type Part,
  type Values,
} from "./core.js";

/** Walking speed in feet before exhaustion. An override already includes class and gear changes. */
export function speed(v: Values, edition: Edition): number {
  if (typeof v.speedOverride === "number" && v.speedOverride >= 0) return v.speedOverride;
  if (edition === "2024") return v.species === "goliath" || v.species === "woodElf" ? 35 : 30;
  return ["dwarf", "gnome", "halfling"].includes(String(v.species)) ? 25 : 30;
}

type Background = { name: string; scores: Ability[]; guide: string };
const modernBackgrounds: Record<string, Background> = {
  soldier: {
    name: "士兵",
    scores: ["str", "dex", "con"],
    guide: "运动、威吓；一种游戏套具；凶猛攻击者：每回合一次，武器命中后可掷两组武器伤害骰选一组。",
  },
  acolyte: {
    name: "侍僧",
    scores: ["int", "wis", "cha"],
    guide: "洞悉、宗教；书法工具；魔法启蒙（牧师）：选两个戏法、一个一环法术。",
  },
  criminal: {
    name: "罪犯",
    scores: ["dex", "con", "int"],
    guide:
      "巧手、隐匿；盗贼工具；警觉：勾选「先攻熟练」，掷后可与同场自愿盟友交换先攻（均未失能）。",
  },
  sage: {
    name: "学者",
    scores: ["con", "int", "wis"],
    guide: "奥秘、历史；书法工具；魔法启蒙（法师）：选两个戏法、一个一环法术。",
  },
  custom: {
    name: "自定背景",
    scores: abilities,
    guide: "与主持约定三个可加属性、两个技能、一项工具、起源专长与装备。",
  },
};

const elf = "中型；抗魅惑豁免优势、免魔法睡眠、冥想。洞悉／察觉／生存选一。";
const dwarfHp = "「生命上限总修正」手动计入每级 +1。";
type Species = { name: string; guide: string };
const modernSpecies: Record<string, Species> = {
  human: {
    name: "人类",
    guide:
      "中或小型；长休获得英雄灵感。另选一项技能与一个起源专长（如多才多艺，补足三项技能或工具熟练）。",
  },
  dragonborn: {
    name: "龙裔",
    guide:
      "中型；暗视 60 尺。选龙祖与对应抗性。吐息可替一次攻击，敏捷豁免 DC 8 + 体质调整 + 熟练，长休次数等于熟练。5 级可短时飞行。",
  },
  dwarf: {
    name: "矮人",
    guide: `中型；暗视 120 尺、毒素抗性、抗中毒豁免优势、石面震颤感知。${dwarfHp}`,
  },
  drow: { name: "精灵 · 卓尔", guide: `${elf}暗视 120 尺。1／3／5 级：舞光术、妖火、黑暗术。` },
  highElf: {
    name: "精灵 · 高等",
    guide: `${elf}暗视 60 尺。1／3／5 级：魔法伎俩（长休可换）、侦测魔法、迷踪步。`,
  },
  woodElf: {
    name: "精灵 · 木",
    guide: `${elf}暗视 60 尺。1／3／5 级：德鲁伊伎俩、大步奔行、行动无踪。`,
  },
  gnome: {
    name: "侏儒",
    guide:
      "小型；暗视 60 尺，智力、感知、魅力豁免优势。选森林血脉（次级幻影、动物交谈）或岩石血脉（修复术、魔法伎俩、发条装置）。",
  },
  goliath: {
    name: "歌利亚",
    guide:
      "中型；负重按大一体型，挣脱擒抱的属性检定优势。选择云／火／霜／丘／石／风暴巨人恩赐，长休次数等于熟练。5 级可短时变大。",
  },
  halfling: {
    name: "半身人",
    guide:
      "小型；抗恐慌豁免优势。D20 检定出 1 可重掷并采用新值；可穿过较大生物所在空间，也能借其遮蔽躲藏。",
  },
  orc: {
    name: "兽人",
    guide:
      "中型；暗视 120 尺。附赠疾走并获得等于熟练的临时生命，短休或长休次数等于熟练。未被即死时可用 1 生命代替归零，每长休一次。",
  },
  tiefling: {
    name: "提夫林",
    guide:
      "中或小型；暗视 60 尺，奇术。选深渊（毒素）、冥界（黯蚀）或炼狱（火焰）传承，记录对应抗性和 1／3／5 级法术。",
  },
  custom: { name: "自定物种", guide: "与主持约定体型、速度、感官和特殊能力，逐项填写。" },
};

const legacyBackgrounds: Record<string, Background> = {
  acolyte: {
    name: "侍僧",
    scores: [],
    guide: "洞悉、宗教；另选两种语言。记下所属信仰、能获得庇护的神殿和初始装备。",
  },
  custom: {
    name: "自定背景",
    scores: [],
    guide: "与主持约定两项技能及工具、语言、背景特性和装备。",
  },
};
type Increases = Partial<Record<Ability, number>>;
const legacySpecies: Record<string, Species & { increases: Increases }> = {
  human: {
    name: "人类",
    increases: { str: 1, dex: 1, con: 1, int: 1, wis: 1, cha: 1 },
    guide: "中型。另选一种语言。",
  },
  dragonborn: {
    name: "龙裔",
    increases: { str: 2, cha: 1 },
    guide:
      "中型；龙语。选龙祖，记录抗性、吐息范围与豁免类型。吐息需要动作，DC 8 + 体质调整 + 熟练，短休或长休恢复。",
  },
  dwarf: {
    name: "矮人 · 丘陵",
    increases: { con: 2, wis: 1 },
    guide: `中型；矮人语。重甲不减速，暗视 60 尺、抗毒、战斗与工具训练、石工知识。${dwarfHp}`,
  },
  highElf: {
    name: "精灵 · 高等",
    increases: { dex: 2, int: 1 },
    guide:
      "中型；精灵语和另一门语言。暗视 60 尺、抗魅惑、免魔法睡眠、冥想、察觉、精灵武器训练、一项法师戏法（智力）。",
  },
  gnome: {
    name: "侏儒 · 岩石",
    increases: { int: 2, con: 1 },
    guide: "小型；侏儒语。暗视 60 尺；对抗魔法的智力、感知、魅力豁免优势，擅长工艺知识与发条装置。",
  },
  halfElf: {
    name: "半精灵",
    increases: { cha: 2 },
    guide:
      "中型；精灵语和另一门语言。暗视 60 尺、抗魅惑、免魔法睡眠。另选两项技能与两项非魅力属性各 +1。",
  },
  halfOrc: {
    name: "半兽人",
    increases: { str: 2, con: 1 },
    guide:
      "中型；兽人语。暗视 60 尺、威吓、近战武器重击多一颗武器伤害骰。未被即死时可用 1 生命代替归零，每长休一次。",
  },
  halfling: {
    name: "半身人 · 轻足",
    increases: { dex: 2, cha: 1 },
    guide:
      "小型；半身人语。抗恐慌、穿行、借较大生物遮蔽躲藏；攻击、属性检定或豁免出 1 可重掷并采用新值。",
  },
  tiefling: {
    name: "提夫林",
    increases: { int: 1, cha: 2 },
    guide: "中型；炼狱语。暗视 60 尺、火焰抗性，1／3／5 级：奇术、炼狱叱喝、黑暗术（魅力）。",
  },
  custom: { name: "自定种族", increases: {}, guide: "请在下方填写种族加值，其他特性与主持商定。" },
};

const standard = [15, 14, 13, 12, 10, 8];
const costs = [0, 1, 2, 3, 4, 5, 7, 9];
// Suggestions are editable starting points, not prerequisites. The sample fighter favors Wisdom.
const spreads: Record<string, number[]> = {
  barbarian: [15, 13, 14, 10, 12, 8],
  bard: [8, 14, 12, 13, 10, 15],
  cleric: [14, 8, 13, 10, 15, 12],
  druid: [8, 12, 14, 13, 15, 10],
  fighter: [15, 14, 13, 10, 12, 8],
  monk: [12, 15, 13, 10, 14, 8],
  paladin: [15, 10, 13, 8, 12, 14],
  ranger: [12, 15, 13, 8, 14, 10],
  rogue: [12, 15, 13, 14, 10, 8],
  sorcerer: [10, 13, 14, 8, 12, 15],
  warlock: [8, 14, 13, 12, 10, 15],
  wizard: [8, 12, 13, 15, 14, 10],
};

const choice = (
  id: string,
  label: string,
  names: Record<string, string>,
  initial?: string,
): SheetChoiceField & { edit: "both" } => ({
  id,
  label,
  type: "choice",
  edit: "both",
  default: initial,
  options: Object.entries(names).map(([value, label]) => ({ value, label })),
});
function names(options: Record<string, { name: string }>) {
  return Object.fromEntries(Object.entries(options).map(([key, item]) => [key, item.name]));
}
const describe = (id: string, label: string): SheetField => ({
  id,
  label,
  type: "text",
  computed: true,
});
const bonusFields = [
  choice("boost1", "起源 +1 ①", labels, "str"),
  choice("boost2", "起源 +1 ②", labels, "str"),
  choice("boost3", "起源 +1 ③", labels, "con"),
];

function backgroundBoosts(v: Values) {
  const picks = bonusFields.map((field) => v[field.id] as Ability);
  const allowed = modernBackgrounds[String(v.background)].scores;
  const invalid = picks.find((a) => !allowed.includes(a));
  const issue = invalid
    ? `背景不含${labels[invalid]}，改选${allowed.map((a) => labels[a]).join("、")}。`
    : new Set(picks).size === 1
      ? "同一属性至多加 2。"
      : "";
  return { bonuses: abilities.map((a) => picks.filter((pick) => pick === a).length), issue };
}

function speciesBoosts(v: Values) {
  const increases = legacySpecies[String(v.species)].increases;
  const bonuses = abilities.map((a) =>
    v.species === "custom" || v.species === "halfElf"
      ? Number(v[`bonus_${a}`])
      : (increases[a] ?? 0),
  );
  const issue =
    v.species === "halfElf" &&
    (v.bonus_cha !== 2 ||
      bonuses.filter((n) => n === 1).length !== 2 ||
      bonuses.filter((n) => n === 0).length !== 3)
      ? "半精灵须魅力 +2、另两项各 +1，其余为 0。"
      : "";
  return { bonuses, issue };
}

const legacyBonusFields = abilities.map((a): SheetField => ({
  id: `bonus_${a}`,
  type: "integer",
  label: `半精灵／自定 · ${labels[a]}加值`,
  min: 0,
  max: 2,
  default: a === "cha" ? 2 : a === "str" || a === "con" ? 1 : 0,
  edit: "both",
}));

function validate(v: Values, base: number[]) {
  if (v.scoreMethod === "pointBuy") {
    if (base.some((n) => n < 8 || n > 15)) return "点购基础值须在 8–15 之间。";
    const spent = base.reduce((sum, n) => sum + costs[n - 8], 0);
    return `点购 ${spent}/27，${spent > 27 ? `超出 ${spent - 27} 点` : spent === 27 ? "已用完" : `剩余 ${27 - spent} 点`}。`;
  }
  const sorted = [...base].sort((a, b) => b - a);
  if (v.scoreMethod === "rolled") {
    if (base.some((n) => n < 3 || n > 18)) return "掷骰基础值须在 3–18 之间。";
    if (!v.scorePool) return "尚无桌内掷骰记录，请主持核对桌外结果。";
    const pool = String(v.scorePool)
      .split(" / ")
      .map(Number)
      .sort((a, b) => b - a);
    return sorted.every((n, i) => n === pool[i])
      ? "符合本次掷骰记录。"
      : "与本次掷骰记录不符，每个结果只能分配一次。";
  }
  return sorted.every((n, i) => n === standard[i])
    ? "符合标准数组。"
    : "标准数组须各用一次：15、14、13、12、10、8。";
}

function assignScores(call: SheetActionCall, legacy: boolean) {
  const v = call.sheet.values;
  if (call.table.status !== "recruiting" || v.level !== 1)
    fail("快速分配仅供招募期的 1 级角色使用。成长或重训请与主持核对后手调。");
  if (!call.params.confirm) fail("请先确认替换六项属性。装备、熟练与其他选择仍需自行核对。");
  const { bonuses, issue } = legacy ? speciesBoosts(v) : backgroundBoosts(v);
  if (issue) fail(issue);
  const rolled = call.params.source === "rolled";
  const pool = rolled
    ? String(v.scorePool)
        .split(" / ")
        .map(Number)
        .sort((a, b) => b - a)
    : standard;
  if (rolled && (pool.length !== 6 || pool.some((n) => !Number.isInteger(n) || n < 3 || n > 18)))
    fail("请先在桌内生成六项基础值。");
  const spread = spreads[String(v.classId)];
  const scores = abilities.map((_, i) => pool[standard.indexOf(spread[i])] + bonuses[i]);
  return {
    patch: {
      scoreMethod: rolled ? "rolled" : "standard",
      ...Object.fromEntries(abilities.map((id, i) => [id, scores[i]])),
    },
    message: `按职业分配${rolled ? "最近一次掷骰" : "标准数组"}，含起源加值：${scores.join(" / ")}（力敏体智感魅）。`,
  };
}

async function generate(call: SheetActionCall) {
  if (call.action !== "rollScores") throw new Error("Unknown origin action");
  const pool: number[] = [];
  for (let i = 1; i <= 6; i++) {
    const roll = await call.roll("4d6", { purpose: `生成基础属性 ${i}/6 · 去掉最低一骰` });
    pool.push(roll.total - Math.min(...roll.terms[0].faces));
  }
  const scorePool = pool.join(" / ");
  return {
    patch: { scorePool, scoreMethod: "rolled" },
    message: `基础属性（每组四骰取高三）为 ${scorePool}。请自行分配并加上起源调整，最终属性未改动。`,
  };
}

export function origin(edition: Edition): Part {
  const legacy = edition === "2014";
  const species = legacy ? legacySpecies : modernSpecies;
  const backgrounds = legacy ? legacyBackgrounds : modernBackgrounds;
  const start = legacy ? [16, 15, 14, 11, 13, 9] : [17, 14, 14, 10, 12, 8];
  return {
    groups: [
      {
        id: "heritage",
        label: "人物起源",
        hint: legacy
          ? "先选种族和背景，保存后查看提示。请手选体型与技能熟练，登记工具、语言、特性和装备。属性加值来自种族，更换起源不会重置角色。"
          : "先选物种和背景，保存后查看提示。请手选体型与技能熟练，记录专长、工具、法术、资源和装备；背景装备包与 50 金币二选一。更换起源不会重置角色。",
        fields: [
          choice("species", legacy ? "种族与亚种" : "物种与血脉", names(species)),
          describe("speciesGuide", legacy ? "种族加值与特性提示" : "物种特性提示"),
          choice(
            "size",
            "体型",
            {
              tiny: "微型",
              small: "小型",
              medium: "中型",
              large: "大型",
              huge: "巨型",
              gargantuan: "超巨型",
            },
            "medium",
          ),
          {
            id: "speedOverride",
            label: "覆盖步速（英尺）",
            hint: "−1 采用自动值；填 0 或以上则使用此值，含职业、装备等修正，力竭另计。",
            type: "integer",
            min: -1,
            max: 1000,
            default: -1,
            edit: "both",
          },
          choice("background", "背景", names(backgrounds)),
          describe("backgroundGuide", legacy ? "背景熟练与特性提示" : "背景加点、熟练与专长提示"),
          {
            id: "originNotes",
            label: "自定起源、血脉选择与额外专长",
            type: "text",
            multiline: true,
            maxLength: 1200,
            default: legacy ? "" : "人类：洞悉、多才多艺（三项工具）",
            edit: "both",
          },
          {
            id: "toolTraining",
            label: "工具熟练与具体种类",
            type: "text",
            default: legacy ? "" : "骰子套具、铁匠工具、木匠工具、制图工具",
            edit: "both",
          },
          {
            id: "languages",
            label: "语言",
            hint: legacy
              ? "通用语，加上种族与背景给予的语言。"
              : "通用语，再选两种标准语言；其他语言与主持商定。",
            type: "text",
            default: legacy ? "通用语、矮人语、精灵语、龙语" : "通用语、矮人语、精灵语",
            edit: "both",
          },
        ],
      },
      {
        id: "scores",
        label: "属性分配",
        hint:
          (legacy
            ? "直接填写含种族加值的最终值；仅半精灵、自定种族需要额外选择加值。"
            : "直接填写最终值，含起源加点。背景指定三项中选 2+1 或 1+1+1；三格各记一点。") +
          "保存后反推基础值并核对，不会重复加点。点购成本：8–15 分依次为 0、1、2、3、4、5、7、9 点。升级、特殊修正或 NPC 可切换手调。",
        fields: [
          choice("scoreMethod", "生成方式", {
            standard: "标准数组",
            pointBuy: "27 点购",
            rolled: "四骰取三",
            manual: "成长／手调",
          }),
          ...(legacy ? legacyBonusFields : bonusFields),
          describe("scoreSuggestion", "本职业标准数组示例（含起源）"),
          { id: "scorePool", label: "最近一次桌内生成的基础值", type: "text", edit: "none" },
          ...abilities.map((id, i): SheetField => ({
            id,
            label: `${labels[id]} · 最终值`,
            type: "integer",
            min: 1,
            max: 30,
            default: start[i],
            edit: "both",
          })),
          describe("scoreAudit", "车卡核对（力／敏／体／智／感／魅）"),
          describe("scoreModifiers", "属性调整值"),
        ],
      },
      {
        id: "portrait",
        label: "人物小传",
        hint: "除标为私密的动机外，以下内容上桌后可见。",
        fields: [
          {
            id: "appearance",
            label: "外貌、年龄与醒目标志",
            type: "text",
            multiline: true,
            maxLength: 600,
            edit: "both",
          },
          { id: "alignment", label: "阵营与信仰", type: "text", edit: "both" },
          {
            id: "story",
            label: "过往、性格、羁绊与弱点",
            type: "text",
            multiline: true,
            maxLength: 3000,
            edit: "both",
          },
          {
            id: "motivation",
            label: "私密动机（本人和主持）",
            type: "text",
            multiline: true,
            maxLength: 1200,
            see: "owner",
            edit: "both",
          },
        ],
      },
    ],
    actions: [
      {
        id: "assignScores",
        label: "按职业分配属性",
        group: "scores",
        run: "both",
        activeOnly: false,
        hint: "仅招募期 1 级。按职业建议的优先级分配，自动计入当前起源加值。不会重新掷骰。",
        params: [
          {
            id: "source",
            type: "choice",
            label: "基础值来源",
            options: [
              { value: "standard", label: "标准数组" },
              { value: "rolled", label: "最近一次桌内生成的基础值" },
            ],
          },
          {
            id: "confirm",
            type: "boolean",
            label: "确认替换生成方式与六项最终值（会重算生命等数值）",
          },
        ],
      },
      {
        id: "rollScores",
        label: "生成六项基础值",
        group: "scores",
        run: "both",
        activeOnly: false,
        hint: "公开掷六组 4d6，每组去掉最低一骰。替换最近记录并切到四骰取三，不覆盖最终属性。",
      },
    ],
    compute(v) {
      const { bonuses, issue } = legacy ? speciesBoosts(v) : backgroundBoosts(v);
      const background = backgrounds[String(v.background)];
      const spread = spreads[String(v.classId)] ?? spreads.fighter;
      const base = abilities.map((a, i) => Number(v[a]) - bonuses[i]);
      const audit =
        v.scoreMethod === "manual"
          ? "成长／手调：按最终值结算，请主持核准。"
          : issue || `基础 ${base.join(" / ")}。${validate(v, base)}`;
      return {
        speciesGuide:
          (legacy ? `种族加值（力敏体智感魅）${bonuses.join("/")}。` : "") +
          species[String(v.species)].guide,
        backgroundGuide: legacy
          ? background.guide
          : `${background.scores.map((a) => labels[a]).join("、")}。${background.guide}`,
        scoreSuggestion:
          issue || abilities.map((a, i) => `${labels[a]} ${spread[i] + bonuses[i]}`).join(" · "),
        scoreAudit: audit,
        scoreModifiers: abilities.map((a) => `${labels[a]} ${signed(mod(v, a))}`).join(" · "),
      };
    },
    async run(call) {
      return call.action === "assignScores" ? assignScores(call, legacy) : generate(call);
    },
  };
}
