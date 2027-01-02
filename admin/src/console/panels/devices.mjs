/**
 * Settings > Access (the WorkAccessCalm card, issue #1722): who can get in, what each may do, the limits for agents, and the ways on. What
 * its lines open, each only while the address names it: the tokens as a table with the commands that make and end one, the agents' limits
 * with Change, inviting a viewer, and the remembered browsers (issue #849, `REQ-OPERATOR-CONSOLE-SCREENS`): this browser, every remembered browser, and signing everyone out. Drawn on demand,
 * never live: what it lists changes only when someone remembers, signs out or removes a browser, and a live panel would carry one person's list to
 * another's tab. A viewer sees their own browsers and changes nothing here (signing out forgets a browser); every button is an operator's, behind a preview.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { usedTodayWords } from "../requests-today.mjs";
import { wfCard } from "./automation-page.mjs";
import { actForm, editor, field } from "./config-ui.mjs";
import { DEFAULT_CONSOLE_COMMANDS } from "../access-words.mjs";
import { GRANT_ANSWERS_DEFAULT, GRANT_DAYS_DEFAULT, GRANT_USD_DEFAULT, grantBrief, grantDay } from "../grant-actions.mjs";
import { REQUEST_ACTS, REQUEST_ACT_WORDS } from "../../request-words.mjs";
import { hrefOf } from "../addresses.mjs";
import { canAct, clockHtml, plural, timeHtml } from "./common.mjs";
import { note, tableOf } from "./fleet-parts.mjs";
import { settingLines } from "./setting-lines.mjs";
import { knownSettings } from "./settings.mjs";
import { FIRST_RUN_COMMANDS, firstRunCommandHint, stepSentenceText } from "../../doctor-view.mjs";

const data = (view) => view.data?.devices ?? null;
const operator = (view) => view.role === "operator" && !view.readOnly;
const day = (iso) => (typeof iso === "string" ? iso.slice(0, 10) : "unknown");

/** The page's own sentences, held by its tests and the card. */
export const DEVICES_WORDS = Object.freeze({
  description: "Who may sign in, what agent tokens may do, and which browsers stay signed in.",
  thisRemembered: "This browser is remembered. It stays signed in across idle time and restarts until you sign out here or it is removed below.",
  thisNot: "This browser is not remembered: it signs out after a while without use, and when the console restarts. To remember it, sign out and sign in again with Remember this trusted device ticked.",
  thisNotHere: "This browser is not remembered, and cannot be from here: the console remembers a browser only on loopback, through an SSH tunnel or at its HTTPS address, never over plain HTTP across a network.",
  thisNotWindows: "This browser is not remembered: remembering a browser does not work when the console runs on a Windows host.",
  thisNotStore: "This browser is not remembered, and cannot be now: the console cannot use its store of remembered browsers. An operator should run pi-dispatch doctor on the host.",
  thisInvited: "This browser is not remembered: a sign-in from an invitation cannot be. Ask an operator for a token of your own.",
  none: "No browser is remembered.",
  ends: "A remembered browser also ends when its token is revoked or rotated, its role changes, or everyone is signed out.",
  invite: "They see where work is, what it delivered and what it cost. No titles, no text, and no button that changes something.",
  inviteLink: "You get a link that works once, for a day. Send it yourself: whoever holds it can come in. They need a route or their own tunnel to this console.",
  allBody: "Ends every session now, forgets every remembered browser and stops every sign-in link not opened yet, including viewer invitations. Every token still works. You are signed out too: sign in again with your token, or run `./pi-dispatch console` on the host.",
});

const unreadable = (problem) => ui.banner({ status: "attention", sm: true, title: "The remembered browsers cannot be read", body: html`${problem}. An operator should run <span class="code">pi-dispatch doctor</span> on the host.` });

