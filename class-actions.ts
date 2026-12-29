import type { ModuleSheet } from "@agencyos/module-sdk";
import type { Fighter } from "./battle.js";
import { classLevel, martialDie, resources } from "./classes.js";
import { mod, rows, signed } from "./core.js";
import { armorWeight } from "./gear.js";
import { pools } from "./magic.js";
import type { Turn } from "./turn.js";
import { health } from "./vitality.js";

export type ClassFlags = {
  unarmed?: number;
  unarmedAction?: boolean;
  wildRecovered?: boolean;
  opening?: boolean;
  vow?: { target: string; entry: number; turns: number };
  attacked?: boolean;
  extra?: number;
  innate?: number;
};

// A card that withdrew and returned as a reinforcement is not the original foe.
export function vowTarget(t: Turn, vow: ClassFlags["vow"]) {
  if (!vow || vow.turns <= 0) return;
  return t.b.fighters.find((f) => f.id === vow.target && (f.firstRound ?? 1) === vow.entry);
}

// Only ordinary slots are offered. A pact slot, an item or a free cast cannot
// be substituted, and the maximum comes from the same table as spellcasting.
function convertSlots(t: Turn, { add, flags, set }: Menu, level: number) {
  const { card, b } = t;
  const v = card.values;
  const modern = b.edition === "2024";
  const sorcery = v.classId === "sorcerer" && level >= 2;
  const wild = modern && v.classId === "druid" && level >= 5;
  const font = modern && v.classId === "bard" && level >= 5;
  if (!sorcery && !wild && !font) return;
  const pool = resources(v, b.edition).find((p) => p.key === "classSpent");
  if (
    !pool ||
    !Number.isSafeInteger(v.classSpent) ||
    !Number.isSafeInteger(pool.max) ||
    pool.spent < 1 ||
    pool.spent > pool.max ||
    (wild && (pool.spent !== pool.max || flags.wildRecovered))
  )
    return;
  const { standard } = pools(v, b.edition);
  if (!standard) return;
  const name = sorcery ? "法术位转术法点" : wild ? "野性复苏 · 换荒野形态" : "激励之泉";
  Array.from(standard, Number).forEach((max, i) => {
    const rank = i + 1;
    const key = `slotUsed${rank}`;
    const spent = v[key] ?? 0;
    const gain = sorcery ? rank : 1;
    if (gain > pool.spent) return;
    add(
      `convert_${rank}`,
      `${name} · ${rank} 环`,
      modern ? "free" : "spentBonus",
      `消耗 1 个普通 ${rank} 环法术位，恢复 ${gain} ${sorcery ? "点" : "次"}${pool.name}。${wild ? "耗尽时每回合限一次。" : ""}`,
      typeof spent === "number" && Number.isSafeInteger(spent) && spent >= 0 && spent < max,
      () => {
        t.patch(card, { [key]: Number(spent) + 1, classSpent: pool.spent - gain });
        if (wild) set({ wildRecovered: true });
        return `消耗 ${rank} 环法术位，${pool.name}恢复 ${gain}。`;
      },
    );
  });
}

export type Cost = "spentAction" | "spentBonus" | "spentReaction" | "free";

// All actions use the ordinary server-side menu builder, including its check of
// the primary class counter, timing, and price when the command is executed.
type Menu = {
  add: (
    id: string,
    name: string,
    cost: Cost,
    description: string,
    enabled: boolean,
    effect: () => string,
    slot?: number,
    amount?: number,
  ) => void;
  allies: (range: number, each: (f: Fighter, index: number, sheet: ModuleSheet) => void) => void;
  heal: (t: Turn, sheet: ModuleSheet, amount: number) => number;
  temporary: (t: Turn, amount: number, sheet: ModuleSheet) => string;
  roll: (dice: string, name: string) => number;
  flags: ClassFlags;
  set: (patch: ClassFlags) => void;
  school: (key: "mercy" | "glamour" | "vengeance") => number;
  attackCount: number;
  inspirationDie: number;
};

