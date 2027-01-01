/**
 * Which agent runs a model (issue #1778, the WorkModelAgent card, `REQ-AGENT-OF-A-MODEL`): what runs each on Models (`p-wpls-agents`), and the choice itself on Change
 * models (`p-wmec-agent`). Both are there only once another agent was tried or chosen: while pi runs every model, no page has a word more.
 *
 * The reason to change is a limit, so each choice stands with the limit it draws from. What the agent can't do, and which automations need that, stands at the choice, and for those
 * a person says at the same moment whether pi stays. Whether a job starts with it is each machine's to say (`agent-places.mjs`), so both cards say how each stands, and what that costs, before
 * anything is pressed.
 */
import { DEFAULT_AGENT } from "@edgehero/pi-dispatch/agents";
import { agentLabel, agentsOfProvider } from "@edgehero/pi-dispatch/model-agents";
import { subscriptionRoute } from "@edgehero/pi-dispatch/subscription-routes";
import { lackedWords, nowhereText, placeLines } from "../../agent-places.mjs";
import { payerList } from "../../pool-cost-words.mjs";
import { lackWords, scaledSplit } from "../../model-agent-reach.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { shortOf } from "../pool-mix.mjs";
import { AGENTS_HREF, TRY_HREF } from "./agents.mjs";
import { plural, triggerNameAt } from "./common.mjs";
import { agentDraws } from "../../run-agent.mjs";
import { tableOf } from "./fleet-parts.mjs";
import { loginsDrawn, loginsOf } from "./logins.mjs";
import { editHref, editOffered, list, modelsOf } from "./models.mjs";
import { agentTitle, agentUseOf, planCompany, planLines, planUseOf } from "./plan-use.mjs";
import { acts, card, fold, note, say } from "./spend-parts.mjs";

const NAMED = 3;
export const MODEL_AGENT_WORDS = Object.freeze({
  title: "What runs each model",
  once: "You choose it here once. Automations and pools go on naming models.",
  where: "Where it can run",
  unread: "The machines could not be read just now, so whether one can run it is not known.",
  terms: "Only for your own work, by Google's terms",
  undo: "Undo puts it back. Runs at work go on as they are.",
});
const choicesOf = (view) => list(modelsOf(view).agentChoices).map((row) => ({ ...row, label: agentLabel(row.agent) }));
const named = (view, rows) => { const names = rows.map((one) => triggerNameAt(view, one.index, `Row ${one.index + 1}`)); return names.length > NAMED ? `${names.slice(0, NAMED).join(", ")} and ${names.length - NAMED} more` : listed(names); };
/** The same of automations that start nothing, each with the projects that is so for where it is not so for all of its work. */
const idle = (view, rows) => { const [part, whole] = [rows.filter((one) => one.noneFor !== undefined), rows.filter((one) => one.noneFor === undefined)]; return [...(whole.length > 0 ? [named(view, whole)] : []), ...part.map((one) => `${named(view, [one])} for ${listed(one.noneFor)}`)].join(", "); };
const changeHref = (row) => `${editHref({ agent: row.provider })}#p-wmec-agent`;

