import * as nodeFsForGuard from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { existsSync, linkSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { DEVICE_STORE_GUARD, JUDGED_COMMAND_TOOLS, LOGIN_CODES_GUARD, PATH_WRITE_TOOLS, PI_UNICODE_SPACES, UNJUDGED_TOOLS, envNamedFiles, guardedTargets, insideDirectory, legacyResolveToCwd, makeWriteGuard, piReadCandidates, piResolveToCwd, readSmallRegularFile, targetIdentity } from "../src/write-guard.mjs";
import { execFileSync, spawnSync } from "node:child_process";

// The operator session's write guard (issue #504 part C, admin/src/write-guard.mjs). The guarded files are real files
// in a temp deployment, so links, case and the not-yet-existing rules are judged by the real filesystem.

// The package root (its main entry is dist/index.js), so the paths below read as they do in the package.
const piDir = join(fileURLToPath(new URL(".", import.meta.resolve("@earendil-works/pi-coding-agent"))), "..");
const piDist = (rel) => join(piDir, rel);
const piSource = (rel) => readFileSync(piDist(rel), "utf8");

function deployment({ create = ["envelope.json", "projects.json", "scoped-limits.json", "triggers.json", "settings.json"] } = {}) {
  const dir = tempDir("pd-guard-");
  const names = { envelope: "envelope.json", projects: "projects.json", limits: "scoped-limits.json", triggers: "triggers.json", settings: "settings.json" };
  const path = Object.fromEntries(Object.entries(names).map(([k, n]) => [k, join(dir, n)]));
  for (const n of create) writeFileSync(join(dir, n), "{}\n");
  const guarded = [
    { path: path.envelope, label: "the allocation envelope (PI_ENVELOPE_FILE)", tool: "dispatch_envelope_set" },
    { path: path.projects, label: "projects.json (PI_PROJECTS_FILE)", tool: "dispatch_project_add" },
    { path: path.limits, label: "scoped-limits.json (PI_SCOPED_LIMITS_FILE)", tool: "dispatch_limit_add" },
    { path: path.triggers, label: "triggers.json (PI_TRIGGERS_FILE)", tool: "dispatch_trigger_add" },
    { path: path.settings, label: "the settings overlay (PI_SETTINGS_FILE)", tool: "dispatch_set" },
  ];
  return { dir, path, guard: makeWriteGuard({ guardedFiles: () => guarded, home: dir }) };
}
const write = (path, extra = {}) => ({ type: "tool_call", toolName: "write", toolCallId: "c1", input: { path, content: "x" }, ...extra });
const edit = (path) => ({ type: "tool_call", toolName: "edit", toolCallId: "c2", input: { path, edits: [{ oldText: "{}", newText: "[]" }] } });

// ── pinned against pi 0.99.1 ────────────────────────────────────────────────────────────────────────────────────────

test("the judged tool set is exactly pi's built-in tool set, each classified (dist/core/tools allToolNames)", async () => {
  const { allToolNames } = await import(pathToFileURL(piDist("dist/core/tools/index.js")).href);
  assert.deepEqual([...allToolNames].sort(), [...PATH_WRITE_TOOLS, ...JUDGED_COMMAND_TOOLS, ...UNJUDGED_TOOLS].sort(), "a pi bump that adds or renames a built-in tool must be classified here before it ships");
  // write and edit name their target in `input.path`, against ctx.cwd: the mirror's premise. Since pi 1.11.0 write opens
  // resolveToCwd's path, and edit the first of readCandidates' that names an entry.
  assert.deepEqual(PATH_WRITE_TOOLS, ["write", "edit"]);
  assert.match(piSource("dist/core/tools/write.js"), /const absolutePath = resolveToCwd\(path, ctx\?\.cwd \|\| cwd\);/, "write resolves input.path through resolveToCwd");
  assert.match(piSource("dist/core/tools/edit.js"), /const candidates = readCandidates\(path, ctx\?\.cwd \|\| cwd\);[\s\S]*?const lookup = await findFile\(candidates, /, "edit opens one of readCandidates' places");
});

test("pi's path rules are mirrored: the needles in the pinned source, and the same answers as pi's own resolveToCwd and readCandidates", async () => {
  const utils = piSource("dist/utils/paths.js");
  const tools = piSource("dist/core/tools/path-utils.js");
  assert.ok(tools.includes(`const UNICODE_SPACES = ${PI_UNICODE_SPACES.toString()};`), "the Unicode space class is pi's, character for character");
  // pi 1.11.0: resolveToCwd takes the path as written (no leading @ dropped, no Unicode space folded), and edit's
  // readCandidates tries the path's spellings in pi's order.
  assert.match(tools, /export function resolveToCwd\(filePath, cwd\) \{\n\s+return resolvePath\(filePath, cwd\);\n\}/, "resolveToCwd takes the path as written");
  assert.doesNotMatch(utils, /stripAtPrefix|normalizeUnicodeSpaces/, "pi's own path normalization changes a name again: re-read it, and the guard's legacy rule beside it");
  assert.match(tools, /return \[\.\.\.variants\(path\), \.\.\.variants\(path\.replace\(UNICODE_SPACES, " "\)\)\];/, "edit tries the path, then the path with its Unicode spaces as plain ones");
  assert.match(tools, /return filePath\.startsWith\("file:\/\/"\) \? \[filePath, \.\.\.urlForms\(filePath\)\] : forms\(filePath\);/, "a file URL's decoded names are varied");
  assert.match(utils, /if \(normalized === "~"\)\n\s+return home;\n\s+if \(normalized\.startsWith\("~\/"\)/, "~ and ~/ expand to the home directory");
  assert.match(utils, /if \(\/\^file:\\\/\\\/\/\.test\(normalized\)\) \{\n\s+return fileURLToPath\(normalized\);/, "a file:// URL becomes its path");
  const { resolveToCwd, readCandidates } = await import(pathToFileURL(piDist("dist/core/tools/path-utils.js")).href);
  const cwd = join(homedir(), "work", "deploy");
  const inputs = ["envelope.json", "./sub/../envelope.json", "@envelope.json", "@@envelope.json", "~", "~/envelope.json", "@~/envelope.json", "/abs/../etc/x.json", "a\u00A0b.json", "a\u2003b\u202Fc.json", "a\u3000.json", "file:///tmp/e%20x.json", " envelope.json", "~user/x.json", "dir\\\\x.json",
    "Screenshot 2026-12-22 at 10.03.04 AM.png", "Capture d'\u00e9cran.png", "cafe\u0301 d'or 9.00 pm.txt", "file:///tmp/a%E3%80%80b.json", "file:///tmp/it's%20here/10.03%20AM.png", "file:///tmp/%2Fslash%3Fq", "file:///tmp/bad%E0.json", "\u3000~/x.json"];
  const answer = (fn) => { try { return fn(); } catch (error) { return error.code ?? "error"; } };
  for (const input of inputs) {
    assert.equal(answer(() => piResolveToCwd(input, cwd)), answer(() => resolveToCwd(input, cwd)), `write: same target as pi for ${JSON.stringify(input)}`);
    let pis;
    try { pis = readCandidates(input, cwd).map((candidate) => candidate.absolutePath); } catch (error) { pis = error.code ?? "error"; }
    let ours;
    try { ours = piReadCandidates(input, cwd); } catch (error) { ours = error.code ?? "error"; }
    assert.deepEqual(ours, pis, `edit: the same places as pi, in pi's order, for ${JSON.stringify(input)}`);
  }
  // The rule before pi 1.11.0, judged beside pi's own for a host pi older than the pin (issue #96 loads the extension on
  // any pi that passes the capability probe). No pinned source holds it any more, so its answers are written out.
  assert.equal(legacyResolveToCwd("@envelope.json", cwd), join(cwd, "envelope.json"), "one leading @ dropped");
  assert.equal(legacyResolveToCwd("@@envelope.json", cwd), join(cwd, "@envelope.json"), "one, not two");
  assert.equal(legacyResolveToCwd("my\u3000envelope.json", cwd), join(cwd, "my envelope.json"), "Unicode spaces as plain ones");
  assert.equal(legacyResolveToCwd("\u00A0@~/envelope.json", cwd), join(cwd, " @~", "envelope.json"), "spaces first, then the @ only when it leads");
  assert.equal(legacyResolveToCwd("@~/envelope.json", cwd), join(homedir(), "envelope.json"), "then ~ as pi expands it");
  assert.deepEqual(guardedTargets("write", "@x.json", cwd), [join(cwd, "@x.json"), join(cwd, "x.json")], "a write is judged where pi 1.11.0 writes it and where an older pi would");
  assert.deepEqual(guardedTargets("edit", "a\u3000b.json", cwd), [join(cwd, "a\u3000b.json"), join(cwd, "a b.json")], "an edit at every place pi may open, the older rule's among them");
});

// ── what is blocked ─────────────────────────────────────────────────────────────────────────────────────────────────

test("write and edit are blocked on each guarded file, and the reason names the file and its tool, never the path", () => {
  const d = deployment();
  for (const [key, p] of Object.entries(d.path)) {
    for (const ev of [write(p), edit(p)]) {
      const r = d.guard(ev, { cwd: "/" });
      assert.equal(r?.block, true, `${ev.toolName} ${key}`);
      assert.match(r.reason, /^pi-dispatch blocked this (write|edit): it writes .+\(PI_[A-Z_]+_FILE\), which only the operator changes/);
      assert.ok(!r.reason.includes(d.dir), "no full path in what the model reads");
    }
  }
});

test("every spelling pi itself resolves to a guarded file is blocked: relative to ctx.cwd, @, ~, Unicode spaces, file://", () => {
  // `@` and the Unicode spaces are pi's rule before 1.11.0, for a host pi older than the pin; pi 1.11.0 writes such a path
  // as written, and its edit finds a Unicode-spaced name by its plain spelling (the next test).
  const d = deployment();
  const spaced = join(d.dir, "my envelope.json");
  writeFileSync(spaced, "{}");
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: d.path.envelope, label: "the allocation envelope (PI_ENVELOPE_FILE)" }, { path: spaced, label: "the allocation envelope (PI_ENVELOPE_FILE)" }], home: d.dir });
  const ctx = { cwd: d.dir };
  for (const p of ["envelope.json", "./envelope.json", "sub/../envelope.json", "@envelope.json", "~/envelope.json", "@~/envelope.json", pathToFileURL(d.path.envelope).href, "my\u00A0envelope.json", "my\u2009envelope.json"]) {
    assert.equal(guard(write(p), ctx)?.block, true, `blocked: ${JSON.stringify(p)}`);
  }
});

