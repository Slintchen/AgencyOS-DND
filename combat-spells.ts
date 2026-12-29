import type { Fighter } from "./battle.js";
import { areaPreview, areaShape, areaTargets, type AreaPreview, type AreaShape } from "./areas.js";
import { saveBonus } from "./checks.js";
import { classLevel, resources, spendClass } from "./classes.js";
import {
  abilities,
  fail,
  labels,
  penalty,
  rows,
  type Ability,
  type Edition,
  type Values,
} from "./core.js";
import type { DamageType } from "./damage.js";
import { abilityOf, bonuses, combatCost, examples, spellDice } from "./magic.js";
import {
  areaSides,
  falseLifeGrowth,
  matchesProfile,
  spellName,
  spellProfiles,
} from "./spell-profiles.js";
import { dealHit } from "./strikes.js";
import { saveBonuses, spellBonuses, vowAdvantage } from "./talents.js";
import type { Turn } from "./turn.js";
import { health } from "./vitality.js";

export type SpellOption = {
  index: number;
  name: string;
  level: number;
  range: number;
  radius: number;
  shape?: AreaShape;
  area?: AreaPreview;
  rounds: number;
  target: "enemy" | "ally" | "self" | "any";
  timing: "action" | "bonus" | "reaction";
  description: string;
};

export type SpellEffect = {
  caster: string;
  target: string;
  name: string;
  kind: "bless" | "mark" | "shield" | "hold" | "guide" | "bane" | "faith" | "beacon" | "custom";
  concentration: boolean;
  expires: number;
  dc: number;
};

const timings = {
  action: ["spentAction", "动作"],
  bonus: ["spentBonus", "附赠动作"],
  reaction: ["spentReaction", "反应（触发时机请主持核对）"],
} as const;
const distance = (a: Fighter, b: Fighter) => 5 * Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

// Match an old example or a sparse character-tool import by exact name AND base
// rank. Never read rules from arbitrary free text, or overwrite custom dice.
function templateBook(edition: Edition) {
  const byName = new Map<string, { id: string; data: Values; expanded: boolean }>();
  const expanded = spellProfiles(edition);
  for (const [id, data] of Object.entries(examples(edition))) {
    for (const name of [data.name, id])
      byName.set(spellName(name), { id, data, expanded: Object.hasOwn(expanded, id) });
  }
  return byName;
}
const templates = { "2014": templateBook("2014"), "2024": templateBook("2024") };
const spellDamage: Partial<Record<string, DamageType>> = {
  fireBolt: "fire",
  fireball: "fire",
  sacredFlame: "radiant",
  guidingBolt: "radiant",
  eldritchBlast: "force",
  burningHands: "fire",
  lightningBolt: "lightning",
  shatter: "thunder",
};
const kinds: Record<string, SpellEffect["kind"]> = {
  huntersMark: "mark",
  bless: "bless",
  holdPerson: "hold",
  shield: "shield",
  guidingBolt: "guide",
  bane: "bane",
  shieldOfFaith: "faith",
  beaconOfHope: "beacon",
  holdMonster: "hold",
};

