import { ABILITIES } from "../upstream/src/core/model.ts";
import { activeSelections } from "../upstream/src/core/automation/active.ts";
import { sheetChoices } from "../upstream/src/core/automation/choices.ts";
import { reviewedSkilledToolLabels } from "../upstream/src/core/automation/reviewedSkilled.ts";
import { reviewedLinguistLanguageRows } from "../upstream/src/core/automation/reviewedLinguist.ts";
import { proficiencyLabel } from "../upstream/src/core/proficiencyText.ts";
import {
  inventoryState,
  spellState,
} from "../upstream/src/core/characterDetails.ts";
import { spellIsReady } from "../upstream/src/core/spellWorkspace.ts";
import {
  catalog,
  classCounter,
  coins,
  schema,
  sizes,
  walkingSpeed,
} from "./schema.js";
import { equipment, standard } from "./equipment.js";
export { applySync } from "./apply.js";

// Mirror manual overrides first; otherwise use only named proficiencies from
// active entries and confirmed choices (never copy raw option ids or prose).
function training(card, rows, sync) {
  const choices = sheetChoices(
    card,
    rows.map((row) => row.entry),
  );
  for (const [group, key, source] of [
    ["tools", "toolTraining", "toolProficiencies"],
    ["languages", "languages", "languageProficiencies"],
  ]) {
    if (card.training?.[group] !== undefined) {
      sync[key] = card.training[group];
      continue;
    }
    const names = new Set();
    const add = (label) => {
      if (typeof label !== "string" || !label.trim() || /[{}|:]/.test(label))
        return;
      names.add(
        label === "common"
          ? "通用语"
          : label === "elvish"
            ? "精灵语"
            : proficiencyLabel(label),
      );
    };
    for (const {
      entry: { raw },
    } of rows) {
      const fixed = raw.startingProficiencies?.[group];
      if (Array.isArray(fixed)) fixed.forEach(add);
      if (Array.isArray(raw[source]))
        for (const block of raw[source]) {
          for (const [name, value] of Object.entries(block ?? {}))
            if (value === true && name !== "choose") add(name);
        }
    }
    for (const choice of choices)
      if (!choice.restricted && choice.channel === group) {
        for (const value of choice.selected) {
          const option = choice.options.find((o) => o.value === value);
          if (option && !option.unavailable) add(option.label);
        }
      }
    if (group === "tools") reviewedSkilledToolLabels(card, rows).forEach(add);
    else
      reviewedLinguistLanguageRows(card, rows).forEach((row) => add(row.label));
    if (names.size) sync[key] = [...names].join("、");
  }
}

function origin(entry, edition, values, kind) {
  if (entry.packId === "agencyos") return entry.raw[kind];
  if (entry.source !== (edition === "2014" ? "PHB" : "XPHB")) return;
  if (entry.packId === "kiwee" && edition === "2014" && entry.kind === "race") {
    // 2014's three table entries are specific subraces, not their parent races.
    const key = ["dwarf", "gnome", "halfling"].find(
      (k) =>
        values[k] === entry.name ||
        {
          dwarf: "hill dwarf",
          gnome: "rock gnome",
          halfling: "lightfoot halfling",
        }[k] === entry.english.toLowerCase(),
    );
    if (key) return key;
    if (["dwarf", "gnome", "halfling"].includes(entry.english.toLowerCase()))
      return;
  }
  return standard(entry, values);
}

function spells(card, rows, stats, warn) {
  const settings = spellState(card, stats);
  const list = [];
  for (const row of rows) {
    const { entry } = row;
    const { raw } = entry;
    const special = settings.special?.[row.id];
    const local = entry.packId === "agencyos";
    const save = Array.isArray(raw.savingThrow)
      ? raw.savingThrow[0]
      : undefined;
    if (special) warn("来源法术的独立次数与施放限制请在桌卡单独核对。");
    list.push({
      name: entry.name,
      level: raw.level,
      source: local ? raw.tableSource : special ? "granted" : "class",
      ability: local
        ? raw.tableAbility
        : (special?.sourceGrant?.ability ?? "auto"),
      prepared: spellIsReady(card, row, settings),
      concentration:
        Array.isArray(raw.duration) &&
        raw.duration.some((x) => x?.concentration === true),
      ritual: raw.meta?.ritual === true,
      target: raw.spellAttack?.length
        ? "attack"
        : ABILITIES.includes(save)
          ? save
          : "none",
    });
  }
  return {
    ...(list.length && { spells: list }),
    spellAbility: settings.abilityOverride ? settings.ability : "auto",
    spellAttackAdjustment: settings.attackBonus,
    spellDCAdjustment: settings.dcBonus,
  };
}

function resources(card, sync, features, warn) {
  const { runtime } = card;
  sync.tempHp = runtime.tempHp;
  sync.inspiration = runtime.inspiration > 0;
  sync.deathSuccesses = runtime.deathSaves?.success ?? 0;
  sync.deathFailures = runtime.deathSaves?.failure ?? 0;
  const owners = new Set();
  const duplicate = new Set();
  for (const [id, r] of Object.entries(runtime.resources)) {
    const used = r.max - r.current;
    const slot = /^spell-slot:([1-9])$/.exec(id);
    const counter = classCounter(card, r);
    if (slot) sync[`slotUsed${slot[1]}`] = used;
    else if (/^pact-slot:[1-9]$/.test(id)) sync.pactUsed = used;
    else if (/^hit-die:\d+$/.test(id))
      sync.hitDiceSpent = (sync.hitDiceSpent ?? 0) + used;
    else if (r.unlimited || !r.name) warn("无限或未命名资源未自动登记。");
    else if (counter) {
      owners.add(r.featureGrant.ownerId);
      if (Object.hasOwn(sync, counter) || duplicate.has(counter)) {
        duplicate.add(counter);
        delete sync[counter];
        warn("多个特性对应同一主职资源，已保留桌卡计数。");
      } else sync[counter] = used;
    } else {
      const recovery = r.featureGrant?.recovery;
      if (r.featureGrant) owners.add(r.featureGrant.ownerId);
      const refresh = id.startsWith("table:")
        ? id.split(":")[1]
        : recovery?.short === "all" && recovery.long === "all"
          ? "short"
          : recovery?.short === 1 && recovery.long === "all"
            ? "one"
            : recovery?.long === "all" && !recovery.short
              ? "long"
              : "manual";
      features.push({
        name: r.name,
        pool: { current: r.current, max: r.max },
        refresh,
      });
    }
  }
  return owners;
}