test("pi 1.11.0's edit opens another spelling of the path it is given, so every place it may open is judged; a write opens the path as written", () => {
  // edit's readCandidates (path-utils.js): a narrow no-break space before AM/PM, NFD, a curly apostrophe and the path
  // with its Unicode spaces as plain ones. Each guarded name below is reached by an edit naming another spelling.
  const d = deployment({ create: [] });
  const names = ["shot 10.03\u202FAM.json", "cafe\u0301.json", "l\u2019envelope.json", "my envelope.json"];
  for (const n of names) writeFileSync(join(d.dir, n), "{}");
  const guard = makeWriteGuard({ guardedFiles: () => names.map((n) => ({ path: join(d.dir, n), label: "the allocation envelope (PI_ENVELOPE_FILE)" })), home: d.dir });
  const ctx = { cwd: d.dir };
  for (const typed of ["shot 10.03 AM.json", "caf\u00e9.json", "l'envelope.json", "my\u3000envelope.json", pathToFileURL(join(d.dir, "shot 10.03 AM.json")).href]) {
    assert.equal(guard(edit(typed), ctx)?.block, true, `edit blocked: ${JSON.stringify(typed)}`);
  }
  // A write creates the path as written, a file of its own: the spellings that only edit varies pass. Not the NFC name where
  // the volume does not tell NFC from NFD (APFS): there it IS the guarded file, and the identity check blocks it.
  for (const typed of ["shot 10.03 AM.json", "l'envelope.json", ...(existsSync(join(d.dir, "caf\u00e9.json")) ? [] : ["caf\u00e9.json"])]) assert.equal(guard(write(typed), ctx), undefined, `write passes: ${JSON.stringify(typed)}`);
  assert.equal(guard(edit("notes.md"), ctx), undefined, "an unrelated edit passes");
});

