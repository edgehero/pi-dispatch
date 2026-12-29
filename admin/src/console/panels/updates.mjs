/** Settings > Updates (the WorkUpdatesCalm card, issue #1722), from the facts `updates-view.mjs` read (issue #796, `REQ-OPERATOR-CONSOLE-SCREENS` (g8)). A viewer sees versions and results; every button is an operator's. */
import { triedAgents } from "@edgehero/pi-dispatch/agent-trial-record";
import { CANNOT_ADOPT_REASONS } from "@edgehero/pi-dispatch/updates";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { agentTrials } from "./agents.mjs";
import { wfCard } from "./automation-page.mjs";
import { canaryTriggersFor } from "../../updates-view.mjs";
import { actForm } from "./config-ui.mjs";
import { ageText, canAct, hostAskBlocked, hostAskOf, hostOperation, hostSettingForm, settingHosts, exactTimeHtml, timeHtml } from "./common.mjs";
import { lastRunHtml, sizeText } from "../backup-words.mjs";
import { hrefOf } from "../addresses.mjs";

const data = (view) => view.data?.updates ?? null;
const operator = (view) => view.role === "operator" && !view.readOnly;
const nowOf = (view) => (Number.isFinite(view.data?.now) ? view.data.now : Date.now());
/** The bump pull request, whichever version it is on. A search, because the page holds no pull request number and a stale one would open the wrong bump. */
export const BUMP_PULL_REQUESTS = "https://github.com/edgehero/pi-dispatch/pulls?q=is%3Apr+head%3Achore%2Fpi-bump";
const packageHref = (name, version) => `https://www.npmjs.com/package/${name}/v/${version}`;

const line = (tone, glyph, body) => html`<span class="cn-state tone-${tone}">${ui.icon(glyph, { size: "sm" })}<span>${body}</span></span>`;
const what = (name, kind) => html`<span class="up-what"><b class="code">${name}</b><span>${kind}</span></span>`;
const versions = (from, to) => (to && to !== from ? html`<span class="up-ver">${from}${ui.icon("chev-r", { size: "sm" })}${to}</span>` : html`<span class="up-ver">${from}</span>`);
const runLink = (jobId) => (jobId ? html`<a class="link code" href="${`/run?id=${encodeURIComponent(jobId)}`}">${jobId}</a>` : "its run");
const lineCell = (body) => ({ html: html`<div class="up-line">${body}</div>`, wide: true });
const actCell = (body) => ({ html: body === null ? null : html`<div class="up-act">${body}</div>`, wide: true });
// A backup's Restore: its select as wide as its words, and the note on a backup it cannot restore wrapping in its cell.
const restoreCell = (body) => ({ html: body === null ? null : html`<div class="up-act up-bk">${body}</div>`, wide: true });
const money = (usd) => (Number.isFinite(usd) ? `$${usd.toFixed(2)}` : null);

/** Why a host cannot adopt, for a person who can do something about it. One sentence for each closed word; a test holds this to the word list. */
export const CANNOT_ADOPT_WORDS = Object.freeze({
	"no-overlay": "this host has no overlay",
	"overlay-read-only": "its overlay is read-only here",
	"packages-file-unusable": "its pi-packages.json cannot be read or written",
	adapter: "this is a reviewed subscription adapter, whose identity depends on its exact tree",
	"not-staged-here": "this package is not staged there",
	"version-not-found": "the registry has no such version",
	"stage-refused": "the version failed staging's checks there",
});
if (Object.keys(CANNOT_ADOPT_WORDS).sort().join() !== [...CANNOT_ADOPT_REASONS].sort().join()) throw new Error("a cannot-adopt reason has no sentence");

/** The line for a row a look cannot speak for. It says which kind of not knowing this is, because each has a different next step, and a stale look's next step is on the page's one banner. */
const notKnownLine = (state, view) => {
	// Issue #1293 (PR 4): the daily look is a switch per host under How it keeps up, never a line in a file.
	if (state === "not-looking") return line("idle", "minus", "Not looking. No machine looks for updates daily; turn it on under Look for updates daily.");
	if (state === "stale") return line("attention", "attention", "Not known: the last look is too old to go by.");
	if (data(view)?.state === "unknown") return line("attention", "attention", "Not known: Valkey did not answer.");
	return line("attention", "attention", "Not known: the registry could not be read on the last look. It tries again on the next.");
};

/** Of a trigger that names no dollar cap, or lifted it: never a promise of one. The preview says what the deployment's would hold. */
const NO_OWN_CAP = "which sets no dollar cap of its own";

/** What a canary would cost, in the row that offers it: a paid button says so where it is pressed. Null where no trigger can run this package's, since then nothing is on offer to cost anything. */
function canaryCost(row, view) {
	const triggers = canaryTriggersFor(data(view).triggers, row.name);
	if (triggers.length === 0) return null;
	// An agent's copy says that a trigger leaves something out and never what (`agentReadProjection` keeps the key and none of its names), so it cannot tell this package's trigger from another's. REJECTED: widening that copy.
	if (view.role === "agent" && triggers.some((trigger) => trigger.excludes)) return "one job of a cron trigger that loads this package";
	if (triggers.length > 1) return "one paid job of the trigger you choose";
	const [only] = triggers;
	return `one job of ${only.name ?? `automation ${only.index + 1}`}${only.capUsd !== null ? `, up to $${only.capUsd.toFixed(2)}` : `, ${NO_OWN_CAP}`}`;
}

function canaryForm(row, view, label = "Run a canary") {
	const triggers = canaryTriggersFor(data(view).triggers, row.name);
	if (triggers.length === 0) return html`<p class="muted">${data(view).triggersTrouble ? `Which trigger can run a canary is ${CANARY_TRIGGERS_UNREAD[data(view).triggersTrouble]}.` : "No cron trigger that loads this package can run a canary here."}</p>`;
	const hidden = [["name", row.name], ["version", row.newest]];
	const choose = triggers.length === 1
		? null
		: html`<label class="field">Run as<select class="select" name="index" data-type="int">${triggers.map((t) => html`<option value="${String(t.index)}">${t.name ?? `automation ${t.index + 1}`}${t.id ? ` (${t.id})` : ""}</option>`)}</select></label>`;
	return actForm("package-canary", { hidden: triggers.length === 1 ? [...hidden, ["index", triggers[0].index, "int"]] : hidden, fields: choose, label, icon: "rerun" });
}

