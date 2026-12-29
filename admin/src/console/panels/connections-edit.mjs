/**
 * Settings > Connections, what is changed there (issue #1362, the WorkSettings and WorkConnectionsEdit cards): the list of what
 * pi-dispatch works with, a forge connected in one form, a model server or a private device declared, the folders each machine starts
 * runs in, and the persona, skills and model providers every job of a machine gets.
 *
 * ONE FORM AT A TIME, named in the page's address (`?forge=`, `?endpoint=`, `?file=`), so it works with no script. `?host=` is the
 * machine a change goes to, this console's own where it names none. What another machine holds is read by its worker when a person
 * asks, kept ten minutes, and never guessed: an endpoint or a folder of a machine that was not read says so.
 */
import { RECEIVER_FORGES, RECEIVER_REFUSED, RECEIVER_TAKEN, receiverForgeFacts } from "@edgehero/pi-dispatch/receiver-status";
import { docsHref } from "../../words.mjs";
import { providerInventoryView } from "../../provider-inventory.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { canAct, deploymentUnread, hostAskBlocked, plural, settingHosts, timeHtml } from "./common.mjs";
import { acts, list, note, operatorOf, tableOf } from "./fleet-parts.mjs";
import { fold, says } from "./machine-parts.mjs";
import { loginsOf } from "./logins.mjs";

/** What each forge calls the things its form asks for. `scopes` is what its guide in docs/ asks a token to have. */
export const FORGE_FORMS = Object.freeze({
  gitlab: Object.freeze({ name: "GitLab", doc: "docs/gitlab.md", address: "https://gitlab.example.com", token: "A project access token, with the Developer role.", scopes: "api", hook: "Settings, Webhooks, in the project or its group" }),
  forgejo: Object.freeze({ name: "Forgejo", doc: "docs/forgejo.md", address: "https://git.example.com", token: "A token of the account pi works as, for its repositories alone.", scopes: "write:repository, write:issue", hook: "Settings, Webhooks, in the repository or its organization" }),
  azure: Object.freeze({ name: "Azure DevOps", doc: "docs/azure-devops.md", address: "https://dev.azure.com/acme", token: "A personal access token of the account pi works as.", scopes: "Code and Work items: read and write; Graph: read", hook: "Project settings, Service hooks" }),
});

export const CONNECT_WORDS = Object.freeze({
  forge: "The machine asks the forge once whose token this is, and writes nothing if the forge says no. The token never shows again.",
  hook: "Made when you confirm, and shown once there, to paste into the forge's webhook form.",
  model: "Every job on that machine may reach a model server.",
  device: "Only a job of an automation that is granted a private device reaches it.",
  own: "This is what this console's own machine declares. Each machine has its own list.",
  folders: "A task of a folder starts only on a machine that lists the folder, or one above it.",
  global: "Every job on that machine gets these, from its next start.",
  globalUnread: "Not read yet. Its worker answers with the texts, and this console keeps them for ten minutes.",
});

const may = (view) => canAct(view) && !deploymentUnread(view);
const ownHost = (view) => view?.data?.snapshot?.doctorSelf ?? view?.data?.selfHost ?? settingHosts(view)[0] ?? null;
/** The machine a change here goes to. */
export const connectionsHost = (view) => (typeof view?.query?.host === "string" ? view.query.host : ownHost(view));
const isOwn = (view) => connectionsHost(view) === ownHost(view);
/** This page again, for the same machine, with one form open. */
const here = (view, query, anchor) => `${hrefOf("connections", { ...(typeof view?.query?.host === "string" ? { host: view.query.host } : {}), ...query })}#${anchor}`;
const link = (href, label, kind = " btn--ghost") => html`<a class="btn btn--sm${kind}" href="${href}">${label}</a>`;
/** Why the chosen machine takes no request from here, as a line, or null. */
const blocked = (view, host) => (!operatorOf(view) ? null : view.readOnly ? "This console is read-only, so it changes nothing here." : deploymentUnread(view) ? "The deployment could not be read, so this page asks no machine for anything. Reload to try again." : host === null ? "No machine is known here to ask." : hostAskBlocked(view, host));
/** The machines a card can be about, one of them chosen. */
function machines(view, query, anchor) {
  const hosts = settingHosts(view);
  if (!operatorOf(view) || hosts.length < 2) return null;
  const at = connectionsHost(view);
  return html`<nav class="seg" aria-label="Machine">${hosts.map((name) => html`<a href="${`${hrefOf("connections", { ...(name === ownHost(view) ? {} : { host: name }), ...query })}#${anchor}`}"${name === at ? html` aria-current="page"` : null}>${name}</a>`)}</nav>`;
}