/** Why jobs don't start with the agent of `row` where they don't: no machine can, or it can't do what `ones` need. Null where neither is so. */
function whyShut(view, row, ones) {
  if (row.nowhere) return nowhereText(row.agent, row.stands);
  const lacking = ones.filter((one) => one.lacks.length > 0);
  return lacking.length === 0 ? null : `${row.label} can't do all that ${named(view, lacking.slice(0, 1))} ${lacking.length === 1 ? "needs" : `and ${lacking.length - 1} more need`}.`;
}
/** How a model's share stands with each agent that can run it (issue #1778), where another one was tried or shares it: null while pi runs it, as in every form before. */
export function agentLines(view, pool, ref, total = null) {
  const provider = ref.split("/")[0], split = pool?.agents?.[ref] ?? null, row = list(modelsOf(view).agentChoices).find((one) => one.provider === provider);
  if (split === null && !(row?.tried ?? null)) return null;
  const chosen = row?.chosen ?? DEFAULT_AGENT, shares = split === null ? { [chosen]: total ?? 1 } : scaledSplit(split, total);
  return agentsOfProvider(provider).map((agent) => ({ agent, label: agentLabel(agent), chosen: agent === chosen, split: split !== null, weight: shares[agent] ?? null, ...(agent !== DEFAULT_AGENT && row?.nowhere ? { why: nowhereText(agent, row.stands) } : {}) }));
}
/** What the boxes of a form can't say: whose part of the pool nobody draws now, and why. `all` is each model's lines. */
export function agentsDrawNone(all) {
  const why = [...new Set(all.flatMap((lines) => list(lines).filter((one) => one.why !== undefined).map((one) => one.why)))];
  return why.length === 0 ? null : `${why.join(" ")} Its part of a pool is not drawn, and the rest is.`;
}
/** The two boxes of such a model. An empty one is no share with that agent. */
export const agentBoxes = (lines, name, attrs) => html`<span class="pk-ag">${lines.map((one) => html`<label><small>with ${one.label}</small><input class="wf-box wf-box--sm ae-n" type="text" inputmode="numeric"${attrs(one)} aria-label="Weight of ${name} with ${one.label}" value="${one.weight === null ? "" : String(one.weight)}" placeholder="0"></label>`)}</span>`;
/** The same two boxes in a form that sends an automation's own pool (`trigger-gets`): `was` is what the file holds. */
export const getsAgent = (ref, one, was) => html` data-gets-agent-for="${ref}" data-gets-agent="${one.agent}"${one.chosen ? html` data-gets-agent-chosen` : null}${one.split ? html` data-gets-agent-split` : null} data-gets-word="weight of ${ref} with ${one.label}" data-gets-was="${was === undefined ? "" : String(was)}"`;

/** What the other agent of an automation's models can't do for it, by the row `index` of its file: nothing where none was tried, or none of its models has one. */
export function otherAgentOn(view, index) {
  return choicesOf(view).filter((row) => row.tried !== null).map((row) => {
    const one = list(row.reach).find((r) => r.index === index);
    if (one === undefined) return null;
    const stays = one.held === DEFAULT_AGENT ? " You keep it with pi." : "";
    if (one.lacks.length === 0) return html`<h4 class="wf-h4">With ${row.label}</h4>${note(`${row.label} can do all of it.${stays}`)}`;
    return html`<h4 class="wf-h4">With ${row.label}</h4>${note("It can't do this for it:")}<ul class="ny__list">${lackWords(one.lacks).map((words) => html`<li>${words[0].toUpperCase()}${words.slice(1)}</li>`)}</ul>${stays === "" ? null : note(stays.trim())}`;
  });
}

/** Why an automation's jobs don't start, or start with less, while an agent that can't take them is chosen for its models (issue #1778): null where nothing of it is shut. */
export function agentStops(view, index, { runs = true } = {}) {
  const lines = choicesOf(view).map((row) => {
    const one = list(row.reach).find((r) => r.index === index), other = one?.keyOnly ? "no other model a plan pays for" : "no other model", where = one?.noneFor === undefined ? "" : ` for ${listed(one.noneFor)}`;
    if (one === undefined || one.standing === "all") return null;
    const what = one.standing === "none" ? (one.noPi ? `Its pool gives its models to that agent alone, so its jobs${where} are refused.` : `It has ${other}, so its jobs${where} are refused.`) : !runs ? null : one.part ? "It goes on with pi's part." : one.ifPlanned ? "Its jobs go to its other models only where a plan pays for those." : "Its jobs go to its other models.";
    return html`<p class="wf-say${one.standing === "none" ? " tone-attention" : ""}">${ui.mark("fix")} <span><b>${row.nowhere ? nowhereText(row.agent, row.stands) : one.lacks.length > 0 ? `${row.label} can't ${lackedWords(one.lacks)}, which it needs.` : "It is kept with pi."}</b>${what === null ? null : ` ${what}`}${one.standing === "none" && editOffered(view) ? html` <a class="link" href="${changeHref(row)}">What runs its models</a>` : null}</span></p>`;
  }).filter(Boolean);
  return lines.length === 0 ? null : lines;
}

