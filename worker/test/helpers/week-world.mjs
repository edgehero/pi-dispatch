/**
 * Three weeks of one project, written out so they can be counted by hand (issue #1572). Europe/Amsterdam, and the clock goes back on the
 * Sunday of the second week, so that one is 169 hours long. It is Monday 2 November 2026, 01:30 there.
 *
 *   item  what it is                                            finished              kind, and by which rule
 *   #1    label Feature, pull request #101 merged               Tue 13 Oct            product, the label
 *   #2    labels bug and docs, closed as completed              Sun 18 Oct 23:59:59   product, the first rule that fits
 *   #3    made by "Update dependencies", merged                 Wed 14 Oct            upkeep, the automation
 *   #9    label feature, still open                             not                   (its $0.10 counts in the week all the same)
 *   #4    made by the schedule nightly-check, closed            Thu 22 Oct            the pipeline itself, by the schedule's id
 *   #5    no label a rule names, made by nobody                 Sun 25 Oct 23:30      not sorted (22:30 in UTC, after the change)
 *   #1    its second pull request merged                        Tue 27 Oct            counted once: not again
 *   #7    label feature, closed as not planned                  Tue 27 Oct            not finished
 *   #8    label feature, closed as completed                    Wed 28 Oct            product
 *   #10 #11  made by "Fix main", merged                         Thu 29, Fri 30 Oct    the pipeline itself
 *   #12   made by the schedule nightly-check, merged            Sat 31 Oct            the pipeline itself
 *   ops 1 a task in a folder, a person applied its change       Sun 1 Nov             not sorted
 *
 *   week    product  upkeep  itself  not sorted   paid                                      on plans
 *   12 Oct  2        1       0       0            1.00 + 0.50 + 2.00 + 0.40 + 0.10 = 4.00   0
 *   19 Oct  0        0       1       1            0.30 + 0.20 = 0.50                        1.20
 *   26 Oct  1        0       3       1            0.60 + 0.25 + 0.25 + 0.90 + 1.00 = 3.00   2.40
 */
import { workFactsKey, workLabelsKey } from "../../src/work-record.mjs";
import { roadmapKeys } from "../../src/roadmap-store.mjs";

export const ZONE = "Europe/Amsterdam";
export const NOW = Date.parse("2026-11-02T00:30:00Z");
export const WEEKS = Object.freeze(["2026-10-12", "2026-10-19", "2026-10-26"]);
export const PROJECT = "weekly";
export const REPO = "acme/weekly";
export const REF = (n) => `github:${REPO}#${n}`;
export const FOLDER_REF = `local:${PROJECT}#1`;
export const RULES = Object.freeze([
	{ kind: "product", label: "Feature" }, { kind: "product", label: "bug" }, { kind: "upkeep", label: "docs" },
	{ kind: "upkeep", automation: "Update dependencies" }, { kind: "self", automation: "Fix main" }, { kind: "self", automation: "nightly-check" },
]);
/** The automations as `automationRows` gives them. */
export const ROWS = Object.freeze([
	{ index: 0, type: "label", id: null, forge: "github", name: "Fix issues", called: "Fix issues" },
	{ index: 1, type: "label", id: null, forge: "github", name: "Update dependencies", called: "Update dependencies" },
	{ index: 2, type: "label", id: null, forge: "github", name: "Fix main", called: "Fix main" },
	{ index: 3, type: "cron", id: "nightly-check", forge: "github", name: null, called: "check (Trigger 4)" },
]);

