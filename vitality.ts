import type { SheetActionCall, SheetChoiceField, SheetNumberField } from "@agencyos/module-sdk";
import { classLevel, classLevels, hitDie, maxHp, restoreFeatures } from "./classes.js";
import {
  d20,
  fail,
  mod,
  mode,
  penalty,
  rows,
  signed,
  type Edition,
  type Part,
  type Values,
} from "./core.js";
import { restoreMagic } from "./magic.js";

export const conditions = {
  blinded: "目盲",
  charmed: "魅惑",
  deafened: "耳聋",
  frightened: "恐慌",
  grappled: "被擒抱",
  incapacitated: "失能",
  invisible: "隐形",
  paralyzed: "麻痹",
  petrified: "石化",
  poisoned: "中毒",
  prone: "倒地",
  restrained: "束缚",
  stunned: "震慑",
  unconscious: "昏迷",
  other: "其他",
};
const kind: SheetChoiceField = {
  id: "kind",
  label: "状态",
  type: "choice",
  options: Object.entries(conditions).map(([value, label]) => ({
    value,
    label,
  })),
};
const notes = {
  id: "notes",
  label: "来源、持续时间与解除条件",
  type: "text",
  maxLength: 160,
} as const;
export const disables = (name: unknown) =>
  ["incapacitated", "paralyzed", "petrified", "stunned", "unconscious"].includes(String(name));

export function immobilized(v: Values, edition: Edition): boolean {
  return (
    Boolean(v.dead || v.knockedOut) ||
    rows(v, "conditions").some(
      ({ kind }) =>
        ["grappled", "paralyzed", "petrified", "restrained", "unconscious"].includes(
          String(kind),
        ) ||
        (edition === "2014" && kind === "stunned"),
    )
  );
}

const amount: SheetNumberField = {
  id: "amount",
  type: "integer",
  label: "点数",
  min: 1,
  max: 99999,
};
const dice: SheetNumberField = {
  id: "dice",
  type: "integer",
  label: "花费生命骰数",
  min: 0,
  max: 20,
};
const clearSaves = { deathSuccesses: 0, deathFailures: 0, stable: false };
const death = {
  dead: true,
  concentration: "",
  stable: false,
  knockedOut: false,
};

function limit(v: Values, edition: Edition, exhaustion: number) {
  const base = maxHp(v, edition);
  return edition === "2014" && exhaustion >= 4 ? Math.max(1, Math.floor(base / 2)) : base;
}

function health(v: Values, edition: Edition) {
  const hpMax = limit(v, edition, Number(v.exhaustion));
  const dead = Boolean(v.dead || Number(v.exhaustion) >= 6 || Number(v.deathFailures) >= 3);
  const hp = dead ? 0 : Math.max(0, hpMax - Number(v.damage));
  const stable = !dead && !hp && Boolean(v.stable || Number(v.deathSuccesses) >= 3);
  const incapacitated =
    !hp || Boolean(v.knockedOut) || rows(v, "conditions").some((r) => disables(r.kind));
  const diceLeft = Math.max(0, Number(v.level) - Number(v.hitDiceSpent));
  return { hpMax, hp, dead, stable, incapacitated, diceLeft };
}

export function impact(v: Values, edition: Edition, amount: number, critical: boolean) {
  return takeDamage(v, { amount, critical }, health(v, edition), edition).patch;
}

export { health };
type Health = ReturnType<typeof health>;

