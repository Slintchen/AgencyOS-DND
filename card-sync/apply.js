import { ABILITIES, uid } from "../upstream/src/core/model.ts";
import {
  inventoryState,
  spellState,
} from "../upstream/src/core/characterDetails.ts";
import { evaluate } from "../upstream/src/core/engine.ts";
import { setResource } from "../upstream/src/core/resources.ts";
import {
  armor,
  catalog,
  classCounter,
  coins,
  sizes,
  validateSync,
  walkingSpeed,
} from "./schema.js";

// Table rows have no source identity. Construct manual selections, never a
// namesake wiki entry with effects, grants, or data from another edition.
export function applySync(card, data) {
  const options = catalog(card.edition);
  validateSync(data, options);
  const add = (kind, name, raw = {}) => {
    const row = {
      id: uid(),
      quantity: 1,
      level: 1,
      equipped: false,
      entry: {
        id: `agencyos:manual-${uid()}`,
        name,
        english: name,
        kind,
        packId: "agencyos",
        revision: "1",
        edition: card.edition,
        source: "AGENCYOS",
        entries: [],
        raw: { name, ...raw },
      },
    };
    card.selections.push(row);
    return row;
  };
  if (data.species)
    add("race", options.species[data.species], {
      tableSpecies: data.species,
      speed: walkingSpeed(card.edition, data.species),
    });
  if (data.background)
    add("background", options.background[data.background], {
      tableBackground: data.background,
    });
  if (data.subclass?.trim())
    add("subclass", data.subclass, {
      className: card.selections[0].entry.name,
      classSource: card.selections[0].entry.source,
    });
  if (data.size)
    card.size = Object.keys(sizes).find((key) => sizes[key] === data.size);
  if (data.toolTraining !== undefined)
    (card.training ??= {}).tools = data.toolTraining;
  if (data.languages !== undefined)
    (card.training ??= {}).languages = data.languages;
  for (const key of ABILITIES) {
    const rank = data[`save_${key}`];
    if (rank && rank !== "class")
      card.proficiencies[`save:${key}`] = rank === "trained";
  }
  if (data.speedOverride >= 0)
    (card.adjustments ??= []).push({
      id: uid(),
      target: "speed",
      value: data.speedOverride,
      reason: "桌卡指定步速",
    });
  for (const [key, field] of Object.entries({
    hp: "hpAdjustment",
    ac: "acBonus",
    initiative: "initiativeAdjustment",
    passive: "passiveAdjustment",
  })) {
    if (data[field] !== undefined)
      (card.sheetBonuses ??= {})[key] = data[field];
  }
  const runtime = card.runtime;
  runtime.inspiration = Number(data.inspiration ?? false);
  runtime.tempHp = data.tempHp ?? 0;
  runtime.deathSaves = {
    success: data.deathSuccesses ?? 0,
    failure: data.deathFailures ?? 0,
  };
  const hitDice = Object.keys(runtime.resources).filter((k) =>
    /^hit-die:\d+$/.test(k),
  );
  // Only flags, never copies of the table rows. These survive a local save so
  // the next review can explain why a partial import must not reset counters.
  if (hitDice.length > 1 && data.hitDiceSpent)
    card.agencyImport = { mixedHitDice: true };
  for (const [key, pool] of Object.entries(runtime.resources)) {
    // Do not infer which die was spent across different hit-die pools.
    const slot = /^spell-slot:([1-9])$/.exec(key);
    const spent = slot
      ? data[`slotUsed${slot[1]}`]
      : /^pact-slot:[1-9]$/.test(key)
        ? data.pactUsed
        : hitDice.length === 1 && key === hitDice[0]
          ? data.hitDiceSpent
          : data[classCounter(card, pool)];
    if (spent !== undefined) setResource(card, key, pool.max - spent);
  }
  for (const item of data.features ?? []) {
    if (item.pool?.max)
      runtime.resources[`table:${item.refresh ?? "manual"}:${uid()}`] = {
        name: item.name,
        type: "count",
        icon: "gem",
        ...item.pool,
      };
    else add("feature", item.name, { tableRefresh: item.refresh ?? "manual" });
  }

  card.inventory = inventoryState(card);
  for (const key of coins)
    if (data[key] !== undefined) card.inventory.coins[key] = data[key];
  if (Object.hasOwn(armor, data.armor)) {
    const [name, type, ac, weight] = armor[data.armor];
    add("item", name, { type, ac, weight, tableArmor: data.armor }).equipped =
      true;
  }
  if (data.shield)
    add("item", "盾牌", { type: "S", ac: 2, weight: 6 }).equipped = true;
  if (data.mainWeapon && data.mainWeapon !== "unarmed") {
    add("item", options.weapons[data.mainWeapon], {
      tableWeapon: data.mainWeapon,
      bonusWeapon: data.mainMagic ?? 0,
    }).equipped = true;
  }
  for (const item of data.weapons ?? []) {
    const raw = {
      tableWeapon: item.weapon ?? "custom",
      tableAlias: !!item.name?.trim(),
      bonusWeaponAttack: item.hitBonus ?? 0,
      bonusWeaponDamage: item.damageBonus ?? 0,
    };
    if (item.lb !== undefined) raw.weight = item.lb;
    if (item.dice && item.die) raw.dmg1 = `${item.dice}d${item.die}`;
    if (item.damageType) raw.dmgType = item.damageType;
    const row = add(
      "item",
      item.name?.trim() || options.weapons[item.weapon],
      raw,
    );
    if (item.ability && item.ability !== "auto")
      row.weaponAbility = item.ability;
  }
  const inventory = data.inventory ?? [];
  // The editor requires a positive count up to 100,000. Never create an item
  // already used up, or shift later same-name rows into its place on export.
  const omitted = new Set(
    inventory
      .filter((item) => item.quantity === 0 || item.quantity > 100000)
      .map((item) => item.name.trim()),
  );
  if (omitted.size) (card.agencyImport ??= {}).partialInventory = true;
  for (const item of inventory) {
    if (omitted.has(item.name.trim())) continue;
    const row = add("item", item.name, { weight: item.lb ?? 0 });
    row.quantity = item.quantity ?? 1;
    row.attuned = item.attuned ?? false;
  }
  if (
    data.spells?.length ||
    (data.spellAbility && data.spellAbility !== "auto") ||
    data.spellAttackAdjustment ||
    data.spellDCAdjustment
  ) {
    const settings = (card.spellSettings = spellState(card, evaluate(card)));
    if (data.spellAbility && data.spellAbility !== "auto") {
      settings.ability = data.spellAbility;
      settings.abilityOverride = true;
    }
    settings.attackBonus = data.spellAttackAdjustment ?? 0;
    settings.dcBonus = data.spellDCAdjustment ?? 0;
    if (data.spells?.length) {
      settings.mode = "prepared";
      settings.modeOverride = true;
      settings.cantrips = { manual: [] };
      for (const item of data.spells) {
        const raw = {
          level: item.level ?? 0,
          meta: { ritual: item.ritual ?? false },
          duration: [{ concentration: item.concentration ?? false }],
          tableSource: item.source ?? "class",
          tableAbility: item.ability ?? "auto",
        };
        if (item.target === "attack") raw.spellAttack = ["R"];
        if (ABILITIES.includes(item.target)) raw.savingThrow = [item.target];
        const row = add("spell", item.name, raw);
        if (!raw.level) settings.cantrips.manual.push(row.id);
        else if (item.prepared) settings.prepared.push(row.id);
      }
      // Respect existing preparation capacity when possible. Raising the floor
      // for imported manual spells does not grant a spell slot to the character.
      if (settings.capacity < settings.prepared.length) {
        settings.capacity = Math.min(100, settings.prepared.length);
        delete settings.capacityAdjustment;
      }
    }
  }
}
