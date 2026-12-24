// Only bundle module code. ApiError and other SDK classes must come from the host.
import { build } from "esbuild";
import { zipSync } from "fflate";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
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
const files = {
  "module.json": await source("module.json"),
  [descriptor.entry]: outputFiles[0].contents,
  "NOTICE.md": Buffer.concat([
    await source("NOTICE.md"),
    Buffer.from("\n\nBundled Zod:\n\n"),
    await source("node_modules/zod/LICENSE"),
  ]),
  LICENSE: await source("LICENSE"),
  "README.zh-CN.md": await source("README.zh-CN.md"),
  "README.md": await source("README.md"),
};
async function addWeb(dir, prefix) {
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  )) {
    const path = resolve(dir, entry.name);
    const name = prefix + entry.name;
    if (entry.isDirectory()) await addWeb(path, name + "/");
    else if (entry.isFile()) files[name] = await readFile(path);
    else throw Error(`Unexpected web entry: ${name}`);
  }
}
await addWeb(resolve(out, "dnd-card"), "web/");
if (!descriptor.web || !files["web/index.html"]?.length) throw Error("Missing card editor");
const sizes = Object.values(files).map((f) => f.length);
if (sizes.length > 256 || sizes.reduce((a, b) => a + b, 0) > 24 * 1024 * 1024)
  throw Error("SDK unpack limit exceeded");
const bytes = zipSync(files, { mtime: new Date(2024, 0, 1) });
if (bytes.length > 8 * 1024 * 1024) throw Error("SDK upload limit exceeded");
await mkdir(out, { recursive: true });
const file = resolve(out, `${descriptor.id}.zip`);
await writeFile(file, bytes);
console.log(file, bytes.length);