/** "A canary runs as" where the triggers file gave no trigger because it was not read or does not load (issue #962): never "no cron trigger can". */
export const CANARY_TRIGGERS_UNREAD = Object.freeze({ unreadable: "not known: the triggers file could not be read", invalid: "not known: the triggers file does not load" });
/** Under Recently adopted where the audit reader marked what it could not hand over: a month it could not read, or a line that is no row. */
export const RECENT_GAPS_TEXT = Object.freeze({
	unread: "Part of the audit log could not be read, so an adoption may be missing here.",
	damaged: "A line of the audit log is not a row, so an adoption may be missing here.",
});
/** A host whose applied rows could not be read (issue #962): it may have adopted, refused or not moved, so it is neither pending nor late. */
export const HOST_UNREAD_WORDS = "not known: Valkey did not answer for its state";
/** The Recently adopted card over an audit log that could not be read: never that its window holds nothing. */
export const RECENT_UNREAD_TEXT = "The audit log could not be read, so what was adopted recently is not known. Reload to try again.";

function standingsList(row) {
	const shown = row.standings.filter((s) => !["adopted", "undone", "no-change"].includes(s.state));
	if (shown.length === 0) return null;
	const sentence = (s) => (s.state === "unread" ? `${s.host} is ${HOST_UNREAD_WORDS}` : s.state === "cannot-adopt" ? `${s.host} cannot ${row.desired.op === "undo" ? "go back" : "adopt"}: ${CANNOT_ADOPT_WORDS[s.reason] ?? "no reason was recorded"}` : s.state === "overdue" ? `${s.host} has not answered in a day. It catches up when it returns` : `${s.host} is pending`);
	return html`<ul class="up-hosts">${shown.map((s) => html`<li>${sentence(s)}.</li>`)}</ul>`;
}

const npmLink = (row) => (row.newest ? html`<span class="up-see">${ui.outLink({ href: packageHref(row.name, row.newest), label: `See ${row.newest} on npm` })}</span>` : null);

function packageCells(row, view) {
	const may = operator(view);
	const done = row.standings.filter((s) => ["adopted", "undone", "no-change"].includes(s.state)).length;
	const canary = row.canary;
	const adoptedBefore = row.desired?.op === "adopt" ? html`<p class="muted">${row.desired.version} adopted by ${row.desired.by}.</p>` : null;
	const facts = row.facts?.excerpt ? html`<details class="up-excerpt"><summary>What changed, from its changelog</summary>${row.facts.excerpt}</details>` : null;
	const adopt = may && !row.adapter && row.newest ? actForm("package-adopt", { hidden: [["name", row.name], ["version", row.newest]], label: "Adopt", icon: "done" }) : null;
	const undoToo = (action) => (may && row.desired?.op === "adopt" ? html`${action}${undoForm(row)}` : action);
	const canaryRun = (label) => (may && !row.adapter && row.newest ? canaryForm(row, view, label) : null);
	const spent = canary && money(canary.costUsd) ? `, ${money(canary.costUsd)}` : "";
	const cost = canaryCost(row, view);
	switch (row.state) {
		case "current": return [versions(row.version), line("ok", "done", "The newest version."), null];
		case "newer": return [versions(row.version, row.newest), row.adapter ? html`<span class="muted">A reviewed subscription adapter. It moves with a pi-dispatch release.</span>` : html`${adoptedBefore}<span class="muted">Not tried yet. ${cost === null ? null : `A canary runs ${cost}, with this version for that job only. `}${npmLink(row)}</span>`, undoToo(canaryRun("Run a canary"))];
		case "canary-completed": return [versions(row.version, row.newest), html`${adoptedBefore}<p>${line("ok", "done", html`Canary completed, read the run: ${runLink(canary.jobId)}${spent}.`)}</p>${facts}`, undoToo(adopt)];
		case "canary-failed": return [versions(row.version, row.newest), html`${adoptedBefore}<p>${line("failed", "failed", html`${canary.why === "did-not-load" ? "Canary failed: this version did not load." : "Canary failed: the run did not complete."} Read the run: ${runLink(canary.jobId)}${spent}.`)}</p>${npmLink(row)}`, undoToo(canaryRun("Run another canary"))];
		case "adopting": return [versions(row.desired.from ?? row.version, row.desired.version), html`<p>${line("idle", "rerun", `Adopting ${row.desired.version}: ${done} of ${row.standings.length} hosts so far.`)}</p>${standingsList(row)}`, may ? undoForm(row) : null];
		case "adopted": return [versions(row.desired.version), html`<p>${line("ok", "done", `Adopted by ${row.desired.by} on every host.`)}</p>${row.differs ? html`<p>${line("attention", "attention", html`A host's tree is not the tree the canary ran: its dependencies resolved differently. Read the run: ${runLink(canary?.jobId)}.`)}</p>` : null}`, may ? undoForm(row) : null];
		case "partial": return [versions(row.desired.from ?? row.version, row.desired.version), html`<p>${line("attention", "attention", `${row.desired.op === "undo" ? "Back on" : "On"} ${row.desired.version} on ${done} of ${row.standings.length} hosts.`)}</p>${standingsList(row)}`, may && row.desired.op === "adopt" ? undoForm(row) : null];
		case "undoing": return [versions(row.desired.from ?? row.version, row.desired.version), html`<p>${line("idle", "rerun", `Going back to ${row.desired.version}: ${done} of ${row.standings.length} hosts so far.`)}</p>${standingsList(row)}`, null];
		default: return [versions(row.version, row.newest), notKnownLine(row.state, view), null];
	}
}

function undoForm(row) {
	return actForm("package-undo", { hidden: [["name", row.name]], label: `Undo ${row.desired.version}` });
}

