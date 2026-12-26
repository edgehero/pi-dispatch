/** Settings > Updates (the WorkSecurity card), from the facts `updates-view.mjs` read (issue #796, `REQ-OPERATOR-CONSOLE-SCREENS` (g8)). A viewer sees versions and results; every button is an operator's. */
import { CANNOT_ADOPT_REASONS } from "@edgehero/pi-dispatch/updates";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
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
	if (state === "not-looking") return line("idle", "minus", "Not looking. No host looks for updates daily; turn it on for a host under How it keeps up.");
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
	return `one job of ${only.name ?? `trigger ${only.index + 1}`}${only.capUsd !== null ? `, up to $${only.capUsd.toFixed(2)}` : `, ${NO_OWN_CAP}`}`;
}

function canaryForm(row, view, label = "Run a canary") {
	const triggers = canaryTriggersFor(data(view).triggers, row.name);
	if (triggers.length === 0) return html`<p class="muted">${data(view).triggersTrouble ? `Which trigger can run a canary is ${CANARY_TRIGGERS_UNREAD[data(view).triggersTrouble]}.` : "No cron trigger that loads this package can run a canary here."}</p>`;
	const hidden = [["name", row.name], ["version", row.newest]];
	const choose = triggers.length === 1
		? null
		: html`<label class="field">Run as<select class="select" name="index" data-type="int">${triggers.map((t) => html`<option value="${String(t.index)}">${t.name ?? `trigger ${t.index + 1}`}${t.id ? ` (${t.id})` : ""}</option>`)}</select></label>`;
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
	if (v.state === "stale") shown.push(ui.banner({ status: "attention", title: "The last look is too old to go by", body: `No host has looked in ${ageText(nowOf(view) - v.at)}, so what is newest may have moved, and this page offers no canary until one has. Check that the host that looks is running, or turn the daily look on for another host under How it keeps up.` }));
	if (v.stagedUnreadable) shown.push(ui.banner({ status: "attention", title: "The staged extensions could not be read", body: "This host's list of staged extensions cannot be read, so they are not shown here. Run pi-dispatch doctor on this host to see why." }));
	// Only beside a row it could be wrong about: a package with a canary on record, or nothing newer, is not in doubt.
	if (v.recordsPartial && v.packages.some((p) => p.state === "newer")) shown.push(ui.banner({ status: "attention", title: "Some recent runs could not be read", body: "A canary that finished may read as not tried here, and cannot be adopted until its run can be read. Reload to try again, or run another canary." }));
	if (v.desiredUnreadable && v.state !== "unknown") shown.push(ui.banner({ status: "attention", title: "What people asked for could not be read", body: "Valkey did not answer that read, so an Adopt in progress may not show here. Reload to try again." }));
	if (v.pi.state === "checks-failing") shown.push(ui.banner({ status: "attention", title: `pi ${v.pi.newest} is out, and pi-dispatch's checks on it fail`, body: `Jobs stay on pi ${v.pi.pinned}. The bump pull request lists what broke; it ships in a pi-dispatch release once it is green.`, actions: ui.outLink({ href: BUMP_PULL_REQUESTS, label: "Open the bump pull request", btn: ["sm"] }) }));
	const stuck = v.packages.filter((p) => p.state === "partial" || p.standings.some((s) => s.state === "overdue"));
	for (const p of stuck) shown.push(ui.banner({ status: "attention", title: `${p.name} is not the same on every host`, body: stuckBody(p) }));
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

export function updatesHow(view) {
	const v = data(view);
	if (!v) return wfCard({ title: "How it keeps up", body: unreadable() });
	const looks = v.state === "not-looking" ? "off: no host looks" : v.state === "unknown" ? "unknown" : v.state === "stale" ? html`late: the last was ${timeHtml(v.at, nowOf(view))}` : "daily";
	const first = v.triggers[0];
	// This row is of the page and not of a package, and a trigger that leaves a package out is no choice for that one (`canaryTriggersFor`), so it says that, and each package's row says which.
	const runs = first ? `${first.name ?? `trigger ${first.index + 1}`}${first.id ? `, ${first.id}` : ""}${first.capUsd !== null ? `, up to its $${first.capUsd.toFixed(2)} cap` : `, ${NO_OWN_CAP}`}${v.triggers.length > 1 ? `, or ${v.triggers.length - 1} more` : ""}${v.triggers.some((trigger) => trigger.excludes) ? ", unless it leaves that package out" : ""}` : v.triggersTrouble ? CANARY_TRIGGERS_UNREAD[v.triggersTrouble] : "no cron trigger can";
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
 * The Backup card (issue #1322 and #1293 PR 11, the WorkSettings card's Backup section, on today's Settings > Updates):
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