/** `p-wpls-agents`: every provider whose models this deployment names, what runs them and which limit that draws from. */
export function modelsAgents(view) {
  const m = modelsOf(view), choices = choicesOf(view);
  if (m.state === "unreadable" || choices.length === 0) return html``;
  const offered = editOffered(view), providers = [...new Set(list(m.models).map((one) => one.provider))];
  // What pays for it by the worker's own rule, both where both do (issue #1844): that a machine has a login of it says nothing of who pays.
  const on = (provider) => payerList(provider, m.payers?.[provider], planCompany(provider));
  const rows = choices.filter((row) => providers.includes(row.provider)).map((row) => {
    const refs = list(m.models).filter((one) => one.provider === row.provider).map((one) => one.ref), short = shortOf(refs);
    const split = list(m.sharedPools).concat(list(m.randomPools)).some((pool) => Object.keys(pool.agents ?? {}).some((ref) => ref.startsWith(`${row.provider}/`)));
    return [
      html`<b>${listed(on(row.provider))}</b><small class="wt-n">${refs.slice(0, 2).map(short).join(", ")}${refs.length > 2 ? ` and ${refs.length - 2} more` : ""}</small>`,
      html`<b>${agentLabel(row.chosen)}</b>${split ? html`<small class="wt-n">and both in a pool</small>` : null}`,
      agentDraws(row.provider, row.chosen) ?? "its plan",
      offered ? ui.btn({ label: "Change", href: changeHref(row), kind: ["sm", "ghost"], icon: "edit" }) : "",
    ];
  });
  // Where there is nothing to choose, one line says so for all of them.
  const piOnly = providers.filter((provider) => !choices.some((row) => row.provider === provider)), rest = [...new Set(piOnly.slice(0, piOnly.length > 3 ? 3 : piOnly.length).flatMap(on))];
  if (rest.length > 0) rows.push([html`<b>${rows.length > 0 ? "Everything else" : "Every model"}</b><small class="wt-n">${piOnly.length > 3 ? `${rest.join(", ")} and ${piOnly.length - 3} more` : listed(rest)}</small>`, html`<b>${DEFAULT_AGENT}</b>`, piOnly.length === 1 ? "its plan or key" : "each its own plan or key", html`<small class="wt-n">only pi so far</small>`]);
  const stopped = choices.filter((row) => row.chosen !== DEFAULT_AGENT).map((row) => {
    const none = list(row.reach).filter((one) => !one.off && one.standing === "none"), some = list(row.reach).filter((one) => !one.off && one.standing === "some"), withPi = some.filter((one) => one.part), perhaps = some.filter((one) => !one.part && one.ifPlanned), others = some.filter((one) => !one.part && !one.ifPlanned);
    // Who starts nothing is named. Who goes on is counted, and named, some of them, where the agent is changed.
    const counted = (ones) => (none.length > 0 ? `${ones.length} ${ones.length === 1 ? "other" : "others"}` : plural(ones.length, "automation"));
    const words = [none.length > 0 ? `${idle(view, none)} ${none.length === 1 ? "starts" : "start"} nothing.` : null, withPi.length > 0 ? `${counted(withPi)} ${withPi.length === 1 ? "goes" : "go"} on with pi's part.` : null, others.length > 0 ? `${counted(others)} ${others.length === 1 ? "goes" : "go"} on${none.length > 0 ? "" : ` with ${others.length === 1 ? "its" : "their"} other models`}.` : null, perhaps.length > 0 ? `${named(view, perhaps)} ${perhaps.length === 1 ? "goes" : "go"} on only where a plan pays for ${perhaps.length === 1 ? "its" : "their"} other models.` : null].filter(Boolean).join(" ");
    const why = whyShut(view, row, [...none, ...some]);
    return why === null && words === "" ? null : html`<p class="wf-say${none.length > 0 ? " tone-attention" : ""}">${none.length > 0 ? html`${ui.mark("fix")} ` : null}<span>${[why, words].filter(Boolean).join(" ")}</span></p>`;
  });
  return card(MODEL_AGENT_WORDS.title, html`${stopped}${tableOf(MODEL_AGENT_WORDS.title, ["Models on", "Run with", "Draws from", { name: "Change" }], rows, { stack: true })}`, { help: { what: MODEL_AGENT_WORDS.title, body: MODEL_AGENT_WORDS.once, docs: "docs/agents.md#which-agent-runs-a-model" } });
}

/** The limits a choice draws from, as every page draws them, or that they are not known here. */
function limitsOf(view, row, agent) {
  const m = loginsOf(view), now = m.now;
  const bars = agent === DEFAULT_AGENT ? loginsDrawn(m).filter((login) => login.provider === row.provider).map((login) => planLines(planUseOf(login, now), now, { who: login.label })) : list(m.auth.agents).filter((at) => at.agent === agent && !at.away).map((at) => planLines(agentUseOf(at, now), now, { who: agentTitle(at) }));
  return bars.length === 0 ? html`<small>How full it is, is not known here.</small>` : bars;
}
const option = ({ name, key, value, on, title, body }) => html`<label class="wf-opt ag-o"><input type="radio" name="${name}" data-key="${key}" value="${value}"${on ? html` checked` : null}><span><b>${title}</b>${body}</span></label>`;

