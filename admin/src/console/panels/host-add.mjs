/**
 * Add a machine (issue #1361, the WorkHostAdd card), an operator's page: where the new machine reaches Valkey, the one step typed on it,
 * its first beat, and how it compares with the others once it is here.
 *
 * NO PASSWORD ON THE PAGE. The step says which line of which file holds it and never the value, so a page left open gives nothing away.
 * Valkey's address changes only on Valkey's own machine, by a console that may set that machine up (`valkey-listen`), and by no request.
 *
 * WHAT CANNOT BE SEEN FROM HERE IS SAID. A worker that Valkey refuses, or that cannot reach it, writes nothing that this console reads: the
 * page says how to tell on the machine itself, and never that it knows which it is.
 */
import { hostQueueName } from "@edgehero/pi-dispatch/queue";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { VALKEY_FINISHED_WORDS } from "../valkey-words.mjs";
import { wfCard } from "./automation-page.mjs";
import { HOSTS_UNREAD_TEXT, beatAgeOf, changesOffered, deploymentUnread, hostsAsLastRead, hostsUnread, registryReadInPart, rowLastSeen, timeHtml, unreadHostsMore, unreadHostsOf } from "./common.mjs";
import { copyActs, copyTargetsOf } from "./elsewhere-parts.mjs";
import { acts, doctorOf, hostHref, list, note, operatorOf, tableOf } from "./fleet-parts.mjs";
import { said, says, settingsHref } from "./machine-parts.mjs";

const valkeyOf = (view) => view.data?.valkeyAt ?? { unread: true };
/** The name the person gave the new machine, or null while they gave none. */
export const newNameOf = (view) => (typeof view.query?.name === "string" ? view.query.name : null);
const rowsOf = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => typeof h?.name === "string");
const rowOf = (view) => rowsOf(view).find((h) => h.name === newNameOf(view)) ?? null;
/** The address and port another machine reaches Valkey at, or null where it listens on its own machine alone or that is not known. */
export function valkeyAddress(view) {
  const v = valkeyOf(view);
  if (v.unread) return null;
  const host = v.local ? (Object.hasOwn(VALKEY_FINISHED_WORDS, v.finished ?? "") ? null : v.listen) : v.host;
  return host === null ? null : `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${v.port}`;
}

// ---- 1. Valkey ------------------------------------------------------------------------------------------------------------------

/** What the new machine's `.env` says: the address with the scheme, the user name and the database this console's own has, and no password. */
const valkeyUrl = (v, address) => `${v.scheme}://${v.user === null ? "" : `${v.user}@`}${address}${v.db === null ? "" : `/${v.db}`}`;
const trustOf = (v) => html`<b>Whoever holds the address with its password can do anything in this fleet.</b> ${v.encrypted ? "What goes over the network to it is encrypted." : "Nothing on the way is encrypted, so use a network you trust."}`;
export function addValkey(view) {
  const v = valkeyOf(view);
  const title = "1. Let the new machine reach Valkey";
  if (v.unread) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>Where Valkey listens could not be read</b> from this deployment's .env.`) });
  const address = valkeyAddress(view);
  const trust = says("attention", ui.mark("fix"), trustOf(v));
  if (!v.local) return wfCard({ title, body: html`${says(null, ui.mark("ready"), html`<b>It is on the network already.</b> The machines here reach it at ${html`<span class="code">${address}</span>`}.`)}${note("Let the new machine through its firewall, where it has one.")}${trust}` });
  const own = v.self === null ? null : v.self;
  const closed = Object.hasOwn(VALKEY_FINISHED_WORDS, v.finished ?? "") ? VALKEY_FINISHED_WORDS[v.finished] : null;
  if (address !== null) return wfCard({ title, body: html`${says(null, ui.mark("ready"), html`<b>It listens on ${html`<span class="code">${address}</span>`}</b> besides this machine itself.`)}${v.hostSetup && own !== null ? acts([html`<a class="link" href="${settingsHref(own)}#p-whsc-f10">Change the address</a>`]) : null}${trust}` });
  const form = changesOffered(view) && v.hostSetup ? ui.actForm({
    action: "valkey-listen", label: "Preview the address", kind: ["sm", "primary"], icon: "eye",
    fields: ui.field({ label: "Also listen on", id: "wha-listen", hint: "An address of this machine on a private network, one that stays.", control: ui.input({ id: "wha-listen", name: "address", value: v.listen ?? "", maxlength: 64, needed: true, autocomplete: "off", spellcheck: false }) }),
  }) : null;
  const how = form !== null ? null : view.readOnly ? note("This console is read-only, so it does not change the address.")
    : v.hostSetup && deploymentUnread(view) ? note("The deployment could not be read, so the address is not changed from here. Reload to try again.")
    : html`${note("This console was not started to set its machine up, so it does not change the address. Install it with that right, then come back.")}${ui.cmd(["npx", "pi-dispatch", "service", "install", "--console", "--host-setup"], { host: "On the machine Valkey runs on, in its deployment folder." })}`;
  return wfCard({ title, body: html`${closed === null ? null : says("attention", ui.mark("fix"), closed)}${note("Valkey listens on this machine alone. The new one needs an address it can reach.")}${form}${how}${trust}` });
}

