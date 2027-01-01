/**
 * What runs a model inside a job, as this release's own table has it (issue #1320, `REQ-AGENT-GUARANTEES`): what each agent can do on
 * Fleet (`p-wvc-agents`), what an automation needs of one on its Edit tab, and what one could not do on a run it was refused for.
 *
 * While only pi was tried no page says a word more than it did: each of these stands behind a line. A guarantee is named as the thing a
 * person knows (`GUARANTEES[key].can`), never by its key, and one that nobody tried is "not tried", never "no" and never "yes".
 */
import { AGENTS, AGENT_NAMES, DEFAULT_AGENT, GUARANTEES, GUARANTEE_NAMES, agentFor, agentNeedsOf } from "@edgehero/pi-dispatch/agents";
import { triedAgents, trialSafety } from "@edgehero/pi-dispatch/agent-trial-record";
import { recordedAgentLacks } from "@edgehero/pi-dispatch/run-history";
import { placesOf } from "../../agent-places.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { agentPlaceLines } from "./agent-sign-in.mjs";
import { wfCard } from "./automation-page.mjs";
import { timeHtml } from "./common.mjs";
import { note, tableOf } from "./fleet-parts.mjs";

/** The page's own words, for the ledger and the tests. */
export const AGENTS_WORDS = Object.freeze({
  title: "What each agent can do",
  about: "An agent is the program that works inside a job's container.",
  self: "Yes, by itself: the agent does it, and pi-dispatch can only see that it does. A limit in dollars takes no such word.",
  sameTitle: "The same for each",
  same: "Its own box for each job, the network list, the token of one repository, and no merge by itself. Those are around the agent, and not in it.",
  needs: "What its agent has to do",
  tried: "What its trial saw",
  where: "Where it can run a job",
  noJob: "A trial chooses nothing: jobs run with the agent chosen on Models, or else with pi.",
  only: "Its trial saw it. No job does it yet.",
  tryTitle: "Try another agent",
  before: "What has to hold before a job may run with it",
});
/** Where a person tries one. */
export const TRY_HREF = `${hrefOf("updates")}#p-wupc-xagent`;
/** Where the table stands. */
export const AGENTS_HREF = `${hrefOf("venues")}#p-wvc-agents`;

const upper = (words) => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const SAID = Object.freeze({ enforced: ["enforced", "shield", "yes"], asserted: ["asserted", "done", "yes, by itself"], absent: ["absent", "minus", "no"] });
/** One promise of an agent in words beside its mark; a word this build does not know, and none, are "not tried". */
export function agentSays(word) {
  const [cls, icon, words] = Object.hasOwn(SAID, word ?? "") ? SAID[word] : ["absent", "minus", "not tried"];
  return html`<span class="vn-w vn-w--${cls}">${ui.icon(icon, { size: "sm" })}${words}</span>`;
}

const nowOf = (view) => (Number.isFinite(view.data?.now) ? view.data.now : Date.now());
/** Whose trial, of which version, where and when. */
const triedLine = (view, row) => html`${row.label} ${row.version}, tried ${timeHtml(row.trial.at, nowOf(view))} on ${row.trial.host}`;

/** How each machine stands with it for a job, and nothing where they were not read. */
const placesPart = (view, name) => { const stands = placesOf(view.data?.snapshot).stands(name); return stands === null || stands.length === 0 ? null : html`<h4 class="wf-h4">${AGENTS_WORDS.where}</h4>${agentPlaceLines(view, name, stands)}`; };

/**
 * `p-wvc-agents`: every guarantee, and each agent's own word for it, which is what a job gets. `agents` is this release's table, and another one in a test. An agent beside pi has its
 * column once it was tried, with what its trial saw under each word; one that was not has none, only the way to try it.
 */
