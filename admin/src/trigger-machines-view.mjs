/**
 * What an automation's jobs get, on each machine (issue #1359, an automation's History, `p-wahc-gets`): one row per kind
 * (pi and the image, the model, the skill, extensions, MCP servers, tools, secrets, its sandbox), what the triggers file says, each
 * machine's own answer with its mark, and what its newest run that kept a record had. The line above the table says whether a
 * machine would refuse its jobs, whether one differs, or that they are the same.
 *
 * THE SAME THREE SOURCES AS `trigger-gets-view.mjs`, and its helpers: the file, what each machine's last doctor run published, and a
 * run's record. A machine whose publication cannot say what reaches these jobs (`cannotSay`: none published, old, a newer release's,
 * or a list cut where these jobs load from) is unknown in every row it would answer, and never the same: an older release could
 * otherwise earn the word by saying nothing. Two facts are not doctor's: a machine's job image, which its beat publishes too, and
 * the providers it holds a credential for (`credProviders`, issue #1155), so those rows answer from the registry where doctor said
 * nothing. Secrets are resolved by each machine at a job's start and no machine publishes them, so that row is the file's alone.
 *
 * PURE. Nothing here judges money or policy: whether a job would be refused is said only where the worker's own word for it is
 * certain from the facts (an MCP server it names that is not on a machine, `mcp-server-unknown`; a venue a machine does not bless,
 * `backend-unblessed`; a label a machine does not hold, `host-requirement-unmet`), and each such cell names that word.
 */
import { BACKENDS } from "@edgehero/pi-dispatch/backends";
import { FORGE_MCP_SERVER_NAME } from "@edgehero/pi-dispatch/mcp-config";
import { EXCLUDABLE_TOOL_NAMES } from "@edgehero/pi-dispatch/triggers";
import { hostLoadsRow, hostPiFor, triggerLastRun } from "./loaded-words.mjs";
import { poolTitleOf } from "./pool-names.mjs";
import { TRIGGER_GETS_WORDS, cannotSay, deploymentCapOf, flowAnswer, flowRowFor, lacksFlow, listsWhole, noStagedWords, overlayLoaded, overlayServersOf, packagesLoaded } from "./trigger-gets-view.mjs";
import { listed } from "./words.mjs";

/** The card's words for the table, its marks and its line. */
export const MACHINES_WORDS = Object.freeze({
  title: "What its jobs get, on each machine",
  help: "Read from each machine's last doctor run, not from a job, beside what its newest run that kept a record had. The repository's own part is decided at the commit a job pins.",
  fileSays: "The file says",
  lastRun: "Its last run",
  same: "the same",
  onlyHere: "only here",
  unknown: "unknown",
  differs: "differs",
  notPublished: "not published by a machine",
  repositoryDecides: "the repository decides",
  sameOn: "The same on",
  kinds: "kinds",
  // The marks, as the card's table of them says each (the WorkAutomationHistory card).
  marks: Object.freeze({
    same: "as the machine beside it",
    only: "this machine alone has it, so a job gets it here and nowhere else",
    unknown: "its doctor run is missing, old or written by a newer release; never read as the same",
  }),
});

/** Each kind's row, in the card's order: its key, its label, and the run record's row that says what a run had. */
export const MACHINE_ROWS = Object.freeze([
  Object.freeze({ key: "image", label: "pi and the image", last: "pi" }),
  Object.freeze({ key: "model", label: "Model", last: "Model" }),
  Object.freeze({ key: "skill", label: "Skill", last: "Skills" }),
  Object.freeze({ key: "extensions", label: "Extensions", last: "Extensions" }),
  Object.freeze({ key: "mcp", label: "MCP servers", last: "MCP" }),
  Object.freeze({ key: "tools", label: "Tools", last: "Tools" }),
  Object.freeze({ key: "secrets", label: "Secrets", last: null }),
  Object.freeze({ key: "sandbox", label: "Its sandbox", last: null }),
]);

const code = (text) => ({ code: text });
const run = (id) => ({ run: id });
const unique = (items) => [...new Set(items)];

/** Why a machine reads unknown, in a cell's words, by `cannotSay`'s answer. */
const UNKNOWN_WHY = Object.freeze({
  holds: "it reads an older version of this file, so it holds these jobs",
  noVersion: "nothing says which version of this file it reads",
  old: "its doctor run is old",
  absent: "it has published no doctor run",
  unreachable: "its doctor run could not be read",
  unreadable: "its doctor run could not be read, or a newer release wrote it",
  partial: "its doctor run left out part of what these jobs load from",
});

