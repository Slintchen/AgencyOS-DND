import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "./battle.js";
import { classActions, vowTarget, type ClassFlags, type Cost } from "./class-actions.js";
import { classLevel, martialDie, resources, spendClass } from "./classes.js";
import { held } from "./combat-spells.js";
import { fail, mod, rows, type Edition, type Values } from "./core.js";
import { armorWeight } from "./gear.js";
import type { Turn } from "./turn.js";
import { health } from "./vitality.js";

export type TalentOption = { id: string; name: string; description: string; available: boolean };

// Encounter-only effects are separate from permanent sheet counters. A new battle
// drops the former, while leaving all expended resources for the next rest.
type Flags = ClassFlags & {
  surge?: boolean;
  reckless?: boolean;
  dodge?: boolean;
  aim?: boolean;
  sneak?: boolean;
  frenzy?: boolean;
  slayer?: boolean;
  harvest?: boolean;
  rage?: number;
  sacred?: number;
  veil?: boolean;
  inspiration?: number;
  inspiredUntil?: number;
  flash?: number;
};
export type TalentState = Record<string, Flags>;
const state = (t: Turn, f = t.actor): Flags => t.b.talents?.[f.id] ?? {};
function set(t: Turn, patch: Flags, f = t.actor) {
  const all = (t.b.talents ??= {});
  all[f.id] = { ...state(t, f), ...patch };
}
const feet = (a: Fighter, b: Fighter) => 5 * Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const active = (f: Fighter) => !f.dead && f.hp > 0 && !f.disabled;
const rageDamage = (level: number) => (level >= 16 ? 4 : level >= 9 ? 3 : 2);
const inspirationDie = (level: number) => 6 + 2 * Math.min(3, Math.floor(level / 5));

// Only explicit primary class labels count. Free-form notes and partial matches
// (e.g. “考虑转为勇士”) must never award a subclass feature.
const schools = {
  champion: ["fighter", "勇士", "冠军勇士", "冠军", "champion"],
  berserker: [
    "barbarian",
    "狂战士",
    "狂战士道途",
    "狂战士之道",
    "berserker",
    "path of the berserker",
  ],
  life: ["cleric", "生命领域", "生命", "life", "life domain"],
  moon: ["druid", "月亮结社", "月亮", "月亮之环", "moon", "circle of the moon"],
  valor: ["bard", "勇气学院", "勇武学院", "valor", "college of valor"],
  swords: ["bard", "剑刃学院", "剑舞学院", "swords", "college of swords"],
  glamour: ["bard", "魅惑学院", "魅力学院", "迷魅学院", "glamour", "college of glamour"],
  mercy: ["monk", "慈悲之道", "慈悯之道", "慈悲武者", "mercy", "way of mercy", "warrior of mercy"],
  devotion: ["paladin", "奉献之誓", "奉献誓言", "奉献", "devotion", "oath of devotion"],
  vengeance: ["paladin", "复仇之誓", "复仇誓言", "复仇", "vengeance", "oath of vengeance"],
  hunter: ["ranger", "猎人", "hunter"],
  assassin: ["rogue", "刺客", "assassin"],
  fiend: ["warlock", "邪魔", "邪魔宗主", "邪魔契约", "fiend", "the fiend", "fiend patron"],
  necromancer: ["wizard", "死灵学派", "死灵师", "necromancer", "school of necromancy"],
  evoker: ["wizard", "塑能学派", "塑能师", "evoker", "school of evocation"],
  smith: ["artificer", "战地铁匠", "战斗铁匠", "battle smith"],
  armorer: ["artificer", "装甲师", "护甲师", "armorer"],
};
function subclass(v: Values, key: keyof typeof schools, edition: Edition) {
  const [job, ...names] = schools[key];
  if (
    v.classId !== job ||
    typeof v.subclass !== "string" ||
    !names.includes(v.subclass.trim().toLowerCase())
  )
    return 0;
  const min =
    edition === "2024"
      ? 3
      : ["cleric", "warlock"].includes(job)
        ? 1
        : ["wizard", "druid"].includes(job)
          ? 2
          : 3;
  const level = classLevel(v);
  return level >= min ? level : 0;
}

