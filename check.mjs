// The SDK is still delivered with AgencyOS. Point both tsx and tsc at the same sources
// as the host, so instanceof ApiError works without publishing an extra SDK copy.
import { spawnSync } from "node:child_process";
import { access, unlink, writeFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));
const server = resolve(process.env.AGENCYOS_ROOT || "../AgencyOS", "apps/server/src");
await access(resolve(server, "sdk/index.ts"));
const config = resolve(root, `.tsconfig-${process.pid}.json`);
const mode = process.argv[2];
const integration = mode === "integration";
if (
  integration &&
  !/^mongodb:\/\/(127\.0\.0\.1|localhost):\d+\/?$/.test(process.env.TEST_MONGODB_URI || "")
)
  throw Error("Set TEST_MONGODB_URI to a disposable local MongoDB (mongodb://127.0.0.1:PORT)");
const paths = {
  "@agencyos/module-sdk": [resolve(server, "sdk/index.ts")],
  "@host/app": [resolve(server, "app.ts")],
  "@host/sheets": [resolve(server, "sdk/sheets.ts")],
};
const compilerOptions = {
  target: "ES2022",
  module: "NodeNext",
  moduleResolution: "NodeNext",
  strict: true,
  esModuleInterop: true,
  skipLibCheck: true,
  resolveJsonModule: true,
  noEmit: true,
  paths,
};
const files = (await readdir("test")).filter(
  (f) => /\.test\.[jt]s$/.test(f) && (f === "fifth.test.ts") === integration,
);
const args =
  mode === "types"
    ? ["node_modules/typescript/bin/tsc", "-p", config]
    : ["--import", "tsx", "--test", ...files.map((f) => `test/${f}`)];
await writeFile(config, JSON.stringify({ compilerOptions, include: ["*.ts", "test/*.ts"] }), {
  flag: "wx",
});
try {
  const result = spawnSync(process.execPath, args, {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, TSX_TSCONFIG_PATH: config },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  await unlink(config);
}
