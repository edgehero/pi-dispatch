/**
 * Outside tools a person adds or takes out (issue #1323, REQ-OPERATOR-CONSOLE-ACTIONS), each an entry of the one action table:
 *
 *   integration-add      one of this release's reviewed integrations (`worker/integrations`), such as Sentry
 *   mcp-server-add       a server a person describes themselves: an address, or a command the job image carries
 *   integration-remove   either of them taken out again
 *
 * An add is two writes on each machine, asked of its worker: the entries go in its list (`mcp-servers`), and then the server's
 * host opens on its egress allow list (`egress-lists`), so a job that uses it can reach it. Both are planned at the preview and
 * bound to those plans. IN THAT ORDER: a list whose host is still shut costs a job a refusal that says so, before it spends; a host
 * opened for a server that is not there would be open for nothing. An egress write that fails is said, and the entry stays.
 *
 * ADDING ONE TURNS IT ON FOR NOBODY. An automation names a server in `run.mcp`, and its token comes from `run.secrets`. No token is
 * typed here, and one typed anyway is refused before it leaves this console.
 */
import { createHash } from "node:crypto";
import { egressNameProblem } from "@edgehero/pi-dispatch/egress-names";
import { builtinIntegrations, integrationEntries, integrationNameOk, ownServerEntries, writeNameOf } from "@edgehero/pi-dispatch/integrations";
import { listed } from "../egress-plans.mjs";
import { plural } from "./confirm-view.mjs";
import { entryHoldsSecret } from "@edgehero/pi-dispatch/machine-manage";
import { machineReasonWords, redactOf } from "./machine-actions.mjs";

export const INTEGRATION_ACTION_NAMES = Object.freeze(["integration-add", "mcp-server-add", "integration-remove"]);
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const NOTHING = "Nothing was changed.";
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const bad = (refusal) => ({ refusal: `${refusal} ${NOTHING}`, status: 400 });
const byOf = (ctx) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ctx.session?.name ?? "") ? ctx.session.name : "console");
const nowOf = (ctx) => Number(typeof ctx.now === "function" ? ctx.now() : Date.now());
const typed = (v) => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const ticked = (v) => v === true || v === "1" || v === "on";
const toolsOf = (v) => (typeof v === "string" ? [...new Set(v.split(/[\s,]+/).filter(Boolean))] : []);

/** The catalogue, read once per process: it is part of the release. */
let catalogue = null;
export const integrationCatalogue = () => (catalogue ??= builtinIntegrations().filter((i) => i.doc).map((i) => i.doc));

/** What a body asks: `{ kind, names, set, hosts, doc? }`, or a refusal. */
function askOf(name, body) {
  const host = typed(body.host) ?? null;
  if (host !== null && !WORKER_NAME_RE.test(host)) return bad("host must be a worker's name.");
  if (name === "integration-remove") {
    if (!integrationNameOk(body.name)) return bad("name must be one of the servers added here.");
    const close = toolsOf(body.close);
    if (close.length > 4 || close.some((h) => egressNameProblem(h, { list: "block" }) !== null)) return bad("close must be up to four host names.");
    return { kind: "remove", host, name: body.name, names: [body.name, writeNameOf(body.name)], close };
  }
  if (name === "integration-add") {
    const doc = integrationCatalogue().find((d) => d.name === body.name);
    if (!doc) return bad("name must be one of this release's integrations.");
    // Issue #1792: it reads, and writes only where a person says so. Asked again without that, a name that writes is taken out.
    const got = integrationEntries(doc, { url: doc.server.url === undefined ? typed(body.url) : undefined, write: ticked(body.write) });
    return got.problem ? bad(`${doc.label} was not added: ${got.problem}.`) : { kind: "add", host, name: doc.name, doc, set: got.entries, hosts: got.hosts, refs: got.refs };
  }
  const server = typed(body.server) ?? "";
  const isUrl = /^[a-z][a-z0-9+.-]*:\/\//i.test(server);
  const [command, ...args] = server.split(/\s+/);
  const got = ownServerEntries({
    name: body.name, ...(isUrl ? { url: server } : { command, args }), description: typed(body.description) ?? "",
    header: typed(body.header) ?? null, readValue: typed(body.readValue) ?? null, writeValue: typed(body.writeValue) ?? null, signInHost: typed(body.signInHost) ?? null,
    readTools: body.allTools === "1" ? "all" : toolsOf(body.readTools), writeTools: toolsOf(body.writeTools),
  });
  return got.problem ? bad(`The server was not added: ${got.problem}.`) : { kind: "add", host, name: body.name, doc: null, set: got.entries, hosts: got.hosts, refs: got.refs, server, oneAccount: got.oneAccount === true };
}