const loading = new Set([
  "lightCrossbow",
  "heavyCrossbow",
  "handCrossbow",
  "blowgun",
  "musket",
  "pistol",
  "net",
]);
function attacks(v: Values, edition: Edition) {
  if (loading.has(String(v.mainWeapon))) return 1;
  const fighter = classLevel(v, "fighter");
  if (fighter >= 11) return fighter >= 20 ? 4 : 3;
  if (["fighter", "paladin", "barbarian", "monk", "ranger"].some((id) => classLevel(v, id) >= 5))
    return 2;
  if (
    subclass(v, "valor", edition) >= 6 ||
    subclass(v, "swords", edition) >= 6 ||
    subclass(v, "smith", edition) >= 5 ||
    subclass(v, "armorer", edition) >= 5
  )
    return 2;
  return 1;
}
function remaining(t: Turn) {
  const s = state(t);
  // A 2024 vow already paid for the Attack action, but not its first strike.
  const opening =
    s.opening && t.b.edition === "2024" && subclass(t.card.values, "vengeance", t.b.edition);
  return Math.min(s.extra ?? 0, attacks(t.card.values, t.b.edition) - (opening ? 0 : 1));
}
function unarmedLeft(t: Turn) {
  const v = t.card.values;
  return v.classId === "monk" && v.mainWeapon === "unarmed" && v.spentBonus
    ? (state(t).unarmed ?? 0)
    : 0;
}
export function canAttack(t: Turn): boolean {
  return !t.card.values.spentAction || remaining(t) > 0 || unarmedLeft(t) > 0;
}
export function takeAttack(t: Turn): void {
  if (!canAttack(t)) fail("本回合的攻击次数已用尽。");
  const bonus = unarmedLeft(t);
  if (bonus) {
    set(t, { attacked: true, unarmed: bonus - 1 });
    return;
  }
  const extra = remaining(t);
  if (!extra) t.patch(t.card, { spentAction: true });
  set(t, {
    attacked: true,
    opening: false,
    unarmedAction: state(t).unarmedAction || t.card.values.mainWeapon === "unarmed",
    extra: (extra || attacks(t.card.values, t.b.edition)) - 1,
  });
}

function heal(t: Turn, sheet: ModuleSheet, amount: number) {
  const h = health(sheet.values, t.b.edition);
  if (h.dead || amount <= 0 || h.hp >= h.hpMax) return 0;
  const gain = Math.min(amount, h.hpMax - h.hp);
  t.patch(sheet, {
    damage: h.hpMax - h.hp - gain,
    stable: false,
    deathSuccesses: 0,
    deathFailures: 0,
    knockedOut: false,
  });
  const fighter = t.b.fighters.find((f) => f.id === sheet.id);
  if (fighter) {
    const next = health(sheet.values, t.b.edition);
    fighter.hp = next.hp;
    fighter.disabled = next.incapacitated;
  }
  return gain;
}
function temporary(t: Turn, amount: number, sheet = t.card) {
  const tempHp = Math.max(amount, Number(sheet.values.tempHp ?? 0));
  t.patch(sheet, { tempHp });
  return `临时生命 ${tempHp}（不叠加）`;
}
function raging(t: Turn, f: Fighter) {
  const v = t.cards.get(f.id)?.values;
  return (
    !!state(t, f).rage &&
    !!v &&
    active(f) &&
    armorWeight(v) !== "heavy" &&
    classLevel(v, "barbarian") > 0
  );
}

export function tickTalents(t: Turn): void {
  const { actor, b, card } = t;
  const s = state(t);
  const next: Flags = {};
  for (const key of ["rage", "innate", "sacred"] as const) {
    const left = s[key] ?? 0;
    if (left > 1 && active(actor) && (key !== "rage" || raging(t, actor))) next[key] = left - 1;
    else if (left)
      b.log.push(
        `${actor.name} · ${{ rage: "狂暴", innate: "天生术法", sacred: "神圣武器" }[key]}结束。`,
      );
  }
  if (s.inspiredUntil && s.inspiredUntil > b.round) {
    next.inspiration = s.inspiration;
    next.inspiredUntil = s.inspiredUntil;
  }
  if (
    s.vow &&
    s.vow.turns > 1 &&
    vowTarget(t, s.vow) &&
    subclass(card.values, "vengeance", b.edition)
  )
    next.vow = { ...s.vow, turns: s.vow.turns - 1 };
  if (b.talents) b.talents[actor.id] = next;
  // Survivor uses the live sheet rather than a possibly stale computed hpMax.
  if (active(actor) && subclass(card.values, "champion", b.edition) >= 18) {
    const h = health(card.values, b.edition);
    if (h.hp > 0 && h.hp * 2 <= h.hpMax) {
      const gain = heal(t, card, 5 + mod(card.values, "con"));
      if (gain) b.log.push(`${actor.name} · 不屈求生，恢复 ${gain} 点生命。`);
    }
  }
}

