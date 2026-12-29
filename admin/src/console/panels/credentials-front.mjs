/**
 * Settings > What jobs hold (issues #1311 and #1717, the WorkCredentialsCalm card): what could a job give away, and does it end with the job?
 * What needs a look, what a job of each automation holds, where the model keys are, and what became of the last day's tokens. The same reads as
 * the tables behind it (credentials.mjs). What was not read says so, and is never drawn as nothing or as fine.
 */
import { venueCustody } from "../../read-model.mjs";
import { hrefOf } from "../addresses.mjs";
import { jobsHoldShort, keyHeldAt, machinesInPart, relayCarries, relayHasKey, relayKeysHeld, relayWaits } from "../held-by-jobs.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { count, deploymentUnread, hostsUnread, plural, usdText } from "./common.mjs";
import { CREDENTIALS_WORDS, DAY_MS, butShell, noMachineWords, recordsOf, someOnShell } from "./credentials.mjs";
import { filesRead, hostHref, list, moreLink, note, runLink } from "./fleet-parts.mjs";
import { says } from "./machine-parts.mjs";
import { automationNamed } from "./network-parts.mjs";

const link = (words, href) => html`<a class="link" href="${href}">${words}</a>`;
const hostsOf = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => typeof h?.name === "string");
const unread = (view) => deploymentUnread(view) || hostsUnread(view.data?.snapshot ?? null);
/** Set up is a relay that answers, or one its jobs wait for: on any other machine the key is in the job. */
const relayUsed = ({ modelRelay: r }) => Boolean(r) && (r.state === "up" || (["down", "other", "unasked"].includes(r.state) && r.due));
const hasKey = ({ modelRelay }) => relayHasKey(modelRelay);
/** On OpenShell alone no job holds a key, with a relay or without. */
const boxed = ({ backends }) => list(backends?.blessed).length > 0 && backends.blessed.every((venue) => venueCustody(venue) === "layer");

/** The automations that would start a job now, each with what it would hold; null where the triggers were not read. */
function holdings(view) {
  const files = filesRead(view), triggers = files?.triggers;
  // A file that is not there holds no automation, and that is its answer.
  if (triggers?.missing || triggers?.unset) return Object.assign([], { all: 0 });
  if (!Array.isArray(triggers?.triggers) || triggers.unreadable) return null;
  const all = triggers.triggers.map((t, i) => ({ ...t, index: Number.isSafeInteger(t?.index) ? t.index : i }));
  return Object.assign(all.filter((t) => t.off !== true).map((t) => ({ t, held: jobsHoldShort(t, files) })), { all: all.length });
}
const isKey = ({ held }) => held.model.tone === "key";
const automationHref = (t) => hrefOf("trigger", { index: t.index });

const LOOKS = 4;
/** `p-wcrc-look`: a relay that does not answer, and an automation whose job holds a key itself. Nothing where all is well. */
export function credentialsLook(view) {
  if (unread(view)) return wfCard({ title: "Needs a look", body: says("attention", ui.mark("fix"), CREDENTIALS_WORDS.unread) });
  const hosts = hostsOf(view), holds = holdings(view) ?? [];
  const relays = hosts.filter((h) => ["down", "other"].includes(h.modelRelay?.state)).map((h) => ({
    mark: ui.mark("fix"), title: h.modelRelay.state === "down" ? `The relay on ${h.name} does not answer` : `Something else answers for the relay on ${h.name}`,
    small: relayKeysHeld(h.modelRelay) ? (h.modelRelay.due ? "A job that asks it waits." : `A job that needs a key holds it itself${butShell(h)}.`) : relayWaits(h.modelRelay) ? `Its jobs wait${butShell(h)}. No key goes into a job instead.` : hasKey(h) ? `Its jobs hold the key itself${butShell(h)}.` : "It has no key to give a job.", href: hostHref(h.name),
    button: ui.btn({ kind: "sm", label: `Open ${h.name}`, href: hostHref(h.name) }),
  }));
  const keys = holds.filter(isKey), open = hosts.filter((h) => !boxed(h));
  // No machine has a relay: one fact about the deployment, and not a line for every automation in it.
  const none = keys.length > 0 && open.length > 0 && !open.some(relayUsed) && relays.length === 0;
  // OpenShell keeps the key outside the sandbox, so what is said of the keys in jobs is not said of the ones that run there.
  const but = someOnShell(hosts) ? ", but not on OpenShell" : "";
  const mute = open.filter((h) => (h.modelRelay ?? null) === null).map((h) => h.name);
  const lines = none
    ? [mute.length > 0 ? { mark: "key", title: "No machine is known to use the model relay", small: `On the other machines${machinesInPart(view.data.snapshot) ? " that could be read" : ""} a job with an API key holds the key itself${but}. ${mute.length > 3 ? plural(mute.length, "machine") : listed(mute)} ${mute.length === 1 ? "is" : "are"} too old to say${machinesInPart(view.data.snapshot) ? ", and not every machine could be read" : ""}.`, href: "#p-wcrc-each" } : machinesInPart(view.data.snapshot) ? { mark: "key", title: "No machine that could be read uses the model relay", small: `A job there with an API key holds the key itself${but}. Not every machine could be read.`, href: "#p-wcrc-each" } : { mark: "key", title: but === "" ? "Every job with an API key holds the key itself" : "Every job with an API key holds the key itself, but not on OpenShell", small: "No machine uses the model relay. With it, a job gets a token of its own that ends with the job.", href: "#p-wcrc-each" }]
    : keys.map(({ t, held }) => {
      const own = held.model.optedOut && typeof t.project === "string", href = own ? hrefOf("project", { id: t.project }) : automationHref(t);
      return { mark: "key", title: `${automationNamed(view, t)} holds the key itself`, small: `${held.model.text.charAt(0).toUpperCase()}${held.model.text.slice(1)}.`, href, button: ui.btn({ kind: "ghost", label: own ? `Open ${t.project}` : "Open it", ariaLabel: own ? undefined : `Open ${automationNamed(view, t)}`, href }) };
    });
  // A project's opt-out puts the key in its jobs beside a relay that answers, so with the projects unread nobody can say that none does.
  const apart = holds.some(({ held }) => held.model.optUnread)
    ? [{ mark: ui.mark("fix"), title: "Which projects opted out of the relay is not known", small: "The projects file could not be read. A job of such a project holds the key itself.", href: "#p-wcrc-autos" }] : [];
  const rows = [...apart, ...relays, ...lines];
  if (rows.length === 0) return html``;
  return wfCard({ title: "Needs a look", body: html`${ui.lineList(rows.slice(0, LOOKS), { say: true })}${moreLink(rows.length - LOOKS, relays.length > LOOKS ? "#p-wcrc-each" : "#p-wcrc-autos")}` });
}

