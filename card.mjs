// Build FullPeople's standalone editor + Wiki unchanged except for a local export button and attribution.
import { build } from "./upstream/node_modules/vite/dist/node/index.js";
import { resolve } from "node:path";
import { cp, writeFile } from "node:fs/promises";
const out = resolve("dist/dnd-card");
process.chdir("upstream");
let patched = false;
await build({
  mode: "standalone",
  build: { outDir: out },
  plugins: [
    {
      name: "agencyos-handoff",
      enforce: "pre",
      transform(code, id) {
        if (!id.endsWith("/ui/CharacterManager.tsx")) return;
        const marker =
          '<button type="button" className="icon-button" title="导出这张卡的 JSON 备份"';
        if (!code.includes(marker)) throw Error("Check upstream export control");
        patched = true;
        return (
          `import { evaluate as agencyStats } from '../core/engine';\n` +
          code.replace(
            marker,
            `<button type="button" disabled={busy} title="导出桌用数据，不含笔记、图片和规则正文" onClick={()=>void act('readCards',async()=>{
      const card=(await read([row.id]))[0], stats=agencyStats(card);
      const classes=card.selections.filter(s=>s.entry.kind==='class').map(s=>s.entry.english||s.entry.name);
      download('AgencyOS.json',{format:'agencyos-table-v1',name:card.name,edition:card.edition,classes,level:stats.level,abilities:stats.abilities,skills:Object.fromEntries(Object.entries(stats.skills).map(([key,v])=>[key,v.expertise?'expert':v.proficient?'trained':'none']))});
    })}>AgencyOS</button>` + marker,
          )
        );
      },
      transformIndexHtml() {
        return [
          {
            tag: "aside",
            injectTo: "body",
            attrs: {
              style:
                "position:fixed;bottom:0;left:0;z-index:80;background:#fff3d2;color:#211a16;font:12px sans-serif;padding:3px",
            },
            children:
              'FullPeople · <a href="https://github.com/FullPeople/DND-card-web">上游</a> · <a href="https://github.com/Slintchen/AgencyOS-DND">改版源码</a> · <a href="./LICENSE.txt">非商用共享许可</a>',
          },
        ];
      },
    },
  ],
});
if (!patched) throw Error("Missing export control");
await cp("LICENSE", resolve(out, "LICENSE.txt"));
await cp("../NOTICE.md", resolve(out, "NOTICE.md"));
await writeFile(
  resolve(out, "README.txt"),
  "DND Card Web · FullPeople · Noncommercial Share-Alike 1.0. See LICENSE.txt and NOTICE.md. Source: https://github.com/Slintchen/AgencyOS-DND",
);
