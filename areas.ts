import { z } from "zod";
import type { Fighter } from "./battle.js";
import type { SpellOption } from "./combat-spells.js";
import { fail } from "./core.js";
import type { Turn } from "./turn.js";

export const areaShapeSchema = z.enum(["radius", "cone", "line", "cube"]);
export type AreaShape = z.infer<typeof areaShapeSchema>;
const indices = z.array(z.int().min(0).max(39)).max(40);
export const areaPreviewSchema = z.strictObject({
  damaging: z.boolean(),
  previews: z
    .array(z.strictObject({ target: z.uuid(), affected: indices, friendly: indices }))
    .max(40),
});
export type AreaPreview = z.infer<typeof areaPreviewSchema>;
type Area = Pick<SpellOption, "range" | "radius" | "target"> & { shape?: AreaShape };

export function areaShape(value: unknown): AreaShape {
  return value === "cone" || value === "line" || value === "cube" ? value : "radius";
}

// Index only this viewer's turn.targets, never the full initiative list. Do not
// reorder or drop entries for range, faction or missing sheets until afterwards.
export function visibleTargets(t: Turn): Fighter[] {
  return t.b.fighters.filter((f) => !f.dead && t.visible.has(f.id));
}

const distance = (a: Fighter, b: Fighter) => 5 * Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

function covers(actor: Fighter, center: Fighter, f: Fighter, area: Area) {
  const { shape, radius } = area;
  if (shape === "cube") {
    // Half-open edges bias an even number of cells toward the upper left:
    // a 10-foot cube covers 2×2 cells, not 3×3.
    const inside = (delta: number) => -radius <= 10 * delta && 10 * delta < radius;
    return inside(f.x - center.x) && inside(f.y - center.y);
  }
  if (shape !== "cone" && shape !== "line") return distance(center, f) <= radius;

  // Preserve five-foot diagonals for length. Use the actual bearing (not an
  // eight-way approximation) and test cell centers against the lateral edges.
  const dx = center.x - actor.x;
  const dy = center.y - actor.y;
  const x = f.x - actor.x;
  const y = f.y - actor.y;
  const forward = x * dx + y * dy;
  if (forward <= 0 || distance(actor, f) > radius) return false;
  const lateral = Math.abs(x * dy - y * dx);
  // Cone width equals forward distance; line width is one cell. The common
  // direction-vector length cancels for the cone, and is squared for the line.
  return shape === "cone" ? 2 * lateral <= forward : 4 * lateral * lateral <= dx * dx + dy * dy;
}

function candidates(t: Turn, visible: Fighter[], area: Area) {
  if (!visible.includes(t.actor) || !t.cards.has(t.actor.id)) return [];
  return visible.filter((f) => {
    if (!t.cards.has(f.id)) return false;
    if (area.target === "self") return f.id === t.actor.id;
    return area.target === "any" || (area.target === "ally") === (f.faction === t.actor.faction);
  });
}

// Both read-only projection and execution select center-first, then initiative
// order. Never accept a recipient list or a shape from the cast request.
function select(
  actor: Fighter,
  center: Fighter,
  area: Area,
  eligible: Fighter[],
): Fighter[] | string {
  if (!eligible.includes(center)) return "请选择可见且阵营符合的存活目标。";
  if (distance(actor, center) > area.range) return `目标超出 ${area.range} 尺施法距离。`;
  if (area.radius <= 0 || !covers(actor, center, center, area))
    return "请选择范围长度内、与施法者不同格的方向目标。";
  return [center, ...eligible.filter((f) => f.id !== center.id && covers(actor, center, f, area))];
}

export function areaTargets(t: Turn, center: Fighter, area: Area): Fighter[] {
  const selected = select(t.actor, center, area, candidates(t, visibleTargets(t), area));
  if (typeof selected === "string") fail(selected);
  return selected;
}

export function areaPreview(t: Turn, area: Area, damaging: boolean): AreaPreview {
  const visible = visibleTargets(t);
  const index = new Map(visible.map((f, i) => [f, i]));
  const eligible = candidates(t, visible, area);
  const previews: AreaPreview["previews"] = [];
  for (const center of eligible) {
    const selected = select(t.actor, center, area, eligible);
    if (typeof selected === "string") continue;
    const affected = selected.map((f) => index.get(f)!);
    const friendly = affected.filter((i) => visible[i].faction === t.actor.faction);
    previews.push({ target: center.id, affected, friendly });
  }
  return { damaging, previews };
}
