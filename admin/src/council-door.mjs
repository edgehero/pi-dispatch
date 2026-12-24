/**
 * Letting a project's council decide, and taking that back (issue #1241, REQ-PROJECT-COUNCIL, CONST-TRIGGER-AUTHOR-GATE's council clause): how it stands, what
 * is in the way, and what each press says it does. One judgement (`councilDoor`) for the page that draws the press, the preview and the confirm, so that none of them opens what
 * another would not.
 *
 * TWO WRITES, AND NEITHER ALONE: the mode in projects.json and the switch in Valkey (worker/src/council-decide.mjs). Whichever fails, every request goes on coming
 * to a person, and the act says which half was made.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { COUNCIL_BAR, COUNCIL_SETTLES } from "@edgehero/pi-dispatch/council-count";
import { commentTriggerOf, councilRepliers, councilRunMicros, hostsWithoutCouncils, uncappedTriggers } from "@edgehero/pi-dispatch/council-decide";
import { councilOn, storedCouncil } from "@edgehero/pi-dispatch/council-settings";
import { entriesAsWritten, parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { FORGE_LABELS, listed } from "./words.mjs";
import { projectAt, projectPlan, projectsPlanned } from "./write-plans.mjs";

/** How long a council that went back to shadow by itself is told of on Needs you. */
export const COUNCIL_BACK_MS = 7 * 86_400_000;

const plural = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What is left to the bar, in words: how many more, whether one of them may still differ, and what a full record came to. */
export function barWords({ requests, agreed, met }) {
  const left = COUNCIL_BAR.requests - requests;
  if (left === 0) return met ? "its record meets the bar." : `${agreed} of its newest ${requests} agreed, and ${COUNCIL_BAR.agreed} have to.`;
  const may = agreed + left - COUNCIL_BAR.agreed;
  return `${plural(left, "more request")} to go.${may > 0 ? "" : may < 0 ? " Too many differed, so it takes newer ones." : left === 1 ? " The next one has to agree." : " All of them have to agree."}`;
}

/**
 * The automations that ask questions a council could answer and whose runs may go on at no dollar cap (`uncappedTriggers`), each `{ index, name }`, or null where the triggers
 * file or the deployment's cap could not be read. `capMicros()` is the deployment's own cap, `PI_MAX_COST_USD` or the overlay's, null for none; it throws where nobody can say.
 */
export function uncappedHere({ triggersPath, capMicros, fs }) {
  try {
    const { triggers } = parseTriggersDocument(String(fs.readFileSync(triggersPath, "utf8")), triggersPath);
    return uncappedTriggers(triggers, { capUsd: capMicros() }).map((index) => ({ index, name: automationName(triggers[index], index, (t) => t.on?.id ?? t.run?.flow ?? `Trigger ${index + 1}`) }));
  } catch {
    return null;
  }
}
/** The most a run may cost that the council `settings` lets go on (`councilRunMicros`), in micros, or null where that could not be read or nobody can say. */
export function runMicrosHere({ triggersPath, capMicros, fs, settings }) {
  try {
    return councilRunMicros(parseTriggersDocument(String(fs.readFileSync(triggersPath, "utf8")), triggersPath).triggers, { capUsd: capMicros() === null ? null : formatMicros(capMicros()), mandate: settings.mandate });
  } catch {
    return null;
  }
}
/** Whether a reply on an issue of the project's repositories arrives: `all` where each of their forges has a comment trigger, `some`, `none`, or null where nobody can say. */
export function repliesHere({ triggersPath, fs, members }) {
  try {
    const entries = entriesAsWritten(parseTriggersDocument(String(fs.readFileSync(triggersPath, "utf8")), triggersPath).triggers);
    const heard = [...new Set(members.map((member) => member.split(":")[0]))].map((forge) => commentTriggerOf(entries, forge) !== null);
    return heard.every(Boolean) ? "all" : heard.some(Boolean) ? "some" : "none";
  } catch {
    return null;
  }
}
/**
 * What is in the way of letting the council of `project` (its entry of the projects file) decide, each as `{ why, text }` in the order a person can do something about
 * it; empty where nothing is. `stands` is `standingOf`'s (council-view.mjs) or null where it could not be read, `hosts` the live host rows or null where they
 * are not all known, and `uncapped` `uncappedHere`'s. Nothing unread ever opens it.
 */
