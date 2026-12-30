/**
 * Settings > Integrations (issues #1323 and #1792, the WorkIntegrationsCalm card): which outside tools pi can use here and what each may do,
 * the ones to add, and one tool by its address, to add or to manage. And the MCP server of one's own that Connections takes (WorkConnectionsCalm).
 *
 * WHAT IS THERE is read from this console's own machine (`readOverlayMcpView`): each machine keeps its own list, and an add writes them
 * all. So a tool says "added here", never "on every machine", and its change says machine by machine what it finds.
 */
import { writeNameOf } from "@edgehero/pi-dispatch/integrations";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { integrationCatalogue } from "../integration-actions.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, settingHosts, triggerNameAt } from "./common.mjs";
import { acts, filesRead, list, note, operatorOf, tableOf } from "./fleet-parts.mjs";
import { fold, says } from "./machine-parts.mjs";

export const INTEGRATIONS_WORDS = Object.freeze({
  widens: "Every job on those machines may then reach its address: what may be reached is set per machine, not per automation.",
  unread: "Which tools are added here could not be read. Reload to try again.",
});

const may = (view) => canAct(view) && !deploymentUnread(view);
/** This console's machine's servers, or null where the list was not read. */
const serversOf = (view) => { const mcp = view.data?.connections?.mcp ?? null; return mcp === null || mcp.unreadable ? null : list(mcp.servers); };
const hostName = (server) => { try { return new URL(`https://${server.where}`).hostname; } catch { return null; } };

/** The positions of the automations that name one of a tool's two names; null where the triggers were not read, and for an agent, whose copy leaves an automation's servers out. */
export function usersAt(view, names) {
  const read = filesRead(view)?.triggers;
  // A file that is not there names no server, and that is its answer.
  if (view.role !== "agent" && (read?.missing || read?.unset)) return [];
  if (view.role === "agent" || !read || read.unreadable || !Array.isArray(read.triggers)) return null;
  return read.triggers.map((t, i) => ({ i: Number.isSafeInteger(t?.index) ? t.index : i, mcp: list(t?.mcp) })).filter(({ mcp }) => names.some((n) => mcp.includes(n))).map(({ i }) => i);
}
/** The positions of the automations that name any server at all, or null as above: what is said of them hangs on no list of servers. */
export function namesServer(view) {
  const known = usersAt(view, []);
  return known === null ? null : list(filesRead(view)?.triggers?.triggers).flatMap((t, i) => (list(t?.mcp).length > 0 ? [Number.isSafeInteger(t?.index) ? t.index : i] : []));
}
/** The same as links. */
export const usersOf = (view, names) => usersAt(view, names)?.map((i) => html`<a class="link" href="${hrefOf("trigger", { index: i })}">${triggerNameAt(view, i, `trigger ${i + 1}`)}</a>`) ?? null;
const joined = (parts) => html`${parts.map((p, i) => html`${i === 0 ? null : ", "}${p}`)}`;
const usedBy = (view, name) => { const users = usersOf(view, [name, writeNameOf(name)]); return users === null ? "Which automations use it is not known." : users.length === 0 ? "No automation uses it yet." : html`Used by ${joined(users)}.`; };

/** A tool's names that the worker refuses, each `{ name, problem, both, added }`: `both` where the two lists have it, `added` where the console's own does. */
const refusedOf = (view, name) => { const mcp = view.data?.connections?.mcp ?? null; return list(mcp?.refused).filter((n) => n === name || n === writeNameOf(name)).map((n) => { const row = list(mcp.problems).find((p) => p?.name === n), problem = row?.problem ?? null; return { name: n, problem, added: row?.added === true, both: typeof problem === "string" && problem.startsWith("it is in mcp.json and in the console") }; }); };
/**
 * What a tool is here: `refused` where the worker takes none of its names, or not the one that reads, `added` by the console, `own` where the machine's own
 * mcp.json has it, `apart` where each list has one of its two names, `none`, and null where the list was not read.
 */
