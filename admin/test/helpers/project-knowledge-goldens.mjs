/**
 * A project's Knowledge tab (issue #1317, the WorkKnowledgeCalm card), each state as the whole page. The page's data is what the console's own
 * knowledge service makes of a triggers file, the kept looks and the notes on disk and in the stores' doubles: no row is written by hand.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answerStandingSource } from "@edgehero/pi-dispatch/answerer";
import { sourceKey } from "@edgehero/pi-dispatch/knowledge";
import { makeKnowledgeService } from "../../src/knowledge-data.mjs";
import { drawProjectPage, PAGES_NOW, PROJECTS } from "./project-page-goldens.mjs";
import { tempDir } from "./temp-dir.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ago = (ms) => PAGES_NOW - ms;
const iso = (ms) => new Date(ago(ms)).toISOString();
const sha = (start) => start.padEnd(40, "0");
const API = "github:acme/api";
const DOCS = "github:acme/api-docs";
const file = (path, id, repo = API) => ({ repo, path, sha: sha(id) });

/** The card's four answers, and one that rests on a file of the project's other repository. */
export const ANSWERS = Object.freeze([
  { id: "sa-node", title: "Which Node version?", text: "22, from .nvmrc", projects: ["api"], repo: API, sources: [file(".nvmrc", "77ab019")], adopted: { at: iso(20 * DAY), by: "sam" } },
  { id: "sa-docs", title: "Where do API changes get documented?", text: "In acme/api-docs, docs/changes.md.", projects: ["api", "docs"], repo: API, sources: [file("README.md", "91ce02a"), file("docs/changes.md", "5512fe0", DOCS)], adopted: { at: iso(27 * DAY), by: "ops", from: "gh-77c1" } },
  { id: "sa-staging", title: "Staging URL", text: "https://staging.acme.dev", projects: ["api"], repo: API, adopted: { at: iso(98 * DAY), by: "ops" }, reviewAfterDays: 90 },
  { id: "sa-tests", title: "Which command runs the export tests?", text: "npm run test:export", projects: ["api"], repo: API, sources: [file("package.json", "4b7d0e2")], adopted: { at: iso(6 * DAY), by: "sam", from: "resident:triage" }, reviewAfterDays: 180 },
]);
const look = (over = {}) => ({ host: "mini1", why: null, triedAt: over.at ?? ago(HOUR), ask: null, ...over });
/** What the workers last read of each file: `[source, row]`. */
export const LOOKS = Object.freeze([
  [file("README.md", ""), look({ at: ago(3 * HOUR), sha: sha("c0ffee1") })],
  [file("docs/changes.md", "", DOCS), look({ at: ago(3 * HOUR), sha: sha("5512fe0") })],
  [file("package.json", ""), look({ at: ago(2 * HOUR), sha: sha("4b7d0e2") })],
  [file(".nvmrc", ""), look({ at: ago(5 * DAY), sha: sha("77ab019"), why: "refused", triedAt: ago(HOUR) })],
]);
export const NOTES = Object.freeze([
  { v: 1, id: "a1".repeat(12), project: "api", at: ago(2 * HOUR), runId: "gh-a40b", repo: API, title: "How are the export tests seeded?", text: "Run npm run seed:export before the tests.", sources: [file("scripts/seed.ts", "0c41d77")] },
  { v: 1, id: "b2".repeat(12), project: "api", at: ago(DAY), runId: "resident:triage", repo: API, title: "Who answers a billing question first?", text: "The person on the support rota.", sources: [] },
]);
export const KEPT = Object.freeze([
  { id: "c1".repeat(16), question: "May the export leave out deleted rows?", answer: "yes, always", at: ago(9 * DAY), by: "operator" },
  { id: "c2".repeat(16), question: "Do we charge per API key or per account?", answer: "per API key", at: ago(4 * DAY), by: "operator", item: "github:acme/api#131" },
]);

/** The console's own service over these files and stores; `down` is a store that does not answer. */
export function knowledgeSite({ answers = ANSWERS, looks = LOOKS, notes = NOTES, unreadable = 0, projects = PROJECTS, text = null, down = [], rows = [] } = {}) {
  const dir = join(tempDir("project-knowledge-"), "op");
  mkdirSync(dir);
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), valkeyUrl: "redis://127.0.0.1:1" };
  writeFileSync(paths.triggersPath, text ?? JSON.stringify({ version: 24, triggers: [], standingAnswers: answers }));
  writeFileSync(paths.projectsFile, projects === null ? "{" : JSON.stringify({ version: 1, projects: projects.map(({ id, members }) => ({ id, members })) }));
  const failing = (name, fn) => async (...args) => { if (down.includes(name)) throw new Error("no answer"); return fn(...args); };
  return makeKnowledgeService({
    paths, now: () => PAGES_NOW, redisFn: () => ({ on() {}, disconnect() {} }), readTimeoutMs: 1000, waitMs: 20, pollMs: 5,
    looksFn: () => ({ read: failing("looks", () => { const kept = new Map(); for (const [ref, row] of looks) kept.set(sourceKey(ref), [...(kept.get(sourceKey(ref)) ?? []), row]); return kept; }), ask: async () => "ask0000000000000" }),
    notesFn: () => ({ open: failing("notes", (id) => ({ notes: notes.filter((n) => n.project === id), unreadable: id === "api" ? unreadable : 0 })), one: async (id, note) => notes.find((n) => n.project === id && n.id === note) ?? null, settle: async () => true }),
    draftsFn: () => ({ readMeta: async () => null, cited: async () => ({}), publicSnapshot: async () => ({ state: "ok", rows, partial: false }) }),
  });
}
/** The kept drafts that cite the card's answers, as often as the card says. */
const CITED = Object.freeze(ANSWERS.flatMap((a) => Array.from({ length: { "sa-node": 11, "sa-docs": 3, "sa-tests": 6 }[a.id] ?? 0 }, () => ({ sources: [{ kind: "standing", id: answerStandingSource(a).id }] }))));

