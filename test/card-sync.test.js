import test from "node:test";
import assert from "node:assert/strict";
import {
  initialCatalog,
  openCard,
  projectCard,
  restoreCard,
} from "../card-seed.js";
import { newCharacter, SKILLS } from "../upstream/src/core/model.ts";
import { initializeAutomation } from "../upstream/src/core/automation/state.ts";
import { startAllSources } from "../upstream/src/core/sourceDefaults.ts";
import { evaluate } from "../upstream/src/core/engine.ts";
import { readCharacter } from "../upstream/src/core/validation.ts";
import { applySync } from "../card-sync/index.js";

function fixture(edition) {
  function create() {
    const c = newCharacter(edition);
    initializeAutomation(c);
    return startAllSources(c, ["AGENCYOS", "PHB", "XPHB"]);
  }
  const local = create();
  const workspace = { activeId: local.id, characters: [local] };
  const sync = {
    species: edition === "2014" ? "dwarf" : "woodElf",
    size: "medium",
    background: "acolyte",
    speedOverride: -1,
    languages: "通用语、精灵语",
    toolTraining: "书法工具",
    subclass: "塑能",
    save_dex: "trained",
    save_int: "none",
    hpAdjustment: 2,
    tempHp: 5,
    damage: 4,
    hitDiceSpent: 2,
    inspiration: true,
    deathSuccesses: 1,
    deathFailures: 2,
    initiativeAdjustment: 2,
    passiveAdjustment: 1,
    armor: "leather",
    shield: true,
    acBonus: 1,
    mainWeapon: "staff",
    mainMagic: 2,
    weapons: [
      { name: "匕首", weapon: "dagger", hitBonus: 1, damageBonus: 2 },
      {
        name: "碎刃",
        weapon: "custom",
        dice: 2,
        die: 4,
        damageType: "挥砍",
        ability: "dex",
        lb: 1.5,
        hitBonus: 0,
        damageBonus: 1,
      },
    ],
    inventory: [
      { name: "药草", quantity: 2, lb: 0.5, attuned: false },
      { name: "徽章", quantity: 1, lb: 0, attuned: true },
    ],
    cp: 1,
    sp: 2,
    ep: 3,
    gp: 99,
    pp: 5,
    spellAbility: "int",
    spellAttackAdjustment: 1,
    spellDCAdjustment: 2,
    slotUsed1: 2,
    spells: [
      {
        name: "冰矢",
        level: 0,
        ability: "auto",
        source: "class",
        target: "attack",
        prepared: true,
        ritual: false,
        concentration: false,
      },
      {
        name: "水墙",
        level: 2,
        ability: "wis",
        source: "extra",
        target: "str",
        prepared: true,
        ritual: true,
        concentration: true,
      },
    ],
    features: [
      { name: "宝珠", pool: { current: 1, max: 3 }, refresh: "one" },
      { name: "夜视", pool: { current: 0, max: 0 }, refresh: "manual" },
    ],
  };
  const card = {
    name: "旅行者",
    format: "agencyos-table-v1",
    edition,
    classes: ["Wizard"],
    classLevels: [5],
    level: 5,
    abilities: { str: 10, dex: 16, con: 14, int: 18, wis: 9, cha: 10 },
    skills: Object.fromEntries(
      Object.keys(SKILLS).map((k) => [
        k,
        k === "perception" ? "expert" : "none",
      ]),
    ),
    sync,
  };
  const open = (input = card) =>
    openCard(
      workspace,
      { card: input },
      edition,
      create,
      initialCatalog(true, edition),
    ).characters[1];
  return { card, workspace, open };
}