export function vowAdvantage(t: Turn, target: Fighter): boolean {
  const vow = state(t).vow;
  return !!(
    vow &&
    vow.target === target.id &&
    vow.turns > 0 &&
    vow.entry === (target.firstRound ?? 1) &&
    t.visible.has(target.id) &&
    !target.dead &&
    target.hp > 0 &&
    target.faction !== t.actor.faction &&
    subclass(t.card.values, "vengeance", t.b.edition)
  );
}

type Weapon = {
  melee: boolean;
  strength: boolean;
  finesse: boolean;
  ranged: boolean;
  die?: number;
};
export function weaponBonuses(t: Turn, target: Fighter, weapon: Weapon) {
  const {
    actor,
    b,
    card: { values: v },
  } = t;
  const modern = b.edition === "2024";
  const s = state(t),
    defender = state(t, target);
  const notes: string[] = [];
  const champion = subclass(v, "champion", b.edition);
  const crit = champion >= 15 ? 18 : champion ? 19 : 20;
  const brute = classLevel(v, "barbarian");
  const strong = weapon.strength && (modern || weapon.melee);
  const first = b.round === 1 && b.fighters.indexOf(actor) < b.fighters.indexOf(target);
  const assassin = subclass(v, "assassin", b.edition);
  const advantage = !!(
    s.aim ||
    s.veil ||
    vowAdvantage(t, target) ||
    defender.reckless ||
    (strong && s.reckless) ||
    (assassin && first)
  );
  const disadvantage = !!(defender.veil || (defender.dodge && active(target) && target.speed > 0));
  let attack = 0;
  if (s.sacred && subclass(v, "devotion", b.edition) && v.mainWeapon !== "unarmed") {
    attack += Math.max(1, mod(v, "cha"));
    notes.push(`神圣武器 +${attack}`);
  }
  if (s.aim) set(t, { aim: false });
  if (s.inspiration) {
    const gain = t.roll(`1d${s.inspiration}`, "吟游激励 · 武器命中");
    attack += gain;
    notes.push(`吟游激励 +${gain}`);
    set(t, { inspiration: 0, inspiredUntil: 0 });
  }
  return {
    attack,
    advantage,
    disadvantage,
    crit,
    resist: raging(t, target),
    notes,
    damage(critical: boolean, hasAdvantage: boolean, hasDisadvantage: boolean) {
      let physical = 0,
        other = 0;
      function dice(n: number, die: number, name: string) {
        const value = t.roll(`${n * (critical ? 2 : 1)}d${die}`, `${actor.name} · ${name}`);
        notes.push(`${name} +${value}`);
        return value;
      }
      if (strong && raging(t, actor)) {
        physical += rageDamage(brute);
        notes.push(`狂暴 +${rageDamage(brute)}`);
        if (modern && s.reckless && !s.frenzy && subclass(v, "berserker", b.edition)) {
          physical += dice(rageDamage(brute), 6, "狂热");
          set(t, { frenzy: true });
        }
      }
      if (!modern && critical && weapon.melee && weapon.die && brute >= 9) {
        const add = t.roll(`${brute >= 17 ? 3 : brute >= 13 ? 2 : 1}d${weapon.die}`, "凶蛮重击");
        physical += add;
        notes.push(`凶蛮重击 +${add}`);
      }
      if (classLevel(v, "paladin") >= 11 && weapon.melee && (modern || v.mainWeapon !== "unarmed"))
        other += dice(1, 8, modern ? "光耀打击" : "强化至圣斩");
      const rogue = classLevel(v, "rogue");
      if (rogue && !s.sneak && (weapon.finesse || weapon.ranged)) {
        const ally = b.fighters.some(
          (f) =>
            f.id !== actor.id &&
            f.faction === actor.faction &&
            t.visible.has(f.id) &&
            active(f) &&
            feet(f, target) <= 5 &&
            !held(t, f),
        );
        if ((hasAdvantage && !hasDisadvantage) || (ally && (!hasDisadvantage || hasAdvantage))) {
          physical += dice(Math.ceil(rogue / 2), 6, "偷袭");
          if (modern && assassin && b.round === 1) {
            physical += assassin;
            notes.push(`暗杀 +${assassin}`);
          }
          set(t, { sneak: true });
        }
      }
      const victim = t.cards.get(target.id);
      if (
        victim &&
        !s.slayer &&
        subclass(v, "hunter", b.edition) &&
        hasFeature(v, "巨像屠夫", "巨像杀手", "colossus slayer") &&
        Number(victim.values.damage) > 0
      ) {
        physical += dice(1, 8, "巨像屠夫");
        set(t, { slayer: true });
      }
      return { physical, other };
    },
  };
}