/** `p-dev-this`: whether this browser is remembered, and how to change that. */
export function devicesThis(view) {
  const remembered = typeof view.remembered === "string";
  const body = remembered
    ? html`<p>${DEVICES_WORDS.thisRemembered}</p><p class="note">Its id is <span class="code">${view.remembered}</span>.</p>`
    : html`<p>${view.invited ? DEVICES_WORDS.thisInvited : view.rememberable === "transport" ? DEVICES_WORDS.thisNotHere : view.rememberable === "windows" ? DEVICES_WORDS.thisNotWindows : view.rememberable === "store" ? DEVICES_WORDS.thisNotStore : DEVICES_WORDS.thisNot}</p>`;
  return wfCard({ title: "This browser", end: remembered ? ui.chip("Remembered", { status: "ok", icon: "shield" }) : ui.chip("Not remembered", { icon: "clock" }), body });
}

/** `p-wacs-xbr`: every live remembered browser (a viewer's own alone), with Remove for an operator. */
export function devicesList(view) {
  const v = data(view);
  if (!v) return wfCard({ title: "Remembered browsers", body: unreadable("This console holds no remembered-device store") });
  if (v.problem) return wfCard({ title: "Remembered browsers", body: unreadable(v.problem) });
  const mine = view.role === "operator" ? v.devices : v.devices.filter((d) => d.name === view.name);
  const live = mine.filter((d) => d.ended === undefined);
  const rows = live.map((d) => ({
    cells: [
      html`<span class="dev-what"><b>${d.label}</b>${d.id === view.remembered ? ui.chip("This browser", { status: "ok" }) : null}<small class="code">${d.id}</small></span>`,
      html`<span class="dev-who"><b>${d.name}</b><small>${d.role}</small></span>`,
      day(d.createdAt),
      day(d.lastUsedAt),
      { html: operator(view) ? html`<div class="dev-act">${ui.actForm({ action: "device-remove", hidden: [["id", d.id]], label: "Remove", kind: ["sm", "danger"], icon: "cancel" })}</div>` : null, wide: true },
    ],
  }));
  const table = ui.tbl({ label: "Remembered browsers", heads: ["Browser", "Person", "Remembered", "Last used", { label: "" }], rows, stack: true, empty: html`<p class="note dev-note">${DEVICES_WORDS.none}</p>` });
  const unread = v.unreadable > 0 ? html`<p class="note dev-note">${`${v.unreadable} record${v.unreadable === 1 ? "" : "s"} could not be read`}: an operator should run <span class="code">pi-dispatch doctor</span>.</p>` : null;
  return wfCard({ title: "Remembered browsers", sub: view.role === "operator" ? "every person's" : "yours", body: html`${table}${unread}<p class="dev-foot">${ui.icon("info", { size: "sm" })}<span>${DEVICES_WORDS.ends}</span></p>` });
}

const ROLE_WORDS = Object.freeze({ operator: "changes things", viewer: "sees where work is and what it delivered, not titles or text", agent: "acts only where the action rules let it" });

/** `p-wacs-xwho` (#1362): everyone who has a token here, by name and role, an operator's to read. A token is made and ended on the host. */
export function accessPeople(view) {
  if (view.role !== "operator") return html``;
  const read = view.data?.people ?? null;
  const commands = ui.fallback(DEFAULT_CONSOLE_COMMANDS, { host: "On this console's machine, in its deployment folder." });
  if (read === null || typeof read.problem === "string") return wfCard({ title: "Access", body: html`${note(read === null ? "Who has access could not be read. Reload to try again." : `${read.problem}.`)}${commands}` });
  const seen = new Map();
  for (const d of data(view)?.devices ?? []) if (d.ended === undefined) seen.set(d.name, [...(seen.get(d.name) ?? []), d]);
  const rows = read.people.map((p) => {
    const mine = seen.get(p.name) ?? [];
    const last = mine.map((d) => d.lastUsedAt).filter((at) => typeof at === "string").sort().at(-1);
    return [html`<b>${p.name}</b>${p.name === view.name ? html` ${ui.badge("ok", "you")}` : null}`, p.known ? p.role : html`${p.role} <small class="muted">not known to this release: it signs in nowhere here</small>`, html`<span class="st-day">${day(p.createdAt)}</span>`, mine.length === 0 ? "none" : `${plural(mine.length, "browser")}, last ${day(last)}`];
  });
  return wfCard({ title: "Access", body: html`${rows.length === 0 ? note("Nobody has a token yet.") : tableOf("Access", ["Who", "Role", "Since", "Remembered browsers"], rows, { stack: true })}<ul class="wf-next">${Object.entries(ROLE_WORDS).map(([role, words]) => html`<li><span><b>${role}</b><small>${words}</small></span></li>`)}</ul>${note("A token is made, renewed and ended on the machine itself, where it is shown once. Ending one signs out its browsers at once.")}${commands}` });
}

