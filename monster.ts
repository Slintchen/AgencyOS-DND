import type { Part } from "./core.js";

// A quick NPC is an ordinary sheet. Keep combat, damage and movement on the same
// fields used by the encounter and the board; never evaluate text as an attack.
export function monster(): Part {
  const access = { see: "owner", edit: "both" } as const;
  return {
    groups: [
      {
        id: "monster",
        label: "怪物与快速 NPC",
        hint: "本组仅卡主和可查看桌内秘密的人可见。快速卡按 1 级战士计算生命，改职业、等级或体质后请核对「生命上限总修正」。挑战等级仅作记录。NPC 自动攻击只用主手武器，特殊动作由主持裁定。",
        fields: [
          { ...access, id: "monsterNpc", label: "快速 NPC 卡", type: "boolean" },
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
