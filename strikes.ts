import { surprisedTurn, type Fighter } from "./battle.js";
import { classLevel } from "./classes.js";
import {
  checkConcentration,
  guided,
  held,
  marked,
  spellAC,
  spellAttackBonus,
} from "./combat-spells.js";
import { fail, rows, signed } from "./core.js";
import { damageTaken, type DamagePart, type DamageType } from "./damage.js";
import { armorWeight, mainAttack } from "./gear.js";
import { canAttack, onDefeat, takeAttack, weaponBonuses } from "./talents.js";
import type { Turn } from "./turn.js";
import { health, impact } from "./vitality.js";

// Use normal range in feet. Long shots and special ammunition remain DM rulings.
const ranged: Record<string, number> = {
  lightCrossbow: 80,
  shortbow: 80,
  sling: 30,
  dart: 20,
  blowgun: 25,
  handCrossbow: 30,
  heavyCrossbow: 100,
  longbow: 150,
  musket: 40,
  pistol: 30,
  net: 5,
};
const thrown = ["dagger", "handaxe", "hammer", "spear", "trident"];
const reach = ["glaive", "halberd", "lance", "pike", "whip"];
const finesseWeapons = [
  "dagger",
  "dart",
  "rapier",
  "scimitar",
  "shortsword",
  "whip",
];
const feet = (a: Fighter, b: Fighter) =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * 5;

function range(id: string): number {
  if (Object.hasOwn(ranged, id)) return ranged[id];
  if (id === "javelin") return 30;
  if (thrown.includes(id)) return 20;
  return reach.includes(id) ? 10 : 5;
}

export function weapon(t: Turn): { name: string; range: number } {
  return {
    name: mainAttack(t.card.values, t.b.edition).name,
    range: range(String(t.card.values.mainWeapon)),
  };
}

export function canStrike(t: Turn): boolean {
  const { actor, b } = t;
  return (
    !b.paused &&
    !b.reason &&
    actor.id === b.current &&
    !actor.dead &&
    actor.hp > 0 &&
    !actor.disabled &&
    !surprisedTurn(b, actor) &&
    !held(t, actor) &&
    canAttack(t)
  );
}

export function dealDamage(
  t: Turn,
  target: Fighter,
  amount: number,
  critical: boolean,
  rank?: number,
  type?: DamageType,
): number {
  if (amount <= 0) return 0;
  return dealHit(t, target, [{ amount, type }], critical, rank);
}

// Record one hit before its consequences. A later hit must see the updated
// temporary HP, knockout, death and concentration state immediately.
export function dealHit(
  t: Turn,
  target: Fighter,
  parts: readonly DamagePart[],
  critical: boolean,
  rank?: number,
  log?: (damage: number) => void,
): number {
  if (target.dead) return 0;
  const card = t.cards.get(target.id);
  if (!card) fail("找不到受伤者的参战卡。");
  const damage = damageTaken(card.values, target.npc, parts);
  log?.(damage);
  if (!damage) return 0;
  const patch = impact(card.values, t.b.edition, damage, critical);
  if (!patch) return 0;
  const standing = target.hp > 0;
  t.patch(card, patch);
  const { hp, dead, incapacitated } = health(card.values, t.b.edition);
  Object.assign(target, { hp, dead, disabled: incapacitated });
  checkConcentration(t, target, damage);
  if (standing && !hp) onDefeat(t, target, rank);
  return damage;
}

function attackType(t: Turn, id: string, gap: number) {
  const v = t.card.values;
  const finesse = finesseWeapons.includes(id);
  const martialArts =
    id === "unarmed" &&
    classLevel(v, "monk") > 0 &&
    armorWeight(v) === "none" &&
    !v.shield;
  const projectile = Object.hasOwn(ranged, id);
  const melee = !projectile && (gap <= 5 || reach.includes(id));
  const strength =
    finesse || martialArts ? Number(v.str) >= Number(v.dex) : !projectile;
  return { melee, strength, finesse, ranged: projectile };
}

function threatened(t: Turn) {
  return t.b.fighters.some(
    (f) =>
      f.faction !== t.actor.faction &&
      !f.dead &&
      !f.disabled &&
      f.hp > 0 &&
      feet(t.actor, f) <= 5 &&
      t.visible.has(f.id) &&
      !held(t, f) &&
      !rows(t.cards.get(f.id)!.values, "conditions").some(
        (r) => r.kind === "blinded",
      ),
  );
}

function attackRoll(
  t: Turn,
  purpose: string,
  advantage: boolean,
  disadvantage: boolean,
) {
  const first = t.roll("1d20", purpose);
  if (advantage === disadvantage)
    return { face: first, text: `d20［${first}］` };
  const style = advantage ? "优势" : "劣势";
  const second = t.roll("1d20", `${purpose} · ${style}第二骰`);
  const face = advantage ? Math.max(first, second) : Math.min(first, second);
  return { face, text: `${style}［${first}、${second}］取 ${face}` };
}