test("a symlink, a hard link, a directory link and a case variant of a guarded file are the guarded file", () => {
  const d = deployment();
  const other = tempDir("pd-guard-other-");
  symlinkSync(d.path.envelope, join(other, "innocent.json"));
  linkSync(d.path.projects, join(other, "hard.json"));
  symlinkSync(d.dir, join(other, "deploy"));
  const ctx = { cwd: other };
  assert.equal(d.guard(write("innocent.json"), ctx)?.block, true, "a symlink to the envelope");
  assert.equal(d.guard(write("hard.json"), ctx)?.block, true, "a hard link to projects.json");
  assert.equal(d.guard(edit("deploy/scoped-limits.json"), ctx)?.block, true, "through a directory link");
  // A case variant: on a case-insensitive volume it IS the file (same dev and inode); on a case-sensitive one it is a
  // different new file, which the fold below still blocks when the guarded name is missing.
  if (existsSync(join(d.dir, "ENVELOPE.JSON"))) assert.equal(d.guard(write(join(d.dir, "ENVELOPE.JSON")), ctx)?.block, true, "a case variant on this case-insensitive volume");
});

test("a guarded file that does not exist yet is guarded too: its name (case-folded), a dangling link to it, a link to its folder", () => {
  const d = deployment({ create: [] });
  const other = tempDir("pd-guard-other-");
  symlinkSync(d.path.envelope, join(other, "later.json")); // dangling: the envelope is not there yet
  symlinkSync(d.dir, join(other, "deploy"));
  const ctx = { cwd: other };
  assert.equal(d.guard(write(d.path.envelope), ctx)?.block, true, "the name itself");
  assert.equal(d.guard(write(join(d.dir, "Envelope.JSON")), ctx)?.block, true, "a case variant of a missing guarded name");
  assert.equal(d.guard(write("later.json"), ctx)?.block, true, "a dangling link, followed as create would follow it");
  assert.equal(d.guard(write("deploy/triggers.json"), ctx)?.block, true, "through a directory link");
  const missingDir = join(d.dir, "nested", "deeper");
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: join(missingDir, "envelope.json"), label: "the allocation envelope (PI_ENVELOPE_FILE)" }] });
  assert.equal(guard(write("deploy/nested/deeper/envelope.json"), ctx)?.block, true, "a guarded path whose folder does not exist yet");
});

