/**
 * WHOM A CHOICE OF AGENT REACHES (issue #1778, `REQ-AGENT-OF-A-MODEL`): the automations that have a provider's models in them, what each needs that the agent can't do, and what
 * the choice does to each while no job runs with that agent. One reading for the preview of a change and for the page that offers it.
 *
 * WHAT AN AGENT CAN DO IS WHAT ITS TRIAL SAW, at the version this release pins. What it did not show counts as something it can't do here: nobody chooses on a guess. The sign-in is
 * left out of an automation's needs, since a plan pays for every one of these models: it is the same for all, and stands once on the page (`trialSafety`).
 */
import { createHash } from "node:crypto";
import { DEFAULT_AGENT, GUARANTEES, agentNeedsOf } from "@edgehero/pi-dispatch/agents";
import { agentOfJob, agentShut, openIfPlanned, openOfList, openPool } from "@edgehero/pi-dispatch/model-agents";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";

const providerOf = (ref) => splitModelEntry(ref)?.provider;

/**
 * What a run does under a choice: "all" of its models can start, "some" can, or "none". `part` marks a pool that goes on with pi's share of a model of `provider` as well,
 * `ifPlanned` a list that goes on only where a plan pays for its next models, which nobody here knows, and `keyOnly` one whose next models a key pays for, so they don't take its place.
 */
function standing(job, run, choice, provider, planned) {
  const of = (word, part = false) => ({ word, part });
  if (run.modelSelection !== undefined) {
    const before = run.modelSelection.candidates.length, { open, shut } = openPool(run.modelSelection, { job, choice });
    const cut = [...open].some(([ref, lines]) => run.modelSelection.agents?.[ref] !== undefined && lines.length < Object.keys(run.modelSelection.agents[ref]).length);
    return open.size === 0 ? of("none") : shut.length > 0 || open.size < before || cut ? of("some", [...open.keys()].some((ref) => providerOf(ref) === provider)) : of("all");
  }
  const refs = [`${run.provider}/${run.model}`, ...(run.fallbackModels ?? [])], shut = refs.filter((ref) => agentShut(agentOfJob(job, providerOf(ref), { choice })));
  const word = shut.length === 0 ? "all" : openOfList(refs, shut, { planned }).length === 0 ? "none" : "some";
  return { ...of(word), ...(openIfPlanned(refs, shut, { planned }) ? { ifPlanned: true } : {}), ...(word === "none" && shut.length < refs.length ? { keyOnly: true } : {}) };
}
const WORST = Object.freeze(["all", "some", "none"]);
const worst = (all) => all.reduce((a, b) => (WORST.indexOf(b.word) > WORST.indexOf(a.word) ? b : a), { word: "all", part: false });

/**
 * Every automation with a model of `provider`, in the file's order: `[{ index, off, held, lacks, standing, part, split }]`. `held` is the agent its own field names, or null; `lacks` the guarantees it
 * needs that `saw` (a trial's `trialRow`, null for none) does not show; `standing` what its runs do under `choice`, `part` that a pool goes on with pi's
 * share of these models, `split` that its pool names an agent itself, so going back to pi frees nothing, `noPi` that keeping it
 * with pi leaves it nothing where it has nothing, since its pool has no share for pi, and `noneFor` the projects that is so for, where it is not so for all. A command, and an issue a watch writes by itself, run no agent.
 * `runs` are the automations' runs with their models as pickup finds them (`collectModelPolicies`).
 */
export function agentReach({ provider, choice = {}, saw = null, entries = [], runs = [], capped = false, packages = false, planned = null } = {}) {
  // `without` are the automations that also run with none of these models, for a project whose version of a pool has none: those go on whatever is chosen.
  const rows = new Map(), without = new Set();
  for (const run of runs) {
    const entry = entries[run.sourceIndex], job = entry?.run;
    if (job === undefined || job.command !== undefined) continue;
    const providers = run.modelSelection !== undefined ? run.modelSelection.candidates.map(providerOf) : [run.provider, ...(run.fallbackModels ?? []).map(providerOf)];
    if (!providers.includes(provider)) { without.add(run.sourceIndex); continue; }
    const row = rows.get(run.sourceIndex) ?? { index: run.sourceIndex, off: entry.off === true, held: typeof job.agent === "string" ? job.agent : null, lacks: [], words: [], plain: [], pi: [], of: [] };
    row.of.push(run.project ?? null);
    row.words.push(standing(job, run, choice, provider, planned));
    row.plain.push(standing(job, run, {}, provider, planned));
    row.pi.push(standing({ ...job, agent: DEFAULT_AGENT }, run, choice, provider, planned));
    rows.set(run.sourceIndex, row);
  }
  return [...rows.values()].sort((a, b) => a.index - b.index).map(({ words, plain, pi, of, ...row }) => { const at = words.flatMap((one, i) => (one.word === "none" ? [i] : [])); return {
    ...row, standing: worst(words).word, part: worst(words).part, ...(worst(words).ifPlanned ? { ifPlanned: true } : {}), ...(worst(words).keyOnly ? { keyOnly: true } : {}), split: worst(plain).word !== "all", ...(at.length > 0 && at.every((i) => pi[i].word === "none") ? { noPi: true } : {}), ...(at.length > 0 && (at.length < words.length || without.has(row.index)) ? { noneFor: [...new Set(at.map((i) => of[i] ?? "work of no project"))] } : {}), lacks: agentNeedsOf(entries[row.index].run, { capped, packages }).map((need) => need.guarantee).filter((name) => name !== "subscriptionAuth" && saw?.[name]?.word !== "asserted"),
  }; });
}

/** What the file says now of `modelAgents`, for the Confirm of a page drawn from an older one. */
export const modelAgentsDigest = (block) => createHash("sha256").update(JSON.stringify(block ?? {})).digest("hex");

/** The models of `refs` whose split between agents a change takes out, as every preview says it; "" for none. */
export const agentsJoinedText = (refs) => (refs.length === 0 ? "" : `${refs.length === 1 ? refs[0] : `${refs.slice(0, -1).join(", ")} and ${refs[refs.length - 1]}`} ${refs.length === 1 ? "is" : "are"} not shared between agents any more: what is chosen on Models runs ${refs.length === 1 ? "it" : "them"}.`);

/** What an agent can't do for an automation, as a person knows it: "take messages while it works". */
export const lackWords = (names) => names.map((name) => GUARANTEES[name].can);

/** A split between agents brought to `total`, whole and at least 1 each: what rounding leaves goes on the largest. As it stands where `total` is null or what it has. */
export function scaledSplit(split, total = null) {
  const entries = Object.entries(split), sum = entries.reduce((n, [, weight]) => n + weight, 0);
  if (total === null || total === sum || total < entries.length) return { ...split };
  const out = Object.fromEntries(entries.map(([agent, weight]) => [agent, Math.max(1, Math.round((weight * total) / sum))])), most = Object.keys(out).reduce((a, b) => (out[b] > out[a] ? b : a));
  out[most] += total - Object.values(out).reduce((n, weight) => n + weight, 0);
  return out;
}
