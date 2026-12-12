// Exercises the actual Wrangler migration ledger against an isolated, local-only D1.
import assert from "node:assert/strict";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";

mkdirSync(".wrangler", { recursive: true });
const dir = mkdtempSync(resolve(".wrangler", "upgrade-"));
const config = join(dir, "wrangler.toml");
const state = join(dir, "state");
const cli = resolve("node_modules/wrangler/bin/wrangler.js");
writeFileSync(config, `name="phase-a-local-rehearsal"
compatibility_date="2026-12-01"
[[d1_databases]]
binding="DB"
database_name="xmas-tree"
database_id="00000000-0000-4000-a000-000000000000"
migrations_dir="migrations"
`);
cpSync("migrations", join(dir, "migrations"), { recursive: true });

function run(args, fail = false) {
  const res = spawnSync(process.execPath, [cli, "d1", ...args, "--local", "--config", config, "--persist-to", state], {
    encoding: "utf8", windowsHide: true, env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER:"true" },
  });
  if (res.error) throw res.error;
  if (fail) assert.notEqual(res.status, 0, "fault injection was not detected");
  else assert.equal(res.status, 0, (res.stdout + res.stderr).slice(-1800));
  return res.stdout;
}
const sql = (statement) => JSON.parse(run(["execute","xmas-tree","--command",statement,"--json"]))[0].results;
const apply = fail => run(["migrations","apply","xmas-tree"],fail);
run(["execute","xmas-tree","--file",resolve("schema.sql")]);
sql("INSERT INTO trees(id,name,owner_hash,email,notify,created_at) VALUES('OldTree1','原来的树','hash','fixture@example.test',1,1)");
sql("INSERT INTO messages(tree_id,author,content,style,created_at) VALUES('OldTree1','朋友','春节 👨‍👩‍👧‍👦',0,2)");
apply(false);
const baseline = sql("SELECT name FROM d1_migrations ORDER BY id");
const count = readdirSync("migrations").filter(name => name.endsWith(".sql")).length;
assert.equal(baseline.length, count);
const before = sql("SELECT name,email,email_verified_at FROM trees");
assert.deepEqual(before,[{name:"原来的树",email:"fixture@example.test",email_verified_at:null}]);
assert.equal(sql("SELECT content FROM messages")[0].content,"春节 👨‍👩‍👧‍👦");
assert.equal(sql("SELECT count(*) AS n FROM legacy_lengths")[0].n,1);
apply(false);
assert.deepEqual(sql("SELECT name FROM d1_migrations ORDER BY id"),baseline);
const failure = join(dir,"migrations",String(count+1).padStart(4,"0") + "_fixture_only.sql");
writeFileSync(failure, "CREATE TABLE probe (id INTEGER); INSERT INTO missing_fixture_table VALUES (1);");
apply(true);
assert.deepEqual(sql("SELECT name FROM sqlite_master WHERE name='probe'"),[]);
assert.deepEqual(sql("SELECT name FROM d1_migrations ORDER BY id"),baseline);
writeFileSync(failure,"CREATE TABLE probe (id INTEGER);");
apply(false);
assert.equal(sql("SELECT count(*) AS n FROM d1_migrations")[0].n,count+1);
assert.deepEqual(sql("SELECT name,email,email_verified_at FROM trees"),before);
console.log("Local D1: original schema and Unicode rows preserved, upgrade, replay, failed migration rollback and corrected retry passed.");
