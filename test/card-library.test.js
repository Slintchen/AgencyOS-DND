import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { transform } from "esbuild";
import library from "../card-library.mjs";
import {
  archiveBridge,
  archiveRoute,
  forEdition,
  monsterStats,
  reviewMonster,
} from "../card-library/archive.js";

// Only the shape and numerical data are needed here, not Wiki content.
const entry = {
  kind: "monster",
  name: "狼",
  source: "XMM",
  edition: "2024",
  raw: {
    hp: { average: 11 },
    ac: [12],
    speed: { walk: 40 },
    str: 14,
    dex: 15,
    con: 12,
    int: 3,
    wis: 12,
    cha: 6,
    cr: "1/4",
    entries: ["must stay in reader"],
  },
};
const stats = {
  name: "狼",
  source: "XMM",
  cr: "1/4",
  hp: 11,
  ac: 12,
  speed: 40,
  str: 14,
  dex: 15,
  con: 12,
  int: 3,
  wis: 12,
  cha: 6,
};

function fixture(mode = "monster") {
  const events = [];
  const location = {
    hash: `#archive=${mode}&edition=2024&request=abc-1&theme=dark`,
    origin: "https://example.org",
  };
  const dataset = {};
  const listeners = new Set();
  const parent = {
    postMessage: (data, target) => events.push({ data, target }),
  };
  const frame = {
    parent,
    location,
    document: { documentElement: { dataset } },
    addEventListener: (_, listen) => listeners.add(listen),
    removeEventListener: (_, listen) => listeners.delete(listen),
  };
  const bridge = archiveBridge(frame);
  return { events, frame, bridge, dataset, listeners };
}

test("neither a card URL nor an invalid request can select a creature", () => {
  assert.equal(archiveRoute("#book=abc&edition=2014"), null);
  assert.equal(archiveRoute("#archive=bad&edition=2024"), null);
  for (const hash of [
    "#archive=monster&edition=2014",
    "#archive=monster&request=x",
    "#archive=monster&request=%3Ctag%3E&edition=2024",
  ]) {
    const { frame } = fixture();
    frame.location.hash = hash;
    assert.equal(archiveBridge(frame).choose(entry), false);
  }
});

test("ready is scoped to the frame, theme changes require the correct sender and never re-handshake", () => {
  const { bridge, events, dataset, frame, listeners } = fixture("1");
  const dispose = bridge.mount();
  assert.deepEqual(events, [
    {
      data: { type: "dnd5e.archive.ready", request: "abc-1", edition: "2024" },
      target: frame.location.origin,
    },
  ]);
  const [listen] = listeners;
  const valid = {
    source: frame.parent,
    origin: frame.location.origin,
    data: { type: "agencyos:theme-v1", theme: "light" },
  };
  listen({ ...valid, source: {} });
  listen({ ...valid, origin: "https://other.example" });
  assert.equal(dataset.agencyTheme, "dark");
  listen(valid);
  assert.equal(dataset.agencyTheme, "light");
  assert.equal(bridge.choose(entry), false);
  assert.equal(events.length, 1);
  dispose();
  assert.equal(listeners.size, 0);
});

test("only the selected printing and allowlisted scalar values reach a live picker", () => {
  const { bridge, frame, events } = fixture();
  assert.equal(bridge.choose(entry), true);
  assert.deepEqual(events, [
    {
      data: {
        type: "dnd5e.archive.monster",
        request: "abc-1",
        edition: "2024",
        monster: stats,
      },
      target: frame.location.origin,
    },
  ]);
  frame.location.hash += "&request=def";
  assert.equal(bridge.choose(entry), false);
  assert.equal(events.length, 1);
  const prior = {
    ...entry,
    source: "MM",
    edition: "2014",
    raw: {
      ...entry.raw,
      ac: [{ ac: 13, from: ["armor"] }, 19],
      str: 12,
      cr: { cr: "1/4" },
      speed: { walk: { number: 40 } },
    },
  };
  assert.deepEqual(monsterStats(prior, "2014"), {
    ...stats,
    source: "MM",
    str: 12,
    ac: 13,
  });
  assert.equal(monsterStats(prior, "2024"), null);
  assert.equal(monsterStats(entry, "2014"), null);
  assert.equal(forEdition({ ...entry, edition: "both" }, "2014"), false);
  assert.equal(
    forEdition({ ...entry, edition: "both", source: "OTHER" }, "2014"),
    true,
  );
  assert.equal(
    monsterStats(
      { ...entry, raw: { ...entry.raw, cr: 0, speed: { walk: 0 } } },
      "2024",
    ).speed,
    0,
  );
});

test("unsupported and incomplete numerical blocks stay readable without invented values", () => {
  for (const raw of [
    { hp: { special: "varies" } },
    { ac: [] },
    { speed: { fly: 60 } },
    { wis: NaN },
    { cha: 31 },
    { dex: "15" },
    { str: 0 },
    { cr: { cr: "<a>" } },
    { con: 2.5 },
  ]) {
    assert.equal(
      monsterStats({ ...entry, raw: { ...entry.raw, ...raw } }, "2024"),
      null,
    );
  }
  for (const patch of [
    { kind: "item" },
    { name: "<img>" },
    { source: "abc\n" },
    { source: "x".repeat(33) },
    { name: " " },
  ])
    assert.equal(monsterStats({ ...entry, ...patch }, "2024"), null);
});

