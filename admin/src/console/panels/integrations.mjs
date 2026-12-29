/**
 * Settings > Integrations (issue #1323 on #1362's page, the WorkSettingsCalm and WorkIntegrations cards): the outside tools this release
 * knows, each added in one Confirm, and the MCP server of one's own that Connections takes (the WorkConnectionsCalm card).
 *
 * WHAT IS THERE is read from this console's own machine (`readOverlayMcpView`): each machine keeps its own list, and an add writes them
 * all. So a tool says "added here", never "on every machine", and its change says machine by machine what it finds.
 */
import { integrationEntries, writeNameOf } from "@edgehero/pi-dispatch/integrations";
import { docsHref } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { integrationCatalogue } from "../integration-actions.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, settingHosts, triggerNameAt } from "./common.mjs";
import { acts, filesRead, list, note, operatorOf, tableOf } from "./fleet-parts.mjs";
import { fold, says } from "./machine-parts.mjs";

export const INTEGRATIONS_WORDS = Object.freeze({
  sub: "Known outside tools, added in one Confirm: the tool, the address it may reach, and its read and write keys as two names.",
  nobody: "No automation uses it yet. You turn it on for one on its own page.",
  bind: "Give each token to an automation that uses it, under its secrets. A value never passes through this page.",
  widens: "A widening: every job on those machines may then reach it. What may be reached is set per machine, not per automation.",
  own: "Any other server is one of your own: add it under Connections.",
  unread: "Which tools are added here could not be read. Reload to try again.",
});

const may = (view) => canAct(view) && !deploymentUnread(view);
/** This console's machine's servers, or null where the list was not read. */
const serversOf = (view) => { const mcp = view.data?.connections?.mcp ?? null; return mcp === null || mcp.unreadable ? null : list(mcp.servers); };
const hostName = (server) => { try { return new URL(`https://${server.where}`).hostname; } catch { return null; } };
const sample = "https://example.com/mcp";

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

/** What a tool is here: `added` by the console, `own` where the machine's own mcp.json has the name, null where the list was not read. */
export function integrationState(view, name) {
  const servers = serversOf(view);
  if (servers === null) return null;
  const found = servers.filter((s) => s.name === name || s.name === writeNameOf(name));
  return found.length === 0 ? "none" : found.some((s) => s.added) ? "added" : "own";
}