function profile(t: Turn, row: Values, index: number) {
  const name = String(row.name ?? "").trim();
  const level = Number(row.level);
  const candidate = templates[t.b.edition].get(spellName(name));
  // The SDK pads sparse imports with a blank damage profile. Fill it only
  // when there's no custom effect, roll or modifier to preserve.
  const blank =
    !row.dice &&
    !row.growth &&
    !row.flat &&
    !row.addMod &&
    (!row.effect || row.effect === "damage");
  const match =
    candidate &&
    Number(candidate.data.level ?? 0) === level &&
    (!candidate.expanded ||
      (blank && (!row.target || row.target === "none")) ||
      matchesProfile(row, candidate.data))
      ? candidate
      : undefined;
  const data = match?.data;
  const id = match?.id ?? "";
  const kind = kinds[id] ?? "custom";
  const spell: Values = data && blank ? { ...row, ...data, name } : row;
  const parameter = (key: string, fallback: number) =>
    Number(row[key]) >= 0 ? Number(row[key]) : Number(data?.[key] ?? fallback);
  const choose = (key: string, fallback: string) =>
    row[key] && row[key] !== "auto" ? row[key] : (data?.[key] ?? fallback);
  const range = parameter("range", 60);
  const radius = parameter("radius", 0);
  const rounds = parameter("rounds", spell.concentration ? 10 : 0);
  const timing = choose("timing", "action") as SpellOption["timing"];
  const side = choose(
    "side",
    spell.effect === "heal" ? "ally" : spell.effect === "other" ? "any" : "enemy",
  );
  const area = areaSides.find((a) => a.value === side);
  const target = (area?.side ?? side) as SpellOption["target"];
  const shape = radius ? areaShape(area?.shape) : undefined;
  const half = spell.effect === "half" || (id === "fireball" && spell.effect === "damage");
  const save = abilities.find((a) => a === spell.target);
  const details: string[] = [timings[timing][1]];
  if (spell.concentration) details.push("专注（替换当前专注）");
  if (save) details.push(`${labels[save]}豁免${half ? "成功减半" : "成功免受效果"}`);
  if (spell.target === "attack") details.push("法术攻击");
  if (spell.effect !== "other") details.push(spell.effect === "heal" ? "治疗" : "伤害");
  if (radius)
    details.push(
      target !== "any"
        ? "仅影响可见且阵营符合的参战者"
        : shape === "cone" || shape === "line"
          ? "从自身朝目标，不含自己，可能波及可见友方"
          : "范围内可见参战者不分敌我，可能伤及自己",
    );
  if (match?.expanded) details.push(String(match.data.notes));
  if (id === "bless") details.push("首选及射程内最近友方，共 3 人，升环每环 +1；攻击、豁免 +1d4");
  if (id === "holdPerson") details.push("主持核对人形；单体麻痹，目标回合结束重作豁免");
  if (id === "eldritchBlast") details.push("所有光束分别攻击所选目标");
  if (id === "shield") details.push("AC +5");
  if (id === "guidingBolt") details.push("下次受攻击时攻击者有优势");
  if (id === "huntersMark") details.push("命中追加伤害；2024 主职游侠自动优先使用免位次数");
  if (kind === "custom" && id !== "falseLife" && (spell.effect === "other" || rounds))
    details.push("其他持续效果由主持裁定");
  const option: SpellOption = {
    index,
    name,
    level,
    range,
    radius,
    ...(shape && { shape }),
    rounds,
    timing,
    target,
    description: details.join(" · "),
  };
  return { id, kind, spell, option, half, save };
}

export function spellOptions(t: Turn): SpellOption[] {
  return rows(t.card.values, "spells").flatMap((row, index) => {
    if (!row.prepared || !String(row.name ?? "").trim()) return [];
    const { option, spell } = profile(t, row, index);
    if (option.radius)
      option.area = areaPreview(t, option, spell.effect !== "heal" && spell.effect !== "other");
    return [option];
  });
}

function active(t: Turn, effect: SpellEffect) {
  if (!effect.concentration) return true;
  const caster = t.b.fighters.find((f) => f.id === effect.caster);
  return (
    caster &&
    !caster.dead &&
    !caster.disabled &&
    caster.hp > 0 &&
    t.cards.get(effect.caster)?.values.concentration === effect.name
  );
}

function has(t: Turn, target: Fighter, kind: SpellEffect["kind"], caster?: Fighter) {
  return !!t.b.effects?.some(
    (e) =>
      e.kind === kind &&
      e.target === target.id &&
      (!caster || caster.id === e.caster) &&
      active(t, e),
  );
}

export const held = (t: Turn, target: Fighter) => has(t, target, "hold");
export const marked = (t: Turn, attacker: Fighter, target: Fighter) =>
  has(t, target, "mark", attacker);
export const spellAC = (t: Turn, target: Fighter) =>
  (has(t, target, "shield") ? 5 : 0) + (has(t, target, "faith") ? 2 : 0);

function spellModifier(t: Turn, who: Fighter, reason: "攻击" | "豁免") {
  const bless = has(t, who, "bless") ? t.roll("1d4", `${who.name} · 祝福术${reason}`) : 0;
  const bane = has(t, who, "bane") ? t.roll("1d4", `${who.name} · 灾祸术${reason}`) : 0;
  return bless - bane;
}

