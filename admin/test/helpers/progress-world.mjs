/**
 * The parts of the WorkProgressCalm card's three projects over ten weeks (issue #1668), as the facts a worker would have written down, read through the
 * console's own service: no state, sentence or count here is written by hand. A letter is what a part was in a week: 0 not started, 1 planned,
 * 2 being built, 3 works, 4 proven, x broke; - is a week before it was named.
 */
import { withPartFact } from "@edgehero/pi-dispatch/part-state";
import { progressOf } from "@edgehero/pi-dispatch/progress-record";
import { partsOf } from "@edgehero/pi-dispatch/project-parts";
import { weekAfter, weekAt, weekOf } from "@edgehero/pi-dispatch/week-record";
import { makeProgressService } from "../../src/progress-view.mjs";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const part = (id, name, more) => ({ id, name, ...more });
export const PROGRESS_OF = Object.freeze({
  web: { repair: ["bug"], parts: [
    part("sign-in", "Sign in", { test: "signing in and out", label: "sign-in" }), part("orders", "Orders", { test: "opening and changing an order", files: ["src/orders/**"] }),
    part("search", "Search", { test: "finding an order by its number", files: ["src/search/**"] }), part("checkout", "Checkout", { test: "paying with a new and a saved card", label: "checkout", files: ["src/checkout/**"] }),
    part("exports", "Exports", { label: "exports" }), part("invoices", "Invoices", { label: "invoices" }),
  ] },
  api: { repair: ["bug"], parts: [part("keys", "Keys", { label: "keys" }), part("orders", "Orders", { label: "orders" }), part("webhooks", "Webhooks", { label: "webhooks" }), part("rate-limits", "Rate limits", { label: "limits" }), part("exports", "Exports", { files: ["src/export/**"] })] },
  billing: { parts: [part("plans", "Plans", { label: "plans" }), part("payments", "Payments", { label: "payments" }), part("invoices", "Invoices", { label: "invoices" }), part("exports", "Exports", { label: "exports" })] },
});
const LINES = Object.freeze({
  web: { "sign-in": "2344444444", orders: "1223444444", search: "0012344444", checkout: "012234xx34", exports: "0001122222", invoices: "0000011122" },
  api: { keys: "4444444444", orders: "3444444444", webhooks: "1223444444", "rate-limits": "0000112223", exports: "0012222222" },
  billing: { plans: "4444444444", payments: "3444444444", invoices: "0011222222", exports: "0000000111" },
});
//             product of which repair, upkeep, the pipeline itself
const WENT = Object.freeze([[6, 1, 1, 3], [7, 1, 1, 4], [7, 2, 1, 5], [8, 2, 1, 3], [9, 2, 1, 3], [7, 1, 1, 3], [10, 8, 1, 3], [9, 5, 1, 2], [8, 1, 1, 1], [3, 0, 0, 1]]);
const ASKED = Object.freeze([9, 8, 11, 6, 5, 4, 8, 5, 3, 1]);
const WORD = Object.freeze({ 0: "none", 1: "planned", 2: "building" });
const sha = (n) => n.toString(16).padStart(40, "0");

/** One part's facts from its letters, `weeks` the ten of them. A test ran on the Tuesday of each week in which it worked or broke. */
export function factsOf(line, weeks, member = "github:acme/web") {
  let facts = [];
  const add = (fact) => { facts = withPartFact(facts, fact); };
  const from = line.search(/[^-]/);
  const named = weeks[from].fromMs + HOUR;
  const early = "34".includes(line[from]);
  if (early) add({ k: "passed", at: named - (line[from] === "4" ? 20 : 1) * DAY, sha: sha(1), run: "main-0" });
  if (line[from] === "4") add({ k: "passed", at: named - 9 * DAY, sha: sha(2), run: "main-00" });
  for (const [i, letter] of [...line].entries()) {
    if (letter === "-") continue;
    const at = weeks[i].fromMs + DAY + 9 * HOUR;
    if (WORD[letter]) add({ k: "work", at, word: WORD[letter] });
    else if (letter === "x") add({ k: "failed", at, sha: sha(i + 20), run: `main-${i}`, member, line: "paying with a saved card", merges: [498] });
    else add({ k: "passed", at, sha: sha(i + 40), run: `main-${i}`, member, ...(line[i - 1] === "x" && { fix: 503, round: 2 }) });
  }
  return { named: early && line[from] === "4" ? named - 21 * DAY : early ? named - 2 * DAY : named, facts, open: 0 };
}