/** What a model reference's provider is: the part before its first slash. */
const providerOf = (ref) => (typeof ref === "string" && ref.includes("/") ? ref.slice(0, ref.indexOf("/")) : null);

/** The models a job of this automation can be given, as `provider/model` references, with the deployment's model where it names none. */
function modelRefs(trigger, defaults) {
  if (trigger.modelSelection?.strategy === "random" && Array.isArray(trigger.modelSelection.candidates)) return unique(trigger.modelSelection.candidates);
  const provider = trigger.provider ?? defaults?.provider ?? null;
  const model = trigger.model ?? defaults?.model ?? null;
  const main = typeof provider === "string" && typeof model === "string" && !model.startsWith("role:") ? [`${provider}/${model}`] : [];
  return unique([...main, ...(Array.isArray(trigger.fallbackModels) ? trigger.fallbackModels : [])]);
}

/** The file's Model cell: the pool's kind (Fixed, Ordered, Random of 1 to 16), then its cap and its subscription allowance. */
function fileModel(trigger, defaults) {
  const pool = trigger.modelSelection?.strategy === "random" ? trigger.modelSelection.candidates ?? [] : null;
  const kind = pool !== null ? { badge: trigger.modelPool?.name ? `${poolTitleOf(trigger.modelPool.name)}, ${pool.length} models` : `Random of ${pool.length}` } : Array.isArray(trigger.fallbackModels) && trigger.fallbackModels.length > 0 ? { badge: `Ordered, ${trigger.fallbackModels.length + 1}` } : { badge: "Fixed" };
  const says = pool !== null
    ? [trigger.modelSelection.weights !== undefined ? "one choice a run, by weight" : "one choice a run, each as likely"]
    : kind.badge === "Fixed"
      ? [typeof trigger.model === "string" ? code(`${trigger.provider ? `${trigger.provider}/` : ""}${trigger.model}`) : `the deployment's model${typeof defaults?.model === "string" ? `, ${defaults.provider ? `${defaults.provider}/` : ""}${defaults.model}` : ""}`]
      : ["what it falls back to, next in line when the first is rate limited"];
  const deployed = deploymentCapOf(defaults?.maxCostUsd);
  const cap = typeof trigger.maxCostUsd === "string" ? `$${trigger.maxCostUsd} a run` : deployed !== null ? `the deployment's $${deployed} a run` : "no dollar cap of its own";
  const allowance = typeof trigger.maxSubscriptionUsd === "string" ? `; $${trigger.maxSubscriptionUsd} at list price on a plan` : "";
  const allowed = Array.isArray(trigger.models) ? `; only ${trigger.models.length} allowed` : "";
  return { badge: kind.badge, says, sub: `${cap}${allowance}${allowed}` };
}