const AGENT_HOURLY = "3 from pi, none by an agent token";
const AGENT_ROWS = Object.freeze([
  ["PI_DISPATCH_RUN_ROOTS", "Folders an agent may start a run in", "none"],
  ["PI_DISPATCH_RUN_PER_HOUR", "Runs an agent may start an hour", AGENT_HOURLY],
  ["PI_DISPATCH_AGENT_WRITES", "Changes by a pi session with nobody at it", "off"],
]);
/** `p-wacs-xag` (#1362): the three limits a person sets on what an agent token and pi's own tools may do. No agent changes one. */
export function agentLimits(view) {
  if (view.role !== "operator") return html``;
  const known = knownSettings({ ...view, query: {} });
  const rows = AGENT_ROWS.map(([key, words, none]) => {
    const value = known.env === null || known.unread.includes(key) ? null : known.env[key] ?? none;
    const text = value === null ? html`<span class="muted">not known</span>` : key === "PI_DISPATCH_AGENT_WRITES" ? (value === "1" ? "on" : "off") : value === none ? none : key === "PI_DISPATCH_RUN_ROOTS" ? html`${value.split(":").filter((p) => p !== "").map((p) => html`<span class="code">${p}</span> `)}` : value;
    return [html`<span class="wt__t">${words}</span>`, text, ...(canAct(view) ? [html`<a class="btn btn--sm btn--ghost" href="${hrefOf("settings-defaults", { change: key })}#p-wdfc-xchange">Change</a>`] : [])];
  });
  return wfCard({ title: "What agent tokens may do", body: html`${tableOf("What agent tokens may do", ["Setting", "Now", ...(canAct(view) ? [{ name: "Change" }] : [])], rows, { stack: true })}${note("On this console's machine, changed by a person alone, never by an agent token. A person's own tasks with no forge start in these folders too.")}` });
}

/** `p-dev-all`: sign everyone out, an operator's, behind a preview. Nothing for anyone else. */
export function devicesEndAll(view) {
  if (!operator(view)) return html``;
  return wfCard({ title: "Sign everyone out", body: html`<p>${ui.withCode(DEVICES_WORDS.allBody)}</p>${ui.actForm({ action: "sessions-end-all", label: "Sign everyone out", kind: ["sm", "danger"], icon: "logout" })}` });
}

const INVITE_TITLE = "Invite someone to look along";
/** Who was invited and has not come in yet, an operator's to read. */
const invitedOf = (view) => (view.role === "operator" && Array.isArray(view.data?.people?.invited) ? view.data.people.invited : []);

/**
 * `p-dev-invite` (issue #1293, table C: "a viewer invitation made on Access"): invite a viewer, an operator's, moved here
 * from Set up. A one-use link good for a day (issue #1734) that grants a viewer session (`setup-viewer-add`, under the host setup
 * grant, which writes the tokens file through the setup lock); the token command folds below it, and is all a console
 * without the grant, or a read-only one, offers, with the reason.
 */