export function integrationState(view, name) {
  const servers = serversOf(view);
  if (servers === null) return null;
  const found = servers.filter((s) => s.name === name || s.name === writeNameOf(name)), no = refusedOf(view, name);
  if (no.some((r) => r.name === name) || (no.length > 0 && found.length === 0)) return "refused";
  return found.length === 0 ? "none" : found.every((s) => s.added) ? "added" : found.some((s) => s.added) ? "apart" : "own";
}
/** Whether every name of it is switched off in the file that has it. */
const isOff = (view, name) => { const found = list(serversOf(view)).filter((s) => s.name === name || s.name === writeNameOf(name)); return found.length > 0 && found.every((s) => s.enabled === false); };

const ICONS = Object.freeze({ linear: "issue", jira: "audit", grafana: "beat", sonarqube: "shield", sentry: "attention" });
const iconOf = (name) => (Object.hasOwn(ICONS, name) ? ICONS[name] : "plug");
/** What it may do here, in a few words: `wrote` whether a name that writes is there too. */
const wrote = (view, name) => list(serversOf(view)).some((s) => s.name === writeNameOf(name));
const openHref = (name) => `${hrefOf("settings-integrations", { add: name })}#p-witc-one`;
/** How a tool that is here stands, in a few words: `{ mark, words }`, `mark` null where it works. */
export function integrationStands(view, name) {
  const state = integrationState(view, name), whose = operatorOf(view) ? "your" : "a person's";
  if (state === "refused") return { mark: ui.mark("fix"), words: refusedOf(view, name).some((r) => r.both) ? "in two lists, so jobs are refused it" : "refused as it is written" };
  const words = state === "own" ? `from ${whose} own file` : state === "apart" ? `one name added here, one from ${whose} own file` : wrote(view, name) ? "reads and writes" : "reads";
  // One that reads works on where only its second name is refused.
  if (refusedOf(view, name).length > 0) return { mark: ui.mark("fix"), words: `${isOff(view, name) ? "switched off, " : ""}${words}, and ${writeNameOf(name)} is refused` };
  return isOff(view, name) ? { mark: "info", words: `switched off, ${words}` } : { mark: null, words };
}
const known = (view) => integrationCatalogue().map((doc) => ({ doc, state: integrationState(view, doc.name) }));

/** `p-witc-on`: the tools this machine has, each with what it may do and who uses it. */
export function integrationsOn(view) {
  const title = "On";
  if (serversOf(view) === null) return wfCard({ title, body: says("attention", ui.mark("fix"), INTEGRATIONS_WORDS.unread) });
  const on = known(view).filter(({ state }) => state !== "none");
  if (on.length === 0) return wfCard({ title, body: note("No tool yet. pi works with the code and the forge alone.") });
  const row = ({ doc }) => {
    const users = usersAt(view, [doc.name, writeNameOf(doc.name)]);
    const named = users === null ? "who uses it is not known" : users.length === 0 ? "no automation uses it yet" : `for ${triggerNameAt(view, users[0], `trigger ${users[0] + 1}`)}${users.length > 1 ? ` and ${users.length - 1} more` : ""}`;
    const { mark, words } = integrationStands(view, doc.name);
    return { mark: mark ?? ui.wellMark("On"), title: doc.label, small: `${words}, ${named}`, button: ui.btn({ kind: ["sm"], label: html`Manage<span class="sr"> ${doc.label}</span>`, href: openHref(doc.name) }) };
  };
  return wfCard({ title, sub: String(on.length), body: ui.lineList(on.map(row), { say: true }) });
}

/** `p-witc-add`: the ones it does not have, with what each knows. */
export function integrationsAdd(view) {
  const off = known(view).filter(({ state }) => state === "none" || state === null);
  if (off.length === 0) return html``;
  const can = may(view) && serversOf(view) !== null;
  return wfCard({ title: can ? "Add one" : serversOf(view) === null ? "The tools there are" : "What there is to add", body: html`<ul class="nd-g nd-g--2">${off.map(({ doc }) => {
    const inner = html`<span class="nd-i">${ui.icon(iconOf(doc.name))}</span><b>${doc.label}</b><small>${doc.summary.replace(/\.$/, "")}</small><span class="nd-c">${doc.write ? "reads, and writes if you let it" : "reads"}</span>`;
    return html`<li><a href="${openHref(doc.name)}">${inner}</a>${can ? ui.btn({ kind: ["sm"], icon: "plus", label: html`Add<span class="sr"> ${doc.label}</span>`, href: openHref(doc.name) }) : null}</li>`;
  })}</ul>` });
}