/** The machines asked: the one named, or every one that runs. Null where they could not be read. */
async function machinesOf(ask, ctx, snapshotOf) {
  if (ask.host !== null) return { names: [ask.host], unread: false };
  const got = await snapshotOf(ctx);
  if (!Array.isArray(got?.snapshot?.hostBudgets)) return null;
  const q = got.snapshot.queue ?? {};
  return { names: got.snapshot.hostBudgets.map((h) => h?.name).filter((n) => typeof n === "string"), unread: Boolean(q.fleetDegraded) || q.registryReadInPart === true };
}

/** The switched-on or off automations of this console's own file that name one of `names`, or null where it does not read. */
function usersOf(ctx, names) {
  try {
    const { triggers } = JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8"));
    return triggers.map((t, i) => ({ row: i + 1, mcp: t?.run?.mcp })).filter(({ mcp }) => Array.isArray(mcp) && names.some((name) => mcp.includes(name))).map(({ row }) => `trigger row ${row}`);
  } catch {
    return null;
  }
}

const offers = (entry) => (entry.toolExposure ? Object.keys(entry.toolExposure).length : null);
/** What each name offers and which variables hold its token, in the preview's words. */
function entryLines(ask) {
  return Object.entries(ask.set).map(([name, entry]) => {
    const count = offers(entry);
    const writes = name === writeNameOf(ask.name);
    const tools = count === null ? (ask.doc?.read.why ? `offers every tool there. ${ask.doc.read.why}` : "offers every tool the server lists, also those it adds later") : writes ? `offers those and ${plural(count - offers(ask.set[ask.name]), "tool")} that ${count - offers(ask.set[ask.name]) === 1 ? "changes" : "change"} something${ask.doc ? `: it ${ask.doc.write.does}` : ""}` : `offers ${plural(count, "reading tool")}, and hides every other`;
    const token = ask.refs[name]?.length > 0 ? `. Its token: ${ask.refs[name].join(", ")}` : entry.signIn ? `. ${entry.signIn.host} keeps its sign-in` : "";
    return `${name} ${tools}${token}`;
  });
}

export const integrationReasonWords = (reason, { host, version = null }) => ({
  "mcp-name-taken": `${host}'s own mcp.json has a server of that name, and a name in both lists is refused in both. Take it out there first, or give this one another name. ${NOTHING}`,
  "mcp-list-unread": `${host}'s list of MCP servers (mcp.json, mcp.integrations.json) does not read, so nothing was written over it. pi-dispatch doctor on that machine says what is wrong.`,
  "global-invalid": `${host}'s worker does not take these entries: its release has other rules, or its list is full. ${NOTHING}`,
  "global-secret": `That holds what looks like a key or a token. Name the variable instead, such as \${ACME_TOKEN}, and store the key under Secrets. ${NOTHING}`,
  "no-overlay-dir": `${host} names no global pi folder that is there (PI_GLOBAL_PI_DIR), so no job there can use an MCP server. Set it first. ${NOTHING}`,
})[reason] ?? machineReasonWords(reason, { host, version, op: "mcp-servers" });

