import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
import { offlineClasses } from "../card-careers.js";

const core = (name) => tsImport(`../upstream/src/core/${name}.ts`, import.meta.url);
const { newCharacter, selectionAllowed } = await core("model");
const { validateCharacter } = await core("validation");
const { evaluate } = await core("engine");
const { syncAutoResources } = await core("resources");
const { casterProfiles } = await core("spellcastingRules");

function character(entry, level) {
  const card = newCharacter(entry.edition);
  card.profile.enabledSources.push("AGENCYOS");
  card.selections.push({ id: "main", entry, level, quantity: 1, equipped: false });
  return validateCharacter(card);
}

test("offline identities are stable, edition-specific and never claim a publisher source", () => {
  const all = [...offlineClasses("2014"), ...offlineClasses("2024")];
  assert.equal(new Set(all.map((e) => e.id)).size, 26);
  for (const entry of all) {
    assert.equal(entry.kind, "class");
    assert.equal(entry.source, "AGENCYOS");
    assert.equal(entry.packId, "agencyos");
    assert.equal(entry.raw.source, entry.source);
    assert.equal(entry.raw.ENG_name, entry.english);
    assert.equal(entry.raw.edition, entry.edition === "2014" ? "classic" : "one");
    assert.match(entry.name, /^\p{Script=Han}+$/u);
    assert.deepEqual(entry.entries, []);
    const card = newCharacter(entry.edition);
    assert.equal(selectionAllowed(card, entry), false);
    card.profile.enabledSources.push("AGENCYOS");
    assert.equal(selectionAllowed(card, entry), true);
    card.edition = card.edition === "2014" ? "2024" : "2014";
    assert.equal(selectionAllowed(card, entry), false);
  }
  assert.throws(() => offlineClasses("both"), RangeError);
});

test("changing a selection's snapshot cannot change another character's catalogue", () => {
  const original = offlineClasses("2014");
  const copy = offlineClasses("2014");
  copy[0].raw.proficiency.pop();
  copy[0].raw.hd.faces = 1;
  copy[0].entries.push("临时备注");
  assert.deepEqual(offlineClasses("2014"), original);
});

for (const edition of ["2014", "2024"]) {
  const entries = offlineClasses(edition);
  const find = (name) => entries.find((entry) => entry.english === name);

  test(`${edition}: all 13 platform classes survive editor validation and evaluation`, () => {
    const names =
      "Artificer Barbarian Bard Cleric Druid Fighter Monk Paladin Ranger Rogue Sorcerer Warlock Wizard";
    assert.equal(
      entries
        .map((e) => e.english)
        .sort()
        .join(" "),
      names,
    );
    for (const entry of entries) {
      const card = character(entry, 1);
      const stats = evaluate(card);
      assert.equal(stats.hitDice, `1d${entry.raw.hd.faces}`);
      assert.equal(stats.maxHp, entry.raw.hd.faces);
      const saves = Object.keys(stats.saves).filter((ability) => stats.saves[ability].proficient);
      assert.equal(saves.length, 2);
      assert.deepEqual(saves, entry.raw.proficiency);
    }
    assert.equal(find("Barbarian").raw.hd.faces, 12);
    assert.deepEqual(find("Artificer").raw.proficiency, ["con", "int"]);
    assert.equal(find("Wizard").raw.spellcastingAbility, "int");
    assert.equal(find("Ranger").raw.spellcastingAbility, "wis");
    assert.equal(find("Warlock").raw.spellcastingAbility, "cha");
  });

  test(`${edition}: spell slots use the editor's full, half, artificer and pact pools`, () => {
    function slots(name, level) {
      const card = character(find(name), level);
      syncAutoResources(card);
      return Object.fromEntries(
        Object.entries(card.runtime.resources)
          .filter(([key]) => key.includes("-slot:"))
          .map(([key, pool]) => [key, pool.max]),
      );
    }
    const first = { "spell-slot:1": 2 };
    assert.deepEqual(slots("Fighter", 20), {});
    assert.deepEqual(slots("Wizard", 3), { "spell-slot:1": 4, "spell-slot:2": 2 });
    assert.deepEqual(slots("Warlock", 3), { "pact-slot:2": 2 });
    assert.deepEqual(slots("Artificer", 1), first);
    for (const name of ["Paladin", "Ranger"]) {
      const [profile] = casterProfiles(character(find(name), 1));
      assert.equal(profile.maxLevel, edition === "2014" ? 0 : 1);
      assert.deepEqual(slots(name, 1), edition === "2014" ? {} : first);
      assert.deepEqual(slots(name, 2), first);
      assert.deepEqual(slots(name, 5), { "spell-slot:1": 4, "spell-slot:2": 2 });
    }
  });
}