let made = 0;
/** A run record: on item `n`, ended `at`, `usd` in all, of which a plan carried `plan`. */
export const run = (n, at, usd, { row = 0, plan = 0, project = PROJECT, jobId = `run-${(made += 1)}`, ...more } = {}) => ({
	v: 1, jobId, project, kind: "github", ...(n === null ? {} : { target: `${REPO}#${n}` }), triggerIndex: row, triggerType: "label", flow: "fix",
	startedAt: new Date(Date.parse(at) - 600_000).toISOString(), endedAt: at, outcome: "completed", reason: "completed", exitCode: 0, budgetReserved: true,
	provider: plan > 0 ? "openai-codex" : "openrouter", model: "m", ...(plan > 0 ? { notionalProviders: ["openai-codex"] } : {}),
	tokens: usd === null ? null : { total: 10, metered: true, cost: usd + plan, ...(plan > 0 ? { costNotional: plan } : {}) }, ...more,
});
export const RUNS = Object.freeze([
	run(1, "2026-10-12T09:00:00Z", 1), run(1, "2026-10-13T09:00:00Z", 0.5), run(2, "2026-10-16T09:00:00Z", 2), run(3, "2026-10-14T08:00:00Z", 0.4, { row: 1 }), run(9, "2026-10-17T08:00:00Z", 0.1),
	run(4, "2026-10-21T08:00:00Z", 0.3, { jobId: "repeat:nightly-check:1792569600000", triggerIndex: undefined }), run(5, "2026-10-25T21:00:00Z", 0.2, { plan: 1.2, row: 9 }),
	run(1, "2026-10-26T09:00:00Z", 0.6), run(10, "2026-10-29T08:00:00Z", 0.25, { row: 2 }), run(11, "2026-10-30T08:00:00Z", 0.25, { row: 2 }), run(8, "2026-10-28T08:00:00Z", 0.9, { plan: 2.4 }),
	run(12, "2026-10-31T08:00:00Z", 1, { jobId: "repeat:nightly-check:1793433600000", triggerIndex: undefined }), run(7, "2026-10-08T08:00:00Z", 5),
	run(1, "2026-10-27T09:00:00Z", 70, { project: "other" }),
]);
const at = (iso) => Date.parse(iso);
export const issue = (n, more) => ({ v: 1, item: REF(n), type: "issue", project: PROJECT, pr: null, itemState: "open", closedAt: null, lookedAt: NOW, ...more });
const byPull = (n, number, iso) => issue(n, { pr: { number, state: "merged", closedAt: at(iso) }, itemState: "closed", closedAt: at(iso) });
const closed = (n, iso, closedAs = "completed") => issue(n, { itemState: "closed", closedAt: at(iso), closedAs });
/** The work records' facts as they were at the end of each week: #1's pull request is another by the third. */
export const FACTS = (week) => [
	byPull(1, 101, "2026-10-13T10:00:00Z"), closed(2, "2026-10-18T21:59:59Z"), byPull(3, 103, "2026-10-14T10:00:00Z"), issue(9), ...(week < 2 ? [issue(7)] : []),
	...(week >= 1 ? [closed(4, "2026-10-22T10:00:00Z"), closed(5, "2026-10-25T22:30:00Z")] : []),
	...(week >= 2 ? [byPull(1, 110, "2026-10-27T10:00:00Z"), closed(7, "2026-10-27T10:00:00Z", "not-planned"), closed(8, "2026-10-28T10:00:00Z"), byPull(10, 120, "2026-10-29T10:00:00Z"), byPull(11, 121, "2026-10-30T10:00:00Z"), byPull(12, 122, "2026-10-31T10:00:00Z")] : []),
];
export const LABELS = { 1: ["feature"], 2: ["docs", "bug"], 3: [], 4: [], 5: ["question"], 7: ["feature"], 8: ["feature", "p1"], 9: ["feature"], 10: [], 11: [], 12: [] };
export const FOLDER_ROWS = [{ item: FOLDER_REF, task: { closed: { how: "applied", at: "2026-11-01T12:00:00.000Z" } } }, { item: "local:other#1", task: { closed: { how: "applied", at: "2026-11-01T12:00:00.000Z" } } }, { item: `local:${PROJECT}#2`, task: { closed: { how: "dropped", at: "2026-11-01T12:00:00.000Z" } } }];

/** The two columns a person counts, by hand from the table above. */
export const BY_HAND = Object.freeze([
	{ finished: { product: 2, upkeep: 1, self: 0, none: 0 }, paid: 4_000_000, plan: 0, runs: 5 },
	{ finished: { product: 0, upkeep: 0, self: 1, none: 1 }, paid: 500_000, plan: 1_200_000, runs: 2 },
	{ finished: { product: 1, upkeep: 0, self: 3, none: 1 }, paid: 3_000_000, plan: 2_400_000, runs: 5 },
]);

/** Puts the facts of `week` and the labels in Valkey, and answers what takes them out again. */
export async function writeWeekWorld(redis, week = 2) {
	const facts = new Map(FACTS(week).map((f) => [f.item, f]));
	for (const [item, f] of facts) await redis.set(workFactsKey(item), JSON.stringify(f), "PX", 600_000);
	for (const [n, labels] of Object.entries(LABELS)) await redis.set(workLabelsKey(REF(n)), JSON.stringify(labels), "PX", 600_000);
	const keys = [...FACTS(2).map((f) => workFactsKey(f.item)), ...Object.keys(LABELS).map((n) => workLabelsKey(REF(n))), ...Object.values(roadmapKeys(PROJECT)), `week:p:${PROJECT}`, "week:p:fresh", "week:zone", "week:claim"];
	return async () => { await redis.del(...keys); };
}
/** One reading of the run history, whole since `fromMs`. */
export const historyOf = (records = RUNS, { fromMs = 0, state = "ok", skipped = 0 } = {}) => async () => ({ records, mirrorState: state, coverage: { skipped, localHosts: ["mini1"], local: { fromMs }, mirror: state === "ok" ? { fromMs, truncated: false, hosts: ["mini1"] } : null } });