function takeDamage(v: Values, params: Values, h: Health, edition: Edition) {
  const amount = Number(params.amount);
  const resisted = params.mitigation === "resist" || params.mitigation === "both";
  const vulnerable = params.mitigation === "vulnerable" || params.mitigation === "both";
  const damage =
    params.mitigation === "immune"
      ? 0
      : Math.floor(amount / (resisted ? 2 : 1)) * (vulnerable ? 2 : 1);
  const absorbed = Math.min(Number(v.tempHp), damage);
  const loss = damage - absorbed;
  const prefix = `受伤 ${damage}（原值 ${amount}，临时生命抵扣 ${absorbed}）`;
  if (!damage) return { message: `${prefix}，生命不变。` };
  const patch = {
    tempHp: Number(v.tempHp) - absorbed,
    damage: h.hpMax - Math.max(0, h.hp - loss),
  };
  if (h.hp > loss) {
    const dc = Math.min(edition === "2024" ? 30 : Infinity, Math.max(10, Math.floor(damage / 2)));
    const check = v.concentration ? ` 请作专注豁免 DC ${dc}。` : "";
    return {
      patch,
      message: `${prefix}，生命 ${h.hp - loss}/${h.hpMax}。${check}`,
    };
  }
  if (h.hp > 0 && params.knockout) {
    if (edition === "2014")
      return {
        patch: {
          ...patch,
          ...clearSaves,
          stable: true,
          knockedOut: true,
          concentration: "",
        },
        message: `${prefix}，近战击昏，零血稳定，专注结束。`,
      };
    return {
      patch: {
        ...patch,
        ...clearSaves,
        damage: h.hpMax - 1,
        knockedOut: true,
        concentration: "",
      },
      message: `${prefix}，近战击昏，保留 1 点生命，专注结束；开始短休。`,
    };
  }
  const down = { ...patch, concentration: "", knockedOut: false };
  if (loss - h.hp >= h.hpMax || v.diesAtZero) {
    const reason = v.diesAtZero ? "零血即死" : "溢出伤害达到生命上限";
    return {
      patch: { ...down, ...clearSaves, ...death },
      message: `${prefix}，${reason}，死亡。`,
    };
  }
  if (h.hp)
    return {
      patch: { ...down, ...clearSaves },
      message: `${prefix}，生命归零、昏迷，专注结束；回合开始作死亡豁免。`,
    };
  // A hit while already at zero breaks stability even if temporary HP absorb the damage.
  const count = params.critical ? 2 : 1;
  const deathFailures = Math.min(3, (h.stable ? 0 : Number(v.deathFailures)) + count);
  return {
    patch: {
      ...down,
      ...(h.stable ? clearSaves : {}),
      deathFailures,
      ...(deathFailures === 3 ? death : {}),
    },
    message: `${prefix}，零血受伤，死亡豁免失败 +${count}（${deathFailures}/3）${deathFailures === 3 ? "，死亡" : ""}。`,
  };
}

async function deathSave(call: SheetActionCall, h: Health, edition: Edition) {
  if (h.hp || h.stable) fail("只有生命归零且尚未稳定时才作死亡豁免。");
  const v = call.sheet.values;
  const roll = await d20(call, "死亡豁免", Number(call.params.bonus ?? 0) - penalty(v, edition));
  const text = `死亡豁免 ${roll.text}`;
  const patch = { concentration: "", knockedOut: false, damage: h.hpMax };
  if (roll.natural === 20)
    return {
      patch: { ...patch, ...clearSaves, damage: h.hpMax - 1 },
      message: `${text}，自然 20，恢复 1 点生命。`,
    };
  const success = roll.total >= 10 && roll.natural !== 1;
  const deathSuccesses = Number(v.deathSuccesses) + Number(success);
  const deathFailures = Math.min(
    3,
    Number(v.deathFailures) + (roll.natural === 1 ? 2 : Number(!success)),
  );
  if (deathSuccesses === 3)
    return {
      patch: { ...patch, ...clearSaves, stable: true },
      message: `${text}，累计三次成功，已稳定；若未获治疗，1d4 小时后恢复 1 点。`,
    };
  return {
    patch: {
      ...patch,
      deathSuccesses,
      deathFailures,
      ...(deathFailures === 3 ? death : {}),
    },
    message: `${text}，${roll.natural === 1 ? "自然 1 记两败" : success ? "成功" : "失败"}（成功 ${deathSuccesses}、失败 ${deathFailures}）${deathFailures === 3 ? "，死亡" : ""}。`,
  };
}

// Keep the original spent counter on old and multiclass cards. It indexes a
// deterministic sequence, so additional dice never reuse an earlier hit die.
function remainingDice(v: Values, count = 20) {
  const dice = classLevels(v).flatMap(({ level, die }) => Array<number>(level).fill(die));
  const spent = Number(v.hitDiceSpent ?? 0);
  const groups: { count: number; die: number }[] = [];
  for (const die of dice.slice(spent, spent + count)) {
    const last = groups.at(-1);
    if (last?.die === die) last.count++;
    else groups.push({ count: 1, die });
  }
  return groups.map(({ count, die }) => `${count}d${die}`);
}