export const spellAttackBonus = (t: Turn, attacker: Fighter) => spellModifier(t, attacker, "攻击");

export function guided(t: Turn, target: Fighter) {
  if (!has(t, target, "guide")) return false;
  t.b.effects = t.b.effects?.filter((e) => e.kind !== "guide" || e.target !== target.id);
  return true;
}

export function spellEffects(t: Turn): string[] {
  const names = new Map(t.b.fighters.filter((f) => t.visible.has(f.id)).map((f) => [f.id, f.name]));
  return (t.b.effects ?? [])
    .filter((e) => names.has(e.caster) && names.has(e.target) && active(t, e))
    .map(
      (e) =>
        `${names.get(e.caster)} → ${names.get(e.target)} · ${e.name}${e.concentration ? "（专注）" : ""} · 第 ${e.expires} 轮施法者回合${e.kind === "guide" ? "结束" : "开始"}到期`,
    );
}

// Only clear concentration if it still belongs to this tracked spell: the
// sheet may have been edited independently between encounter operations.
function remove(t: Turn, expired: (e: SpellEffect) => boolean) {
  const effects = t.b.effects;
  if (!effects?.length) return;
  const retained = effects.filter((e) => !expired(e));
  if (retained.length === effects.length) return;
  t.b.effects = retained;
  for (const e of effects) {
    if (!e.concentration || retained.some((x) => x.caster === e.caster && x.concentration))
      continue;
    const card = t.cards.get(e.caster);
    if (card && card.values.concentration === e.name) t.patch(card, { concentration: "" });
  }
}

export function leaveSpells(t: Turn, id: string) {
  remove(t, (e) => e.caster === id || e.target === id);
}

export function clearSpells(t: Turn) {
  remove(t, () => true);
  delete t.b.spentSpell;
}

export function tickSpells(t: Turn) {
  delete t.b.spentSpell;
  remove(
    t,
    (e) =>
      !active(t, e) ||
      !t.cards.has(e.target) ||
      !t.cards.has(e.caster) ||
      e.expires < t.b.round ||
      (e.expires === t.b.round && e.caster === t.actor.id && e.kind !== "guide"),
  );
}

export function endTurnSpells(t: Turn) {
  remove(t, (e) => {
    if (e.kind === "guide" && e.caster === t.actor.id && e.expires <= t.b.round) return true;
    if (e.kind !== "hold" || e.target !== t.actor.id || !active(t, e) || t.actor.dead) return false;
    return savingThrow(t, t.actor, "wis", e.dc, `${e.name} · 回合结束`).success;
  });
}

export function endConcentration(t: Turn, target: Fighter) {
  const card = t.cards.get(target.id);
  if (card?.values.concentration) t.patch(card, { concentration: "" });
  remove(t, (e) => e.caster === target.id && e.concentration);
}

function d20(t: Turn, purpose: string, advantage: boolean, disadvantage: boolean) {
  const first = t.roll("1d20", purpose);
  if (advantage === disadvantage) return first;
  const second = t.roll("1d20", `${purpose} · ${advantage ? "优势" : "劣势"}`);
  return advantage ? Math.max(first, second) : Math.min(first, second);
}

export function savingThrow(t: Turn, target: Fighter, a: Ability, dc: number, reason: string) {
  const v = t.cards.get(target.id)!.values;
  const purpose = `${target.name} · ${reason} · ${labels[a]}豁免`;
  const unable =
    target.hp <= 0 ||
    v.knockedOut ||
    held(t, target) ||
    rows(v, "conditions").some((r) =>
      ["paralyzed", "petrified", "stunned", "unconscious"].includes(String(r.kind)),
    );
  if (unable && (a === "str" || a === "dex")) {
    t.b.log.push(`${purpose}自动失败。`);
    return { success: false, evasion: false };
  }
  const talent = saveBonuses(t, target, a);
  const face = d20(
    t,
    purpose,
    talent.advantage || (a === "wis" && has(t, target, "beacon")),
    (t.b.edition === "2014" && Number(v.exhaustion) >= 3) ||
      (a === "dex" && rows(v, "conditions").some((r) => r.kind === "restrained")),
  );
  const modifier = spellModifier(t, target, "豁免");
  const total =
    face + saveBonus(v, a, t.b.edition) + talent.bonus + modifier - penalty(v, t.b.edition);
  const success = total >= dc;
  t.b.log.push(`${purpose} ${total} 对 DC ${dc}，${success ? "成功" : "失败"}。`);
  return { success, evasion: a === "dex" && talent.evasion };
}

