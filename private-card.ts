import {
  ApiError,
  type ModuleContext,
  type RouteContract,
} from "@agencyos/module-sdk";
import { z } from "zod";

// Keep the portable document opaque to table projections, sheet history and dice logs.
const path = "/dnd5e/sheets/{id}/original";
const limit = 8 * 1024 * 1024;
const body = z.strictObject({
  version: z.int().nonnegative(),
  sheetVersion: z.int().nonnegative(),
  json: z.string().min(1).max(limit).nullable(),
});
const view = z.strictObject({
  version: z.int().nonnegative(),
  updatedAt: z.iso.datetime().optional(),
  json: body.shape.json,
});
type Original = z.infer<typeof view> & { _id: string; owner: string };

export function archiveRoutes(): RouteContract[] {
  const { $schema: _, ...response } = z.toJSONSchema(view);
  return [
    { path, method: "get", summary: "仅本人读取现用桌卡的私有原稿", response },
    {
      path,
      method: "put",
      summary: "保存完整原稿或用 null 清除；同时核对原稿版本和桌卡版本",
      description:
        "仅卡主。json 为同版角色 JSON 字符串，整个请求至多 8 MiB。不会修改桌卡。冲突请重新读取。",
      response,
      schema: body,
    },
  ];
}

const invalid = () =>
  new ApiError(400, "DND5E_ORIGINAL", "请核对角色原稿格式、规则版与大小。");
const conflict = () =>
  new ApiError(409, "DND5E_VERSION", "原稿或桌卡已更新，请重新读取后再核对。");
const identity = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1).max(256),
  name: z.string().max(300),
  edition: z.enum(["2014", "2024"]),
  player: z.string(),
  notes: z.string(),
  abilities: z.record(
    z.enum(["str", "dex", "con", "int", "wis", "cha"]),
    z.int().min(1).max(100),
  ),
  selections: z
    .array(z.object({ id: z.string(), entry: z.object({ id: z.string() }) }))
    .max(3000),
  revision: z.int().positive(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// Structural validation here; the editor additionally runs its own rule engine before saving/restoring.
function check(json: string, kind: string) {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw invalid();
  }
  function visit(value: unknown, depth: number) {
    if (depth > 64 || (typeof value === "number" && !Number.isFinite(value)))
      throw invalid();
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (["constructor", "prototype", "__proto__"].includes(key))
          throw invalid();
        visit(child, depth + 1);
      }
    }
  }
  const card = identity.safeParse(raw);
  if (
    !card.success ||
    kind !== `adventurer${card.data.edition}` ||
    Object.hasOwn(raw as object, "character")
  )
    throw invalid();
  visit(raw, 0);
}

export function registerArchive(ctx: ModuleContext) {
  const collection = ctx.storage.collection<Original>("dnd5eOriginals");
  const route = "/api/v1" + path.replace("{id}", ":id");
  async function owned(id: string, owner: string) {
    const sheet = await ctx.sheets.get(id);
    if (!sheet || sheet.ownerId !== owner || sheet.module !== "dnd5e")
      throw new ApiError(404, "SHEET_NOT_FOUND", "找不到本人的角色卡。");
    return sheet;
  }
  type Request = { Params: { id: string } };
  ctx.app.get<Request>(route, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { id } = await owned(req.params.id, req.user.id);
    const stored = await collection.findOne({ _id: id, owner: req.user.id });
    return {
      data: stored
        ? {
            version: stored.version,
            updatedAt: stored.updatedAt,
            json: stored.json,
          }
        : { version: 0, json: null },
    };
  });
  ctx.app.put<Request>(route, { bodyLimit: limit }, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const sheet = await owned(req.params.id, req.user.id);
    const parsed = body.safeParse(req.body);
    if (!parsed.success) throw invalid();
    const { version, sheetVersion, json } = parsed.data;
    if (sheet.version !== sheetVersion) throw conflict();
    if (json !== null) check(json, sheet.kind);
    // Keep the version even on deletion so an offline client cannot restore a deleted draft by accident.
    const data = {
      version: version + 1,
      updatedAt: new Date().toISOString(),
      json,
    };
    try {
      const result = await collection.updateOne(
        { _id: sheet.id, owner: req.user.id, version },
        { $set: data },
        { upsert: version === 0 },
      );
      if (!result.matchedCount && !result.upsertedCount) throw conflict();
    } catch (e) {
      if ((e as { code?: number }).code === 11000) throw conflict();
      throw e;
    }
    return { data };
  });
}