/** `p-wmec-agent`: the choice, with its limits, what the agent can't do and whom that touches. One that stands is where it opens. */
export function modelsAgentChange(view) {
  const row = choicesOf(view).find((one) => one.provider === view.query?.agent);
  if (row === undefined || modelsOf(view).state === "unreadable" || !editOffered(view)) return html``;
  const plan = subscriptionRoute(row.provider).name, title = `What runs the models of ${plan}?`, reach = list(row.reach), will = (one) => list(row.if).find((at) => at.index === one.index), stands = (one) => will(one)?.standing, noOther = (ones) => (ones.some((one) => will(one)?.keyOnly) ? "no other model a plan pays for" : "no other model to go on with");
  // Five kinds, and an automation is one of them: in a pool that gives these models to the other agent alone, where keeping it with pi helps nothing, kept with pi already, in need of what the other can't do, with nothing left to go on with, and free to go either way.
  const gives = (one) => will(one)?.noPi === true, alone = reach.filter(gives), kept = reach.filter((one) => one.held !== null && !gives(one)), free = reach.filter((one) => one.held === null && !gives(one)), needy = free.filter((one) => one.lacks.length > 0), stuck = free.filter((one) => one.lacks.length === 0 && stands(one) === "none"), perhaps = free.filter((one) => one.lacks.length === 0 && stands(one) === "some" && will(one)?.ifPlanned), fits = free.filter((one) => one.lacks.length === 0 && stands(one) !== "none" && !perhaps.includes(one)), toPi = [...needy, ...stuck, ...perhaps].sort((a, b) => a.index - b.index);
  const why = [...new Set(needy.flatMap((one) => one.lacks))];
  if (row.tried === null && row.chosen === DEFAULT_AGENT) return card(title, html`${say(row.trialsUnread ? "Whether another agent was tried could not be read just now." : `${row.label} was not tried at the version this release takes.`)}${acts(ui.btn({ label: `Try ${row.label}`, href: TRY_HREF, kind: "sm", icon: "play" }))}`);
  const then = (ones) => idle(view, ones.map((one) => ({ ...one, noneFor: will(one)?.noneFor })));
  const without = free.filter((one) => !one.off && stands(one) === "none");
  const other = row.tried === null ? null : option({ name: "wma-agent", key: "agent", value: row.agent, on: row.chosen === row.agent, title: `${row.label}, Google's own agent`, body: html`${limitsOf(view, row, row.agent)}<small>It draws from ${agentDraws(row.provider, row.agent)}. ${MODEL_AGENT_WORDS.terms}.</small>` });
  const rest = toPi.length === 0 ? null : html`<div class="wf-opts" role="radiogroup" aria-label="For those">${option({ name: "wma-rest", key: "rest", value: "pi", on: true, title: `Keep pi for ${toPi.length === 1 ? "that one" : `those ${toPi.length}`}`, body: html`<small>${toPi.length === 1 ? "It draws" : "They draw"} from ${agentDraws(row.provider, DEFAULT_AGENT)}</small>` })}${option({ name: "wma-rest", key: "rest", value: "leave", on: false, title: `Leave these models out of ${toPi.length === 1 ? "it" : "them"}`, body: html`<small>One with no other model starts nothing</small>` })}</div>`;
  const each = toPi.map((one) => ({ mark: "minus", title: then([one]), small: [one.off ? "off" : null, one.lacks.length > 0 ? `needs it to ${listed(lackWords(one.lacks))}` : null, stands(one) === "none" ? `has ${will(one)?.keyOnly ? "no other model a plan pays for" : "no other model"}` : will(one)?.ifPlanned ? "goes on only where a plan pays for its next model" : null].filter(Boolean).join("; ") }));
  const touched = html`<div class="ag-w" data-with="${row.agent}" data-shown-with="${row.agent}"${row.chosen === row.agent ? null : html` hidden`}><h3 class="wf-h4">For ${plural(reach.length, "automation")} with these models</h3>${ui.lineList([
    needy.length === 0 ? null : { mark: "minus", title: `${plural(needy.length, "automation needs", "automations need")} what it can't do`, small: named(view, needy), href: AGENTS_HREF },
    stuck.length === 0 ? null : { mark: "minus", title: `${plural(stuck.length, "automation has", "automations have")} ${noOther(stuck)}`, small: then(stuck), href: AGENTS_HREF },
    alone.length === 0 ? null : { mark: "minus", title: `${plural(alone.length, "automation draws", "automations draw")} from a pool that gives them to ${row.label} alone`, small: `${then(alone)}. Take that split out of the pool`, href: AGENTS_HREF },
    perhaps.length === 0 ? null : { mark: "minus", title: `${plural(perhaps.length, "automation goes", "automations go")} on only where a plan pays for the next model`, small: named(view, perhaps), href: AGENTS_HREF },
    fits.length === 0 ? null : { mark: "done", title: `${plural(fits.length, "automation goes", "automations go")} on`, small: named(view, fits), href: AGENTS_HREF },
    kept.length === 0 ? null : { mark: "done", title: `${plural(kept.length, "automation stays", "automations stay")} with pi`, small: `${named(view, kept)}, as you set there`, href: AGENTS_HREF },
  ].filter(Boolean), { say: true })}${each.length === 0 ? null : fold(`Why, for ${each.length === 1 ? "that one" : `each of the ${each.length}`}`, ui.lineList(each, { say: true }))}${rest}${why.length === 0 ? null : fold("What it can't do", html`<ul class="wf-next">${lackWords(why).map((words) => html`<li>${ui.icon("minus", { size: "sm" })}<span>${words}</span></li>`)}</ul>`)}</div>`;
  const gone = row.tried !== null || row.chosen === DEFAULT_AGENT ? null : say(`${row.label} is chosen now. ${row.trialsUnread ? "Whether it was tried could not be read just now" : "It was not tried at the version this release takes"}, so only pi can be chosen here.`);
  const until = row.nowhere ? " until one can" : "", starts = row.chosen === row.agent ? `${without.length === 1 ? "starts" : "start"} nothing${until}${row.tried === null ? `. Choose pi to have ${without.length === 1 ? "it" : "them"} start again` : `, unless ${without.length === 1 ? "it stays" : "they stay"} with pi`}.` : `would start nothing${until}, unless ${without.length === 1 ? "it stays" : "they stay"} with pi.`;
  const warn = !row.nowhere && without.length === 0 ? null : html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${row.nowhere ? html`<b>${nowhereText(row.agent, row.stands)}</b> ` : null}${without.length === 0 ? "Choose it now only to have it ready." : `${then(without)} ${starts}`}</span></p>`;
  const places = row.stands === null ? note(MODEL_AGENT_WORDS.unread) : row.stands.length === 0 ? null : html`<h3 class="wf-h4">${MODEL_AGENT_WORDS.where}</h3>${ui.lineList(placeLines(row.agent, row.stands).map((line) => ({ ...line, ...(line.mark === "refused" ? { href: TRY_HREF } : {}) })), { say: true })}`;
  return card(title, html`${warn}${places}${gone}${row.tried === null && alone.length > 0 ? say(`${then(alone)} ${alone.length === 1 ? "draws" : "draw"} from a pool that gives these models to ${row.label} alone. Take that split out of the pool.`) : null}<form class="act" data-action="model-agent-edit" autocomplete="off">${ui.hiddenFields([["op", "choose"], ["provider", row.provider], ["expected", row.digest]])}<div class="wf-opts" role="radiogroup" aria-label="${title}">${option({ name: "wma-agent", key: "agent", value: DEFAULT_AGENT, on: row.chosen === DEFAULT_AGENT || row.tried === null, title: DEFAULT_AGENT, body: html`${limitsOf(view, row, DEFAULT_AGENT)}<small>It draws from ${agentDraws(row.provider, DEFAULT_AGENT)}. It does everything your automations need.</small>` })}${other}</div>${other === null || reach.length === 0 ? null : touched}${acts(ui.btn({ type: "submit", kind: ["sm", "primary"], label: "Preview the change", icon: "eye", scripted: true }), ui.btn({ label: "Leave it", href: `${hrefOf("models")}#p-wpls-agents`, kind: ["sm", "ghost"] }))}</form>${note(MODEL_AGENT_WORDS.undo)}`);
}

/** On Change models, the way to each choice: nothing while pi runs every model and nothing else was tried. */
export const agentWays = (view) => (editOffered(view) && view.query?.agent === undefined ? choicesOf(view).map((row) => ({ icon: "bolt", title: `What runs the models of ${subscriptionRoute(row.provider).name}`, small: `${agentLabel(row.chosen)} now`, href: changeHref(row) })) : []);