// ---- the list of what is connected ----------------------------------------------------------------------------------------------

const row = (title, badge, words, end) => html`<li class="setr"><span><span class="setr__t"><b>${title}</b>${badge}</span><small>${words}</small></span>${end}</li>`;
const NOT_KNOWN = () => ui.badge("idle", "not known");
const forgeName = (name) => (name === "github" ? "GitHub" : FORGE_FORMS[name]?.name ?? name);

/** What the receivers took and refused in the hours they count, over every forge; null where that was not read whole. */
function deliveries(v) {
  const read = v.receiver;
  if (read?.complete !== true) return null;
  let taken = 0, refused = 0;
  for (const host of list(read.hosts)) {
    if (host.unreadable) return null;
    for (const forge of RECEIVER_FORGES) for (const [word, n] of Object.entries(receiverForgeFacts(host, forge, v.now).counts)) {
      if (RECEIVER_TAKEN.includes(word)) taken += n; else if (RECEIVER_REFUSED.includes(word)) refused += n;
    }
  }
  return { hosts: list(read.hosts).length, taken, refused };
}

/** How many logins the machines keep, and how many of them wait for a person (issue #1630). A status that was not read is no count. */
function subscriptionsSaid(view) {
  const m = loginsOf(view), out = m.logins.filter((l) => ["disconnected", "reauth-required", "refresh-uncertain"].includes(l.state)).length;
  if (m.logins.length === 0) return m.auth.state !== "ready" || m.auth.partial || m.auth.silent ? "Which plans are signed in is not known." : "No plan is signed in on a machine.";
  return `${plural(m.logins.length, "login")} of ${plural(m.providers.length, "provider")}${m.auth.partial ? " that could be read" : ""}.${out === 0 ? "" : ` ${out} ${out === 1 ? "needs" : "need"} a sign-in.`}`;
}