function combat(card, stats, classes, careers, sync) {
  const con = stats.modifiers.con;
  let base = 0;
  for (const [index, row] of classes.entries()) {
    const career = careers.find(
      (e) => e.english.toLowerCase() === row.entry.english.toLowerCase(),
    );
    const die = career.raw.hd.faces;
    if (!index) base += die + con;
    base += (row.level - Number(!index)) * Math.max(1, die / 2 + 1 + con);
  }
  sync.hpAdjustment = stats.maxHp - base;
  sync.damage = Math.max(0, stats.maxHp - card.runtime.hp);
  sync.initiativeAdjustment = stats.initiative - stats.modifiers.dex;
  const rank = stats.skills.perception;
  sync.passiveAdjustment =
    stats.passive -
    10 -
    stats.modifiers.wis -
    (rank.expertise ? 2 : Number(rank.proficient)) * stats.proficiency;
  sync.acBonus = card.sheetBonuses?.ac ?? 0;
  for (const a of ABILITIES) {
    const manual = card.proficiencies?.[`save:${a}`];
    const automatic = classes[0]?.entry.raw.proficiency?.includes(a) ?? false;
    sync[`save_${a}`] =
      manual === undefined && automatic === stats.saves[a].proficient
        ? "class"
        : stats.saves[a].proficient
          ? "trained"
          : "none";
  }
}

// Explicit extraction in both directions. In particular never copy raw, entries,
// feature prose, player/biography, notes, local identifiers, or original images.
export function projectSync(card, stats, careers) {
  const warnings = new Set();
  const warn = (text) => warnings.add(text);
  const options = catalog(card.edition);
  const rows = activeSelections(card);
  const of = (kind) => rows.filter((row) => row.entry.kind === kind);
  const sync = {};
  const features = [];
  const passive = (name, refresh = "manual") =>
    features.push({ name, refresh, pool: { current: 0, max: 0 } });
  const owners = resources(card, sync, features, warn);
  if (card.agencyImport?.mixedHitDice) {
    delete sync.hitDiceSpent;
    warn(
      "桌卡只记录已用生命骰总数，无法分配到不同骰面。本次保留桌卡计数，请在桌上登记。",
    );
  }
  if (card.agencyImport?.partialInventory)
    warn("数量为零或超过十万的物品及其同名行仅保留在桌卡，未加入本机背包。");
  for (const row of rows) {
    const { entry } = row;
    if (entry.kind === "feat" || entry.kind === "feature") {
      if (!owners.has(row.id))
        passive(
          entry.name,
          entry.packId === "agencyos" ? entry.raw.tableRefresh : "manual",
        );
    }
  }
  for (const [kind, key, marker, label] of [
    ["race", "species", "tableSpecies", "物种"],
    ["background", "background", "tableBackground", "背景"],
  ]) {
    const entry = of(kind)[0]?.entry;
    if (!entry) continue;
    const choice = origin(entry, card.edition, options[key], marker);
    sync[key] = choice ?? "custom";
    if (!choice) {
      passive(`${label}：${entry.name}`);
      warn(`非预设${label}已标为自定，名称列入特性。`);
    }
  }
  const raceSize = of("race")[0]?.entry.raw.size;
  const size =
    card.size ??
    (Array.isArray(raceSize) && raceSize.length === 1
      ? raceSize[0]
      : undefined);
  if (size && Object.hasOwn(sizes, size)) sync.size = sizes[size];
  const fixedSpeed = card.adjustments?.some(
    (row) => row.target === "speed" && row.reason.trim(),
  );
  sync.speedOverride =
    !fixedSpeed && stats.speed === walkingSpeed(card.edition, sync.species)
      ? -1
      : stats.speed;
  training(card, rows, sync);
  const subclasses = of("subclass").map((row) => row.entry.name);
  if (subclasses.length) sync.subclass = subclasses.join("／");
  if (features.length) sync.features = features;
  const money = inventoryState(card).coins;
  for (const key of coins) sync[key] = money[key];
  combat(card, stats, of("class"), careers, sync);
  equipment(of("item"), stats, options, sync, warn);
  if (card.spellSettings || of("spell").length)
    Object.assign(sync, spells(card, of("spell"), stats, warn));
  if (rows.length !== card.selections.length)
    warn("停用来源的条目未加入桌用资料。");
  const allowed = schema(options);
  for (const [key, value] of Object.entries(sync)) {
    if (allowed[key](value)) continue;
    delete sync[key];
    const label =
      {
        features: "自定义特性",
        weapons: "其他武器",
        inventory: "背包",
        spells: "法术",
      }[key] ?? key;
    warn(`${label}超出桌卡容量或格式不符，本项未同步，请手动核对。`);
  }
  return { sync, ...(warnings.size && { warnings: [...warnings] }) };
}