/** `p-witc-rest`: the ways on. */
export function integrationsRest(view) {
  const egress = view.data?.connections?.egress ?? null;
  const hosts = Array.isArray(egress?.allowlist) ? egress.allowlist.length + (egress.more ?? 0) : null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "plug", title: "Another MCP server", small: "one of your own", href: `${hrefOf("connections-mcp")}#p-wmcc-add` },
    { icon: "globe", title: "What jobs may reach", small: egress?.on === false ? "every site" : hosts === null ? "a list for each machine" : `${hosts} ${hosts === 1 ? "site" : "sites"}`, href: hrefOf("network") },
    { icon: "key", title: "Which work uses which", small: "MCP servers", href: hrefOf("connections-mcp") },
  ]) });
}

const toolCount = (tools) => (tools === "all" ? "every tool the address offers" : `${tools.length} tools by name`);
/** The machines an add is asked of: every one that runs, or one of them. */
const hostField = (view, id) => { const hosts = settingHosts(view); return hosts.length < 2 ? null : ui.field({ label: "Machines", id, control: ui.select({ id, name: "host", options: [{ value: "", label: "Every machine that runs" }, ...hosts.map((name) => ({ value: name, label: name }))], value: "" }) }); };

/** Remove a server and its two names; its host comes off the allow list where nothing else there uses it. */
function removeForm(view, name) {
  const found = list(serversOf(view)).filter((s) => s.name === name || s.name === writeNameOf(name));
  const hosts = [...new Set(found.filter((s) => s.transport === "http").map(hostName).filter((h) => h !== null))];
  return ui.actForm({ action: "integration-remove", hidden: [["name", name], ...(hosts.length === 0 ? [] : [["close", hosts.join(" ")]])], label: "Remove", kind: ["sm", "ghost"] });
}

const cancel = (label = "Cancel") => html`<a class="btn btn--sm btn--ghost" href="${hrefOf("settings-integrations")}">${label}</a>`;
const step = (title, icon, where, more) => html`<li class="do-s do-s--no"><p class="do-t"><b>${title}</b></p><p class="do-w">${ui.icon(icon, { size: "sm" })}<span>${where}</span></p>${more}</li>`;
const tokenRows = (doc) => fold("Every detail", null, html`${tableOf("Keys to make", ["Name", "What to make", "Scopes"], [doc.read.token, ...(doc.write ? [doc.write.token] : [])].map((t) => [html`<span class="code">${t.name}</span>`, t.make, t.scopes]), { stack: true })}${note(`For reading it offers ${toolCount(doc.read.tools)}.${doc.read.tools === "all" ? ` ${doc.read.why}` : ""}`)}${doc.write ? note(`For writing, a second name, ${writeNameOf(doc.name)}: it ${doc.write.does}. Never a merge, an approval, a deploy or a deletion.`) : null}${note(INTEGRATIONS_WORDS.widens)}`);
/** The switch "pi may write too" as a box of the form: ticked, the second name is added with its own key. */
const writeBox = (doc, on = false) => (doc.write ? html`<label class="nd-t"><input type="checkbox" name="write"${on ? html` checked` : null}><span><b>pi may write too</b><small>it ${doc.write.does}, with a second key</small></span></label>` : null);

/** A tool this machine does not have: a key at its vendor, where that goes, and what may change. */
function addTool(view, doc) {
  const own = doc.server.url === undefined;
  const address = own ? ui.field({ label: "Address of your server", id: "wi2-url", hint: `${doc.server.address}.`, control: ui.input({ id: "wi2-url", name: "url", type: "url", autocomplete: "off", code: true }) }) : null;
  // What it is to be called and where it is asked for is an operator's to read, as on the page of the secrets.
  if (!operatorOf(view)) return wfCard({ title: doc.label, end: cancel("Close"), body: html`<p class="pg-say">${doc.summary}</p>${note(`It ${doc.write ? "reads, and writes where a person lets it" : "only reads"}. An operator adds it.`)}` });
  const form = !may(view) ? note(view.readOnly ? "This console is read-only, so it adds nothing." : "The deployment could not be read, so nothing can be asked now. Reload to try again.") : ui.actForm({ action: "integration-add", hidden: [["name", doc.name]], label: "See what changes", icon: "eye", kind: ["sm", "primary"], fields: html`${address}${writeBox(doc)}${hostField(view, "wi2-host")}` });
  return wfCard({ title: `Add ${doc.label}`, end: cancel(), body: html`<ol class="do">${step(`Make a key at ${doc.label}`, "globe", doc.read.token.scopes, html`<div class="tk__acts">${ui.outLink({ href: doc.docs, label: `How ${doc.label} describes it`, btn: "sm" })}</div><p class="do-n">It may read, and nothing else.</p>`)}${step("Put it where its jobs find it", "key", "Secrets, for an automation", html`<div class="tk__acts">${ui.btn({ kind: ["sm"], icon: "key", label: "Open Secrets", href: hrefOf("secrets") })}</div><p class="do-n">Its name is <span class="code">${doc.read.token.name}</span>. This page never sees its value.</p>`)}</ol>${form}${tokenRows(doc)}` });
}