export function connectionsOverview(view) {
  const v = view.data?.connections ?? null;
  if (v === null) return wfCard({ title: "Connections", body: says("attention", ui.mark("fix"), view.role === "agent" ? "What is connected is not in an agent's read." : "What is connected could not be read. Reload to try again.") });
  const forges = list(v.forges).map((f) => {
    const on = f.enabled === true || (f.enabled === false && f.name === "github" && f.ingest === "poll");
    const words = f.enabled === null ? "Whether it is connected could not be read." : on ? html`${f.auth.split("; ")[0]}. ${f.triggers.length === 0 ? "No automation listens to it yet." : `${plural(f.triggers.length, "automation")} ${f.triggers.length === 1 ? "listens" : "listen"} to it.`}` : f.name === "github" ? "Not connected. Setup makes its App in your browser." : "Not connected.";
    const connect = f.name === "github" ? hrefOf("setup") : here(view, { forge: f.name }, "p-wce-forge");
    return row(forgeName(f.name), f.enabled === null ? NOT_KNOWN() : on ? ui.badge("ok", "connected") : null, words, on || !may(view) ? link(here(view, {}, "p-forges"), on ? "Manage" : "Look") : link(connect, "Connect", ""));
  });
  const keys = providerInventoryView(v.providerKeys);
  const set = keys.rows.filter((r) => r.status === "configured");
  const got = deliveries(v);
  const mcp = v.mcp === null || v.mcp?.unreadable ? null : list(v.mcp?.servers).length;
  const packages = v.packages === null || v.packages?.unreadable ? null : list(v.packages?.packages).length;
  return wfCard({
    title: "Connections",
    body: html`<ul class="setl">${forges}${[
      row("Folders", null, CONNECT_WORDS.folders, link(here(view, {}, "p-wce-folders"), "Manage")),
      row("Models", null, keys.state === "unknown" ? "Which keys are set could not be read." : set.length === 0 ? "No key is set on this console's machine." : `${plural(set.length, "key")} set on this console's machine.`, link(here(view, {}, "p-provider-keys"), "Manage")),
      row("Subscriptions", null, subscriptionsSaid(view), link(here(view, {}, "p-wce-subs"), "Manage")),
      row("Webhooks", null, got === null ? "What the receivers took could not be read whole." : got.hosts === 0 ? "No receiver runs." : `${got.taken} taken and ${got.refused} refused in 24 hours, on ${plural(got.hosts, "receiver")}.`, link(here(view, {}, "p-forges"), "Deliveries")),
      row("Reach", null, "Which hosts a job may reach, for everyone, a project or one automation.", link(hrefOf("network"), "Manage")),
      row("MCP servers and pi packages", null, `${mcp === null ? "Servers not read" : plural(mcp, "server")}, ${packages === null ? "packages not read" : `${plural(packages, "staged package")}`}.`, link(here(view, {}, "p-mcp"), "Manage")),
    ]}</ul>`,
  });
}

// ---- a forge --------------------------------------------------------------------------------------------------------------------

export function connectionsForgeForm(view) {
  if (!operatorOf(view)) return html``;
  const forge = Object.hasOwn(FORGE_FORMS, view.query?.forge ?? "") ? view.query.forge : "gitlab";
  const words = FORGE_FORMS[forge];
  const facts = list(view.data?.connections?.forges).find((f) => f.name === forge) ?? null;
  const host = connectionsHost(view);
  const why = blocked(view, host);
  const which = html`<nav class="seg" aria-label="Forge">${Object.entries(FORGE_FORMS).map(([name, f]) => html`<a href="${here(view, { forge: name }, "p-wce-forge")}"${name === forge ? html` aria-current="page"` : null}>${f.name}</a>`)}</nav>`;
  const box = (name, label, hint, more = {}) => ui.field({ label, id: `wce-f-${name.toLowerCase()}`, hint, control: ui.input({ id: `wce-f-${name.toLowerCase()}`, name, code: true, autocomplete: "off", ...more }) });
  const token = ui.field({ label: "Token", id: "wce-f-value", hint: `${words.token} It is sealed to ${host}'s own key.`, control: html`<input class="input input--code" id="wce-f-value" name="value" type="password" maxlength="2048" autocomplete="new-password" spellcheck="false" required>` });
  const form = why !== null ? note(why) : html`<form class="act" data-action="host-forge-connect" data-secret-form autocomplete="off"><input type="hidden" name="host" value="${host}"><input type="hidden" name="forge" value="${forge}">${box("url", "Address", null, { type: "url", placeholder: words.address })}${token}${forge === "forgejo" ? box("botId", "The account's number", "From its profile page. A token for its repositories alone cannot read it, so give it here.") : null}<button class="btn btn--sm btn--primary" type="submit">Check and save</button></form>`;
  return wfCard({
    title: `Connect ${words.name}`,
    end: ui.outLink({ href: docsHref(words.doc), label: `${words.name}, step by step` }),
    body: html`${which}${machines(view, { forge }, "p-wce-forge")}${form}${props([
      ["Scopes it needs", html`<span class="code">${words.scopes}</span>`],
      ["Webhook secret", CONNECT_WORDS.hook],
      ["Where it goes", html`<span>${words.hook}. Its address is your receiver's, with <span class="code">${facts?.path ?? `/${forge}`}</span> after it.</span>`],
    ])}${note(CONNECT_WORDS.forge)}`,
  });
}

// ---- a model server or a private device -------------------------------------------------------------------------------------------

/** The two lists as this console's own machine declares them, `{ model, private }`, each null where it was not read. */
function declaredOf(view) {
  const v = view.data?.connections ?? null;
  const rows = (entries) => list(entries).filter((e) => e.host !== null).map((e) => ({ id: e.id, host: e.host, port: e.port, slots: e.declaredSlots ?? e.slots, keyless: e.keyless === true }));
  return { model: v === null || !Array.isArray(v.endpoints) ? null : rows(v.endpoints), private: v === null || !v.privateEndpoints || v.privateEndpoints.unread ? null : rows(v.privateEndpoints.rows) };
}
const endpointQuery = (kind, id = null) => ({ endpoint: id === null ? kind : `${kind}.${id}` });
/** Change beside a declared endpoint, or null for a reader who changes nothing here. */
export const endpointChange = (view, kind, id) => (may(view) ? link(`${hrefOf("connections", endpointQuery(kind, id))}#p-wce-endpoint`, "Change") : null);