const CELL = Object.freeze({ ends: ["ok", "done"], on: ["warn", "clock"], key: ["bad", "key"], none: ["no", "minus"], unknown: ["no", "info"] });
const TONE_WORDS = Object.freeze({ ends: "Ends with the job: ", on: "Goes on or waits: ", key: "The key itself: ", none: "", unknown: "Not known: " });
const cell = (what, { tone, title, text }) => html`<span class="hld-c hld-c--${CELL[tone][0]}">${ui.icon(CELL[tone][1], { size: "sm" })}<span><span class="sr">${what}. ${TONE_WORDS[tone]}</span><b>${title}</b>${text === null ? null : html`<small>${text}</small>`}</span></span>`;
const ROWS = 6;
/** `p-wcrc-hold`: for each automation what a job of it would hold if it started now, the ones that hold a key first. */
export function credentialsHold(view) {
  const title = "What a job holds", holds = holdings(view);
  if (holds === null) return wfCard({ title, body: note("The triggers file could not be read, so what a job holds is not known.") });
  if (holds.all === 0) return wfCard({ title, body: note(CREDENTIALS_WORDS.noAutomations) });
  const end = link("Every automation", "#p-wcrc-autos");
  if (holds.length === 0) return wfCard({ title, end, body: note("Every automation is off, so none starts a job.") });
  const rank = ({ held }) => Math.min(...[held.model, held.forge].map(({ tone }) => ["key", "on"].indexOf(tone)).map((at) => (at < 0 ? 2 : at)));
  const rows = [...holds].sort((a, b) => rank(a) - rank(b) || a.t.index - b.t.index), projects = list(filesRead(view)?.projects?.projects);
  const tag = (id) => { const at = projects.findIndex((p) => p.id === id); return typeof id === "string" ? html`<span class="wf-ptag${at < 0 || at > 3 ? "" : ` wf-ptag--${at + 1}`}">${id}</span>` : null; };
  return wfCard({
    title, sub: "if it started now", end,
    body: html`<ul class="hld"><li class="hld-h" aria-hidden="true"><span></span><span>For the model</span><span>For the code</span><span>Secrets</span></li>${rows.slice(0, ROWS).map(({ t, held }) =>
      html`<li><a href="${automationHref(t)}"><span class="hld-n"><b>${automationNamed(view, t)}</b>${tag(t.project)}</span>${cell("For the model", held.model)}${cell("For the code", held.forge)}${cell("Secrets", held.secrets)}</a></li>`)}</ul>${moreLink(rows.length - ROWS, "#p-wcrc-autos")}${machinesInPart(view.data?.snapshot) ? note(CREDENTIALS_WORDS.inPart) : null}`,
  });
}