export function devicesInvite(view) {
  if (view.role !== "operator") return html``;
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.token]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.token)) });
  if (view.readOnly) return wfCard({ title: INVITE_TITLE, body: html`<p>This console is read-only, so it invites no one.</p>${fold}` });
  if (view.data?.setupGranted !== true) return wfCard({ title: INVITE_TITLE, body: html`<p>This console has no host setup grant, so a viewer's token is made on the host.</p>${fold}` });
  const waits = invitedOf(view).map((i) => ({
    mark: ui.icon("clock", { size: "sm" }), title: `${i.name} was invited`, small: html`${i.by === null ? null : i.by === view.name ? "by you, " : `by ${i.by}, `}not opened yet. The link works until ${clockHtml(i.expiresAt, view.data?.now)}`,
    button: ui.actForm({ action: "setup-viewer-withdraw", hidden: [["name", i.name]], label: html`Take it back<span class="sr"> the invitation of ${i.name}</span>`, kind: ["sm"] }),
  }));
  return wfCard({ title: INVITE_TITLE, body: html`${waits.length === 0 ? null : ui.lineList(waits, { say: true })}<div data-setup-private="viewer">${actForm("setup-viewer-add", { label: "Make the link", icon: "eye", fields: field("name", "Name", { required: true, max: 32 }) })}</div><p>${DEVICES_WORDS.invite}</p>${note(DEVICES_WORDS.inviteLink)}${fold}` });
}

// ---- the page itself (issue #1722, the WorkAccessCalm card) ---------------------------------------------------------------

const PEOPLE_LINES = 12;
/** A role in words, as a line says it. */
const ROLE_SAYS = Object.freeze({ operator: "changes things", viewer: "looks along", agent: "an agent" });
export const ACCESS_WORDS = Object.freeze({
  never: "not seen lately",
  unseen: "when they were last here is not known",
  unknown: "not known to this release, so it signs in nowhere here",
  onlyPerson: "Only a person changes these.",
  viewer: "Who else can get in is for a person who changes things to see.",
  none: "Nobody has a token yet.",
});
const initials = (name) => name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toLowerCase() || "?";

/** When each person was last here: this one now, else the newest of a line of theirs in the audit log and a remembered browser's last use. */
function lastSeen(view, name) {
  const seen = view.data?.peopleSeen?.[name] ?? null;
  const browsers = (data(view)?.devices ?? []).filter((d) => d.name === name && d.ended === undefined).map((d) => Date.parse(d.lastUsedAt)).filter(Number.isFinite);
  const at = Math.max(...browsers, ...(Number.isFinite(seen?.at) ? [seen.at] : []), Number.NEGATIVE_INFINITY);
  return { at: Number.isFinite(at) ? at : null, changes: seen?.changes ?? 0, changedAt: seen?.changedAt ?? null };
}
function lastWords(view, p) {
  if (!p.known) return ACCESS_WORDS.unknown;
  if (p.name === view.name) return "you, now";
  const invited = invitedOf(view).find((i) => i.name === p.name);
  if (invited !== undefined) return html`invited, not opened yet. The link works until ${clockHtml(invited.expiresAt, view.data?.now)}`;
  const seen = lastSeen(view, p.name);
  if (p.role === "agent" && seen.changes > 0) return html`${view.data?.peopleSeenWhole === false ? `${seen.changes} changes or more` : plural(seen.changes, "change")} today, the last at ${clockHtml(seen.changedAt)}`;
  return seen.at === null ? (view.data?.peopleSeen ? ACCESS_WORDS.never : ACCESS_WORDS.unseen) : timeHtml(seen.at, view.data?.now);
}