export function connectionsEndpointForm(view) {
  if (!operatorOf(view)) return html``;
  const [, asked, id = null] = /^(model|private)(?:\.([a-z0-9-]{1,32}))?$/.exec(view.query?.endpoint ?? "") ?? [];
  const kind = asked ?? "model";
  const host = connectionsHost(view);
  const why = blocked(view, host);
  // Another machine's list is not read here, so its form starts empty: its own preview says what it holds now.
  const now = id === null || !isOwn(view) ? null : declaredOf(view)[kind]?.find((e) => e.id === id) ?? null;
  const which = html`<nav class="seg" aria-label="Kind">${[["model", "A model server"], ["private", "A private device"]].map(([name, label]) => html`<a href="${here(view, endpointQuery(name), "p-wce-endpoint")}"${name === kind ? html` aria-current="page"` : null}>${label}</a>`)}</nav>`;
  const box = (name, label, value, hint, more = {}) => ui.field({ label, id: `wce-e-${name}`, hint, control: ui.input({ id: `wce-e-${name}`, name, value, code: true, autocomplete: "off", ...more }) });
  const hidden = [["host", host], ["list", kind]];
  const fields = html`${now === null ? box("id", "Name", id, "Lowercase letters, digits and dashes.", { placeholder: kind === "model" ? "ollama" : "dev-board" }) : null}${box("address", "Address and port", now === null ? null : `${now.host}:${now.port}`, null, { placeholder: kind === "model" ? "10.0.0.7:11434" : "10.0.0.20:8443" })}${box("slots", "Jobs at once", now?.slots === null || now?.slots === undefined ? null : String(now.slots), kind === "model" ? "From 1 to 64." : "From 1 to 64, or empty for no bound.")}${kind === "model" ? ui.field({ label: "Key", id: "wce-e-keyless", control: ui.select({ id: "wce-e-keyless", name: "keyless", options: [{ value: "0", label: "It asks for the provider's key" }, { value: "1", label: "It asks for no key" }], value: now?.keyless ? "1" : "0" }) }) : null}`;
  const form = why !== null ? note(why) : html`${ui.actForm({ action: "host-endpoint-set", hidden: now === null ? hidden : [...hidden, ["id", now.id]], label: "Preview", kind: ["sm", "primary"], fields })}${now === null ? null : ui.actForm({ action: "host-endpoint-set", hidden: [...hidden, ["id", now.id], ["remove", "1"]], label: "Take it away", kind: ["sm", "ghost"] })}`;
  return wfCard({
    title: now === null ? "Add an endpoint" : `Change ${now.id}`,
    body: html`${which}${machines(view, endpointQuery(kind, id), "p-wce-endpoint")}${id !== null && now === null && why === null ? note(isOwn(view) ? `No ${kind === "model" ? "model server" : "private device"} of the name ${id} is declared here, so this adds one.` : `${host}'s own list is not read here. The preview says what ${id} is there now.`) : null}${form}${note(kind === "model" ? CONNECT_WORDS.model : CONNECT_WORDS.device)}`,
  });
}

/** Every machine's proxy asked to read its rules again. */
export function proxyReloads(view) {
  if (!may(view)) return null;
  const hosts = settingHosts(view).filter((name) => hostAskBlocked(view, name) === null);
  return hosts.length === 0 ? null : fold("Reload the proxy rules", "once a file was changed on the machine itself", acts(hosts.map((name) => ui.actForm({ action: "host-proxy-reload", hidden: [["host", name]], label: `Reload on ${name}`, icon: "rerun" }))));
}

// ---- the folders of each machine ----------------------------------------------------------------------------------------------------

const ROOTS = "PI_DISPATCH_RUN_ROOTS";
export function connectionsFolders(view) {
  const own = ownHost(view);
  const rows = settingHosts(view).map((name) => {
    const got = name === own ? view.data?.ownSettings ?? null : view.data?.machineAnswers?.[name]?.shown ?? null;
    const env = got === null || got.unread?.includes(ROOTS) ? null : got.env?.[ROOTS] ?? (got.set?.includes(ROOTS) ? "set" : "not set");
    const said = env === null || env.startsWith("unknown") ? html`<span class="muted">not read</span>` : env.startsWith("not set") ? html`<span class="muted">none</span>` : ["set", "present"].includes(env) ? "set, not shown" : html`${env.split(":").filter((p) => p !== "").map((p) => html`<span class="code">${p}</span><br>`)}`;
    const change = may(view) ? link(`${hrefOf("settings-defaults", { ...(name === own ? {} : { host: name }), change: ROOTS })}#p-wdfc-xchange`, "Change") : null;
    return [html`<a class="link" href="${hrefOf("host", { name })}">${name}</a>`, said, ...(may(view) ? [change] : [])];
  });
  return wfCard({
    title: "Folders",
    body: html`<p class="wf-say">${CONNECT_WORDS.folders}</p>${rows.length === 0 ? note("No machine is known here yet.") : tableOf("Folders by machine", ["Machine", "Folders", ...(may(view) ? [{ name: "Change" }] : [])], rows, { stack: true })}${note("The machine checks a folder before it takes it: it must be there, and hold none of pi-dispatch's own files.")}`,
  });
}

// ---- the global files of a machine ----------------------------------------------------------------------------------------------------