/** A machine's relay in a tone, its state and one fact. */
function relayTile({ name, modelRelay: r, ...host }) {
  if (boxed(host)) return ["no", "not needed", "OpenShell keeps the key"];
  if (r === null || r === undefined) return ["no", "too old", "says nothing yet"];
  if (r.state === "up") return ["ok", "answers", `${plural(r.jobs, "job")}, ${r.mode === "enforce" ? "kept to their limit" : "counts only"}`];
  const held = relayKeysHeld(r), jobs = held ? `a job that needs a key holds it${butShell(host)}` : hasKey({ modelRelay: r }) ? `its jobs hold the key${butShell(host)}` : "no key to give a job", waits = held ? r.due : relayWaits(r), wait = held ? "a job that asks it waits" : `jobs wait${butShell(host)}`;
  if (["down", "other"].includes(r.state)) return ["bad", r.state === "down" ? "no answer" : "something else answers", waits ? wait : jobs];
  if (r.state === "unasked") return ["no", "not asked yet", waits ? wait : jobs];
  return ["no", r.state === "off" ? "off" : r.state === "not-set-up" ? "not set up" : "not used", jobs];
}
const TILES = 6;
/** `p-wcrc-relay`: a tile for each machine's relay, and where that leaves the keys. */
export function credentialsKeys(view) {
  const title = "Where the model keys are", hosts = hostsOf(view);
  if (unread(view)) return wfCard({ title, body: note(CREDENTIALS_WORDS.unread) });
  if (hosts.length === 0) return wfCard({ title, body: note(noMachineWords(view)) });
  const open = hosts.filter((h) => !boxed(h));
  // A job can hold its key beside a relay that answers: its project opted out, or the relay does not serve its provider there.
  const read = holdings(view), holds = read?.some(({ held }) => held.model.optUnread) ? null : read, asked = (h) => relayUsed(h) && relayCarries(h.modelRelay), beside = open.filter(asked).map((h) => h.name), rest = open.filter((h) => !asked(h)), used = beside.length, silent = rest.filter((h) => (h.modelRelay ?? null) === null);
  const keyed = (holds ?? []).map(({ t }) => ({ t, at: keyHeldAt(t, view.data.snapshot).filter((name) => beside.includes(name)) })).filter(({ at }) => at.length > 0);
  const whose = keyed.length > 2 ? plural(keyed.length, "automation") : listed(keyed.map(({ t }) => automationNamed(view, t)));
  const places = [...new Set(keyed.flatMap(({ at }) => at))], where = places.length === beside.length ? "" : ` on ${places.length > 3 ? plural(places.length, "machine") : listed(places)}`;
  const keyless = rest.filter((h) => !silent.includes(h) && !hasKey(h));
  // A worker too old to say is not one whose jobs hold the key: nobody knows.
  const elsewhere = silent.length === rest.length ? "What a job holds elsewhere is not known: the worker there is too old to say."
    : keyless.length + silent.length === rest.length ? `Elsewhere no job is given a key${silent.length === 0 ? "" : ", or the worker is too old to say"}.` : `Elsewhere a job that needs a key holds it itself${silent.length === 0 ? "" : ", or the worker is too old to say"}.`;
  const also = keyed.length === 0 ? "" : ` Jobs of ${whose} can hold it beside a relay too${where}.`;
  const say = open.length === 0 ? "On the machines. OpenShell puts the key on outside the sandbox."
    : open.some((h) => relayKeysHeld(h.modelRelay)) ? "Which model keys a machine has is not in an agent's read. Whether its relay answers is."
    : silent.length === 0 && !open.some(hasKey) ? "Nowhere. No machine has a model key to give a job."
    : used === 0 ? (silent.length === open.length ? "Not known: the workers are too old to say." : silent.length > 0 ? keyless.length + silent.length === rest.length ? "In no job, as far as the workers say. Some are too old to say." : "In the jobs that need one, where the worker says so. No job is known to ask a relay." : "In the jobs that need one. None asks a relay.")
    : used < open.length ? `On the machines whose relay passes it on. ${elsewhere}${also}${holds === null ? " Which jobs ask the relay could not be read." : ""}`
      : keyed.length > 0 ? `On the machines, but a job of ${whose} can hold the key itself${where}.` : holds === null ? "On the machines, for each job that asks the relay. Which do could not be read." : "On the machines. A job that needs a key asks the relay on its machine, and never sees it.";
  const order = { bad: 0, no: 1, ok: 2 }, tiles = hosts.map((h) => [h.name, ...relayTile(h)]);
  const shown = tiles.length > TILES ? [...tiles].sort((a, b) => order[a[1]] - order[b[1]]).slice(0, TILES) : tiles;
  return wfCard({
    title, end: link("Each relay", "#p-wcrc-each"),
    body: html`<p class="kn-w">${say}${open.length > 0 && someOnShell(hosts) ? " On OpenShell the key stays outside the sandbox." : null}${machinesInPart(view.data.snapshot) ? " That is of the machines that could be read, which is not all of them." : null}</p><ul class="hlr">${shown.map(([name, tone, state, fact]) => html`<li${tone === "no" ? null : html` class="hlr--${tone}"`}><a href="${hostHref(name)}"><b>${name}</b><span>${state}</span><small>${fact}</small></a></li>`)}</ul>${moreLink(tiles.length - TILES, "#p-wcrc-each")}`,
  });
}

