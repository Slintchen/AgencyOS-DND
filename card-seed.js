// Only the embedded editor imports this adapter. Never look up a character by name.
import {
  ABILITIES,
  SKILLS,
  selectionAllowed,
  uid,
} from "./upstream/src/core/model.ts";
import { evaluate } from "./upstream/src/core/engine.ts";
import { syncFeatures } from "./upstream/src/core/sheet.ts";
import { syncAutoResources } from "./upstream/src/core/resources.ts";
import { validateCharacter } from "./upstream/src/core/validation.ts";
import { offlineClasses } from "./card-careers.js";
import { applySync, projectSync } from "./card-sync/index.js";

const byEdition = new Map(
  ["2014", "2024"].map((edition) => [edition, offlineClasses(edition)]),
);
export function initialCatalog(embedded, edition) {
  return embedded ? byEdition.get(edition) : [...byEdition.values()].flat();
}

function sourceFor(key, edition) {
  if (key === "artificer") return edition === "2014" ? "TCE" : "EFA";
  return edition === "2014" ? "PHB" : "XPHB";
}

function allowedCareer(entry, edition) {
  const key = entry.english.toLowerCase();
  const known = byEdition
    .get(edition)
    ?.find((e) => e.english.toLowerCase() === key);
  if (!known || entry.edition !== edition) return false;
  if (entry.packId === "agencyos")
    return entry.id === known.id && entry.source === known.source;
  return entry.packId === "kiwee" && entry.source === sourceFor(key, edition);
}

export function projectCard(card, stats, extended = false) {
  const selections = card.selections.filter((s) => s.entry.kind === "class");
  for (const { entry } of selections) {
    if (!allowedCareer(entry, card.edition))
      throw Error(
        `请将「${entry.name}」换成本版标准职业或 AGENCYOS 职业，不能按同名转换其他规则来源。`,
      );
  }
  return {
    format: "agencyos-table-v1",
    name: card.name,
    edition: card.edition,
    classes: selections.map((s) => s.entry.english),
    classLevels: selections.map((s) => s.level),
    level: stats.level,
    abilities: Object.fromEntries(
      ABILITIES.map((key) => [key, stats.abilities[key]]),
    ),
    skills: Object.fromEntries(
      Object.keys(SKILLS).map((key) => [
        key,
        stats.skills[key].expertise
          ? "expert"
          : stats.skills[key].proficient
            ? "trained"
            : "none",
      ]),
    ),
    ...(extended ? projectSync(card, stats, byEdition.get(card.edition)) : {}),
  };
}

function validateStats(input) {
  for (const key of ABILITIES) {
    const value = input.abilities?.[key];
    if (!Number.isInteger(value) || value < 1 || value > 30)
      throw Error("六项最终属性须为 1–30 的整数。");
  }
  for (const key of Object.keys(SKILLS)) {
    if (!["none", "trained", "expert"].includes(input.skills?.[key]))
      throw Error("请核对桌卡的技能熟练资料。");
  }
}

function fill(draft, input, classes, catalog) {
  draft.name = input.name;
  for (const key of ABILITIES) draft.abilities[key] = input.abilities[key];
  draft.proficiencies = {};
  draft.expertise = {};
  for (const key of Object.keys(SKILLS)) {
    const rank = input.skills[key];
    if (rank !== "none") draft.proficiencies[key] = true;
    if (rank === "expert") draft.expertise[key] = true;
  }
  draft.profile.optional.multiclass = classes.length > 1;
  draft.selections = classes.map((entry, index) => ({
    id: uid(),
    entry: structuredClone(entry),
    quantity: 1,
    level: input.classLevels[index],
    equipped: false,
  }));
  syncFeatures(draft, catalog);
  syncAutoResources(draft);
  if (input.sync !== undefined) applySync(draft, input.sync);
  const stats = evaluate(draft);
  draft.runtime.hp = Math.max(0, stats.maxHp - (input.sync?.damage ?? 0));
  const out = projectCard(draft, stats);
  if (
    out.level !== input.level ||
    ABILITIES.some((key) => out.abilities[key] !== input.abilities[key]) ||
    Object.keys(SKILLS).some((key) => out.skills[key] !== input.skills[key])
  )
    return false;
  validateCharacter(draft);
  return true;
}

