import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { builtinStarters } from "@edgehero/pi-dispatch/starter-format";
import { NODE_BUNDLE_OPTIONS } from "../bundle-options.mjs";
import { shipStarters } from "../ship-starters.mjs";
import { MANAGER_FLOW_DIRS } from "../src/portfolio-manager.mjs";

// Issue #1324: the console's package ships the built-in starters its bundles find at `../starters/` from `dist/`
// (`BUILTIN_STARTERS_DIR`). Before, it shipped none, and a released console listed no built-in starter and upgraded none.
const ADMIN = fileURLToPath(new URL("../", import.meta.url));
const WORKER_STARTERS = join(ADMIN, "..", "worker", "starters");
const PKG = JSON.parse(fs.readFileSync(join(ADMIN, "package.json"), "utf8"));
/** npm, quietly and offline: no update check, no fund or audit line. */
const NPM_ENV = { ...process.env, npm_config_update_notifier: "false", npm_config_fund: "false", npm_config_audit: "false" };

/** The package as `build.mjs` leaves it, staged in a test folder: its package.json, a bundle in dist/ and the starters it copies. */
function stage({ starters = true } = {}) {
  const dir = tempDir("pd-admin-package-");
  fs.copyFileSync(join(ADMIN, "package.json"), join(dir, "package.json"));
  fs.mkdirSync(join(dir, "dist"));
  fs.writeFileSync(join(dir, "dist", "console.mjs"), "");
  // Issue #1361: the portfolio manager's flow, as build.mjs copies it.
  shipStarters({ from: MANAGER_FLOW_DIRS[0], to: join(dir, "manager") });
  const shipped = starters ? shipStarters({ from: WORKER_STARTERS, to: join(dir, "starters") }) : [];
  return { dir, shipped };
}

test("the console's package ships every built-in starter, with starter.json and every file it names, as npm packs it (#1324)", () => {
  assert.deepEqual(PKG.files, ["dist", "skills", "starters", "manager"], "starters/ and manager/ beside dist/ and skills/");
  const { dir, shipped } = stage();
  const builtins = builtinStarters();
  assert.equal(builtins.length, 9);
  assert.deepEqual(shipped, builtins.map((b) => b.name), "every built-in starter is copied, and nothing else");
  const [packed] = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: dir, env: NPM_ENV, stdio: ["ignore", "pipe", "pipe"] }).toString());
  const files = new Set(packed.files.map((f) => f.path));
  for (const b of builtins) {
    assert.ok(!b.refused, `${b.name} reads`);
    assert.ok(files.has(`starters/${b.name}/starter.json`), `${b.name}: starter.json is packed`);
    for (const f of b.files) assert.ok(files.has(`starters/${b.name}/${f.path}`), `${b.name}: ${f.path} is packed`);
    for (const part of b.doc.parts) assert.ok(files.has(`starters/${b.name}/skills/${part.trigger.run.flow}/SKILL.md`), `${b.name}: the flow its part ${part.key} names is packed`);
    for (const [key, desk] of Object.entries(b.doc.residents ?? {})) assert.ok(files.has(`starters/${b.name}/desk/${desk.entry.command.split(" ")[1]}/SKILL.md`), `${b.name}: its desk ${key}'s skill is packed`);
  }
  assert.deepEqual([...files].filter((p) => p.startsWith("manager/")).sort(), ["manager/SKILL.md", "manager/report.mjs"], "the flow a set-up of the portfolio manager writes");
  assert.equal(MANAGER_FLOW_DIRS[1], join(ADMIN, "manager"), "which the published bundle finds beside dist/");
  assert.deepEqual([...files].filter((p) => p.startsWith("starters/") && /(^|\/)\./.test(p)), [], "no dot file");
  // The copy reads as the same starters, file for file.
  const copied = builtinStarters({ dir: join(dir, "starters") });
  assert.deepEqual(copied.map((s) => [s.name, s.files]), builtins.map((s) => [s.name, s.files]));
});

test("the bundled console, extension and sandbox monitor find the shipped starters through BUILTIN_STARTERS_DIR, from dist/ (#1324)", { timeout: 120_000 }, async () => {
  const { build } = await import("esbuild");
  // The three bundles build.mjs makes, in memory: each inlines the starter format, and so finds the starters beside dist/.
  for (const entry of ["src/console/cli.mjs", "src/index.ts", "../worker/src/sandbox-session-monitor.mjs"]) {
    const res = await build({ ...NODE_BUNDLE_OPTIONS, entryPoints: [join(ADMIN, entry)], outfile: join(ADMIN, "dist", "bundle.mjs"), write: false, logLevel: "silent" });
    assert.match(res.outputFiles[0].text, /new URL\("\.\.\/starters\/", import\.meta\.url\)/, `${entry}: BUILTIN_STARTERS_DIR is the bundle's ../starters/`);
  }
  assert.equal(fileURLToPath(new URL("../starters/", pathToFileURL(join(ADMIN, "dist", "console.mjs")))), `${join(ADMIN, "starters")}/`, "which from dist/ is the package's own starters/");
  // A bundle of the starter format itself, run from a staged package's dist/: it lists the nine there, and none without them.
  const probe = (dir) => {
    const src = join(dir, "probe.mjs");
    fs.writeFileSync(src, `import { BUILTIN_STARTERS_DIR, BUILTIN_STARTERS_RELEASE, builtinStarters } from ${JSON.stringify(join(ADMIN, "..", "worker", "src", "starter-format.mjs"))};\nconsole.log(JSON.stringify({ dir: BUILTIN_STARTERS_DIR, release: BUILTIN_STARTERS_RELEASE, names: builtinStarters().filter((s) => !s.refused).map((s) => s.name) }));\n`);
    return build({ ...NODE_BUNDLE_OPTIONS, entryPoints: [src], outfile: join(dir, "dist", "probe.mjs"), logLevel: "silent" }).then(() => JSON.parse(execFileSync(process.execPath, [join(dir, "dist", "probe.mjs")], { stdio: ["ignore", "pipe", "pipe"] }).toString()));
  };
  const shipped = stage();
  const found = await probe(shipped.dir);
  assert.equal(fs.realpathSync(found.dir), fs.realpathSync(join(shipped.dir, "starters")));
  assert.deepEqual(found.names, shipped.shipped);
  assert.equal(found.release, PKG.version, "the release the package.json beside dist/ names");
  const bare = stage({ starters: false });
  assert.deepEqual((await probe(bare.dir)).names, [], "what a released console found before: no starter at all");
});
