// No SDK/server imports in the standalone editor. This is an explicit subset of
// the two editions' editable, public fields; the host checks its live template too.
import { ABILITIES } from "../upstream/src/core/model.ts";
import { featureOwner } from "../upstream/src/core/featureOwnership.ts";

export const coins = ["cp", "sp", "ep", "gp", "pp"];
const spent = ["classSpent", "secondarySpent", "thirdSpent", "fourthSpent"];
// These official, main-class resources already have a counter on the sheet.
// Do not create a second spendable pool for them under custom features.
const classPools = new Map([
  ["fighter", ["second wind", "action surge", "indomitable"]],
  ["barbarian", ["rage"]],
  ["cleric", ["channel divinity"]],
  ["paladin", ["lay on hands", "channel divinity"]],
  ["bard", ["bardic inspiration"]],
  ["druid", ["wild shape"]],
  ["sorcerer", ["font of magic", "innate sorcery"]],
  ["monk", ["ki"]],
]);
export function classCounter(card, pool) {
  if (!pool.featureGrant) return;
  const feature = card.selections.find(
    (row) => row.id === pool.featureGrant.ownerId,
  );
  if (
    feature?.entry.kind !== "feature" ||
    feature.entry.packId !== "kiwee" ||
    feature.entry.source !== (card.edition === "2024" ? "XPHB" : "PHB")
  )
    return;
  const main = card.selections.find((row) => row.entry.kind === "class");
  if (!main || featureOwner(card, feature) !== main) return;
  const key = main.entry.english.toLowerCase();
  const name = feature.entry.english.toLowerCase();
  if (card.edition === "2024") {
    if (key === "monk" && name === "monk's focus") return spent[0];
    if (key === "ranger" && name === "favored enemy") return spent[0];
    if (key === "paladin" && name === "faithful steed") return spent[3];
    if (key === "druid" && name === "wild resurgence") return spent[1];
  }
  const index = classPools.get(key)?.indexOf(name);
  if (index >= 0) return spent[index];
}
export const sizes = {
  T: "tiny",
  S: "small",
  M: "medium",
  L: "large",
  H: "huge",
  G: "gargantuan",
};
export const armor = {
  padded: ["布甲", "LA", 11, 8],
  leather: ["皮甲", "LA", 11, 10],
  studded: ["镶钉皮甲", "LA", 12, 13],
  hide: ["兽皮甲", "MA", 12, 12],
  chainShirt: ["链甲衫", "MA", 13, 20],
  scale: ["鳞甲", "MA", 14, 45],
  breastplate: ["胸甲", "MA", 14, 20],
  halfPlate: ["半身板甲", "MA", 15, 40],
  ring: ["环甲", "HA", 14, 40],
  chainMail: ["链甲", "HA", 16, 55],
  splint: ["条板甲", "HA", 17, 60],
  plate: ["全身板甲", "HA", 18, 65],
};
export function catalog(edition) {
  const legacy = edition === "2014";
  return {
    species: {
      human: "人类",
      dragonborn: "龙裔",
      highElf: "高等精灵",
      tiefling: "提夫林",
      custom: "自定物种",
      ...(legacy
        ? {
            dwarf: "丘陵矮人",
            gnome: "岩石侏儒",
            halfling: "轻足半身人",
            halfElf: "半精灵",
            halfOrc: "半兽人",
          }
        : {
            dwarf: "矮人",
            gnome: "侏儒",
            halfling: "半身人",
            goliath: "歌利亚",
            orc: "兽人",
            drow: "卓尔",
            woodElf: "木精灵",
          }),
    },
    background: {
      acolyte: "侍僧",
      custom: "自定背景",
      ...(!legacy && { soldier: "士兵", criminal: "罪犯", sage: "学者" }),
    },
    weapons: {
      longsword: "长剑",
      club: "木棒",
      dagger: "匕首",
      greatclub: "巨棒",
      handaxe: "手斧",
      javelin: "标枪",
      hammer: "轻锤",
      mace: "硬头锤",
      staff: "长棍",
      sickle: "镰刀",
      spear: "矛",
      dart: "飞镖",
      lightCrossbow: "轻弩",
      shortbow: "短弓",
      sling: "投石索",
      battleaxe: "战斧",
      flail: "连枷",
      glaive: "长柄刀",
      greataxe: "巨斧",
      greatsword: "巨剑",
      halberd: "戟",
      lance: "骑枪",
      maul: "巨锤",
      morningstar: "钉头棒",
      pike: "长枪",
      rapier: "刺剑",
      scimitar: "弯刀",
      shortsword: "短剑",
      trident: "三叉戟",
      warhammer: "战锤",
      warPick: "战镐",
      whip: "鞭",
      blowgun: "吹箭筒",
      handCrossbow: "手弩",
      heavyCrossbow: "重弩",
      longbow: "长弓",
      unarmed: "徒手打击",
      ...(legacy ? { net: "捕网" } : { musket: "火枪", pistol: "手枪" }),
    },
  };
}