const PI_CELLS = Object.freeze({
	current: () => line("ok", "done", "The newest version."),
	"checks-passing": (pi) => line("ok", "done", `pi-dispatch's checks pass on ${pi.newest}. It arrives in a pi-dispatch release.`),
	"checks-failing": (pi) => line("failed", "failed", `Checks fail. Jobs stay on ${pi.pinned} until pi-dispatch's bump is green and released.`),
	"checks-pending": () => line("attention", "attention", "pi-dispatch's checks are still running on it."),
	"checks-unknown": () => line("attention", "attention", "Whether pi-dispatch's checks hold is unknown."),
});
/** Every pi state has a sentence: the three shared ones come from `notKnownLine`. */
export const PI_STATES_DRAWN = Object.freeze([...Object.keys(PI_CELLS), "not-looking", "stale", "unknown"]);

function piCells(pi, view) {
	const open = pi.state.startsWith("checks-") ? ui.outLink({ href: BUMP_PULL_REQUESTS, label: "Bump pull request", btn: ["sm"] }) : null;
	return { cells: [what("pi", "in every job, pinned by pi-dispatch"), versions(pi.pinned ?? "unknown", pi.state === "current" ? null : pi.newest), lineCell(PI_CELLS[pi.state]?.(pi) ?? notKnownLine(pi.state, view)), actCell(open)] };
}

export function updatesDescription() {
	return "pi and the extensions jobs run, and what is newer. Nothing changes until an operator adopts it.";
}

const unreadable = () => html`<p>${line("attention", "attention", "These facts could not be read.")}</p>`;

/** One sentence for why a package is not the same everywhere, naming the host and what to do: the state is on the package's row, not the host's. */
function stuckBody(p) {
	const refused = p.standings.find((s) => s.state === "cannot-adopt");
	if (refused) return `${refused.host} cannot ${p.desired.op === "undo" ? "go back" : "adopt"}: ${CANNOT_ADOPT_WORDS[refused.reason] ?? "no reason was recorded"}. Fix that there${p.desired.op === "adopt" ? ", or undo it" : ""}. A host that has not moved keeps the version it had.`;
	const late = p.standings.find((s) => s.state === "overdue");
	return `${late?.host ?? "A host"} has not answered in a day. It catches up when it returns, and keeps the version it had until then.`;
}

export function updatesProblems(view) {
	const v = data(view);
	if (!v) return ui.banner({ status: "attention", title: "Update facts unavailable", body: "The console could not read this page's sources. Reload to try again." });
	const shown = [];
	if (v.state === "unknown") shown.push(ui.banner({ status: "attention", title: "What is newer is not known", body: "Valkey did not answer, so this page cannot say what the hosts last saw, and offers no canary. Reload to try again." }));
	if (v.state === "stale") shown.push(ui.banner({ status: "attention", title: "The last look is too old to go by", body: `No host has looked in ${ageText(nowOf(view) - v.at)}, so what is newest may have moved, and this page offers no canary until one has. Check that the host that looks is running, or turn the daily look on for another machine with Look for updates daily.` }));
	if (v.stagedUnreadable) shown.push(ui.banner({ status: "attention", title: "The staged extensions could not be read", body: "This host's list of staged extensions cannot be read, so they are not shown here. Run pi-dispatch doctor on this host to see why." }));
	// Only beside a row it could be wrong about: a package with a canary on record, or nothing newer, is not in doubt.
	if (v.recordsPartial && v.packages.some((p) => p.state === "newer")) shown.push(ui.banner({ status: "attention", title: "Some recent runs could not be read", body: "A canary that finished may read as not tried here, and cannot be adopted until its run can be read. Reload to try again, or run another canary." }));
	if (v.desiredUnreadable && v.state !== "unknown") shown.push(ui.banner({ status: "attention", title: "What people asked for could not be read", body: "Valkey did not answer that read, so an Adopt in progress may not show here. Reload to try again." }));
	return html`${shown}`;
}

/**
 * Issue #1324: a built-in starter applied here whose copy this release changed, as a row beside pi and its extensions: which
 * release it came from and which it would go to, what differs, and its Upgrade on its own page. Never applied by itself (the
 * owner's decision of 9 Dec): its page previews it first.
 */
export function starterUpdateRows(view) {
	const v = view.data?.starters ?? null;
	const label = (name) => (v?.builtins ?? []).find((b) => b.name === name)?.label ?? name;
	return (v?.applied ?? []).filter((a) => a.source === "builtin" && (a.copy?.states ?? []).includes("newer") && a.copy.newer).map((a) => {
		const n = a.copy.newer;
		const parts = Number.isSafeInteger(n.parts) ? ` and ${n.parts} part${n.parts === 1 ? "" : "s"}` : "";
		const sentence = line("attention", "layers", `A newer copy: ${n.files} file${n.files === 1 ? "" : "s"}${parts} differ in ${n.release ?? "this release"}. Nothing applies it by itself; its page previews the upgrade.`);
		const act = operator(view) ? ui.btn({ href: `${hrefOf("starter", { name: a.name })}#p-wau-upgrade`, kind: ["sm"], label: "Upgrade" }) : null;
		return { cells: [what(label(a.name), "starter, applied here"), versions(a.release ?? "an earlier release", n.release ?? "this release"), lineCell(sentence), actCell(act)] };
	});
}

export function updatesJobs(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "What jobs run", body: unreadable() });
	const rows = [piCells(v.pi, view)];
	for (const row of v.packages) {
		const [version, sentence, action] = packageCells(row, view);
		rows.push({ cells: [what(row.name, row.from === "host" ? "extension, staged from a pi setup" : "extension, staged"), version, lineCell(sentence), actCell(action)] });
	}
	const starters = starterUpdateRows(view);
	rows.push(...starters);
	const body = ui.tbl({ label: "What jobs run, and what is available", heads: ["What", "Version", "Checks", { label: "" }], rows, stack: true });
	const foot = html`<p class="up-foot">${ui.icon("info", { size: "sm" })}<span>${v.state === "not-looking" ? "Not looking yet." : "Checked daily once enabled."} Nothing here changes a job until someone adopts it.</span></p>`;
	return wfCard({ title: "What jobs run", sub: starters.length > 0 ? "pi, its extensions and the starters a release changed" : "pi and its extensions", body: html`${body}${foot}` });
}

