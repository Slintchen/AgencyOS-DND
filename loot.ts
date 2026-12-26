import { ApiError, type AuthUser, type ModuleContext } from "@agencyos/module-sdk";
import {
  lootPath,
  maxKinds,
  maxQty,
  parseLoot,
  type Item,
  type LootCommand,
  type LootView,
  type Offer,
} from "./loot-api.js";

type Ledger = {
  version: number;
  pool: Item[];
  inventory: Record<string, Item[]>;
  offers: Offer[];
};
type Party = { host: boolean; me?: string; names: Map<string, string> };
const route = "/api/v1" + lootPath.replace("{id}", ":id");
const forbidden = () => new ApiError(403, "DND5E_FORBIDDEN", "无权执行该战利品操作。");
const conflict = () => new ApiError(409, "DND5E_VERSION", "战利品已变化，请刷新后再操作。");
const invalid = (message: string) => new ApiError(409, "DND5E_LOOT_RULE", message);

function available(items: Item[], item: Item) {
  const entry = items.find((x) => x.name === item.name);
  if (!entry || entry.qty < item.qty) throw invalid("库存不足，请核对物品名称和数量。");
  return entry;
}
function debit(items: Item[], item: Item) {
  const entry = available(items, item);
  entry.qty -= item.qty;
  if (!entry.qty) items.splice(items.indexOf(entry), 1);
}
function credit(items: Item[], item: Item) {
  const entry = items.find((x) => x.name === item.name);
  if (entry) {
    if (entry.qty + item.qty > maxQty) throw invalid("同种物品数量已达上限。");
    entry.qty += item.qty;
  } else {
    if (items.length >= maxKinds) throw invalid("库存种类已达上限。");
    items.push({ ...item });
  }
}

// Mutate only the request's private ledger. Never reserve stock or query the
// recipient's inventory on proposal; settle both sides in a single CAS on acceptance.
function apply(ledger: Ledger, { host, me, names }: Party, cmd: LootCommand) {
  const { pool, inventory, offers } = ledger;
  const items = (id: string) => (inventory[id] ??= []);
  if ("actor" in cmd ? cmd.actor !== me : !host) throw forbidden();
  if ("to" in cmd && !names.has(cmd.to)) throw invalid("请选择本桌有效的玩家角色卡。");
  switch (cmd.op) {
    case "drop":
      credit(pool, cmd.item);
      return;
    case "assign":
    case "pickup":
      debit(pool, cmd.item);
      credit(items(cmd.op === "assign" ? cmd.to : cmd.actor), cmd.item);
      return;
    case "offer":
      if (cmd.to === cmd.actor) throw invalid("不能与自己交易。");
      if (cmd.want?.name === cmd.give.name) throw invalid("赠出与索取不能是同一种物品。");
      if (offers.filter((o) => o.from === cmd.actor).length >= 10)
        throw invalid("每人最多发出 10 笔待处理交易。");
      available(items(cmd.actor), cmd.give);
      offers.push({
        id: crypto.randomUUID(),
        from: cmd.actor,
        to: cmd.to,
        give: cmd.give,
        ...(cmd.want ? { want: cmd.want } : {}),
      });
      return;
    default: {
      const offer = offers.find((o) => o.id === cmd.id);
      if (!offer || (cmd.op === "cancel" ? offer.from : offer.to) !== cmd.actor) throw forbidden();
      if (cmd.op === "accept") {
        const from = items(offer.from);
        const to = items(offer.to);
        // A full bag may exchange its last unit of one kind for another kind.
        debit(from, offer.give);
        if (offer.want) debit(to, offer.want);
        credit(to, offer.give);
        if (offer.want) credit(from, offer.want);
      }
      offers.splice(offers.indexOf(offer), 1);
    }
  }
}

function view({ version, pool, inventory, offers }: Ledger, { host, me, names }: Party): LootView {
  return {
    version,
    ...(me ? { me } : {}),
    players: Array.from(names, ([id, name]) => ({
      id,
      name,
      ...(host || id === me ? { items: inventory[id] ?? [] } : {}),
    })),
    pool,
    offers: offers.filter((o) => host || o.from === me || o.to === me),
  };
}

export async function registerLoot(ctx: ModuleContext) {
  const collection = ctx.storage.collection<Ledger & { _id: string }>("dnd5eLoot");
  async function party(user: AuthUser, id: string): Promise<Party> {
    const [entry] = await ctx.tables.find(user, [id]);
    if (!entry || (!entry.access.host && !entry.access.member)) throw forbidden();
    const { table, access } = entry;
    if (table.status !== "active") throw invalid("只有进行中的桌可以使用战利品。");
    if (table.ruleSet !== "2014" && table.ruleSet !== "2024") throw invalid("请核对本桌规则版。");
    const seats = table.seats.filter((s) => table.participantIds.includes(s.userId));
    const cards = await Promise.all(seats.map((s) => ctx.sheets.get(s.sheetId)));
    const result: Party = { names: new Map(), host: access.host };
    cards.forEach((card, i) => {
      if (
        card?.id !== seats[i].sheetId ||
        card.module !== "dnd5e" ||
        card.ownerId !== seats[i].userId ||
        card.kind !== `adventurer${table.ruleSet}`
      )
        return;
      result.names.set(card.id, card.name);
      if (access.member && card.ownerId === user.id) result.me = card.id;
    });
    return result;
  }
  async function load(id: string, { names }: Party): Promise<Ledger> {
    const stored = await collection.findOne({ _id: id });
    if (!stored) return { version: 0, pool: [], inventory: {}, offers: [] };
    const { version, pool, inventory, offers } = stored;
    // Never expose or accept stale offers after a seat leaves or changes card.
    return {
      version,
      pool,
      inventory,
      offers: offers.filter((o) => names.has(o.from) && names.has(o.to)),
    };
  }
  type Request = { Params: { id: string } };
  ctx.app.get<Request>(route, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { id } = req.params;
    const current = await party(req.user, id);
    return { data: view(await load(id, current), current) };
  });
  ctx.app.post<Request>(route, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { id } = req.params;
    const command = parseLoot(req.body);
    const current = await party(req.user, id);
    const ledger = await load(id, current);
    if (command.version !== ledger.version) throw conflict();
    apply(ledger, current, command);
    ledger.version++;
    try {
      const result = await collection.updateOne(
        { _id: id, version: command.version },
        { $set: ledger },
        { upsert: command.version === 0 },
      );
      if (!result.matchedCount && !result.upsertedCount) throw conflict();
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    }
    return { data: view(ledger, current) };
  });
}