function hasFeature(v: Values, ...names: string[]) {
  return rows(v, "features").some((row) => names.includes(String(row.name).trim().toLowerCase()));
}

export function onDefeat(t: Turn, target: Fighter, rank = 0): void {
  const { card, actor, b } = t;
  if (b.edition === "2014") {
    for (const s of Object.values(b.talents ?? {})) if (s.vow?.target === target.id) delete s.vow;
  }
  if (actor.faction === target.faction || !active(actor)) return;
  const level = subclass(card.values, "fiend", b.edition);
  if (level)
    b.log.push(
      `${actor.name} · 黑暗赐福，${temporary(t, Math.max(1, level + mod(card.values, "cha")))}。`,
    );
  if (
    target.dead &&
    rank > 0 &&
    subclass(card.values, "necromancer", b.edition) &&
    !state(t).harvest
  ) {
    set(t, { harvest: true });
    const gain = heal(t, card, rank * 2);
    b.log.push(`${actor.name} · 冷酷收割，恢复 ${gain} 点生命（死灵法术、构装或亡灵请主持核对）。`);
  }
}

export function saveBonuses(t: Turn, target: Fighter, ability: string) {
  const v = t.cards.get(target.id)?.values ?? {};
  const s = state(t, target);
  let bonus = 0;
  // Multiple auras of the same name don't stack. Use the best in range.
  for (const ally of t.b.fighters) {
    if (ally.faction !== target.faction || !t.visible.has(ally.id) || !active(ally)) continue;
    const source = t.cards.get(ally.id)?.values;
    if (!source) continue;
    const level = classLevel(source, "paladin");
    if (level >= 6 && feet(target, ally) <= (level >= 18 ? 30 : 10) && !held(t, ally))
      bonus = Math.max(bonus, 1, mod(source, "cha"));
  }
  if (s.flash) {
    bonus += s.flash;
    set(t, { flash: 0 }, target);
  }
  const dex = ability === "dex" && active(target);
  const danger =
    classLevel(v, "barbarian") >= 2 &&
    (t.b.edition === "2024" ||
      !rows(v, "conditions").some((c) => c.kind === "blinded" || c.kind === "deafened"));
  const advantage =
    (dex && (danger || !!(s.dodge && target.speed > 0))) ||
    (ability === "str" && raging(t, target));
  const evasion = dex && (classLevel(v, "rogue") >= 7 || classLevel(v, "monk") >= 7);
  return { bonus, advantage, evasion };
}

const evocations = new Set([
  "火球术",
  "火球",
  "fireball",
  "火焰箭",
  "火焰箭术",
  "fire bolt",
  "燃烧之手",
  "burning hands",
  "魔法飞弹",
  "magic missile",
  "闪电束",
  "lightning bolt",
  "灼热射线",
  "scorching ray",
  "雷鸣波",
  "thunderwave",
  "冰锥术",
  "cone of cold",
]);
export function spellBonuses(
  t: Turn,
  rank: number,
  spell?: { name: string; source?: unknown },
  timing: "action" | "bonus" | "reaction" | "free" = "action",
) {
  const {
    b,
    actor,
    card: { values: v },
  } = t;
  const s = state(t);
  const modern = b.edition === "2024";
  const blocked = raging(t, actor) || !!(modern && s.surge && timing === "action");
  const innate = !!(
    modern &&
    s.innate &&
    v.classId === "sorcerer" &&
    (!spell?.source || spell.source === "class")
  );
  const healing = rank > 0 && subclass(v, "life", b.edition) ? rank + 2 : 0;
  const damage =
    spell &&
    subclass(v, "evoker", b.edition) >= 10 &&
    evocations.has(spell.name.trim().toLowerCase())
      ? mod(v, "int")
      : 0;
  return { blocked, dc: Number(innate), advantage: innate, healing, damage };
}

const costs = {
  spentAction: "动作",
  spentBonus: "附赠动作",
  spentReaction: "反应",
  free: "无需动作",
};
type Move = TalentOption & { run: () => void };

