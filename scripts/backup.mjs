import { mkdirSync, existsSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

const directory = resolve(process.argv[2] || "backups");
mkdirSync(directory, { recursive: true, mode: 0o700 });
const file = join(directory, "xmas-tree-" + new Date().toISOString().replace(/[:.]/g, "-") + ".sql");
if (existsSync(file)) throw new Error("Backup path already exists");
const cli = resolve("node_modules/wrangler/bin/wrangler.js");
const result = spawnSync(process.execPath, [cli, "d1", "export", "xmas-tree", "--remote", "--output", file], {
  stdio: "inherit", windowsHide: true,
});
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