const FILE_NAMES = Object.freeze({ persona: "Persona", models: "Model providers", skill: "Skill" });
const WHY = Object.freeze({ large: "Too large to show here. Change it on the machine.", secret: "It holds what looks like a key, so it is not shown here. Take the key out on the machine.", unsafe: "It could not be read safely: it, or a folder above it, is a link or not a plain file.", invalid: "pi does not load it as it is now. Correct it on the machine." });
const fileRow = (view, title, words, file, state) => row(title, state === null ? ui.badge("idle", "not set") : state.why ? ui.badge("attention", "not shown") : null, state?.why ? WHY[state.why] ?? WHY.unsafe : words, may(view) && !state?.why ? link(here(view, { file }, "p-wce-file"), state === null ? "Add" : "Change") : null);

export function connectionsGlobal(view) {
  if (!operatorOf(view)) return html``;
  const host = connectionsHost(view), why = blocked(view, host), got = view.data?.globalFiles ?? null;
  const read = why === null ? ui.actForm({ action: "host-global-read", hidden: [["host", host]], label: got === null ? "Read them" : "Read them again", icon: "eye" }) : null;
  const skills = list(got?.shown?.skills);
  return wfCard({
    title: "For every job on a machine",
    body: html`${machines(view, {}, "p-wce-global")}<p class="wf-say">${CONNECT_WORDS.global}</p>${why === null ? null : note(why)}${got === null ? note(CONNECT_WORDS.globalUnread) : html`<ul class="setl">${[
      fileRow(view, "Persona", "How pi behaves in every job.", "persona", got.shown.persona),
      fileRow(view, "Model providers", "Providers of your own, in models.json.", "models", got.shown.models),
      ...skills.map((s) => fileRow(view, s.name, "A skill every job there can use.", `skill.${s.name}`, s)),
    ]}</ul>${got.shown.more > 0 ? note(`${plural(got.shown.more, "more skill")} on that machine ${got.shown.more === 1 ? "is" : "are"} not listed here.`) : null}${note(html`${host} answered ${timeHtml(got.at)}. This console forgets it after ten minutes.`)}`}${acts([read, got !== null && may(view) ? link(here(view, { file: "skill" }, "p-wce-file"), "Add a skill") : null])}`,
  });
}

/** One global file's text, as a form over what was read of it. */
export function connectionsGlobalFile(view) {
  const [, file, name = null] = /^(persona|models|skill)(?:\.([a-z0-9][a-z0-9-]{0,63}))?$/.exec(view.query?.file ?? "") ?? [];
  if (!operatorOf(view) || file === undefined || (name !== null && file !== "skill")) return html``;
  const host = connectionsHost(view), why = blocked(view, host), got = view.data?.globalFiles ?? null;
  const title = name ?? (file === "skill" ? "Add a skill" : FILE_NAMES[file]);
  const close = acts([link(here(view, {}, "p-wce-global"), "Close")]);
  if (why !== null) return wfCard({ title, body: html`${note(why)}${close}` });
  // A change goes with the text it was made from, so with none read there is no form: it would overwrite what nobody saw.
  if (got === null) return wfCard({ title, body: html`${note(`${host}'s files are not read here, or longer than ten minutes ago. Read them first.`)}${close}` });
  const now = file === "skill" ? (name === null ? null : list(got.shown.skills).find((s) => s.name === name) ?? null) : got.shown[file];
  if (now?.why) return wfCard({ title, body: html`${says("attention", ui.mark("fix"), WHY[now.why] ?? WHY.unsafe)}${close}` });
  const hidden = [["host", host], ["file", file], ["was", now?.digest ?? ""], ...(name === null ? [] : [["name", name]])];
  const example = file === "skill" ? "---\nname: triage\ndescription: Sort new issues.\n---\nWhat pi does, step by step.\n" : file === "models" ? '{\n  "providers": {}\n}\n' : "";
  const fields = html`${file === "skill" && name === null ? ui.field({ label: "Name", id: "wce-g-name", hint: "Lowercase letters, digits and dashes.", control: ui.input({ id: "wce-g-name", name: "name", code: true, autocomplete: "off", placeholder: "triage" }) }) : null}${ui.field({ label: "Text", id: "wce-g-text", hint: "Never a key or a token: the machine refuses a text with one in it.", control: ui.textarea({ id: "wce-g-text", name: "text", value: now?.text ?? example, rows: 18 }) })}`;
  return wfCard({
    title, sub: host,
    body: html`${ui.actForm({ action: "host-global-write", hidden, label: "Preview", kind: ["sm", "primary"], fields })}${now === null ? null : ui.actForm({ action: "host-global-write", hidden: [...hidden, ["remove", "1"]], label: "Remove it", kind: ["sm", "ghost"] })}${close}`,
  });
}