/** A machine's facts, read from what it published, for one row: `{ says, sub, key }`, `key` what two machines are compared by; null where it cannot say. */
function cellOf(rowKey, { row, budget, trigger, defaults, sandbox, retentionHours, fileVersion }) {
  const blind = cannotSay(row, trigger, fileVersion);
  if (rowKey === "image") {
    const image = trigger.image ?? row.image ?? budget?.image ?? null;
    const pi = trigger.image ? hostPiFor(row, trigger.image) : row.image ? row.piVersion ?? null : null;
    if (image === null) return null;
    // Compared by the image alone: a tag carries its pi, and a machine that did not say its pi does not differ for that.
    return { says: trigger.image ? [pi === null ? "pi not published for it" : `pi ${pi}`] : [code(image), ...(pi === null ? [] : [` pi ${pi}`])], key: image };
  }
  if (rowKey === "model") {
    const held = Array.isArray(budget?.credProviders) ? budget.credProviders : null;
    const refs = modelRefs(trigger, defaults);
    if (held === null || refs.length === 0) return null;
    const missing = unique(refs.map(providerOf).filter((p) => p !== null && !held.includes(p)));
    const can = refs.filter((ref) => !missing.includes(providerOf(ref)));
    const says = refs.length === 1 ? (can.length === 1 ? "can run it" : "cannot run it") : `${can.length} of ${refs.length} can run`;
    return { says: [says], sub: missing.length > 0 ? `no key or sign-in for ${listed(missing)} here` : null, key: missing.join(",") };
  }
  if (rowKey === "secrets") return { says: [MACHINES_WORDS.notPublished], key: null };
  if (rowKey === "sandbox") {
    if (sandbox === null || sandbox === undefined) return null;
    if (sandbox.blessed === false) return { says: [`does not run ${sandbox.backend}`], key: `x:${sandbox.backend}`, refuses: { word: "backend-unblessed", why: `${sandbox.backend} is not a venue it runs` } };
    if (Array.isArray(sandbox.lacksLabels)) return { says: [`no label ${listed(sandbox.lacksLabels)}`], key: `l:${sandbox.lacksLabels.join(",")}`, refuses: { word: "host-requirement-unmet", why: `it does not hold ${listed(sandbox.lacksLabels)}` } };
    const serves = BACKENDS[sandbox.backend]?.serves ?? null;
    if (serves === null) return { says: [sandbox.backend ?? "its venue not published"], key: `?:${sandbox.backend}` };
    const has = [["liveTranscript", "live transcript"], ["steering", "messages"], ["recovery", "recovery"], ["sandboxShell", "a shell"]].filter(([k]) => serves[k] === "yes" || serves[k] === "image").map(([, w]) => w);
    return { says: [has.length > 0 ? listed(has) : "none of a transcript, messages, recovery or a shell"], sub: trigger.retainSandbox === false ? "keeps nothing after a run" : `kept ${retentionHours} hours after a run`, key: `${sandbox.backend}` };
  }
  if (blind !== null) return { says: [MACHINES_WORDS.unknown], sub: UNKNOWN_WHY[blind] ?? UNKNOWN_WHY.absent, key: null, unknown: true };
  if (rowKey === "skill") {
    if (typeof trigger.command === "string") return { says: ["the file decides"], key: "command" };
    if (typeof trigger.flow !== "string") return { says: ["the deployment's flow"], key: "flow" };
    if (flowRowFor(row, trigger)?.stale === true) return { says: [MACHINES_WORDS.unknown], sub: TRIGGER_GETS_WORDS.flowStale, key: null, unknown: true };
    if (lacksFlow(row, trigger)) return { says: ["found nowhere"], sub: `a job here would not find ${trigger.flow}`, key: "none", lacks: true };
    const answer = flowAnswer(row, trigger);
    if (answer === null) return { says: ["no answer for it"], key: null, unknown: true };
    const found = flowRowFor(row, trigger)?.row;
    return { says: [found?.tier === "unknown" ? MACHINES_WORDS.repositoryDecides : answer], key: answer };
  }
  if (rowKey === "extensions") {
    const names = [...packagesLoaded(row, trigger).map((p) => `${p.name} ${p.version}`), ...overlayLoaded(row, trigger).map((e) => e.name)];
    return { says: [names.length > 0 ? listed(names) : "none"], key: JSON.stringify([...names].sort()), names };
  }
  if (rowKey === "mcp") {
    const named = overlayServersOf(trigger);
    if (named.length === 0) return { says: [(trigger.mcp ?? []).includes(FORGE_MCP_SERVER_NAME) ? "the job's own forge" : "none named"], key: "none" };
    const states = named.map((name) => {
      const server = (row.mcp ?? []).find((s) => s.name === name);
      return { name, state: server === undefined ? (listsWhole(row, "mcp") ? "not installed" : MACHINES_WORDS.unknown) : server.enabled === true ? "on" : "off" };
    });
    const bad = states.filter((s) => s.state === "not installed" || s.state === "off");
    const says = named.length === 1 ? states[0].state : listed(states.map((s) => `${s.name} ${s.state}`));
    return { says: [says], key: JSON.stringify(states), ...(bad.length > 0 ? { refuses: { word: "mcp-server-unknown", why: `${listed(bad.map((s) => s.name))} ${bad.length === 1 ? "is" : "are"} ${bad.every((s) => s.state === "off") ? "off" : "not installed"} there`, fix: `Install ${listed(bad.map((s) => s.name))}, or take ${bad.length === 1 ? bad[0].name : "them"} off.` } } : {}) };
  }
  // Tools: pi's own are each machine's alike, less what the file removes; no machine publishes an extension's tools.
  const removed = new Set(trigger.excludeTools ?? []);
  return { says: [`${[...EXCLUDABLE_TOOL_NAMES].filter((name) => !removed.has(name)).length} of pi's own`], key: "tools" };
}

