import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { FALLBACK_SUMMARY } from "../src/console/kit.mjs";
import { wordsOf } from "./helpers/real-console.mjs";

// Issue #1293, the rule the owner set on 2026-12-09: a page never sends a person to a file, a variable or a command for
// something the console could do, and a command stays only folded below the button for the same operation ("buttons,
// not commands"). This reads every console golden and flags what points a person away from the browser:
//   (a) an environment assignment, `NAME=value`;
//   (b) "by hand";
//   (c) "in the triggers file";
//   (d) "in the .env" (also "in the deployment's .env");
//   (e) a copy line (a `.cmd` box, `kit.cmd`'s or the project page's own) that starts with a host command (`pi-dispatch`,
//       `./pi-dispatch`, `pi-dispatch-console`, `/dispatch`, `pi`, `docker`, `podman`, `openshell`, `ssh`), unless it
//       sits in a CLOSED fold of `kit.fallback`'s (`<details class="fallback">`, its summary `FALLBACK_SUMMARY`).
//
// A RATCHET, NOT A BAN. Today's pages say these things in hundreds of places, and the round that removes them is eleven
// pull requests. So the ones that stand are listed in `fixtures/console-host-pointers.json`, each by its kind and its
// words with the pages that say it, why it stands, and `until`: "D" for what stays outside the browser for good (issue
// #1293's section D: signing in before a session exists, the read-only switch, a console that cannot read Valkey, host
// setup that needs root, the 421 page's tunnel), or the pull request of the round that removes it. A match the list
// does not hold fails ("new"), and so does an entry no golden says any more ("gone: take it off"), so the list only
// shrinks unless a person writes an entry with its reason.
//
// THE WORDS ARE THE KEY. A phrase is keyed by the sentence it sits in (inside one block of the page, cut to
// `SNIPPET_MAX`), an assignment by itself, a command by its words with every argument that is not a plain word or a flag
// written `<arg>`, since run ids, hosts and paths vary between goldens of one page. A page is a golden's name without
// its role, so an operator's and a viewer's copy are one page.
//
// TO REGENERATE: `UPDATE_HOST_POINTERS=1 node --test test/console-host-pointers.test.mjs` writes the list from the
// goldens, keeping each entry's reason and `until` for the pages that still say its words. A page it does not hold yet
// goes in an entry of its own with `"until": "?"`, which fails here until a person says why it stands and until when.
// Read the diff before committing it.

const FIXTURES = fileURLToPath(new URL("./fixtures/console/", import.meta.url));
const LIST = fileURLToPath(new URL("./fixtures/console-host-pointers.json", import.meta.url));

/** Each `until` an entry may name: section D, or the pull request of issue #1293's round that removes it. */
// PR 3 (the host requests doctor, worker-restart, receiver-restart and egress-start), PR 4 (the settings) and PR 5 (the
// secrets: a value sealed to its host, Generate secret, a project's bundle on its page) removed every entry they
// answered, so none is a word an entry may name. PR 6 split in two: PR 6a (the host operations: leftovers removed, pi
// imported, the deployment's Valkey resumed, capacity, the canary, and the chat, sandbox, pin, ssh and opener commands
// folded below their buttons) removed every entry it answered, and PR 6b's sign-in half (a subscription signed in, out,
// read and trialled on its own host) removed its seven `pi-dispatch auth` entries. The sandbox gateway's per-host switch
// (one of the two PR 4 had by mistake) waited for PR 6b's terminal half, which became PR 6c: it found the switch is no
// setting a browser may make (it needs its own HTTPS origin and changes where the console takes a sign-in from) and
// moved it to D, with why on the page, so no entry names PR 6b any more.
// PR 7 (the triggers file's person-only forms and the budget split's Re-base) removed every entry it answered too, and
// so did PR 9 (issue #1265: the GitHub App made on Set up, each setup step a button with its command folded below, and
// a viewer's invitation made on Access).
const UNTIL = Object.freeze(["D", "PR 8 upgrade", "PR 11 backup"]);
const KINDS = Object.freeze(["env", "by-hand", "triggers-file", "dotenv", "command"]);
const SNIPPET_MAX = 160;