/**
 * What `deps.projectProgress` is, over the card's parts. `lines` other letters for a project; `more` facts beside a part's letters, by its id; `marked` parts a person marked, `{ checkout: { by, at } }`; `pictures` which of
 * the ten weeks have one; `gone` weeks nobody kept and `newer` ones a newer release wrote, by their place; `down` a store that does not answer; `waits` a photo that waits.
 */
export function progressWorld({ now, projects = [], zone = "Europe/Amsterdam", lines = LINES, marked = {}, more = {}, pictures = [0, 2, 4, 6, 9], gone = [], newer = [], down = false, short = [], waits = false, host = "mini1", decided = [], went = WENT, asked = ASKED, unsure = false } = {}) {
  const running = weekAt(now, zone).week;
  const weeks = Array.from({ length: 10 }, (_, i) => weekOf(weekAfter(running, i - 9), zone));
  const answers = (value) => { if (down) throw new Error("no answer"); return value; };
  const kept = new Map(projects.filter((p) => lines[p.id]).map((p) => [p.id, new Map(partsOf(p).filter((x) => lines[p.id][x.id]).map((x) => {
    const own = factsOf(lines[p.id][x.id], weeks, p.members[0]);
    const got = { ...own, facts: (more[x.id] ?? []).reduce(withPartFact, own.facts) };
    return [x.id, marked[x.id] === undefined ? got : { ...got, facts: withPartFact(got.facts, { k: "marked", ...marked[x.id] }) }];
  }))]));
  // One nobody looked at yet is as it is named now, as the store says it.
  const partsFor = (id, ids) => new Map(ids.map((x) => [x, kept.get(id)?.get(x) ?? { named: now, facts: [], open: 0 }]));
  const picture = (id, i) => (!pictures.includes(i) ? null : { host, name: "screen.png", type: "image/png", size: 48_213, sha256: "a".repeat(64), at: Math.min(now, weeks[i].fromMs + 2 * DAY), what: "Deploy web to staging", run: `main-${i}` });
  const record = (project, week) => {
    const i = weeks.findIndex((w) => w.week === week);
    if (i === -1 || gone.includes(i)) return null;
    if (newer.includes(i)) return { newer: true };
    const [product, repair, upkeep, self] = went[i];
    const tasks = Array.from({ length: product }, (_, n) => ({ ref: `github:acme/${project.id}#${1000 + 20 * i + n}`, kind: "product" }));
    const labels = new Map(tasks.map((t, n) => [t.ref, n < repair ? ["bug"] : n === product - 1 ? ["exports"] : unsure ? null : []]));
    const progress = progressOf({ project, parts: partsFor(project.id, partsOf(project).map((x) => x.id)), week: weeks[i], nowMs: now, tasks, labels, paths: new Map(), asked: asked[i], picture: picture(project.id, i), decided });
    return progress === null ? null : { progress, finished: { product, upkeep, self, none: 0 }, days: [], runs: tasks.length, tasks, short };
  };
  const store = {
    parts: async (id, ids) => answers(partsFor(id, ids)),
    pictures: async (id, list) => answers(list.map((week) => picture(id, weeks.findIndex((w) => w.week === week)))),
    photoWaits: async () => answers(waits),
  };
  const of = (id) => projects.find((p) => p.id === id);
  return makeProgressService({
    redis: null, now: () => now, store,
    weeks: { zone: () => zone, store: { read: async (id, list) => answers(list.map((week) => (week === running ? null : record(of(id), week)))) }, readerNow: async () => ({ read: async ({ project, weeks: list }) => answers(list.map((w) => record(project, w.week))) }) },
  });
}
