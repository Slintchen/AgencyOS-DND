// Only bundle module code. ApiError and other SDK classes must come from the host.
import { build } from "esbuild";
import { zipSync } from "fflate";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const out = resolve(root, "dist");
const source = (name) => readFile(resolve(root, name));
const descriptor = JSON.parse(await source("module.json"));
const { outputFiles } = await build({
  absWorkingDir: root,
  entryPoints: ["index.ts"],
  target: "node22",
  format: "esm",
  platform: "node",
  external: ["@agencyos/module-sdk"],
  bundle: true,
  write: false,
});
const bytes = zipSync(
  {
    "module.json": await source("module.json"),
    [descriptor.entry]: outputFiles[0].contents,
    "NOTICE.md": await source("NOTICE.md"),
    LICENSE: await source("LICENSE"),
    "README.zh-CN.md": await source("README.zh-CN.md"),
    "README.md": await source("README.md"),
  },
  { mtime: new Date(2024, 0, 1) },
);
await mkdir(out, { recursive: true });
const file = resolve(out, `${descriptor.id}.zip`);
await writeFile(file, bytes);
console.log(file, bytes.length);