export function checkConcentration(t: Turn, target: Fighter, damage: number) {
  const card = t.cards.get(target.id);
  if (
    !card ||
    !card.values.concentration ||
    target.dead ||
    target.hp <= 0 ||
    target.disabled ||
    held(t, target)
  ) {
    endConcentration(t, target);
    return;
  }
  if (damage <= 0) return;
  if (
    t.b.edition === "2024" &&
    classLevel(card.values, "ranger") >= 13 &&
    t.b.effects?.some((e) => e.caster === target.id && e.kind === "mark" && active(t, e))
  )
    return;
  const dc = Math.min(t.b.edition === "2024" ? 30 : Infinity, Math.max(10, Math.floor(damage / 2)));
  if (!savingThrow(t, target, "con", dc, "维持专注").success) endConcentration(t, target);
}

function eligible(actor: Fighter, f: Fighter, side: SpellOption["target"]) {
  if (side === "self") return actor.id === f.id;
  return side === "any" || (side === "ally") === (actor.faction === f.faction);
}

function targets(t: Turn, center: Fighter, p: ReturnType<typeof profile>, rank: number) {
  const { option: o, id } = p;
  if (o.radius) return areaTargets(t, center, o);
  const valid = (f: Fighter) =>
    !f.dead && t.visible.has(f.id) && t.cards.has(f.id) && eligible(t.actor, f, o.target);
  if (!t.b.fighters.includes(center) || !valid(center)) fail("请选择可见且阵营符合的存活目标。");
  if (distance(t.actor, center) > o.range) fail(`目标超出 ${o.range} 尺施法距离。`);
  const extra = id === "bless" || id === "bane" ? rank + 1 : id === "massHealingWord" ? 5 : 0;
  if (!extra) return [center];
  return [
    center,
    ...t.b.fighters
      .filter((f) => f.id !== center.id && valid(f) && distance(t.actor, f) <= o.range)
      .sort((a, b) => distance(t.actor, a) - distance(t.actor, b))
      .slice(0, extra),
  ];
}

function profileForCast(t: Turn, index: number) {
  const row = rows(t.card.values, "spells")[index];
  if (!Number.isInteger(index) || !row || !String(row.name ?? "").trim() || !row.prepared)
    fail("请选择已准备的具名法术。");
  return profile(t, row, index);
}

function payment(t: Turn, p: ReturnType<typeof profile>, slot: number) {
  const v = t.card.values;
  if (
    p.id === "huntersMark" &&
    slot === 0 &&
    t.b.edition === "2024" &&
    v.classId === "ranger" &&
    p.spell.source !== "arcanum"
  ) {
    const pool = resources(v, t.b.edition)[0];
    if (pool && pool.spent < pool.max)
      return {
        label: "游侠免位",
        rank: 1,
        patch: spendClass(v, t.b.edition, pool.key, 1).patch,
        paid: false,
      };
  }
  return {
    ...combatCost(v, p.spell, slot, t.b.edition),
    paid: p.option.level > 0 && p.spell.source !== "arcanum",
  };
}

// This marker covers encounter casts only. Manual sheet actions remain the DM's
// escape hatch and do not retroactively change the turn's casting history.
function spentSpell(t: Turn, o: SpellOption, paid: boolean) {
  const before = t.b.spentSpell;
  if (t.b.edition === "2024") {
    if (paid && before === "slot") fail("本回合已在遭遇中消耗法术位施法。");
    return paid ? "slot" : before;
  }
  if (o.timing === "bonus") {
    if (before === "slot" || before === "both") fail("已施放非动作戏法，不能再以附赠动作施法。");
    return "bonus";
  }
  if (o.timing === "action" && !o.level) return before ?? "cantrip";
  if (before === "bonus") fail("附赠动作施法后，本回合只能再以动作施放戏法。");
  return "slot";
}

