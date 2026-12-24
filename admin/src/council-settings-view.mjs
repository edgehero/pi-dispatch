/**
 * What a project's Settings say of its council (issue #1242, the WorkProjectSettings card), in one shape for every reader of that
 * page: its settings, how its shadow record stands and what it cost, what it knows, and which automations leave it out. The
 * settings come from projects.json alone, so they are drawn, and can be changed, while Valkey does not answer.
 *
 * WHAT A ROLE GETS (REQ-CONSOLE-SECURITY (l)). A viewer reads the mode, the members with their models, the caps, what it may decide
 * and the counts. The notes, what a member looks for and what was decided on a miss are an operator's: the first two are a person's
 * own words, and the third quotes a request.
 */
import { councilBar, councilShadowTally } from "@edgehero/pi-dispatch/council-count";
import { distinctDecisions } from "@edgehero/pi-dispatch/council-bounds";
import { COUNCIL_LISTED } from "@edgehero/pi-dispatch/council-record";
import { COUNCIL_DEFAULTS, COUNCIL_MEMBERS_MAX, councilSetupDigest } from "@edgehero/pi-dispatch/council-settings";
import { freshnessOf } from "@edgehero/pi-dispatch/knowledge";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { councilDrawn } from "./council-words.mjs";

const DAY = 86_400_000;
/** The stretch the counts and the cost are of. A record is kept a little longer (`COUNCIL_KEPT_MS`). */
export const COUNCIL_RECORD_DAYS = 30;
/** How many misses are named, the newest. */
export const COUNCIL_MISSES_SHOWN = 3;
/** The roles and what each looks for that a project's first council is offered, the card's three. Their models are a person's to choose. */
export const COUNCIL_FIRST_MEMBERS = Object.freeze([
  ["risk", "what could go wrong, and what cannot be undone"], ["maintainer", "what the repository and earlier answers already decide"], ["cost", "what each choice spends"],
].map(([role, looksFor]) => Object.freeze({ role, model: "", looksFor })));

/** Outcomes that say a request did not come to a person over its own merits: it was settled, marked, or taken back before the count. */
const NOT_SENT = Object.freeze(["would-settle", "settled", "advised", "taken-over", "request-changed"]);

/**
 * A project's council records as its Settings count them, over what the one reader of them read (`settingsOf`, council-view.mjs): its
 * `records`, newest first, with how many were `unreadable`, and its earlier `decisions`. `readText(id)` answers a council's private half, asked
 * for the misses alone; null where the page is no operator's. Throws what it throws.
 */
export async function countCouncilRecord({ records, unreadable, decisions, council, now, readText = null }) {
  const recent = records.filter((r) => r.at > now - COUNCIL_RECORD_DAYS * DAY);
  const ended = recent.filter((r) => r.state === "finished");
  const sent = ended.filter((r) => !r.outcomes.some((word) => NOT_SENT.includes(word)));
  const why = new Map();
  for (const r of sent) for (const word of r.outcomes) why.set(word, (why.get(word) ?? 0) + 1);
  const setup = council === null ? null : councilSetupDigest(council);
  const tally = council === null ? { would: 0, agreed: 0, misses: [] } : councilShadowTally(records, setup);
  const misses = tally.misses.slice(0, COUNCIL_MISSES_SHOWN).map((id) => records.find((r) => r.id === id));
  const said = await Promise.all(misses.map((r) => (readText === null ? null : readText(r.id))));
  return {
    // One that waits or votes: a change of the settings ends it (`request-changed`).
    running: records.filter((r) => r.state !== "finished").length, bar: councilBar(records, setup),
    councils: recent.length, unreadable, atLeast: records.length >= COUNCIL_LISTED,
    costMicros: recent.reduce((sum, r) => sum + (r.costMicros ?? 0), 0),
    sent: sent.length, why: [...why.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([word]) => word),
    tally: { would: tally.would, agreed: tally.agreed, more: Math.max(0, tally.misses.length - COUNCIL_MISSES_SHOWN), misses: misses.map((r, i) => ({ id: r.id, kind: r.request.kind, item: r.request.item, runId: r.request.runId, would: wordsOf(said[i], r.would), chose: wordsOf(said[i], r.person?.choice ?? null) })) },
    decisions: distinctDecisions(decisions).filter((d) => d.choice !== null).length,
  };
}
const wordsOf = (text, key) => text?.choices?.find((c) => c.key === key)?.label ?? null;

/**
 * The standing answers of `project` its council reads, `{ read, held }`, or null where that is not known: `held` are the ones a changed file, their age
 * or their words hold back (issue #1317), which no council is told. The triggers file says it alone for answers nothing can hold back, and
 * `counts()` is asked for the rest: the knowledge service's row of this project, whose looks are Valkey's.
 */
export async function standingAnswersOf(project, { triggersPath, fs, counts = async () => null }) {
  if (typeof triggersPath !== "string") return null;
  let own;
  try { own = (parseTriggersDocument(String(fs.readFileSync(triggersPath, "utf8")), triggersPath).standingAnswers ?? []).filter((a) => a.projects.includes(project)); }
  catch { return null; }
  const alone = own.map((a) => freshnessOf(a, new Map(), { now: 0 }).stale);
  if (own.every((a, i) => alone[i] === true || (a.sources === undefined && a.reviewAfterDays === undefined))) return { read: alone.filter((stale) => !stale).length, held: alone.filter(Boolean).length };
  const row = await counts().catch(() => null);
  return Number.isSafeInteger(row?.answers) && Number.isSafeInteger(row.reconfirm) ? { read: row.answers - row.reconfirm, held: row.reconfirm } : null;
}

/** The models the form offers: the priced ones of the providers this deployment's triggers, its settings and the council already use. */
export function councilModelChoices({ council, triggers, defaults = null, priced }) {
  const providers = new Set([...(council?.members ?? []).map((m) => m.model), ...(Array.isArray(triggers) ? triggers : []).flatMap((t) => [...(t.provider ? [`${t.provider}/`] : []), ...(t.models ?? []), ...(t.fallbackModels ?? [])]), ...(defaults?.provider ? [`${defaults.provider}/`] : [])].map((ref) => String(ref).split("/")[0]));
  return (Array.isArray(priced) ? priced : []).filter((ref) => providers.has(String(ref).split("/")[0])).slice(0, 200);
}

/** The settings as the page draws them for `role`, `form` what the form starts from where this reader may change them. */
export function councilSettingsView({ project, council, role, acts }) {
  const operator = role === "operator";
  const c = council;
  const members = (c?.members ?? []).map((m) => ({ role: m.role, model: m.model, ...(operator ? { looksFor: m.looksFor } : {}) }));
  const base = {
    project, mode: c?.mode ?? "off", none: c === null, members,
    rounds: c?.rounds ?? COUNCIL_DEFAULTS.rounds, maxCostUsd: c?.maxCostUsd ?? COUNCIL_DEFAULTS.maxCostUsd, dayUsd: c?.dayUsd ?? COUNCIL_DEFAULTS.dayUsd, maxMinutes: c?.maxMinutes ?? COUNCIL_DEFAULTS.maxMinutes,
    may: [...(c?.mandate.classes ?? []), ...(c?.mandate.gates ?? [])], decisionModel: c?.decisionModel ?? null,
    notes: operator ? c?.notes ?? null : undefined, hasNotes: typeof c?.notes === "string",
  };
  if (!acts) return base;
  const rows = members.length > 0 ? members : COUNCIL_FIRST_MEMBERS;
  return { ...base, form: { drawn: councilDrawn(c), rows, spare: Math.max(0, COUNCIL_MEMBERS_MAX - rows.length) } };
}
