// Mount the pinned FullPeople reader instead of loading the workspace in read-only mode.
// Fail on a changed integration point rather than quietly shipping an editor in an archive.
function patch(code, marker, replacement) {
  if (code.split(marker).length !== 2)
    throw Error(`Check upstream Wiki: ${marker}`);
  return code.replace(marker, () => replacement);
}

function reader(code) {
  const replace = (marker, value) => {
    code = patch(code, marker, value);
  };
  replace(
    "export default function WikiApp(){",
    `
import './wiki.css';
import '../../../card-library/archive.css';
import {archiveBridge,forEdition,monsterStats} from '../../../card-library/archive.js';
const archive=archiveBridge(window);
export default function WikiApp(){
 useLayoutEffect(archive.mount,[]);`,
  );
  replace(
    "'dnd-wiki-library-v1'",
    "'agencyos-archive-v1:'+(archive.picker?archive.edition:'reader')",
  );
  // Keep the embedding identity during history navigation, but never copy its request ID.
  replace("url.search='';url.hash='';", "url.search='';");
  replace(
    "pageUrl(detail?.id||'',kind,edition,state.focus).href",
    "pageUrl(detail?.id||'',kind,edition,state.focus).href.split('#')[0]+'#archive=1'",
  );
  replace(
    "return {entry:query.get('entry')",
    `if(archive.picker)return {entry:'',reference:'',referenceKind:'',section:undefined,tab:'monster',edition:archive.edition};return {entry:query.get('entry')`,
  );
  replace(
    "query.get('edition')!:'all'",
    "query.get('edition')!:archive.edition",
  );
  replace(
    "useState<Entry[]>(SIZE_ENTRIES),catalog=useRef(new Map(SIZE_ENTRIES.map",
    "useState<Entry[]>(archive.picker?[]:SIZE_ENTRIES),catalog=useRef(new Map((archive.picker?[]:SIZE_ENTRIES).map",
  );
  replace(
    "batch.forEach(entry=>catalog.current.set(entry.id,entry));",
    `if(archive.picker)batch=batch.filter(entry=>forEdition(entry,archive.edition));if(!batch.length)return;batch.forEach(entry=>catalog.current.set(entry.id,entry));`,
  );
  replace(
    "entry=>wikiEditionAllows(entry,profile,edition)",
    "entry=>entry.kind==='monster'&&edition!=='all'?forEdition(entry,edition):wikiEditionAllows(entry,profile,edition)",
  );
  replace(
    "const url=pageUrl(entry?.id",
    "if(archive.picker)return;const url=pageUrl(entry?.id",
  );
  replace(
    "const value=event.target.value;setEdition(value);const url=pageUrl(detail?.id||'',kind,value,state.focus);",
    "const value=event.target.value;setEdition(value);library.setDetail(undefined);const url=pageUrl('',kind,value);",
  );
  replace("setTarget({...target,edition:value})", "setTarget(route())");
  replace(
    '<select aria-label="资料版本"',
    '<select disabled={archive.picker} aria-label="资料版本"',
  );
  replace(
    '<nav className="category-tabs"',
    '<nav hidden={archive.picker} className="category-tabs"',
  );
  replace("<WikiRawDetails key={`raw:${detail.id}`} entry={detail}/>", "");
  const header = code.match(
    /<header className="wiki-reader-header">.*?<\/header>/,
  )?.[0];
  if (!header) throw Error("Check upstream Wiki: reader header");
  replace(
    header,
    `<header className="wiki-reader-header">
    <strong>{archive.picker?'怪物图鉴 · '+archive.edition:'档案馆'}</strong>
    <span className="archive-credit"><a href="https://github.com/FullPeople/DND-card-web" target="_blank" rel="noreferrer">FullPeople</a> · <a href="https://github.com/Slintchen/AgencyOS-DND" target="_blank" rel="noreferrer">改版源码</a> · <a href="./LICENSE.txt" target="_blank" rel="noreferrer">非商用许可</a></span>
    <nav><button onClick={()=>void load(true)} disabled={loading}>{loading?'读取中…':'更新资料'}</button></nav>
  </header>`,
  );
  replace(
    "<button onClick={()=>void copyLink()}>复制链接</button>",
    `{archive.picker ? monsterStats(detail,archive.edition)
    ? <button className="archive-pick" onClick={()=>{if(!archive.choose(detail))setNotice('选择请求已失效，请从桌内重新打开图鉴。');}}>选用此怪物</button>
    : <span role="status">基础数值不完整，请手动创建。</span>
    : <button onClick={()=>void copyLink()}>复制链接</button>}`,
  );
  replace(
    "onClick={()=>history.back()}",
    "onClick={()=>archive.picker?library.back():history.back()}",
  );
  return code;
}

export default function plugin() {
  return {
    name: "agencyos-archive",
    enforce: "pre",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        return patch(
          html,
          "const skipIntro=",
          "const skipIntro=new URLSearchParams(location.hash.slice(1)).has('archive')||",
        );
      },
    },
    transform(code, id) {
      if (id.endsWith("/src/main.tsx")) {
        code = patch(
          code,
          "const App=viewer?",
          `import {archiveRoute} from '../../card-library/archive.js';
          const archive=archiveRoute(location.hash);
          const App=archive?lazy(()=>import('./wiki/WikiApp')):viewer?`,
        );
        code = patch(
          code,
          "{viewer?<StartupReady>",
          "{archive||viewer?<StartupReady>",
        );
        return patch(code, "{viewer?app:", "{archive||viewer?app:");
      }
      if (id.endsWith("/src/wiki/WikiApp.tsx")) return reader(code);
      if (id.endsWith("/src/ui/WikiLayout.tsx")) {
        // The picker has one category and no global-search box. Keep the upstream
        // slash shortcut pointing at a usable field even on compact viewports.
        return patch(
          code,
          "?'.global-search input':",
          "?(document.documentElement.dataset.agencyArchive==='monster'?'.category-search-control input':'.global-search input'):",
        );
      }
      if (id.endsWith("/src/data/catalog.ts")) {
        // The full catalog includes hundreds of files. Show the selected edition's
        // core monsters first; keep upstream's normal copy/template resolution pass.
        return patch(
          code,
          "paths.sort((a, b) => pathTier(a) - pathTier(b));",
          `
          const query = new URLSearchParams(globalThis.location?.hash?.slice(1));
          const first = query.get('archive')==='monster' ? 'data/bestiary/bestiary-'+(query.get('edition')==='2014'?'mm':'xmm')+'.json' : '';
          paths.sort((a,b)=>(a===first?-2:pathTier(a))-(b===first?-2:pathTier(b)));`,
        );
      }
    },
  };
}