async function rest(call: SheetActionCall, h: Health, edition: Edition) {
  const v = call.sheet.values;
  if (!h.hp && (edition === "2024" || call.action === "longRest" || !h.stable))
    fail("需至少 1 点生命才能开始休息；旧版稳定者可短休。");
  if (call.action === "longRest") {
    const fed = edition === "2024" || !call.params.underfed;
    const exhaustion = Math.max(0, Number(v.exhaustion) - Number(fed));
    const inspire = edition === "2024" && v.species === "human";
    const hitDiceSpent =
      edition === "2024"
        ? 0
        : Math.max(0, Number(v.level) - h.diceLeft - Math.max(1, Math.floor(Number(v.level) / 2)));
    const patch = {
      ...restoreFeatures(v, "long", edition),
      ...restoreMagic(v, "long", edition),
      ...clearSaves,
      damage: 0,
      tempHp: 0,
      hitDiceSpent,
      exhaustion,
      knockedOut: false,
      spentAction: false,
      spentBonus: false,
      spentReaction: false,
      ...(inspire ? { inspiration: true } : {}),
    };
    return {
      patch,
      message: `长休完成：恢复生命和休息资源，可用生命骰 ${Number(v.level) - hitDiceSpent} 枚，临时生命清零，力竭 ${exhaustion} 级。${inspire ? "人类获得英雄灵感。" : ""}`,
    };
  }
  const count = Number(call.params.dice ?? 0);
  if (count > h.diceLeft) fail(`生命骰不足，当前可用 ${h.diceLeft} 枚。`);
  // Additional dice are part of the same rest, not an opportunity to refresh features again.
  const finish = call.action === "shortRest";
  const patch = finish
    ? {
        ...restoreFeatures(v, "short", edition),
        ...restoreMagic(v, "short", edition),
      }
    : {};
  const tireless =
    finish && edition === "2024" && classLevel(v, "ranger") >= 10 && Number(v.exhaustion) > 0;
  if (tireless) patch.exhaustion = Number(v.exhaustion) - 1;
  const prefix = finish
    ? `短休完成，已结算短休资源${tireless ? "，力竭减一级" : ""}`
    : "本次短休追加生命骰";
  if (!count) return { patch, message: `${prefix}。` };
  const expressions = remainingDice(v, count);
  const faces: number[] = [];
  for (const expression of expressions) {
    const roll = await call.roll(expression, { purpose: "短休 · 生命骰" });
    if (expression.startsWith("1d")) faces.push(roll.total);
    else faces.push(...roll.terms[0].faces);
  }
  const con = mod(v, "con");
  const gain = faces.reduce(
    (sum, face) => sum + Math.max(edition === "2024" ? 1 : 0, face + con),
    0,
  );
  const hp = Math.min(h.hpMax, h.hp + gain);
  return {
    patch: {
      ...patch,
      hitDiceSpent: Number(v.hitDiceSpent) + count,
      damage: h.hpMax - hp,
      ...(hp > h.hp ? { ...clearSaves, knockedOut: false } : {}),
    },
    message: `${prefix}，${expressions.join(" + ")}［${faces.join("、")}］每骰体质 ${signed(con)}，恢复 ${hp - h.hp} 点，生命 ${hp}/${h.hpMax}。`,
  };
}