// ---- 2. the step on the machine ------------------------------------------------------------------------------------------------

/**
 * Three readers take that file: Node, the shell on a Mac and systemd. Between single quotes each takes every sign as it is but the quote
 * itself; bare, Node ends a value at #; between double quotes the shell changes $, ` and a backslash (`fleet-changes.test.mjs` reads them).
 */
const PASSWORD_QUOTES = Object.freeze(["Write it between the quotes: there every sign arrives as it is, but a single quote.", "One that has a single quote in it goes between double quotes instead, and then it may not have $, `, \" or \\ in it."]);
/** The folder the step makes, and the package's own settings a server needs none of. */
const FOLDER = "pi-dispatch";
/** A command typed in its folder: it reads Valkey's address and password from the .env there (docs/secrets.md). */
const THERE = Object.freeze(["npx", "pi-dispatch"]);
export function installLines(version) {
  return [["umask", "022"], ["mkdir", FOLDER], ["cd", FOLDER], ["npm", "init", "-y"], ["npm", "install", "--save-exact", `@edgehero/pi-dispatch@${version}`, "--omit=dev", "--omit=optional", "--ignore-scripts", "--no-audit", "--no-fund"], ["npx", "pi-dispatch", "init"]];
}
export function addInstall(view) {
  const name = newNameOf(view);
  const title = "2. On the new machine";
  const v = valkeyOf(view);
  const pick = html`<form method="get" action="${hrefOf("host-add")}">${ui.field({ label: "Its name", id: "wha-name", hint: "A name no other machine has: letters, digits, dots, dashes and underscores.", control: ui.input({ id: "wha-name", name: "name", value: name ?? "", maxlength: 64, required: true, autocomplete: "off", spellcheck: false }) })}${acts([ui.btn({ kind: [name === null ? "primary" : "ghost", "sm"], label: name === null ? "Show its step" : "Change the name", type: "submit" })])}</form>`;
  if (name === null) return wfCard({ title, body: html`${pick}${note("Its step is typed there, because pi-dispatch is not on it yet.")}` });
  if (rowOf(view) !== null) return wfCard({ title, body: html`${pick}${says(null, ui.mark("ready"), html`<b>${name} is in the fleet.</b> For another machine, give another name.`)}` });
  const address = valkeyAddress(view);
  const version = view.data?.consoleVersion;
  if (address === null) return wfCard({ title, body: html`${pick}${note("Its step holds Valkey's address, so do step 1 first.")}` });
  if (typeof version !== "string") return wfCard({ title, body: html`${pick}${note("Which release this console runs is not known, so the step cannot name one.")}` });
  const env = [`PI_WORKER_NAME=${name}`, `VALKEY_URL=${valkeyUrl(v, address)}`, "VALKEY_PASSWORD=''"];
  const where = v.local && v.self !== null ? `on ${v.self}` : "on a machine that is in the fleet";
  return wfCard({
    title,
    body: html`${pick}${note("It needs Docker or Podman, and Node.js 22.19 or newer. First, in its terminal:")}${ui.cmd(installLines(version))}${note("Then set these three lines in the .env of that folder, in place of what stands there:")}<pre class="as-pre">${env.map((l, i) => (i === 0 ? l : html`\n${l}`))}</pre>${note(v.inUrl ? html`<b>The password is not shown here.</b> It stands in VALKEY_URL, right before the @, in the .env of the deployment folder ${where}.` : html`<b>The password is not shown here.</b> It is the line VALKEY_PASSWORD in the .env of the deployment folder ${where}.`)}${v.inUrl ? note("There a sign may be written as % and two characters. In VALKEY_PASSWORD, write the sign itself.") : null}${PASSWORD_QUOTES.map((line) => note(line))}${note("Last, in the same folder:")}${ui.cmd([...THERE, "up"])}${ui.cmd(["npx", "pi-dispatch", "service", "install"])}${note("Its logs, jobs and sandboxes stay on the machine itself. One worker for each container engine. It needs its own key for a model.")}`,
  });
}