/** One it has: who uses it, its key by name, where it is, and what it may do. */
function manageTool(view, doc, state) {
  const write = writeNameOf(doc.name), writes = wrote(view, doc.name), users = usersOf(view, [doc.name, write]);
  const server = list(serversOf(view)).find((s) => s.name === doc.name || s.name === write);
  const where = hostName(server ?? {}) ?? "not known", self = settingHosts(view)[0] ?? "this machine";
  const refused = refusedOf(view, doc.name), own = state !== "added", edit = may(view) && !own;
  const wrong = refused.map((r) => says("attention", ui.mark("fix"), html`<span class="code">${r.name}</span>: ${r.problem ?? "the worker does not take it"}. Until then, jobs that name it are refused.`));
  // What a server of one's own is called, offers and holds is its file's to say, not this release's list.
  if (own) return wfCard({ title: doc.label, end: cancel("Close"), body: html`${refused.length > 0 ? wrong : html`<p class="pg-say">${state === "apart" ? `Its two names come from two files` : `${doc.label} comes from ${operatorOf(view) ? "your" : "a person's"} own file`}</p>`}${ui.setLines([
    { name: "Used by", value: users === null ? "not known" : users.length === 0 ? "no automation yet" : joined(users) },
    ...(operatorOf(view) && server ? [{ name: "Address", value: html`<span class="code">${where}</span>` }] : []),
    { name: refused.length > 0 ? "On this machine" : "On", value: `${self}${isOff(view, doc.name) ? ", switched off there" : ""}` },
    { name: "May write", value: "what its file lets it" },
  ])}${may(view) && (state === "apart" || refused.some((r) => r.added)) ? html`${note(html`Remove takes out what was added here. What <span class="code">mcp.json</span> has stays.`)}${acts([removeForm(view, doc.name)])}` : note(html`It is in <span class="code">mcp.json</span>, so this page changes nothing of it.`)}` });
  const address = doc.server.url === undefined ? ui.field({ label: "Address of your server", id: "wi2-again-url", hint: `${doc.server.address}.`, control: ui.input({ id: "wi2-again-url", name: "url", type: "url", autocomplete: "off", code: true }) }) : null;
  const turn = !edit || !doc.write || refused.length > 0 ? null : ui.actForm({ action: "integration-add", hidden: [["name", doc.name], ["host", self], ...(writes ? [] : [["write", "1"]])], label: writes ? "Only let it read" : "Let it write too" });
  return wfCard({ title: doc.label, end: cancel("Close"), body: html`${wrong}<p class="pg-say">${doc.label} ${writes ? "reads and writes" : "reads"}: ${doc.summary.charAt(0).toLowerCase()}${doc.summary.slice(1)}</p>${ui.setLines([
    { name: "Used by", value: users === null ? "not known" : users.length === 0 ? "no automation yet" : joined(users) },
    ...(operatorOf(view) ? [{ name: writes ? "Its keys" : "Its key", value: html`<span class="code">${doc.read.token.name}</span>${writes ? html` and <span class="code">${doc.write.token.name}</span>` : null}` }, { name: "Address", value: html`<span class="code">${where}</span>` }] : []),
    { name: "On", value: `${self}; each other machine has its own list` },
    { name: "May write", value: doc.write ? (writes ? "yes, for an automation that names it" : "no") : "no, it has no tools that do" },
  ])}${edit ? acts([turn, ui.outLink({ href: doc.docs, label: `Its page at ${doc.label}`, btn: "sm" }), removeForm(view, doc.name)]) : null}${edit && settingHosts(view).length > 1 ? fold("Add it on another machine", "one that joined later", ui.actForm({ action: "integration-add", hidden: [["name", doc.name]], label: "See what changes", icon: "eye", fields: html`${address}${writeBox(doc, writes)}${hostField(view, "wi2-again")}` })) : null}${operatorOf(view) ? tokenRows(doc) : null}` });
}