const HOST_CELLS = Object.freeze({
	same: () => line("ok", "done", "The version pi-dispatch is tested with."),
	newer: (h) => line("attention", "attention", `Newer than pi-dispatch is tested with (${h.tested}).`),
	older: (h) => line("attention", "attention", `Older than pi-dispatch is tested with (${h.tested}).`),
	absent: () => html`<span class="muted">No pi on this host; jobs bring their own.</span>`,
	unknown: () => line("attention", "attention", "This host's pi could not be read."),
});
export const HOST_STATES_DRAWN = Object.freeze(Object.keys(HOST_CELLS));

/** Issue #1293 (PR 6c): how the last pi update a person asked of a host ended, in the page's words. */
const PI_UPDATE_WORDS = Object.freeze({
	updated: (u) => `Updated from ${u.before} to ${u.after}`,
	unchanged: (u) => `Updated, and pi stayed at ${u.after ?? u.before ?? "its version"}; packages with a newer version moved`,
	failed: () => "The update failed, and pi stayed as it was",
	"timed-out": () => "The update was stopped at its ten minutes",
	stopped: () => "The update was stopped when its worker stopped",
});

function hostSentence(h, view) {
	const notes = [];
	if (h.update && PI_UPDATE_WORDS[h.update.state]) notes.push(html`${PI_UPDATE_WORDS[h.update.state](h.update)}, ${timeHtml(h.update.at, nowOf(view))}.`);
	if (h.needles === "drift") notes.push("This pi has changed in a way this pi-dispatch has not been checked against, so copying its packages and settings may miss some. Use the version it is tested with, or a newer pi-dispatch.");
	if (h.extension === "drift") notes.push("This pi may not load the /dispatch extension. Use the version pi-dispatch is tested with.");
	if (h.stale) notes.push(`Its last look is ${ageText(nowOf(view) - h.at)} old.`);
	return html`<p>${HOST_CELLS[h.state]?.(h) ?? HOST_CELLS.unknown(h)}</p>${notes.map((n) => html`<p class="muted">${n}</p>`)}`;
}

export function updatesHosts(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "pi on each host", body: unreadable() });
	// Issue #1293 (PR 6c): Update pi on each host, its worker running it after a preview; the command folded below it.
	const update = (h) => (h.state === "absent" ? null : hostOperation(view, { action: "host-pi-update", host: h.name, label: `Update pi on ${h.name}`, argv: ["pi", "update", "--all"], icon: "rerun", cls: "up-note" }));
	const rows = v.hosts.map((h) => ({ cells: [what(h.name, "worker host"), h.version ? versions(h.version) : html`<span class="muted">${h.state === "absent" ? "none" : "unknown"}</span>`, lineCell(hostSentence(h, view)), actCell(update(h))] }));
	const body = ui.tbl({ label: "pi on each host", heads: ["Host", "pi", { label: "" }, { label: "" }], rows, stack: true, empty: html`<p class="note up-note">${v.state === "not-looking" ? "No host has looked yet, so nothing is known about the pi on each host." : "No host's look could be read."}</p>` });
	return wfCard({ title: "pi on each host", sub: "where /dispatch and the host files run", body: html`${body}${v.moreHosts > 0 ? html`<p class="note up-note">And ${String(v.moreHosts)} more hosts, past what this page reads.</p>` : null}<p class="up-foot">${ui.icon("info", { size: "sm" })}<span>This pi is the host's own: an update moves it and its packages, after a preview, and no job changes, since jobs run the pi of their image. pi-dispatch reads its version and whether its host files still hold.</span></p>` });
}

/** Look now (#1362): one machine's worker asks the registry at once, as its daily look does. It installs nothing. */
function lookNow(view) {
	const hosts = canAct(view) ? settingHosts(view).filter((name) => hostAskBlocked(view, name) === null) : [];
	if (hosts.length === 0) return null;
	const fields = hosts.length === 1 ? null : ui.field({ label: "Machine", id: "up-ask-host", control: ui.select({ id: "up-ask-host", name: "host", options: hosts, value: hosts[0] }) });
	return ui.actForm({ action: "host-updates-look", hidden: hosts.length === 1 ? [["host", hosts[0]]] : [], label: "Look now", icon: "rerun", fields });
}

/** `p-wupc-xagent` (issue #1320): the trial of another agent, on a machine a person picks. */
export function updatesAgent(view) {
	const hosts = canAct(view) ? settingHosts(view).filter((name) => hostAskBlocked(view, name) === null) : [];
	const tryIt = (agent, label) => (hosts.length === 0 ? null : ui.actForm({
		action: "host-agent-try", hidden: [["agent", agent], ...(hosts.length === 1 ? [["host", hosts[0]]] : [])], label, icon: "play",
		fields: hosts.length === 1 ? null : ui.field({ label: "Machine", id: `up-try-${agent}`, control: ui.select({ id: `up-try-${agent}`, name: "host", options: hosts, value: hosts[0] }) }),
	}));
	return agentTrials(view, data(view)?.agentTrials ?? null, tryIt);
}

/** The value of its line: what is known of each agent that can be tried. */
function agentStanding(trials) {
	if (!Array.isArray(trials)) return "not known";
	const rows = Object.values(triedAgents(trials)), tried = rows.filter((r) => r.trial !== null);
	return tried.length === 0 ? `${rows.map((r) => r.label).join(", ")}: not tried` : `${tried.map((r) => r.label).join(", ")}: tried, no job runs with it`;
}