// ---- 3. its first beat ---------------------------------------------------------------------------------------------------------

export function addWait(view) {
  const s = view.data?.snapshot;
  const name = newNameOf(view);
  const title = "3. Its first beat";
  if (name === null) return wfCard({ title, body: note("Give its name in step 2, and this page waits for it.") });
  const h = rowOf(view);
  if (h !== null && !rowLastSeen(s, h)) {
    const beat = beatAgeOf(h);
    const routes = h.routes !== "false" && h.routes !== false;
    return wfCard({ title, body: html`<ul class="wf-next">${said(ui.mark("ready"), `${name} joined`, [beat === null ? "it reports" : html`its last beat came ${timeHtml(view.now - beat, view.now)}`, routes ? `its own queue is ${hostQueueName(name)}` : "it has no name of its own in its .env, so no job is sent to it by name or by label"])}</ul>${acts([ui.btn({ kind: ["sm"], label: "Open it", href: hostHref(name) }), html`<a class="link" href="${settingsHref(name)}">Its labels and settings</a>`])}` });
  }
  if (!s || hostsUnread(s) || hostsAsLastRead(s) || registryReadInPart(s)) return wfCard({ title, body: says("attention", ui.mark("fix"), html`<b>Whether it is here is not known.</b> ${s && !hostsUnread(s) ? "Not every machine's row could be read just now." : HOSTS_UNREAD_TEXT}`) });
  return wfCard({
    title,
    body: html`<ul class="wf-next">${said(ui.icon("clock", { size: "sm" }), "Not seen yet", ["this page looks again every few seconds"])}</ul>${note("A worker that cannot get in leaves no trace here. On the machine itself, this says what is wrong:")}${ui.cmd([...THERE, "doctor"])}<ul class="wf-next">${said(null, "Valkey answers, and requires a password, or refuses the one it sends", ["VALKEY_PASSWORD in its .env is missing, or is not Valkey's"])}${said(null, "Valkey reachable, with a cross", ["the address is wrong, or a firewall stands between"])}${said(null, "Nothing wrong there", [`its name in .env may not be ${name}. The machines here are ${rowsOf(view).map((r) => r.name).join(", ") || "none yet"}`])}</ul>`,
  });
}

// ---- 4. beside the others ------------------------------------------------------------------------------------------------------