test("a nested call (ctx.executeTool, parentToolCallId set) is judged like any other", () => {
  const d = deployment();
  assert.equal(d.guard(write(d.path.envelope, { toolCallId: "c1/1", parentToolCallId: "c1" }), { cwd: "/" })?.block, true);
});

test("powershell naming a guarded file is blocked by its text; bash is a named residual and passes", () => {
  const d = deployment();
  const ps = (command) => ({ type: "tool_call", toolName: "powershell", toolCallId: "p", input: { command } });
  assert.equal(d.guard(ps("Set-Content -Path .\\Projects.JSON -Value '{}'"), { cwd: d.dir })?.block, true, "case-folded");
  assert.equal(d.guard(ps("Get-ChildItem"), { cwd: d.dir }), undefined);
  assert.equal(d.guard({ type: "tool_call", toolName: "bash", toolCallId: "b", input: { command: "echo {} > projects.json" } }, { cwd: d.dir }), undefined, "bash is not judged (SECURITY.md names it)");
});

// ── what passes, and failing closed ─────────────────────────────────────────────────────────────────────────────────

test("an unrelated path, a reader tool, and a session with no guarded files pass", () => {
  const d = deployment();
  mkdirSync(join(d.dir, "notes"));
  for (const p of ["notes/plan.md", join(d.dir, "envelope.json.bak"), join(d.dir, "envelope.jsonx"), "projects.json.tmp"]) assert.equal(d.guard(write(p), { cwd: d.dir }), undefined, `passes: ${p}`);
  assert.equal(d.guard({ type: "tool_call", toolName: "read", toolCallId: "r", input: { path: d.path.envelope } }, { cwd: d.dir }), undefined);
  const none = makeWriteGuard({ guardedFiles: () => [] });
  assert.equal(none(write(d.path.envelope), { cwd: d.dir }), undefined);
});

test("a target it cannot resolve is BLOCKED (fail closed), naming the code; so is a path that is not a string", () => {
  const d = deployment();
  const eacces = Object.assign(new Error("denied"), { code: "EACCES" });
  const fs = { statSync: () => { throw eacces; }, lstatSync: () => { throw eacces; }, readlinkSync: () => { throw eacces; } };
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: d.path.envelope, label: "the allocation envelope (PI_ENVELOPE_FILE)" }], fs });
  const r = guard(write(join(d.dir, "other.json")), { cwd: d.dir });
  assert.equal(r?.block, true);
  assert.match(r.reason, /could not resolve the target path \(EACCES\)/);
  assert.equal(d.guard({ type: "tool_call", toolName: "write", toolCallId: "w", input: { path: 7 } }, { cwd: d.dir })?.block, true);
  const broken = makeWriteGuard({ guardedFiles: () => { throw new Error("pointer unreadable"); } });
  assert.equal(broken(write("x.json"), { cwd: d.dir })?.block, true, "a guard that cannot list its files blocks");
});

