// Appended to the editor by card-design.mjs. Keep the same React instance,
// library navigation state and character store as the surrounding editor.
function DeskTitle({
  edition,
  level,
  saving,
  locked,
}: {
  edition: string;
  level: number;
  saving: string;
  locked: boolean;
}) {
  return (
    <div className="desk-title">
      <svg
        viewBox="0 0 24 24"
        width="30"
        height="30"
        fill="currentColor"
        shapeRendering="crispEdges"
        aria-hidden="true"
      >
        <path d="M1 4h8v1h2v1h2V5h2V4h8v16h-8v1H9v-1H1z" fill="#a85b30" />
        <path d="M2 2h7v1h2v15H9v-1H2zm20 0h-7v1h-2v15h2v-1h7z" />
        <path
          d="M4 6h5v1H4zm0 3h4v1H4zm0 3h5v1H4zm12-8h3v9l-1-1h-1l-1 1z"
          fill="#922f28"
        />
      </svg>
      <div>
        <strong>角色工坊</strong>
        <span>
          {edition} · {level ? `${level} 级` : "未选职业"}
        </span>
      </div>
      <span
        role="status"
        className="desk-save"
        data-error={saving === "保存失败"}
      >
        {locked ? "只读 · " : ""}
        {saving}
      </span>
    </div>
  );
}

function DeskCategories({
  active,
  entries,
  select,
}: {
  active: string;
  entries: [string, string][];
  select: (key: keyof typeof LIBRARY_TABS) => void;
}) {
  function choose(key: string) {
    if (Object.hasOwn(LIBRARY_TABS, key))
      select(key as keyof typeof LIBRARY_TABS);
  }
  const groups = [
    ["身世", "class", "race", "background", "feat", "size", "language"],
    ["冒险", "spell", "item", "condition", "weaponProperty", "weaponMastery"],
    ["更多", "rule", "monster", "reference", "custom", "favorites"],
  ];
  const selected = groups.find((group) => group.includes(active)) || groups[0];
  return (
    <nav className="desk-index" aria-label="资料分类">
      <div className="desk-chapters">
        {groups.map((group) => {
          const first = entries.find(([key]) => group.includes(key));
          return (
            first && (
              <button
                key={group[0]}
                type="button"
                aria-pressed={group === selected}
                onClick={() => {
                  if (group !== selected) choose(first[0]);
                }}
              >
                {group[0]}
              </button>
            )
          );
        })}
        <select
          aria-label="全部分类"
          value={active}
          onChange={(e) => choose(e.target.value)}
        >
          {entries.map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="category-tabs">
        {entries
          .filter(([key]) => selected.includes(key))
          .map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={active === key ? "active" : ""}
              aria-current={active === key ? "page" : undefined}
              onClick={() => choose(key)}
            >
              {label}
            </button>
          ))}
      </div>
    </nav>
  );
}

function DeskHint({
  kind,
  disabled,
  editing,
}: {
  kind: string;
  disabled?: string;
  editing: boolean;
}) {
  const destination: Record<string, string> = {
    class: "主要页的职业格",
    race: "主要页的种族格",
    background: "主要页的背景格",
    size: "主要页的体型格",
    spell: "法术页",
    item: "背包页",
    language: "主要页的语言栏",
    condition: "状态栏",
    feat: "专长栏",
  };
  return (
    <p className="desk-hint">
      {disabled ||
        (kind === "monster"
          ? "怪物数值可在档案馆查阅。"
          : !editing
            ? "修改身份等资料前，请先开启编辑模式。"
            : `将词条拖到${destination[kind] || "对应位置"}，或点开查看填入选项。`)}
    </p>
  );
}