export function updatesHow(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "How it keeps up", body: unreadable() });
	const looks = v.state === "not-looking" ? "off: no host looks" : v.state === "unknown" ? "unknown" : v.state === "stale" ? html`late: the last was ${timeHtml(v.at, nowOf(view))}` : "daily";
	const first = v.triggers[0];
	// This row is of the page and not of a package, and a trigger that leaves a package out is no choice for that one (`canaryTriggersFor`), so it says that, and each package's row says which.
	const runs = first ? `${first.name ?? `automation ${first.index + 1}`}${first.id ? `, ${first.id}` : ""}${first.capUsd !== null ? `, up to its $${first.capUsd.toFixed(2)} cap` : `, ${NO_OWN_CAP}`}${v.triggers.length > 1 ? `, or ${v.triggers.length - 1} more` : ""}${v.triggers.some((trigger) => trigger.excludes) ? ", unless it leaves that package out" : ""}` : v.triggersTrouble ? CANARY_TRIGGERS_UNREAD[v.triggersTrouble] : "no cron trigger can";
	// Issue #1293 (PR 4): which hosts look (those whose look this page read), and the switch that turns a host's look on or off.
	const lookers = v.hosts.filter((h) => !h.stale).map((h) => h.name);
	const which = lookers.length > 0 ? lookers.join(", ") : v.state === "unknown" ? "unknown" : "none";
	const toggle = hostSettingForm(view, { id: "up-look", key: "PI_UPDATES_LOOK", values: [{ value: "1", label: "On" }, { value: "0", label: "Off" }], value: lookers.length > 0 ? "0" : "1", label: "Look for updates daily", cls: "up-look" });
	return wfCard({ title: "How it keeps up", body: html`${ui.facts([["Looks for updates", looks], ["Which host looks", which], ["Last look", Number.isFinite(v.at) ? timeHtml(v.at) : v.state === "unknown" ? "unknown" : "never"], ["A canary runs as", runs], ["Adopting", "always a person, with a preview and Undo"]], { cols: 1 })}${lookNow(view)}${toggle}` });
}

export function updatesRecent(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "Recently adopted", body: unreadable() });
	const said = (r) => (r.kind === "package-undo" ? `went back to ${r.version}` : `adopted ${r.version}`);
	const rows = v.recent.map((r) => ui.rowPill({ icon: r.kind === "package-undo" ? "rerun" : "done", items: [html`<span class="up-recent"><span><b class="code">${r.name}</b> ${said(r)}</span><small>${r.by ?? "unknown"}${r.at ? `, ${r.at.slice(0, 10)}` : ""}</small></span>`] }));
	// A gap in what was read stands under the rows that were, and in place of the empty sentence: "nothing" is said only of a window that was read whole.
	const gaps = RECENT_GAPS_TEXT[v.recentGaps] ? html`<p class="note">${RECENT_GAPS_TEXT[v.recentGaps]}</p>` : null;
	return wfCard({ title: "Recently adopted", body: rows.length ? html`<ul class="rows">${rows}</ul>${gaps}` : v.recentUnread === true ? html`<p class="note">${RECENT_UNREAD_TEXT}</p>` : gaps ?? html`<p class="note">Nothing in the audit log's window.</p>` });
}

// ---- Backup (issue #1322, #1293 PR 11) ------------------------------------------------------------------------------------

// Short words that fit a select at every width; the preview says the rest (`backupLines`, `restoreLines`).
const JOB_CHOICES = Object.freeze([{ value: "drain", label: "Wait for them" }, { value: "interrupt", label: "Interrupt them" }]);
const SESSION_CHOICES = Object.freeze([{ value: "0", label: "Leave out" }, { value: "1", label: "Include" }]);
const jobsField = (id) => ui.field({ label: "Running jobs", id: `${id}-jobs`, control: ui.select({ id: `${id}-jobs`, name: "jobs", options: JOB_CHOICES, value: "drain" }) });

/**
 * Back up now for one host: the running jobs' choice and the sessions' tick, the command folded below it. A host whose
 * worker says it names no folder gets no button (it would refuse `no-backup-dir`), only the fold.
 */
function backupNow(view, host, rec, i) {
	// By the row's place, never its name: two worker names may differ only in a dot or a case, and an id must be unique.
	const id = `up-bk-${i}`;
	if (rec?.dir === false || rec?.dirUnsafe === true) return view.role === "operator" ? ui.fallback([["pi-dispatch", "backup", "<folder>"]], { host: `On ${host}.` }) : null;
	// One going there refuses a second and every other host operation but doctor, so the card says to wait instead.
	if (rec?.last && (rec.last.state === "starting" || rec.last.state === "running")) return view.role === "operator" ? html`<p class="note up-note">${ui.icon("hourglass", { size: "sm" })} Nothing else is started on ${host} until it ends.</p>` : null;
	const fields = html`${jobsField(id)}${ui.field({ label: "Sessions", id: `${id}-sessions`, control: ui.select({ id: `${id}-sessions`, name: "sessions", options: SESSION_CHOICES, value: "0" }) })}`;
	return hostOperation(view, { action: "host-backup", host, label: `Back up ${host} now`, icon: "box", fields, argv: ["pi-dispatch", "backup", "<folder>"], cls: "up-note" });
}

/** One backup's Restore: the running jobs' choice, the backup by its id; the commands are folded once under the list. */
function restoreOne(view, host, b, id) {
	if (b.newer) return html`<span class="muted">A newer pi-dispatch wrote it: upgrade ${host} first.</span>`;
	// Its name says which backup and which host, since a row of Restores reads the same to a screen reader otherwise.
	const label = html`Restore<span class="sr"> ${b.id} on ${host}</span>`;
	return hostOperation(view, { action: "host-restore", host, label, icon: "rerun", hidden: [["backup", b.id]], fields: jobsField(id), kind: ["sm", "ghost"], cls: "up-note" });
}

const SCOPE_WORDS = Object.freeze({ full: "Files and Valkey", "files-only": "This host's files" });
/** When a backup was taken, as every page says it (issue #1325); its name beside it holds the whole instant in UTC. */
const takenHtml = (b, now) => timeHtml(b.at, now, { cls: "when" });
/** What a backup holds, in one cell: its scope, its size, the release that wrote it and where. */
const holdsText = (b, host) => html`${SCOPE_WORDS[b.scope]}${b.withSessions ? " with the sessions" : ""}, ${String(b.entries)} entries (${sizeText(b.bytes)}), by ${b.release ? html`<span class="id">pi-dispatch ${b.release}</span>` : "a release not known"}${b.from && b.from !== host ? ` on ${b.from}` : ""}`;