/** `p-wacs-who`: people and agents, what each is in words, and when they were last here. A token is made, renewed and ended on the machine, so its buttons open how. */
export function accessWho(view) {
  if (view.role !== "operator") return wfCard({ title: "Who can get in", body: note(ACCESS_WORDS.viewer) });
  const read = view.data?.people ?? null;
  const add = ui.btn({ href: "#p-wacs-xwho", label: "Add a token", icon: "plus", kind: ["sm", "ghost"] });
  if (read === null || typeof read.problem === "string") return wfCard({ title: "Who can get in", end: add, body: note(read === null ? "Who has access could not be read. Reload to try again." : `${read.problem}.`) });
  const acts = (p) => {
    if (p.name === view.name || !p.known) return null;
    const of = (label) => html`${label}<span class="sr"> the token of ${p.name}</span>`;
    // A viewer's access is ended here, behind its preview (issue #1734): that only ever takes away. An operator's or an agent's token is the host's to end.
    const revoke = p.role === "viewer" && view.data?.setupGranted === true && !view.readOnly
      ? ui.actForm({ action: "setup-viewer-revoke", hidden: [["name", p.name]], label: of("Revoke"), icon: "cancel", kind: ["sm", "ghost"] })
      : ui.btn({ href: "#p-wacs-xwho", label: of("Revoke"), icon: "cancel", kind: ["sm", "ghost"] });
    return html`${p.role === "viewer" ? null : ui.btn({ href: "#p-wacs-xwho", label: of("Rotate"), icon: "rerun", kind: ["sm", "ghost"] })}${revoke}`;
  };
  const line = (p) => html`<li><span class="ac-i" aria-hidden="true">${p.role === "agent" ? ui.icon("bolt", { size: "sm" }) : initials(p.name)}</span><span><b>${p.name}</b><small>${lastWords(view, p)}</small></span><span class="ac-r">${ROLE_SAYS[p.role] ?? p.role}</span><span class="ac-b">${acts(p)}</span></li>`;
  const order = [...read.people].sort((a, b) => Number(b.name === view.name) - Number(a.name === view.name));
  const more = order.length - PEOPLE_LINES;
  return wfCard({
    title: "Who can get in",
    end: html`${ui.btn({ href: "#p-dev-invite", label: "Invite someone", icon: "eye", kind: ["sm"] })}${add}`,
    body: html`${order.length === 0 ? note(ACCESS_WORDS.none) : html`<ul class="ac">${order.slice(0, PEOPLE_LINES).map(line)}</ul>`}${more > 0 ? html`<a class="cl-more" href="#p-wacs-xwho">${more} more, in the table</a>` : null}`,
  });
}

/** What each role may do: true for yes, false for no, or the words of its limit. An agent's start and change follow the settings above. */
export function accessRows(view) {
  const known = knownSettings({ ...view, query: {} });
  const of = (key) => (known.env === null || known.unread.includes(key) ? undefined : known.env[key] ?? null);
  const roots = of("PI_DISPATCH_RUN_ROOTS"), hour = of("PI_DISPATCH_RUN_PER_HOUR");
  const grants = agentsOf(view).map((p) => p.grant).filter((g) => g && g.ended !== true);
  const starts = roots === undefined || hour === undefined ? "not known" : !roots || !hour || hour === "0" ? false : `${hour} an hour`;
  return [
    ["See where work is", true, true, true],
    // Issue #1736: of the requests alone, and only where a person let one. An approval is never a session's.
    ["Read titles and text", true, false, grants.length > 0 ? "requests you let it" : false],
    ["Answer and approve", true, false, grants.some((g) => ["answer", "report"].some((act) => g.actions?.includes(act))) ? "answers you let it" : false],
    ["Start a task", true, false, starts],
    ["Change a setting", true, false, "you confirm"],
  ];
}

const NAMED = 2;
/** `p-wacs-may`: what each may do, as ticks under the names of the people and agents who have a token here, not of roles. */
export function accessMay(view) {
  const people = Array.isArray(view.data?.people?.people) ? view.data.people.people.filter((p) => p.known) : [];
  const namesOf = (role) => {
    const mine = people.filter((p) => p.role === role).map((p) => p.name);
    const you = view.role === role;
    const others = mine.filter((n) => n !== view.name);
    const shown = [...(you ? ["You"] : []), ...others];
    if (shown.length === 0) return role === "operator" ? "Who changes things" : role === "viewer" ? "Who looks along" : "An agent";
    const rest = shown.length - NAMED;
    return rest > 0 ? `${shown.slice(0, NAMED).join(", ")} and ${rest} more` : shown.join(" and ");
  };
  const cell = (v) => (v === true ? html`<i class="acm-y" role="img" aria-label="Yes">${ui.icon("done", { size: "sm" })}</i>` : v === false ? html`<i class="acm-n" role="img" aria-label="No"></i>` : html`<small>${v}</small>`);
  return wfCard({ title: "What each may do", body: html`<table class="acm"><thead><tr><td></td>${["operator", "viewer", "agent"].map((r) => html`<th scope="col">${namesOf(r)}</th>`)}</tr></thead><tbody>${accessRows(view).map(([what, ...cells]) => html`<tr><th scope="row">${what}</th>${cells.map((c) => html`<td>${cell(c)}</td>`)}</tr>`)}</tbody></table>` });
}

