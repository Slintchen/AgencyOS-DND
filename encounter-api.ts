import { z } from "zod";
import { ApiError, type ModuleContract } from "@agencyos/module-sdk";

const version = z.int().nonnegative();
const mode = z.enum(["manual", "npc"]);
const point = {
  id: z.uuid(),
  x: z.int().min(0).max(255),
  y: z.int().min(0).max(255),
};
const placement = z.strictObject({
  ...point,
  faction: z.string().trim().min(1).max(16),
  surprised: z.boolean(),
});
const command = z.discriminatedUnion("op", [
  z.strictObject({
    version,
    op: z.literal("start"),
    mode,
    fighters: z.array(placement).min(2).max(40),
  }),
  z.strictObject({ version, op: z.literal("position"), ...point }),
  z.strictObject({ version, op: z.literal("mode"), mode }),
  z.strictObject({ version, op: z.literal("next") }),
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
  round: z.int(),
  current: z.string(),
  reason: z.string(),
  log: z.array(z.string()),
  roster: z.array(z.strictObject(identity)),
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
export async function contract(): Promise<ModuleContract> {
  const schema = (s: z.ZodType) => {
    const { $schema: _, ...json } = z.toJSONSchema(s);
    return json;
  };
  const shared = {
    path,
    response: schema(response),
    description:
      "仅进行中的本桌成员。战况与叙事全桌公开，完整备选名单仅主持可见。版本冲突须重新读取。",
  };
  return {
    routes: [
      { ...shared, method: "get", summary: "读取冒险进度、先攻与当前回合" },
      {
        ...shared,
        method: "post",
        summary: "宣言或主持裁定、开始战斗、移位、切换模式、推进或退战",
        requestBody: {
          required: true,
          content: { "application/json": { schema: schema(command) } },
        },
      },
    ],
  };
}
