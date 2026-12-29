import { ApiError, type ModuleSheet, type ModuleSheets } from "@agencyos/module-sdk";
import { z } from "zod";
import { abilities, rows, type Part } from "./core.js";
import { damageTypes } from "./damage.js";

// Allowlist the scalar parts of a quick NPC. Damage, turn costs, conditions,
// journals and inventory belong to one creature.
const templateFields = new Set([
  "monsterSource", "monsterCr", "monsterSenses", "monsterTraits", "monsterActions",
  "monsterMultiattack", "monsterFlame", "monsterLegendary", "monsterLair",
  "species", "size", "background", "classId", "level", "subclass", "hpAdjustment", "diesAtZero",
  "speedOverride", "initiativeAdjustment", "initiativeTrained", "passiveAdjustment",
  "saveAdjustment", ...abilities, ...abilities.map((a) => `save_${a}`),
  "armor", "armorTrained", "customAc", "customCategory", "acBonus", "shield", "shieldTrained",
  "mainWeapon", "mainProficient", "mainMastered", "mainTwoHands", "mainMagic",
]);

export type MonsterTemplate = Readonly<{
  id: string;
  kind: string;
  stats: Readonly<Record<string, string | number | boolean>>;
  multiclass: readonly Readonly<{ classId: string; level: number }>[];
  recharge: readonly string[];
  defenses: readonly Readonly<{ damageType: string; effect: string }>[];
}>;

export function monsterTemplate(card: ModuleSheet): MonsterTemplate {
  const stats: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(card.values)) {
    if (!templateFields.has(key) && !key.startsWith("skill_")) continue;
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean")
      stats[key] = value;
  }
  // The SDK has already validated the columns. Row IDs and spent charges stay on the source.
  const multiclass = rows(card.values, "multiclass").map(({ classId, level }) =>
    Object.freeze({ classId: String(classId), level: Number(level) }),
  );
  const recharge = rows(card.values, "monsterRecharge").map((row) => String(row.name));
  const defenses = rows(card.values, "monsterDefenses").map(({ damageType, effect }) =>
    Object.freeze({ damageType: String(damageType), effect: String(effect) }),
  );
  return Object.freeze({
    id: card.id,
    kind: card.kind,
    stats: Object.freeze(stats),
    multiclass: Object.freeze(multiclass),
    recharge: Object.freeze(recharge),
    defenses: Object.freeze(defenses),
  });
}

// The SDK assigns the sheet and row IDs and fills the remaining fresh-card defaults.
export function monsterInstance(template: MonsterTemplate) {
  return {
    kind: template.kind,
    values: {
      ...template.stats,
      monsterNpc: true,
      monsterTemplateId: template.id,
      scoreMethod: "manual",
      originNotes: "",
      toolTraining: "",
      languages: "",
      multiclass: template.multiclass.map((row) => ({ ...row })),
      damage: 0,
      conditions: [],
      monsterRecharge: template.recharge.map((name) => ({ name, ready: true })),
      monsterFlameReady: true,
      monsterDefenses: template.defenses.map((row) => ({ ...row })),
    },
  };
}

// Use the normal creation path for limits, operationId replay, validation and visibility.
// The reference is read only at creation. No later edit or combat step reloads a template.
export function registerMonsterTemplates(sheets: Pick<ModuleSheets, "provider" | "get" | "use">) {
  const provider = sheets.provider;
  if (!provider) return;
  sheets.use({
    ...provider,
    async create(reader, body) {
      const { values } = body;
      if (!values || values.monsterTemplateId === undefined || values.monsterTemplateId === "")
        return provider.create(reader, body);
      const id = values.monsterTemplateId;
      if (typeof id !== "string" || !z.uuid().safeParse(id).success || Object.keys(values).length !== 1)
        throw new ApiError(400, "DND5E_TEMPLATE_INPUT", "套用模板建卡时，卡片字段只填写来源卡 ID。");
      const source = await sheets.get(id);
      if (
        !source || source.module !== body.module || source.kind !== body.kind ||
        source.ownerId !== reader.user.id || source.values.monsterNpc !== true
      )
        throw new ApiError(404, "DND5E_TEMPLATE_NOT_FOUND", "请选择自己同版的快速 NPC 卡。");
      return provider.create(reader, { ...body, ...monsterInstance(monsterTemplate(source)) });
    },
  });
}