/** What a host's row says of its backups: none, how many and the newest, or why it is not known. */
function backupsSentence(rec, view) {
	if (rec === undefined) return "Its worker publishes no backups: it is from before Back up now, or it takes no requests.";
	if (!rec.dir) return "It names no folder for backups, so it keeps none. Its folder is set on the console on that host.";
	// The security review of PR 11: a folder another account could change is never backed up into or restored from.
	if (rec.dirUnsafe) return "Its backup folder is not this account's own (another account owns it or can write it, or it is a link), so Back up now and Restore are refused there and nothing in it is listed.";
	if (rec.backups.length === 0) return `No backup in its folder yet.${rec.unsafe > 0 ? ` ${rec.unsafe} folder${rec.unsafe === 1 ? " another account can change was" : "s another account can change were"} left out.` : ""}`;
	const newest = rec.backups[0];
	return `${rec.backups.length + rec.more} backup${rec.backups.length + rec.more === 1 ? "" : "s"}, the newest ${ageText(Math.max(0, nowOf(view) - newest.at))} old.${rec.unsafe > 0 ? ` ${rec.unsafe} left out: another account can change ${rec.unsafe === 1 ? "it" : "them"}.` : ""}`;
}

/**
 * The Backup card (issue #1322 and #1293 PR 11, the WorkSettingsCalm card's Backup section, on today's Settings > Updates):
 * each host's Back up now, its last backup or restore as its worker published it, the backups its own folder holds with
 * Restore on each, and this console's own host's PI_BACKUP_DIR with its change form. Every button is a person's, after a
 * preview of what stops; a viewer sees the facts. Where this console runs on the host, the card says it goes down too.
 */
export function updatesBackup(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "Backup", body: unreadable() });
	const own = settingHosts(view)[0] ?? null;
	const published = v.backups ?? null;
	const hosts = [...new Set([...settingHosts(view), ...Object.keys(published ?? {})])].sort((a, b) => (a === own ? -1 : b === own ? 1 : a.localeCompare(b)));
	const now = nowOf(view);
	const intro = html`<p class="note up-note">Back up now runs this deployment's own checked backup on a host. It stops that host's worker, receiver, console and sandbox gateway while it copies, then starts them again; each host backs up its own files, and the host that runs Valkey takes its volume too. Restore first runs restore --check: it says which one-shots fire again, which spend windows under-count, which held jobs come back and that newer run records are kept, and it refuses a backup a newer release wrote or one whose checksums do not match.</p>`;
	const selfLine = own ? html`<p class="note up-note">${ui.icon("info", { size: "sm" })} This console runs on ${own}: a backup or a restore there stops it too. This page loses its connection while it copies and comes back when the console starts again; reload it then to read how it ended.</p>` : null;
	const unread = published === null ? html`<p>${line("attention", "attention", "Which backups each host holds could not be read: Valkey did not answer.")}</p>` : null;
	const rows = hosts.map((host, i) => {
		const rec = published?.[host];
		const ask = hostAskOf(view, host, "backup") ?? hostAskOf(view, host, "restore");
		const asked = ask && !(Number.isFinite(rec?.last?.at) && rec.last.at >= ask.at - 60_000) ? html`<p class="note up-note" role="status">${ui.icon("hourglass", { size: "sm" })} A ${ask.op} was asked at ${exactTimeHtml(ask.at)}; how it ended shows here once its worker is back.</p>` : null;
		const last = rec?.last ? lastRunHtml(rec.last, now) : published === null ? "not known" : "None asked from the console yet.";
		return { cells: [what(host, host === own ? "this console's host" : "worker host"), lineCell(html`${published === null ? "not known" : backupsSentence(rec, view)}`), lineCell(html`${last}${asked}`), actCell(backupNow(view, host, rec, i))] };
	});
	const hostsTable = ui.tbl({ label: "Backup on each host", heads: ["Host", "Backups", "Last backup or restore", { label: "" }], rows, stack: true, empty: html`<p class="note up-note">No host is known here.</p>` });
	// One table of every host's backups, a group row naming whose each run of rows is, so each Restore says its host.
	const listed = hosts.filter((host) => (published?.[host]?.backups ?? []).length > 0);
	const brows = listed.flatMap((host, i) => {
		const rec = published[host];
		return [{ group: rec.more > 0 ? `${host}'s backups, the newest ${rec.backups.length} of ${rec.backups.length + rec.more}` : `${host}'s backups` }, ...rec.backups.map((b, j) => ({ cells: [html`<b class="code">${b.id}</b>`, takenHtml(b, now), lineCell(holdsText(b, host)), restoreCell(restoreOne(view, host, b, `up-rs-${i}-${j}`))] }))];
	});
	const lists = listed.length > 0 ? ui.tbl({ caption: "Backups on each host", heads: ["Backup", "Taken", "Holds", { label: "" }], rows: brows, stack: true }) : null;
	const restoreFold = view.role === "operator" && listed.length > 0 ? ui.fallback([["pi-dispatch", "restore", "<folder>", "--check"], ["pi-dispatch", "restore", "<folder>"]]) : null;
	return wfCard({ title: "Backup", sub: "each host's own files, and the Valkey host's full set", body: html`${intro}${selfLine}${unread}${hostsTable}${lists}${restoreFold}${backupFolder(view, own)}` });
}

/**
 * This console's own host's folder for backups, and its change form (a `local` key: changed here through the setup child,
 * never from another host's console). Another host's is changed on its own console.
 */
function backupFolder(view, own) {
	const dir = data(view)?.backupDir ?? { unread: true };
	if (!own) return null;
	const value = dir.unread ? "not known: the .env could not be read as the services read it" : dir.value ?? "not set";
	const form = hostSettingForm(view, { id: "up-backup-dir", key: "PI_BACKUP_DIR", host: own, label: "New folder for backups", restart: false, cls: "up-look" });
	// Plain text, never a code span: a fact's value wraps anywhere, so a long path never widens the page.
	return html`<div class="up-note">${ui.facts([[`Folder for backups on ${own}`, value], ["Other hosts", "each names its own, changed from the console on that host"]], { cols: 1 })}${form}</div>`;
}

// ---- the page itself (issue #1722, the WorkUpdatesCalm card) --------------------------------------------------------------

/** The page's own words, for the ledger and the tests. */
export const UPDATES_CALM_WORDS = Object.freeze({
	none: "Everything is up to date",
	unknown: "What is newer is not known",
	off: "Nobody looks for updates",
	offBody: "No machine looks for them daily, so what is newer is not known.",
	never: "A job never updates anything by itself.",
});

/** The order of the lines: what is ready to take first, then what is on its way, what can be tried, and last what nobody can take yet. */
const LINE_RANK = Object.freeze({ "canary-completed": 0, partial: 1, adopting: 2, undoing: 2, "canary-failed": 3, newer: 4 });