export function classActions(t: Turn, menu: Menu) {
  const { actor, card, b } = t;
  const v = card.values;
  const level = classLevel(v);
  const modern = b.edition === "2024";
  const { add, allies, flags, set, school, roll } = menu;
  if (actor.id !== card.id || !Number.isInteger(level) || level < 1 || level > 20) return;
  convertSlots(t, menu, level);

  if (v.classId === "monk") {
    const unarmed = v.mainWeapon === "unarmed" && !flags.unarmed;
    const finished = !!(flags.attacked && v.spentAction && !flags.extra);
    add(
      "martial",
      "武艺 · 徒手打击",
      "spentBonus",
      `主手须为徒手，无甲无盾。${modern ? "" : "先完成含徒手打击的攻击动作。"}再点主手攻击一次。`,
      unarmed &&
        armorWeight(v) === "none" &&
        !v.shield &&
        (modern || (finished && !!flags.unarmedAction)),
      () => {
        set({ unarmed: 1 });
        return "本回合获得一次附赠徒手打击。";
      },
    );
    const count = modern && level >= 10 ? 3 : 2;
    add(
      "flurry",
      "疾风连击",
      "spentBonus",
      `主手须为徒手。${modern ? "" : "先完成攻击动作。"}再点主手攻击 ${count} 次，每击可另选目标。`,
      unarmed && (modern || finished),
      () => {
        set({ unarmed: count });
        return `本回合获得 ${count} 次附赠徒手打击。`;
      },
      1,
    );
    if (school("mercy")) {
      const die = martialDie(v, b.edition);
      const wis = mod(v, "wis");
      allies(5, (f, i, sheet) => {
        const h = health(sheet.values, b.edition);
        if (h.dead) return;
        add(
          `mercy_${i}`,
          `医治之手 → ${f.name}`,
          "spentAction",
          `触及 5 尺，恢复 1d${die}${signed(wis)} 点生命；额外解除状态由主持裁定。`,
          h.hp < h.hpMax && Number.isInteger(wis),
          () => `恢复 ${menu.heal(t, sheet, roll(`1d${die}`, "医治之手") + wis)} 点生命。`,
          1,
        );
      });
    }
  }

  if (school("glamour")) {
    const die = menu.inspirationDie;
    const fixed = 5 + 3 * ((die - 6) / 2);
    allies(60, (f, i, sheet) => {
      if (f.id === actor.id || f.disabled || f.hp <= 0) return;
      const canSee = !rows(sheet.values, "conditions").some((row) => row.kind === "blinded");
      add(
        `mantle_${i}`,
        `激励披风 → ${f.name}`,
        "spentBonus",
        `60 尺内一名能看见你的友军获得 ${modern ? `1d${die} 的两倍` : fixed} 点临时生命，不叠加；多人和反应移动由主持裁定。`,
        canSee && Number(sheet.values.tempHp ?? 0) < (modern ? 2 * die : fixed),
        () => {
          const hp = modern ? 2 * roll(`1d${die}`, "激励披风") : fixed;
          return `${menu.temporary(t, hp, sheet)}。`;
        },
        1,
      );
    });
  }

  if (school("vengeance")) {
    const range = modern ? 30 : 10;
    const vow = flags.vow;
    const former = vowTarget(t, vow);
    const transfer =
      modern && former && t.visible.has(former.id) && (former.dead || former.hp <= 0);
    const canSee = !rows(v, "conditions").some((row) => row.kind === "blinded");
    b.fighters.forEach((f, i) => {
      if (
        f.dead ||
        f.hp <= 0 ||
        f.faction === actor.faction ||
        !t.visible.has(f.id) ||
        !t.cards.has(f.id)
      )
        return;
      if (5 * Math.max(Math.abs(f.x - actor.x), Math.abs(f.y - actor.y)) > range) return;
      const target = { target: f.id, entry: f.firstRound ?? 1 };
      if (transfer && vow) {
        add(
          `transfer_${i}`,
          `转移仇敌誓言 → ${f.name}`,
          "free",
          `原目标已倒地，改为 30 尺内另一名敌手。沿用剩余 ${vow.turns} 轮，不增加攻击次数。`,
          canSee,
          () => {
            set({ vow: { ...target, turns: vow.turns } });
            return `誓言转移，剩余 ${vow.turns} 轮。`;
          },
        );
        return;
      }
      add(
        `vow_${i}`,
        `仇敌誓言 → ${f.name}`,
        modern ? "spentAction" : "spentBonus",
        `${modern ? "开始攻击动作，随后点主手攻击。" : ""}${range} 尺内指定一名敌手，10 轮内对其主手攻击和法术攻击有优势。`,
        !former && canSee,
        () => {
          set({
            vow: { ...target, turns: 10 },
            ...(modern ? { opening: true, extra: menu.attackCount } : {}),
          });
          return "接下来 10 轮对指定敌手的主手攻击和法术攻击有优势。";
        },
        2,
      );
    });
  }

  if (v.classId === "sorcerer" && modern && level >= 7)
    add(
      "incarnate",
      "术法化身",
      "spentBonus",
      "天生术法次数耗尽时，改用 2 术法点激活 10 轮，术士法术攻击有优势、豁免 DC +1。",
      !flags.innate && v.secondarySpent === 2,
      () => {
        set({ innate: 10 });
        return "天生术法生效。";
      },
      1,
      2,
    );
}
