/**
 * Settings > Access, Remembered browsers (the WorkSignIn card) (issue #849, `REQ-OPERATOR-CONSOLE-SCREENS`): this browser, every remembered browser, and signing everyone out. Drawn on demand,
 * never live: what it lists changes only when someone remembers, signs out or removes a browser, and a live panel would carry one person's list to
 * another's tab. A viewer sees their own browsers and changes nothing here (signing out forgets a browser); every button is an operator's, behind a preview.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { actForm, field } from "./config-ui.mjs";
import { DEFAULT_CONSOLE_COMMANDS } from "../access-words.mjs";
import { hrefOf } from "../addresses.mjs";
import { canAct, plural } from "./common.mjs";
import { note, tableOf } from "./fleet-parts.mjs";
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
  invite: "A one-use link, good for 60 seconds, signs someone in to watch: a viewer session, never a token they keep. The other person needs a route or their own tunnel to this console.",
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

/** `p-dev-list`: every live remembered browser (a viewer's own alone), with Remove for an operator. */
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

/** `p-wse-access` (#1362): everyone who has a token here, by name and role, an operator's to read. A token is made and ended on the host. */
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
  return wfCard({ title: "Access", body: html`${rows.length === 0 ? note("Nobody has a token yet.") : tableOf("Access", ["Who", "Role", "Since", "Remembered browsers"], rows)}<ul class="wf-next">${Object.entries(ROLE_WORDS).map(([role, words]) => html`<li><span><b>${role}</b><small>${words}</small></span></li>`)}</ul>${note("A token is made, renewed and ended on the machine itself, where it is shown once. Ending one signs out its browsers at once.")}${commands}` });
}

const AGENT_ROWS = Object.freeze([
  ["PI_DISPATCH_RUN_ROOTS", "Folders an agent may start a run in", "none"],
  ["PI_DISPATCH_RUN_PER_HOUR", "Runs an agent may start an hour", "none"],
  ["PI_DISPATCH_AGENT_WRITES", "Changes by a pi session with nobody at it", "off"],
]);
/** `p-wse-agents` (#1362): the three limits a person sets on what an agent token and pi's own tools may do. No agent changes one. */
export function agentLimits(view) {
  if (view.role !== "operator") return html``;
  const known = knownSettings({ ...view, query: {} });
  const rows = AGENT_ROWS.map(([key, words, none]) => {
    const value = known.env === null || known.unread.includes(key) ? null : known.env[key] ?? none;
    const text = value === null ? html`<span class="muted">not known</span>` : key === "PI_DISPATCH_AGENT_WRITES" ? (value === "1" ? "on" : "off") : value === none ? none : key === "PI_DISPATCH_RUN_ROOTS" ? html`${value.split(":").filter((p) => p !== "").map((p) => html`<span class="code">${p}</span> `)}` : value;
    return [html`<span class="wt__t">${words}</span>`, text, ...(canAct(view) ? [html`<a class="btn btn--sm btn--ghost" href="${hrefOf("config", { change: key })}#p-wse2-change">Change</a>`] : [])];
  });
  return wfCard({ title: "What agent tokens may do", body: html`${tableOf("What agent tokens may do", ["Setting", "Now", ...(canAct(view) ? [{ name: "Change" }] : [])], rows)}${note("On this console's machine. Only a person changes these, with a preview; no agent token can. A folder more or a higher number shows as a widening on a line of its own. A folder here is also where a person's own tasks with no forge may start.")}` });
}

/** `p-dev-all`: sign everyone out, an operator's, behind a preview. Nothing for anyone else. */
export function devicesEndAll(view) {
  if (!operator(view)) return html``;
  return wfCard({ title: "Sign everyone out", body: html`<p>${ui.withCode(DEVICES_WORDS.allBody)}</p>${ui.actForm({ action: "sessions-end-all", label: "Sign everyone out", kind: ["sm", "danger"], icon: "logout" })}` });
}

/**
 * `p-dev-invite` (issue #1293, table C: "a viewer invitation made on Access"): invite a viewer, an operator's, moved here
 * from Set up. A one-use link good for 60 seconds that grants a viewer session (`setup-viewer-add`, under the host setup
 * grant, which writes the tokens file through the setup lock); the token command folds below it, and is all a console
 * without the grant, or a read-only one, offers, with the reason.
 */
export function devicesInvite(view) {
  if (view.role !== "operator") return html``;
  const fold = ui.fallback([[...FIRST_RUN_COMMANDS.token]], { host: stepSentenceText(firstRunCommandHint(FIRST_RUN_COMMANDS.token)) });
  if (view.readOnly) return wfCard({ title: "Invite a viewer", body: html`<p>This console is read-only, so it invites no one.</p>${fold}` });
  if (view.data?.setupGranted !== true) return wfCard({ title: "Invite a viewer", body: html`<p>This console has no host setup grant, so a viewer's token is made on the host.</p>${fold}` });
  return wfCard({ title: "Invite a viewer", body: html`<p>${DEVICES_WORDS.invite}</p><div data-setup-private="viewer">${actForm("setup-viewer-add", { label: "Preview inviting a viewer", fields: field("name", "Viewer name", { required: true, max: 32 }) })}</div>${fold}` });
}