const FORGE_OF = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** `p-wcrc-ended`: what became of the forge tokens of the last day, as one bar, and the ones nobody here can end. */
export function credentialsEnded(view) {
  const title = "Tokens of the last 24 hours", end = link("Each token", "#p-wcrc-forge"), records = recordsOf(view);
  if (records === null) return wfCard({ title, body: says("attention", ui.mark("fix"), CREDENTIALS_WORDS.runsUnread) });
  const day = records.filter(({ at, held }) => view.now - at < DAY_MS && held?.forge !== undefined);
  const of = (...words) => day.filter(({ r }) => words.includes(r.forgeTokenEnd));
  const ended = of("revoked", "rejected"), hour = of("revoke-failed"), goes = of("not-revocable"), least = records.short ? "at least " : "";
  const unsaid = day.length - ended.length - hour.length - goes.length;
  const short = records.short ? note(CREDENTIALS_WORDS.short) : null;
  if (day.length === 0) return wfCard({ title, end, body: html`${note(records.short ? "None in the runs that were read." : "No run held a forge token.")}${short}` });
  const parts = [["ok", ended.length, "ended with the job"], ["no", hour.length, "within the hour"], ["bad", goes.length, goes.length === 1 ? "goes on" : "go on"], ["non", unsaid, "not recorded"]].filter(([, n]) => n > 0);
  const share = (n) => Math.max(3, Math.round((24 * n) / day.length));
  const targets = [...new Set(goes.map(({ r }) => (typeof r.target === "string" ? r.target.replace(/[#!].*$/, "") : null)).filter((x) => x !== null))], forges = [...new Set(goes.map(({ r }) => FORGE_OF[r.kind] ?? "the forge"))];
  const one = goes.length === 1, whose = goes[0]?.held.forge === "gh" ? "gh login" : `${forges[0]} token`;
  return wfCard({
    title, end,
    body: html`<div class="bc" role="group" aria-label="What became of ${least}${plural(day.length, "token")}">${parts.map(([tone, n, words]) => html`<a href="#p-wcrc-forge" class="bc--${tone} bc-w${share(n)}"><svg height="16" width="100%" aria-hidden="true"><rect width="100%" height="16" rx="5"/></svg><b>${records.short ? "≥" : ""}${count(n)}</b><span>${words}</span></a>`)}</div>${goes.length === 0 ? null
      : ui.lineList([{ mark: "git", title: one ? "The one that goes on" : `The ${count(goes.length)} that go on`, small: `${one ? `a machine's own ${whose}` : "tokens of the machines' own"}${targets.length === 0 ? "" : `, for ${targets.length > 2 ? plural(targets.length, "repository", "repositories") : targets.join(" and ")}`}. Only you can end ${one ? "it" : "them"}${forges.length === 1 ? `, on ${forges[0]}` : ""}`, href: "#p-wcrc-forge" }], { say: true })}${short}`,
  });
}

/** `p-wcrc-rest`: what went through the relay, what a subscription gives a job, and the secrets. */
export function credentialsRest(view) {
  const records = recordsOf(view), least = records?.short ? "at least " : "";
  const relayed = (records ?? []).filter(({ at, relay }) => view.now - at < DAY_MS && relay !== null && !relay.lost);
  const sum = (key) => relayed.reduce((total, { relay }) => total + (relay[key] ?? 0), 0);
  const holds = holdings(view), secrets = holds === null ? null : holds.reduce((n, { t }) => n + (Number.isSafeInteger(t.secrets) ? t.secrets : 0), 0);
  return wfCard({
    title: ui.REST_TITLE,
    body: ui.ways([
      { icon: "runs", title: "Calls through the relay", small: records === null ? "could not be read" : relayed.length === 0 ? `${least}none in 24 hours` : `${least}${count(sum("calls"))}, for ${usdText(sum("costMicros"))}`, href: "#p-wcrc-log" },
      { icon: "chain", title: "A subscription", small: "a short token, and never the sign-in", href: "#p-wcrc-each" },
      { icon: "shield", title: "Secrets", small: secrets === null ? "could not be read" : holds.some(({ t }) => t.credentialsHeld === true) ? "not in an agent's read" : secrets === 0 ? "no automation asks for one" : `${count(secrets)} that automations ask for`, href: hrefOf("secrets") },
    ]),
  });
}