export function integrationsList(view) {
  const unread = serversOf(view) === null;
  const rows = integrationCatalogue().map((doc) => {
    const state = integrationState(view, doc.name);
    const badge = state === "added" ? ui.badge("ok", "added") : state === "own" ? ui.badge("idle", "from mcp.json") : null;
    const open = html`<a class="btn btn--sm${state === "none" ? "" : " btn--ghost"}" href="${`${hrefOf("settings-integrations", { add: doc.name })}#p-wi2-dialog`}">${state === "none" ? "Add" : "Manage"}</a>`;
    return html`<li class="setr"><span><span class="setr__t"><b>${doc.label}</b>${badge}</span><small>${doc.summary} ${doc.write ? "Reads and writes, as two names." : "Reads only."}${state === "added" ? html` ${usedBy(view, doc.name)}` : null}</small></span>${may(view) || state !== "none" ? open : null}</li>`;
  });
  return wfCard({
    title: "Integrations",
    body: html`<p class="wf-say">${INTEGRATIONS_WORDS.sub}</p>${unread ? says("attention", ui.mark("fix"), INTEGRATIONS_WORDS.unread) : null}<ul class="setl">${rows}</ul>${note(html`${INTEGRATIONS_WORDS.own.replace(" add it under Connections.", " ")}<a class="link" href="${hrefOf("connections-mcp")}#p-wmcc-add">add it under Connections</a>.`)}`,
  });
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

/** One known tool: what it adds, before its one Confirm. */
export function integrationDialog(view) {
  const doc = integrationCatalogue().find((d) => d.name === view.query?.add);
  const close = html`<a class="btn btn--sm btn--ghost" href="${hrefOf("settings-integrations")}">Close</a>`;
  if (view.query?.add === undefined) return html``;
  if (!doc) return wfCard({ title: "Not one of these", body: html`${says(null, ui.mark(), "This release knows no integration of that name.")}${acts([close])}` });
  const state = integrationState(view, doc.name);
  const write = writeNameOf(doc.name);
  const at = doc.server.url === undefined ? null : new URL(doc.server.url).hostname;
  const entries = integrationEntries(doc, { url: doc.server.url ?? sample }).entries;
  const users = usersOf(view, [doc.name, write]);
  const tokens = [doc.read.token, ...(doc.write ? [doc.write.token] : [])];
  const has = state === "added" || state === "own";
  const address = doc.server.url === undefined ? ui.field({ label: "Address", id: "wi2-url", hint: `${doc.server.address}.`, control: ui.input({ id: "wi2-url", name: "url", type: "url", autocomplete: "off", code: true }) }) : null;
  const change = html`<ul class="wf-next"><li><span><b class="code">mcp.integrations.json</b>${Object.keys(entries).map((name) => html`<small>+ ${name}: ${at ?? "your server"}, <span class="code">\${${(name === write ? doc.write : doc.read).token.name}}</span>, ${name === write ? "reading and writing tools" : "reading tools only"}</small>`)}</span></li><li><span><b>The allow list</b><small>+ ${at ?? "your server's host"}. ${INTEGRATIONS_WORDS.widens}</small></span></li></ul>`;
  return wfCard({
    title: has ? doc.label : `Add ${doc.label}`,
    end: ui.outLink({ href: doc.docs, label: `How ${doc.label} describes it` }),
    body: html`${props([
      ["Reads", html`${doc.summary} It offers ${toolCount(doc.read.tools)}.${doc.read.tools === "all" ? ` ${doc.read.why}` : ""}`],
      ["Writes", doc.write ? `It ${doc.write.does}. Never a merge, an approval, a deploy or a deletion.` : "Nothing. This release offers no writing tools of it."],
      ["Its server", at === null ? "Your own, over HTTPS. Nothing is installed." : `${doc.label}'s, at ${at}, over HTTPS. Nothing is installed.`],
      [doc.write ? "Two names" : "Its name", doc.write ? html`<span><b class="code">${doc.name}</b> reads; <b class="code">${write}</b> also writes</span>` : html`<b class="code">${doc.name}</b>`],
    ])}<h3 class="wf-h3">Tokens to make at ${doc.label}</h3>${tableOf("Tokens to make", ["Name", "What to make", "Scopes"], tokens.map((t) => [html`<span class="code">${t.name}</span>`, t.make, t.scopes]), { stack: true })}${note(INTEGRATIONS_WORDS.bind)}${doc.write ? note(`Leave the second one out and ${write} stays refused.`) : null}${state === "own"
      ? says(null, ui.mark(), html`<b>This machine's own mcp.json has this name.</b> A name in both lists is refused in both, so take it out there first.`)
      : has ? html`<h3 class="wf-h3">In use</h3><p class="wf-say">${usedBy(view, doc.name)}</p>` : html`<h3 class="wf-h3">The change</h3>${change}${users === null || users.length > 0 ? null : note(INTEGRATIONS_WORDS.nobody)}`}${!may(view) || state === "own"
      ? null
      : has ? acts([removeForm(view, doc.name)]) : ui.actForm({ action: "integration-add", hidden: [["name", doc.name]], label: `Preview adding ${doc.label}`, kind: ["sm", "primary"], fields: html`${address}${hostField(view, "wi2-host")}` })}${has && state === "added" && may(view) ? fold("Add it again", "on a machine that joined later", ui.actForm({ action: "integration-add", hidden: [["name", doc.name]], label: "Preview it", fields: html`${address}${hostField(view, "wi2-again")}` })) : null}${acts([close])}`,
  });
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
