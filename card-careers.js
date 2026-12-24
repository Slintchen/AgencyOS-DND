// Module-owned snapshots, not publisher entries. The English keys round-trip
// through projectCard; the Chinese labels match the table's class selector.
/** @typedef {import("./upstream/src/core/characterSchema").Ability} Ability */
/** @type {[string, string, number, Ability, Ability, ("artificer" | "1/2" | "full" | "pact")?, Ability?][]} */
const careers = [
  ["Artificer", "奇械师", 8, "con", "int", "artificer", "int"],
  ["Barbarian", "野蛮人", 12, "str", "con"],
  ["Bard", "吟游诗人", 8, "dex", "cha", "full", "cha"],
  ["Cleric", "牧师", 8, "wis", "cha", "full", "wis"],
  ["Druid", "德鲁伊", 8, "int", "wis", "full", "wis"],
  ["Fighter", "战士", 10, "str", "con"],
  ["Monk", "武僧", 8, "str", "dex"],
  ["Paladin", "圣武士", 10, "wis", "cha", "1/2", "cha"],
  ["Ranger", "游侠", 10, "str", "dex", "1/2", "wis"],
  ["Rogue", "游荡者", 8, "dex", "int"],
  ["Sorcerer", "术士", 6, "con", "cha", "full", "cha"],
  ["Warlock", "邪术师", 8, "wis", "cha", "pact", "cha"],
  ["Wizard", "法师", 6, "int", "wis", "full", "int"],
];

/**
 * @param {"2014" | "2024"} edition
 * @returns {import("./upstream/src/core/characterSchema").Entry[]}
 */
export function offlineClasses(edition) {
  if (edition !== "2014" && edition !== "2024") throw new RangeError("请选择 2014 或 2024 规则。");
  return careers.map(
    ([english, name, faces, first, second, casterProgression, spellcastingAbility]) => {
      /** @type {import("./upstream/src/core/characterSchema").Raw} */
      const raw = {
        name,
        ENG_name: english,
        source: "AGENCYOS",
        edition: edition === "2014" ? "classic" : "one",
        hd: { number: 1, faces },
        proficiency: [first, second],
      };
      // Do not advertise spell choices without a matching source catalogue.
      if (casterProgression) {
        raw.casterProgression = casterProgression;
        raw.spellcastingAbility = spellcastingAbility;
        // The editor's default half-caster arithmetic starts at level one.
        // Override only that row for classic paladins and rangers.
        if (edition === "2014" && casterProgression === "1/2") {
          raw.classTableGroups = [{ rowsSpellProgression: [[]] }];
        }
      }
      return {
        id: `agencyos:class-${edition}-${english.toLowerCase()}`,
        kind: "class",
        name,
        english,
        source: raw.source,
        edition,
        packId: "agencyos",
        revision: "1",
        entries: [],
        raw,
      };
    },
  );
}