async function previewOf(name, body, ctx, snapshotOf) {
  // Exactly the action's fields are read, whatever else a body holds.
  const ask = askOf(name, Object.fromEntries(INTEGRATION_WRITE_RULES[name].fields.map((field) => [field, body[field]])));
  if (ask.refusal) return ask;
  // Before any machine is asked: what is asked lies in Valkey as a job, for as long as jobs are kept.
  if (ask.kind === "add" && Object.values(ask.set).some((entry) => entryHoldsSecret(entry, redactOf(ctx)))) return bad("That holds what looks like a key or a token. Name the variable instead, such as ${ACME_TOKEN}, and store the key under Secrets.");
  const read = await machinesOf(ask, ctx, snapshotOf);
  if (read === null) return { refusal: `The machines could not be read just now, so nothing was asked of one. ${NOTHING}`, status: 503 };
  if (read.names.length === 0) return { refusal: `No machine runs now, so there is no list to change. ${NOTHING}`, status: 409 };
  const adds = ask.kind === "add";
  const input = adds ? { set: ask.set, remove: [writeNameOf(ask.name)].filter((twin) => !Object.hasOwn(ask.set, twin)) } : { set: {}, remove: ask.names };
  // A list holds names on port 443 (and 80). An address on another port, or a machine's own number, is a model endpoint's to open.
  const listable = adds && Object.values(ask.set).every((e) => e.url === undefined || new URL(e.url).port === "") ? ask.hosts.filter((h) => egressNameProblem(h, { list: "allow" }) === null) : [];
  const elsewhere = adds ? ask.hosts.filter((h) => !listable.includes(h)) : [];
  const names = adds ? listable : ask.close;
  const egress = names.length === 0 ? null : { list: "allow", change: adds ? "add" : "remove", names };
  const askHost = (host, op, asked) => ctx.a.hostRequests.askHost({ host, op, phase: "plan", input: asked, by: byOf(ctx) });
  // A host another server there still uses stays open: closing it would cut that one off. Where the server is not in the list,
  // nothing says who the open host is for, so it is left alone: Fleet > Network closes it.
  const netOf = async (host, got) => {
    if (!adds && got.state !== "planned") return { net: null, asked: null };
    const open = adds ? names : names.filter((h) => !(got.plan?.stays ?? []).includes(h));
    if (open.length === 0) return { net: null, asked: null };
    const asked = { ...egress, names: open };
    return { net: await askHost(host, "egress-lists", asked), asked };
  };
  const answers = await Promise.all(read.names.map(async (host) => {
    const got = await askHost(host, "mcp-servers", input);
    if (got?.state !== "planned" && got?.state !== "unchanged") return { host, got };
    return { host, got, ...(await netOf(host, got)) };
  }));
  const failed = answers.filter(({ got }) => got?.state !== "planned" && got?.state !== "unchanged");
  const said = failed.map(({ host, got }) => integrationReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null }));
  const asks = answers.filter((a) => !failed.includes(a)).map(({ host, got, net, asked }) => ({ host, asked, servers: got.state === "planned" ? got.digest : null, egress: net?.state === "planned" ? net.digest : null, plan: got.plan ?? null, net }))
    .filter((a) => a.servers !== null || a.egress !== null);
  const label = ask.doc?.label ?? ask.name;
  if (asks.length === 0) {
    if (failed.length === 0) return { unchanged: adds ? `${listed(read.names)} ${read.names.length === 1 ? "has" : "have"} ${label} so already; nothing was changed` : `No machine asked has ${label} in its list; nothing was changed` };
    return { refusal: said.join(" "), status: failed.every(({ got }) => got?.reason === "host-did-not-answer") ? 504 : 409 };
  }
  const on = asks.map((a) => a.host);
  const opened = asks.filter((a) => a.egress !== null);
  const openedNames = [...new Set(opened.flatMap(({ net }) => net.plan?.names ?? []))];
  const blocked = [...new Set(opened.flatMap(({ net }) => net.plan?.shut ?? []))];
  const netFailed = answers.filter(({ net }) => net && !["planned", "unchanged"].includes(net.state) && net.reason !== "egress-off");
  const users = usersOf(ctx, adds ? Object.keys(ask.set) : ask.names);
  const twinGone = adds && asks.some(({ plan }) => (plan?.removed ?? []).length > 0);
  const changed = twinGone || asks.some(({ plan }) => (plan?.changed ?? []).length > 0);
  const staying = [...new Set(asks.flatMap(({ plan }) => plan?.stays ?? []))].filter((h) => ask.close?.includes(h));
  // One step back is offered where it puts every machine back as it was: nothing replaced, and the same hosts opened on each.
  const alike = !changed && asks.length === answers.length && asks.every((a) => a.servers !== null && JSON.stringify(a.net?.state === "planned" ? a.net.plan?.names : []) === JSON.stringify(asks[0].net?.state === "planned" ? asks[0].net.plan?.names : []));
  const opens = openedNames.length > 0;
  const body2 = { ...(ask.host === null ? {} : { host: ask.host }) };
  let undo = null;
  // Issue #1792: a tool that was there and may write from now on, or no longer: one step back is the same Add with the other answer.
  const twin = writeNameOf(ask.name), only = (names) => names.length === 1 && names[0] === twin;
  const turned = !adds || !ask.doc || asks.length !== answers.length || asks.some(({ servers }) => servers === null) ? null
    : asks.every(({ plan }) => only(plan?.added ?? []) && (plan?.changed ?? []).length === 0 && (plan?.removed ?? []).length === 0) ? "on"
      : asks.every(({ plan }) => only(plan?.removed ?? []) && (plan?.added ?? []).length === 0 && (plan?.changed ?? []).length === 0) ? "off" : null;
  const address = ask.doc?.server.url === undefined && ask.doc ? { url: Object.values(ask.set)[0].url } : {};
  if (turned !== null && !opens) undo = { action: "integration-add", body: { name: ask.name, ...body2, ...(turned === "off" ? { write: "1" } : {}), ...address } };
  else if (adds && alike && turned === null) undo = { action: "integration-remove", body: { name: ask.name, ...body2, ...(openedNames.length > 0 ? { close: openedNames.join(" ") } : {}) } };
  if (!adds && alike) {
    const doc = integrationCatalogue().find((d) => d.name === ask.name);
    const was = asks[0].plan?.before ?? {};
    const wrote = Object.hasOwn(was, writeNameOf(ask.name)), again = doc ? integrationEntries(doc, { url: was[ask.name]?.url, write: wrote }) : null;
    // What was taken out is this release's own entry on every machine: the same Add makes it again.
    if (again?.entries && asks.every(({ plan }) => sameEntries(plan?.before, again.entries))) undo = { action: "integration-add", body: { name: ask.name, ...body2, ...(wrote ? { write: "1" } : {}), ...(doc.server.url === undefined ? { url: was[ask.name].url } : {}) } };
  }
  return {
    target: on.join(", "),
    payload: { kind: ask.kind, label, name: ask.name, ...(turned === null ? {} : { turned }), input, named: Array.isArray(users) && users.length > 0, asks: asks.map(({ host, servers, egress: net, asked }) => ({ host, servers, egress: net, asked })), undo },
    plan: { kind: ask.kind, name: ask.name, label },
    beforeDigest: sha(asks.map(({ host, servers, egress: net }) => [host, servers, net])),
    afterDigest: sha({ input, egress }),
    danger: adds && openedNames.length > 0,
    summary: [
      `${turned === "on" ? `Let pi write in ${label}` : turned === "off" ? `Keep ${label} to reading` : `${adds ? (changed ? "Change" : "Add") : "Remove"} ${label}`} on ${listed(on)}`,
      ...(adds ? entryLines(ask) : [`${listed([...new Set(asks.flatMap(({ plan }) => plan?.removed ?? []))]) || ask.name}: no job gets it from its next start`]),
      ...(adds && ask.doc ? [`Make for reading: ${ask.doc.read.token.make} Scopes: ${ask.doc.read.token.scopes}`, ...(Object.hasOwn(ask.set, writeNameOf(ask.name)) ? [`Make for writing: ${ask.doc.write.token.make} Scopes: ${ask.doc.write.token.scopes}. The token's scopes are the boundary: hiding a tool only keeps pi from reaching for it`] : [])] : []),
      ...(ask.oneAccount ? [`Both names are the same account at the server: only the list of tools keeps ${ask.name} from writing`] : []),
      ...(twinGone ? [`${writeNameOf(ask.name)} goes: ${ask.doc ? "it only reads from then on" : "this names no tool that writes"}. A job that uses that name is refused before it starts`] : []),
      ...(staying.length > 0 ? [`${listed(staying)} stays on the allow list: another server there still uses it`] : []),
      ...(adds ? [users === null ? "Which automations name it could not be read" : users.length === 0 ? "No automation uses it yet. Turn it on for one on its page, and give it the token there under Secrets" : `Already named by ${listed(users)}, whose next job gets it`]
        : [users === null ? "Which automations name it could not be read: one that does is refused before it starts" : users.length === 0 ? "No automation of this console's file names it" : `Named by ${listed(users)}: their jobs are refused before they start, until it is taken off there`]),
      ...(openedNames.length > 0 ? [adds ? `Every job on ${listed(opened.map((a) => a.host))} may then reach ${listed(openedNames)}: what any job holds can be sent there` : `${listed(openedNames)} ${openedNames.length === 1 ? "goes" : "go"} off everyone's allow list on ${listed(opened.map((a) => a.host))}`] : []),
      ...(blocked.length > 0 ? [`${listed(blocked)} stays blocked: everyone's block list has it, and a block wins over every allow`] : []),
      ...(elsewhere.length > 0 ? [`${listed(elsewhere)} ${elsewhere.length === 1 ? "is" : "are"} not opened from here: an allow list holds names on port 443 alone. Add the address under Model servers, or jobs with an egress policy cannot reach it`] : []),
      ...(!adds && ask.close.length === 0 ? ["The hosts it used stay on the allow list: take them off on Fleet > Network if nothing else needs them"] : []),
      ...netFailed.map(({ host, net }) => `${host}'s allow list cannot be changed now: ${machineReasonWords(net?.reason ?? "unavailable", { host, version: net?.version ?? null, op: "egress-lists" })}`),
      ...said,
      ...(read.unread ? ["Some machines could not be read, and are not in this"] : []),
    ],
  };
}
const ordered = (v) => (v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered(v[k])])) : v);
const sameEntries = (a, b) => JSON.stringify(ordered(a ?? {})) === JSON.stringify(ordered(b ?? {}));