/** `p-wacs-agents`: the three limits a person sets for agents, a line each. */
export function accessAgents(view) {
  if (view.role !== "operator") return html``;
  const known = knownSettings({ ...view, query: {} });
  const row = (key, name, words) => {
    const unread = known.env === null || known.unread.includes(key);
    const value = unread ? null : known.env[key] ?? null;
    return { name, value: unread ? null : words(value), own: value !== null && value !== "", href: canAct(view) ? `${hrefOf("settings-defaults", { change: key })}#p-wdfc-xchange` : "#p-wacs-xag" };
  };
  return wfCard({ title: "Limits for agents", body: html`${settingLines([
    row("PI_DISPATCH_RUN_ROOTS", "Folders it may work in", (v) => { const n = (v ?? "").split(":").filter((p) => p !== "").length; return n === 0 ? "none" : String(n); }),
    row("PI_DISPATCH_RUN_PER_HOUR", "Tasks an hour", (v) => v ?? AGENT_HOURLY),
    row("PI_DISPATCH_AGENT_WRITES", "Changes with nobody there", (v) => (v === "1" ? "on" : "off")),
  ], { label: "Limits for agents" })}<p class="wf-sys__l">${ACCESS_WORDS.onlyPerson} <a class="link" href="#p-wacs-xag">Each folder by its name</a></p>` });
}

// ---- issue #1736: a session that handles a person's requests