export function councilDoor({ project, stands, hosts, uncapped }) {
  const out = [];
  if (!councilOn(project?.council)) return [{ why: "off", text: `${project?.id ?? "The project"} has no council that votes` }];
  if (stands === null || stands === undefined) return [{ why: "unread", text: "How its councils did could not be read (is Valkey reachable?)" }];
  if (stands.why === "newer") return [{ why: "newer", text: "A later pi-dispatch wrote its switch, so this console does not change it. Upgrade the console" }];
  if (!stands.bar.met) out.push({ why: "bar", text: barWords(stands.bar).replace(/\.$/, "") });
  const behind = hostsWithoutCouncils(hosts);
  if (behind === null) out.push({ why: "hosts-unread", text: "Which workers run, and on which release, could not be read" });
  else if (behind.length > 0) {
    const named = behind.map((name) => { const version = hosts.find((h) => String(h?.name ?? "a host") === name)?.version; return typeof version === "string" && version !== "" ? `${name} runs ${version}` : `${name} runs an older release`; });
    out.push({ why: "hosts", hosts: behind, text: `${listed(named)}, which would take the run that goes on for one a person answered. Upgrade every machine to this release first`, upgrade: true });
  }
  if (uncapped === null) out.push({ why: "uncapped-unread", text: "The automations could not be read, so whether each of their runs has a dollar cap is not known" });
  else if (uncapped.length > 0) {
    const one = uncapped.length === 1;
    out.push({ why: "uncapped", triggers: uncapped, text: `${listed(uncapped.slice(0, 4).map((t) => t.name))}${uncapped.length > 4 ? ` and ${uncapped.length - 4} more` : ""} ${one ? "asks" : "ask"} questions a council could answer, and ${one ? "its runs have" : "their runs have"} no dollar cap at all. Give ${one ? "it" : "each"} one, or the deployment, or leave the council out of it` });
  }
  return out;
}

/** Why a council that decided is back in shadow by itself, in one sentence: `ended` the switch's, `proof` how its ten stood then. */
export function backText({ ended, proof }, person = "you") {
  if (ended?.why === "bar") return `${proof.agreed} of its newest ${proof.requests} agreed, and ${COUNCIL_BAR.agreed} have to`;
  if (ended?.why === "changed") return "it became another council: its members, their models, the rounds, the notes, the project's repositories or the release's rules changed, or it may decide more";
  return `Valkey's data was put back, which does not know what ${person === "you" ? "you" : "a person"} said since`;
}
/**
 * Why a council whose file says `decide` works as shadow, as `{ by, text }`: `itself` where it went off, or has to, by itself, `person` where a person turned its switch off, and `file` where nobody here ever
 * let it. The switch may still be on: until a worker looks, only this says that it counts for nothing.
 */
export function shadowedBy(stands, person = "you") {
  const { ended, proof, why } = stands;
  const self = (word) => ({ by: "itself", text: backText({ ended: { why: word }, proof: proof ?? stands.bar }, person) });
  if (why === "changed" && ended === null) return { by: "changed", text: `It changed since ${person === "you" ? "you" : "a person"} let it decide, so it is another council now: its members, their models, the rounds, the notes, the project's repositories or the release's rules are others, or it may decide more` };
  if (ended === null && why === "bar") return self("bar");
  if (ended === null && why === "older") return self("restored");
  if (ended !== null && ended.why !== "person") return self(ended.why);
  if (ended !== null) return { by: "person", text: "projects.json says decide, and its switch was turned off" };
  if (why === "newer") return { by: "file", text: "A later pi-dispatch wrote its switch, which this console does not read" };
  return { by: "file", text: `projects.json says decide, and ${person === "you" ? "you have not" : "nobody has"} let it decide here` };
}
/** Whether the switch went off by itself, and not by a person's press. */
export const endedByItself = (stands) => stands?.ended !== null && stands?.ended !== undefined && stands.ended.why !== "person";

const FILE = "projects.json";
/** The entry with `mode`, written as the file keeps a council, or the planner's refusal. */
function withMode({ cur, mode, paths, env, fs }) {
  const merged = { ...cur, council: { ...storedCouncil(cur.council), mode } };
  const mutate = (list) => list.map((p) => (p.id === cur.id ? merged : p));
  return { merged, mutate, judged: projectsPlanned(paths, env, mutate, fs) };
}

