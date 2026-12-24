import { z } from "zod";
import { ApiError, type ModuleContract } from "@agencyos/module-sdk";
import { archiveRoutes } from "./private-card.js";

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
const command = z.discriminatedUnion("op", [
  z.strictObject({
    version,
    boardVersion: version.optional(),
    op: z.literal("start"),
    mode,
    fighters: z.array(placement).min(2).max(40),
  }),
  z.strictObject({ version, op: z.literal("position"), ...point }),
  z.strictObject({ version, boardVersion: version.optional(), op: z.literal("mode"), mode }),
  z.strictObject({ version, boardVersion: version.optional(), op: z.literal("next") }),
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
const response = z.strictObject({
  version,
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
      token: z
        .strictObject({ x: point.x, y: point.y, scene: z.string(), hidden: z.boolean() })
        .optional(),
    }),
  ),
  fighters: z.array(
    placement.extend({
      ...identity,
      initiative: z.int(),
      hp: z.int().optional(),
      dead: z.boolean(),
      disabled: z.boolean(),
    }),
  ),
});
export type Command = z.infer<typeof command>;
export function parseCommand(body: unknown) {
  const result = command.safeParse(body);
  if (!result.success)
    throw new ApiError(400, "DND5E_COMMAND", "请检查操作、版本、阵营名、坐标与参战名单。");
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
      "仅进行中的本桌成员。沙盘坐标、场景和备选名单仅主持可见。启用沙盘后，开战不传坐标，所有棋子须在同一场景且公开；开战、推进、更改模式和恢复时可传 boardVersion。暂停时仍可叙事和退战，恢复时可指定手动模式。版本冲突须重新读取。",
  };
  return {
    routes: [
      { ...shared, method: "get", summary: "读取冒险进度、先攻与当前回合" },
      {
        ...shared,
        method: "post",
        summary: "宣言或主持裁定、开始战斗、移位、切换模式、暂停、恢复、推进或退战",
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
    ],
  };
}