const agentsKnown = (view) => (view.role === "operator" && Array.isArray(view.data?.people?.people) ? view.data.people.people.filter((p) => p.known && p.role === "agent") : []);
/** Each of them, those with a grant first: this is the one place that has their Stop, and their form. */
const agentsOf = (view) => {
  const all = agentsKnown(view), held = all.filter((p) => (p.grant ?? null) !== null);
  return [...held, ...all.filter((p) => !held.includes(p))];
};
const namesOf = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
export const GRANT_WORDS = Object.freeze({
  title: "Handling requests for you",
  unread: "Its grant opens nothing: this release can't read it, or who gave it has a new token",
  words: "It must quote what you said each time. pi-dispatch can't check that you said it.",
  reads: "It reads these requests in full. Their words may come from an issue or a page.",
  machine: "A session under your own account on the console's machine can open the tokens file itself. This grant limits its token, not that account.",
});
function grantLine(view, p) {
  const g = p.grant ?? null;
  if (g === null) return "may not read or change a request";
  if (g === false) return GRANT_WORDS.unread;
  const projects = g.projects.length > 3 ? plural(g.projects.length, "project") : namesOf(g.projects);
  return g.ended ? html`its grant for ${projects} ended on ${grantDay(g.until)}` : html`may ${grantBrief(g)} of ${projects} until ${grantDay(g.until)}, by ${g.by === view.name ? "you" : g.by}${usedTodayWords(view, p.name, g)}`;
}
/** `p-wacs-req`: which session may handle requests for a person, until when, and its stop. */
export function accessRequests(view) {
  const agents = agentsOf(view);
  if (agents.length === 0) return html``;
  const of = (label, p) => html`${label}<span class="sr"> ${p.name}</span>`;
  return wfCard({ title: GRANT_WORDS.title, body: html`${ui.lineList(agents.map((p) => ({
    mark: ui.icon("bolt", { size: "sm" }), title: p.name, small: grantLine(view, p),
    button: view.readOnly ? null : (p.grant ?? null) !== null && p.grant.ended !== true ? ui.actForm({ action: "agent-grant-stop", hidden: [["name", p.name]], label: of("Stop", p), icon: "cancel", kind: ["sm"] }) : ui.btn({ href: "#p-wacs-xreq", label: of("Let it", p), kind: ["sm"] }),
  })), { say: true })}<a class="cl-more" href="#p-wacs-xreq">What a session may do for you</a>` });
}
/** `p-wacs-xreq`: the grant of each agent, as a form with what it holds now ticked. */
export function accessGrant(view) {
  const agents = agentsOf(view);
  if (agents.length === 0) return html``;
  const projects = view.data?.people?.projects ?? null;
  const tick = (name, value, words, on, list = true) => html`<label class="wf-check"><input type="checkbox" name="${name}"${list ? html` value="${value}" data-in-list="${name}"` : null}${on ? html` checked` : null}> ${words}</label>`;
  const form = (p) => {
    const g = p.grant ? p.grant : null;
    return actForm("agent-grant-set", { hidden: [["name", p.name]], label: g === null ? "Let it" : "Change it", fields: html`
      <fieldset class="field"><legend class="field__label">It reads the requests of</legend>${projects.map((id) => tick("projects", id, id, g?.projects.includes(id) === true))}<p class="field__err" data-field-error="projects" hidden></p></fieldset>
      <fieldset class="field"><legend class="field__label">And it may</legend>${REQUEST_ACTS.map((a) => tick("acts", a, REQUEST_ACT_WORDS[a], g?.actions.includes(a) === true))}${tick("ownerDecisions", null, "also for an owner's decision", g?.ownerDecisions === true, false)}${tick("acts", "propose", "propose goals, which you confirm on Goals", g?.actions.includes("propose") === true)}<p class="field__err" data-field-error="acts" hidden></p></fieldset>
      ${field("answersADay", "Answers and reports a day, at most", { type: "int", value: String(g?.answersADay ?? GRANT_ANSWERS_DEFAULT) })}
      ${field("usdADay", "Dollars a day for the runs they start, at most", { value: String(g?.usdADay ?? GRANT_USD_DEFAULT), hint: "A run on a subscription counts as an answer alone. A paid run with no maximum stays yours. A review or a next task that such a run starts has its own limit and is not counted here." })}
      ${field("days", "It ends after", { type: "int", value: String(GRANT_DAYS_DEFAULT), options: [["7", "7 days"], ["30", "30 days"], ["90", "90 days"]].map(([value, label]) => ({ value, label })) })}` });
  };
  const body = view.readOnly ? note("This console is read-only, so nothing is given or stopped here.")
    : projects === null ? note("The projects could not be read. Reload to try again.")
      : projects.length === 0 ? note("There is no project yet, and a grant names the projects it is for.")
        : agents.length === 1 ? html`<h3 class="wf-h3">${agents[0].name}</h3>${form(agents[0])}` : agents.map((p) => editor(p.name, form(p)));
  return wfCard({ title: "What a session may do for you", body: html`${body}${note(GRANT_WORDS.reads)}${note(GRANT_WORDS.words)}${note(GRANT_WORDS.machine)}` });
}

/** `p-wacs-rest`: the ways on, each with its value now. */
export function accessRest(view) {
  const v = data(view);
  const live = !v || v.problem ? null : (view.role === "operator" ? v.devices : v.devices.filter((d) => d.name === view.name)).filter((d) => d.ended === undefined).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "eye", title: view.role === "operator" ? "Browsers that stay signed in" : "Your browsers that stay signed in", small: live === null ? "could not be read" : live === 0 ? "none" : String(live), href: "#p-wacs-xbr" },
    { icon: "shield", title: "This browser", small: typeof view.remembered === "string" ? "stays signed in" : "signs out by itself", href: "#p-dev-this" },
    operator(view) ? { icon: "logout", title: "Sign everyone out", small: "it says who first", href: "#p-dev-all" } : null,
    view.role === "operator" ? { icon: "info", title: "What each role sees", small: "and how a token is made", href: "#p-wacs-xwho" } : null,
  ]) });
}