async function applyAll(entry, ctx) {
  const p = entry.payload;
  const ask = (host, op, input, expected) => ctx.a.hostRequests.askHost({ host, op, phase: "apply", input, expected, by: byOf(ctx) }).catch(() => null);
  const well = (got) => got?.state === "applied" || got?.state === "unchanged";
  const ended = await Promise.all(p.asks.map(async ({ host, servers, egress, asked }) => {
    const list = servers === null ? { state: "unchanged" } : await ask(host, "mcp-servers", { ...p.input, confirm: { at: nowOf(ctx), name: host } }, servers);
    if (!well(list)) return { host, list };
    return { host, list, net: egress === null ? null : await ask(host, "egress-lists", asked, egress) };
  }));
  const words = [];
  for (const { host, list, net } of ended) {
    if (!well(list)) words.push(list === null || list.state === "unknown" ? `${host}'s worker did not say how it ended, so whether its list changed is not known: preview it again to see.` : integrationReasonWords(list.reason ?? "unavailable", { host, version: list.version ?? null }));
    else if (net && !well(net)) words.push(`${p.label} was ${p.kind === "add" ? "added" : "removed"} on ${host}, but its allow list may not have changed: ${machineReasonWords(net?.reason ?? "unavailable", { host, version: net?.version ?? null, op: "egress-lists" })} Look at Fleet > Network.`);
  }
  if (words.length === 0) return { ok: true };
  const some = ended.some(({ list, net }) => well(list) || well(net));
  const text = words.join(" ");
  if (some) return { ok: true, note: text, auditNote: text };
  return { invalid: text, ...(ended.some(({ list }) => list === null || ["unknown", "partial"].includes(list.state)) ? { partial: true } : {}) };
}

