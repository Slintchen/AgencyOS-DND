import assert from "node:assert/strict";
import test from "node:test";

// Load the editor as it runs, without pulling the upstream Vite project into
// the platform SDK's standalone typecheck.
const load = (path: string) => import(new URL(path, import.meta.url).href);
const { initialCatalog, openCard, projectCard } = await load("../card-seed.js");
const { newCharacter, SKILLS } = await load("../upstream/src/core/model.ts");
const { initializeAutomation } = await load(
  "../upstream/src/core/automation/state.ts",
);
const { startAllSources } = await load(
  "../upstream/src/core/sourceDefaults.ts",
);
const { evaluate, candidateReason } = await load(
  "../upstream/src/core/engine.ts",
);
const { readCharacter } = await load("../upstream/src/core/validation.ts");

function fixture(edition: string) {
  const catalog = initialCatalog(true, edition);
  const create = () => {
    const row = newCharacter(edition);
    initializeAutomation(row);
    return startAllSources(row, ["AGENCYOS", "TCE", "EFA", "WOW"]);
  };
  const before = create();
  before.notes = "private";
  const workspace = { activeId: before.id, characters: [before] };
  const card = {
    name: before.name,
    format: "agencyos-table-v1",
    edition,
    classes: ["fighter", "artificer"],
    classLevels: [3, 2],
    level: 5,
    abilities: { str: 1, dex: 30, con: 16, int: 15, wis: 10, cha: 14 },
    skills: Object.fromEntries(
      Object.keys(SKILLS).map((key, i) => [
        key,
        ["none", "trained", "expert"][i % 3],
      ]),
    ),
  };
  return { workspace, create, card, catalog };
}

for (const edition of ["2014", "2024"]) {
  test(`${edition}: all 13 offline classes are selectable and survive a full save and reload`, () => {
    const { workspace, create, card, catalog } = fixture(edition);
    assert.equal(catalog.length, 13);
    for (const entry of catalog) {
      assert.equal(candidateReason(create(), entry), undefined);
      const classes = [
        entry.english,
        entry.english === "Artificer" ? "Wizard" : "Artificer",
      ];
      const next = openCard(
        workspace,
        {
          card: { ...card, classes: classes.map((s) => s.toLowerCase()) },
          localId: "missing",
        },
        edition,
        create,
        catalog,
      );
      assert.notEqual(next.activeId, workspace.activeId);
      assert.equal(next.characters[0], workspace.characters[0]);
      const { character } = readCharacter(
        JSON.parse(JSON.stringify(next.characters[1])),
      );
      assert.equal(character.notes, "");
      assert.equal(character.profile.optional.multiclass, true);
      assert.deepEqual(projectCard(character, evaluate(character)), {
        ...card,
        classes,
      });
      assert.ok(character.runtime.hp > 0);
    }
  });
  test(`${edition}: opening an associated local character never reapplies table values`, () => {
    const { workspace, create, card, catalog } = fixture(edition);
    const next = openCard(workspace, { card }, edition, create, catalog);
    const reopened = openCard(
      next,
      { card: { ...card, name: "different" }, localId: workspace.activeId },
      edition,
      create,
      catalog,
    );
    assert.equal(reopened.activeId, workspace.activeId);
    assert.equal(reopened.characters, next.characters);
    assert.equal(reopened.characters[0].notes, "private");
    assert.equal(reopened.characters[0].name, card.name);
    assert.equal(
      openCard(
        reopened,
        { card, localId: reopened.activeId },
        edition,
        create,
        catalog,
      ),
      reopened,
    );
  });
  test(`${edition}: prefer same-edition official entries, never a namesake from a different source`, () => {
    const { workspace, create, card, catalog } = fixture(edition);
    const fighter = catalog.find(
      (e: { english: string }) => e.english === "Fighter",
    );
    const official = {
      ...fighter,
      id: "kiwee:fighter",
      packId: "kiwee",
      source: edition === "2014" ? "PHB" : "XPHB",
    };
    const wow = { ...official, id: "kiwee:wow", source: "WOW" };
    const next = openCard(workspace, { card }, edition, create, [
      wow,
      ...catalog,
      official,
    ]);
    const draft = next.characters[1];
    assert.equal(draft.selections[0].entry.id, official.id);
    draft.selections[0].entry = wow;
    assert.throws(() => projectCard(draft, evaluate(draft)), /来源/);
    const conflicting = {
      ...official,
      effects: [{ op: "proficiency", skill: "athletics" }],
    };
    const manual = openCard(workspace, { card }, edition, create, [
      ...catalog,
      conflicting,
    ]).characters[1];
    assert.equal(manual.selections[0].entry.id, fighter.id);
    assert.equal(
      projectCard(manual, evaluate(manual)).skills.athletics,
      "none",
    );
  });
}

test("reject invalid input or mixed editions before writing the book", () => {
  const { workspace, create, card, catalog } = fixture("2024");
  const copy = structuredClone(workspace);
  for (const patch of [
    { edition: "2014" },
    { level: 6 },
    { classLevels: [0, 5] },
    { classes: ["fighter", "Fighter"] },
    { classes: ["wow", "wizard"] },
    { skills: {} },
    { abilities: { ...card.abilities, int: 31 } },
  ]) {
    assert.throws(() =>
      openCard(
        workspace,
        { card: { ...card, ...patch } },
        "2024",
        create,
        catalog,
      ),
    );
  }
  assert.deepEqual(workspace, copy);
});
