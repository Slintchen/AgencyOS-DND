// Loaded only inside the FullPeople build. No platform session or HTTP calls.
const params = new URLSearchParams(location.hash.slice(1));
const scope = params.get("book");
const edition = params.get("edition");
export const embedded =
  window.parent !== window &&
  /^[-a-f0-9]{36}$/.test(scope || "") &&
  ["2014", "2024"].includes(edition) &&
  !location.search;
export const initialEdition = embedded ? edition : "2024";

export function book(original) {
  if (!embedded) return original;
  const database = `agencyos-dnd:${scope}:${edition}`;
  return {
    ...original,
    database,
    editorLock: database,
    cacheDatabase: database,
  };
}

export function projectCard(card, stats) {
  const selections = card.selections.filter((s) => s.entry.kind === "class");
  return {
    format: "agencyos-table-v1",
    name: card.name,
    edition: card.edition,
    classes: selections.map((s) => s.entry.english || s.entry.name),
    classLevels: selections.map((s) => s.level),
    level: stats.level,
    abilities: stats.abilities,
    skills: Object.fromEntries(
      Object.entries(stats.skills).map(([key, v]) => [
        key,
        v.expertise ? "expert" : v.proficient ? "trained" : "none",
      ]),
    ),
  };
}

export function connect(snapshot) {
  if (!embedded) return;
  const reply = (data) =>
    parent.postMessage({ type: "agencyos:card-v1", ...data }, location.origin);
  let active = true;
  async function receive(event) {
    const { data } = event;
    if (
      event.origin !== location.origin ||
      event.source !== parent ||
      data?.type !== "agencyos:read-v1" ||
      typeof data.request !== "string" ||
      !["review", "leave"].includes(data.action)
    )
      return;
    const request = data.request;
    try {
      const card = await snapshot(data.action);
      if (active) reply({ request, card });
    } catch (error) {
      if (active)
        reply({ request, error: error.message || "请核对当前角色。" });
    }
  }
  window.addEventListener("message", receive);
  reply({ ready: true });
  return () => {
    active = false;
    window.removeEventListener("message", receive);
  };
}