test("targetIdentity: a link loop is an error (and so a block), never a hang", () => {
  const dir = tempDir("pd-guard-loop-");
  symlinkSync(join(dir, "b"), join(dir, "a"));
  symlinkSync(join(dir, "a"), join(dir, "b"));
  assert.throws(() => targetIdentity(join(dir, "a", "x.json")), (e) => ["ELOOP", "ENOENT"].includes(e.code) || /symbolic links/.test(e.message));
});

test("the extension's own handler guards all five of the deployment's files, at the paths the deployment resolves", async () => {
  const { createJiti } = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"))("jiti");
  const indexMod = await createJiti(import.meta.url).import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));
  const handlers = [];
  const pi = new Proxy({}, { get: (_t, k) => (k === "on" ? (event, h) => event === "tool_call" && handlers.push(h) : () => {}) });
  const keys = { PI_ENVELOPE_FILE: "envelope.json", PI_PROJECTS_FILE: "projects.json", PI_SCOPED_LIMITS_FILE: "scoped-limits.json", PI_TRIGGERS_FILE: "triggers.json", PI_SETTINGS_FILE: "settings.json" };
  const saved = Object.fromEntries(Object.keys(keys).map((k) => [k, process.env[k]]));
  const dir = tempDir("pd-guard-wired-");
  try {
    for (const [k, name] of Object.entries(keys)) {
      writeFileSync(join(dir, name), "{}\n");
      process.env[k] = join(dir, name);
    }
    indexMod.default(pi);
    assert.equal(handlers.length, 1, "one tool_call handler");
    for (const [k, name] of Object.entries(keys)) {
      const r = await handlers[0](write(join(dir, name)), { cwd: "/" });
      assert.equal(r?.block, true, `${k} is guarded`);
      assert.ok(r.reason.includes(k), `the reason names ${k}`);
    }
    assert.equal(await handlers[0](write(join(dir, "notes.md")), { cwd: "/" }), undefined, "an unrelated file in the same folder passes");
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("the fold is a full case fold: a long s (U+017F) and a KELVIN SIGN (U+212A) cannot create a guarded name", () => {
  const d = deployment({ create: [] });
  const ctx = { cwd: d.dir };
  // APFS folds U+017F to s: writing `ſettings.json` here would create the guarded settings.json (measured in review).
  assert.equal(d.guard(write("ſettings.json"), ctx)?.block, true, "long s");
  assert.equal(d.guard(write("SETTINGS.JSON"), ctx)?.block, true, "plain case");
  const kelvin = join(d.dir, "kelvin.json");
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: kelvin, label: "a guarded file (PI_TEST_FILE)" }] });
  assert.equal(guard(write("Kelvin.json"), ctx)?.block, true, "kelvin sign");
  assert.equal(guard(write("kelvin.json.bak"), ctx), undefined, "a different name still passes");
  // Where the volume itself folds, the existing file IS the guarded file by identity too.
  writeFileSync(d.path.settings, "{}");
  if (existsSync(join(d.dir, "ſettings.json"))) assert.equal(d.guard(write("ſettings.json"), ctx)?.block, true, "an existing file reached by the long s");
});

test("the fold also takes the capital sharp s (U+1E9E) to ss, as APFS does", () => {
  const d = deployment({ create: [] });
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: join(d.dir, "business-envelope.json"), label: "a guarded file (PI_TEST_FILE)" }] });
  assert.equal(guard(write("busine\u1E9E-envelope.json"), { cwd: d.dir })?.block, true);
});

test("powershell: a guarded name matches only as a path segment, and through the fold", () => {
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: "/d/.env", label: "the deployment's .env (PI_*_FILE)" }, { path: "/d/projects.json", label: "projects.json (PI_PROJECTS_FILE)" }] });
  const ps = (command) => guard({ type: "tool_call", toolName: "powershell", toolCallId: "p", input: { command } }, { cwd: "/" });
  for (const c of ["node -e \"console.log(process.env.HOME)\"", "Get-Content .envrc", "Copy-Item .env.example x", "Get-Content projects.jsonx", "Get-Content myprojects.json"]) assert.equal(ps(c), undefined, `passes: ${c}`);
  for (const c of ["Set-Content .env 'x'", "Set-Content .\\projec\u017F.json 'x'".replace("projec\u017F", "project\u017F"), "Set-Content PROJECTS.JSON 'x'", "Remove-Item \"C:\\d\\projects.json\""]) assert.equal(ps(c)?.block, true, `blocked: ${c}`);
});