/** `from` and `to` as two pills, `bad` for a version that fails our own checks. */
const pills = (from, to, bad = false) => html`<span class="up-v"><i>${from}</i>${ui.icon("chev-r", { size: "sm" })}<i class="${bad ? "up-bad" : "up-to"}">${to}</i></span>`;

/** An update that machines still take: how many have it, and by its name each that said nothing for a day or that could not be read. */
function onItsWay(row, words, done) {
	const of = (state) => row.standings.filter((s) => s.state === state).map((s) => s.host);
	const named = (hosts) => (hosts.length > 2 ? `${hosts.slice(0, 2).join(", ")} and ${hosts.length - 2} more` : hosts.join(" and "));
	const [late, unread] = [of("overdue"), of("unread")];
	const said = [
		`${words}: ${row.standings.filter((s) => done.includes(s.state)).length} of ${row.standings.length} machines have it`,
		late.length > 0 ? `${named(late)} ${late.length === 1 ? "has" : "have"} not answered in a day, and ${late.length === 1 ? "takes" : "take"} it on coming back` : null,
		unread.length > 0 ? `whether ${named(unread)} ${unread.length === 1 ? "has" : "have"} it is not known` : null,
	].filter((s) => s !== null).join("; ");
	return { words: said, ...(late.length > 0 && { mark: ui.mark("fix") }) };
}

/** A package's line, or null where it has nothing to do: `{ rank, mark, name, words, from, to, button }`. */
function packageLine(row, view) {
	if (!Object.hasOwn(LINE_RANK, row.state)) return null;
	const may = operator(view);
	const base = { rank: LINE_RANK[row.state], name: row.name, mark: ui.icon("clock", { size: "sm" }), from: row.version, to: row.newest, button: null };
	const spent = money(row.canary?.costUsd);
	const undo = may && row.desired?.op === "adopt" ? undoForm(row) : null;
	const moved = (rest) => ({ ...base, from: row.desired.from ?? row.version, to: row.desired.version, ...rest });
	const canary = (label) => {
		if (!may || row.adapter || !row.newest) return null;
		const triggers = canaryTriggersFor(data(view).triggers, row.name), many = triggers.length;
		return many === 1 ? ui.actForm({ action: "package-canary", hidden: [["name", row.name], ["version", row.newest], ["index", triggers[0].index, "int"]], label, kind: ["sm"], icon: "play" }) : ui.btn({ href: "#p-wupc-xall", label: many === 0 ? "Open it" : label, kind: many === 0 ? ["sm", "ghost"] : ["sm"], icon: many === 0 ? null : "play" });
	};
	switch (row.state) {
		case "canary-completed": return { ...base, mark: html`<i class="gl-m gl-m--reached tone-ok" role="img" aria-label="Went well" title="Went well">${ui.icon("done", { size: "sm" })}</i>`, words: `one job tried it${spent ? `, for ${spent}` : ""}, and it went well`, button: may && !row.adapter && row.newest ? ui.actForm({ action: "package-adopt", hidden: [["name", row.name], ["version", row.newest]], label: "Adopt", kind: ["sm", "primary"] }) : null };
		case "canary-failed": return { ...base, mark: ui.mark("fix"), words: row.canary?.why === "did-not-load" ? "one job tried it, and it did not load" : "one job tried it, and did not finish", button: canary("Try it again") };
		case "partial": return moved({ mark: ui.mark("fix"), words: stuckBody(row), button: undo });
		case "adopting": return moved({ ...onItsWay(row, "on its way", ["adopted", "no-change"]), button: undo });
		case "undoing": return moved(onItsWay(row, "on its way back", ["undone", "no-change"]));
		default: {
			const cost = row.adapter ? null : canaryCost(row, view);
			return { ...base, words: row.adapter ? "for a subscription; it comes with a pi-dispatch release" : cost === null ? "not tried yet, and no automation here can try it" : `not tried yet; a canary is ${cost}`, button: canary("Run a canary") };
		}
	}
}

/** A machine's own pi where it is behind: for work in a terminal there, so no job waits for it. */
function hostLine(h, view) {
	if (h.state !== "older" || !h.version || !h.tested) return null;
	const button = !operator(view) ? null : hostAskBlocked(view, h.name) === null ? hostOperation(view, { action: "host-pi-update", host: h.name, label: `Update pi on ${h.name}`, icon: "rerun" }) : ui.btn({ href: "#p-wupc-xhosts", label: "Open it", kind: ["sm", "ghost"] });
	return { rank: 5, name: `pi on ${h.name} itself`, mark: ui.icon("clock", { size: "sm" }), words: "for work in a terminal there, not for jobs", from: h.version, to: h.tested, button };
}

const PI_LINES = Object.freeze({
	"checks-failing": { rank: 9, bad: true, words: (pi) => `our own checks fail with it, so jobs stay on ${pi.pinned}` },
	"checks-pending": { rank: 8, words: () => "our own checks on it still run" },
	"checks-unknown": { rank: 8, words: () => "whether our own checks pass on it is not known" },
	"checks-passing": { rank: 7, words: () => "our own checks pass; it comes with the next pi-dispatch" },
});

/** Every line of the page, in its order. */
export function updateLines(view) {
	const v = data(view);
	if (!v) return [];
	const starters = (view.data?.starters?.applied ?? []).filter((a) => a.source === "builtin" && (a.copy?.states ?? []).includes("newer") && a.copy.newer).map((a) => ({
		rank: 6, name: (view.data.starters.builtins ?? []).find((b) => b.name === a.name)?.label ?? a.name, mark: ui.icon("layers", { size: "sm" }), words: "a starter you use; its page shows what differs", from: a.release ?? "earlier", to: a.copy.newer.release ?? "this release",
		button: operator(view) ? ui.btn({ href: `${hrefOf("starter", { name: a.name })}#p-wau-upgrade`, kind: ["sm"], label: "Upgrade" }) : null,
	}));
	const pi = PI_LINES[v.pi.state];
	const piLine = pi === undefined ? null : { rank: pi.rank, name: "pi, in every job", mark: pi.bad ? ui.mark("fix") : ui.icon("clock", { size: "sm" }), words: pi.words(v.pi), from: v.pi.pinned ?? "unknown", to: v.pi.newest ?? "unknown", bad: pi.bad === true, button: ui.outLink({ href: BUMP_PULL_REQUESTS, label: "The bump pull request", btn: ["sm", "ghost"] }) };
	return [...v.packages.map((row) => packageLine(row, view)), ...v.hosts.map((h) => hostLine(h, view)), ...starters, piLine].filter((l) => l !== null).map((l, i) => ({ l, i })).sort((a, b) => a.l.rank - b.l.rank || a.i - b.i).map(({ l }) => l);
}

