import { z } from "zod";
import { ApiError, type ModuleContract } from "@agencyos/module-sdk";
import { archiveRoutes } from "./private-card.js";
import { lootRoutes } from "./loot-api.js";
import { conditions } from "./vitality.js";
import { areaPreviewSchema, areaShapeSchema } from "./areas.js";
import { legendaryCommand, legendaryView } from "./legendary.js";
import { strategyCommand, strategyResponse } from "./strategy.js";
import { summonCommands, summonsView } from "./summons.js";
import { difficultyCommand, difficultySchema } from "./difficulty.js";

const count = z.int().nonnegative();
const version = count;
const mode = z.enum(["manual", "npc"]);
const point = {
  id: z.uuid(),
  x: z.int().min(0).max(255),
  y: z.int().min(0).max(255),
};
const placement = z.strictObject({
  id: point.id,
  x: point.x.optional(),
  y: point.y.optional(),
  faction: z.string().trim().min(1).max(16),
  surprised: z.boolean(),
});
const action = {
  version,
  boardVersion: version.optional(),
  actor: z.uuid(),
  cardVersion: version,
};
const monsterAbility = z.enum(["multiattack", "flame"]);
const condition = z.enum(Object.keys(conditions) as (keyof typeof conditions)[]);
const ruling = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("hp"), value: count.max(99999) }),
  z.strictObject({ kind: z.literal("tempHp"), value: count.max(99999) }),
  z.strictObject({ kind: z.literal("initiative"), value: z.int().min(-999).max(999) }),
  z.strictObject({ kind: z.literal("faction"), value: placement.shape.faction }),
  z.strictObject({ kind: z.literal("addCondition"), condition }),
  z.strictObject({ kind: z.literal("removeCondition"), rowId: z.uuid() }),
]);
const rulingRecord = z.strictObject({
  version, round: count, hostId: z.string(), target: z.uuid(),
  reason: z.string(), summary: z.string(), at: z.iso.datetime(),
  status: z.enum(["applied", "conflict"]),
});
export type RulingRecord = z.infer<typeof rulingRecord>;
const rosterChange = {
  version, boardVersion: version.optional(), target: z.uuid(), cardVersion: version,
  reason: z.string().trim().min(1).max(240),
};
const command = z.discriminatedUnion("op", [
  ...summonCommands,
  legendaryCommand,
  strategyCommand,
  difficultyCommand,
  z.strictObject({
    ...rosterChange, op: z.literal("reinforce"), faction: placement.shape.faction,
    initiative: z.int().min(-999).max(999), x: point.x.optional(), y: point.y.optional(),
  }),
  z.strictObject({ ...rosterChange, op: z.literal("withdraw") }),
  z.strictObject({
    ...rosterChange, op: z.literal("rule"), change: ruling,
  }),
  z.strictObject({ ...action, op: z.literal("strike"), target: z.uuid() }),
  z.strictObject({
    ...action,
    op: z.literal("monster"),
    ability: monsterAbility,
    target: z.uuid(),
  }),
  z.strictObject({
    ...action,
    op: z.literal("cast"),
    target: z.uuid(),
    spell: count.max(149),
    slot: count.max(9),
  }),
  z.strictObject({
    ...action,
    op: z.literal("talent"),
    talent: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/),
  }),
  z.strictObject({
    version,
    boardVersion: version.optional(),
    op: z.literal("start"),
    mode,
    fighters: z.array(placement).min(2).max(40),
  }),
  z.strictObject({ version, op: z.literal("position"), ...point }),
  z.strictObject({
    version,
    boardVersion: version.optional(),
    op: z.literal("mode"),
    mode,
  }),
  z.strictObject({
    version,
    boardVersion: version.optional(),
    op: z.literal("next"),
  }),
  z.strictObject({
    version,
    boardVersion: version.optional(),
    op: z.literal("pause"),
    paused: z.boolean(),
    mode: mode.optional(),
  }),
  z.strictObject({ version, op: z.literal("exit") }),
  z.strictObject({
    version,
    op: z.literal("narrate"),
    kind: z.enum(["scene", "intent", "result"]),
    text: z.string().trim().min(1).max(500),
  }),
]);
const identity = { id: z.uuid(), name: z.string(), npc: z.boolean() };
const turn = z.strictObject({
  actor: z.uuid(),
  cardVersion: version,
  action: z.boolean(),
  attack: z.boolean(),
  bonus: z.boolean(),
  reaction: z.boolean(),
  weapon: z.strictObject({ name: z.string(), range: count }),
  monsterActions: z
    .array(z.strictObject({
      id: monsterAbility,
      name: z.string(),
      range: count,
      available: z.boolean(),
      description: z.string(),
    }))
    .max(2)
    .optional(),
  targets: z.array(z.strictObject({ id: z.uuid(), feet: count })).max(40),
  spells: z
    .array(
      z.strictObject({
        index: count,
        name: z.string(),
        level: count,
        range: count,
        radius: count,
        shape: areaShapeSchema.optional(),
        area: areaPreviewSchema.optional(),
        rounds: count,
        target: z.enum(["enemy", "ally", "self", "any"]),
        description: z.string(),
        timing: z.enum(["action", "bonus", "reaction", "free"]),
      }),
    )
    .max(150),
  talents: z
    .array(
      z.strictObject({
        id: z.string(),
        name: z.string(),
        description: z.string(),
        available: z.boolean(),
      }),
    )
    .max(160),
  passives: z.array(z.string()),
  effects: z.array(z.string()),
});
const response = z.strictObject({
  version,
  advanced: z.strictObject({
    summons: summonsView.optional(),
    legendary: legendaryView.optional(),
    strategy: strategyResponse.optional(),
    difficulty: difficultySchema.optional(),
  }).optional(),
  rulings: z.array(rulingRecord).max(120).optional(),
  rulingPending: z.boolean().optional(),
  pendingTurn: z.enum(["next", "round"]).optional(),
  turn: turn.optional(),
  mode,
  board: z.boolean(),
  paused: z.boolean(),
  boardVersion: version.optional(),
  boardIssue: z.string().optional(),
  round: z.int(),
  current: z.string(),
  reason: z.string(),
  log: z.array(z.string()),
  roster: z.array(
    z.strictObject({
      ...identity,
      cardVersion: version.optional(),
      token: z
        .strictObject({
          x: point.x,
          y: point.y,
          scene: z.string(),
          hidden: z.boolean(),
        })
        .optional(),
    }),
  ),
  fighters: z.array(
    placement.extend({
      ...identity,
      initiative: z.int(),
      firstRound: count.optional(),
      hp: z.int().optional(),
      rulingTarget: z.strictObject({
        cardVersion: version, hpMax: count, tempHp: count,
        conditions: z.array(z.strictObject({ id: z.uuid(), kind: condition })).max(40),
      }).optional(),
      dead: z.boolean(),
      disabled: z.boolean(),
    }),
  ),
});
export type Command = z.infer<typeof command>;
export function parseCommand(body: unknown) {
  const result = command.safeParse(body);
  if (!result.success)
    throw new ApiError(
      400,
      "DND5E_COMMAND",
      "请检查操作、版本、阵营名、坐标与参战名单。",
    );
  return result.data;
}
export const moduleId = "dnd5e";
export const path = `/${moduleId}/tables/{id}/encounter`;
export const overviewPath = `/${moduleId}/overview`;
const overviewResponse = z.strictObject({
  adventures: count,
  lives: count,
  battles: count,
  dungeons: count,
  completed: count,
  active: count,
  limited: z.boolean(),
  recent: z
    .array(
      z.strictObject({
        id: z.uuid(),
        title: z.string(),
        edition: z.string(),
        status: z.enum(["active", "recruiting", "ended"]),
        host: z.boolean(),
        updatedAt: z.iso.datetime(),
      }),
    )
    .max(6),
});
export type Overview = z.infer<typeof overviewResponse>;
export async function contract(): Promise<ModuleContract> {
  const schema = (s: z.ZodType) => {
    const { $schema: _, ...json } = z.toJSONSchema(s);
    return json;
  };
  const shared = {
    path,
    response: schema(response),
    description:
      "仅进行中的本桌成员。沙盘坐标、场景和备选名单仅主持可见。启用沙盘后，开战不传坐标，所有棋子须在同一场景且公开。turn 仅供主持或当前玩家，距离单位英尺。strike/cast/talent/monster 必须带当前 actor、cardVersion、version，绑定沙盘还须传 boardVersion。monster 仅主持手动操作快速 NPC，传目标 target 和 turn.monsterActions 中的 ability 标识（multiattack 或 flame），伤害与防御由服务端计算。spell 是卡内从零起的索引，slot=0 自动。暂停时仍可叙事和退战，恢复时可指定手动模式。版本冲突须重新读取。" +
      "暂停期间仅主持可用 rule，传 target、rulingTarget.cardVersion、version、绑定时的 boardVersion、reason 和一项 change。生命与临时生命填最终值，解除状态用行号，先攻下轮重排，阵营只影响遭遇。rulings、rulingPending 和 rulingTarget 仅主持可见。" +
      "暂停时主持可用 reinforce 增援或 withdraw 退场，传 target、roster 对应的 cardVersion、version、绑定时的 boardVersion 和 reason。增援另填 faction、initiative，无沙盘时必填 x、y；从 firstRound 开始行动。pendingTurn 表示退场后的接替者尚未开启回合，round 表示恢复时进入下一轮。" +
      "区域预览的 affected、friendly 是本次 turn.targets 的零基下标。advanced 仅主持可见；新指令均带 version 和响应中的 boardVersion。暂停时 summon、releaseSummon、strategy 管理召唤及战术；手动模式下 legendary 传来源和目标卡版本；战后 settleXp 须核对最新估算，只记本桌账本。",
  };
  return {
    routes: [
      { ...shared, method: "get", summary: "读取冒险进度、先攻与当前回合" },
      {
        ...shared,
        method: "post",
        summary: "宣言、主持裁定、管理战斗轮、攻击、施法或使用职业特性",
        requestBody: {
          required: true,
          content: { "application/json": { schema: schema(command) } },
        },
      },
      {
        method: "get",
        path: overviewPath,
        summary: "读取本人的远征总览与近期桌",
        description:
          "探险与人生按已开团的本人玩家席位及不同卡计，地牢含本人创建的招募桌。战斗按本人参战或主持的每次开战计。仅列出仍在席或主持的桌；涉及的桌达到 1000 桌上限或旧战斗记录不全时 limited 为真。",
        response: schema(overviewResponse),
      },
      ...archiveRoutes(),
      ...(lootRoutes() ?? []),
    ],
  };
}
