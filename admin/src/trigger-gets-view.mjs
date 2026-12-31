/**
 * What a trigger's jobs get, in words (issue #800, the TriggerEnvironment card): the one place the trigger page's card gets them.
 * Three sources, and a sentence never lets one read as another:
 *   - THE TRIGGERS FILE says what the next job gets. Each row's control is drawn from it, read once with the digest the page
 *     sends back (`readTriggerGetsEntry`), so what a person saw and what the stale check compares are one read.
 *   - WHAT EACH HOST PUBLISHED (`readHostLoadsView`) says what that host can load. A host that published nothing, whose record is
 *     old or newer than this build reads, or whose list of what matters here is cut, is unknown and never "the same": that is
 *     the one word a host on an older release could otherwise earn by saying nothing.
 *   - A RUN'S RECORD says what that run had, through `loaded-words.mjs` and no second copy of its words. It is quoted under a row as
 *     the past, by its id and host, and never fills in what the file does not say.
 *
 * PURE apart from `readTriggerGetsEntry`. No money or policy here either: whether a model fits a cap, whether a host reads a field and
 * whether a job in line is refused are the planner's to judge at the preview (`trigger-environment-plans.mjs`), so nothing on this
 * card can disagree with what the Confirm does. REJECTED: greying out a model the cap cannot pay for, which would be a second copy
 * of a rule that moves with the deployment's settings.
 */
