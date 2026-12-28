// The archive is a reader, not a card workspace. No account, character or room identifiers.
const editions = ["2014", "2024"];
export function archiveRoute(hash) {
  const params = new URLSearchParams(hash.slice(1));
  const mode = params.get("archive");
  if (mode !== "monster" && mode !== "1") return null;
  const request = params.get("request");
  const edition = params.get("edition");
  return {
    picker: mode === "monster",
    edition: editions.includes(edition) ? edition : "all",
    request: /^[a-zA-Z0-9_-]{1,128}$/.test(request || "") ? request : null,
    theme: params.get("theme") === "dark" ? "dark" : "light",
  };
}

const books = new Map([
  ["MM", "2014"],
  ["PHB", "2014"],
  ["DMG", "2014"],
  ["XMM", "2024"],
  ["XPHB", "2024"],
  ["XDMG", "2024"],
]);
const printings = new Map([
  ["classic", "2014"],
  ["经典", "2014"],
  ["2014", "2014"],
  ["one", "2024"],
  ["一", "2024"],
  ["2024", "2024"],
]);
const plain = (s, max) =>
  typeof s === "string" &&
  !!s.trim() &&
  s.length <= max &&
  !/[<>\p{Cc}\p{Cf}]/u.test(s);
const sourceCode = (s) => (plain(s, 32) ? s.trim().toUpperCase() : "");
const record = (v) => !!v && typeof v === "object" && !Array.isArray(v);

export function forEdition(entry, edition) {
  if (entry?.kind !== "monster" || !editions.includes(edition)) return false;
  // The generic reader treats monsters as system-neutral, even MM and XMM.
  // Normalized catalog entries retain the actual printing and source identity.
  const book = books.get(sourceCode(entry.source));
  return (
    (entry.edition === "both" || entry.edition === edition) &&
    (!book || book === edition)
  );
}

function unconditional(value, key) {
  if (!record(value)) return value;
  if (value.condition != null || value.special != null || value.braces) return;
  return value[key];
}

const actionGroups = [
  ["action", "动作"],
  ["bonus", "附赠动作"],
  ["reaction", "反应"],
  ["legendary", "传奇动作"],
  ["mythic", "神话动作"],
  ["spellcasting", "施法"],
];

function manualChecks(raw) {
  const notes = [];
  if (Array.isArray(raw.ac) && raw.ac.length > 1)
    notes.push("只带入首项 AC，其他护甲状态请另行核对。");
  if (record(raw.speed) && Object.keys(raw.speed).some((key) => key !== "walk"))
    notes.push("只带入步行速度，其他移动方式和限制请另行核对。");
  if (raw.cr == null || raw.cr === "") notes.push("未列挑战等级，CR 留空。");
  if (record(raw.cr) && (raw.cr.lair != null || raw.cr.coven != null))
    notes.push("只带入基础 CR，不计巢穴或集会。");
  if (
    raw.trait ||
    raw.immune ||
    raw.resist ||
    raw.vulnerable ||
    raw.conditionImmune
  )
    notes.push("特性、抗性、免疫和易伤不自动结算。");
  if (raw.legendaryGroup || raw._legendaryGroup)
    notes.push("巢穴和区域效果由主持裁定。");
  for (const [key, label] of actionGroups) {
    const items = raw[key];
    if (items == null || (Array.isArray(items) && !items.length)) {
      if (key === "action") notes.push("未列动作，请手动设定攻击方式。");
      continue;
    }
    // Names are local hints only. Never interpret entries, tags or dice formulas.
    if (!Array.isArray(items)) {
      notes.push(`${label}格式不明，请对照原文。`);
      continue;
    }
    const names = items
      .slice(0, 4)
      .map((item) =>
        plain(item?.name, 48) && !/[{}]/.test(item.name)
          ? item.name.trim()
          : "请查原文",
      );
    notes.push(
      `${label} ${items.length} 项：${names.join("、")}${items.length > 4 ? "…" : ""}`,
    );
  }
  return notes;
}

