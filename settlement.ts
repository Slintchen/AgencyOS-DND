import { ApiError, type ModuleSheet } from "@agencyos/module-sdk";
import { rows } from "./core.js";
import { maxKinds, type Item, type Preview, type Receipt } from "./loot-api.js";

// Keep only the selected stock and server-generated identities, never a copy of
// the player's existing backpack. A subsequent sheet edit invalidates the plan.
export type Plan = Preview & { ownerId: string; kind: string; version: number };
export type Transfer = Plan & { rowIds: string[]; status: Receipt["status"] };

export function plan(card: ModuleSheet, version: number, items: Item[]): Plan {
  const before = rows(card.values, "inventory").length;
  const after = before + items.length;
  if (after > maxKinds)
    throw new ApiError(409, "DND5E_LOOT_RULE", `背包最多 ${maxKinds} 行，请减少种类或整理背包。`);
  return {
    id: crypto.randomUUID(),
    ownerId: card.ownerId,
    kind: card.kind,
    version,
    cardVersion: card.version,
    items,
    before,
    after,
  };
}

export function previewOf({ id, cardVersion, items, before, after }: Plan): Preview {
  return { id, cardVersion, items, before, after };
}

export function receiptOf({ id, items, status }: Transfer): Receipt {
  return { id, items, status };
}

export function reserve(preview: Plan): Transfer {
  return { ...preview, status: "pending", rowIds: preview.items.map(() => crypto.randomUUID()) };
}

// Always append independent plain stacks: names are not equipment templates,
// currencies, or proof that two items carry the same magic and attunement.
export function backpack(card: ModuleSheet, transfer: Transfer) {
  return [
    ...rows(card.values, "inventory"),
    ...transfer.items.map(({ name, qty }, index) => ({
      id: transfer.rowIds[index],
      name,
      quantity: qty,
      lb: 0,
      magicEffect: "none",
      equipped: false,
      attuned: false,
      note: "",
    })),
  ];
}

export function checkWrite(card: ModuleSheet, transfer: Transfer): Receipt["status"] {
  if (card.version === transfer.cardVersion) return "pending";
  const inventory = rows(card.values, "inventory");
  const added = transfer.rowIds.map((id) => inventory.find((row) => row.id === id));
  if (
    added.every(
      (row, i) => row?.name === transfer.items[i].name && row.quantity === transfer.items[i].qty,
    )
  )
    return "applied";
  // A single competing write without any reserved row precluded our CAS. After
  // more edits, the items might already have been consumed: never refund twice.
  if (card.version === transfer.cardVersion + 1 && !added.some(Boolean)) return "conflict";
  return "review";
}