import { COMMUNITY_AUTH_ADAPTERS } from "@edgehero/pi-dispatch/community-auth-metadata";
import * as nodeFs from "node:fs";
import { mcpNeedsSignIn, mcpTokenWords } from "./mcp-sign-ins.mjs";
import { FORGE_MCP_KINDS, FORGE_MCP_SERVER_NAME } from "@edgehero/pi-dispatch/mcp-config";
import { EXCLUDABLE_TOOL_NAMES, MCP_EXCLUDABLE_TOOL_NAMES, asWritten, mcpServerToolPattern, triggersFileVersionProblem, validateExcludeExtensionTools } from "@edgehero/pi-dispatch/triggers";
import { flowBasisOf, hostsAgree } from "@edgehero/pi-dispatch/host-loads";
import { overlayEntryNamed } from "@edgehero/pi-dispatch/loaded-record";
import { modelSelectionProblem, namedPoolOf, modelSelectionShares, modelShareText } from "@edgehero/pi-dispatch/model-ref";
import { optionalUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { hostLoadsRow, hostPiFor, sandboxFreshLine, triggerLastRun } from "./loaded-words.mjs";
import { loaderTriggers, normalizeTriggerForDisplay, readProjects } from "./read-model.mjs";
import { poolTitleOf, poolsIn, withPool } from "./pool-names.mjs";
import { triggerEntryDigest } from "./trigger-edit-core.mjs";
import { listed } from "./words.mjs";

/** The card's fixed sentences, exported so its ledger can cite each one. */
export const TRIGGER_GETS_WORDS = Object.freeze({
  title: "What its jobs get",
  how: "How a change applies",
  fileSays: "The rows say what the next job gets, from the triggers file.",
  fileRefused: "The worker refuses this file as it stands, so the rows say what it holds, not what a job gets.",
  noRun: "No run in the available history.",
  noRecord: "No run in the available history says what it loaded.",
  historyUnread: "The run history could not be read just now, so this says nothing of what its runs had.",
  repositoryPart: "The repository’s part is decided at its base commit.",
  noHost: "No live host says it can run this trigger’s jobs.",
  noLiveList: "No live host is listed just now, so these are the hosts that last published, running or not.",
  liveListUnread: "The live hosts could not be read, so these are the hosts that last published, running or not.",
  noHostLiveUnread: "The live hosts could not be read, and no host’s doctor run is published, so which hosts can run this trigger’s jobs is not known.",
  hostsUnread: "The hosts’ doctor runs could not be read, so each reads unknown, never the same.",
  repositoryExtensions: ".pi/extensions at the base commit, merge-gated. Changed in the repository, not here.",
  extensionSwitch: "Off leaves it out of these jobs by name: a staged package with its tools, skills, prompt templates and themes, an overlay extension before its code runs. A host without that name loads nothing for it.",
  extensionsMoot: "Each staged package is off with them, so it has no switch of its own: turn them on and confirm first.",
  loginPackage: "still loads for a job on a Claude login, which is refused without it",
  extensionInFile: "named in the file",
  newExtension: "A new extension, or another version, is staged first, for every trigger.",
  packagesOff: "The file says \"packages\": false, so these jobs load none of them, nor their tools, skills, prompt templates or themes.",
  packagesOn: "Off writes \"packages\": false, and none load, nor their tools, skills, prompt templates or themes.",
  packagesLoad: "Its jobs load what is staged on the host that runs them.",
  packagesLoadLess: "Its jobs load what is staged on the host that runs them, less what the file leaves out by name.",
  noExtensions: "The hosts that can say name no staged package or overlay extension.",
  noExtensionsKnown: "No host’s doctor run can say which extensions it has.",
  // Issue #988: the three rows over hosts that were not read. "No host says" is a read's answer; this is not.
  extensionsUnread: "Which extensions the hosts have is not known: their doctor runs could not be read.",
  serversUnread: "Which MCP servers the hosts have is not known: their doctor runs could not be read, and this trigger names none.",
  imageUnread: "each host’s own PI_JOB_IMAGE; which is not known: the hosts could not be read",
  serverUnread: "how it is defined is not known: the hosts could not be read",
  forgeServer: "the job’s own forge, with its own token; in no overlay",
  bringsUnknown: "what it brings is known once a run has loaded it",
  overlayBringsUnknown: "an overlay entry has no manifest, so what it brings is known once a run has loaded it",
  noServers: "The hosts that can say name no MCP server, and this trigger names none.",
  noServersKnown: "No host’s doctor run can say which MCP servers it has, and this trigger names none.",
  serverRefused: "A job on a host without a server it names, or with it off, is refused as mcp-server-unknown, before it spends; a host with no overlay or no mcp.json refuses it as mcp-config-invalid. A key a server uses must reach the job, through run.secrets in the file or a host’s PI_FORWARD_ENV, or the job is refused as mcp-secret-unmapped.",
  toolsOn: "On means not removed. powershell, grep, find and ls stay off unless an extension turns them on, so a trigger can remove them too.",
  extensionToolChip: "Off removes that tool from these jobs by name, on whichever host brings it. A chip comes from what a run recorded or what the file names, since no host publishes a tool’s name. A repository’s tools stay a count, so they have no chip here.",
  serverToolsLater: "A server’s tools are offered once this trigger names it: turn it on and confirm first.",
  lastWay: "Removing every tool that reaches a server refuses its jobs at pickup as mcp-excluded, before they spend. The preview refuses that where the file alone decides it, and warns where this host’s overlay routes it so; another host’s may route it another way.",
  jobTool: "report_progress comes with run.progress, in the Edit form: no list removes it.",
  elsewhere: "Set lower on this page, under Set by a person here: the job image, the secrets and the skills folder (run.skillsDir). Without run.image its jobs run each host’s own job image; the resolvers are on the Secrets page.",
  noScript: "Enable JavaScript to preview and confirm a change. Reading and navigation work without it.",
  readOnly: "Forms are off on this read-only console.",
  // Issue #988: the same card on a console that takes changes, where the page could not read the deployment. It said
  // the console was read-only, which it is not.
  unreadHow: "This page could not read the deployment, so it offers no change here: what a change would meet (the hosts that read the file, what runs, what waits) is not known. Reload to try again.",
  viewer: "An operator changes these on this page, with one preview and one Confirm.",
  noTool: "No tool reaches this action; dispatch_trigger_edit keeps today’s scope.",
  flowPicker: "It leaves out what is in a skills folder, or in a repository not on this host, and any other name can be typed.",
  flowStale: "answered for another version of the triggers file, so it is unknown there",
  reloadDrops: "A Confirm elsewhere on this page reloads it, and drops any change not yet written in What its jobs get.",
  othersUnread: "This page read the triggers file, and its other reads failed: the run history, the hosts and the jobs in line are unknown.",
  pillOrder: "differs in the order or kind of what it loads",
  pillHolds: "holds this file’s jobs",
  holdsRows: "The flow, the model and its cap, the staged packages and each extension, the MCP servers and the tools are in What its jobs get.",
  holdsWatch: "The flow, the model and its cap, and what its jobs can use are in What its jobs get.",
  holdsIssue: "What its jobs get says this rule starts no agent and no container.",
  notLinked: "A change made on this card is not linked to that run’s refusal.",
  unreadRow: "This page could not read this trigger’s row from the file, so it shows the last read and offers no change. Reload to try again.",
  watch: "What this card shows of a watch rule is changed with the rule itself, on Watch, so it offers no change.",
  watchLoads: "A watch rule’s job loads no staged package but the one its Claude login signs in with, no extension of the overlay’s or the repository’s and no skill of the overlay’s, and reaches no MCP server, on any host. Its tools are read, grep, find and ls, less what the file removes, and the watch’s own.",
  watchIssue: "This rule files an issue with no agent and no container, so there is nothing here to read.",
  command: "not a flow, set in the file",
  barOne: "1 change, not written yet:",
  barMany: "{n} changes, not written yet:",
});

const code = (text) => ({ code: text });
const run = (id) => ({ run: id });
const time = (ms) => ({ time: ms });

const unique = (items) => [...new Set(items)];

/**
 * This row of the file, as a person's page draws it, with the digest of those same bytes when the page draws a form. One read, so a
 * file changed between two reads cannot put a digest beside values the person never saw. The digest covers the entry's prompt and
 * secret references, so it is asked for only for an operator's form. Null where there is no row, the file cannot be read, or a newer
 * release wrote it: its entries may use fields this build cannot read, and the planner would refuse any change to it. `fileRefused`: the
 * loaders' own parser refuses those bytes, and the row still draws, since a person can come here to fix it: the write puts the version the
 * file needs. The Edit tab says first that the worker refuses it (issue #1359). Of the one read, so it holds with Valkey down too.
 * `trigger.flowBasis`: the basis of this entry as the loaders parse it (`flowBasisOf`, issue #869), which a doctor's flow row must carry to
 * answer for it, or null where they refuse the file, since then no doctor has judged this file as it stands.
 */
export function readTriggerGetsEntry({ triggersPath, index, projectsPath = null, withDigest = false, fs = nodeFs }) {
  try {
    const text = fs.readFileSync(triggersPath, "utf8");
    const doc = JSON.parse(text);
    if (triggersFileVersionProblem(doc)?.newer === true) return null;
    const entry = doc?.triggers?.[index];
    const trigger = entry === undefined ? null : withPool(normalizeTriggerForDisplay(entry), entry?.run, poolsIn(doc), namedPoolOf(entry?.run?.modelSelection) === null ? null : readProjects({ projectsPath, fs }).projects ?? null);
    if (trigger === null) return null;
    const loaded = loaderTriggers(text, triggersPath);
    return { trigger: { ...trigger, index, flowBasis: loaded === null ? null : flowBasisOf(asWritten(loaded[index])) }, fileVersion: Number.isSafeInteger(doc?.version) ? doc.version : 1, ...(withDigest ? { pageDigest: triggerEntryDigest(entry) } : {}), ...(loaded === null ? { fileRefused: true } : {}) };
  } catch {
    return null;
  }
}

/**
 * Issue #1359: the digest of every entry of the triggers file, by its index, for the switches of the Automations list, each held to
 * its entry as a trigger's own page holds its switch (`pageDigest`). One read of the file for the whole list. The list's rows are
 * the snapshot's, read a moment before, so a file changed in between gives a switch the digest of what it is now: the switch writes
 * `off` alone, and its planner reads the entry again. Null where the file cannot be read, is not a list of entries, or a newer
 * release wrote it. The digests cover each entry's prompt and secret references, so they are read for an operator's forms alone.
 */
export function readTriggerDigests({ triggersPath, fs = nodeFs }) {
  try {
    const doc = JSON.parse(fs.readFileSync(triggersPath, "utf8"));
    if (triggersFileVersionProblem(doc)?.newer === true || !Array.isArray(doc?.triggers)) return null;
    return Object.fromEntries(doc.triggers.map((entry, index) => [index, triggerEntryDigest(entry)]));
  } catch {
    return null;
  }
}

// ---- the hosts -------------------------------------------------------------------------------------------------------

/**
 * Why this host's row can say nothing of this trigger's jobs, or null. Only a part this trigger would load from counts. First, whether it reads the file at all, by the version its worker
 * publishes: the planner stops a change that needs more than a live worker reads, and a hand edit is not stopped, so a host can sit behind a file with every other fact agreeing. `holds`:
 * it reads less, and holds this file's jobs (`newer-release`). `noVersion`: nothing says, a worker from before the field or one not on the live list. Nothing to ask of a file at 1, which every release reads.
 */
export function cannotSay(row, trigger, fileVersion) {
  if (fileVersion > 1) {
    if (row.triggersVersion === undefined || row.triggersVersion === null || row.triggersVersion === "") return "noVersion";
    if (!(Number(row.triggersVersion) >= fileVersion)) return "holds";
  }
  if (row.state === "old") return "old";
  if (row.state !== "current") return row.why ?? "absent";
  const blind = (part) => (row.unread ?? []).includes(part) || (row.more?.[part] ?? 0) > 0;
  if (blind("skills")) return "partial";
  if (trigger.packages !== false && blind("packages")) return "partial";
  if (row.overlayExtensionsAllowed === true && blind("extensions")) return "partial";
  const named = overlayServersOf(trigger);
  if (named.length > 0 && (blind("mcp") || blind("keys") || (row.mcp ?? []).some((server) => named.includes(server.name) && server.where === null))) return "partial";
  return null;
}

/** The servers this trigger names that an overlay must define: `forge` is the job's own, on no host's list. */
export const overlayServersOf = (trigger) => (trigger.mcp ?? []).filter((name) => name !== FORGE_MCP_SERVER_NAME);

/** The packages a login signs in with (issue #1840). `"packages": false` keeps every other staged package out of a job, and one of these stays with a job on such a login, unless the file leaves it out by name. */
export const LOGIN_PACKAGES = new Set(Object.values(COMMUNITY_AUTH_ADAPTERS).filter((row) => row.community).map((row) => row.package));
/** What is left of the staged packages under `"packages": false`: only what a Claude login signs in with, and not that either where the file leaves it out by name. */
export function noStagedWords(trigger) {
  const out = [...LOGIN_PACKAGES].filter((name) => (trigger.excludeExtensions ?? []).includes(name));
  if (out.length === LOGIN_PACKAGES.size) return "no staged package";
  return `no staged package but a Claude login's own${out.length === 0 ? "" : `, and not ${listed(out)}`}`;
}
/** Which of this host's packages a job of this trigger loads whatever it signs in with: none where it withholds them, and never one it leaves out by name. */
export const packagesLoaded = (row, trigger) => (trigger.packages === false ? [] : (row.packages ?? []).filter((pkg) => !(trigger.excludeExtensions ?? []).includes(pkg.name)));
/** Which of this host's overlay entries a job of this trigger loads, by the runner's own reading of a name (`overlayEntryNamed`). */
export const overlayLoaded = (row, trigger) => (row.overlayExtensionsAllowed === true ? (row.extensions ?? []).filter((entry) => !(trigger.excludeExtensions ?? []).some((name) => overlayEntryNamed(name, entry.name))) : []);

/** What a job of this trigger gets on this host, each fact keyed so two hosts can be compared and worded so a pill can say it. */
function hostFacts(row, trigger) {
  const facts = new Map();
  for (const pkg of packagesLoaded(row, trigger)) facts.set(`p:${pkg.name} ${pkg.version}`, `${pkg.name} ${pkg.version}`);
  for (const entry of overlayLoaded(row, trigger)) facts.set(`o:${entry.name}`, `${entry.name}, from its overlay`);
  for (const name of row.skills ?? []) facts.set(`s:${name}`, `skill ${name}`);
  for (const name of overlayServersOf(trigger)) if ((row.mcp ?? []).some((server) => server.name === name && server.enabled === true)) facts.set(`m:${name}`, name);
  return facts;
}

/**
 * This host's record, cut to what reaches a job of this trigger, for `hostsAgree`: its packages unless it withholds them, the overlay's
 * extensions where the host allows them, its skills, the servers it names and its own flow's answer. So "the same" is asked of the one rule
 * every other surface uses, and it is about what these jobs get. REJECTED: asking it of the whole record, where another trigger's flow or a
 * server this one never names would deny "the same" over what no job of this trigger touches. A server it does not name has its own row, and
 * that row says the server is not on for these jobs and what turning it on would meet (`mcpRow`), so the pill and the row do not disagree.
 */
function agreeRow(row, trigger) {
  const named = overlayServersOf(trigger);
  return {
    state: "current",
    unread: [],
    more: {},
    overlayExtensionsAllowed: true,
    extensions: overlayLoaded(row, trigger),
    skills: row.skills ?? [],
    mcp: (row.mcp ?? []).filter((server) => named.includes(server.name) && server.enabled === true),
    packages: packagesLoaded(row, trigger),
    // Its answer for the file as it is, without the basis: two hosts that answer for it hold the same one, and a host on a release before
    // #869 holds none, which would otherwise be a difference no job meets.
    flows: [flowRowFor(row, trigger)?.row].filter(Boolean).map((found) => ({ trigger: found.trigger, flow: found.flow, tier: found.tier, package: found.package, repo: found.repo })),
  };
}

/** How a host defines a server: the same four facts the MCP row says of it, so the pill and the row cannot disagree. */
const serverDefinition = (server) => JSON.stringify([server.transport, server.where, server.exposure, server.keys]);

export const FLOW_TIER_WORDS = Object.freeze({ repository: "from the repository", trigger: "from its skills folder", overlay: "from the overlay", none: "in no tier", unknown: "in no tier a host can see" });

/**
 * Doctor's row for this trigger's flow on this host, read against the file as this page read it (issue #869): `{ row }` where it answers
 * for the trigger as the file has it now, `{ stale: true }` where doctor judged another version of the trigger, or null where it has no row
 * for this flow. A row carries the basis of the fields it was judged from (`flowBasisOf`, `FLOW_INPUT_FIELDS`), and it answers only where
 * that is `trigger.flowBasis`, the basis of this page's own parse of the file, so an edit to any of those fields leaves that host with no
 * answer. A row at this trigger's position for another flow is stale too where it carries a basis other than this one: the flow was
 * renamed after that run, and the basis says so, where the name alone read as a flow that run never saw. REJECTED: matching on the
 * trigger's position and flow name alone, as before, which kept the answer for the file as it was: a flow found in a skills folder the
 * file no longer names, or found nowhere while packages were withheld, after the file loaded them again. A row from a doctor before #869
 * has no basis, and is read the older way, with the two cases a row shows of itself (#847).
 */
export function flowRowFor(row, trigger) {
  if (typeof trigger.flow !== "string") return null;
  const here = (row.flows ?? []).filter((entry) => entry.trigger === trigger.index);
  const found = here.find((entry) => entry.flow === trigger.flow);
  // An equal basis on another name is this file's own row for a flow that failed the skill charset (`flow: null`): no answer, and not stale.
  if (!found) return here.some((entry) => typeof entry.basis === "string" && entry.basis !== trigger.flowBasis) ? { stale: true } : null;
  if (typeof found.basis === "string") return found.basis === trigger.flowBasis ? { row: found } : { stale: true };
  // Doctor never answers this of a package the file leaves out (`flowTierOf`), so such a row is from before that was written: no answer for the file as it is.
  if (found.tier === "package" && (trigger.excludeExtensions ?? []).includes(found.package)) return null;
  // Nor of a package tier under `"packages": false` (issue #847): no package loads, so that answer is for the file as it was.
  if (found.tier === "package" && trigger.packages === false) return null;
  return { row: found };
}

/** Where doctor found this trigger's flow on this host, or null when it has no answer for the file as it is (`flowRowFor`). */
export function flowAnswer(row, trigger) {
  const found = flowRowFor(row, trigger)?.row;
  if (!found) return null;
  return found.tier === "package" ? `from ${found.package ?? "a staged package"}` : FLOW_TIER_WORDS[found.tier] ?? null;
}

/**
 * Whether doctor looked everywhere a job of this trigger would and found this flow nowhere: `none` with the repository's own answer `absent`,
 * so its folder is on this host and said so (`flowTierOf`). A forge's repository is not on a host, so its row is `unknown`, and a host that
 * could not read a tier demotes `none` to `unknown` before it publishes: each of those may still find it, and neither is said to lack it.
 * REJECTED: `none` alone, which trusts the one word to imply the other when the reader's parse takes any pair of them.
 */
export function lacksFlow(row, trigger) {
  // Of a row that answers for the file as it is (`flowRowFor`): a `none` judged before an edit is no reason to say a job would go without it.
  const found = flowRowFor(row, trigger)?.row;
  return found?.tier === "none" && found.repo === "absent";
}

/**
 * One pill per host: `{ name, tone, icon, word }`. A pill must not say what the rows beneath it contradict, so "the same" needs two or more
 * hosts that can say, `hostsAgree` true of what reaches this trigger's jobs (`agreeRow`), and what it does not compare, the image and its pi,
 * alike too. A host alone has nothing to be the same as, and REJECTED is "the same" there: it would read a one-host deployment and a host
 * beside three silent ones as proof. Each difference is said by what a host has over another, what it goes without, what it runs and how it
 * defines a server. A host with no answer for the flow, or no image to read, is said as that: not known to differ, and not the same. A host
 * whose doctor found the flow nowhere says so whoever agrees with it, and alone or beside silent hosts as much as beside others: hosts that all
 * lack it do agree, and REJECTED is "the same" there, over jobs that would not find what they are told to run. `liveList`: whether these rows are the
 * live hosts'. Where they are only who last published (every worker stopped, or the fleet not read yet), a stopped host's record is still in date, so
 * one row proves nothing about how many hosts there are, and "the only host" is a claim only the live list can back.
 */
function hostPills(rows, trigger, liveList, fileVersion) {
  const named = overlayServersOf(trigger);
  const known = rows.filter((row) => cannotSay(row, trigger, fileVersion) === null).map((row) => ({ row, facts: hostFacts(row, trigger), flow: trigger.flow === null ? null : flowAnswer(row, trigger), lacksFlow: lacksFlow(row, trigger) }));
  // A server it names is what its jobs ask for, so going without one is said even where every host does.
  const everything = new Map([...named.map((name) => [`m:${name}`, name]), ...known.flatMap(({ facts }) => [...facts])]);
  const flows = unique(known.map(({ flow }) => flow).filter((flow) => flow !== null));
  const imageOf = (row) => (row.image ? `${row.image}${row.piVersion ? ` with pi ${row.piVersion}` : ""}` : null);
  const images = unique(known.map(({ row }) => imageOf(row)));
  const definitions = new Map(named.map((name) => [name, unique(known.flatMap(({ row }) => (row.mcp ?? []).filter((server) => server.name === name && server.enabled === true).map(serverDefinition)))]));
  const agree = hostsAgree(known.map(({ row }) => agreeRow(row, trigger)));
  return rows.map((row) => {
    const mine = known.find((entry) => entry.row === row);
    if (!mine) return cannotSay(row, trigger, fileVersion) === "holds" ? { name: row.name, tone: "attention", icon: "attention", word: TRIGGER_GETS_WORDS.pillHolds } : { name: row.name, tone: "unknown", icon: "minus", word: "unknown" };
    if (known.length === 1 && !mine.lacksFlow) return { name: row.name, tone: "plain", icon: "info", word: rows.length === 1 && liveList ? "the only host" : "the only one known" };
    const also = [...mine.facts.entries()].filter(([key]) => known.some(({ facts }) => !facts.has(key))).map(([, word]) => word);
    const without = [...everything.entries()].filter(([key]) => !mine.facts.has(key)).map(([, word]) => word.replace(", from its overlay", ""));
    const redefined = named.filter((name) => definitions.get(name).length > 1 && (row.mcp ?? []).some((server) => server.name === name && server.enabled === true));
    const image = trigger.image ? null : imageOf(row);
    const flowSays = flows.length > 1 || mine.lacksFlow;
    const differs = [
      also.length > 0 ? `also ${listed(also)}` : null,
      without.length > 0 ? `without ${listed(without)}` : null,
      ...redefined.map((name) => `${name} defined differently`),
      flowSays && mine.flow !== null ? `its flow ${mine.flow}` : null,
      images.length > 1 && image !== null ? `runs ${image}` : null,
    ].filter(Boolean);
    // Beside a host with no answer, one with an answer says what it is and claims nothing of the other.
    const flowSaid = trigger.flow === null ? null : mine.flow === null ? "no answer for its flow" : !flowSays && known.some(({ flow }) => flow === null) ? `its flow ${mine.flow}` : null;
    const unsaid = [flowSaid, !trigger.image && image === null ? "its image unknown" : null].filter(Boolean);
    if (differs.length > 0) return { name: row.name, tone: "attention", icon: "attention", word: [...differs, ...unsaid].join("; ") };
    if (unsaid.length > 0) return { name: row.name, tone: "plain", icon: "minus", word: unsaid.join("; ") };
    return agree === true ? { name: row.name, tone: "ok", icon: "done", word: "the same" } : { name: row.name, tone: "attention", icon: "attention", word: TRIGGER_GETS_WORDS.pillOrder };
  });
}

/** How old each host's answer is, and why the rest have none. A sentence per kind, so a fleet's worth of hosts stays one line. */
function hostsNote(rows, trigger, hostLoads, liveList, fileVersion, liveHostsUnread = false) {
  if (hostLoads?.unreachable) return [TRIGGER_GETS_WORDS.hostsUnread];
  const by = (why) => rows.filter((row) => cannotSay(row, trigger, fileVersion) === why).map((row) => row.name);
  const known = rows.filter((row) => cannotSay(row, trigger, fileVersion) === null);
  const parts = known.length > 0 ? ["What each host’s last doctor run published: ", ...known.flatMap((row, at) => [...(at > 0 ? [", "] : []), `${row.name} at `, time(row.at)]), ". "] : [];
  const sentences = [
    liveList ? null : liveHostsUnread ? TRIGGER_GETS_WORDS.liveListUnread : TRIGGER_GETS_WORDS.noLiveList,
    by("holds").length > 0 ? `${listed(by("holds"))} ${by("holds").length === 1 ? "reads this file only below version" : "read this file only below version"} ${fileVersion}, so ${by("holds").length === 1 ? "it holds this file’s jobs until it is upgraded" : "they hold this file’s jobs until they are upgraded"}.` : null,
    by("noVersion").length > 0 ? `Unknown, because nothing says which version of this file ${by("noVersion").length === 1 ? "it reads" : "they read"}: ${listed(by("noVersion"))}.` : null,
    by("absent").length > 0 ? `${listed(by("absent"))} ${by("absent").length === 1 ? "has" : "have"} published none, so ${by("absent").length === 1 ? "it reads" : "they read"} unknown, never the same.` : null,
    by("unreachable").length > 0 ? `${listed(by("unreachable"))} could not be read, so ${by("unreachable").length === 1 ? "it reads" : "they read"} unknown.` : null,
    by("unreadable").length > 0 ? `Unknown, because the doctor record could not be read, or a newer release wrote it: ${listed(by("unreadable"))}.` : null,
    by("old").length > 0 ? `Unknown, because the doctor record is old: ${listed(by("old"))}.` : null,
    by("partial").length > 0 ? `Unknown, because the doctor record left out part of what this trigger loads from: ${listed(by("partial"))}.` : null,
    (hostLoads?.more ?? 0) > 0 ? `${hostLoads.more} more ${hostLoads.more === 1 ? "host was" : "hosts were"} not read.` : null,
  ].filter(Boolean);
  return [...parts, ...(sentences.length > 0 ? [`${sentences.join(" ")} `] : []), TRIGGER_GETS_WORDS.repositoryPart];
}

// ---- the rows --------------------------------------------------------------------------------------------------------

/** The picker's catalog: the priced models of the providers this trigger and the deployment use. Anything else can still be typed, and the preview judges it. */
export const MODEL_CHOICES_MAX = 200;
const PROVIDER_CHOICES_MAX = 64;
const FLOW_CHOICES_MAX = 200;

/**
 * The deployment's job cap, as written, where it is an amount; else null. `readTriggerEditor` fills its fact tables' words in where no layer
 * sets one, a value the worker refuses at boot could be anything typed into the wrong field, and an editor that could not be read has no
 * value at all, so each is asked of the parser the worker uses. REJECTED: truthiness, which drew "the deployment's $no per-job dollar cap",
 * and "the deployment sets none" for the rest, which holds of one of those three. What a blank means for a job there is the preview's to
 * say, from what the worker would read.
 */
export function deploymentCapOf(value) {
  try {
    return optionalUsdMicros(value, "maxCostUsd") === null ? null : value;
  } catch {
    return null;
  }
}

function modelRow({ trigger, defaults, modelChoices }) {
  const allowed = defaults?.models;
  const inUse = unique([trigger.provider, defaults?.provider, ...[...(trigger.models ?? []), ...(trigger.fallbackModels ?? []), ...(trigger.modelSelection?.candidates ?? [])].map((ref) => String(ref).split("/")[0])].filter(Boolean));
  const catalog = (Array.isArray(modelChoices) ? modelChoices : []).filter((ref) => typeof ref === "string" && ref.includes("/"));
  const refs = catalog.filter((ref) => inUse.includes(ref.split("/")[0])).slice(0, MODEL_CHOICES_MAX);
  const cap = trigger.maxCostUsd ?? null;
  const deploymentCap = deploymentCapOf(defaults?.maxCostUsd);
  // Issue #996: a weighted pool's shares of the whole pool, in whole percent, the doctor's rule; null for a pool without weights,
  // which reads as it always did.
  const shares = (trigger.modelSelection?.weights !== undefined || trigger.modelSelection?.agents !== undefined) && modelSelectionProblem(trigger.modelSelection) === null ? modelSelectionShares(trigger.modelSelection) : null;
  // Issue #1683: of a shared pool this row says the name and its models; the pool itself is changed on its own page, never in this form.
  const pool = trigger.modelPool === undefined ? null : `${trigger.modelPool.name}${typeof trigger.modelPool.scope === "string" && trigger.modelPool.scope !== "default" ? ` of ${trigger.modelPool.scope}` : ""}`;
  const sharesText = shares === null ? null : shares.map(({ ref, share }) => `${ref} ${modelShareText(share)}`).join(", ");
  return {
    mode: pool !== null ? "shared" : trigger.modelSelection?.strategy === "random" ? "random" : trigger.fallbackModels?.length ? "fallback" : "fixed",
    candidates: pool !== null ? [] : trigger.modelSelection?.candidates ?? [],
    ...(pool === null ? {} : { poolTitle: poolTitleOf(pool), pool: trigger.modelPool.name }),
    // Only for a weighted pool, so an unweighted one's row keeps its keys: each candidate's weight, which the form keeps on a save
    // for the candidates that stay, and the shares in words for the hint.
    ...(shares === null || pool !== null ? {} : { weights: { ...trigger.modelSelection.weights }, ...(trigger.modelSelection.agents === undefined ? {} : { agents: trigger.modelSelection.agents }), sharesText }),
    provider: trigger.provider ?? "",
    model: trigger.model ?? "",
    cap: cap ?? "",
    deployment: { provider: defaults?.provider ?? null, model: defaults?.model ?? null },
    capHint: deploymentCap !== null ? `Blank uses the deployment’s $${deploymentCap}; a trigger can only lower it.` : "Blank means no cap of its own.",
    // Issue #1008: the list-price allowance for subscription calls, the trigger's alone (no deployment value behind it).
    allowance: trigger.maxSubscriptionUsd ?? "",
    allowed: trigger.models ?? [],
    fallbacks: trigger.fallbackModels ?? [],
    allowedNone: Array.isArray(allowed) ? `The deployment’s list applies: ${allowed.join(", ")}.` : "Any model is allowed.",
    providers: unique(catalog.map((ref) => ref.split("/")[0])).slice(0, PROVIDER_CHOICES_MAX),
    models: unique(refs.map((ref) => ref.slice(ref.indexOf("/") + 1))),
    refs,
    read: [
      trigger.modelPool?.missing === true ? `the shared pool ${pool}, which is not in the file` : trigger.modelSelection?.strategy === "random" ? `random choice from${pool === null ? "" : ` the shared pool ${pool}`}: ${sharesText ?? trigger.modelSelection.candidates.join(", ")}` : trigger.model ? `${trigger.provider ? `${trigger.provider} / ` : ""}${trigger.model}` : `the deployment’s model${defaults?.model ? `, ${defaults.provider ? `${defaults.provider} / ` : ""}${defaults.model}` : ""}`,
      pool !== null ? "allowed: the pool's own models" : trigger.models ? `allowed: ${trigger.models.join(", ")}` : Array.isArray(allowed) ? "the deployment’s allowed list" : "any model allowed",
      trigger.fallbackModels ? `fallbacks: ${trigger.fallbackModels.join(", ")}` : "no fallback",
      isNoLimit(cap) ? (deploymentCap !== null ? `no limit of its own, so the deployment’s $${deploymentCap} cap` : "no dollar limit") : cap !== null ? `$${cap} cap` : deploymentCap !== null ? `the deployment’s $${deploymentCap} cap` : "no cap of its own",
      // Only when set, so a trigger without one reads as it always did.
      ...(trigger.maxSubscriptionUsd !== undefined && trigger.maxSubscriptionUsd !== null ? [`$${trigger.maxSubscriptionUsd} subscription allowance`] : []),
    ].join(" · "),
  };
}

/**
 * The flow picker's suggestions: what the file says, what this console can list and each host's overlay skills. Not complete, and the how panel
 * says so (`flowPicker`). A skills folder is a folder on each host, and no reader of this page or publication lists it. REJECTED: reading the
 * trigger's `run.skillsDir` here, which would add a filesystem read of a path in the file to a page load, on the console's host, to offer names
 * the host that runs the job may not have.
 */
function flowRow({ trigger, rows, editor }) {
  const offered = [...(trigger.flow ? [{ name: trigger.flow, from: "as the file says" }] : []), ...(editor?.flows ?? []).map((entry) => ({ name: entry.name, from: entry.tier === "packages" ? "a staged package" : entry.tier === "overlay" ? "the overlay" : "the repository" })), ...rows.flatMap((row) => (row.skills ?? []).map((name) => ({ name, from: `${row.name}’s overlay` })))];
  const seen = new Set();
  const choices = offered.filter((entry) => !seen.has(entry.name) && seen.add(entry.name)).slice(0, FLOW_CHOICES_MAX);
  const groups = new Map();
  const silent = [];
  const stale = [];
  for (const row of rows) {
    if (trigger.flow === null || row.state !== "current") continue;
    if (flowRowFor(row, trigger)?.stale === true) {
      stale.push(row.name);
      continue;
    }
    const word = flowAnswer(row, trigger);
    if (word === null) silent.push(row.name);
    else groups.set(word, [...(groups.get(word) ?? []), row.name]);
  }
  const unknown = rows.filter((row) => row.state !== "current").map((row) => row.name);
  const lacking = rows.filter((row) => row.state === "current" && lacksFlow(row, trigger)).map((row) => row.name);
  const said = [
    ...[...groups].map(([word, names]) => `${listed(names)} ${names.length === 1 ? "finds" : "find"} ${trigger.flow} ${word}`),
    // Issue #869: an answer judged before a change to what the flow is found by. One sentence for one host or many, so it reads alike,
    // and none promises a later answer: a spent one-shot, a file the loaders refuse or a host whose own triggers file differs gets none.
    stale.length > 0 ? `${listed(stale)} ${TRIGGER_GETS_WORDS.flowStale}` : null,
    // No "yet": a flow that fails the skill charset, or a spent one-shot, never gets one.
    silent.length > 0 ? `${listed(silent)} ${silent.length === 1 ? "has" : "have"} no answer for it` : null,
    unknown.length > 0 ? `${listed(unknown)} ${unknown.length === 1 ? "has" : "have"} no answer to read` : null,
  ].filter(Boolean);
  return {
    command: trigger.command ?? null,
    flow: trigger.flow ?? "",
    choices,
    doctor: said.length > 0 ? `${said.join("; ")}.` : null,
    lacking: lacking.length > 0 ? `As doctor last read it, a job on ${listed(lacking)} would not find ${trigger.flow}: it is not at the repository’s HEAD, nor in any other tier this trigger loads from.` : null,
    forge: trigger.runKind !== "local" && Boolean(trigger.forge),
    skillsDir: trigger.skillsDir ?? null,
  };
}

/** Whether this host's row lists this part whole, so a name not on it is one the host does not have. */
export const listsWhole = (row, part) => row.state === "current" && !(row.unread ?? []).includes(part) && !((row.more?.[part] ?? 0) > 0);

/** Which hosts have this, as a person reads it: `staged on a and b, unknown on c`, or `said` in place of the first part. A list cut short still proves what is on it. */
function whereWords(rows, part, holds, word, said = null) {
  const has = rows.filter((row) => row.state === "current" && holds(row)).map((row) => row.name);
  const lacks = rows.filter((row) => listsWhole(row, part) && !holds(row)).map((row) => row.name);
  const unknown = rows.filter((row) => !has.includes(row.name) && !lacks.includes(row.name)).map((row) => row.name);
  return [said ?? (has.length > 0 ? `${word} on ${listed(has)}` : null), lacks.length > 0 ? `not on ${listed(lacks)}` : null, unknown.length > 0 ? `unknown on ${listed(unknown)}` : null].filter(Boolean).join(", ");
}

/** Where a name the file holds and no host shows is not: only a host that lists both kinds whole can say that of a name that could be either. */
function nowhereWords(rows) {
  const lacks = rows.filter((row) => listsWhole(row, "packages") && listsWhole(row, "extensions")).map((row) => row.name);
  const unknown = rows.filter((row) => !lacks.includes(row.name)).map((row) => row.name);
  return [lacks.length > 0 ? `not on ${listed(lacks)}` : null, unknown.length > 0 ? `unknown on ${listed(unknown)}` : null].filter(Boolean).join(", ");
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** What a run's record says one extension brought. Its own words: the card's sentence and the record's counts are never mixed up. */
function broughtWords(source) {
  if (!source) return null;
  const parts = [source.tools > 0 ? plural(source.tools, "tool") : null, source.skills > 0 ? plural(source.skills, "skill") : null, source.prompts > 0 ? plural(source.prompts, "prompt template") : null].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

/**
 * A name as `run.excludeExtensions` takes it for this overlay entry, when the file does not already spell it: the shortest the runner's own rule (`overlayEntryNamed`) reads as this entry, which means
 * every entry of that name, on each host. REJECTED: a second regex here, which drifts from what a job leaves out.
 */
export function overlayStem(segment) {
  for (let end = 1; end < segment.length; end += 1) if (overlayEntryNamed(segment.slice(0, end), segment)) return segment.slice(0, end);
  return segment;
}

/**
 * The other names on this list that can mean an entry `name` means, by the same rule: `git-guard` and `git-guard.ts` both take `git-guard.ts`. The loader takes both, and each is its own switch, so
 * taking one off the list leaves out what the other still means. This is of the names and needs no host's list, so a sentence built on it is true of every host.
 */
export const alsoNaming = (list, name) => list.filter((other) => other !== name && (overlayEntryNamed(other, name) || overlayEntryNamed(name, other)));

/**
 * One row per NAME, since a name is what a switch sends and it means every extension of that name: a package and an overlay entry that share one are one row, and two hosts on two
 * versions of a package are one row saying so. Two names in the file that mean one entry are two rows, since each is on the list until it is taken off, and each says the other is there. REJECTED: a row per version, each with a switch, which would send one name twice, and the loader refuses that. A name the file holds
 * keeps the file's spelling and its row whether or not any host shows it, so nothing in the list falls off on an edit of the rest. Under the file's `"packages": false` a package's
 * switch is moot, so it has none (`moot`), and one the file names keeps its box, disabled and unticked, so an edit of the rest sends that name back as it was.
 */
function extensionsRow({ trigger, rows, last, records = [], historyUnread = false, hostLoads = null, hostsUnread = false }) {
  const known = rows.filter((row) => row.state === "current");
  const inFile = trigger.excludeExtensions ?? [];
  const withheld = trigger.packages === false;
  const groups = new Map();
  const groupOf = (value) => {
    if (!groups.has(value)) groups.set(value, { value, versions: new Set(), segments: new Set() });
    return groups.get(value);
  };
  for (const pkg of [...known.flatMap((row) => row.packages ?? [])].sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))) groupOf(pkg.name).versions.add(pkg.version);
  const overlay = unique(known.flatMap((row) => (row.extensions ?? []).map((entry) => entry.name))).sort();
  for (const segment of overlay) {
    // Every name in the file that means this entry says where it is: the second spelling of one entry is held by the same hosts, as `extensionsNotHere` reads it.
    const naming = inFile.filter((name) => overlayEntryNamed(name, segment));
    for (const value of naming.length > 0 ? naming : [overlayStem(segment)]) groupOf(value).segments.add(segment);
  }
  for (const name of inFile) groupOf(name);
  // Issue #847: the NEWEST RUN THAT LOADED this extension, of the kind asked (a package at a version, or an overlay entry),
  // not the newest run alone: a row switched off is left out of every run after, and quoting only the newest said "known
  // once a run has loaded it" one run later of an extension a run had loaded. One that brought nothing countable (a hook
  // alone) says so rather than reading as unloaded.
  const said = (Array.isArray(records) ? records : []).map((record) => triggerLastRun([record], hostLoads).quoted).filter(Boolean);
  const brought = (name, { kind, version = null }) => {
    for (const run of [last, ...said].filter(Boolean)) {
      const row = (run.sources ?? []).find((source) => source.kind === kind && source.name === name && (version === null || source.version === version));
      if (row) return `${broughtWords(row) ?? "no tool, skill or prompt template"}, as ${run.id} loaded it`;
    }
    return null;
  };
  const items = [...groups.values()].map(({ value, versions, segments }) => {
    const on = !inFile.includes(value);
    const staged = [...versions];
    const entries = [...segments];
    const holdsPackage = (row) => (row.packages ?? []).some((entry) => entry.name === value);
    const holdsEntry = (row) => (row.extensions ?? []).some((entry) => segments.has(entry.name));
    const forLogin = withheld && LOGIN_PACKAGES.has(value);
    const moot = withheld && staged.length > 0 && entries.length === 0 && !forLogin;
    const off = known.filter((row) => holdsEntry(row) && row.overlayExtensionsAllowed !== true).map((row) => row.name);
    const hostsOn = (version) => known.filter((row) => (row.packages ?? []).some((entry) => entry.name === value && entry.version === version)).map((row) => row.name);
    const stagedWhere = staged.length === 0 ? null : whereWords(rows, "packages", holdsPackage, "staged", staged.length === 1 ? null : staged.map((version) => `${version} on ${listed(hostsOn(version))}`).join(", "));
    // Issue #847: what a recorded run brought is quoted switched off too, since that is when a person decides to turn it on,
    // and where no run has loaded it the row says that is not known yet, never only where it is staged. Under
    // `"packages": false` only the overlay entries of the name would load, so only theirs is quoted.
    const fromEntries = () => entries.map((segment) => brought(segment, { kind: "overlay" })).find((words) => words !== null) ?? null;
    const quoted = (() => {
      if (withheld && entries.length === 0) return null;
      if (staged.length === 0 || withheld) return fromEntries();
      const running = staged.find((version) => brought(value, { kind: "package", version }) !== null);
      if (running === undefined) return fromEntries();
      return `${staged.length > 1 ? `${running}: ` : ""}${brought(value, { kind: "package", version: running })}`;
    })();
    const also = inFile.includes(value) ? alsoNaming(inFile, value) : [];
    // Two rows of one file name would read alike, and the words on each switch are its own name.
    const named = staged.length > 0 ? `${value} ${listed(staged)}` : entries.length > 0 && also.length === 0 ? entries.join(", ") : value;
    const sub = [
      staged.length === 0 && entries.length === 0 ? [TRIGGER_GETS_WORDS.extensionInFile, nowhereWords(rows)].filter(Boolean).join("; ") : null,
      stagedWhere,
      entries.length > 0 ? whereWords(rows, "extensions", holdsEntry, "in the overlay") : null,
      off.length > 0 ? `its overlay extensions off on ${listed(off)}` : null,
      also.length > 0 ? `the file also names ${listed(also)}` : null,
      forLogin ? TRIGGER_GETS_WORDS.loginPackage : null,
      quoted,
      // Not said where the history could not be read: the card says so once, and a failed read is not "no run".
      quoted === null && !historyUnread && !(withheld && entries.length === 0) && (staged.length > 0 || entries.length > 0) ? (staged.length > 0 && !withheld ? TRIGGER_GETS_WORDS.bringsUnknown : TRIGGER_GETS_WORDS.overlayBringsUnknown) : null,
    ].filter(Boolean).join(" · ");
    return { value, name: named, on, moot, sub, backOn: also.length > 0 ? `${value} off the list` : `${value} back on` };
  });
  const morePackages = known.reduce((total, row) => total + (row.more?.packages ?? 0) + (row.more?.extensions ?? 0), 0);
  return { packagesOn: !withheld, anyLeftOut: inFile.length > 0, items, more: morePackages, none: items.length === 0, noneWord: known.length > 0 ? TRIGGER_GETS_WORDS.noExtensions : hostsUnread ? TRIGGER_GETS_WORDS.extensionsUnread : TRIGGER_GETS_WORDS.noExtensionsKnown };
}

/**
 * How the hosts define a server. Two definitions are a difference in what these jobs get only where this trigger names the server, and the pill
 * says so then. Where it does not, the jobs do not use it and their pills do not compare it, so the row says that, and what it would mean to
 * turn it on. REJECTED: "defined differently by host" there, a line that read as the contradiction of "the same" above it.
 */
function serverWords(rows, named) {
  const defined = rows.map((row) => row.server);
  const same = new Set(defined.map((server) => JSON.stringify([server.transport, server.where, server.exposure, server.keys]))).size === 1;
  if (!same) return named ? "defined differently by host" : "not on for these jobs; turning it on would differ by host";
  const [{ transport, where, exposure, keys }] = defined;
  return [transport, where, exposure, keys.length > 0 ? `uses ${listed(keys)} by name` : null].filter(Boolean).join(" · ");
}

function mcpRow({ trigger, rows, overlayServers, hostsUnread = false, signIns = null }) {
  const forge = trigger.runKind !== "local" && FORGE_MCP_KINDS.includes(trigger.forge);
  const named = trigger.mcp ?? [];
  const published = rows.flatMap((row) => (row.state === "current" ? (row.mcp ?? []) : []).map((server) => server.name));
  const local = (overlayServers ?? []).map((server) => server?.name).filter((name) => typeof name === "string");
  const names = unique([...named, ...published.sort(), ...local.sort(), ...(forge ? [FORGE_MCP_SERVER_NAME] : [])]);
  const items = names.map((name) => {
    if (name === FORGE_MCP_SERVER_NAME) return { name, on: named.includes(name), sub: TRIGGER_GETS_WORDS.forgeServer, tag: "", lacks: false };
    const defined = rows.filter((row) => row.state === "current" && !(row.unread ?? []).includes("mcp")).flatMap((row) => (row.mcp ?? []).filter((server) => server.name === name).map((server) => ({ host: row.name, server })));
    const on = defined.filter(({ server }) => server.enabled === true).map(({ host }) => host);
    const off = defined.filter(({ server }) => server.enabled !== true).map(({ host }) => host);
    const lacking = rows.filter((row) => listsWhole(row, "mcp") && !(row.mcp ?? []).some((server) => server.name === name)).map((row) => row.name);
    const unknown = rows.filter((row) => !on.includes(row.name) && !off.includes(row.name) && !lacking.includes(row.name)).map((row) => row.name);
    const tag = [on.length > 0 ? listed(on) : null, off.length > 0 ? `off on ${listed(off)}` : null, lacking.length > 0 ? `not on ${listed(lacking)}` : null, unknown.length > 0 ? `unknown on ${listed(unknown)}` : null].filter(Boolean).join("; ");
    const signIn = (signIns?.servers ?? []).find((s) => s.server === name);
    return { name, on: named.includes(name), needsSignIn: named.includes(name) && mcpNeedsSignIn(signIn), sub: [defined.length > 0 ? serverWords(defined, named.includes(name)) : hostsUnread ? TRIGGER_GETS_WORDS.serverUnread : "no host says how it is defined", mcpTokenWords(signIn, named.includes(name))].filter(Boolean).join(" · "), tag, lacks: off.length + lacking.length > 0 };
  });
  return { items, none: items.length === 0, noneWord: rows.some((row) => row.state === "current") ? TRIGGER_GETS_WORDS.noServers : hostsUnread ? TRIGGER_GETS_WORDS.serversUnread : TRIGGER_GETS_WORDS.noServersKnown };
}

/** Whether the file takes this name: a chip for one it refuses (pi's own, a server's, one pi-dispatch gives some jobs) could only end in a refusal, so that one is shown and not switched. */
function takesToolName(name) {
  try {
    validateExcludeExtensionTools({}, { excludeExtensionTools: [name] }, "", "");
    return true;
  } catch {
    return false;
  }
}

function toolsRow({ trigger, last }) {
  const removed = trigger.excludeTools ?? [];
  const chip = (name, label = name) => ({ name, label, on: !removed.includes(name) });
  const own = [...EXCLUDABLE_TOOL_NAMES].map((name) => chip(name));
  const servers = trigger.mcp ?? [];
  const offered = new Set([...EXCLUDABLE_TOOL_NAMES]);
  const serverChips = servers.length === 0 ? [] : [...servers.map((name) => chip(mcpServerToolPattern(name), `all of ${name}’s tools`)), ...[...MCP_EXCLUDABLE_TOOL_NAMES].map((name) => chip(name))];
  for (const entry of serverChips) offered.add(entry.name);
  // An entry nothing above offers would vanish from the list on any edit of it, so it stays a chip. The loader refuses such a file, so this is a display's belt.
  const other = removed.filter((name) => !offered.has(name)).map((name) => chip(name));
  // No host publishes a tool's name: only a run knows them, so each is said as that run's. What came with the staged packages does not reach a
  // job of a trigger that withholds them now, or leaves that extension out by name, whatever that run had. `report_progress` is the file's: `run.progress`, and no record's.
  const leftOut = trigger.excludeExtensions ?? [];
  const removedByName = trigger.excludeExtensionTools ?? [];
  const reachable = (last?.tools ?? []).filter((group) => (group.kind === "package" ? trigger.packages !== false && !leftOut.includes(group.from) : !leftOut.some((name) => overlayEntryNamed(name, group.from))));
  // One box per name: two extensions can register one tool, the name means both, and a list holding it twice is refused. The second shows it, and the first's box says for both.
  const drawn = new Set();
  const fromExtensions = reachable.map((group) => ({
    heading: `${group.from}${group.kind === "overlay" ? " in its overlay" : ""}, as ${last.id} loaded it${last.host ? ` on ${last.host}` : ""}`,
    chips: group.names.map((name) => {
      const switched = takesToolName(name) && !drawn.has(name);
      if (switched) drawn.add(name);
      // A name in either list takes the tool whoever registered it: pi matches exclusions by name, and only the second is this chip's to switch.
      return { name, label: name, on: !removedByName.includes(name) && !removed.includes(name), switched };
    }),
  }));
  // A name the file holds and no chip above offers stays a chip, or it would fall off the list on an edit of the rest: a tool the file removes is on no later run's record.
  const otherTools = removedByName.filter((name) => !drawn.has(name)).map((name) => ({ name, label: name, on: false }));
  return { own, servers, serverChips, other, fromExtensions, otherTools, jobTool: trigger.progress === true };
}

/** Each host's image and pi, as it beats them out, or what the file names instead. */
function imageRow({ trigger, rows, hostsUnread = false }) {
  if (trigger.image) {
    const pis = unique(rows.map((row) => hostPiFor(row, trigger.image)).filter(Boolean));
    return { words: [code(trigger.image), `, as run.image names it${pis.length === 1 ? `, with pi ${pis[0]}` : ""}`] };
  }
  const groups = new Map();
  for (const row of rows) {
    const key = row.image ? `${row.image}${row.piVersion ? ` with pi ${row.piVersion}` : ""}` : "unknown";
    groups.set(key, [...(groups.get(key) ?? []), row.name]);
  }
  if (groups.size === 0) return { words: [hostsUnread ? TRIGGER_GETS_WORDS.imageUnread : "each host’s own PI_JOB_IMAGE; no host says which"] };
  return { words: [...groups].flatMap(([word, names], at) => [...(at > 0 ? ["; "] : []), ...(word === "unknown" ? [`unknown on ${listed(names)}`] : [code(word), ` on ${listed(names)}`])]) };
}

// ---- the card --------------------------------------------------------------------------------------------------------

/**
 * Everything the card says, for one trigger. `liveHosts`: the names of the live hosts able to run it, or null where no live host is
 * known, and then what the hosts last published says who they are; `liveHostsUnread` says that is because the live hosts could not be read (issue #962), which is not "none is listed". `records`: this trigger's runs, newest first; `historyUnread` says the
 * read failed, which is not a trigger with no runs. `fileRefused`: the worker's own parser refuses the file these rows are read from. `fileVersion`: the version that file says it is.
 */
export function triggerGetsOf({ trigger, records = [], historyUnread = false, hostLoads = null, liveHosts = null, liveHostsUnread = false, defaults = {}, editor = null, modelChoices = [], overlayServers = [], mcpSignIns = null, fileRefused = false, fileVersion = 1 }) {
  // A watch rule's job loads nothing a host publishes (`watch-runtime.mjs`'s `packages: false`, `run-container.mjs`'s closed overlay, the runner's `watchReadOnly` loader): no pill and no doctor's answer can say what it gets.
  const watch = trigger.type === "watch";
  const liveList = liveHosts !== null;
  const names = liveHosts ?? (Array.isArray(hostLoads?.hosts) ? hostLoads.hosts.map((row) => row?.name).filter((name) => typeof name === "string") : []);
  const rows = names.map((name) => hostLoadsRow(hostLoads, name));
  // The hosts were not read (issue #988): their doctor runs did not answer, or the live hosts could not be read and no
  // publication names any. A row that would say "no host says" then says the read failed.
  const hostsUnread = Boolean(hostLoads?.unreachable) || (!liveList && liveHostsUnread);
  const last = triggerLastRun(records, hostLoads);
  const quoted = last.quoted;
  const noRun = historyUnread ? TRIGGER_GETS_WORDS.historyUnread : TRIGGER_GETS_WORDS.noRun;
  const fileWord = fileRefused ? TRIGGER_GETS_WORDS.fileRefused : TRIGGER_GETS_WORDS.fileSays;
  const under = (label) => {
    if (quoted === null) return [last.newest === null ? noRun : TRIGGER_GETS_WORDS.noRecord];
    const row = quoted.rows[label];
    return [`Last run${quoted.host ? ` on ${quoted.host}` : ""}, `, run(quoted.id), ": ", ...(Array.isArray(row?.value) ? row.value : [row?.value ?? "not kept"]), ...(row?.more ? ["; ", ...(Array.isArray(row.more) ? row.more : [row.more])] : []), "."];
  };
  const quote = quoted === null
    ? [fileWord, " ", last.newest === null ? noRun : "Its last run, ", ...(last.newest === null ? [] : [run(last.newest.id), `: ${last.newest.said}`])]
    : [fileWord, " Under each is what ", run(quoted.id), `, its ${last.newest.id === quoted.id ? "last run" : "newest run that says what it loaded"}, had${quoted.host ? ` on ${quoted.host}` : ""}.`, ...quoted.notes.map((note) => ` ${note}`), ...(last.newest.id === quoted.id ? [] : [" The last it started, ", run(last.newest.id), `: ${last.newest.said}`])];
  return {
    fileRefused,
    // Of a file the worker refuses, a comparison of what its jobs get compares nothing a job gets: the file may be fixed any way, and a service may be running its last good one.
    pills: fileRefused ? rows.map((row) => ({ name: row.name, tone: "unknown", icon: "minus", word: "unknown" })) : hostPills(rows, trigger, liveList, fileVersion),
    hostsNote: rows.length === 0 ? (hostLoads?.unreachable ? [TRIGGER_GETS_WORDS.hostsUnread] : !liveList && liveHostsUnread ? [TRIGGER_GETS_WORDS.noHostLiveUnread] : [TRIGGER_GETS_WORDS.noHost]) : hostsNote(rows, trigger, hostLoads, liveList, fileVersion, liveHostsUnread),
    quote,
    problems: quoted?.problems ?? {},
    record: quoted?.record ?? null,
    last: { Model: under("Model"), Skills: under("Skills"), Extensions: under("Extensions"), MCP: under("MCP"), Tools: under("Tools"), pi: under("pi") },
    model: modelRow({ trigger, defaults, modelChoices }),
    flow: { ...flowRow({ trigger, rows, editor }), ...(watch ? { doctor: null, lacking: null } : {}) },
    extensions: extensionsRow({ trigger, rows, last: quoted, records, historyUnread, hostLoads, hostsUnread }),
    mcp: mcpRow({ trigger, rows, overlayServers, hostsUnread, signIns: mcpSignIns }),
    tools: toolsRow({ trigger, last: quoted }),
    image: imageRow({ trigger, rows, hostsUnread }),
    secrets: { profile: trigger.secretsProfile ?? null, count: trigger.secrets ?? 0, optedOut: trigger.secretBundle === false },
  };
}

/** What a fresh sandbox's Flow and MCP servers rows say (issue #847), in their own words. */
export const SANDBOX_FRESH_WORDS = Object.freeze({
  noFlow: "This trigger names no flow.",
  flowStale: "its last doctor run answered for another version of the triggers file",
  flowLabel: "Flow",
  mcpLabel: "MCP servers",
});

/** Whether a host's row lists this part whole, an old row as well as a current one: a name not on it is one the host lacks. */
const freshListsWhole = (row, part) => !(row.unread ?? []).includes(part) && !((row.more?.[part] ?? 0) > 0);

/**
 * Where a job of this trigger would find its flow on this host, from its last doctor run, in the trigger page's own words
 * (`flowAnswer`, `FLOW_TIER_WORDS`), so the two pages cannot say it two ways. A sandbox is prepared for a forge trigger
 * only, whose repository is on no host, so doctor never answered its repository tier: a tier it found is named with the
 * trigger page's caveat that the repository comes first, and one it found nowhere a host can see is unknown, never
 * absent. Unknown too where doctor has no answer for this flow (the row was cut to fit, or the flow was named after that run), or answered
 * for another version of the file (`flowRowFor`).
 */
function freshFlowWords(row, trigger) {
  if (trigger.flow === null) return SANDBOX_FRESH_WORDS.noFlow;
  const who = `a job of ${trigger.called} on this host`;
  const at = flowRowFor(row, trigger);
  // Issue #869: judged before a change to what the flow is found by. It says no more: a later run need not answer either, as for a
  // spent one-shot, a file the loaders refuse or a host whose own triggers file differs.
  if (at?.stale === true) return `Whether ${who} would find ${trigger.flow} is unknown: ${SANDBOX_FRESH_WORDS.flowStale}.`;
  const word = flowAnswer(row, trigger);
  if (word === null) return `Whether ${who} would find ${trigger.flow} is unknown: its last doctor run has no answer for it.`;
  const tier = at.row.tier;
  if (tier === "none" || tier === "unknown") return `Whether ${who} would find ${trigger.flow} is unknown: doctor found it ${word}, and the repository, which is on no host, may hold it.`;
  if (tier === "repository") return `${who.charAt(0).toUpperCase()}${who.slice(1)} would find ${trigger.flow} ${word}.`;
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} would find ${trigger.flow} ${word}, unless the repository holds it at its base commit, which comes first.`;
}

/**
 * The MCP servers this trigger names, against what this host's last doctor run published (its overlay's `mcp.json`): on,
 * switched off, not there, or unknown where the list could not be read or was cut. Null when the trigger names none.
 * Tools stay out: no host publishes a tool's name.
 */
function freshMcpWords(row, named) {
  if (!Array.isArray(named) || named.length === 0) return null;
  const on = [];
  const off = [];
  const lacking = [];
  const unknown = [];
  let forge = false;
  for (const name of named) {
    if (name === FORGE_MCP_SERVER_NAME) {
      forge = true;
      continue;
    }
    const server = (row.mcp ?? []).find((entry) => entry.name === name);
    if (server) (server.enabled === true ? on : off).push(name);
    else (freshListsWhole(row, "mcp") ? lacking : unknown).push(name);
  }
  // Off or missing, a job here is refused before it spends (`serverRefused`): said once, after both.
  const refused = [off.length > 0 ? `${listed(off)} switched off here` : null, lacking.length > 0 ? `${listed(lacking)} not on this host` : null].filter(Boolean);
  const said = [
    on.length > 0 ? `${listed(on)} on this host` : null,
    // The reason is not named: a host with no mcp.json publishes the same empty list, and its jobs are refused as
    // mcp-config-invalid rather than mcp-server-unknown (`serverRefused`). Either way, before it spends.
    refused.length > 0 ? `${refused.join(" and ")}, so a job there is refused before it spends` : null,
    unknown.length > 0 ? `${listed(unknown)} unknown here` : null,
    forge ? `${FORGE_MCP_SERVER_NAME}: ${TRIGGER_GETS_WORDS.forgeServer}` : null,
  ].filter(Boolean);
  return `${said.join("; ")}.`;
}

/**
 * What a fresh sandbox's "What opens" says of a host (issue #847): `[[label, parts], ...]` for `ui.facts`. The first row is
 * `sandboxFreshLine`'s. Where the host published a doctor run, a Flow row and, when the trigger names any, an MCP servers
 * row follow; where it did not, the first row alone, as before, since the rest would only repeat that it is unknown.
 */
export function sandboxFreshRows({ hostLoads, host, triggerIndex, called = `trigger ${triggerIndex + 1}`, flow = null, flowBasis = null, mcp = [], withholdsPackages = false, excludes = [], image = null }) {
  const rows = [[`On ${host}`, sandboxFreshLine({ hostLoads, host, triggerIndex, called, withholdsPackages, excludes, image, mcp })]];
  const row = hostLoadsRow(hostLoads, host);
  if (row.state === "unknown") return rows;
  const named = typeof flow === "string" && flow !== "" ? flow : null;
  // An old publication is no answer for these two, as the trigger page reads it ("has no answer to read"): the first row
  // still says what that run published, and that it is old.
  if (row.state !== "current") {
    rows.push([SANDBOX_FRESH_WORDS.flowLabel, [named === null ? SANDBOX_FRESH_WORDS.noFlow : `Whether a job of ${called} on this host would find ${named} is unknown: its last doctor run is old.`]]);
    const listedNames = (mcp ?? []).filter((name) => typeof name === "string");
    if (listedNames.length > 0) rows.push([SANDBOX_FRESH_WORDS.mcpLabel, [`${listed(listedNames)} unknown here: its last doctor run is old.`]]);
    return rows;
  }
  rows.push([SANDBOX_FRESH_WORDS.flowLabel, [freshFlowWords(row, { index: triggerIndex, called, flow: named, excludeExtensions: excludes, packages: withholdsPackages ? false : undefined, flowBasis })]]);
  const mcpWords = freshMcpWords(row, mcp);
  if (mcpWords !== null) rows.push([SANDBOX_FRESH_WORDS.mcpLabel, [mcpWords]]);
  return rows;
}