// Reading a neutral entry is fine. Importing one requires positive evidence.
export function reviewMonster(entry, edition) {
  const issues = [];
  const raw = entry?.raw;
  const source = sourceCode(entry?.source);
  const blocked = () => ({ edition, source, issues, stats: null, manual: [] });
  if (!forEdition(entry, edition) || !record(raw)) {
    issues.push("条目与本桌版次不符或缺少原始数据");
    return blocked();
  }
  const printing = printings.get(raw.edition);
  if (
    (raw.edition != null && raw.edition !== "both" && printing !== edition) ||
    (entry.edition === "both" && !books.has(source) && !printing)
  )
    issues.push("无法确认本桌版次或版次标记冲突");
  // The reader substitutes CUSTOM if the original has no source.
  if (
    !source ||
    source.length > 32 ||
    (source === "CUSTOM" && !raw.source) ||
    (raw.source !== undefined && sourceCode(raw.source) !== source)
  )
    issues.push("来源缺失或与原始记录不符");
  if (raw._copy || raw._mod)
    issues.push("模板引用尚未解析，请等资料加载完成后再试");
  if (!plain(entry.name, 64)) issues.push("名称无效");

  const hp = unconditional(raw.hp, "average");
  const ac = unconditional(Array.isArray(raw.ac) ? raw.ac[0] : raw.ac, "ac");
  const speed = unconditional(unconditional(raw.speed, "walk"), "number");
  const rating = unconditional(raw.cr ?? "", "cr");
  const cr = typeof rating === "number" ? String(rating) : rating;
  if (
    typeof cr !== "string" ||
    cr.length > 12 ||
    !/^(?:0|[1-9]\d*|1\/[248])?$/.test(cr)
  )
    issues.push("挑战等级格式无效");
  const { str, dex, con, int, wis, cha } = raw;
  for (const [label, value, min, max] of [
    ["生命上限", hp, 1, 9999],
    ["护甲 AC", ac, 1, 99],
    ["步速", speed, 0, 999],
    ["力量", str, 1, 30],
    ["敏捷", dex, 1, 30],
    ["体质", con, 1, 30],
    ["智力", int, 1, 30],
    ["感知", wis, 1, 30],
    ["魅力", cha, 1, 30],
  ]) {
    if (!Number.isInteger(value) || value < min || value > max)
      issues.push(`${label}需有无条件的整数值（${min}–${max}）`);
  }
  if (issues.length) return blocked();
  return {
    edition,
    source,
    issues,
    stats: {
      name: entry.name.trim(),
      source,
      cr,
      hp,
      ac,
      speed,
      str,
      dex,
      con,
      int,
      wis,
      cha,
    },
    manual: manualChecks(raw),
  };
}

export function monsterStats(entry, edition) {
  return reviewMonster(entry, edition).stats;
}

// Only respond to the specific embedding that started this reader. A hash-only
// navigation must not retarget an already-open choice to another table.
export function archiveBridge(frame) {
  const { hash, origin } = frame.location;
  const route = archiveRoute(hash);
  const { request, edition, picker } = route;
  const active = () =>
    frame !== frame.parent && request && frame.location.hash === hash;
  const send = (type, extra = {}) => {
    if (!active()) return false;
    frame.parent.postMessage({ type, request, edition, ...extra }, origin);
    return true;
  };
  return {
    ...route,
    mount() {
      const html = frame.document.documentElement;
      html.dataset.agencyArchive = picker ? "monster" : "reader";
      html.dataset.agencyTheme = route.theme;
      function theme(event) {
        if (
          event.source === frame.parent &&
          event.origin === origin &&
          event.data?.type === "agencyos:theme-v1" &&
          ["light", "dark"].includes(event.data.theme)
        )
          html.dataset.agencyTheme = event.data.theme;
      }
      frame.addEventListener("message", theme);
      send("dnd5e.archive.ready");
      return () => frame.removeEventListener("message", theme);
    },
    choose(entry) {
      const monster = picker && monsterStats(entry, edition);
      return !!monster && send("dnd5e.archive.monster", { monster });
    },
  };
}