export function vitality(edition: Edition): Part {
  const modern = edition === "2024";
  const exhaustionHint = modern
    ? "力竭每级 d20 减 2、速度减 5 尺，六级死亡。"
    : "力竭累积：一级属性检定劣势，二级速度减半，三级攻击和豁免劣势，四级生命上限减半，五级速度为零，六级死亡。请手选劣势。";
  const restHint = modern
    ? "长休恢复全部生命骰，力竭减一级。"
    : "稳定者可短休。长休恢复总生命骰数的一半（向下取整，至少一枚），有饮食才降一级力竭。";
  return {
    groups: [
      {
        id: "health",
        label: "生命与伤害",
        hint: "初始满血。受伤按单次、同一抗性结算；混合伤害请先合计最终值。手调已损生命不会触发濒死或结束专注，请同步修正。",
        fields: [
          { id: "hp", label: "当前生命", type: "integer", computed: true },
          { id: "hpMax", label: "生命上限", type: "integer", computed: true },
          { id: "lifeStatus", label: "生命状态", type: "text", computed: true },
          {
            id: "damage",
            label: "已损生命",
            type: "integer",
            edit: "both",
            min: 0,
            max: 99999,
          },
          {
            id: "tempHp",
            label: "临时生命",
            type: "integer",
            edit: "both",
            min: 0,
            max: 99999,
          },
          {
            id: "knockedOut",
            label: "近战击昏中",
            type: "boolean",
            edit: "both",
          },
        ],
      },
      {
        id: "dying",
        label: "死亡豁免与救治",
        hint: "濒死者每回合开始作一次死亡豁免。救助者完成医药检定（DC 10）或其他有效救治后，在此标记稳定。稳定后仍昏迷；若未获治疗，1d4 小时后用治疗恢复 1 点。",
        fields: [
          {
            id: "deathSuccesses",
            label: "死亡豁免成功",
            type: "integer",
            edit: "both",
            min: 0,
            max: 3,
          },
          {
            id: "deathFailures",
            label: "死亡豁免失败",
            type: "integer",
            edit: "both",
            min: 0,
            max: 3,
          },
          { id: "stable", label: "已稳定", type: "boolean", edit: "both" },
          { id: "dead", label: "已死亡", type: "boolean", edit: "both" },
          {
            id: "diesAtZero",
            label: "零血即死（普通怪物可选）",
            type: "boolean",
            edit: "both",
          },
        ],
      },
      {
        id: "effects",
        label: "状态与力竭",
        hint: `每个来源各记一行，到期逐条移除。用施加状态可同步结束失能者的专注。零血昏迷、近战击昏不用另加。优势、劣势及其他效果由主持裁定。${exhaustionHint}`,
        fields: [
          {
            id: "incapacitated",
            label: "当前失能",
            type: "boolean",
            computed: true,
          },
          {
            id: "exhaustion",
            label: "力竭等级",
            type: "integer",
            edit: "both",
            min: 0,
            max: 6,
          },
          {
            id: "conditions",
            label: "附加状态",
            type: "list",
            edit: "both",
            item: [kind, notes],
            maxItems: 40,
          },
        ],
      },
      {
        id: "rest",
        label: "生命骰与休息",
        hint: `确认休息有效后再结算。短休 1 小时，可先花 0 或 1 枚，再按需追加。兼职生命骰按主职到副职列表顺序消耗，逆序恢复；其他顺序请另掷并手调已用数和生命。长休至少 8 小时。${restHint}临时调整与限时状态请手动核对。`,
        fields: [
          {
            id: "hitDiceLeft",
            label: "可用生命骰",
            type: "text",
            computed: true,
          },
          {
            id: "hitDiceSpent",
            label: "已用生命骰",
            type: "integer",
            edit: "both",
            min: 0,
            max: 20,
          },
        ],
      },
    ],
    actions: [
      {
        id: "takeDamage",
        label: "受伤",
        group: "health",
        run: "both",
        params: [
          amount,
          {
            id: "mitigation",
            label: "伤害调整",
            type: "choice",
            options: [
              { value: "normal", label: "直接结算" },
              { value: "resist", label: "抗性" },
              { value: "vulnerable", label: "易伤" },
              { value: "both", label: "先抗性后易伤" },
              { value: "immune", label: "免疫" },
            ],
          },
          {
            id: "critical",
            type: "boolean",
            label: "重击（已计入点数；零血时记两败）",
          },
          { id: "knockout", type: "boolean", label: "近战改为击昏" },
        ],
      },
      {
        id: "heal",
        label: "治疗",
        group: "health",
        run: "both",
        params: [amount],
      },
      {
        id: "grantTempHp",
        label: "获得临时生命",
        group: "health",
        run: "both",
        params: [
          amount,
          {
            id: "replace",
            type: "boolean",
            label: "即使更低也替换（默认取高）",
          },
        ],
      },
      ...(modern
        ? [
            {
              id: "firstAid",
              label: "急救成功 · 解除击昏",
              group: "health",
              run: "both" as const,
              hint: "由救助者完成 DC 10 医药检定后使用。",
            },
          ]
        : []),
      {
        id: "deathSave",
        label: "死亡豁免",
        group: "dying",
        run: "both",
        params: [
          mode,
          {
            id: "bonus",
            label: "额外修正",
            type: "integer",
            min: -30,
            max: 30,
          },
        ],
      },
      { id: "stabilize", label: "标记稳定", group: "dying", run: "both" },
      {
        id: "revive",
        label: "主持裁定复活",
        group: "dying",
        run: "host",
        params: [{ ...amount, label: "复活时生命" }],
      },
      {
        id: "addCondition",
        label: "施加状态",
        group: "effects",
        run: "both",
        params: [kind, notes],
      },
      {
        id: "removeCondition",
        label: "解除该状态",
        list: "conditions",
        run: "both",
      },
      { id: "gainExhaustion", label: "力竭 +1", group: "effects", run: "both" },
      {
        id: "shortRest",
        label: "结算短休",
        group: "rest",
        run: "both",
        params: [dice],
      },
      {
        id: "spendHitDice",
        label: "同次短休追加生命骰",
        group: "rest",
        run: "both",
        params: [{ ...dice, min: 1 }],
      },
      {
        id: "longRest",
        label: "结算长休",
        group: "rest",
        run: "both",
        params: modern
          ? []
          : [
              {
                id: "underfed",
                label: "缺食物或饮水（不减力竭）",
                type: "boolean",
              },
            ],
      },
    ],
    compute(v) {
      const { hp, hpMax, dead, stable, incapacitated, diceLeft } = health(v, edition);
      const lifeStatus = dead
        ? "死亡"
        : !hp
          ? stable
            ? "稳定 · 昏迷"
            : "濒死 · 回合开始作死亡豁免"
          : v.knockedOut
            ? "击昏"
            : modern && hp <= hpMax / 2
              ? "重伤（半血或以下）"
              : "存活";
      return {
        hp,
        hpMax,
        lifeStatus,
        incapacitated,
        hitDiceLeft: rows(v, "multiclass").length
          ? `${remainingDice(v).join(" + ") || "0"} / ${v.level} 枚`
          : `${diceLeft}d${hitDie(v)} / ${v.level} 枚`,
      };
    },
    async run(call) {
      const {
        action,
        sheet: { values: v },
        params,
        item,
      } = call;
      const h = health(v, edition);
      const amount = Number(params.amount);
      if (action === "revive") {
        if (!h.dead) fail("角色尚未死亡。");
        const exhaustion = Math.max(0, Number(v.exhaustion) - 1);
        const hpMax = limit(v, edition, exhaustion);
        const hp = Math.min(amount, hpMax);
        return {
          patch: {
            ...clearSaves,
            dead: false,
            knockedOut: false,
            damage: hpMax - hp,
            concentration: "",
            exhaustion,
          },
          message: `主持裁定复活，生命 ${hp}/${hpMax}。`,
        };
      }
      if (h.dead) fail("角色已死亡，需由主持裁定复活或修正记录。");
      switch (action) {
        case "takeDamage":
          return takeDamage(v, params, h, edition);
        case "heal": {
          const hp = Math.min(h.hp + amount, h.hpMax);
          return {
            patch: {
              ...clearSaves,
              damage: h.hpMax - hp,
              ...(hp > h.hp ? { knockedOut: false } : {}),
            },
            message: `恢复 ${hp - h.hp} 点，生命 ${hp}/${h.hpMax}。`,
          };
        }
        case "grantTempHp": {
          const tempHp = params.replace ? amount : Math.max(amount, Number(v.tempHp));
          return {
            patch: { tempHp },
            message: `临时生命现为 ${tempHp} 点，不与原值叠加。`,
          };
        }
        case "firstAid":
          if (!v.knockedOut) fail("未被击昏；零血急救成功请用标记稳定。");
          return {
            patch: { knockedOut: false },
            message: "急救成功，解除击昏。",
          };
        case "deathSave":
          return deathSave(call, h, edition);
        case "stabilize":
          if (h.hp || h.stable) fail("只有濒死者需要稳定。");
          return {
            patch: { ...clearSaves, stable: true, concentration: "" },
            message: "已稳定，仍为零血；若未获治疗，1d4 小时后恢复 1 点。",
          };
        case "addCondition": {
          const list = rows(v, "conditions");
          if (list.length >= 40) fail("附加状态已满，请先移除过期状态。");
          const stop = disables(params.kind);
          return {
            patch: {
              conditions: [...list, { kind: params.kind, notes: params.notes }],
              ...(stop ? { concentration: "" } : {}),
            },
            message: `进入${conditions[params.kind as keyof typeof conditions]}状态。${stop && v.concentration ? "专注结束。" : ""}`,
          };
        }
        case "removeCondition": {
          if (!item) fail("请指定要解除的状态。");
          return {
            patch: {
              conditions: rows(v, "conditions").filter((r) => r.id !== item.id),
            },
            message: `移除一项${conditions[item.kind as keyof typeof conditions]}状态。`,
          };
        }
        case "gainExhaustion": {
          const exhaustion = Number(v.exhaustion) + 1;
          // Losing maximum HP caps current HP; it isn't damage and can't itself break concentration.
          if (!modern && exhaustion === 4) {
            const hpMax = limit(v, edition, exhaustion);
            return {
              patch: { exhaustion, damage: Math.max(0, hpMax - h.hp) },
              message: `力竭升至四级，生命上限降至 ${hpMax}。`,
            };
          }
          return exhaustion === 6
            ? {
                patch: { ...death, damage: h.hpMax, exhaustion },
                message: "力竭达六级，死亡。",
              }
            : { patch: { exhaustion }, message: `力竭升至 ${exhaustion} 级。` };
        }
        case "spendHitDice":
        case "shortRest":
        case "longRest":
          return rest(call, h, edition);
        default:
          throw new Error(`Unknown vitality action: ${action}`);
      }
    },
  };
}
