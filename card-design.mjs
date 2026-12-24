// Adapt the pinned editor at build time; never mount a second character model.
import { readFileSync } from "node:fs";

function change(source, marker, replacement) {
  if (source.split(marker).length !== 2)
    throw Error(`Check upstream editor: ${marker}`);
  return source.replace(marker, () => replacement);
}

function desk(source) {
  // Keep the upstream preloading, dialogs, permission checks and drag providers.
  // Only replace presentation boundaries, not their action handlers.
  const brand = source.match(/<a className="brand" [^\n]+?<\/a>/)?.[0];
  if (!brand) throw Error("Missing editor masthead");
  source = change(
    source,
    brand,
    `<DeskTitle edition={c.edition} level={d.level} saving={saving} locked={cardLocked || readOnly} />`,
  );
  source = change(
    source,
    '<div className="app-shell compact-layout',
    '<div className="app-shell expedition-desk compact-layout',
  );
  source = change(source, "{t('functionalPage')}</button>", "角色卡</button>");
  source = change(
    source,
    "hidden={!wikiVisible}>Wiki",
    "hidden={!wikiVisible}>档案馆 · 词条",
  );
  source = change(
    source,
    "<span className=\"eyebrow\">{t('card')}</span>",
    '<span className="desk-label">当前角色</span>',
  );
  source = change(
    source,
    "<WikiLayout hasDetail={!!detail}",
    `<WikiLayout workshop hasDetail={!!detail}`,
  );
  source = change(
    source,
    '<div><span className="eyebrow">规则资料</span><span className="wiki-source">5etools 中文站</span></div>',
    '<strong className="desk-shelf-title">档案馆 · 词条</strong>',
  );
  source = change(
    source,
    '<nav className="category-tabs" aria-label="资料分类">{Object.entries(LIBRARY_TABS)',
    "<DeskCategories active={kind} select={setKind} entries={Object.entries(LIBRARY_TABS)",
  );
  source = change(
    source,
    ".map(([key, label]) => <button key={key} className={kind === key ? 'active' : ''} onClick={() => setKind(key as keyof typeof LIBRARY_TABS)}>{label}</button>)}</nav>",
    "} />",
  );
  source = change(
    source,
    "<CatalogLoadStatus store={progressStore}",
    "<DeskHint kind={kind} disabled={dragDisabledReason} editing={editing} /><CatalogLoadStatus store={progressStore}",
  );
  return (
    source +
    "\n" +
    readFileSync(new URL("./card-design/Desk.tsx", import.meta.url), "utf8")
  );
}

function splitter(source) {
  source = change(
    source,
    "'dnd-card:workspace-split'",
    "'agencyos:desk-width'",
  );
  source = change(
    source,
    "savedWorkspaceShare(localStorage.getItem(KEY))",
    "localStorage.getItem(KEY) ? savedWorkspaceShare(localStorage.getItem(KEY)) : DEFAULT_SHEET_SHARE",
  );
  source = change(
    source,
    "import {DEFAULT_SHEET_SHARE,savedWorkspaceShare,savedWorkspaceSide,WORKSPACE_HIDDEN_KEY,",
    "const DEFAULT_SHEET_SHARE=.62, WORKSPACE_HIDDEN_KEY='agencyos:desk-side';\nimport {savedWorkspaceShare,savedWorkspaceSide,",
  );
  // Sheet links and dragging from a focused shelf must reveal the other side.
  source = change(
    source,
    " function cancel(){",
    ` useEffect(()=>{
    const showWiki=()=>setHiddenSide(side=>side==='wiki'?undefined:side);
    const showSheet=()=>setHiddenSide(side=>side==='sheet'?undefined:side);
    window.addEventListener('agency-desk-reveal', showWiki);
    window.addEventListener('entry-drag-start', showSheet);
    return ()=>{window.removeEventListener('agency-desk-reveal', showWiki);window.removeEventListener('entry-drag-start', showSheet);};
  },[]);
  function cancel(){`,
  );
  return change(
    source,
    '{hiddenSide&&resetMount&&createPortal(<button className="workspace-reset" onClick={()=>setHiddenSide(undefined)}>重置隐藏区域</button>,resetMount)}',
    `{resetMount&&createPortal(<div className="desk-layout" role="group" aria-label="工作区布局">
    <button aria-pressed={hiddenSide==='wiki'} onClick={()=>setHiddenSide('wiki')}>仅角色卡</button>
    <button aria-pressed={!hiddenSide} onClick={()=>setHiddenSide(undefined)}>双栏</button>
    <button aria-pressed={hiddenSide==='sheet'} onClick={()=>setHiddenSide('sheet')}>仅词条</button>
    </div>,resetMount)}
    {hiddenSide&&resetMount&&createPortal(<button className="workspace-reset" onClick={()=>setHiddenSide(undefined)}>恢复双栏</button>,resetMount)}`,
  );
}