/** `p-witc-one`: the one tool its address names, to add or to manage. */
export function integrationOne(view) {
  if (view.query?.add === undefined) return html``;
  const doc = integrationCatalogue().find((d) => d.name === view.query.add);
  if (!doc) return wfCard({ title: "Not one of these", end: cancel("Close"), body: note("This release knows no tool of that name.") });
  const state = integrationState(view, doc.name);
  if (state === null) return wfCard({ title: doc.label, end: cancel("Close"), body: says("attention", ui.mark("fix"), INTEGRATIONS_WORDS.unread) });
  return state === "none" ? addTool(view, doc) : manageTool(view, doc, state);
}


/** An MCP server of one's own (`mcp-server-add`), and the ones a person added here. */
export function ownMcpServer(view) {
  const known = new Set(integrationCatalogue().flatMap((d) => [d.name, writeNameOf(d.name)]));
  const mine = list(serversOf(view)).filter((s) => s.added && !known.has(s.name));
  const bases = mine.filter((s) => !(s.name.endsWith("-write") && mine.some((o) => writeNameOf(o.name) === s.name)));
  const box = (name, label, { hint = null, code = false, type = "text", placeholder = null } = {}) => ui.field({ label, id: `wce-m-${name.toLowerCase()}`, hint, control: ui.input({ id: `wce-m-${name.toLowerCase()}`, name, type, code, placeholder, autocomplete: "off" }) });
  const rows = bases.map((s) => [html`<b class="code">${s.name}</b>${mine.some((o) => o.name === writeNameOf(s.name)) ? html` <small class="muted">and ${writeNameOf(s.name)}</small>` : null}`, html`<span class="code">${s.where}</span>`, html`<span class="wt__t">${usedBy(view, s.name)}</span>`, ...(may(view) ? [removeForm(view, s.name)] : [])]);
  const form = !may(view) ? null : ui.actForm({
    action: "mcp-server-add", label: "Preview", kind: ["sm", "primary"],
    fields: html`${box("name", "Name", { code: true, placeholder: "acme-docs" })}${box("server", "Server", { code: true, hint: "Its address (https://…), or a command the job image carries." })}${box("description", "What it is for", { hint: "One line, which an agent reads to choose it." })}<div class="wf-cols wf-cols--even">${box("header", "Header", { code: true, placeholder: "Authorization" })}${box("readValue", "Its value for reading", { code: true, placeholder: "Bearer ${ACME_READ_TOKEN}" })}</div>${box("readTools", "Reading tools", { code: true, placeholder: "search, read", hint: "Names, with commas. The server's own list has them." })}${fold("Writing tools, a sign-in, or every tool", null, html`${box("writeTools", "Writing tools", { code: true, hint: "They get a name of their own, with -write behind it." })}${box("writeValue", "The header's value for writing", { code: true, placeholder: "Bearer ${ACME_WRITE_TOKEN}" })}${box("signInHost", "The machine that keeps its sign-in", { code: true, hint: "For a server that takes a sign-in in place of a header." })}${ui.field({ label: "Tools", id: "wce-m-all", control: ui.select({ id: "wce-m-all", name: "allTools", options: [{ value: "", label: "Only the ones named here" }, { value: "1", label: "Every tool the server has, for reading" }], value: "" }) })}`)}${hostField(view, "wce-m-host")}`,
  });
  return wfCard({
    title: "An MCP server of your own",
    body: html`${rows.length === 0 ? null : tableOf("Servers of your own", ["Name", "Where", "Used by", ...(may(view) ? [{ name: "Remove" }] : [])], rows, { stack: true })}${form}${note(html`An import leaves it alone. A token goes in by its name, such as <span class="code">\${ACME_READ_TOKEN}</span>, never by its value.${operatorOf(view) ? html` ${ui.outLink({ href: docsHref("docs/mcp.md#integrations"), label: "How servers work" })}` : null}`)}`,
  });
}