// Build preview and execution from the same predicates. Only the server creates
// these closures; a client cannot choose a price, target card, die or duration.
function moves(t: Turn): Move[] {
  const { b, actor, card } = t;
  const v = card.values;
  const modern = b.edition === "2024";
  const level = classLevel(v);
  const s = state(t);
  const result: Move[] = [];
  const pools = resources(v, b.edition);
  function add(
    id: string,
    name: string,
    cost: Cost,
    description: string,
    enabled: boolean,
    effect: () => string,
    slot = 0,
    amount = 1,
  ) {
    const pool = pools.find(
      (p) => p.key === ["", "classSpent", "secondarySpent", "thirdSpent", "fourthSpent"][slot],
    );
    if (slot && !pool) return;
    const left = pool ? pool.max - pool.spent : 0;
    const ready =
      !pool ||
      (Number.isSafeInteger(v[pool.key] ?? 0) &&
        Number.isSafeInteger(left) &&
        left >= amount &&
        pool.spent >= 0);
    const available = enabled && ready && (cost === "free" || !v[cost]);
    const resource = pool ? ` · ${pool.name} ${Math.max(0, left)}/${pool.max}，耗 ${amount}` : "";
    result.push({
      id,
      name,
      available,
      description: `${costs[cost]}${resource}。${description}`,
      run() {
        const patch = pool ? spendClass(v, b.edition, pool.key, amount).patch : {};
        if (cost !== "free") patch[cost] = true;
        if (Object.keys(patch).length) t.patch(card, patch);
        const label = id.startsWith("feature_") ? "自定义特性" : name;
        b.log.push(`${actor.name} · ${label}：${effect()}`);
      },
    });
  }
  function allies(range: number, each: (f: Fighter, index: number, sheet: ModuleSheet) => void) {
    b.fighters.forEach((f, index) => {
      const sheet = t.cards.get(f.id);
      if (
        sheet &&
        !f.dead &&
        f.faction === actor.faction &&
        t.visible.has(f.id) &&
        feet(actor, f) <= range
      )
        each(f, index, sheet);
    });
  }
  const roll = (dice: string, name: string) => t.roll(dice, `${actor.name} · ${name}`);
  const wounded = Number(v.damage) > 0;
  if (classLevel(v, "barbarian") >= 2) {
    add(
      "reckless",
      "鲁莽攻击",
      "free",
      "首次攻击前开启：本回合力量攻击有优势；敌人对你攻击也有优势，至下回合开始。",
      !s.reckless && !s.attacked,
      () => {
        set(t, { reckless: true });
        return "以攻代守。";
      },
    );
  }
  if (modern && classLevel(v, "rogue") >= 3) {
    add(
      "aim",
      "稳固瞄准",
      "spentBonus",
      "本回合下次攻击有优势；须未移动，余下移动由主持核对。",
      !s.aim,
      () => {
        set(t, { aim: true });
        return "本回合下次攻击有优势，请勿移动。";
      },
    );
  }
  // The sheet's four fixed counters belong exclusively to the primary class.
  // Never spend another class's same-numbered pool on a multiclass card.
  switch (v.classId) {
    case "fighter": {
      add(
        "wind",
        "回气",
        "spentBonus",
        `受伤时恢复 1d10+${level} 点生命。`,
        wounded,
        () => `恢复 ${heal(t, card, roll("1d10", "回气") + level)} 点生命。`,
        1,
      );
      add(
        "surge",
        "动作如潮",
        "free",
        `用完动作和额外攻击后再获一个动作，每回合一次${modern ? "（不可施法）" : ""}。`,
        !!v.spentAction && !remaining(t) && !s.surge,
        () => {
          set(t, { surge: true });
          t.patch(card, { spentAction: false });
          return "再获一个动作。";
        },
        2,
      );
      break;
    }
    case "barbarian": {
      if (modern)
        add(
          "persistent",
          "持久狂暴",
          "free",
          "先攻时回满狂暴次数。仅限首轮首次行动前。",
          b.round === 1 &&
            !v.spentAction &&
            !v.spentBonus &&
            !s.attacked &&
            Number(v.classSpent) > 0,
          () => "狂暴次数已回满。",
          2,
        );
      if (s.rage)
        add("calm", "停止狂暴", modern ? "free" : "spentBonus", "提前结束狂暴。", true, () => {
          set(t, { rage: 0 });
          return "狂暴结束。";
        });
      else
        add(
          "rage",
          "狂暴",
          "spentBonus",
          `不得穿重甲。终止专注、禁止施法；力量攻击伤害 +${rageDamage(level)}，物理武器伤害减半。持续条件由主持核对。`,
          armorWeight(v) !== "heavy",
          () => {
            if (v.concentration) t.patch(card, { concentration: "" });
            if (b.effects)
              b.effects = b.effects.filter((e) => e.caster !== actor.id || !e.concentration);
            set(t, { rage: modern ? 100 : 10 });
            return `进入狂暴，最长 ${modern ? 100 : 10} 轮。`;
          },
          !modern && level === 20 ? 0 : 1,
        );
      break;
    }
    case "bard": {
      const die = inspirationDie(level);
      allies(60, (f, i) => {
        if (f.id === actor.id || !active(f)) return;
        add(
          `inspire_${i}`,
          `吟游激励 → ${f.name}`,
          "spentBonus",
          `60 尺内友军的下一次武器攻击命中 +1d${die}，不能叠加。`,
          !state(t, f).inspiration,
          () => {
            set(t, { inspiration: die, inspiredUntil: b.round + (modern ? 600 : 100) }, f);
            return `获得 d${die} 激励。`;
          },
          1,
        );
      });
      break;
    }
    case "paladin": {
      allies(5, (f, i, sheet) => {
        const missing = Number(sheet.values.damage);
        for (const n of [1, 5]) {
          add(
            `lay_${i}_${n}`,
            `圣疗 ${n} 点 → ${f.name}`,
            modern ? "spentBonus" : "spentAction",
            `触及 5 尺，需至少损失 ${n} 点生命。`,
            missing >= n,
            () => `恢复 ${heal(t, sheet, n)} 点生命。`,
            1,
            n,
          );
        }
      });
      if (subclass(v, "devotion", b.edition))
        add(
          "sacred",
          "神圣武器",
          modern ? "free" : "spentAction",
          "武器命中加魅力调整值（至少 1），新版随攻击动作启动。",
          !s.sacred && v.mainWeapon !== "unarmed" && (!modern || canAttack(t)),
          () => {
            set(t, { sacred: modern ? 100 : 10 });
            return `武器命中 +${Math.max(1, mod(v, "cha"))}。`;
          },
          2,
        );
      break;
    }
    case "monk": {
      add(
        "dodge",
        "坚强防御",
        "spentBonus",
        "闪避至下回合开始，受攻击有劣势、敏捷豁免有优势。",
        !s.dodge && actor.speed > 0,
        () => {
          set(t, { dodge: true });
          if (modern && level >= 10)
            return temporary(t, roll(`2d${martialDie(v, b.edition)}`, "强化专注"));
          return "进入闪避。";
        },
        1,
      );
      if (modern)
        add(
          "metabolism",
          "超凡代谢",
          "free",
          "先攻时回满专注点，并治疗武艺骰加武僧等级。仅限首轮首次行动前。",
          b.round === 1 &&
            !v.spentAction &&
            !v.spentBonus &&
            !s.attacked &&
            (wounded || Number(v.classSpent) > 0),
          () =>
            `专注点回满，恢复 ${heal(t, card, roll(`1d${martialDie(v, b.edition)}`, "超凡代谢") + level)} 点生命。`,
          2,
        );
      break;
    }
    case "cleric": {
      if (modern) {
        const n = 1 + Number(level >= 7) + Number(level >= 13) + Number(level >= 18);
        allies(30, (f, i, sheet) =>
          add(
            `spark_${i}`,
            `神圣火花 → ${f.name}`,
            "spentAction",
            `30 尺内治疗 ${n}d8 加感知调整值。`,
            Number(sheet.values.damage) > 0,
            () => `恢复 ${heal(t, sheet, roll(`${n}d8`, "神圣火花") + mod(v, "wis"))} 点生命。`,
            1,
          ),
        );
      }
      if (subclass(v, "life", b.edition))
        allies(30, (f, i, sheet) => {
          const h = health(sheet.values, b.edition);
          const n = Math.min(5 * level, Math.floor(h.hpMax / 2) - h.hp);
          add(
            `preserve_${i}`,
            `维持生命 → ${f.name}`,
            "spentAction",
            "对 30 尺内一名重伤友军使用，至多恢复至一半生命；手动分配请改由主持裁定。",
            n > 0,
            () => `恢复 ${heal(t, sheet, n)} 点生命。`,
            1,
          );
        });
      break;
    }
    case "druid": {
      const moon = !!subclass(v, "moon", b.edition);
      const n = moon ? 3 * level : level;
      add(
        "shape",
        "荒野形态",
        modern || moon ? "spentBonus" : "spentAction",
        modern
          ? `获得 ${n} 点临时生命；兽形数据由主持接管。`
          : "消耗变形次数，兽形生命与数据由主持接管。",
        true,
        () => (modern ? temporary(t, n) : "变形，兽形数据由主持接管。"),
        !modern && level === 20 ? 0 : 1,
      );
      if (modern)
        add(
          "resurgence",
          "野性复苏",
          "free",
          "消耗 1 次荒野形态，恢复 1 个已用一环法术位。",
          Number(v.slotUsed1) > 0 && Number(v.classSpent ?? 0) < (pools[0]?.max ?? 0),
          () => {
            t.patch(card, {
              ...spendClass(v, b.edition, "classSpent", 1).patch,
              slotUsed1: Number(v.slotUsed1) - 1,
            });
            return "恢复一环法术位 1 个。";
          },
          2,
        );
      break;
    }
    case "ranger": {
      if (!modern) break;
      add(
        "tireless",
        "不知疲倦",
        "spentAction",
        "获得 1d8 加感知调整值的临时生命，至少 1 点。",
        true,
        () => temporary(t, Math.max(1, roll("1d8", "不知疲倦") + mod(v, "wis"))),
        2,
      );
      add(
        "veil",
        "自然面纱",
        "spentBonus",
        "至下回合开始，武器攻击有优势、受武器攻击有劣势；实际隐匿由主持裁定。",
        !s.veil,
        () => {
          set(t, { veil: true });
          return "获得攻防优势。";
        },
        3,
      );
      break;
    }
    case "sorcerer": {
      if (modern)
        add(
          "innate",
          "天生术法",
          "spentBonus",
          "持续 10 轮，术士法术攻击有优势、法术豁免 DC +1。",
          !s.innate,
          () => {
            set(t, { innate: 10 });
            return "天生术法生效。";
          },
          2,
        );
      const prices = [2, 3, 5, 6, 7];
      prices.forEach((price, i) => {
        if (level < Math.max(2, 2 * i + 1)) return;
        const key = `slotUsed${i + 1}`;
        add(
          `font_${i + 1}`,
          `术法源泉 · ${i + 1} 环`,
          "spentBonus",
          `用术法点补回 1 个已用的 ${i + 1} 环法术位。`,
          Number(v[key]) > 0,
          () => {
            t.patch(card, { [key]: Number(v[key]) - 1 });
            return `恢复 ${i + 1} 环法术位 1 个。`;
          },
          1,
          price,
        );
      });
      break;
    }
    case "artificer": {
      const n = mod(v, "int");
      allies(30, (f, i) =>
        add(
          `flash_${i}`,
          `灵光一闪 → ${f.name}`,
          "spentReaction",
          `预留给 30 尺内目标的下一次自动豁免 +${n}，至其下回合开始。`,
          n > 0 && !state(t, f).flash,
          () => {
            set(t, { flash: n }, f);
            return `下一次自动豁免 +${n}。`;
          },
          4,
        ),
      );
      break;
    }
  }
  classActions(t, {
    add,
    allies,
    heal,
    temporary,
    roll,
    flags: s,
    set: (patch) => set(t, patch),
    school: (key) => subclass(v, key, b.edition),
    attackCount: attacks(v, b.edition),
    inspirationDie: inspirationDie(level),
  });
  // Manual rows cover secondary class resources, feats and table-specific rules.
  // Do not echo the private effect text into the public battle log.
  const features = rows(v, "features");
  features.forEach((row, i) => {
    const pool = row.pool as { current: number; max: number } | undefined;
    const name = String(row.name ?? "").trim();
    if (!name || !pool || !Number.isSafeInteger(pool.max) || pool.max <= 0) return;
    add(
      `feature_${i}`,
      name,
      "free",
      `登记次数 ${pool.current}/${pool.max}，消耗 1 次，效果和动作由主持裁定。`,
      Number.isSafeInteger(pool.current) && pool.current > 0 && pool.current <= pool.max,
      () => {
        t.patch(card, {
          features: features.map((x, j) =>
            j === i ? { ...row, pool: { ...pool, current: pool.current - 1 } } : x,
          ),
        });
        return "已登记一次，效果由主持裁定。";
      },
    );
  });
  return result;
}