function reading(source) {
  source = change(
    source,
    "WikiLayout({children,hasDetail=false,readingKey}:{children:ReactNode;",
    "WikiLayout({children,hasDetail=false,readingKey,workshop=false}:{workshop?:boolean;children:ReactNode;",
  );
  source = change(
    source,
    "setColumns(node.clientWidth>=WIKI_COLUMNS_MIN_WIDTH)",
    "setColumns(!workshop&&node.clientWidth>=WIKI_COLUMNS_MIN_WIDTH)",
  );
  source = change(
    source,
    "const [mode,setMode]=useState<ReadingMode>",
    "const [readingMode,setMode]=useState<ReadingMode>",
  );
  source = change(
    source,
    "function choose(next:ReadingMode)",
    "const mode:ReadingMode=workshop?'entry':readingMode;\n function choose(next:ReadingMode)",
  );
  source = change(
    source,
    '<nav className="wiki-reading-nav"',
    '{!workshop&&<nav className="wiki-reading-nav"',
  );
  return change(source, "</details></nav>", "</details></nav>}");
}

export default function plugin() {
  return {
    name: "agencyos-expedition-desk",
    enforce: "pre",
    transform(code, id) {
      if (id.endsWith("/src/ui/App.tsx")) {
        // A previous entry may have left a compact tab in full-reader mode.
        // A fill request opens the list, except for the class-specific route.
        code = change(
          code,
          "function browse(kind: Kind | 'size',parent?:Entry) {",
          "function browse(kind: Kind | 'size',parent?:Entry) { window.dispatchEvent(new Event('agency-desk-reveal'));",
        );
        code = change(
          code,
          "setKind(kind); if (kind === 'subclass')",
          "setKind(kind); if(kind!=='subclass')setDetail(undefined); if (kind === 'subclass')",
        );
        code = change(
          code,
          "function inspect(entry: Entry, push = true, from?:keyof typeof LIBRARY_TABS) {",
          "function inspect(entry: Entry, push = true, from?:keyof typeof LIBRARY_TABS) { if(!from)window.dispatchEvent(new Event('agency-desk-reveal'));",
        );
        return desk(code);
      }
      if (id.endsWith("/src/ui/WikiLayout.tsx")) return reading(code);
      if (id.endsWith("/src/ui/WorkspaceSplitter.tsx")) return splitter(code);
      if (id.endsWith("/src/ui/Overview.tsx")) {
        // Only change the responsive screen composition; leave A4/export intact.
        code = change(
          code,
          '<div className="screen-summary">{identity}<ScreenAbilities',
          '<div className="screen-summary"><h3 className="desk-section">身份与出身</h3>{identity}<h3 className="desk-section desk-stats">属性与熟练</h3>{abilityBuilderBar}<ScreenAbilities',
        );
        code = change(
          code,
          '<div className="screen-actions"><div className="screen-vitals">',
          '<div className="screen-actions"><h3 className="desk-section desk-actions">生命与行动</h3><div className="screen-vitals">',
        );
        return change(
          code,
          "</div>{quickbar}{featuresCell}{spellCell}{heritageCell}",
          `</div>
          {editing && <section className="desk-checklist" aria-label="建卡清单">
            <div><strong>建卡清单</strong><small>点选查阅 · 可拖入卡面</small></div>
            {(['class','race','background','feat','spell','item'] as const).map(key=>{
              const rows=selected([key]);
              return <DropZone key={key} kinds={[key]} rejectReason="请拖到对应的填写格。" onReceive={entry=>addEntry(entry)}>
              <button type="button" onClick={()=>browse(key)} data-filled={!!rows.length}>
                <span aria-hidden="true">{rows.length?'✓':'＋'}</span>{KIND_LABELS[key]}
                <small>{rows.length===1?rows[0].entry.name:rows.length ? rows.length+' 项':'查阅'}</small>
              </button></DropZone>;
            })}
          </section>}
          {featuresCell}{heritageCell}{spellCell}{quickbar}`,
        );
      }
      if (id.endsWith("/src/ui/entryDragIntent.ts"))
        return change(
          code,
          "if(preservePage)return;",
          "if(preservePage)return;\n  if(['class','subclass','background','race'].includes(entry.kind)||entry.raw._category==='size')return '主要';",
        );
      if (id.endsWith("/src/platform/appearance.ts")) {
        // Explicitly saved upstream defaults are not custom colours. Keep real
        // overrides per token, without rewriting storage or discarding previews.
        return change(
          code,
          "const night=document.documentElement.dataset.suiteNight==='true';",
          `const night=document.documentElement.dataset.suiteNight==='true';
  for (const [group,definitions] of [['ui',UI_COLORS],['wiki',WIKI_COLORS]] as const) {
    for (const [key,definition] of Object.entries(definitions)) {
      const color=value[group][key], token='--'+group+'-'+key;
      if(color&&color.toLowerCase()!==definition[1].toLowerCase()) document.body?.style.setProperty(token,color);
      else document.body?.style.removeProperty(token);
    }
  }`,
        );
      }
    },
  };
}