test("DND-02 · reading a neutral book does not authorize guessing a printing", () => {
  const neutral = { ...entry, edition: "both", source: "PORT" };
  for (const [edition, printing] of [
    ["2014", "classic"],
    ["2024", "one"],
  ]) {
    assert.equal(forEdition(neutral, edition), true);
    assert.equal(monsterStats(neutral, edition), null);
    const proven = {
      ...neutral,
      raw: { ...entry.raw, edition: printing, source: "port" },
    };
    assert.deepEqual(monsterStats(proven, edition), {
      ...stats,
      source: "PORT",
    });
    assert.equal(
      monsterStats(proven, edition === "2014" ? "2024" : "2014"),
      null,
    );
  }
  for (const source of [" mm ", "phb", "DMG", " ", "CUSTOM"])
    assert.equal(monsterStats({ ...entry, source }, "2024"), null);
});

test("DND-02 · conflicting provenance and conditional or unresolved stats never leave the reader", () => {
  const { bridge, events } = fixture();
  for (const patch of [
    { edition: "classic" },
    { edition: "mystery" },
    { source: "MM" },
    { _copy: { name: "base" } },
    { _mod: {} },
    { ac: [{ ac: 18, condition: "fog" }, 13] },
    { hp: { average: 7, special: "varies" } },
    { speed: { walk: { number: 30, condition: "rain" } } },
    { speed: { number: 30 } },
    { speed: { fly: 30 } },
  ]) {
    const item = { ...entry, raw: { ...entry.raw, ...patch } };
    assert.ok(reviewMonster(item, "2024").issues.length, JSON.stringify(patch));
    assert.equal(bridge.choose(item), false);
  }
  assert.deepEqual(events, []);
  const invalid = reviewMonster(
    { ...entry, raw: { ...entry.raw, wis: null, ac: null } },
    "2024",
  );
  assert.match(invalid.issues.join(), /护甲.*感知/);
});

test("DND-02 · review is pure and never sends names of abilities, notes, formulas or action bodies", () => {
  const item = {
    ...entry,
    raw: {
      ...entry.raw,
      source: "xmm",
      edition: "one",
      speed: { walk: 0, swim: 30 },
      cr: { cr: 0, lair: 1 },
      ac: [12, { ac: 19, condition: "fog" }],
      action: [{ name: "雾灯", entries: ["secret"] }, { name: "{@dice 2d6}" }],
      reaction: [{ name: "返潮" }],
      bonus: "secret",
      resist: ["cold"],
      legendary: Array.from({ length: 6 }, (_, i) => ({ name: `灯${i}` })),
      spellcasting: [{ name: "<img>" }],
      monsterTemplateId: "secret",
      monsterNpc: true,
    },
  };
  const before = structuredClone(item);
  const review = reviewMonster(item, "2024");
  assert.deepEqual(review.stats, { ...stats, speed: 0, cr: "0" });
  for (const expected of [
    "首项 AC",
    "步行",
    "基础 CR",
    "抗性",
    "雾灯",
    "返潮",
    "格式不明",
    "传奇动作 6 项",
    "请查原文",
  ])
    assert.ok(review.manual.join().includes(expected), expected);
  assert.doesNotMatch(
    JSON.stringify(review),
    /secret|dice|img|灯4|monsterTemplateId/,
  );
  const { events, bridge } = fixture();
  review.stats.hp = 999;
  assert.ok(bridge.choose(item));
  assert.deepEqual(events[0].data.monster, { ...stats, speed: 0, cr: "0" });
  assert.doesNotMatch(JSON.stringify(events), /雾灯|返潮|secret|manual/);
  assert.deepEqual(item, before);
});

test("DND-02 · missing actions and CR stay manual, never substitute a weapon or rating", () => {
  const review = reviewMonster(
    { ...entry, raw: { ...entry.raw, cr: undefined } },
    "2024",
  );
  assert.deepEqual(review.stats, { ...stats, cr: "" });
  assert.match(review.manual.join(), /CR 留空.*未列动作/);
});

test("the pinned upstream reader compiles separately with entries, books and adventures intact", async () => {
  const plugin = library();
  const read = (file) =>
    readFile(new URL("../upstream/" + file, import.meta.url), "utf8");
  const html = plugin.transformIndexHtml.handler(await read("index.html"));
  assert.match(html, /skipIntro=.*?has\('archive'\)/);
  for (const file of [
    "src/main.tsx",
    "src/wiki/WikiApp.tsx",
    "src/data/catalog.ts",
    "src/ui/WikiLayout.tsx",
  ]) {
    const code = plugin.transform(await read(file), "/" + file);
    await transform(code, { loader: file.endsWith("tsx") ? "tsx" : "ts" });
    if (file === "src/main.tsx") {
      assert.match(code, /archive\?lazy\(\(\)=>import\('\.\/wiki\/WikiApp'\)/);
      assert.match(code, /archive\|\|viewer\?app:<EntryMenuProvider>/);
    }
    if (file === "src/wiki/WikiApp.tsx") {
      assert.match(code, /archive\.picker && <MonsterReview/);
      assert.match(code, /archive\.choose\(detail\)/);
      assert.match(code, /await loadCatalog\(/);
      assert.doesNotMatch(
        code,
        /loadWorkspace|saveWorkspace|<WikiRawDetails|url\.hash=''/,
      );
    }
    if (file === "src/ui/WikiLayout.tsx") {
      assert.match(code, /\['entry','book','adventure'\]/);
      assert.match(code, /\.category-search-control input/);
    }
  }
  assert.throws(
    () => plugin.transform("unknown", "/src/wiki/WikiApp.tsx"),
    /Check upstream Wiki/,
  );
});