const bool = (v) => typeof v === "boolean";
const text = (max) => (v) =>
  typeof v === "string" && v.length <= max && !/[\r\n]/.test(v);
export function walkingSpeed(edition, species) {
  if (edition === "2014")
    return ["dwarf", "gnome", "halfling"].includes(species) ? 25 : 30;
  return ["goliath", "woodElf"].includes(species) ? 35 : 30;
}
const choice =
  (...options) =>
  (v) =>
    options.includes(v);
const int = (min, max) => (v) =>
  Number.isSafeInteger(v) && v >= min && v <= max;
const lb = (v) => Number.isFinite(v) && v >= 0 && v <= 100000;
const casting = choice("auto", ...ABILITIES);
const plain = (v) =>
  !!v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype;
const fields = (keys, test) => Object.fromEntries(keys.map((k) => [k, test]));
const valid = (obj, rules) =>
  plain(obj) &&
  Object.keys(obj).every(
    (key) => Object.hasOwn(rules, key) && rules[key](obj[key]),
  );
const list = (max, rules) => (rows) =>
  Array.isArray(rows) &&
  rows.length <= max &&
  Array.from(rows).every(
    (row) =>
      valid(row, rules) &&
      (row.name?.trim() || (row.weapon && row.weapon !== "custom")),
  );
export function schema({ species, background, weapons }) {
  return {
    species: choice(...Object.keys(species)),
    background: choice(...Object.keys(background)),
    size: choice(...Object.values(sizes)),
    speedOverride: int(-1, 1000),
    toolTraining: text(200),
    languages: text(200),
    subclass: text(100),
    armor: choice("none", "custom", ...Object.keys(armor)),
    shield: bool,
    acBonus: int(-30, 50),
    mainWeapon: choice(...Object.keys(weapons)),
    mainMagic: int(-10, 10),
    ...fields(coins, int(0, 1e6)),
    ...fields(spent, int(0, 100)),
    hpAdjustment: int(-9999, 9999),
    damage: int(0, 99999),
    tempHp: int(0, 99999),
    deathSuccesses: int(0, 3),
    deathFailures: int(0, 3),
    inspiration: bool,
    hitDiceSpent: int(0, 20),
    initiativeAdjustment: int(-100, 100),
    passiveAdjustment: int(-100, 100),
    ...fields(
      ABILITIES.map((a) => `save_${a}`),
      choice("class", "trained", "none"),
    ),
    spellAbility: casting,
    spellAttackAdjustment: int(-20, 20),
    spellDCAdjustment: int(-20, 20),
    ...fields(
      Array.from({ length: 9 }, (_, i) => `slotUsed${i + 1}`),
      int(0, 4),
    ),
    pactUsed: int(0, 4),
    weapons: list(30, {
      weapon: choice("custom", ...Object.keys(weapons)),
      name: text(40),
      ability: casting,
      lb,
      dice: int(1, 50),
      die: int(2, 1000),
      damageType: text(20),
      hitBonus: int(-50, 50),
      damageBonus: int(-50, 50),
    }),
    inventory: list(100, {
      name: text(60),
      quantity: int(0, 1e6),
      lb,
      attuned: bool,
    }),
    spells: list(150, {
      name: text(60),
      level: int(0, 9),
      source: choice("class", "extra", "granted", "arcanum"),
      ability: casting,
      prepared: bool,
      ritual: bool,
      concentration: bool,
      target: choice("none", "attack", ...ABILITIES),
    }),
    features: list(60, {
      name: text(80),
      refresh: choice("short", "long", "manual", "one"),
      pool: (p) =>
        valid(p, { current: int(0, 999), max: int(0, 999) }) &&
        p.current <= p.max,
    }),
  };
}
export function validateSync(data, options) {
  if (!valid(data, schema(options)))
    throw Error("桌卡扩展资料无效，请核对字段、范围与规则版本。");
}