function attack(t: Turn, target: Fighter, hit: number, advantage: boolean, ranged: boolean) {
  const v = t.card.values;
  const close = distance(t.actor, target) <= 5;
  const victim = t.cards.get(target.id)!.values;
  const foe = new Set(rows(victim, "conditions").map((r) => r.kind));
  const self = new Set(rows(v, "conditions").map((r) => r.kind));
  const paralyzed =
    held(t, target) ||
    !target.hp ||
    !!victim.knockedOut ||
    foe.has("paralyzed") ||
    foe.has("unconscious");
  const threatened =
    ranged &&
    t.b.fighters.some(
      (f) =>
        t.visible.has(f.id) &&
        !f.dead &&
        !f.disabled &&
        !held(t, f) &&
        f.hp > 0 &&
        f.faction !== t.actor.faction &&
        distance(t.actor, f) <= 5 &&
        !rows(t.cards.get(f.id)!.values, "conditions").some((r) => r.kind === "blinded"),
    );
  const purpose = `${t.actor.name} → ${target.name} · 法术攻击`;
  const face = d20(
    t,
    purpose,
    guided(t, target) ||
      advantage ||
      paralyzed ||
      self.has("invisible") ||
      foe.has("blinded") ||
      foe.has("restrained") ||
      foe.has("stunned") ||
      foe.has("petrified") ||
      (foe.has("prone") && close),
    threatened ||
      (t.b.edition === "2014" && Number(v.exhaustion) >= 3) ||
      self.has("prone") ||
      self.has("blinded") ||
      self.has("poisoned") ||
      self.has("restrained") ||
      foe.has("invisible") ||
      (foe.has("prone") && !close),
  );
  const total = face + hit + spellAttackBonus(t, t.actor) - penalty(v, t.b.edition);
  const ac = Number(t.cards.get(target.id)!.computed.ac) + spellAC(t, target);
  const success = face === 20 || (face !== 1 && total >= ac);
  const critical = success && (face === 20 || (close && paralyzed));
  t.b.log.push(
    `${purpose} ${total} 对 AC ${ac}，${critical ? "重击" : success ? "命中" : "未命中"}。`,
  );
  return { success, critical };
}

function heal(t: Turn, target: Fighter, amount: number) {
  const card = t.cards.get(target.id)!;
  const { hp, hpMax } = health(card.values, t.b.edition);
  const gain = Math.min(hpMax - hp, amount);
  if (gain > 0) {
    t.patch(card, {
      damage: hpMax - hp - gain,
      deathFailures: 0,
      deathSuccesses: 0,
      stable: false,
      knockedOut: false,
    });
    const updated = health(card.values, t.b.edition);
    target.hp = updated.hp;
    target.disabled = updated.incapacitated;
  }
  t.b.log.push(`${target.name} 恢复 ${gain} 点生命。`);
}