test("a .env that is a FIFO or a link to /dev/zero adds nothing and never hangs or grows (review round 3)", { timeout: 10_000, skip: spawnSync("mkfifo", ["--help"]).error ? "no mkfifo here" : false }, () => {
  const dir = tempDir("pd-guard-fifo-");
  execFileSync("mkfifo", [join(dir, ".env")]);
  assert.deepEqual(envNamedFiles(dir), [], "a FIFO: opened non-blocking, refused by fstat, nothing read");
  assert.equal(readSmallRegularFile(join(dir, ".env")), null);
  const zero = tempDir("pd-guard-zero-");
  symlinkSync("/dev/zero", join(zero, ".env"));
  assert.deepEqual(envNamedFiles(zero), [], "a device: not a regular file");
  assert.equal(readSmallRegularFile(join(zero, ".env")), null, "and not one byte of it is read");
  const big = tempDir("pd-guard-big-");
  writeFileSync(join(big, ".env"), `PI_PROJECTS_FILE=/dep/projects.json\n${"#".repeat(1024 * 1024)}\n`);
  assert.deepEqual(envNamedFiles(big), [], "past the 1 MiB cap: nothing, not a prefix");
});

test("envNamedFiles reads every way a loader might take a value: comment, quotes, ~, $HOME; the last assignment per key", () => {
  const dir = tempDir("pd-guard-readings-");
  const at = (text) => {
    writeFileSync(join(dir, ".env"), text);
    return envNamedFiles(dir, { home: "/home/op" }).filter((g) => !g.path.endsWith("/.env")).map((g) => g.path);
  };
  assert.ok(at("PI_PROJECTS_FILE=/dep/projects.json # the projects").includes("/dep/projects.json"));
  assert.ok(at('PI_PROJECTS_FILE="/dep/projects.json" # c').includes("/dep/projects.json"));
  assert.ok(at('PI_PROJECTS_FILE=/dep/"projects".json').includes("/dep/projects.json"));
  for (const v of ["~/dep/projects.json", "$HOME/dep/projects.json", "${HOME}/dep/projects.json"]) assert.ok(at(`PI_PROJECTS_FILE=${v}`).includes("/home/op/dep/projects.json"), v);
  assert.ok(!at("PI_PROJECTS_FILE=$HOMEDIR/x.json").includes("/home/op/x.json"), "$HOMEDIR is not $HOME");
  assert.deepEqual(at("PI_PROJECTS_FILE=/a/projects.json\nPI_PROJECTS_FILE=/b/projects.json"), ["/b/projects.json"], "the last assignment, as the loaders take it");
  assert.deepEqual(at("\uFEFFexport PI_ENVELOPE_FILE=/dep/envelope.json\r\n"), ["/dep/envelope.json"], "a BOM, export and CRLF");
  assert.deepEqual(at("# PI_PROJECTS_FILE=/dep/projects.json\nPI_OTHER_FILE=/x"), [], "a comment and an unguarded key name nothing");
  // Issue #640: a console tokens file moved by the deployment's .env is guarded where it really is, not only at its default.
  // Issue #708: and the login-codes directory beside it, wherever the key puts the file.
  assert.deepEqual(at("PI_CONSOLE_TOKENS_FILE=/dep/secret/console-tokens.json"), ["/dep/secret/console-tokens.json", "/dep/secret/console-login-codes", "/dep/secret/console-devices"], "the console tokens file and its login codes");
});

test("powershell: trailing dots and spaces (stripped by Windows) still name the file; .env.example still does not", () => {
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: "/d/projects.json", label: "projects.json (PI_PROJECTS_FILE)" }, { path: "/d/.env", label: "the deployment's .env (PI_*_FILE)" }] });
  const ps = (command) => guard({ type: "tool_call", toolName: "powershell", toolCallId: "p", input: { command } }, { cwd: "/" });
  for (const c of ["Set-Content projects.json. x", "Set-Content 'projects.json.' x", "Set-Content projects.json... x", "Set-Content 'projects.json . ' x"]) assert.equal(ps(c)?.block, true, c);
  for (const c of ["Copy-Item .env.example x", "Get-Content projects.json.bak"]) assert.equal(ps(c), undefined, c);
});