export function venuesAgents(view, agents = AGENTS) {
  const read = view.data?.agentTrials ?? null, others = Object.entries(triedAgents(read ?? [])), tried = others.filter(([, row]) => row.trial !== null);
  const names = Object.keys(agents).filter((name) => !others.some(([one, row]) => one === name && row.trial === null)), rowOf = (name) => tried.find(([one]) => one === name)?.[1] ?? null;
  const cell = (agent, name) => { const row = rowOf(agent), word = agents[agent].declares[name], saw = row?.saw[name], words = saw == null ? null : word === "absent" && saw.word === "asserted" ? AGENTS_WORDS.only : saw.words; return html`${agentSays(word)}${words === null ? null : html`<small class="vn-saw">${words}</small>`}`; };
  const rows = GUARANTEE_NAMES.map((name) => [
    html`<b>${upper(GUARANTEES[name].can)}</b>`, ...names.map((agent) => cell(agent, name)),
  ]);
  const self = names.some((agent) => Object.values(agents[agent].declares).includes("asserted"));
  return wfCard({
    title: AGENTS_WORDS.title,
    body: html`${note(AGENTS_WORDS.about)}${tableOf(AGENTS_WORDS.title, [{ name: "What" }, ...names.map((name) => rowOf(name)?.label ?? name)], rows, { stack: tried.length > 0 })}${tried.map(([name, row]) => html`${note(html`${triedLine(view, row)}. ${AGENTS_WORDS.noJob}`)}${placesPart(view, name)}`)}${read === null ? note("Which other agents were tried could not be read just now.") : others.filter(([, row]) => row.trial === null).map(([, row]) => note(html`${row.label} was not tried${row.older === null ? "" : ` at ${row.version}`} yet. <a class="link" href="${TRY_HREF}">Try it on Updates</a>. It costs nothing.`))}${self ? note(AGENTS_WORDS.self) : null}<h3 class="wf-h3">${AGENTS_WORDS.sameTitle}</h3>${note(AGENTS_WORDS.same)}`,
  });
}

/**
 * `p-wupc-xagent`, on Updates: the trial of an agent that is not pi, for an operator to start, and what the last one saw. `tryIt(agent, label)` is the page's own button.
 * What it can do stands on Fleet, once; here is what keeps it out of jobs, since that is why it is tried.
 */
export function agentTrials(view, records, tryIt) {
  const rows = Object.entries(triedAgents(records ?? []));
  const one = ([name, row]) => {
    const promised = AGENTS[name].declares, can = GUARANTEE_NAMES.filter((one) => promised[one] !== undefined && promised[one] !== "absent").length;
    return html`<h3 class="wf-h3">${row.label} ${row.version}</h3>${row.trial === null
      ? note(records === null ? "Whether it was tried could not be read just now." : `${row.describe}. ${row.older === null ? "It was not tried yet." : `Only ${row.older} was tried, and this release takes ${row.version}.`} A stand-in answers for its model, so it costs nothing.`)
      : html`${note(html`Tried ${timeHtml(row.trial.at, nowOf(view))} on ${row.trial.host}. A job with it gets ${String(can)} of the ${String(GUARANTEE_NAMES.length)} things it may ask for. <a class="link" href="${AGENTS_HREF}">See each</a>.`)}<h4 class="wf-h4">${AGENTS_WORDS.before}</h4>${ui.setLines(trialSafety(row.trial).map(({ ok, words }) => ({ name: words, value: ok === true ? "fine" : ok === false ? "keeps it out of jobs" : "not known", strong: ok !== true })))}${placesPart(view, name)}`}${tryIt(name, row.trial === null ? `Try ${row.label}` : "Try it again")}`;
  };
  return wfCard({ title: AGENTS_WORDS.tryTitle, body: html`${note(`${AGENTS_WORDS.about} ${AGENTS_WORDS.noJob}`)}${rows.map(one)}` });
}

/**
 * What an automation's jobs need of their agent, as its Edit tab lists it: `run` is its row with what the deployment adds. `unsure` are the guarantees
 * this page can't tell a need of, each with when it is one: said under the list, so the list never looks whole where it is not.
 */
export function agentNeedsHtml(run, added = {}, unsure = {}) {
  const row = agentFor(run?.agent), needs = agentNeedsOf(run, added), maybe = Object.entries(unsure).filter(([name]) => !needs.some((need) => need.guarantee === name));
  return html`<h3 class="wf-h4">${AGENTS_WORDS.needs}</h3><ul class="ny__list">${needs.map(({ guarantee }) => html`<li>${upper(GUARANTEES[guarantee].can)}: ${agentSays(row?.declares[guarantee])}</li>`)}</ul>${maybe.length === 0 ? null : html`${note("Only known when a job starts, and not in this list:")}<ul class="ny__list">${maybe.map(([name, when]) => html`<li>${upper(GUARANTEES[name].can)}, ${when}</li>`)}</ul>`}${note(html`${AGENT_NAMES.length === 1 ? `${DEFAULT_AGENT} runs it. ` : null}<a class="link" href="${AGENTS_HREF}">${AGENTS_WORDS.title}</a>`)}`;
}

/** What an agent could not do for a run that was refused for it, off its record in this table's order; null (no row) for any other run. */
export function agentLacksText(r) {
  const lacks = recordedAgentLacks(r?.agentLacks);
  return lacks === null ? null : listed(lacks.map((name) => GUARANTEES[name].can));
}