const UPDATE_LINES = 8;
/** `p-wupc-list`: a line for each update, with the one button that is its next step. */
export function updatesList(view) {
	const v = data(view);
	if (!v) return html``;
	const lines = updateLines(view);
	const more = lines.length - UPDATE_LINES;
	const unread = [v.pi.state === "unknown" ? "pi" : null, ...v.packages.filter((p) => p.state === "unknown").map((p) => p.name)].filter((n) => n !== null);
	const known = !["unknown", "stale", "not-looking"].includes(v.state) && unread.length === 0 && !v.stagedUnreadable && !v.hosts.some((h) => h.state === "unknown");
	// Said also beside the updates there are: what the last look could not read is no part of them. Where nothing could be read the banner says it.
	const gap = unread.length === 0 || ["unknown", "stale", "not-looking"].includes(v.state) ? null : html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>The last look could not read what is newest of ${unread.length > 3 ? `${unread.slice(0, 2).join(", ")} and ${unread.length - 2} more` : unread.join(", ").replace(/, ([^,]*)$/, " and $1")}.</span></p>`;
	// A machine whose own pi did not say its version is no update, and no proof that there is none.
	const quiet = ["unknown", "stale", "not-looking"].includes(v.state) ? [] : v.hosts.filter((h) => h.state === "unknown").map((h) => h.name);
	const silent = quiet.length === 0 ? null : html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>Which pi ${quiet.length > 3 ? `${quiet.length} machines have` : `${quiet.join(", ").replace(/, ([^,]*)$/, " and $1")} ${quiet.length === 1 ? "has" : "have"}`} could not be read.</span></p>`;
	const looked = Number.isFinite(v.at) ? html`Looked ${timeHtml(v.at, nowOf(view))}.` : null;
	const title = lines.length > 0 ? `${lines.length} update${lines.length === 1 ? "" : "s"}` : known ? UPDATES_CALM_WORDS.none : v.state === "not-looking" ? UPDATES_CALM_WORDS.off : UPDATES_CALM_WORDS.unknown;
	const row = (l) => html`<li>${l.mark}<span class="rn-t"><b>${l.name}</b><small>${l.words}</small></span>${pills(l.from, l.to, l.bad === true)}<span class="up-b">${l.button}</span></li>`;
	const body = lines.length > 0 ? html`<ul class="up">${lines.slice(0, UPDATE_LINES).map(row)}</ul>${more > 0 ? html`<a class="cl-more" href="#p-wupc-xall">${more} more, in the table</a>` : null}`
		: v.state === "not-looking" ? html`<p class="wf-sys__l">${UPDATES_CALM_WORDS.offBody}${operator(view) ? html` <a class="link" href="#p-wupc-xhow">Look for updates daily</a>` : null}</p>` : looked === null ? null : html`<p class="wf-sys__l">${looked}</p>`;
	return wfCard({ title, body: html`${gap}${silent}${body}` });
}

/** `p-wupc-way`: how an update gets in, in four steps. */
export function updatesWay() {
	const step = (glyph, title, words) => html`<li class="sp__s sp__s--set"><i>${ui.icon(glyph, { size: "sm" })}</i><b>${title}</b><small>${words}</small></li>`;
	return wfCard({ title: "How an update gets in", body: html`<ol class="sp">${step("eye", "We test it", "with pi-dispatch")}${step("play", "One job tries it", "a canary")}${step("comment", "You adopt it", "with Undo")}${step("fleet", "Every machine takes it", "one that is off, later")}</ol><p class="wf-sys__l">${UPDATES_CALM_WORDS.never}</p>` });
}

/** `p-wupc-rest`: the ways on, each with its value now. */
export function updatesRest(view) {
	const v = data(view);
	if (!v) return html``;
	const tried = v.packages.find((p) => p.canary?.jobId && ["canary-completed", "canary-failed"].includes(p.state));
	const looks = v.state === "not-looking" ? "off" : v.state === "unknown" ? "not known" : v.state === "stale" ? "late" : "on";
	const newer = v.hosts.filter((h) => h.state === "newer").length;
	const hosts = v.state === "unknown" ? "not known" : v.hosts.length === 0 ? "no machine has looked yet" : newer > 0 ? `${newer} newer than we test with` : `${v.hosts.length + (v.moreHosts ?? 0)}`;
	const own = view.data?.consoleVersion;
	return wfCard({ title: ui.REST_TITLE, body: ui.ways([
		tried ? { icon: "runs", title: `The job that tried ${tried.name}`, small: tried.state === "canary-completed" ? "it went well" : "it went wrong", href: hrefOf("run", { id: tried.canary.jobId }) } : null,
		{ icon: "clock", title: "Look for updates daily", small: looks, href: "#p-wupc-xhow" },
		{ icon: "rerun", title: "pi-dispatch itself", small: typeof own === "string" && own !== "" ? `${own}, on Fleet` : "on Fleet", href: hrefOf("fleet") },
		{ icon: "box", title: "Every version", small: v.stagedUnreadable ? "pi; the extensions could not be read" : `pi and ${v.packages.length} extension${v.packages.length === 1 ? "" : "s"}`, href: "#p-wupc-xall" },
		{ icon: "fleet", title: "pi on each machine", small: hosts, href: "#p-wupc-xhosts" },
		{ icon: "play", title: "Try another agent", small: agentStanding(v.agentTrials), href: "#p-wupc-xagent" },
		{ icon: "done", title: "Adopted lately", small: v.recentUnread === true ? "not known" : String(v.recent.length), href: "#p-wupc-xrecent" },
	]) });
}