/** The sum of what it may let go on, at most: `runMicros` is the dearest run it may let go on (`runMicrosHere`), null where nobody can say. */
export function costLine({ council, runMicros }) {
  const day = `Its councils cost at most $${council.dayUsd} a UTC day beside that, and follow-ups of such a run come on top`;
  return runMicros === null ? `At most ${COUNCIL_SETTLES.project} paid runs go on by it in 24 hours, each up to its automation's own limit. ${day}`
    : `At most $${formatMicros(runMicros * COUNCIL_SETTLES.project)} in 24 hours: ${COUNCIL_SETTLES.project} runs, none over $${formatMicros(runMicros)}, the highest limit of an automation it may settle for. ${day}`;
}
/** What letting it decide means, said before a person confirms. */
export function decideLines(project, { runMicros = null, replies = null } = {}) {
  const members = project.council.members.length;
  const forges = [...new Set((project.members ?? []).map((member) => member.split(":")[0]))];
  const who = forges.map((forge) => `${councilRepliers(forge)}${forges.length > 1 ? ` on ${FORGE_LABELS[forge] ?? forge}` : ""}`).join(", or ");
  return [
    `When all ${members} members choose the same, inside the mandate and each with enough context, the run goes on with it and nobody is asked`,
    `At most ${COUNCIL_SETTLES.item} requests on one issue in 35 days, and ${COUNCIL_SETTLES.project} of ${project.id} in 24 hours. The rest come to you`,
    costLine({ council: project.council, runMicros }),
    "Never: security, money over a limit, a question in words, a set of questions with one of those in it, the same request twice on an issue, one on a pull request or of a run no person started, and whatever it could not read whole",
    "Its issue gets one fixed comment. Your no counts against it: steer or stop that run or close its issue while it works. The console and pi-dispatch cancel are how you stop it",
    replies === "none" ? "No comment trigger hears a reply on its issues" : `So does a reply on the issue${replies === "some" ? ", where its forge has a comment trigger," : ""} by ${who}, with the comment phrase and /decline or another /choose, up to 35 days after. A plain "no" there counts for nothing`,
    `At ${COUNCIL_BAR.agreed - 1} of its newest ${COUNCIL_BAR.requests} or fewer it is back in shadow by itself`,
    "Settled requests stay on Needs you for 7 days, each with its council run",
    `For requests asked from now on. Kept in ${FILE}, with a switch in Valkey`,
  ];
}

/**
 * The plan of `on` (let it decide) or back to shadow, over the projects file as it is now: `{ plan }` with the file's change, or with `writes: false` where the file says it already and
 * the switch alone is written; `{ refusal }` or `{ unchanged }`. `door` is `councilDoor`'s answer for `on`.
 */
export function planCouncilDecide({ project: id, on, stands, door = [], runMicros = null, replies = null, paths, env, fs }) {
  const at = projectAt(paths, id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const council = cur.council ?? null;
  if (!councilOn(council)) return { refusal: `${cur.id} has no council that votes, so there is nothing to ${on ? "let decide" : "take back"}; nothing was changed`, status: 409 };
  if (on && stands?.mode === "decide") return { unchanged: `${cur.id}'s council decides already` };
  if (on && door.length > 0) return { refusal: `${cur.id}'s council stays in shadow: ${door.map((d) => d.text).join(". ")}. Nothing was changed`, status: 409 };
  if (!on && council.mode !== "decide" && stands?.mode !== "decide" && stands?.live !== true) return { unchanged: `${cur.id}'s council does not decide` };
  const mode = on ? "decide" : council.mode === "decide" ? "shadow" : council.mode;
  const title = on ? `Let ${cur.id}'s council decide` : `Put ${cur.id}'s council back in shadow`;
  const lines = on ? decideLines(cur, { runMicros, replies }) : ["Every request comes to you again, from this moment on, those it has not settled yet among them", "Its record stays, and what it settled stands", `Kept in ${FILE}, and its switch in Valkey is off`];
  const extra = { project: cur.id, on, writes: council.mode !== mode, n: stands?.n ?? 0 };
  if (!extra.writes) return { plan: { title, summary: lines, ...extra } };
  const { mutate, judged } = withMode({ cur, mode, paths, env, fs });
  if (judged.refusal) return judged;
  return projectPlan({ paths, env, mutate, planned: judged.planned, title, message: lines.join("\n"), extra });
}