for (const edition of ["2014", "2024"]) {
  test(`${edition}: public fields survive a table → editor → local save → table round trip`, () => {
    const { open, card } = fixture(edition);
    const row = open();
    row.notes = "SECRET";
    row.player = "SECRET";
    row.biography = { story: "SECRET" };
    for (const pick of row.selections) {
      pick.entry.entries = ["SECRET"];
      pick.entry.raw.secret = "SECRET";
    }
    const { character } = readCharacter(JSON.parse(JSON.stringify(row)));
    const stats = evaluate(character);
    assert.equal(stats.maxHp, 34);
    assert.equal(stats.speed, edition === "2014" ? 25 : 35);
    assert.equal(character.runtime.hp, 30);
    assert.equal(character.spellSettings.slots[1].used, 2);
    const result = projectCard(character, stats, true);
    assert.equal(result.warnings, undefined);
    assert.doesNotMatch(
      JSON.stringify(result),
      /SECRET|agencyos:|entries|packId|profile|notes|portrait/,
    );
    for (const [field, value] of Object.entries(card.sync))
      assert.deepEqual(result.sync[field], value, field);
    assert.equal(projectCard(character, stats).sync, undefined);
  });

  test(`${edition}: private restoration is a detached new copy, never an overwrite`, () => {
    const { workspace, open } = fixture(edition);
    const card = JSON.parse(JSON.stringify(open()));
    card.notes = "private";
    card.id = workspace.activeId;
    card.revision = 9;
    const next = restoreCard(workspace, card, edition);
    assert.equal(next.characters.length, 2);
    assert.equal(workspace.characters.length, 1);
    assert.equal(next.characters[0], workspace.characters[0]);
    assert.equal(next.activeId, next.characters[1].id);
    assert.notEqual(next.activeId, card.id);
    assert.equal(next.characters[1].notes, "private");
    assert.equal(next.characters[1].revision, 1);
    assert.equal(card.revision, 9);
    next.characters[1].inventory.coins.gp = 0;
    assert.equal(card.inventory.coins.gp, 99);
    const unknown = structuredClone(card);
    unknown.selections[0].entry.packId = "other";
    assert.throws(() => restoreCard(workspace, unknown, edition), /标准职业/);
    assert.throws(
      () => restoreCard(workspace, { ...card, selections: [] }, edition),
      /职业/,
    );
    assert.throws(
      () =>
        restoreCard(
          workspace,
          { ...card, abilities: { ...card.abilities, cha: 40 } },
          edition,
        ),
      /最终属性/,
    );
    for (const bad of [
      { edition: edition === "2014" ? "2024" : "2014" },
      { character: card },
      { abilities: {} },
      { invalid: NaN },
      { notes: "长".repeat(3 * 1024 * 1024) },
      { invalid: JSON.parse('{"__proto__":{}}') },
      { invalid: { constructor: {} } },
      { invalid: { prototype: {} } },
    ]) {
      assert.throws(() => restoreCard(workspace, { ...card, ...bad }, edition));
    }
    assert.equal(workspace.characters.length, 1);
  });
  test(`${edition}: only an official resource on the main class updates the class counter`, () => {
    const { open, card } = fixture(edition);
    const draft = open({ ...card, classes: ["Fighter"], sync: {} });
    const parent = draft.selections[0];
    const feature = {
      id: "second-wind",
      level: 1,
      quantity: 1,
      equipped: false,
      parentId: parent.id,
      entry: {
        id: "feature:second-wind",
        kind: "feature",
        name: "回气",
        english: "Second Wind",
        edition,
        packId: "kiwee",
        source: edition === "2014" ? "PHB" : "XPHB",
        revision: "1",
        entries: [],
        raw: {
          className: "Fighter",
          languageProficiencies: [{ common: true, elvish: true }],
        },
      },
    };
    draft.selections.push(feature);
    const max = edition === "2014" ? 1 : 3;
    draft.runtime.resources.wind = {
      name: "回气",
      max,
      current: max,
      featureGrant: {
        ownerId: feature.id,
        recovery: { long: "all", short: 1 },
      },
    };
    applySync(draft, {
      classSpent: 1,
      secondarySpent: 0,
      thirdSpent: 0,
      fourthSpent: 0,
    });
    const { sync } = projectCard(draft, evaluate(draft), true);
    assert.equal(sync.languages, "通用语、精灵语");
    assert.equal(sync.classSpent, 1);
    assert.equal(sync.features, undefined);
    feature.entry.packId = "homebrew";
    const changed = projectCard(draft, evaluate(draft), true);
    assert.equal(changed.sync.classSpent, undefined);
    assert.deepEqual(changed.sync.features, [
      { name: "回气", pool: { current: max - 1, max }, refresh: "one" },
    ]);
  });
}

test("ambiguous spent dice and depleted duplicate items never become refills", () => {
  const { open, card } = fixture("2024");
  const draft = open({
    ...card,
    classes: ["Wizard", "Fighter"],
    classLevels: [3, 2],
    sync: {
      hitDiceSpent: 1,
      inventory: [
        { name: "药", quantity: 0 },
        { name: "药", quantity: 3 },
        { name: "花", quantity: 4 },
      ],
    },
  });
  const { sync, warnings } = projectCard(draft, evaluate(draft), true);
  assert.equal(sync.hitDiceSpent, undefined);
  assert.deepEqual(
    sync.inventory.map((row) => row.name),
    ["花"],
  );
  assert.match(warnings.join(""), /生命骰/);
  assert.match(warnings.join(""), /背包/);
});

test("table backfill rejects private material, ids, unsupported values and malformed rows", () => {
  const { card, workspace, open } = fixture("2014");
  for (const sync of [
    { notes: "x" },
    { armor: "unknown" },
    { mainWeapon: "musket" },
    { weapons: [{ id: "bad", name: "弓" }] },
    { inventory: [{ name: "信", note: "secret" }] },
    { gp: "50" },
    { spells: [{ name: "" }] },
    { toolTraining: "a\nb" },
    { features: [{ name: "x", pool: { current: 2, max: 1 } }] },
  ]) {
    assert.throws(() => open({ ...card, sync }), /扩展资料无效/);
  }
  assert.equal(workspace.characters.length, 1);
});

test("ineligible origin preserved by name; overlong rows never shift a duplicate-name match", () => {
  const { open } = fixture("2024");
  const card = open();
  const race = card.selections.find((row) => row.entry.kind === "race");
  Object.assign(race.entry, {
    packId: "homebrew",
    name: "雾民",
    english: "Human",
  });
  card.selections.find((row) => row.entry.name === "药草").entry.name =
    "x".repeat(61);
  const { warnings, sync } = projectCard(card, evaluate(card), true);
  assert.equal(sync.species, "custom");
  assert.ok(sync.features.some((f) => f.name === "物种：雾民"));
  assert.equal(sync.inventory, undefined);
  assert.match(warnings.join(" "), /背包/);
  assert.equal(sync.gp, 99);
});
