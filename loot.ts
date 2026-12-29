import {
  ApiError,
  type AuthUser,
  type ModuleContext,
  type ModuleSheet,
} from "@agencyos/module-sdk";
import {
  backpack,
  checkWrite,
  plan,
  previewOf,
  receiptOf,
  reserve,
  type Plan,
  type Transfer,
} from "./settlement.js";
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
  previews?: Record<string, Plan>;
  transfers?: Record<string, Transfer>;
};
type Party = { host: boolean; me?: string; card?: ModuleSheet; names: Map<string, string> };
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
type Trade = Exclude<LootCommand, { op: "preview" | "confirm" | "recover" }>;
function apply(ledger: Ledger, { host, me, names }: Party, cmd: Trade) {
  const { pool, inventory, offers } = ledger;
  const items = (id: string) => {
    // Reserve room for a full refund if a concurrent card edit wins the race.
    if (ledger.transfers?.[id]?.status === "pending") throw invalid("库存正在写回，请稍后再试。");
    return (inventory[id] ??= []);
  };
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

function view(
  { version, pool, inventory, offers, transfers }: Ledger,
  { host, me, names, card }: Party,
): LootView {
  const latest = card && transfers?.[card.id];
  return {
    version,
    ...(me ? { me } : {}),
    ...(latest && latest.ownerId === card?.ownerId && latest.kind === card.kind
      ? { settlement: receiptOf(latest) }
      : {}),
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
      if (access.member && card.ownerId === user.id) {
        result.me = card.id;
        result.card = card;
      }
    });
    return result;
  }
  async function load(id: string, { names }: Party): Promise<Ledger> {
    const stored = await collection.findOne({ _id: id });
    if (!stored) return { version: 0, pool: [], inventory: {}, offers: [] };
    const { version, pool, inventory, offers, previews, transfers } = stored;
    // Never expose or accept stale offers after a seat leaves or changes card.
    return {
      version,
      pool,
      inventory,
      ...(previews ? { previews } : {}),
      ...(transfers ? { transfers } : {}),
      offers: offers.filter((o) => names.has(o.from) && names.has(o.to)),
    };
  }
  async function save(id: string, ledger: Ledger, confirm?: { actor: string; id: string }) {
    const version = ledger.version++;
    ledger.previews = {};
    try {
      const result = await collection.updateOne(
        { _id: id, version, ...(confirm ? { [`previews.${confirm.actor}.id`]: confirm.id } : {}) },
        { $set: ledger },
        { upsert: version === 0 },
      );
      if (!result.matchedCount && !result.upsertedCount) throw conflict();
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw conflict();
      throw error;
    }
  }

  async function settle(user: AuthUser, id: string, ledger: Ledger, actor: string, write: boolean) {
    const transfer = ledger.transfers![actor];
    const current = await party(user, id);
    const card = current.card;
    if (
      !card ||
      card.id !== actor ||
      card.ownerId !== transfer.ownerId ||
      card.kind !== transfer.kind
    )
      throw forbidden();
    let status = checkWrite(card, transfer);
    if (write && status === "pending") {
      try {
        await ctx.sheets.update(
          actor,
          { inventory: backpack(card, transfer) },
          {
            version: transfer.cardVersion,
          },
        );
        status = "applied";
      } catch (error) {
        // A lost acknowledgement must leave the reservation durable. Only a
        // definite version failure can be reconciled against another snapshot.
        if (!(error instanceof ApiError && error.code === "SHEET_VERSION")) throw error;
        return settle(user, id, ledger, actor, false);
      }
    }
    if (status !== "pending") {
      transfer.status = status;
      if (status === "conflict")
        for (const item of transfer.items) credit(ledger.inventory[actor], item);
      await save(id, ledger);
    }
    return { data: view(ledger, current) };
  }

  type Request = { Params: { id: string } };
  ctx.app.get<Request>(route, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { id } = req.params;
    const current = await party(req.user, id);
    const ledger = await load(id, current);
    if (current.me && ledger.transfers?.[current.me]?.status === "pending")
      return settle(req.user, id, ledger, current.me, false);
    return { data: view(ledger, current) };
  });
  ctx.app.post<Request>(route, async (req, reply) => {
    reply.header("Cache-Control", "private, no-store");
    const { id } = req.params;
    const command = parseLoot(req.body);
    const current = await party(req.user, id);
    const ledger = await load(id, current);
    if (command.op === "preview" || command.op === "confirm" || command.op === "recover") {
      const { actor } = command;
      const { card } = current;
      if (!card || actor !== card.id) throw forbidden();
      const latest = ledger.transfers?.[actor];
      if (command.op !== "preview" && latest?.id === command.id) {
        if (latest.ownerId !== card.ownerId || latest.kind !== card.kind) throw forbidden();
        if (
          command.op === "confirm"
            ? command.version !== latest.version || command.cardVersion !== latest.cardVersion
            : command.version !== ledger.version
        )
          throw conflict();
        if (latest.status === "pending") return settle(req.user, id, ledger, actor, true);
        return { data: view(ledger, current) };
      }
      if (command.version !== ledger.version || command.op === "recover") throw conflict();
      if (latest?.status === "pending" || latest?.status === "review")
        throw invalid("请先核对上次背包写回记录。");
      const stock = ledger.inventory[actor] ?? [];
      if (command.op === "preview") {
        for (const item of command.items) available(stock, item);
        const preview = plan(card, ledger.version, command.items);
        // Replacing a private preview never bumps the shared trade version.
        const result = await collection.updateOne(
          { _id: id, version: ledger.version },
          { $set: { [`previews.${actor}`]: preview } },
        );
        if (!result.matchedCount) throw conflict();
        return { data: { ...view(ledger, current), preview: previewOf(preview) } };
      }
      const preview = ledger.previews?.[actor];
      if (
        !preview ||
        preview.id !== command.id ||
        preview.version !== ledger.version ||
        preview.ownerId !== card.ownerId ||
        preview.kind !== card.kind ||
        preview.cardVersion !== command.cardVersion ||
        card.version !== command.cardVersion
      )
        throw conflict();
      for (const item of preview.items) debit(stock, item);
      (ledger.transfers ??= {})[actor] = reserve(preview);
      await save(id, ledger, command);
      return settle(req.user, id, ledger, actor, true);
    }
    if (command.version !== ledger.version) throw conflict();
    apply(ledger, current, command);
    await save(id, ledger);
    return { data: view(ledger, current) };
  });
}
