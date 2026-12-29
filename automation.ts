import type { ModuleSheet } from "@agencyos/module-sdk";
import { chooseTarget, type Battle, type Fighter } from "./battle.js";
import { strategyTarget } from "./strategy.js";
import { canStrike, strike, weapon } from "./strikes.js";
import type { Turn } from "./turn.js";

const distance = (a: { x: number; y: number }, b: Fighter) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// An open grid, not the optional map: approach without entering occupied squares.
function approach(b: Battle, actor: Fighter, target: Fighter, reach: number) {
  const occupied = new Set(
    b.fighters
      .filter((f) => f !== actor && !f.dead)
      .map((f) => `${f.x},${f.y}`),
  );
  for (
    let i = 0;
    i < Math.floor(actor.speed / 5) && distance(actor, target) > reach;
    i++
  ) {
    const cells = [];
    for (
      let x = Math.max(0, actor.x - 1);
      x <= Math.min(255, actor.x + 1);
      x++
    ) {
      for (
        let y = Math.max(0, actor.y - 1);
        y <= Math.min(255, actor.y + 1);
        y++
      ) {
        if (
          !occupied.has(`${x},${y}`) &&
          distance({ x, y }, target) < distance(actor, target)
        )
          cells.push({ x, y });
      }
    }
    if (!cells.length) break;
    const score = (p: { x: number; y: number }) =>
      Math.abs(p.x - target.x) + Math.abs(p.y - target.y);
    Object.assign(actor, cells.sort((a, b) => score(a) - score(b))[0]);
  }
}

export function act(
  b: Battle,
  cards: Map<string, ModuleSheet>,
  roll: Turn["roll"],
  patch?: Turn["patch"],
) {
  if (b.paused || !b.current) return;
  const actor = b.fighters.find((f) => f.id === b.current)!;
  const note = (text: string) => b.log.push(`${actor.name} · ${text}`);
  // A legacy three-argument caller can only accept one target patch. Resolve
  // a single strike against private drafts without changing its input sheets.
  const sheets = patch ? cards : structuredClone(cards);
  let hit:
    { id: string; version: number; patch: Record<string, unknown> } | undefined;
  const draft: Turn["patch"] = (card, values) => {
    Object.assign(card.values, values);
    if (card.id === actor.id) return;
    hit ??= { id: card.id, version: card.version, patch: {} };
    Object.assign(hit.patch, values);
  };
  const turn: Turn = {
    b,
    actor,
    cards: sheets,
    card: sheets.get(actor.id)!,
    roll,
    patch: patch ?? draft,
    visible: new Set(b.fighters.map((f) => f.id)),
  };
  if (!canStrike(turn)) {
    note("受突袭、失能或攻击次数已用尽，未行动。");
    return;
  }
  const reach = weapon(turn).range / 5;
  // The encounter driver only calls act in NPC mode. Direct simulations on
  // manual battles retain their original nearest-target behavior.
  const choose = (followUp = false) =>
    b.mode === "npc"
      ? strategyTarget(turn, followUp)
      : chooseTarget(b, actor, (n, gap) =>
          (b.board || followUp) && gap > reach ? 0 : roll(`1d${n}`, "等距敌手抽签") - 1,
        );
  const target = choose();
  if (!target) {
    note("没有可攻击的敌手。");
    return;
  }
  const old = distance(actor, target);
  if (b.board && old > reach) {
    b.paused = true;
    note(
      "没有射程内的敌手，已暂停。请主持在沙盘移动棋子后恢复，或改为手动裁定。",
    );
    return;
  }
  if (!b.board) approach(b, actor, target, reach);
  const gap = distance(actor, target);
  if (old !== gap) note(`接近 ${target.name}，移至 (${actor.x}, ${actor.y})。`);
  if (gap > reach) {
    note(`未攻击 ${target.name}，距离不足。`);
    return;
  }
  strike(turn, target);
  // Finish granted extra attacks, but do not grant another move or pause the
  // turn just because the first target fell and nobody else is in reach.
  while (patch && canStrike(turn)) {
    const next = choose(true);
    if (!next || distance(actor, next) > reach) break;
    strike(turn, next);
  }
  return hit;
}