/** The page, over the service on `site`, for `query` after the project's id. */
export function drawKnowledge({ query = "", site = {}, settled = { settled: KEPT }, knowledge, ...rest } = {}) {
  const service = knowledge === null ? null : knowledgeSite(site);
  return drawProjectPage("project-knowledge", { query: `id=api${query}`, knowledge: service === null ? null : (ask) => service.read(ask), settled, ...rest });
}
const draw = (opts) => async () => { const got = await drawKnowledge(opts); if (got.status !== 200) throw new Error(`HTTP ${got.status}`); return got.html; };
const both = (name, opts) => ({ [`${name}.operator`]: draw(opts), [`${name}.viewer`]: draw({ ...opts, role: "viewer" }) });

const W160 = "W".repeat(150);
const LONG = Object.freeze({
  answers: [{ ...ANSWERS[1], title: W160, text: `${"a-word-that-nobody-breaks-".repeat(20)}\nand a second line`, sources: [file(`${"a-long-folder-name/".repeat(8)}file.md`, "91ce02a")] }, { ...ANSWERS[2], text: `Its words hide ${"\u200b"}one.` }],
  notes: [{ ...NOTES[0], title: W160, text: "word ".repeat(300).trim(), sources: [file(`${"x".repeat(180)}.ts`, "0c41d77"), file("docs/changes.md", "5512fe0", DOCS)] }],
  looks: [],
});
const many = (n, of) => Array.from({ length: n }, (_, i) => of(i));
export const MANY = Object.freeze({
  answers: many(200, (i) => ({ ...ANSWERS[i % 4], id: `sa-${i}`, title: `Question ${i + 1}`, adopted: { at: iso((i % 4 === 2 ? 98 : 1 + (i % 40)) * DAY), by: "sam" }, projects: ["api"] })),
  notes: many(100, (i) => ({ ...NOTES[i % 2], id: i.toString(16).padStart(24, "0"), title: `Note ${i + 1}`, at: ago((i + 1) * HOUR) })),
});
export const KEPT_LONG = Object.freeze({ id: "d1".repeat(16), question: `${"Which of the two ways to name a customer do our pages, our letters and our reports use, ".repeat(2)}please?`, answer: "Account.", at: ago(HOUR), by: "operator", item: "github:acme/api#520" });

export const PROJECT_KNOWLEDGE_DRAW = Object.freeze({
  ...both("project-knowledge", { site: { rows: CITED } }),
  "project-knowledge-agent.viewer": draw({ role: "agent" }),
  "project-knowledge-read-only.operator": draw({ readOnly: true }),
  ...both("project-knowledge-empty", { site: { answers: [], notes: [] }, settled: { settled: [] }, query: "" }),
  "project-knowledge-add.operator": draw({ query: "&open=add" }),
  "project-knowledge-note.operator": draw({ query: `&open=note&of=${NOTES[0].id}` }),
  "project-knowledge-answer.operator": draw({ query: "&open=answer&of=sa-docs" }),
  "project-knowledge-kept.operator": draw({ query: `&open=kept&of=${KEPT_LONG.id}`, settled: { settled: [KEPT_LONG, ...KEPT] } }),
  "project-knowledge-gone.operator": draw({ query: `&open=note&of=${"f".repeat(24)}` }),
  // Each read by itself: the kept looks, the notes, the triggers file, and nothing at all.
  "project-knowledge-looks-unread.operator": draw({ site: { down: ["looks"] } }),
  "project-knowledge-notes-unread.operator": draw({ site: { down: ["notes"] }, settled: null }),
  // Notes a newer release wrote: counted and said, with none that this one can draw.
  ...both("project-knowledge-newer", { site: { notes: [], unreadable: 2 } }),
  "project-knowledge-file-unread.operator": draw({ site: { text: "{" } }),
  ...both("project-knowledge-unread", { knowledge: null, settled: null }),
  "project-knowledge-long.operator": draw({ site: LONG, settled: { settled: [KEPT_LONG] } }),
  "project-knowledge-many.operator": draw({ site: { answers: MANY.answers, notes: MANY.notes }, settled: { settled: many(12, (i) => ({ ...KEPT[1], id: `${i}`.padStart(32, "e"), question: `Kept ${i + 1}?` })) } }),
});
export const PROJECT_KNOWLEDGE_STATES = Object.freeze(Object.keys(PROJECT_KNOWLEDGE_DRAW));
