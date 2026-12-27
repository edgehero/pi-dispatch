/**
 * Trying a sentence on a trigger's kept runs, as the console shows it (issue #1314): the command a person copies, and what the runs of
 * that command said. THE CONSOLE NEVER RUNS IT, as Models never runs a canary's `Run more`. What a trial is belongs to the worker's
 * `canary-instructions.mjs`, and its numbers are read from run records alone, by the digest of the whole instructions that were tried.
 */
import { CANARY_VENUE_KEYS, INSTRUCTION_RUNS_MAX, candidateInstructions, canaryVenueOfEnv, decodeCandidate, encodeCandidate } from "@edgehero/pi-dispatch/canary-instructions";
import { recordReadable, recordedCanary } from "@edgehero/pi-dispatch/run-history";
import { meteredRunMicros } from "./costs.mjs";

const DIGEST_RE = /^[a-f0-9]{64}$/;
const DOLLAR = 1_000_000;
/** What a run cost, in micros, by the floor and meter rules of Spend, or null where its record holds no known cost. */
const micros = (record) => (Number.isFinite(record?.tokens?.cost) ? meteredRunMicros(record) : null);
const at = (record) => Date.parse(record.endedAt);
const dollars = (value) => (value / DOLLAR).toFixed(2);

/**
 * The most a trial's command offers to spend, in whole dollars, for a person to change: twice what the trigger's last known runs cost
 * each, five of them, with the comparisons beside them. At least a dollar, and a dollar where no run's cost is known.
 */
export function trialCapUsd(records, index, { compareUsd = 0 } = {}) {
  const known = records.filter((r) => recordReadable(r) && !r.canary && r.triggerIndex === index && r.outcome === "completed").sort((a, b) => at(b) - at(a)).slice(0, 20).map(micros).filter((v) => v !== null);
  const mean = known.length === 0 ? 0 : known.reduce((a, b) => a + b, 0) / known.length;
  return String(Math.max(1, Math.ceil((2 * INSTRUCTION_RUNS_MAX * mean) / DOLLAR + INSTRUCTION_RUNS_MAX * compareUsd)));
}

/** The command that tries `sentence` on `entry`'s kept runs, as an argument list, or null where it could not be tried. */
export function trialCommand({ entry, index, groupId = null, sentence, capUsd }) {
  if (candidateInstructions(entry, sentence).refusal !== undefined || decodeCandidate(encodeCandidate(sentence)) !== sentence) return null;
  return ["pi-dispatch", "canary", "--instructions", "--trigger", String(index + 1), ...(groupId === null ? [] : ["--group", groupId]), "--candidate", encodeCandidate(sentence), "--cap-usd", capUsd];
}

/**
 * The deployment's settings a trial is judged by, as this console can read them: what the worker's `.env` says now (`readEnv(keys)`), over
 * this console's own. A line it cannot take counts as set, since the canary refuses beside it too.
 */
export function trialEnvOf({ env = {}, readEnv }) {
  try {
    const { env: set, unread = [] } = readEnv(CANARY_VENUE_KEYS);
    return { ...env, ...set, ...Object.fromEntries(unread.map((key) => [key, "unread"])) };
  } catch { return env; }
}
/**
 * What stands in the way of trying a sentence on this trigger's runs, as far as this console can tell, or null: `limits`, a deployment the
 * canary refuses to run in (its own rule, `canaryVenueOk`), so no command is shown; `skills`, a skill the automation brings itself, which a
 * replay is not given, so the canary refuses unless the repository has one of that name. The machine that kept the runs has the last word.
 */
export function trialStop({ entry, env = {} }) {
  if (!canaryVenueOfEnv(env)) return "limits";
  return typeof entry?.run?.skillsDir === "string" ? "skills" : null;
}
/** The same in words, for a person who would else copy a command that refuses. */
export const TRIAL_STOP_WORDS = Object.freeze({
  limits: "It cannot be tried on kept runs here: a replay does not go through the limits, machine budgets, model endpoints or other venue this deployment sets, so the canary refuses.",
  skills: "This automation brings its own skills, and a replay has the repository's alone: where the repository has no skill of that name, the canary refuses and spends nothing.",
});

/**
 * What the trials of `digest` on trigger `index` said, or null where none is kept: each kept run once, by its newest replay. `cost` and
 * `before` compare only the runs whose replay and original both have a known cost, `priced` of them.
 */
export function trialOf(records, { digest, index }) {
  if (!DIGEST_RE.test(digest ?? "")) return null;
  const newest = new Map();
  for (const record of records) {
    const canary = record?.canary ? recordedCanary(record.canary) : null;
    if (canary === null || canary.instructions !== digest || canary.triggerIndex !== index || !recordReadable(record) || !Number.isFinite(at(record))) continue;
    const seen = newest.get(canary.sourceJobId);
    if (seen === undefined || at(seen.record) < at(record)) newest.set(canary.sourceJobId, { record, asked: canary.asked ?? null });
  }
  if (newest.size === 0) return null;
  const originals = new Map(records.filter((r) => r && !r.canary && newest.has(r.jobId)).map((r) => [r.jobId, r]));
  const out = { runs: newest.size, none: 0, same: 0, other: 0, unknown: 0, ended: 0, cost: 0, before: 0, priced: 0 };
  for (const [source, { record, asked }] of newest) {
    if (record.outcome === "completed" && asked !== null) out[asked] += 1;
    else out.ended += 1;
    const [now, then] = [micros(record), micros(originals.get(source))];
    if (now !== null && then !== null) {
      out.cost += now;
      out.before += then;
      out.priced += 1;
    }
  }
  return out;
}

const COUNTS = Object.freeze(["runs", "none", "same", "other", "unknown", "ended", "cost", "before", "priced"]);
/** A trial rebuilt from its counts alone, or null. */
export function trialShown(raw) {
  if (raw === null || typeof raw !== "object" || !COUNTS.every((key) => Number.isSafeInteger(raw[key]) && raw[key] >= 0) || raw.runs === 0) return null;
  return Object.fromEntries(COUNTS.map((key) => [key, raw[key]]));
}

/** A trial's command rebuilt, or null: words this module's own command is made of, and nothing else. */
export function argvShown(raw) {
  if (!Array.isArray(raw) || raw.length < 9 || raw.length > 11 || !raw.every((word) => typeof word === "string" && /^[A-Za-z0-9_.-]{1,12000}$/.test(word))) return null;
  return raw.slice(0, 3).join(" ") === "pi-dispatch canary --instructions" ? [...raw] : null;
}

/** A trial in words: `5 kept runs: 4 completed without asking, 1 asked the same question; $0.82 against $0.95`. */
export function trialText(t) {
  const said = [[t.none, "completed without asking"], [t.same, "asked the same question"], [t.other, "asked another question"], [t.unknown, "asked a question that was not compared"], [t.ended, "did not complete"]];
  const parts = said.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`);
  const cost = t.priced === 0 ? "" : `; $${dollars(t.cost)} against $${dollars(t.before)}${t.priced === t.runs ? "" : ` for the ${t.priced} with a known cost`}`;
  return `${t.runs} kept ${t.runs === 1 ? "run" : "runs"}: ${parts.join(", ")}${cost}`;
}
