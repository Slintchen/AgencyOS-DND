import { takesTurn, type Battle, type Fighter } from "./battle.js";
import { leaveSpells } from "./combat-spells.js";
import { fail } from "./core.js";
import type { Turn } from "./turn.js";

function requirePause(b: Battle) {
  if (!b.current || !b.paused) fail("请先暂停战斗，再调整参战名单。");
}

export function reinforce(b: Battle, fighter: Fighter) {
  requirePause(b);
  if (b.fighters.length >= 40) fail("参战者最多 40 位。");
  if (b.fighters.some((f) => f.id === fighter.id)) fail("该角色已经参战。");
  if (!takesTurn(fighter)) fail("请先核对增援角色的生命与存活状态。");
  if (b.fighters.some((f) => f.x === fighter.x && f.y === fighter.y))
    fail("增援位置已被占用。");
  b.fighters.push({ ...fighter, firstRound: b.round + 1 });
  return `${fighter.name} · 增援（${fighter.faction}，先攻 ${fighter.initiative}，第 ${b.round + 1} 轮起行动）`;
}

export function withdraw(t: Turn) {
  const { b, actor } = t;
  requirePause(b);
  const index = b.fighters.findIndex((f) => f.id === actor.id);
  if (index < 0) fail("该角色未参战。");
  const remaining = b.fighters.filter((f) => f.id !== actor.id);
  if (!remaining.some((f) => !f.npc)) fail("最后一名玩家角色不能退场，请直接结束战斗。");
  leaveSpells(t, actor.id);
  if (b.talents) delete b.talents[actor.id];
  b.fighters = remaining;
  // Never make an old hidden combatant's name public by shrinking the roster.
  if (b.board) b.publicFrom = b.log.length;
  if (actor.id === b.current) {
    delete b.spentSpell;
    const next = b.pendingTurn !== "round" && remaining.slice(index).find(
      (f) => takesTurn(f) && (f.firstRound ?? 1) <= b.round,
    );
    // Keep a valid cursor even if resuming will end the battle. Do not tick
    // spells, refresh resources or advance multiple rounds during one pause.
    b.pendingTurn = next ? "next" : "round";
    b.current = next ? next.id : (remaining.filter(takesTurn)
      .sort((a, z) => z.initiative - a.initiative)[0] ?? remaining[0]).id;
  }
  return `${actor.name} · 退场（${actor.faction}，先攻 ${actor.initiative}）`;
}

// Called after refresh/checkEnd and before enterTurn on resume only.
export function resumeSuccessor(b: Battle) {
  if (!b.pendingTurn) return false;
  const round = b.pendingTurn === "round";
  delete b.pendingTurn;
  if (!b.current) return false;
  if (round) {
    b.round++;
    b.fighters.sort((a, z) => z.initiative - a.initiative);
    b.current = b.fighters.find(takesTurn)!.id;
  }
  return true;
}
