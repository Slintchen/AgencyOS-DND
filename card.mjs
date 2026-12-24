// Keep the pinned upstream checkout intact. Fail builds on changes to integration points.
import { build } from "./upstream/node_modules/vite/dist/node/index.js";
import { resolve } from "node:path";
import library from "./card-library.mjs";
import design from "./card-design.mjs";
import { cp, writeFile } from "node:fs/promises";
const out = resolve("dist/dnd-card");
process.chdir("upstream");
const patched = new Set();
function replace(code, marker, text) {
  if (code.split(marker).length !== 2) throw Error(`Check upstream: ${marker}`);
  return code.replace(marker, () => text);
}
await build({
  mode: "standalone",
  // Dedicated generated output: stale hashed chunks must not enter the SDK archive.
  base: "./",
  resolve: {
    alias: {
      "agency-card-bridge": resolve("../card-bridge.js"),
      "agency-card-seed": resolve("../card-seed.js"),
      "agency-card-skin": resolve("../card-dungeon.css"),
    },
  },
  build: { outDir: out, emptyOutDir: true },
  plugins: [
    {
      name: "agencyos-handoff",
      enforce: "pre",
      transform(code, id) {
        if (id.endsWith("/src/main.tsx")) {
          patched.add("skin");
          return code + `\nimport 'agency-card-skin';\n`;
        }
        if (id.endsWith("/platform/appearance.ts")) {
          patched.add("palette");
          const marker =
            "const night=document.documentElement.dataset.suiteNight==='true';";
          return replace(
            code,
            marker,
            marker +
              "document.documentElement.toggleAttribute('data-agency-palette',!!(Object.keys(value.ui).length||Object.keys(value.wiki).length));",
          );
        }
        if (id.endsWith("/ui/PaperFrame.tsx")) {
          patched.add("paper");
          const marker =
            "data-character-id={character.id} data-active-sheet={active}";
          return replace(
            code,
            marker,
            `data-agency-custom-card={character.palette||character.componentPalette||capturing?'':undefined} ${marker}`,
          );
        }
        if (id.endsWith("/ui/sheetDisplay.ts")) {
          patched.add("display");
          code = replace(
            code,
            "const key='dnd-card-sheet-display';",
            "const key=embedded?'agency-card-display':'dnd-card-sheet-display';",
          );
          return (
            `import {embedded} from 'agency-card-bridge';\n` +
            replace(
              code,
              "return localStorage.getItem(key)==='screen'?'screen':'a4';",
              "const mode=localStorage.getItem(key);return mode==='screen'||(!mode&&embedded)?'screen':'a4';",
            )
          );
        }
        if (id.endsWith("/platform/workspaceIdentity.ts")) {
          patched.add("book");
          return (
            `import {book} from 'agency-card-bridge';\n` +
            replace(
              code,
              "workspaceNamespace({qqRoom,workbenchSession,standalone,automationDevelopment});",
              "book(workspaceNamespace({qqRoom,workbenchSession,standalone,automationDevelopment}));",
            )
          );
        }
        if (id.endsWith("/ui/App.tsx")) {
          patched.add("app");
          code = replace(
            code,
            "const [entries, setEntries] = useState<Entry[]>([]);",
            "const [entries, setEntries] = useState<Entry[]>(()=>initialCatalog(embedded,initialEdition));",
          );
          code = replace(
            code,
            "const catalogRef = useRef(new Map<string, Entry>());",
            "const catalogRef = useRef(useMemo(()=>new Map(entries.map(e=>[e.id,e])),[]));",
          );
          code = replace(
            code,
            "const first = createLocalCharacter();",
            "const first = createLocalCharacter(initialEdition);",
          );
          code = replace(
            code,
            "useState(()=>(standalone||inWorkbench)&&",
            "useState(()=>!embedded&&(standalone||inWorkbench)&&",
          );
          code = replace(
            code,
            "useState(rulesSetupComplete)",
            "useState(()=>embedded||rulesSetupComplete())",
          );
          code = replace(
            code,
            "try{return localStorage.getItem('dnd-card:editing')",
            "if(embedded)return true;try{return localStorage.getItem('dnd-card:editing')",
          );
          code = replace(
            code,
            "try{localStorage.setItem('dnd-card:editing'",
            "if(embedded)return;try{localStorage.setItem('dnd-card:editing'",
          );
          code = replace(
            code,
            "if(startupComplete)void registerOffline",
            "if(startupComplete&&!embedded)void registerOffline",
          );
          code = replace(
            code,
            "CloudSaveProvider enabled={standalone",
            "CloudSaveProvider enabled={!embedded&&standalone",
          );
          code = replace(
            code,
            '<span className="header-group header-group-account">',
            '<span className="header-group header-group-account" style={embedded?{display:"none"}:undefined}>',
          );
          code = replace(
            code,
            ">源码 ↗</a>",
            '>上游源码 ↗</a><a href="https://github.com/Slintchen/AgencyOS-DND" target="_blank" rel="noreferrer">改版源码 ↗</a>',
          );
          const marker = "  if (!workspace || !c || !d) return <main";
          return (
            `import {embedded,initialEdition,editingSheet,connect} from 'agency-card-bridge';
             import {initialCatalog,openCard,projectCard,restoreCard} from 'agency-card-seed';
             import {flushSync} from 'react-dom';\n` +
            replace(
              code,
              marker,
              `
  const latestSnapshot=useRef(null);
  const [awaitingCard,setAwaitingCard]=useState(editingSheet);
  useLayoutEffect(()=>{
    latestSnapshot.current=async (action,data,expectedId)=>{
      if(modal||editingResource||announcement||document.querySelector('dialog[open]'))throw Error('请先完成或关闭编辑器内的弹窗。');
      if(pendingRuntimeEdits.current.length)throw Error('正在应用角色调整，请稍后重试。');
      const current=workspaceRef.current;
      snapshotWriter.current.flush();
      await queue.current;
      if(saveFailed.current||pendingSaves.current||restoredWorkspacePendingSave.current)throw Error('本机草稿尚未保存，请先核对或备份。');
      if(action==='leave')return null;
      if(!writable.current)throw Error('另一标签页正在编辑，请关闭该页后再试。');
      if(!c||!d||workspace!==current||workspaceRef.current!==current||current.activeId!==c.id)throw Error('角色已变化，请重新核对。');
      if(expectedId && expectedId!==c.id)throw Error('当前角色已切换，请切回原卡后再核对。');
      if(action==='backup')return {localId:c.id,edition:c.edition,json:JSON.stringify(validateCharacter(JSON.parse(JSON.stringify(c))))};
      if(action==='open'||action==='restore'){
        const next=action==='restore'?restoreCard(current,parseFile(data.json),initialEdition):openCard(current,data,initialEdition,createLocalCharacter,allEntries);
        if(next!==current){
          flushSync(()=>{
            if(!persist(next))throw Error('无法写入本机角色簿。');
            setSheetPage('主要');setTab('sheet');setEditing(true);
          });
        }
        const opened=await latestSnapshot.current('review',null,next.activeId);
        setAwaitingCard(false);
        return opened;
      }
      return {...projectCard(c,d,true),localId:c.id};
    };
  });
  const canReadBook=!!(workspace&&c&&d&&startupComplete);
  useEffect(()=>canReadBook?connect((...args)=>latestSnapshot.current(...args)):undefined,[canReadBook]);
  if(awaitingCard&&workspace&&c&&d)return <main className="startup"><p>正在打开要编辑的桌卡…</p></main>;
` + marker,
            )
          );
        }
        if (!id.endsWith("/ui/CharacterManager.tsx")) return;
        const marker =
          '<button type="button" className="icon-button" title="导出这张卡的 JSON 备份"';
        if (!code.includes(marker))
          throw Error("Check upstream export control");
        patched.add("export");
        return (
          `import { evaluate as agencyStats } from '../core/engine'; import {projectCard} from 'agency-card-seed';\n` +
          code.replace(
            marker,
            `<button type="button" disabled={busy} title="导出桌用数据，不含笔记、图片和规则正文" onClick={()=>void act('readCards',async()=>{
      const card=(await read([row.id]))[0], stats=agencyStats(card);
      download('AgencyOS.json',projectCard(card,stats,true));
    })}>AgencyOS</button>` + marker,
          )
        );
      },
    },
    library(),
    design(),
  ],
});
if (patched.size !== 7) throw Error("Missing editor integration");
await cp("LICENSE", resolve(out, "LICENSE.txt"));
await cp("../NOTICE.md", resolve(out, "NOTICE.md"));
await writeFile(
  resolve(out, "README.txt"),
  "DND Card Web · FullPeople · Noncommercial Share-Alike 1.0. See LICENSE.txt and NOTICE.md. Source: https://github.com/Slintchen/AgencyOS-DND",
);