export function cast(t: Turn, target: Fighter, index: number, slot: number): void {
  const p = profileForCast(t, index);
  const { option: o, id, kind, spell, save, half } = p;
  const { b, actor, card } = t;
  const v = card.values;
  const [key, label] = timings[o.timing];
  if (v[key]) fail(`本回合已使用${label}。`);
  if (spell.concentration && !o.rounds) fail("专注法术请指定持续轮数。");
  const ability = abilityOf(v, b.edition, spell);
  if (!ability) fail("请先指定施法属性。");
  const cost = payment(t, p, slot);
  const { rank } = cost;
  const next = spentSpell(t, o, cost.paid);
  const recipients = targets(t, target, p, rank);
  const talent = spellBonuses(t, rank, { name: o.name, source: spell.source }, o.timing);
  if (talent.blocked) fail("当前不能施法（狂暴或动作如潮等）。");
  const { spellAttack, spellDC } = bonuses(v, ability);
  if (
    !Number.isFinite(spellAttack) ||
    !Number.isFinite(spellDC) ||
    (spell.target === "attack" &&
      recipients.some((f) => !Number.isFinite(Number(t.cards.get(f.id)!.computed.ac))))
  )
    fail("请核对施法属性和目标护甲等级。");
  const dc = spellDC + talent.dc;
  const beams =
    id === "eldritchBlast" && spell.target === "attack"
      ? 1 + [5, 11, 17].filter((n) => Number(v.level) >= n).length
      : 1;
  const concentration = !!spell.concentration;
  if (concentration) endConcentration(t, actor);
  b.spentSpell = next;
  t.patch(card, { ...cost.patch, [key]: true, ...(concentration && { concentration: o.name }) });
  b.log.push(`${actor.name} · ${label}施放「${o.name}」· ${cost.label} → ${target.name}。`);

  let shared: number | undefined;
  let extra = talent.damage;
  const rollEffect = (critical: boolean, maximize = false) => {
    const { count, bonus, expression, effect } = spellDice(v, spell, ability, rank, critical);
    const rolled = !count
      ? 0
      : maximize
        ? count * Number(spell.sides)
        : t.roll(expression, `${actor.name} · ${o.name} · ${effect}`);
    const amount =
      rolled + bonus + (effect === "治疗" ? talent.healing : effect === "伤害" ? extra : 0);
    extra = 0;
    return Math.max(0, amount);
  };
  for (const f of recipients) {
    for (let beam = 0; beam < beams && !f.dead; beam++) {
      let critical = false;
      const mark = b.edition === "2024" && marked(t, actor, f);
      const ranger = mark ? classLevel(v, "ranger") : 0;
      if (spell.target === "attack") {
        const hit = attack(
          t,
          f,
          spellAttack,
          talent.advantage || ranger >= 17 || vowAdvantage(t, f),
          o.range > 5,
        );
        if (!hit.success) continue;
        critical = hit.critical;
      }
      const result = save && savingThrow(t, f, save, dc, o.name);
      const saved = !!result?.success;
      const evaded = !!result?.evasion && half;
      if (saved && (!half || evaded)) continue;
      // A maximized recipient must not change the shared roll for everyone else.
      const maximize = spell.effect === "heal" && has(t, f, "beacon");
      let amount =
        maximize || spell.target === "attack"
          ? rollEffect(critical, maximize)
          : (shared ??= rollEffect(false));
      if (saved || evaded) amount = Math.floor(amount / 2);
      if (id === "falseLife") {
        const recipient = t.cards.get(f.id)!;
        const tempHp = Math.max(
          Number(recipient.values.tempHp ?? 0),
          amount + falseLifeGrowth(spell, b.edition, rank),
        );
        t.patch(recipient, { tempHp });
        b.log.push(`${f.name} 临时生命现为 ${tempHp} 点，不与原值叠加。`);
      } else if (spell.effect === "heal") heal(t, f, amount);
      else if (spell.effect !== "other") {
        const force =
          mark && spell.target === "attack"
            ? t.roll(`${critical ? 2 : 1}d${ranger >= 20 ? 10 : 6}`, `${actor.name} · 猎人印记`)
            : 0;
        dealHit(
          t,
          f,
          [
            { amount, type: spellDamage[id] },
            { amount: force, type: "force" },
          ],
          critical,
          rank,
          (damage) => b.log.push(`${f.name} 受到 ${damage} 点法术伤害。`),
        );
      }
      if (saved || !o.rounds || f.dead || (concentration && v.concentration !== o.name)) continue;
      if (kind === "hold") endConcentration(t, f);
      const rounds =
        kind === "mark" && o.rounds === 600
          ? rank >= 5
            ? 14400
            : rank >= 3
              ? 4800
              : 600
          : o.rounds;
      const effects = (b.effects ??= []);
      const existing = effects.findIndex(
        (e) => e.caster === actor.id && e.target === f.id && e.name === o.name,
      );
      if (existing !== -1) effects.splice(existing, 1);
      effects.push({
        caster: actor.id,
        target: f.id,
        name: o.name,
        kind,
        concentration,
        expires: b.round + rounds,
        dc,
      });
      b.log.push(`${f.name} · ${o.name}持续 ${rounds} 轮${concentration ? "（专注）" : ""}。`);
    }
  }
  if (concentration && !b.effects?.some((e) => e.caster === actor.id && e.concentration))
    endConcentration(t, actor);
}
