import type { ModuleSheet } from "@agencyos/module-sdk";
import { chooseTarget, surprisedTurn, type Battle, type Fighter } from "./battle.js";
import { mainAttack } from "./gear.js";
import { impact } from "./vitality.js";

type Roll = (expression: string, purpose: string) => number;
const distance = (a: { x: number; y: number }, b: Fighter) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const ranges: Record<string, number> = {
  lightCrossbow: 16,
  shortbow: 16,
  sling: 6,
  dart: 4,
  blowgun: 5,
  handCrossbow: 6,
  heavyCrossbow: 20,
  longbow: 30,
  musket: 8,
  pistol: 6,
};

// An open grid, not the optional map: approach without entering occupied squares.
function approach(b: Battle, actor: Fighter, target: Fighter, reach: number) {
  const occupied = new Set(
    b.fighters.filter((f) => f !== actor && !f.dead).map((f) => `${f.x},${f.y}`),
  );
  for (let i = 0; i < Math.floor(actor.speed / 5) && distance(actor, target) > reach; i++) {
    const cells = [];
    for (let x = Math.max(0, actor.x - 1); x <= Math.min(255, actor.x + 1); x++) {
      for (let y = Math.max(0, actor.y - 1); y <= Math.min(255, actor.y + 1); y++) {
        if (!occupied.has(`${x},${y}`) && distance({ x, y }, target) < distance(actor, target))
          cells.push({ x, y });
      }
    }
    if (!cells.length) break;
    const score = (p: { x: number; y: number }) =>
      Math.abs(p.x - target.x) + Math.abs(p.y - target.y);
    Object.assign(actor, cells.sort((a, b) => score(a) - score(b))[0]);
  }
}

export function act(b: Battle, cards: Map<string, ModuleSheet>, roll: Roll) {
  if (b.paused) return;
  const actor = b.fighters.find((f) => f.id === b.current)!;
  const note = (text: string) => b.log.push(`${actor.name} · ${text}`);
  if (surprisedTurn(b, actor) || actor.disabled || actor.hp <= 0) {
    note("受突袭或失能，未行动。");
    return;
  }
  const v = cards.get(actor.id)!.values;
  const weapon = String(v.mainWeapon);
  const ranged = ranges[weapon];
  const reach = ranged ?? (["glaive", "halberd", "lance", "pike", "whip"].includes(weapon) ? 2 : 1);
  const target = chooseTarget(b, actor, (n, gap) =>
    b.board && gap > reach ? 0 : roll(`1d${n}`, "等距敌手抽签") - 1,
  );
  if (!target) {
    note("没有可攻击的敌手。");
    return;
  }
  const other = cards.get(target.id)!;
  const old = distance(actor, target);
  if (b.board && old > reach) {
    b.paused = true;
    note("没有射程内的敌手，已暂停。请主持在沙盘移动棋子后恢复，或改为手动裁定。");
    return;
  }
  if (!b.board) approach(b, actor, target, reach);
  const gap = distance(actor, target);
  if (old !== gap) note(`接近 ${target.name}，移至 (${actor.x}, ${actor.y})。`);
  if (gap > reach || weapon === "net") {
    note(`未攻击 ${target.name}，距离不足或需主持裁定。`);
    return;
  }
  const profile = mainAttack(v, b.edition);
  const purpose = `${actor.name} → ${target.name} · ${profile.name}`;
  const first = roll("1d20", purpose);
  const threatened = b.fighters.some(
    (f) =>
      f.faction !== actor.faction && !f.dead && !f.disabled && f.hp > 0 && distance(actor, f) <= 1,
  );
  const disadvantage =
    profile.heavyDisadvantage ||
    (ranged && threatened) ||
    (b.edition === "2014" && (Number(v.exhaustion) >= 3 || (weapon === "lance" && gap <= 1)));
  const die = disadvantage ? Math.min(first, roll("1d20", purpose + " · 劣势")) : first;
  const critical = die === 20;
  if (!critical && (die === 1 || die + profile.hit < Number(other.computed.ac))) {
    note(`${profile.name}攻击 ${target.name}，未命中。`);
    return;
  }
  const base = profile.die
    ? roll(`${profile.count * (critical ? 2 : 1)}d${profile.die}`, purpose + " · 伤害")
    : 1;
  const amount = Math.max(0, base + profile.damage);
  note(
    `${profile.name}${critical ? "重击" : "命中"} ${target.name}，${amount} 点${profile.damageType}伤害。`,
  );
  if (!amount) return;
  const patch = impact(other.values, b.edition, amount, critical);
  if (other.values.concentration) note("请主持核对目标的专注状态与豁免。");
  if (patch) return { id: other.id, version: other.version, patch };
}
