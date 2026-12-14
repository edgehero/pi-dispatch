import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { build } from "esbuild";

// Issue #1240: a panel called a function it did not import, so a project's council page answered 500, and only where one of its
// records could not be read: no page a test drew took that branch. A name nothing binds is a fault in every branch, so each module
// is read whole. esbuild, which packs the console, knows every scope: it is handed one value for each word a file holds, and
// reaches for one only where the file itself binds nothing by that name.

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const RESERVED = new Set("arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield async of get set".split(" "));
const GLOBALS = new Set(Object.getOwnPropertyNames(globalThis));
const MARK = "unbound:";
/** The modules a browser runs, and what a browser gives them beside what Node does too. */
const IN_A_BROWSER = Object.freeze(["console/board-client.mjs", "console/chat-client.mjs", "console/history-browser.mjs", "console/timeline-client.mjs"]);
const BROWSER = Object.freeze(["MutationObserver", "cancelAnimationFrame", "document", "getComputedStyle", "history", "innerHeight", "location", "matchMedia", "requestAnimationFrame", "window"]);

/** The names `code` uses that nothing in it binds and the platform does not give. */
async function unboundIn(code) {
  const words = [...new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? [])].filter((word) => !RESERVED.has(word) && !GLOBALS.has(word));
  const given = words.map((word) => `export const ${word} = ${JSON.stringify(`${MARK}${word}`)};`).join("\n");
  const out = await build({
    stdin: { contents: code, loader: "js" }, bundle: true, write: false, format: "esm", logLevel: "silent", treeShaking: true, inject: ["every-word"],
    plugins: [{ name: "words", setup: (b) => {
      b.onResolve({ filter: /.*/ }, ({ path }) => (path === "every-word" ? { path, namespace: "words", sideEffects: false } : { path, external: true }));
      b.onLoad({ filter: /.*/, namespace: "words" }, () => ({ contents: given, loader: "js" }));
    } }],
  });
  return [...out.outputFiles[0].text.matchAll(/"unbound:([\w$]+)"/g)].map((m) => m[1]).sort();
}

test("no module of the console uses a name it neither makes nor imports", async () => {
  const files = readdirSync(SRC, { recursive: true }).map(String).filter((f) => f.endsWith(".mjs")).sort();
  assert.ok(files.length > 150 && files.includes("console/panels/council.mjs"), `${files.length} modules`);
  const found = (await Promise.all(files.map(async (f) => (await unboundIn(readFileSync(`${SRC}${f}`, "utf8"))).filter((name) => !(IN_A_BROWSER.includes(f) && BROWSER.includes(name))).map((name) => `${f}: ${name}`)))).flat();
  assert.deepEqual(found, []);
});

test("what the check sees: a call in a branch, a template and a default, and never a property, a key, a string or a name of an outer scope", async () => {
  assert.deepEqual(await unboundIn("import { a } from './x.mjs';\nexport const f = (n, { m = missed } = {}) => (n > 3 ? lost(n) : html`${a(n)} ${gone}`);\nconst html = String.raw;"), ["gone", "lost", "missed"]);
  assert.deepEqual(await unboundIn("import * as k from './k.mjs';\nconst o = { lost: 1, b() { return this.lost + k.gone; } };\nexport function g(x) { const { y: z } = x; try { return [z, o, 'lost gone', process.pid]; } catch (e) { return e; } }"), []);
});