const said_ = (value) => (typeof value === "string" && value !== "" ? value : null);
/** Whether another machine's row than `h` may be missing or old: then only the rows that were read were compared. A read in part that names `h` alone read every other. */
function othersInPart(view, h) {
  const s = view.data?.snapshot;
  if (!s || hostsUnread(s) || hostsAsLastRead(s)) return true;
  if (!registryReadInPart(s)) return false;
  const unread = unreadHostsOf(s);
  return unread.length === 0 || unreadHostsMore(s) > 0 || unread.some((u) => u.name !== h.name);
}
/** One field of the new machine beside the others': `[mark, theirs]`. */
function beside(view, h, key, { why = null } = {}) {
  const others = rowsOf(view).filter((x) => x.name !== h.name);
  const mine = said_(h[key]);
  const theirs = [...new Set(others.map((x) => said_(x[key])))];
  const part = othersInPart(view, h);
  if (others.length === 0) return [ui.mark(), part ? "the others were not read" : "no other machine"];
  if (mine === null || theirs.includes(null)) return [ui.mark(), "not known for every machine"];
  if (theirs.length === 1 && theirs[0] === mine) return part ? [ui.mark(), "the same where it was read"] : [ui.mark("ready"), "the same"];
  return [ui.mark("fix"), theirs.includes(mine) ? "not the same everywhere" : "differs", why];
}
export function addChecks(view) {
  const h = rowOf(view);
  const title = "4. After it joins";
  if (h === null) return wfCard({ title, body: note("Its release, image, clock, triggers file, projects, keys and dollar caps stand here beside the others' once it reports.") });
  const s = view.data?.snapshot;
  const whys = new Set();
  const row = (words, value, [mark, theirs, why = null]) => { if (why !== null) whys.add(why); return [mark, html`<b>${words}</b>`, value, theirs]; };
  const print = (key) => (said_(h[key]) === null ? "not published" : h[key] === "none" ? "none" : html`<span class="code">${h[key].slice(0, 8)}</span>`);
  const image = said_(h.imageDigest) === null ? said_(h.image) ?? "not published" : html`${(h.image ?? "").split("/").at(-1)} <span class="code">${h.imageDigest.replace(/^sha256:/, "").slice(0, 12)}</span>`;
  const keys = h.credProviders;
  const elsewhere = [...new Set(rowsOf(view).filter((x) => x.name !== h.name).flatMap((x) => list(x.credProviders)))].filter((p) => !list(keys).includes(p)).sort();
  const rows = [
    row("pi-dispatch", said_(h.version) ?? "not published", beside(view, h, "version")),
    row("Job image", image, beside(view, h, "imageDigest")),
    row("Clock", said_(h.tz) ?? "not published", beside(view, h, "tz", { why: "No schedule is added or changed while the clock or the triggers file differs." })),
    row("Triggers file", print("fpCron"), beside(view, h, "fpCron", { why: "No schedule is added or changed while the clock or the triggers file differs." })),
    row("Projects", print("fpProjects"), beside(view, h, "fpProjects")),
    row("Dollar caps", print("fpUsd"), beside(view, h, "fpUsd", { why: "Each machine keeps its own dollar caps." })),
    row("Model keys", keys === null || keys === undefined ? "not published" : keys.length === 0 ? "none" : keys.join(", "), keys === null || keys === undefined ? [ui.mark(), "not known"] : keys.length === 0 ? [ui.mark("fix"), "a job with a model is refused there"] : [ui.mark(), elsewhere.length === 0 ? (othersInPart(view, h) ? "not every machine was read" : "no other is on a machine") : `others also have ${elsewhere.join(", ")}`]),
  ];
  const doctor = doctorOf(s, h.name);
  const copy = copyTargetsOf(view);
  const mine = copy === null || copy.unknown || copy.minority ? copy : { ...copy, targets: copy.targets.filter((n) => n === h.name), clockOnly: copy.clockOnly.filter((n) => n === h.name) };
  const copies = mine === null || (!mine.unknown && !mine.minority && mine.targets.length + mine.clockOnly.length === 0) ? null : copyActs(view, mine);
  return wfCard({ title, body: html`${tableOf(title, [{ name: "Whether it is right" }, "What", h.name, "Others"], rows)}${[...whys].map((why) => note(why))}${copies}${operatorOf(view) ? note(doctor === null ? "Doctor has not run on it yet." : html`Doctor ran on it: <a class="link" href="${hostHref(h.name)}#p-whc-doctor">what it saw</a>.`) : null}` });
}
