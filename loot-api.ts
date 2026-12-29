import { ApiError, type ModuleContract } from "@agencyos/module-sdk";
import { z } from "zod";

export const lootPath = "/dnd5e/tables/{id}/loot";
export const maxKinds = 100;
export const maxQty = 9999;
const version = z.int().nonnegative();
const id = z.uuid();
const name = z
  .string()
  .refine((text) => !/[\p{Cc}\p{Bidi_Control}\p{Cs}]/u.test(text))
  .trim()
  .min(1)
  .max(60);
const item = z.strictObject({ name, qty: z.int().min(1).max(maxQty) });
const trade = { to: id, give: item, want: item.optional() };
const offer = z.strictObject({ id, from: id, ...trade });
const inventory = z.array(item).max(maxKinds);
const selection = inventory
  .min(1)
  .refine((items) => new Set(items.map((i) => i.name)).size === items.length);
const preview = z.strictObject({
  id,
  cardVersion: version,
  items: selection,
  before: version,
  after: version,
});
const settlement = z.strictObject({
  id,
  items: selection,
  status: z.enum(["pending", "applied", "conflict", "review"]),
});
const view = z.strictObject({
  version,
  me: id.optional(),
  players: z.array(z.strictObject({ id, name: z.string(), items: inventory.optional() })),
  pool: inventory,
  offers: z.array(offer),
  preview: preview.optional(),
  settlement: settlement.optional(),
});
const command = z.discriminatedUnion("op", [
  z.strictObject({ version, op: z.literal("drop"), item }),
  z.strictObject({ version, op: z.literal("assign"), item, to: id }),
  z.strictObject({ version, op: z.literal("pickup"), actor: id, item }),
  z.strictObject({ version, op: z.literal("offer"), actor: id, ...trade }),
  z.strictObject({ version, op: z.enum(["accept", "reject", "cancel"]), actor: id, id }),
  z.strictObject({ version, op: z.literal("preview"), actor: id, items: selection }),
  z.strictObject({ version, op: z.literal("confirm"), actor: id, id, cardVersion: version }),
  z.strictObject({ version, op: z.literal("recover"), actor: id, id }),
]);

export type Item = z.infer<typeof item>;
export type Offer = z.infer<typeof offer>;
export type LootCommand = z.infer<typeof command>;
export type LootView = z.infer<typeof view>;
export type Preview = z.infer<typeof preview>;
export type Receipt = z.infer<typeof settlement>;

export function parseLoot(body: unknown): LootCommand {
  const result = command.safeParse(body);
  if (!result.success)
    throw new ApiError(400, "DND5E_LOOT", "请核对操作、版本、角色卡、物品名称和数量。");
  return result.data;
}

export function lootRoutes(): NonNullable<ModuleContract["routes"]> {
  const { $schema: _, ...response } = z.toJSONSchema(view);
  const shared = {
    path: lootPath,
    response,
    description:
      "仅进行中的本桌主持和成员。公共池与有效玩家名单全桌可见，玩家仅见自己的库存和相关待处理交易，主持可见全部库存和交易。每次提交须带最新 version；玩家另带本人当前卡号 actor，to 为另一玩家卡号，id 为交易号或写回编号。主持生成掉落、从池分配；玩家拾取、发起交易（省略 want 为赠送）、接收方接受或拒绝、发起方取消。发起不锁定库存，接受时原子交换。每人最多发出 10 笔待处理交易。物品名去首尾空白后 1–60 字符，禁止控制字符，区分大小写，同名合并，不能同名互换。每份库存与公共池各限 100 种，每种 1–9999 件。" +
      "仅本人可用 preview 预览选中 items（不重名），confirm 携带预览的 id、cardVersion 和原 version，确认后扣除桌内库存，向本人永久卡背包逐种追加普通行（含钱币，不同调，单重 0）。仅本人可见最近一次 settlement。断线先重读：applied 已写回，conflict 已退回，pending 可用 recover 带 id 续办，review 需人工核对、不可重复写回。",
  };
  return [
    { ...shared, method: "get", summary: "查看本桌战利品、玩家与待处理交易" },
    {
      ...shared,
      method: "post",
      summary: "管理战利品、处理交易或确认写回本人背包",
      schema: command,
    },
  ];
}
