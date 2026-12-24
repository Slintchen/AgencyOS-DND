import type {
  SheetBooleanField,
  SheetChoiceField,
  SheetNumberField,
  SheetScalarField,
} from "@agencyos/module-sdk";
import { saves } from "./classes.js";
import {
  abilities,
  d20,
  fail,
  labels,
  mod,
  mode,
  pb,
  penalty,
  signed,
  type Ability,
  type Edition,
  type Part,
  type Values,
} from "./core.js";

const skills: { value: string; label: string; ability: Ability }[] = [
  { value: "athletics", label: "运动", ability: "str" },
  { value: "acrobatics", label: "体操", ability: "dex" },
  { value: "sleightOfHand", label: "巧手", ability: "dex" },
  { value: "stealth", label: "隐匿", ability: "dex" },
  { value: "arcana", label: "奥秘", ability: "int" },
  { value: "history", label: "历史", ability: "int" },
  { value: "investigation", label: "调查", ability: "int" },
  { value: "nature", label: "自然", ability: "int" },
  { value: "religion", label: "宗教", ability: "int" },
  { value: "animalHandling", label: "驯兽", ability: "wis" },
  { value: "insight", label: "洞悉", ability: "wis" },
  { value: "medicine", label: "医药", ability: "wis" },
  { value: "perception", label: "察觉", ability: "wis" },
  { value: "survival", label: "生存", ability: "wis" },
  { value: "deception", label: "欺瞒", ability: "cha" },
  { value: "intimidation", label: "威吓", ability: "cha" },
  { value: "performance", label: "表演", ability: "cha" },
  { value: "persuasion", label: "游说", ability: "cha" },
];

const ability: SheetChoiceField = {
  id: "ability",
  type: "choice",
  label: "属性",
  options: abilities.map((value) => ({ value, label: labels[value] })),
};
const training: SheetChoiceField = {
  id: "training",
  type: "choice",
  label: "熟练程度",
  options: [
    { value: "none", label: "不熟练" },
    { value: "trained", label: "熟练" },
    { value: "expert", label: "专精（双倍熟练）" },
    { value: "half", label: "半熟练（向下取整）" },
  ],
};
const bonus: SheetNumberField = {
  id: "bonus",
  type: "integer",
  label: "本次额外修正",
  min: -100,
  max: 100,
  default: 0,
};
const dc: SheetNumberField = {
  id: "dc",
  type: "integer",
  label: "公开难度 DC（0 交主持判定）",
  min: 0,
  max: 100,
  default: 0,
};

function proficiency(v: Values, rank: unknown, jack: boolean): number {
  if (rank === "expert") return pb(v) * 2;
  if (rank === "trained") return pb(v);
  if (rank === "half" || (jack && v.classId === "bard" && Number(v.level) >= 2)) {
    return Math.floor(pb(v) / 2);
  }
  return 0;
}

function skillBonus(v: Values, id: string, a: Ability): number {
  return mod(v, a) + proficiency(v, v[`skill_${id}`], true);
}

function initiative(v: Values, edition: Edition): number {
  const rank = v.initiativeTrained ? "trained" : "none";
  return mod(v, "dex") + proficiency(v, rank, edition === "2014") + Number(v.initiativeAdjustment);
}

// Concentration uses the same save; exhaustion is applied by the caller once.
export function saveBonus(v: Values, a: Ability, edition: Edition = "2024"): number {
  const rank = v[`save_${a}`];
  const proficient = rank === "trained" || (rank !== "none" && saves(v, edition).includes(a));
  return mod(v, a) + (proficient ? pb(v) : 0) + Number(v.saveAdjustment ?? 0);
}

// Only the 2014 option affects the original roll. The 2024 action rerolls one die later.
export const useInspiration: SheetBooleanField = {
  id: "useInspiration",
  type: "boolean",
  label: "消耗灵感获得优势（抵消劣势）",
};
export function inspirationRoll(v: Values, params: Values, edition: Edition) {
  const spend = edition === "2014" && params.useInspiration === true;
  if (spend && !v.inspiration) fail("没有可用的灵感。");
  const style = spend ? (params.mode === "dis" ? "normal" : "adv") : undefined;
  return { spend, style };
}