export const makeIntegrationActions = ({ snapshotOf }) => INTEGRATION_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["hostRequests", "fleet"],
  preview: (body, ctx) => previewOf(name, body, ctx, snapshotOf),
  apply: applyAll,
}));

const inverse = (out) => out.payload?.undo ?? null;
const label = (out) => out.payload?.label ?? out.plan?.label ?? "it";
const add = (fields) => ({
  fields: Object.freeze(fields), danger: false, inverse,
  undo: (out) => (out.payload?.turned && !inverse(out) ? "No single step back: it opens an address too. Press the other way here, and close that address under Network." : out.payload?.turned ? (out.payload.turned === "on" ? `Keep ${label(out)} to reading again` : `Let pi write in ${label(out)} again`) : inverse(out) ? `Remove ${label(out)} again${out.payload.undo.body.close ? `, and take ${out.payload.undo.body.close.split(" ").join(" and ")} off the allow list` : ""}` : "No single step back: some machines had part of it already. Remove it machine by machine."),
  confirmLabel: (out) => (out.payload?.turned === "on" ? "Let it write" : out.payload?.turned === "off" ? "Only let it read" : `Add ${label(out)}`),
  done: (out) => out.payload?.turned ? `pi ${out.payload.turned === "on" ? "may write in" : "only reads"} ${label(out)} on ${out.target}` : `Added ${label(out)} on ${out.target}${out.payload?.named ? "" : ". No automation uses it until you turn it on there"}`,
});
export const INTEGRATION_WRITE_RULES = Object.freeze({
  "integration-add": add(["name", "url", "host", "write"]),
  "mcp-server-add": add(["name", "server", "description", "header", "readValue", "writeValue", "signInHost", "readTools", "writeTools", "allTools", "host"]),
  "integration-remove": {
    fields: Object.freeze(["name", "host", "close"]), danger: false, inverse,
    undo: (out) => (inverse(out) ? `Add ${label(out)} again` : "Add it again with the same fields."),
    confirmLabel: (out) => `Remove ${label(out)}`,
    done: (out) => `Removed ${label(out)} on ${out.target}`,
  },
});