function prepareStrike(t: Turn, target: Fighter) {
  const { actor, b, card } = t;
  const v = card.values;
  const other = t.cards.get(target.id);
  if (!other || !t.visible.has(target.id) || !b.fighters.includes(target))
    fail("请选择可见的参战目标。");
  if (target.dead || target.hp <= 0 || target.faction === actor.faction)
    fail("武器攻击应指定生命大于零的敌手。");
  if (!canStrike(t)) fail("当前无法攻击，或本回合的攻击次数已用尽。");
  const id = String(v.mainWeapon);
  const gap = feet(actor, target);
  if (gap > range(id))
    fail(`目标距离 ${gap} 尺，超出武器射程 ${range(id)} 尺。`);
  const profile = mainAttack(v, b.edition);
  const ac = Number(other.computed.ac) + spellAC(t, target);
  if (
    !Number.isFinite(ac) ||
    !Number.isFinite(profile.hit) ||
    !Number.isFinite(profile.die)
  )
    fail("请核对角色卡的武器和护甲等级。");
  return { id, gap, other, profile, ac };
}

export function strike(t: Turn, target: Fighter): void {
  const context = prepareStrike(t, target);
  takeAttack(t);
  resolveStrike(t, target, context);
}

export function strikePair(t: Turn, target: Fighter): void {
  const context = prepareStrike(t, target);
  if (t.card.values.spentAction) fail("多重攻击需要一个完整动作。");
  // Multiattack replaces the Attack action, not one of its extra attacks.
  t.patch(t.card, { spentAction: true });
  const talents = (t.b.talents ??= {});
  talents[t.actor.id] = { ...talents[t.actor.id], attacked: true, extra: 0 };
  resolveStrike(t, target, context);
  if (target.hp > 0 && !target.dead) resolveStrike(t, target, context);
}

const weaponDamage: Partial<Record<string, DamageType>> = {
  钝击: "bludgeoning",
  穿刺: "piercing",
  挥砍: "slashing",
};

function resolveStrike(
  t: Turn,
  target: Fighter,
  context: ReturnType<typeof prepareStrike>,
) {
  const { actor, b, card } = t;
  const v = card.values;
  const { id, gap, other, profile, ac } = context;
  const type = attackType(t, id, gap);
  const bonuses = weaponBonuses(t, target, { ...type, die: profile.die });
  const fromGuide = guided(t, target);
  const isMarked = marked(t, actor, target);
  const ranger = b.edition === "2024" ? classLevel(v, "ranger") : 0;
  const self = new Set(rows(v, "conditions").map((r) => r.kind));
  const foe = new Set(rows(other.values, "conditions").map((r) => r.kind));
  const helpless =
    held(t, target) ||
    foe.has("paralyzed") ||
    foe.has("unconscious") ||
    !!other.values.knockedOut;
  const advantage =
    bonuses.advantage ||
    fromGuide ||
    (isMarked && ranger >= 17) ||
    helpless ||
    self.has("invisible") ||
    foe.has("blinded") ||
    foe.has("restrained") ||
    foe.has("stunned") ||
    foe.has("petrified") ||
    (foe.has("prone") && gap <= 5);
  const disadvantage =
    bonuses.disadvantage ||
    profile.heavyDisadvantage ||
    (!type.melee && threatened(t)) ||
    (b.edition === "2014" &&
      (Number(v.exhaustion) >= 3 || (id === "lance" && gap <= 5))) ||
    self.has("prone") ||
    self.has("blinded") ||
    self.has("poisoned") ||
    self.has("restrained") ||
    foe.has("invisible") ||
    (foe.has("prone") && gap > 5);
  const purpose = `${actor.name} → ${target.name} · ${profile.name}`;
  const { face, text } = attackRoll(t, purpose, advantage, disadvantage);
  const bonus = profile.hit + bonuses.attack + spellAttackBonus(t, actor);
  const hit = face >= bonuses.crit || (face !== 1 && face + bonus >= ac);
  const note = (result: string) =>
    b.log.push(
      [
        `${purpose}：${text} ${signed(bonus)} = ${face + bonus} 对 AC ${ac}，${result}`,
        ...bonuses.notes,
      ].join("；"),
    );
  if (!hit) {
    note("未命中");
    return;
  }
  if (id === "net") {
    note("命中，捕网不造成伤害，束缚由主持裁定");
    return;
  }
  const critical = face >= bonuses.crit || (helpless && gap <= 5);
  const multiplier = critical ? 2 : 1;
  const base = profile.die
    ? t.roll(
        `${profile.count * multiplier}d${profile.die}`,
        `${purpose} · 伤害`,
      )
    : 1;
  const extra = bonuses.damage(
    critical,
    advantage && !disadvantage,
    disadvantage && !advantage,
  );
  const mark = isMarked
    ? t.roll(`${multiplier}d${ranger >= 20 ? 10 : 6}`, `${purpose} · 猎人印记`)
    : 0;
  if (isMarked) bonuses.notes.push(`猎人印记 +${mark}`);
  // Legacy Hunter's Mark follows the weapon's damage type; modern damage is force.
  const physical = Math.max(
    0,
    base + profile.damage + extra.physical + (b.edition === "2014" ? mark : 0),
  );
  const force = b.edition === "2024" ? mark : 0;
  const parts: DamagePart[] = [
    {
      amount: physical,
      type: weaponDamage[profile.damageType],
      resisted: bonuses.resist,
    },
    { amount: extra.other, type: "radiant" },
    { amount: force, type: "force" },
  ];
  dealHit(t, target, parts, critical, undefined, (amount) =>
    note(
      `${critical ? "重击" : "命中"}，${profile.damageType}${extra.other || force ? "及附加" : ""}伤害 ${amount} 点`,
    ),
  );
}