export function checks(edition: Edition): Part {
  const legacy = edition === "2014";
  const initialSkills = [
    "insight",
    "perception",
    "survival",
    ...(legacy ? ["religion"] : ["athletics", "intimidation"]),
  ];
  const inspiration = legacy ? "灵感" : "英雄灵感";
  const rollParams: SheetScalarField[] = [mode, bonus];
  if (legacy) rollParams.push(useInspiration);
  return {
    groups: [
      {
        id: "skills",
        label: "技能与被动察觉",
        hint:
          "按背景、物种和职业手选熟练，换职业或出身后请重选。" +
          (legacy
            ? "默认侍僧：洞悉、宗教；战士：察觉、生存。吟游诗人 2 级起自动给不熟练的属性检定（含先攻）加半熟练。"
            : "默认士兵：运动、威吓；人类：洞悉；战士：察觉、生存。吟游诗人 2 级起自动给不熟练技能加半熟练。"),
        fields: [
          { id: "skillTotals", type: "text", label: "技能加值（常用属性）", computed: true },
          { id: "passivePerception", type: "integer", label: "被动察觉", computed: true },
          {
            ...mode,
            id: "perceptionMode",
            label: "被动察觉情境（优势 +5，劣势 −5）",
            edit: "both",
          },
          { ...bonus, id: "passiveAdjustment", label: "被动察觉额外修正", edit: "both" },
          ...skills.map(({ value, label, ability }) => ({
            ...training,
            id: `skill_${value}`,
            label: `${label} · ${labels[ability]}`,
            default: initialSkills.includes(value) ? "trained" : "none",
            edit: "both" as const,
          })),
        ],
      },
      {
        id: "savingThrows",
        label: "属性检定与豁免",
        hint:
          "豁免默认随职业，可逐项指定以反映额外熟练或自定义 NPC。" +
          (legacy
            ? "力竭 1 级起属性检定（含先攻、被动察觉）、3 级起豁免请手选劣势，遇优势抵消。"
            : "面板是常态加值，掷 d20 时另自动扣除每级力竭 2 点。"),
        fields: [
          { id: "saveTotals", type: "text", label: "豁免加值", computed: true },
          { ...bonus, id: "saveAdjustment", label: "所有属性豁免额外修正（含专注）", edit: "both" },
          ...abilities.map((a): SheetChoiceField & { edit: "both" } => ({
            id: `save_${a}`,
            type: "choice",
            label: `${labels[a]}豁免`,
            edit: "both",
            options: [
              { value: "class", label: "随职业" },
              { value: "trained", label: "指定熟练" },
              { value: "none", label: "指定不熟练" },
            ],
          })),
        ],
      },
      {
        id: "readiness",
        label: `先攻与${inspiration}`,
        hint: legacy
          ? "灵感最多保留一份。在检定或豁免中勾选消耗以获得优势；其他适用动作可先单独消耗，再手选优势，遇劣势抵消。"
          : "遭突袭时先攻选劣势。英雄灵感最多保留一份；在掷骰后立即使用，重掷其中一颗并采用新值。原记录不改写，由主持结算差额。",
        fields: [
          { id: "initiative", type: "integer", label: "先攻加值", computed: true },
          {
            id: "initiativeTrained",
            type: "boolean",
            label: legacy ? "先攻熟练（自定义）" : "先攻熟练（如警觉）",
            edit: "both",
          },
          { ...bonus, id: "initiativeAdjustment", label: "先攻额外修正", edit: "both" },
          { id: "inspiration", type: "boolean", label: `持有${inspiration}`, edit: "both" },
        ],
      },
    ],
    actions: [
      {
        id: "rollSkill",
        label: "技能检定",
        group: "skills",
        run: "both",
        hint: "默认按技能常用属性。主持允许时可换属性，熟练不变。",
        params: [
          {
            id: "skill",
            type: "choice",
            label: "技能",
            options: skills.map(({ value, label }) => ({ value, label })),
          },
          { ...ability, options: [{ value: "default", label: "常用属性" }, ...ability.options] },
          ...rollParams,
          dc,
        ],
      },
      {
        id: "rollAbility",
        label: "属性 / 工具检定",
        group: "savingThrows",
        run: "both",
        hint: "普通属性检定选不熟练；使用工具时按实际熟练选择。",
        params: [ability, training, ...rollParams, dc],
      },
      {
        id: "rollSave",
        label: "属性豁免",
        group: "savingThrows",
        run: "both",
        params: [ability, ...rollParams, dc],
      },
      {
        id: "rollInitiative",
        label: "掷先攻",
        group: "readiness",
        run: "both",
        params: rollParams,
      },
      { id: "grantInspiration", label: `授予${inspiration}`, group: "readiness", run: "host" },
      {
        id: "spendInspiration",
        label: legacy ? "单独消耗灵感" : "用英雄灵感重掷",
        group: "readiness",
        run: "both",
        params: legacy
          ? []
          : [
              {
                id: "die",
                type: "choice",
                label: "原骰种类",
                default: "d20",
                options: [4, 6, 8, 10, 12, 20, 100].map((n) => ({
                  value: `d${n}`,
                  label: `d${n}`,
                })),
              },
            ],
      },
    ],
    compute(v) {
      const perception = v.perceptionMode === "adv" ? 5 : v.perceptionMode === "dis" ? -5 : 0;
      return {
        skillTotals: skills
          .map(({ value, label, ability }) => `${label}${signed(skillBonus(v, value, ability))}`)
          .join(" · "),
        passivePerception:
          10 + skillBonus(v, "perception", "wis") + perception + Number(v.passiveAdjustment),
        saveTotals: abilities
          .map((a) => `${labels[a]}${signed(saveBonus(v, a, edition))}`)
          .join(" · "),
        initiative: initiative(v, edition),
      };
    },
    async run(call) {
      const { action, params } = call;
      const v = call.sheet.values;
      const a = params.ability as Ability;
      let purpose: string;
      let modifier: number;
      let rank: unknown;
      switch (action) {
        case "grantInspiration":
          if (v.inspiration) fail(`已持有${inspiration}，不能叠加。`);
          return { patch: { inspiration: true }, message: `获得${inspiration}。` };
        case "spendInspiration": {
          if (!v.inspiration) fail(`没有可用的${inspiration}。`);
          if (legacy)
            return {
              patch: { inspiration: false },
              message: "消耗灵感，本次攻击、检定或豁免获得优势（抵消劣势）。",
            };
          const die = String(params.die);
          const roll = await call.roll(`1${die}`, { purpose: "英雄灵感 · 重掷一颗" });
          return {
            patch: { inspiration: false },
            message: `消耗英雄灵感，重掷 ${die} 得 ${roll.total}，请以新骰值替换原骰。`,
          };
        }
        case "rollSkill": {
          const skill = skills.find((s) => s.value === params.skill) ?? fail("请选择技能。");
          const attr = params.ability === "default" ? skill.ability : a;
          purpose = `${labels[attr]}（${skill.label}）检定`;
          modifier = skillBonus(v, skill.value, attr);
          rank = v[`skill_${skill.value}`];
          break;
        }
        case "rollAbility":
          purpose = `${labels[a]}检定`;
          rank = params.training;
          modifier = mod(v, a) + proficiency(v, rank, legacy);
          break;
        case "rollSave":
          purpose = `${labels[a]}豁免`;
          modifier = saveBonus(v, a, edition);
          break;
        case "rollInitiative":
          purpose = "先攻";
          modifier = initiative(v, edition);
          if (legacy && v.initiativeTrained) rank = "trained";
          break;
        default:
          throw new Error(`Unknown check: ${action}`);
      }
      const { spend, style } = inspirationRoll(v, params, edition);
      const fatigue = penalty(v, edition);
      const roll = await d20(call, purpose, modifier + Number(params.bonus) - fatigue, style);
      let { text, total } = roll;
      if (
        v.classId === "rogue" &&
        Number(v.level) >= (legacy ? 11 : 7) &&
        (rank === "trained" || rank === "expert") &&
        roll.natural < 10
      ) {
        total += 10 - roll.natural;
        text += `，可靠才能将骰面计为 10 → ${total}`;
      }
      const target = Number(params.dc);
      const outcome = target > 0 ? `，DC ${target}：${total >= target ? "成功" : "失败"}` : "";
      const message = `${spend ? "消耗灵感，" : ""}${purpose} ${text}${fatigue ? `（已含力竭 −${fatigue}）` : ""}${outcome}`;
      const patch: Record<string, unknown> = {};
      if (spend) patch.inspiration = false;
      if (action === "rollInitiative") patch.initiativeRoll = total;
      return Object.keys(patch).length ? { patch, message } : { message };
    },
  };
}