/** The file's cell of a row. */
function fileCell(rowKey, { trigger, defaults, viewer, defaultBackend }) {
  if (rowKey === "image") return { says: trigger.image ? [code(trigger.image)] : ["each machine's own job image"] };
  if (rowKey === "model") return fileModel(trigger, defaults);
  if (rowKey === "skill") {
    if (typeof trigger.command === "string") return { says: [code(trigger.command), ", a command, not a skill"] };
    if (typeof trigger.flow !== "string") return { says: ["the deployment's flow"] };
    const where = trigger.type === "cron" && typeof trigger.repository !== "string" ? ", in its folder" : trigger.runKind === "local" ? "" : trigger.type === "after_merge" ? ", from the repository at that commit" : ", from the issue's repository";
    return { says: [code(trigger.flow), where], sub: typeof trigger.skillsDir === "string" ? "and its skills folder" : null };
  }
  if (rowKey === "extensions") {
    if (trigger.packages === false) return { says: [noStagedWords(trigger)], sub: "the file says \"packages\": false" };
    const out = trigger.excludeExtensions ?? [];
    return { says: [out.length > 0 ? `every staged package, less ${listed(out)}` : "every staged package"] };
  }
  if (rowKey === "mcp") return { says: (trigger.mcp ?? []).length > 0 ? (trigger.mcp ?? []).flatMap((name, i) => [...(i > 0 ? [", "] : []), code(name)]) : ["none"] };
  if (rowKey === "tools") {
    const removed = [...(trigger.excludeTools ?? []), ...(trigger.excludeExtensionTools ?? [])];
    return { says: [removed.length > 0 ? `${removed.length} removed` : "none removed"], sub: removed.length > 0 ? listed(removed) : null };
  }
  if (rowKey === "secrets") {
    const n = Number.isSafeInteger(trigger.secrets) ? trigger.secrets : 0;
    const sub = viewer ? null : [typeof trigger.secretsProfile === "string" ? `profile ${trigger.secretsProfile}` : null, trigger.secretBundle === false ? "no project bundle" : "and its project's bundle, if it has one"].filter(Boolean).join("; ");
    return { says: [n > 0 ? `${n} named` : "none"], sub };
  }
  const venue = trigger.backend ?? null;
  return { says: [venue !== null ? venue : `${defaultBackend ?? "local"}, the deployment's default`], sub: [...(Array.isArray(trigger.requires) ? [`only on a machine with ${listed(trigger.requires)}`] : []), ...(trigger.retainSandbox === false ? ["no run keeps its workspace"] : [])].join("; ") || null };
}

/**
 * The table and its line, for one automation. `hosts`: the machines that run its venue (`triggerSandboxHosts`, a machine that
 * does not bless it kept, since that is a refusal to say), or null where they were not read. `budgets`: the registry's rows, for
 * each machine's image and credentials. `records`: its runs, newest first.
 */