export function openCard(
  workspace,
  { card, localId },
  edition,
  create,
  catalog,
) {
  if (
    card?.format !== "agencyos-table-v1" ||
    card.edition !== edition ||
    !byEdition.has(edition)
  )
    throw Error("桌卡规则版本不匹配。");
  if (localId !== undefined && (typeof localId !== "string" || !localId))
    throw Error("本机角色标识无效。");
  const original =
    localId && workspace.characters.find((c) => c.id === localId);
  if (original) {
    if (original.edition !== edition)
      throw Error("本机原卡已切换规则版本，请先核对。");
    return original.id === workspace.activeId
      ? workspace
      : { ...workspace, activeId: original.id };
  }
  const keys = validateCareer(card);
  validateStats(card);
  return addDraft(workspace, card, keys, create, catalog);
}

function validateCareer(card) {
  if (
    typeof card.name !== "string" ||
    !card.name.trim() ||
    card.name.length > 80 ||
    !Number.isInteger(card.level) ||
    card.level < 1 ||
    card.level > 20 ||
    !Array.isArray(card.classes) ||
    !card.classes.length ||
    card.classes.length > card.level ||
    !Array.isArray(card.classLevels) ||
    card.classLevels.length !== card.classes.length
  )
    throw Error("请核对桌卡姓名、职业与总等级。");
  const keys = Array.from(card.classes, (key) =>
    typeof key === "string" ? key.trim().toLowerCase() : "",
  );
  if (
    new Set(keys).size !== keys.length ||
    keys.some(
      (_, i) =>
        !Number.isInteger(card.classLevels[i]) || card.classLevels[i] < 1,
    ) ||
    card.classLevels.reduce((sum, n) => sum + n, 0) !== card.level
  )
    throw Error("请核对各职业等级，不能重复职业。");
  return keys;
}

function addDraft(workspace, card, keys, create, catalog) {
  const { edition } = card;
  // Prefer the actual same-edition catalogue when available. A full source can
  // grant extra skills; in that case use the module's manual class entries so
  // that an import does not silently change the table's final scores.
  const draft = create(edition);
  const candidates = catalog.filter(
    (e) =>
      e.kind === "class" &&
      allowedCareer(e, edition) &&
      selectionAllowed(draft, e),
  );
  const match = (key, pack) =>
    candidates.find(
      (e) => e.packId === pack && e.english.toLowerCase() === key,
    );
  const classes = keys.map(
    (key) => match(key, "kiwee") || match(key, "agencyos"),
  );
  if (classes.some((entry) => !entry))
    throw Error("找不到当前版本的职业，请确认已启用 AGENCYOS 来源。");
  let next = draft;
  if (!fill(next, card, classes, catalog)) {
    const manual = keys.map((key) => match(key, "agencyos"));
    next = create(edition);
    if (manual.some((entry) => !entry) || !fill(next, card, manual, catalog))
      throw Error("职业来源与桌卡的最终属性或技能冲突，请核对后重试。");
  }
  return {
    ...workspace,
    activeId: next.id,
    characters: [...workspace.characters, next],
  };
}

// This separate, explicit operation takes a private full character, not the
// public table projection. Never merge into an existing local character.
export function restoreCard(workspace, card, edition) {
  if (
    !byEdition.has(edition) ||
    card?.edition !== edition ||
    Object.hasOwn(card, "character")
  )
    throw Error("原稿格式或规则版本不匹配。");
  const seen = new WeakSet();
  function check(value, depth) {
    if (
      value === null ||
      typeof value === "boolean" ||
      typeof value === "string" ||
      Number.isFinite(value)
    )
      return;
    if (
      typeof value !== "object" ||
      depth > 64 ||
      seen.has(value) ||
      !(
        Array.isArray(value) ||
        Object.getPrototypeOf(value) === Object.prototype
      )
    )
      throw Error("原稿须为有效的角色 JSON。");
    seen.add(value);
    for (const key of Object.keys(value)) {
      if (["__proto__", "prototype", "constructor"].includes(key))
        throw Error("原稿包含不允许的对象字段。");
      check(value[key], depth + 1);
    }
  }
  check(card, 0);
  if (new TextEncoder().encode(JSON.stringify(card)).length > 8 * 1024 * 1024)
    throw Error("原稿超过 8 MiB。");
  const copy = validateCharacter(card);
  // The host immediately requests a review after persisting. Reject unusable
  // editions, classes and effective scores before it can write anything.
  const projection = projectCard(copy, evaluate(copy), true);
  validateCareer(projection);
  validateStats(projection);
  copy.id = uid();
  if (copy.id === card.id || workspace.characters.some((c) => c.id === copy.id))
    throw Error("新角色标识冲突，请重试。");
  copy.createdAt = copy.updatedAt = new Date().toISOString();
  copy.revision = 1;
  return {
    ...workspace,
    activeId: copy.id,
    characters: [...workspace.characters, copy],
  };
}
