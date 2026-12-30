/** What a worker keeps of a default branch after a merge (issue #1581), made with its own steps (`@edgehero/pi-dispatch/main-check`), so no page is drawn from a shape no worker writes. */
import { branchMoved, freshMain, resultOf, testBegan, testQueued } from "@edgehero/pi-dispatch/main-check";
import { mainHeldKey, mainStateKey } from "@edgehero/pi-dispatch/main-check-store";
import { makeMainCheckService } from "../../src/main-check-view.mjs";

const MIN = 60_000;
export const shaOf = (n) => (n * 2_654_435_761).toString(16).padStart(12, "0").repeat(4).slice(0, 40);
export const PATHS = Object.freeze(["src/**"]);
const PEOPLE = ["sam", "lee"];
const TITLES = { 520: "Tidy the export docs", 519: "Export filters", 518: "Retry a failed export" };

export function makeStates({ now, repo, id }) {
  const merge = (number, ago, over = {}) => ({ number, title: TITLES[number] ?? `Change ${number}`, by: PEOPLE[number % 2], at: now - ago * MIN, sha: shaOf(number), files: ["src/a.js"], ...over });
  const first = () => branchMoved(freshMain({ id, kind: "github", repo }), { branch: "main", tip: shaOf(500), at: now - 300 * MIN, files: null, paths: PATHS });
  const move = (s, tip, ago, merges) => branchMoved(s, { branch: "main", tip: shaOf(tip), at: now - ago * MIN, files: merges.flatMap((m) => m.files), merges, paths: PATHS });
  const say = (s, what, ago) => resultOf({ ...s, want: null }, { sha: s.seen.sha, covers: s.merges.filter((m) => m.test === "waiting").map((m) => m.number), said: { result: what === null ? "passed" : "failed", what: what ?? [] }, runId: `main-${id}-1`, at: now - ago * MIN });
  /** Three merges, the newest of docs alone; `last` the number of the one before it. */
  const three = (last = 519) => move(move(first(), last, 90, [merge(last, 90), merge(518, 100)]), 520, 60, [merge(520, 60, { files: ["docs/a.md"] })]);
  const works = (last) => say(three(last), null, 50);
  return {
    first, merge,
    works,
    /** It worked, and a test of a later merge runs. */
    testing: (number = 521) => { const s = move(say(three(), null, 50), number, 8, [merge(number, 8)]); return testBegan(testQueued(s, { jobId: `main-${id}-2`, sha: s.seen.sha, at: now - 6 * MIN }), `main-${id}-2`); },
    /** It worked, and the repository's own checks on a later merge are read: no job tests it. */
    reading: (number = 521) => move(say(three(), null, 50), number, 8, [merge(number, 8)]),
    untested: () => ({ ...first(), want: null }),
    quiet: () => ({ ...three(), want: null, tries: 3 }),
    fixAt: (over = {}) => ({ ask: "a1", number: 77, branch: "pi/issue-77", jobId: "gh-fix-77", round: 1, at: now - 30 * MIN, heard: now - 40 * MIN, ...over }),
    failsWith: (fix, last) => ({ ...say(three(last), ["Exporting an account answers 500", "The filter by date"], 40), fix }),
  };
}
/** The merges that wait: `[pull request, minutes ago]`. */
export const heldOf = (now, rows) => Object.fromEntries(rows.map(([number, ago]) => [`gh-${number}`, JSON.stringify({ since: now - ago * MIN, at: now - MIN, jobId: `merge-gate-gh-${number}`, number })]));
/** The service over kept states, by the automation's id: one that is absent was never looked at, `null` is a Valkey that does not answer. */
export function mainCheckOver(states, held = {}) {
  const strings = new Map(), hashes = new Map();
  for (const [id, state] of Object.entries(states ?? {})) if (state !== undefined) strings.set(mainStateKey(id), JSON.stringify(state));
  for (const [id, rows] of Object.entries(held)) hashes.set(mainHeldKey(id), rows);
  const down = states === null;
  const answer = (of) => async (key) => { if (down) throw new Error("ECONNREFUSED"); return of(key); };
  return makeMainCheckService({ redis: { get: answer((key) => strings.get(key) ?? null), hgetall: answer((key) => hashes.get(key) ?? {}) } });
}
