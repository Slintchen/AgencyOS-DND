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

export function forEdition(entry, edition) {
  if (entry?.kind !== "monster" || !editions.includes(edition)) return false;
  // The generic reader treats monsters as system-neutral, even MM and XMM.
  // Normalized catalog entries retain the actual printing and source identity.
  return (
    (entry.edition === "both" || entry.edition === edition) &&
    (entry.source !== "MM" || edition === "2014") &&
    (entry.source !== "XMM" || edition === "2024")
  );
}

const numberIn = (value, min, max) =>
  Number.isInteger(value) && value >= min && value <= max;
const plain = (s, max) =>
  typeof s === "string" && s.length <= max && !/[<>\p{Cc}\p{Cf}]/u.test(s);

export function monsterStats(entry, edition) {
  if (!forEdition(entry, edition) || !entry.raw) return null;
  const { name, source, raw } = entry;
  const base = Array.isArray(raw.ac) ? raw.ac[0] : raw.ac;
  const ac = base?.ac ?? base;
  const hp = raw.hp?.average ?? raw.hp;
  const walk = raw.speed?.walk ?? raw.speed;
  const speed = walk?.number ?? walk;
  const challenge = raw.cr?.cr ?? raw.cr ?? "";
  const cr = typeof challenge === "number" ? String(challenge) : challenge;
  const { str, dex, con, int, wis, cha } = raw;
  if (
    !plain(name, 64) ||
    !name.trim() ||
    !plain(source, 32) ||
    !plain(cr, 12) ||
    !/^(?:\d+|1\/[248])?$/.test(cr) ||
    !numberIn(ac, 1, 99) ||
    !numberIn(hp, 1, 9999) ||
    !numberIn(speed, 0, 999) ||
    ![str, dex, con, int, wis, cha].every((score) => numberIn(score, 1, 30))
  )
    return null;
  return {
    name: name.trim(),
    source: source.trim(),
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
  };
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
