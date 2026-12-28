import type { ModuleSheet } from "@agencyos/module-sdk";
import { surprisedTurn, type Battle, type Fighter } from "./battle.js";
import { cast, held, spellEffects, spellOptions } from "./combat-spells.js";
import { canStrike, strike, weapon } from "./strikes.js";
import { monsterOptions, useMonsterAction } from "./monster-actions.js";
import { passives, talentOptions, useTalent } from "./talents.js";
import { fail } from "./core.js";
import type { Command } from "./encounter-api.js";

export type Turn = {
  b: Battle;
  actor: Fighter;
  card: ModuleSheet;
  cards: Map<string, ModuleSheet>;
  roll: (expression: string, purpose: string) => number;
  patch: (card: ModuleSheet, values: Record<string, unknown>) => void;
  visible: Set<string>;
};

export type TurnCommand = Extract<Command, { actor: string }>;

function available(t: Turn) {
  const { actor, b } = t;
  return (
    !b.paused &&
    actor.id === b.current &&
    !actor.dead &&
    actor.hp > 0 &&
    !actor.disabled &&
    !surprisedTurn(b, actor) &&
    t.visible.has(actor.id) &&
    !held(t, actor)
  );
}

export function preview(t: Turn, host = false) {
  if (!available(t)) return;
  const { actor, card } = t;
  const monsterActions = host && actor.npc ? monsterOptions(t) : [];
  return {
    actor: actor.id,
    ...(monsterActions.length ? { monsterActions } : {}),
    cardVersion: card.version,
    action: !card.values.spentAction,
    attack: canStrike(t),
    bonus: !card.values.spentBonus,
    reaction: !card.values.spentReaction,
    weapon: weapon(t),
    targets: t.b.fighters
      .filter((f) => !f.dead && t.visible.has(f.id))
      .map((f) => ({
        id: f.id,
        feet: 5 * Math.max(Math.abs(f.x - actor.x), Math.abs(f.y - actor.y)),
      })),
    spells: spellOptions(t),
    talents: talentOptions(t),
    passives: passives(t),
    effects: spellEffects(t),
  };
}

export function execute(t: Turn, cmd: TurnCommand) {
  if (!available(t))
    fail("当前角色无法行动，请核对暂停、突袭、生命或持续效果。");
  if (cmd.op === "talent") return useTalent(t, cmd.talent);
  const target = t.b.fighters.find((f) => f.id === cmd.target);
  if (!target || target.dead || !t.visible.has(target.id))
    fail("请选择可见的有效参战目标。");
  if (cmd.op === "strike") return strike(t, target);
  if (cmd.op === "monster") return useMonsterAction(t, target, cmd.ability);
  return cast(t, target, cmd.spell, cmd.slot);
}