/** The words that point at a file or ask for hand work, by kind. */
const PHRASES = Object.freeze([
  ["by-hand", /\bby hand\b/gi],
  ["triggers-file", /\bin the triggers file\b/gi],
  ["dotenv", /\bin the (?:deployment's )?\.env\b/gi],
]);
/** An environment assignment: a name of three or more capitals, digits and underscores, `=`, then a value. */
const ASSIGNMENT = /(?<![A-Za-z0-9_])[A-Z][A-Z0-9_]{2,}=\S+/g;
/** A copy line that runs something on a host. `pi-dispatch-console` starts with `pi-dispatch`. */
const HOST_COMMAND = /^(?:pi-dispatch|\.\/pi-dispatch|node_modules\/\.bin\/pi-dispatch|\/dispatch |pi |docker|podman|openshell|ssh)/;

/** The tags a block of text ends at: a sentence is never read across two of them. */
const BLOCK = /<\/?(?:p|div|h[1-6]|li|ul|ol|dl|dd|dt|td|th|tr|table|thead|tbody|caption|summary|details|section|article|header|footer|nav|form|label|button|option|select|pre|main|aside|figure|figcaption|blockquote|br)\b[^>]*>/gi;
const decode = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const squash = (s) => s.replace(/\s+/g, " ").trim();
const hidden = (markup) => String(markup).replace(/<(script|style|template)\b[^]*?<\/\1>/g, " ");

/** Whether a `<details>` start tag is `kit.fallback`'s fold: the class `fallback`, and closed. */
const isFallback = (tag) => /\sclass="(?:[^"]*\s)?fallback(?:\s[^"]*)?"/.test(tag);
const isOpen = (tag) => /\sopen(?:[\s=>]|$)/.test(tag);

/**
 * The page with every closed fallback fold taken out, and each fold's summary: what is folded below its button is not a
 * pointer, and a fold that is open, or says anything but `FALLBACK_SUMMARY`, is no fallback, so it stays in.
 */
function unfolded(markup) {
  const page = hidden(markup);
  const out = [], summaries = [];
  const tags = /<details\b[^>]*>|<\/details>/gi;
  const stack = [];
  let kept = 0;
  for (let m = tags.exec(page); m; m = tags.exec(page)) {
    if (m[0].startsWith("</")) {
      const open = stack.pop();
      if (open?.fold && !stack.some((s) => s.fold)) {
        const inner = page.slice(open.end, m.index);
        const summary = squash(decode(wordsOf(/<summary\b[^>]*>([^]*?)<\/summary>/i.exec(inner)?.[1] ?? "")));
        summaries.push(summary);
        if (summary === FALLBACK_SUMMARY) {
          out.push(page.slice(kept, open.start));
          kept = m.index + m[0].length;
        }
      }
      continue;
    }
    stack.push({ start: m.index, end: m.index + m[0].length, fold: isFallback(m[0]) && !isOpen(m[0]) });
  }
  out.push(page.slice(kept));
  return { html: out.join(" "), summaries };
}

/** A sentence of `text` around `[at, end)`: from the sentence before it ends to the next one's end, cut to SNIPPET_MAX. */
function sentenceAt(text, at, end) {
  const before = text.slice(0, at), after = text.slice(end);
  const starts = [...before.matchAll(/[.!?]\s+/g)];
  const from = starts.length ? starts.at(-1).index + starts.at(-1)[0].length : 0;
  const stop = /[.!?](?:\s|$)/.exec(after);
  const to = stop ? end + stop.index + 1 : text.length;
  let s = text.slice(from, to);
  if (s.length > SNIPPET_MAX) {
    const left = Math.max(from, at - 70), right = Math.min(to, end + 70);
    s = `${left > from ? "..." : ""}${text.slice(left, right)}${right < to ? "..." : ""}`;
  }
  return squash(s);
}

/**
 * A command's words with each argument that is not a flag or a plain lowercase word of at most 20 letters as `<arg>`,
 * cut to eight words: a subcommand stays itself, and an id, a host, a path or a long name is the same `<arg>` on
 * every golden that draws it.
 */
function commandKey(line) {
  const words = squash(line).split(" ");
  const keyed = [words[0], ...words.slice(1).map((w) => (/^(?:--|-{1,2}[A-Za-z][A-Za-z0-9-]*|[a-z][a-z-]{0,19})$/.test(w) ? w : "<arg>"))];
  return keyed.filter((w, i) => !(w === "<arg>" && keyed[i - 1] === "<arg>")).slice(0, 8).join(" ");
}

/** What one golden points at, as `{ kind, snippet }` pairs, and the summaries of its fallback folds. */
function pointersOf(markup) {
  // Issue #1762: Do it by hand is the name of Set up's own list, on it and on each link to it: steps with buttons in the browser, so it points at nothing outside it.
  const { html: page, summaries } = unfolded(markup.replace(/(<(?:a [^>]*href="\/setup\?by=hand"[^>]*|h2)>)Do it by hand(?=<\/(?:a|h2)>)/g, "$1"));
  const found = [];
  for (const block of page.split(BLOCK)) {
    const text = squash(decode(wordsOf(block)));
    if (!text) continue;
    for (const m of text.matchAll(ASSIGNMENT)) found.push({ kind: "env", snippet: m[0].replace(/[.,;:)'"]+$/, "") });
    for (const [kind, re] of PHRASES) for (const m of text.matchAll(re)) found.push({ kind, snippet: sentenceAt(text, m.index, m.index + m[0].length) });
  }
  for (const m of page.matchAll(/<div class="(?:cmd[^"]*"><code>|do-c[^"]*" data-do-command><pre[^>]*>)([^]*?)<\/(?:code|pre)>/g)) {
    const line = squash(decode(m[1].replace(/<[^>]+>/g, "")));
    if (HOST_COMMAND.test(line)) found.push({ kind: "command", snippet: commandKey(line) });
  }
  return { found, summaries };
}

const keyOf = (page, kind, snippet) => `${page} | ${kind} | ${snippet}`;
const goldens = () => [
  ...readdirSync(FIXTURES).filter((name) => name.endsWith(".html")),
  ...readdirSync(join(FIXTURES, "panels")).filter((name) => name.endsWith(".html")).map((name) => `panels/${name}`),
].sort();
/** A golden's page: its name without the role and the extension (`panels/host-fresh.operator.html` is `panels/host-fresh`). */
const pageOf = (file) => file.replace(/\.[a-z]+\.html$/, "");

/** Every pointer the goldens hold, keyed, with the pages that say it; and every fallback fold's summary. */
function scan() {
  const found = new Map(), summaries = new Set(), files = goldens();
  for (const file of files) {
    const got = pointersOf(readFileSync(join(FIXTURES, file), "utf8"));
    for (const s of got.summaries) summaries.add(s);
    for (const { kind, snippet } of got.found) {
      const id = `${kind} | ${snippet}`;
      if (!found.has(id)) found.set(id, { kind, snippet, pages: new Set() });
      found.get(id).pages.add(pageOf(file));
    }
  }
  return { found, summaries, files };
}

function readList() {
  return JSON.parse(readFileSync(LIST, "utf8"));
}

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
/** The list's order: by `until` (section D first, "?" last), then kind, then words. */
const listOrder = (a, b) => (UNTIL.indexOf(a.until) + 1 || UNTIL.length + 1) - (UNTIL.indexOf(b.until) + 1 || UNTIL.length + 1) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || byText(a.snippet, b.snippet) || byText(a.pages[0], b.pages[0]);

// One words' pages may stand for different reasons (`pi-dispatch doctor` on the 503 page stays for good, and goes on
// the others with the Run doctor button), so an entry is words, a reason and `until` with the pages it holds for, and
// the same words may head more than one entry, never with the same page twice. Regenerating keeps each entry's pages
// that still say its words, drops the rest, and puts every page the list does not hold yet in an entry of its own.
if (process.env.UPDATE_HOST_POINTERS === "1") {
  const { found } = scan();
  const entries = [];
  for (const e of readList().entries) {
    const pages = e.pages.filter((p) => found.get(`${e.kind} | ${e.snippet}`)?.pages.has(p));
    if (pages.length > 0) entries.push({ ...e, pages });
  }
  const held = new Set(entries.flatMap((e) => e.pages.map((p) => keyOf(p, e.kind, e.snippet))));
  for (const { kind, snippet, pages } of found.values()) {
    const fresh = [...pages].filter((p) => !held.has(keyOf(p, kind, snippet))).sort();
    if (fresh.length > 0) entries.push({ kind, snippet, until: "?", reason: "?", pages: fresh });
  }
  writeFileSync(LIST, `${JSON.stringify({ ...readList(), entries: entries.sort(listOrder) }, null, 2)}\n`);
}

test("the scanner finds each kind, keys a sentence inside its block, and lets a command through only in a closed fallback fold", () => {
  const fold = (inner, open = "", summary = FALLBACK_SUMMARY) => `<details class="fallback"${open}><summary><svg class="ic"></svg>${summary}</summary><div class="fallback__b">${inner}</div></details>`;
  const box = (line) => `<div class="cmd"><code>${line.split(" ").map((w) => `<span>${w}</span>`).join(" ")}</code><button class="btn" type="button" data-copy hidden>Copy</button></div>`;
  const kinds = (markup) => pointersOf(markup).found.map((f) => `${f.kind}: ${f.snippet}`);
  assert.deepEqual(kinds(`<p>Not looking. Set <code>PI_UPDATES_LOOK=1</code>, then look.</p><h3>Other</h3>`), ["env: PI_UPDATES_LOOK=1"]);
  assert.deepEqual(kinds(`<p>Live (<code>PI_RUN_PROGRESS=0</code>).</p>`), ["env: PI_RUN_PROGRESS=0"]);
  // The sentence is cut at its block: a heading before it and a fact after it are not in the key.
  assert.deepEqual(kinds(`<h3>Edit</h3><p>First one. Change it by hand in <b>the</b> file. Last one.</p><dd>3</dd>`), ["by-hand: Change it by hand in the file."]);
  assert.deepEqual(kinds(`<p>Remove on.disarmed in the triggers file to arm it again; keep it.</p><p>A key in the .env and one in the deployment&#39;s .env.</p>`), ["triggers-file: Remove on.disarmed in the triggers file to arm it again; keep it.", "dotenv: A key in the .env and one in the deployment's .env.", "dotenv: A key in the .env and one in the deployment's .env."]);
  // A lowercase name, a name of two letters and a comparison are not assignments.
  assert.deepEqual(kinds(`<p>a=1, AB=2, x == Y, label=bug, PI_X = 1</p>`), []);
  assert.deepEqual(kinds(box("pi-dispatch sandbox gh-9575 --pin")), ["command: pi-dispatch sandbox <arg> --pin"]);
  assert.deepEqual(kinds(box("ssh -t -- ops@mini1 '/usr/bin/node /srv/cli.mjs sandbox gh-1'")), ["command: ssh -t -- <arg> sandbox <arg>"]);
  assert.deepEqual(kinds(box("./pi-dispatch console") + box("pi-dispatch-console token add") + box("/dispatch console --link") + box("docker rm -f pi-job-1") + box("pi update --all")), ["command: ./pi-dispatch console", "command: pi-dispatch-console token add", "command: /dispatch console --link", "command: docker rm -f <arg>", "command: pi update --all"]);
  assert.deepEqual(kinds(box("git status") + box("npm ci")), [], "a copy line that runs nothing on a host is not one");
  // Folded and closed, a command is the fallback the rule asks for; open, under other words, or in another fold, it is not.
  assert.deepEqual(kinds(`<form><button>Run doctor</button></form>${fold(box("pi-dispatch doctor"))}`), []);
  assert.deepEqual(kinds(fold(box("pi-dispatch doctor"), " open")), ["command: pi-dispatch doctor"]);
  assert.deepEqual(kinds(fold(box("pi-dispatch doctor"), "", "Copy the command")), ["command: pi-dispatch doctor"]);
  assert.deepEqual(kinds(`<details><summary>Or on the host</summary>${box("pi-dispatch doctor")}</details>`), ["command: pi-dispatch doctor"]);
  assert.deepEqual(kinds(`${fold(box("pi-dispatch doctor"))}${box("pi-dispatch doctor")}`), ["command: pi-dispatch doctor"], "one folded, one not");
  // A script, a style and a template are not visible text.
  assert.deepEqual(kinds(`<p><a class="link" href="/setup?by=hand">Do it by hand</a></p>`), []);
  assert.deepEqual(kinds(`<p><a class="link" href="/setup">Do it by hand</a></p>`), ["by-hand: Do it by hand"]);
  assert.deepEqual(kinds(`<script>const a = "PI_X=1 by hand";</script><template><p>by hand</p></template>`), []);
  assert.equal(commandKey("pi-dispatch capacity --host build3 --since 7d"), "pi-dispatch capacity --host <arg> --since <arg>");
});

test("no golden points a person at a file, a variable or a command but those listed, each with why and until when (issue #1293)", () => {
  const { found, summaries, files } = scan();
  assert.ok(files.length > 600, `${files.length} goldens read`);
  const list = readList();
  // Every entry says why it stands and until when; "?" is what the regenerator writes for a person to decide. One
  // words may head more than one entry, for pages that stand for different reasons, but a page is in one of them.
  const seen = new Set();
  for (const e of list.entries) {
    const id = `${e.kind} | ${e.snippet}`;
    assert.ok(KINDS.includes(e.kind), `${id}: a kind of ${KINDS.join(", ")}`);
    assert.ok(UNTIL.includes(e.until), `${id}: until is "${e.until}", not one of ${UNTIL.join(", ")} (decide it, then write it)`);
    assert.ok(typeof e.reason === "string" && e.reason.length > 10 && e.reason !== "?", `${id}: says why it stands`);
    assert.ok(Array.isArray(e.pages) && e.pages.length > 0 && e.pages.every((p, i) => i === 0 || e.pages[i - 1] < p), `${id}: its pages, sorted, each once`);
    for (const p of e.pages) {
      assert.ok(!seen.has(keyOf(p, e.kind, e.snippet)), `${keyOf(p, e.kind, e.snippet)} is in one entry`);
      seen.add(keyOf(p, e.kind, e.snippet));
    }
  }
  assert.deepEqual([...list.entries].sort(listOrder), list.entries, "the list is in its order (UPDATE_HOST_POINTERS=1 writes it so)");
  const listed = new Set(list.entries.flatMap((e) => e.pages.map((p) => keyOf(p, e.kind, e.snippet))));
  const now = new Set([...found.values()].flatMap((f) => [...f.pages].map((p) => keyOf(p, f.kind, f.snippet))));
  assert.deepEqual(
    { new: [...now].filter((k) => !listed.has(k)).sort(), gone: [...listed].filter((k) => !now.has(k)).sort() },
    { new: [], gone: [] },
    "a page points away from the browser (new: say it with a control, fold its command under the button, or list it with why and until when; gone: the page no longer says it, so take it off the list). UPDATE_HOST_POINTERS=1 rewrites the list.",
  );
  // Every fold of kit.fallback's class in the goldens is the kit's: its one summary.
  for (const s of summaries) assert.equal(s, FALLBACK_SUMMARY);
});

/**
 * The pages issue #1293's section D names, which keep their pointers for good: signing in before a session exists (the
 * sign-in pages), a console that cannot read Valkey (the 503 page) and its own Valkey address changed under it (the
 * restart notice), host setup that needs root (a venue's page), the 421 page's tunnel, and (issue #1361) the step on a machine that
 * has no pi-dispatch yet, which no worker can carry out (Add a machine). Two D entries are held to
 * their words instead of their pages: the read-only switch, which shows wherever a console is read-only, and (issue
 * #1293 PR 6c) the sandbox gateway's "enabled by hand per host", which shows wherever the browser terminal is described
 * and is followed there by why: it needs its own HTTPS origin and an enrollment of the console's sign-in origins, which
 * no browser may make (REQ-SANDBOX-BROWSER-GATEWAY). And (issue #1361) a lost spend counter beside an always-on
 * automation with a day hold: no machine can say what it spent, so no button may write a number for it. And (issue #1314) the trial of a
 * drafted sentence: it pays for replays on the machine that keeps the runs, and a person starts it there; the page shows what it found.
 * Issue #1683's sentence on a shared pool that is gone says how it went, and the way on is the choice under it.
 * And (issue #1841) where Antigravity's program is: the setting names a program the worker starts, so no browser may write it, and the page gives the whole line.
 */
const SECTION_D_PAGES = /^(?:login|login-code|panels\/login-[a-z-]+|error-503|error-421|panels\/venue-[a-z-]+|(?:panels\/)?host-add(?:-[a-z-]+)?|panels\/restart-needed(?:-managed)?|panels\/host-away(?:-idle)?|panels\/connections-plans-agent-(?:off|silent))$/;
const SECTION_D_WORDS = Object.freeze(["PI_CONSOLE_READ_ONLY=1", "Somebody took it out of the file by hand, so this automation starts nothing until you choose.", "It is off by default and enabled by hand per host.", "Lower the cap until it resets, or raise the counter by hand, as docs/costs.md says under When a counter resets.", "pi-dispatch canary --instructions --trigger <arg> --group <arg> --candidate"]);

test("section D is what stays outside the browser for good, and every other entry names the pull request that removes it", () => {
  const list = readList();
  const counts = Object.fromEntries(UNTIL.map((u) => [u, list.entries.filter((e) => e.until === u).length]));
  // Since PR 6c moved the gateway's switch to D, every entry left is section D's: the ratchet is at its floor, and a
  // pull request that adds a pointer names itself here again.
  assert.ok(counts.D > 0 && counts.D <= list.entries.length, JSON.stringify(counts));
  for (const e of list.entries.filter((x) => x.until === "D" && !SECTION_D_WORDS.includes(x.snippet))) {
    assert.deepEqual(e.pages.filter((p) => !SECTION_D_PAGES.test(p)), [], `${e.kind} | ${e.snippet}: section D holds only its own pages`);
  }
  // The read-only switch stands for good, and only as itself: a read-only page's other pointers keep their own entries.
  const readOnly = list.entries.filter((e) => e.kind === "env" && e.snippet === "PI_CONSOLE_READ_ONLY=1");
  assert.deepEqual(readOnly.map((e) => e.until), ["D"]);
});
