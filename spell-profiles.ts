import type { Edition, Values } from "./core.js";

export const spellName = (s: string) => s.toLowerCase().replace(/[\s'’]/g, "");

// The SDK permits 20 columns, all already in use. Extend the existing side
// choice with fixed pairs rather than changing the row or accepting raw text.
export const areaSides = (
  [
    ["Cone", "cone", "锥形"],
    ["Line", "line", "直线（宽 5 尺）"],
    ["Cube", "cube", "立方"],
  ] as const
).flatMap(([suffix, shape, label]) =>
  (
    [
      ["any", "不分敌我"],
      ["enemy", "敌方"],
      ["ally", "友方"],
    ] as const
  ).map(([side, who]) => ({
    value: side + suffix,
    label: `${who} · ${label}`,
    side,
    shape,
  })),
);

// A renamed homebrew roll isn't permission to add a second, built-in effect.
// Geometry, duration, timing and allegiance remain editable sheet overrides.
export function matchesProfile(row: Values, data: Values) {
  return (
    row.effect === data.effect &&
    (row.target ?? "none") === (data.target ?? "none") &&
    !!row.concentration === !!data.concentration &&
    !!row.addMod === !!data.addMod &&
    (!data.dice || row.sides === data.sides) &&
    ["dice", "growth", "flat"].every((key) => (row[key] ?? 0) === (data[key] ?? 0))
  );
}

export function falseLifeGrowth(row: Values, edition: Edition, rank: number) {
  const name = spellName(String(row.name ?? ""));
  if (row.level !== 1 || (name !== "虚假生命" && name !== "falselife")) return 0;
  return matchesProfile(row, spellProfiles(edition).falseLife) ? 5 * (rank - 1) : 0;
}

// Only sheet columns belong here. The encounter engine recognises these rows
// by name and base rank, never by parsing notes or player-supplied rules.
export function spellProfiles(edition: Edition) {
  const modern = edition === "2024";
  return {
    bane: {
      name: "灾祸术",
      level: 1,
      range: 30,
      side: "enemy",
      target: "cha",
      effect: "other",
      concentration: true,
      rounds: 10,
      notes: "首选及射程内最近敌方，共 3 人，升环每环 +1；豁免失败后攻击与豁免减 1d4",
    },
    shieldOfFaith: {
      name: "虔诚护盾",
      level: 1,
      range: 60,
      timing: "bonus",
      side: "ally",
      effect: "other",
      concentration: true,
      rounds: 100,
      notes: "AC +2，不与其他虔诚护盾叠加",
    },
    holdMonster: {
      name: "怪物定身术",
      level: 5,
      range: 90,
      side: "enemy",
      target: "wis",
      effect: "other",
      concentration: true,
      rounds: 10,
      notes: `单体麻痹，目标回合结束重作豁免；${modern ? "" : "不死生物无效，"}免疫与升环额外目标由主持裁定`,
    },
    beaconOfHope: {
      name: "希望信标",
      level: 3,
      range: 0,
      radius: 30,
      side: "ally",
      effect: "other",
      concentration: true,
      rounds: 10,
      notes:
        "以自身为中心选定友方，感知豁免优势、遭遇法术治疗取最大；死亡豁免优势及其他治疗由主持裁定",
    },
    falseLife: {
      name: "虚假生命",
      level: 1,
      range: 0,
      side: "self",
      effect: "other",
      dice: modern ? 2 : 1,
      sides: "4",
      flat: 4,
      notes: `临时生命与原值取高，升环每环 +5${modern ? "" : "；1 小时到期由主持核对移除"}`,
    },
    massHealingWord: {
      name: "群体治愈真言",
      level: 3,
      range: 60,
      timing: "bonus",
      side: "ally",
      effect: "heal",
      dice: modern ? 2 : 1,
      sides: "4",
      growth: 1,
      addMod: true,
      notes: `首选及射程内最近友方，共 6 人${modern ? "" : "；构装体和不死生物无效，由主持核对"}`,
    },
    burningHands: {
      name: "燃烧之手",
      level: 1,
      range: 15,
      radius: 15,
      side: "anyCone",
      effect: "half",
      target: "dex",
      dice: 3,
      sides: "6",
      growth: 1,
      notes: "火焰；可燃物由主持裁定",
    },
    lightningBolt: {
      name: "闪电束",
      level: 3,
      range: 100,
      radius: 100,
      side: "anyLine",
      effect: "half",
      target: "dex",
      dice: 8,
      sides: "6",
      growth: 1,
      notes: "闪电；可燃物由主持裁定",
    },
    shatter: {
      name: "粉碎音波",
      level: 2,
      range: 60,
      radius: 10,
      side: "any",
      effect: "half",
      target: "con",
      dice: 3,
      sides: "8",
      growth: 1,
      notes: `雷鸣；${modern ? "构装体" : "无机物组成的生物"}豁免劣势及物件伤害由主持裁定`,
    },
  };
}