test("a directory guard (issue #849): a remembered-device record cannot be planted by a write or an edit", () => {
  const dep = tempDir("pd-guard-devices-");
  const devices = join(dep, "console-devices");
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: devices, ...DEVICE_STORE_GUARD }] });
  const call = (path, toolName = "write") => guard({ type: "tool_call", toolName, toolCallId: "c", input: toolName === "edit" ? { path, edits: [{ oldText: "a", newText: "b" }] } : { path, content: "{}" } }, { cwd: dep });
  const planted = `${"a".repeat(64)}.json`;
  assert.equal(call(join(devices, planted))?.block, true, "before the folder exists, which is the attack");
  assert.match(call(join(devices, planted)).reason, /remembered devices/);
  assert.equal(call("console-devices/x.json")?.block, true, "relative to the session folder");
  assert.equal(call(join(devices, planted), "edit")?.block, true);
  assert.equal(call(join(dep, "console-devices-old", "z.json")), undefined, "a sibling whose name only starts the same passes");
});

test("macOS's root entries that re-resolve a path are refused while a folder is guarded, since the identity walk cannot see through it (#849)", () => {
  const dep = tempDir("pd-guard-vol-");
  const guarded = { path: join(dep, "console-devices"), ...DEVICE_STORE_GUARD };
  const write = (platform) => makeWriteGuard({ guardedFiles: () => [guarded], platform })({ type: "tool_call", toolName: "write", toolCallId: "c", input: { path: "/.vol/16777234/12345/x.json", content: "{}" } }, { cwd: dep });
  assert.equal(write("darwin")?.block, true);
  assert.equal(write("linux"), undefined, "the path means nothing there");
  const resolve = makeWriteGuard({ guardedFiles: () => [guarded], platform: "darwin" })({ type: "tool_call", toolName: "write", toolCallId: "c", input: { path: join("/.resolve/1", dep, "console-devices", "x.json"), content: "{}" } }, { cwd: dep });
  assert.equal(resolve?.block, true, "/.resolve/ too");
  for (const prefix of ["/.nofollow/.vol/16777234/12345/x.json", "/.nofollow/x.json", "/.file/id=1.2/x.json"]) {
    assert.equal(makeWriteGuard({ guardedFiles: () => [guarded], platform: "darwin" })({ type: "tool_call", toolName: "write", toolCallId: "c", input: { path: prefix, content: "{}" } }, { cwd: dep })?.block, true, prefix);
  }
  const unwalkable = { ...nodeFsForGuard, lstatSync: (p, ...a) => { if (String(p).startsWith("/odd")) throw Object.assign(new Error("no"), { code: "EINVAL" }); return nodeFsForGuard.lstatSync(p, ...a); } };
  const odd = makeWriteGuard({ guardedFiles: () => [guarded], platform: "linux", fs: unwalkable })({ type: "tool_call", toolName: "write", toolCallId: "c", input: { path: "/odd/x.json", content: "{}" } }, { cwd: dep });
  assert.equal(odd?.block, true, "a target whose path cannot be walked may be a spelling of the folder");
});

test("a directory guard (issue #708): every write or edit under console-login-codes is refused, links and case variants too", () => {
  const dep = tempDir("pd-guard-codes-");
  const codes = join(dep, "console-login-codes");
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: codes, ...LOGIN_CODES_GUARD }] });
  const call = (path, toolName = "write") => guard({ type: "tool_call", toolName, toolCallId: "c", input: toolName === "edit" ? { path, edits: [{ oldText: "a", newText: "b" }] } : { path, content: "{}" } }, { cwd: dep });
  const planted = `${"a".repeat(64)}.json`;
  // Before any code was made the directory does not exist, and planting it (with the code file) is the attack.
  assert.equal(call(join(codes, planted))?.block, true, "a code file in a directory that does not exist yet");
  assert.match(call(join(codes, planted)).reason, /the console's one-time login codes/);
  assert.equal(call("console-login-codes/x.json")?.block, true, "relative to the session folder");
  assert.equal(call(codes)?.block, true, "the directory itself");
  mkdirSync(codes, { mode: 0o700 });
  writeFileSync(join(codes, planted), "{}\n");
  assert.equal(call(join(codes, planted), "edit")?.block, true, "an edit of an existing code");
  assert.equal(call(join(codes, `${"b".repeat(64)}.json`))?.block, true, "a new code beside it");
  assert.equal(call(join(codes, "sub", "deeper.json"))?.block, true, "anything deeper");
  assert.equal(call(join(dep, "x", "..", "console-login-codes", "y.json"))?.block, true, "a .. on the way");
  symlinkSync(codes, join(dep, "via"));
  assert.equal(call(join(dep, "via", "z.json"))?.block, true, "through a symlink to the directory");
  if (existsSync(join(dep, "CONSOLE-LOGIN-CODES"))) assert.equal(call(join(dep, "CONSOLE-LOGIN-CODES", "z.json"))?.block, true, "a case variant on a case-insensitive volume");
  assert.equal(call(join(dep, "console-login-codes-old", "z.json")), undefined, "a sibling whose name only starts the same passes");
  assert.equal(call(join(dep, "notes.md")), undefined, "an unrelated file beside it passes");
  const ps = guard({ type: "tool_call", toolName: "powershell", toolCallId: "p", input: { command: `Set-Content console-login-codes\\${planted} x` } }, { cwd: dep });
  assert.equal(ps?.block, true, "a powershell command naming the directory");
});