export function triggerMachinesOf({ trigger, records = [], historyUnread = false, hostLoads = null, hosts = null, hostsUnread = false, budgets = [], defaults = {}, defaultBackend = null, fileRefused = false, fileVersion = 1, retentionHours = 24, viewer = false }) {
  const names = Array.isArray(hosts) ? hosts.map((h) => h.name) : Array.isArray(hostLoads?.hosts) ? hostLoads.hosts.map((r) => r?.name).filter((n) => typeof n === "string") : [];
  const machines = names.map((name) => ({ name, row: hostLoadsRow(hostLoads, name), budget: (Array.isArray(budgets) ? budgets : []).find((b) => b?.name === name) ?? null, sandbox: Array.isArray(hosts) ? hosts.find((h) => h.name === name) ?? null : null }));
  const last = triggerLastRun(records, hostLoads);
  const quoted = last.quoted;
  const noRun = historyUnread ? TRIGGER_GETS_WORDS.historyUnread : quoted === null && last.newest !== null ? TRIGGER_GETS_WORDS.noRecord : TRIGGER_GETS_WORDS.noRun;
  const rows = MACHINE_ROWS.map(({ key, label, last: lastKey }) => {
    const cells = machines.map((m) => {
      const cell = fileRefused && key !== "image" && key !== "sandbox" ? null : cellOf(key, { ...m, trigger, defaults, retentionHours, fileVersion });
      return cell === null ? { says: [MACHINES_WORDS.unknown], sub: fileRefused ? TRIGGER_GETS_WORDS.fileRefused : null, key: null, unknown: true } : cell;
    });
    // The marks: where two machines or more say, the most of them read plain, the rest "differs", and a name one machine alone
    // loads is said to be only there. A cell with nothing to compare (unknown, the file's alone) takes no mark.
    const compared = cells.filter((c) => c.key !== null && c.key !== undefined && c.unknown !== true);
    if (compared.length >= 2) {
      const groups = new Map();
      for (const c of compared) groups.set(c.key, [...(groups.get(c.key) ?? []), c]);
      const ranked = [...groups.values()].sort((a, b) => b.length - a.length);
      const most = ranked[0].length > (ranked[1]?.length ?? 0) || groups.size === 1 ? ranked[0] : groups.get(compared[0].key);
      for (const c of compared) {
        if (most.includes(c)) { if (c !== most[0] && c.sub == null && groups.size === 1) c.sub = MACHINES_WORDS.same; continue; }
        c.mark = "differs";
      }
      if (key === "extensions") for (const c of compared) {
        const only = (c.names ?? []).filter((name) => compared.every((o) => o === c || !(o.names ?? []).includes(name)));
        if (only.length > 0) c.sub = `${listed(only)}: ${MACHINES_WORDS.onlyHere}`;
      }
      if (key === "image") for (const c of compared) if (c.mark === "differs" && groups.get(c.key).length === 1 && c.sub == null) c.sub = MACHINES_WORDS.onlyHere;
    }
    for (const c of cells) if (c.refuses) c.mark = "refuses"; else if (c.lacks) c.mark = "lacks";
    const lastCell = key === "secrets"
      ? (quoted === null ? [noRun] : ["not kept"])
      : key === "sandbox"
        ? (quoted === null ? [noRun] : trigger.retainSandbox !== false && BACKENDS[trigger.backend ?? defaultBackend ?? "local"]?.serves?.sandboxShell === "yes" ? ["reopen with ", code(`pi-dispatch sandbox ${quoted.id}`)] : ["nothing to reopen"])
        : quoted === null ? [noRun] : (() => { const r = quoted.rows[lastKey]; return [...(Array.isArray(r?.value) ? r.value : [r?.value ?? "not kept"]), ...(r?.more ? ["; ", ...(Array.isArray(r.more) ? r.more : [r.more])] : [])]; })();
    return { key, label, file: fileCell(key, { trigger, defaults, viewer, defaultBackend }), cells, last: lastCell };
  });
  // The line above the table: a refusal first, then a machine that differs, then whether they agree.
  const refusing = machines.flatMap((m, i) => rows.map((r) => ({ host: m.name, row: r, cell: r.cells[i] })).filter((x) => x.cell.mark === "refuses"));
  const differing = machines.flatMap((m, i) => rows.map((r) => ({ host: m.name, row: r, cell: r.cells[i] })).filter((x) => x.cell.mark === "differs"));
  const lacking = machines.flatMap((m, i) => rows.map((r) => ({ host: m.name, row: r, cell: r.cells[i] })).filter((x) => x.cell.mark === "lacks"));
  const unknown = machines.filter((m, i) => rows.some((r) => r.cells[i].unknown === true && r.key !== "secrets")).map((m) => m.name);
  const line = machines.length === 0
    ? { kind: "none", says: [hostsUnread || hostLoads?.unreachable ? TRIGGER_GETS_WORDS.noHostLiveUnread : TRIGGER_GETS_WORDS.noHost] }
    : refusing.length > 0
      ? { kind: "refuses", host: refusing[0].host, word: refusing[0].cell.refuses.word, says: [`${refusing[0].cell.refuses.why}.`, ...(refusing[0].cell.refuses.fix ? [` ${refusing[0].cell.refuses.fix}`] : [])], row: refusing[0].row.label }
      : lacking.length > 0
        ? { kind: "lacks", host: lacking[0].host, says: [`${lacking[0].cell.sub}: doctor found it in no place a job looks.`], row: lacking[0].row.label }
        : differing.length > 0
          ? { kind: "differs", host: differing[0].host, says: [`${differing[0].row.label.toLowerCase()}: `, ...differing[0].cell.says], row: differing[0].row.label }
          : unknown.length === machines.length
            ? { kind: "unknown", says: [`Not known on ${listed(unknown)}: ${machines.length === 1 ? "its doctor run says nothing of these jobs" : "their doctor runs say nothing of these jobs"}`] }
            : machines.length - unknown.length === 1
              ? { kind: "one", host: machines.find((m) => !unknown.includes(m.name)).name, says: [`${machines.find((m) => !unknown.includes(m.name)).name} is the only machine that says`, ...(unknown.length > 0 ? [`; not known on ${listed(unknown)}`] : [])] }
              : { kind: "same", says: [`${MACHINES_WORDS.sameOn} ${listed(machines.filter((m) => !unknown.includes(m.name)).map((m) => m.name))}`, ...(unknown.length > 0 ? [`; not known on ${listed(unknown)}`] : [])] };
  return { hosts: machines.map((m) => m.name), rows, line, lastRun: quoted?.id ?? null, lastHost: quoted?.host ?? null, newest: last.newest?.id ?? null, noRun };
}

export { run as runPart };