export function talentOptions(t: Turn): TalentOption[] {
  return moves(t).map(({ id, name, description, available }) => ({
    id,
    name,
    description,
    available,
  }));
}
export function useTalent(t: Turn, id: string): void {
  const move = moves(t).find((m) => m.id === id);
  if (!move || !move.available || !t.visible.has(t.actor.id))
    fail("特性不可用，请核对职业、资源、动作、生命和目标距离。");
  move.run();
}

export function passives(t: Turn): string[] {
  const {
    b,
    card: { values: v },
  } = t;
  const s = state(t);
  const list: string[] = [];
  const n = attacks(v, b.edition);
  if (n > 1 || s.opening)
    list.push(`每个攻击动作 ${n} 击 · 当前剩余 ${v.spentAction ? remaining(t) : n} 击`);
  if (unarmedLeft(t)) list.push(`附赠徒手打击 · 剩余 ${unarmedLeft(t)} 击，优先结算`);
  const foe = vowTarget(t, s.vow);
  if (s.vow && foe && vowAdvantage(t, foe))
    list.push(`仇敌誓言 · 对 ${foe.name} 的主手攻击和法术攻击有优势，余 ${s.vow.turns} 轮`);
  const champion = subclass(v, "champion", b.edition);
  if (champion)
    list.push(
      `勇士 · 武器重击 ${champion >= 15 ? 18 : 19}–20${champion >= 18 ? " · 半血时回合开始自疗" : ""}`,
    );
  const rogue = classLevel(v, "rogue");
  if (rogue)
    list.push(
      `偷袭 ${Math.ceil(rogue / 2)}d6 · ${s.sneak ? "本回合已用" : "灵巧或远程武器有优势，或友军贴近且无劣势"}`,
    );
  if (subclass(v, "assassin", b.edition)) list.push("刺客 · 首轮对未行动的目标有优势");
  if (rogue >= 7 || classLevel(v, "monk") >= 7)
    list.push("闪避 · 敏捷豁免减半类伤害成功免伤，失败减半");
  if (classLevel(v, "barbarian") >= 2) list.push("危险感知 · 敏捷豁免优势");
  if (s.rage) list.push(`狂暴 · 最多 ${s.rage} 轮 · 物理武器抗性，无法施法`);
  if (s.reckless) list.push("鲁莽攻击 · 攻守双方优势");
  if (s.dodge) list.push("坚强防御 · 闪避中");
  if (s.veil) list.push("自然面纱 · 攻防优势");
  if (s.aim) list.push("稳固瞄准 · 下次武器攻击优势");
  if (s.inspiration) list.push(`吟游激励 · 下次武器攻击命中 +1d${s.inspiration}`);
  if (s.flash) list.push(`灵光一闪 · 下次豁免 +${s.flash}`);
  if (s.sacred) list.push(`神圣武器 · 余 ${s.sacred} 轮`);
  if (s.innate) list.push(`天生术法 · 余 ${s.innate} 轮`);
  if (s.surge && b.edition === "2024") list.push("动作如潮 · 额外动作不可用于施法");
  const paladin = classLevel(v, "paladin");
  if (paladin >= 6)
    list.push(`守护灵光 · ${paladin >= 18 ? 30 : 10} 尺友军豁免 +${Math.max(1, mod(v, "cha"))}`);
  if (paladin >= 11) list.push("近战命中 · 额外 1d8 光耀伤害");
  if (subclass(v, "life", b.edition)) list.push("生命领域 · 有环治疗法术额外恢复 2 加环数");
  if (subclass(v, "fiend", b.edition)) list.push("黑暗赐福 · 击倒敌人获得临时生命");
  if (subclass(v, "necromancer", b.edition))
    list.push("冷酷收割 · 有环法术击杀恢复生命，每回合一次");
  if (subclass(v, "evoker", b.edition) >= 10) list.push("强化塑能 · 常见塑能法术伤害加智力调整值");
  if (subclass(v, "hunter", b.edition))
    list.push("猎人 · 登记「巨像屠夫」可对受伤目标额外造成 1d8 伤害，每回合一次");
  if (subclass(v, "berserker", b.edition) && b.edition === "2024")
    list.push("狂战士 · 狂暴中鲁莽攻击首次命中追加狂热伤害");
  return list;
}