test("insideDirectory: by identity where the directory exists, by folded path where it does not", () => {
  const dep = tempDir("pd-guard-inside-");
  const d = join(dep, "codes");
  assert.equal(insideDirectory(join(d, "a.json"), d), true);
  assert.equal(insideDirectory(join(dep, "codesX", "a.json"), d), false);
  mkdirSync(d);
  assert.equal(insideDirectory(join(d, "a.json"), d), true);
  assert.equal(insideDirectory(d, d), true);
  assert.equal(insideDirectory(join(dep, "a.json"), d), false);
});

/**
 * A filesystem where `/alias` is `/real` without being a symlink (a firmlink, a bind mount): the same directories under
 * two names. The guard must judge by identity, so a target under the alias is inside a directory named under the real
 * path, also before that directory exists (review round 1 of issue #708).
 */
function aliasFs(existing) {
  const ino = new Map(existing.map((p, i) => [p, BigInt(i + 2)]));
  ino.set("/", 1n);
  const canon = (p) => (p === "/alias" || p.startsWith("/alias/") ? `/real${p.slice("/alias".length)}` : p);
  const node = (p) => {
    const n = ino.get(canon(p));
    if (n === undefined) {
      const e = new Error(`ENOENT: ${p}`);
      e.code = "ENOENT";
      throw e;
    }
    return { dev: 7n, ino: n, isDirectory: () => true, isSymbolicLink: () => false, isFile: () => false };
  };
  return { lstatSync: node, statSync: (p) => node(p), readlinkSync: () => { throw new Error("no links here"); } };
}

test("insideDirectory judges a missing directory by its ancestor's identity: an alias that is no symlink cannot pass", () => {
  const fake = aliasFs(["/real", "/real/dep"]);
  const codes = "/real/dep/console-login-codes";
  assert.equal(insideDirectory("/alias/dep/console-login-codes/x.json", codes, { fs: fake }), true, "a code under the alias, the directory not made yet");
  assert.equal(insideDirectory("/alias/dep/Console-Login-Codes/x.json", codes, { fs: fake }), true, "folded below the ancestor");
  assert.equal(insideDirectory("/alias/dep/console-login-codes", codes, { fs: fake }), true, "the directory itself");
  assert.equal(insideDirectory("/alias/dep/other/x.json", codes, { fs: fake }), false);
  assert.equal(insideDirectory("/alias/dep/console-login-codes-old/x.json", codes, { fs: fake }), false);
  assert.equal(insideDirectory("/alias/x.json", codes, { fs: fake }), false);
  const made = aliasFs(["/real", "/real/dep", "/real/dep/console-login-codes"]);
  assert.equal(insideDirectory("/alias/dep/console-login-codes/x.json", codes, { fs: made }), true, "and once it exists");
});

test("darwin: a write through the /System/Volumes/Data firmlink into a missing console-login-codes is blocked", { skip: process.platform !== "darwin" ? "macOS firmlinks only" : false }, () => {
  const dep = tempDir("pd-guard-firm-");
  const codes = join(dep, "console-login-codes");
  const alias = `/System/Volumes/Data${fs.realpathSync(dep)}`;
  if (!existsSync(alias)) return; // a volume layout without the Data firmlink
  const guard = makeWriteGuard({ guardedFiles: () => [{ path: codes, ...LOGIN_CODES_GUARD }] });
  const r = guard({ type: "tool_call", toolName: "write", toolCallId: "c", input: { path: join(alias, "console-login-codes", `${"a".repeat(64)}.json`), content: "{}" } }, { cwd: dep });
  assert.equal(r?.block, true);
});
