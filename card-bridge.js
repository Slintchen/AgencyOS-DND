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
export const editingSheet = embedded && params.get("edit") === "1";

function applyTheme(theme) {
  if (theme === "light" || theme === "dark")
    document.documentElement.dataset.agencyTheme = theme;
}
if (embedded) {
  applyTheme(params.get("theme") === "dark" ? "dark" : "light");
  window.addEventListener("message", (event) => {
    if (
      event.origin === location.origin &&
      event.source === parent &&
      event.data?.type === "agencyos:theme-v1"
    )
      applyTheme(event.data.theme);
  });
}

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

export function connect(snapshot) {
  if (!embedded) return;
  const reply = (data) =>
    parent.postMessage({ type: "agencyos:card-v1", ...data }, location.origin);
  let active = true;
  let busy = false;
  let openedId;
  async function receive(event) {
    const { data } = event;
    if (
      event.origin !== location.origin ||
      event.source !== parent ||
      data?.type !== "agencyos:read-v1" ||
      typeof data.request !== "string" ||
      !["review", "leave", "open", "backup", "restore"].includes(data.action)
    )
      return;
    const { request, action } = data;
    if (busy)
      return reply({ request, error: "正在处理上一项操作，请稍后再试。" });
    busy = true;
    try {
      const privateAction = action === "backup" || action === "restore";
      if (
        privateAction &&
        (!editingSheet || !openedId || data.localId !== openedId)
      )
        throw Error("请先核对原稿和桌卡的关联。");
      if (action === "open" && (!editingSheet || openedId))
        throw Error("请重新打开要编辑的桌卡。");
      if (action === "review" && editingSheet && !openedId)
        throw Error("尚未打开要编辑的桌卡。");
      const card = await snapshot(action, data, openedId);
      if (action !== "leave") {
        if (
          !card?.localId ||
          card.edition !== edition ||
          (openedId && action !== "restore" && card.localId !== openedId)
        )
          throw Error("当前角色或版本已切换，请切回原卡后再核对。");
        if (action === "open" || action === "restore") openedId = card.localId;
      }
      if (active) reply({ request, card });
    } catch (error) {
      if (active)
        reply({ request, error: error.message || "请核对当前角色。" });
    } finally {
      busy = false;
    }
  }
  window.addEventListener("message", receive);
  reply({ ready: true });
  return () => {
    active = false;
    window.removeEventListener("message", receive);
  };
}
