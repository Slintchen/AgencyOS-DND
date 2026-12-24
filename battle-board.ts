import type { ModuleContext } from "@agencyos/module-sdk";
import type { Battle } from "./battle.js";
import { fail } from "./core.js";

type Snapshot = Awaited<ReturnType<NonNullable<ModuleContext["tactical"]>["board"]>>;

// A bound fight must not silently fall back to the open grid if its map disappears.
export function battleBoard(snapshot: Snapshot, battle: Battle) {
  const active = !!snapshot || !!(battle.current && battle.board);
  const tokens = new Map(snapshot?.tokens.map((t) => [t.id, t]));
  function token(id: string) {
    const piece = tokens.get(id);
    if (!piece) return;
    const { scene, x, y, hidden } = piece;
    return { scene, x, y, hidden };
  }
  function issue(participants: { id: string }[]) {
    if (!snapshot) return "沙盘已不可用，请恢复地图或退出本次战斗。";
    const scenes = new Set<string>();
    const squares = new Set<string>();
    for (const { id } of participants) {
      const piece = tokens.get(id);
      if (!piece) return "请先在沙盘放置所有参战棋子。";
      if (piece.hidden) return "参战棋子不可隐藏，请先在沙盘公开。";
      scenes.add(piece.scene);
      squares.add(`${piece.x},${piece.y}`);
    }
    if (scenes.size !== 1) return "请将所有参战棋子放在沙盘的同一场景。";
    if (squares.size !== participants.length) return "参战者或沙盘位置重复。";
  }
  function position(p: { id: string; x?: number; y?: number }) {
    const point = active ? tokens.get(p.id) : p;
    if (point?.x === undefined || point.y === undefined) fail("请为每位参战者指定位置。");
    return { x: point.x, y: point.y };
  }
  return { active, issue, position, token };
}