// A quick NPC is an ordinary sheet. Keep combat, damage and movement on the same
// fields used by the encounter and the board; never evaluate text as an attack.
export function monster(): Part {
  const access = { see: "owner", edit: "both" } as const;
  return {
    groups: [
      {
        id: "monster",
        label: "怪物与快速 NPC",
        hint: "本组仅卡主和可查看桌内秘密的人可见。快速卡按 1 级战士计算生命，改职业、等级或体质后请核对「生命上限总修正」。标准挑战等级用于估算经验，文字备注只作记录。怪物动作仅供主持操作快速 NPC。",
        fields: [
          { ...access, id: "monsterNpc", label: "快速 NPC 卡", type: "boolean" },
          {
            id: "monsterTemplateId",
            label: "来源模板卡 ID",
            hint: "仅在新建时读取模板。修改此记录不会改变已有怪物的数值。",
            type: "text",
            maxLength: 36,
            see: "owner",
            edit: "owner",
          },
          { ...access, id: "monsterSource", label: "资料来源", type: "text", maxLength: 32 },
          { ...access, id: "monsterCr", label: "挑战等级 CR", type: "text", maxLength: 12 },
          { ...access, id: "monsterSenses", label: "感官", type: "text", maxLength: 200 },
          {
            ...access,
            id: "monsterTraits",
            label: "特性与抗性备注",
            type: "text",
            multiline: true,
            maxLength: 1200,
          },
          {
            ...access,
            id: "monsterDefenses",
            label: "伤害抗性、免疫与易伤",
            hint: "仅快速 NPC 生效。同类伤害免疫优先，否则先抗性减半向下取整，再易伤翻倍。同效果不叠加。附带条件的防御请写入备注，由主持裁定。",
            type: "list",
            maxItems: Object.keys(damageTypes).length * 3,
            item: [
              {
                id: "damageType",
                label: "伤害类型",
                type: "choice",
                options: Object.entries(damageTypes).map(([value, label]) => ({ value, label })),
              },
              {
                id: "effect",
                label: "效果",
                type: "choice",
                options: [
                  { value: "resist", label: "抗性" },
                  { value: "immune", label: "免疫" },
                  { value: "vulnerable", label: "易伤" },
                ],
              },
            ],
          },
          {
            ...access,
            id: "monsterLegendary",
            label: "启用传奇动作 · 雷击",
            hint: "手动模式，其他角色回合内限一次，每轮最多两次。30 尺内单敌，2d6 闪电伤害，敏捷豁免 DC 13 成功减半。",
            type: "boolean",
            default: false,
          },
          {
            ...access,
            id: "monsterLair",
            label: "启用巢穴动作 · 地裂",
            hint: "手动模式，其他角色回合内触发，每轮一次。60 尺内单敌，2d6 钝击伤害，力量豁免 DC 13 成功减半。",
            type: "boolean",
            default: false,
          },
          {
            ...access,
            id: "monsterMultiattack",
            label: "启用多重攻击",
            hint: "消耗一个动作，用主手武器连续攻击同一敌人两次。目标倒下即停止。",
            type: "boolean",
            default: false,
          },
          {
            ...access,
            id: "monsterFlame",
            label: "启用烈焰喷吐（充能 5–6）",
            hint: "对 30 尺内一名敌人造成 3d6 火焰伤害，敏捷豁免 DC 13，成功伤害减半。",
            type: "boolean",
            default: false,
          },
          {
            ...access,
            id: "monsterFlameReady",
            label: "烈焰喷吐可用",
            hint: "新实例初始可用。使用后在自身回合开始时掷 1d6，掷出 5 或 6 恢复。与下方手动充能列表无关。",
            type: "boolean",
            default: true,
          },
          {
            ...access,
            id: "monsterRecharge",
            label: "充能能力",
            hint: "主持逐项标记可用状态。新实例初始全部可用，使用和恢复由主持裁定。",
            type: "list",
            maxItems: 20,
            item: [
              { id: "name", label: "能力名称", type: "text", maxLength: 80 },
              { id: "ready", label: "可用", type: "boolean", default: true },
            ],
          },
          {
            ...access,
            id: "monsterActions",
            label: "动作与反应备注",
            type: "text",
            multiline: true,
            maxLength: 1200,
          },
        ],
      },
    ],
    actions: [],
    compute: () => ({}),
  };
}
