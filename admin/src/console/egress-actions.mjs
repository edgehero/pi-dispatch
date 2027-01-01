/**
 * The hosts jobs may reach beside the allowlist, and may never reach, changed by a person (issue #1416, REQ-OPERATOR-CONSOLE-ACTIONS,
 * REQ-EGRESS-ALLOWLIST), each an entry of the one action table, previewed, confirmed and audited under its name:
 *
 *   egress-allow    open hosts for one automation, one project or everyone
 *   egress-block    shut hosts for one project or everyone, whatever any list allows
 *   egress-remove   take hosts off one of those lists
 *   (the first two also with `levels`, for whom a person may still pick in the preview itself: `choicesOf`)
 *   egress-answer   open the hosts a question asks to reach, for the automation that asked, and answer it, in one press
 *
 * An automation's and a project's lists are triggers.json and projects.json, written through their one funnel. Everyone's are two
 * files on each machine, so they are asked of each machine's worker (`egress-lists`, INT-HOST-REQUESTS), planned there and applied
 * only while that plan holds. A machine that cannot take it is named in the preview, never skipped in silence.
 *
 * WHAT THE PREVIEW ALWAYS SAYS (the measured facts, OQ-062): a connection that is already open stays open until it ends, and a
 * change of everyone's lists may fail a few new connections for a moment while the proxy reads its rules.
 */
import { createHash } from "node:crypto";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { markOf } from "../sites-opened.mjs";
import { fileFormValueDigest } from "../file-form-fields.mjs";
import { egressNamesOf, listed, planProjectEgress, planTriggerEgress, wideWords } from "../egress-plans.mjs";
import { allowedAnswer, asksStill, hostsAsked, SITE_LEVELS } from "../egress-answer.mjs";
import { hostReasonWords } from "./host-actions.mjs";
import { plural } from "./confirm-view.mjs";
import { hrefOf } from "./addresses.mjs";
import { RUN_ID_RE } from "./panels/common.mjs";

export const EGRESS_ACTION_NAMES = Object.freeze(["egress-allow", "egress-block", "egress-remove"]);
export const EGRESS_OPEN_STAYS = "A connection that is already open stays open until it ends";
const RELOAD = "Each proxy reads its rules once for all of it: a few new connections may fail for a moment, and pi asks again";
const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const DIGEST_RE = /^[a-f0-9]{64}$/;
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const NOTHING = "Nothing was changed.";
const bad = (refusal) => ({ refusal: `${refusal} ${NOTHING}`, status: 400 });
const byOf = (ctx) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ctx.session?.name ?? "") ? ctx.session.name : "console");

/** What a body asks, for `level`, which is the body's own but for a Block pressed beside an Allow: `{ level, list, change, names, project?, index?, pageDigest?, host? }`, or a refusal. */
function askOf(name, body, level = body.level) {
  const { project, index: row, pageDigest, host, names } = body;
  const change = name === "egress-remove" ? "remove" : "add";
  const list = name === "egress-remove" ? body.list ?? (level === "automation" ? "allow" : undefined) : name === "egress-allow" ? "allow" : "block";
  if (!["everyone", "project", "automation"].includes(level)) return bad("level must be everyone, project or automation.");
  if (list !== "allow" && list !== "block") return bad("list must be allow or block.");
  if (level === "automation" && list === "block") return bad("An automation only adds hosts. Block this one for its project or for everyone.");
  // A name on a list may be taken off it whatever today's rule says of it, so a removal is judged as a block, the wider rule.
  const got = egressNamesOf(names, change === "remove" ? "block" : list);
  if (got.refusal) return got;
  const ask = { level, list, change, names: got.names };
  if (level === "project") return typeof project === "string" && PROJECT_RE.test(project) ? { ...ask, project } : bad("project must be a project's id.");
  if (level === "automation") {
    const index = typeof row === "string" && /^\d{1,6}$/.test(row) ? Number(row) : row;
    if (!Number.isSafeInteger(index) || index < 0) return bad("index must be a trigger's row number, 0 or more.");
    if (pageDigest !== undefined && (typeof pageDigest !== "string" || !DIGEST_RE.test(pageDigest))) return bad("pageDigest must be the page's 64-hex digest.");
    return { ...ask, index, pageDigest };
  }
  if (host !== undefined && host !== null && host !== "" && (typeof host !== "string" || !WORKER_NAME_RE.test(host))) return bad("host must be a worker's name.");
  return { ...ask, host: host || null };
}

/**
 * For whom a line of Network offers it (issue #1875): `levels`, names of `SITE_LEVELS` with a space between them, as the preview's own choices, so what a
 * button opens is one thing to read and to confirm. Null where the body offers none, or one. An automation that moved or changed since the page was drawn
 * is offered no more; picked, its own preview says why it can't be. Whoever sends `levels` gives no right with it: each choice is a preview of its own.
 */
export const anySiteChoice = (project) => ({ label: `Any site, for project ${project}`, small: `pi never asks ${project} for a site again` });
function choicesOf(body, ask, ctx) {
  const offered = typeof body.levels === "string" ? SITE_LEVELS.filter((level) => body.levels.split(" ").includes(level) && (level !== "automation" || ask.list === "allow")) : [];
  if (offered.length === 0) return null;
  let entry = null;
  if (offered.includes("automation")) {
    try { entry = JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8")).triggers[Number(body.index)] ?? null; } catch { /* not read, so not offered */ }
    if (entry !== null && fileFormValueDigest(entry) !== body.pageDigest) entry = null;
  }
  const said = { project: [`For project ${body.project}`, `every automation and task of ${body.project}`], automation: entry === null ? null : [`For ${automationName(entry, Number(body.index))}`, "its jobs only"], everyone: ["For everyone", "every job of every project"] };
  const rows = offered.filter((level) => said[level] !== null && (level !== "project" || PROJECT_RE.test(String(body.project)))).map((level) => ({ value: level, label: said[level][0], small: said[level][1] }));
  // Issue #1876: the last one is the switch for every public site, with a preview of its own. Where it is on already no line of that project is here.
  const any = ask.list === "allow" && rows.some((row) => row.value === "project") ? [{ value: String(body.project), act: "project-any-site", ...anySiteChoice(body.project) }] : [];
  return rows.length === 0 ? null : { name: "level", title: "For whom", picked: ask.level, rows: [...rows, ...any] };
}

/** A line's preview in its short form (`previewBarHtml`'s `inLine`): the question, one sentence, its button, the other act, and the run that asked. */
function inLineOf(ask, run) {
  const allow = ask.list === "allow", it = ask.names.length === 1 ? "it" : "them";
  return {
    title: `${allow ? "Allow" : "Block"} ${listed(ask.names)}?`, go: `${allow ? "Allow" : "Block"} ${it}`, calm: !allow || ask.level !== "everyone",
    note: allow ? `What ${ask.level === "everyone" ? "any job holds" : "its jobs hold"} can then be sent there. ${it === "it" ? "It opens" : "They open"} within 30 seconds, and you can close ${it} again.` : `No job there reaches ${it} then, whatever else allows ${it}. A connection that is open stays until it ends.`,
    instead: allow ? { action: "egress-block", label: `Block ${it} instead` } : null,
    run: typeof run === "string" && RUN_ID_RE.test(run) ? hrefOf("run", { id: run }) : null,
  };
}

/** The live machines as the fleet's snapshot has them, `{ hosts, unread }`, or null where it could not be read. */
async function machines(ctx, snapshotOf) {
  const got = await snapshotOf(ctx);
  if (!Array.isArray(got?.snapshot?.hostBudgets)) return null;
  const q = got.snapshot.queue ?? {};
  return { hosts: got.snapshot.hostBudgets.filter((h) => typeof h?.name === "string"), unread: Boolean(q.fleetDegraded) || q.registryReadInPart === true };
}

/** What a project's or an automation's list does on each machine: where its proxy does not hold lists yet, and where there is none. */
export function heldLines(read, { remove = false } = {}) {
  if (read === null) return ["Which machines hold these lists could not be read just now"];
  const of = (test) => read.hosts.filter(test).map((h) => h.name);
  const not = of((h) => Array.isArray(h.egressLists) && h.egressLists.some((l) => !["held", "stale", "unreadable"].includes(l.word)));
  const [stale, unreadable] = ["stale", "unreadable"].map((word) => of((h) => Array.isArray(h.egressLists) && h.egressLists.some((l) => l.word === word)));
  const none = of((h) => Array.isArray(h.egressLists) && h.egressLists.length === 0);
  const silent = of((h) => !Array.isArray(h.egressLists));
  return [
    ...(stale.length > 0 ? [`On ${listed(stale)} everyone's block list was changed by hand and the proxy has not read it, so ${remove ? "a job that still has a list is refused there before it starts" : "its jobs are refused there before they start"} (egress-lists-unenforced). Reload that proxy: pi-dispatch doctor there gives the command`] : []),
    ...(unreadable.length > 0 ? [`On ${listed(unreadable)} everyone's block list cannot be read, so ${remove ? "a job that still has a list is refused there before it starts" : "its jobs are refused there before they start"} (egress-lists-unenforced). pi-dispatch doctor on that machine says why`] : []),
    ...(not.length > 0 ? [`On ${listed(not)} the proxy does not hold these lists yet, so ${remove ? "a job that still has one is refused there before it starts" : "its jobs are refused there before they start"} (egress-lists-unenforced). pi-dispatch up on that machine makes its proxy again, once, which ends the connections of the jobs that run then`] : []),
    ...(none.length > 0 ? [`${listed(none)} ${none.length === 1 ? "runs" : "run"} no egress policy: jobs there reach every host, and no list holds`] : []),
    ...(silent.length > 0 ? [`${listed(silent)} ${silent.length === 1 ? "does" : "do"} not say whether ${silent.length === 1 ? "its proxy holds" : "their proxies hold"} lists: an older worker, or one that has not looked yet`] : []),
    ...(read.unread ? ["Some machines could not be read, and are not in this"] : []),
  ];
}

const REACH = "Jobs that run now have it within 30 seconds; a job on OpenShell from its next run";
const COPIES = "It holds on every machine whose worker reads this file: machines that keep their own copy need it there too";

/** What each machine's plan says, in the preview's words. */
function planLines({ list, change }, planned) {
  const said = [];
  const each = (fields, words) => {
    const byText = new Map();
    for (const { host, plan } of planned) for (const item of fields(plan)) byText.set(words(item), [...(byText.get(words(item)) ?? []), host]);
    for (const [text, hosts] of [...byText].slice(0, 8)) said.push(planned.length === hosts.length ? text : `${text} (${listed(hosts)})`);
  };
  const state = list === "allow" ? "allowed" : "blocked";
  each((p) => p.covered, ({ name, by }) => (change === "add" ? `${name} is ${state} already${by === name ? "" : `, through ${by}`}` : `${name} stays ${state}, through ${by}`));
  each((p) => p.folded, (name) => `${name} is taken off the list, since the wider name covers it: taking the wider name off later ${list === "allow" ? "shuts" : "opens"} it too`);
  each((p) => p.shut, (name) => `${name} stays blocked: everyone's block list has it, and a block wins over every allow`);
  const still = planned.filter(({ plan }) => plan.proxies.length === 0).map(({ host }) => host);
  if (still.length > 0) said.push(`No proxy runs on ${listed(still)} now: it reads the list when it starts`);
  return said;
}

const partOf = (count, all) => (count === all ? "" : `${count} of ${all} machines: `);

async function previewEveryone(ask, ctx, snapshotOf) {
  const read = await machines(ctx, snapshotOf);
  if (read === null) return { refusal: `The machines could not be read just now, so nothing was asked of one. ${NOTHING}`, status: 503 };
  const hosts = ask.host === null ? read.hosts.filter((h) => !(Array.isArray(h.egressLists) && h.egressLists.length === 0)).map((h) => h.name) : [ask.host];
  const none = ask.host === null ? read.hosts.filter((h) => !hosts.includes(h.name)).map((h) => h.name) : [];
  // A registry read in part may have missed the one that runs, so it is no proof that none does.
  if (hosts.length === 0 && read.unread) return { refusal: `Not every machine could be read just now, so nothing was asked of one. ${NOTHING}`, status: 503 };
  if (hosts.length === 0) return { refusal: `${read.hosts.length === 0 ? "No machine runs now" : "No machine that runs now has an egress policy"}, so there is no list to change. ${NOTHING}`, status: 409, noList: true };
  const input = { list: ask.list, change: ask.change, names: ask.names };
  const answers = await Promise.all(hosts.map(async (host) => ({ host, got: await ctx.a.hostRequests.askHost({ host, op: "egress-lists", phase: "plan", input, by: byOf(ctx) }) })));
  const planned = answers.filter(({ got }) => got?.state === "planned" && got.plan && got.digest).map(({ host, got }) => ({ host, digest: got.digest, plan: got.plan }));
  const same = answers.filter(({ got }) => got?.state === "unchanged").map(({ host }) => host);
  const refused = answers.filter(({ host }) => !same.includes(host) && !planned.some((p) => p.host === host)).map(({ host, got }) => ({ host, words: hostReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op: "egress-lists" }), late: got?.reason === "host-did-not-answer" }));
  if (planned.length === 0) {
    if (refused.length === 0) return { unchanged: `${listed(same)} ${same.length === 1 ? "has" : "have"} it so already; nothing was changed` };
    return { refusal: refused.map((r) => r.words).join(" "), status: refused.every((r) => r.late) ? 504 : 409 };
  }
  const names = [...new Set(planned.flatMap(({ plan }) => plan.names))];
  const verb = ask.change === "remove" ? `Take ${listed(names)} off everyone's ${ask.list} list` : `${ask.list === "allow" ? "Allow" : "Block"} ${listed(names)} for everyone`;
  const it = names.length === 1 ? "it" : "them";
  const does = ask.change === "add"
    ? (ask.list === "allow" ? `Every job may reach ${it}, on port 443 and on 80 for plain HTTP: what any job holds can be sent there` : `No job may reach ${it}, whatever any list allows`)
    : (ask.list === "allow" ? `A job reaches ${it} only where its project or automation allows ${it}` : `Every job may reach ${it} again where a list allows ${it}`);
  const stays = ask.change === "add" ? (ask.list === "allow" ? "it stays shut there" : "it stays open there where a list allows it") : "its list stays as it is";
  // An Undo asks every machine the reverse, so there is one only where that puts each back as it was.
  const whole = same.length === 0 && planned.every(({ plan }) => plan.folded.length === 0 && plan.names.length === names.length);
  return {
    target: `everyone's ${ask.list} list on ${planned.map((p) => p.host).join(", ")}`,
    payload: { input, asks: planned.map(({ host, digest }) => ({ host, digest })), undo: whole ? { list: ask.list, names, ...(ask.host === null ? {} : { host: ask.host }) } : null },
    plan: { level: "everyone", list: ask.list, change: ask.change, names },
    beforeDigest: sha(planned.map(({ host, digest }) => [host, digest])),
    afterDigest: sha(input),
    danger: (ask.change === "add") === (ask.list === "allow"),
    summary: [
      verb, does, ...(ask.change === "add" ? wideWords(names) : []),
      `On ${listed(planned.map((p) => p.host))}, asked of ${planned.length === 1 ? "its worker" : "each one's worker"}, which writes its own list and nothing else`,
      ...planLines(ask, planned),
      ...(same.length > 0 ? [`${listed(same)} ${same.length === 1 ? "has" : "have"} it so already`] : []),
      ...refused.map((r) => `${r.words} So ${stays}`),
      ...(none.length > 0 ? [`${listed(none)} ${none.length === 1 ? "runs" : "run"} no egress policy: jobs there reach every host`] : []),
      ...(read.unread ? ["Some machines could not be read, and are not in this"] : []),
      EGRESS_OPEN_STAYS, RELOAD,
    ],
  };
}

async function applyEveryone(entry, ctx) {
  const { input, asks } = entry.payload;
  const answers = await Promise.all(asks.map(async ({ host, digest }) => ({ host, got: await ctx.a.hostRequests.askHost({ host, op: "egress-lists", phase: "apply", input, expected: digest, by: byOf(ctx) }).catch(() => null) })));
  const done = answers.filter(({ got }) => got?.state === "applied" || got?.state === "unchanged");
  const said = answers.filter((a) => !done.includes(a)).map(({ host, got }) => (got === null || got.state === "unknown" ? `${host}'s worker did not say how it ended, so whether its list changed is not known: preview it again to see` : hostReasonWords(got.reason ?? "unavailable", { host, version: got.version ?? null, op: "egress-lists" }).replace(/\.$/, "")));
  if (said.length === 0) return { ok: true };
  const words = said.join(". ");
  if (done.length > 0) return { ok: true, note: words, auditNote: `${partOf(done.length, answers.length)}${words}` };
  return { invalid: `${words}.`, ...(answers.some(({ got }) => got === null || got.state === "unknown" || got.state === "partial") ? { partial: true } : {}) };
}

/** The automation on row `index` as `sites-opened` knows it again, or null where the file can't say: then nothing is kept of who opened a site for it. */
const markAt = (ctx, index) => { try { return markOf(JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8")).triggers, index); } catch { return null; } };

/** The three actions, from the table's own file action, its writers and its bounded snapshot read. */
export function makeEgressActions({ fileAction, writeProjects, writeTriggers, snapshotOf }) {
  return EGRESS_ACTION_NAMES.map((name) => {
    const files = {
      project: fileAction({ name, kind: name, build: (ask, ctx) => planProjectEgress({ params: { ...ask, id: ask.project }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs }), target: (ctx) => ctx.a.paths.projectsFile, write: writeProjects }),
      automation: fileAction({ name, kind: name, build: (ask, ctx) => planTriggerEgress({ params: ask, paths: ctx.a.paths, fs: ctx.fs }), target: (ctx) => ctx.a.paths.triggersPath, write: writeTriggers }),
    };
    return {
      ...files.project,
      needs: [...files.project.needs, "hostRequests", "fleet"],
      async preview(body, ctx) {
        const { levels, run } = name === "egress-remove" ? {} : body;
        // An automation's list only adds, so a Block pressed where an Allow was picked for one is asked for its project, else for everyone.
        const shuts = typeof levels === "string" && name === "egress-block" && body.level === "automation";
        const ask = askOf(name, body, shuts ? (levels.split(" ").includes("project") ? "project" : "everyone") : body.level);
        if (ask.refusal) return ask;
        // A line of Network asks with its choices, and reads the short form of the preview under itself.
        const shown = (out) => (typeof levels === "string" && out.plan ? { ...out, inLine: inLineOf(ask, run), choices: choicesOf(body, ask, ctx) } : out);
        if (ask.level === "everyone") return shown(await previewEveryone(ask, ctx, snapshotOf));
        const out = await files[ask.level].preview(ask, ctx);
        if (!out.plan) return out;
        return shown({ ...out, danger: (ask.change === "add") === (ask.list === "allow"), summary: [...out.summary, REACH, EGRESS_OPEN_STAYS, ...heldLines(await machines(ctx, snapshotOf), { remove: ask.change === "remove" }), COPIES], payload: { ...out.payload, level: ask.level, listed: { list: ask.list, names: out.plan.names ?? ask.names, of: ask.level === "project" ? ask.project : markAt(ctx, ask.index) } } });
      },
      async apply(entry, ctx) {
        const everyone = Array.isArray(entry.payload?.asks);
        const done = await (everyone ? applyEveryone(entry, ctx) : files[entry.payload.level].apply(entry, ctx));
        // Issue #1872: who opened a site and when, for the To dos that met it. The list is changed either way, so a write that fails is no failure of it.
        const { list, names = [], of = null } = (everyone ? entry.payload.input : entry.payload.listed) ?? {};
        if (done?.ok === true && list === "allow") {
          const where = { names, level: everyone ? "everyone" : entry.payload.level, of };
          if (name === "egress-allow") await ctx.a.sitesOpened?.opened({ ...where, by: byOf(ctx) });
          if (name === "egress-remove") await ctx.a.sitesOpened?.closed(where);
        }
        return done;
      },
    };
  });
}

/**
 * `egress-answer` (issue #1416): the hosts a question asks to reach go on its automation's list, and pi is answered that they are open.
 * Both are the actions that were there, `allow` (`egress-allow`) and the answer's own (`question-answer` for a question asked without a
 * saved conversation, `parked-answer` for one that has it), so each keeps its own checks at the preview and at the Confirm.
 *
 * THE CONFIRM LOOKS AGAIN at everything the preview stood on, right before the list is written (`look`): the question open, unanswered and
 * the same, the automation as it was, and no block on any level. A press that finds one of them changed opens no host and sends no answer.
 *
 * THE LIST FIRST, THEN THE ANSWER: an answer that says Allowed before the list holds it would be untrue. Where the answer is then refused for
 * certain (the question withdrawn or answered in the moment between), what this press put on the list goes off it again, as `egress-remove`
 * takes it off: bound to the entry as this press left it, so a change by another hand is never undone. Where whether the answer went is not
 * known, or the list changed again, the host stays open, and the bar says so and where to shut it.
 */
export function makeEgressAnswer({ allow, remove, fresh, resumed }) {
  const look = async (body, ctx) => {
    const { paths, rm } = ctx.a;
    const read = rm.readProjects({ projectsPath: paths.projectsFile, fs: ctx.fs });
    const projects = Array.isArray(read?.projects) ? read.projects : read?.missing || read?.unset ? [] : null;
    // An answer to a saved conversation is a reply on its item, which `parked-answer`'s own plan looks for.
    const inLine = async (record) => (record.mode === "resume" ? { jobId: null } : rm.questionAnswerInLine(record, { url: paths.valkeyUrl }));
    const asked = await hostsAsked({ url: paths.valkeyUrl, id: body.questionId, generation: Number(body.generation), triggersPath: paths.triggersPath, projects, dir: ctx.config?.dir ?? null, inLine, fs: ctx.fs, now: ctx.now, ...(ctx.a.redisFn ? { redisFn: ctx.a.redisFn } : {}) });
    if (asked.refusal) return asked;
    const { record, hosts, index, digestOf } = asked;
    const text = allowedAnswer(hosts);
    const says = await (record.mode === "fresh" ? fresh.preview({ questionId: record.id, generation: record.generation, text }, ctx) : resumed.preview({ jobId: record.askedRunId, text }, ctx));
    if (!says.payload) return says;
    // THE LIST OF THE RUN THAT GOES ON, and not always the asker's: a saved conversation goes on under the automation its reply goes
    // through, the one with the comment's phrase, and the worker reads that one's list for it (`makeTriggerEgress`).
    const goesOn = record.mode === "fresh" ? index : says.payload.plan?.job?.trigger?.matched?.index;
    const pageDigest = Number.isSafeInteger(goesOn) ? digestOf(goesOn) : null;
    if (pageDigest === null) return { refusal: `Which automation goes on with this is not known, so there is no list to put ${hosts.length === 1 ? "the host" : "the hosts"} on. ${NOTHING}`, status: 409 };
    const opens = await allow.preview({ level: "automation", index: goesOn, pageDigest, names: hosts }, ctx);
    if (opens.refusal) return opens;
    if (opens.plan && !asksStill({ record, index, after: opens.policyEvidence.after, triggersPath: paths.triggersPath })) {
      return { refusal: `Another automation asks the same way as the one that asked this, or it stands elsewhere in the file by now, so a change of its list would withdraw the question. Allow ${hosts.length === 1 ? "the host" : "the hosts"} for its project on Fleet > Network, then answer in your own words. ${NOTHING}`, status: 409 };
    }
    return { ...asked, says, opens, goesOn, pageDigest };
  };
  return {
    name: "egress-answer",
    kind: "egress-answer",
    paid: true,
    // The opening weighs what `egress-allow`'s does on Network, whatever the answer's run may cost.
    redOverPaid: true,
    bulk: false,
    forgetsQuestions: true,
    answers: true,
    needs: [...new Set([...allow.needs, ...(fresh.needs ?? []), ...(resumed.needs ?? [])])],
    async preview(body, ctx) {
      const got = await look(body, ctx);
      if (!got.says) return got;
      const { record, hosts, inside, index, says, opens, goesOn, pageDigest } = got;
      const it = hosts.length === 1 ? "it" : "them";
      return {
        ...says,
        // The same opening as `egress-allow`'s, so it weighs the same: an answer that opens nothing new does not.
        danger: opens.plan ? opens.danger === true : false,
        payload: { mode: record.mode, questionId: record.id, generation: record.generation, goesOn, pageDigest, opens: opens.plan ? { target: opens.target, expect: opens.expect, payload: opens.payload, beforeDigest: opens.beforeDigest, afterDigest: opens.afterDigest, back: listBack(opens)?.body ?? null } : null, says: says.payload, hosts },
        summary: [
          ...(opens.plan ? opens.summary : [`${listed(hosts)} ${hosts.length === 1 ? "is" : "are"} on this automation's list already`]),
          ...inside.map(({ whose, names }) => `${listed(names)} ${names.length === 1 ? "stays" : "stay"} blocked: ${whose} has ${names.length === 1 ? "it" : "them"}, and a block wins over every allow`),
          ...(goesOn === index ? [] : ["That is the automation the answer goes on under, and not the one that asked: its own list stays as it is"]),
          `${hosts.length === 1 ? "The host stays" : "The hosts stay"} on that automation's list, for every job of it, until a person takes ${it} off on Fleet > Network: not only for this answer`,
          // The answer's own line of its audit row is left out: this press has one row, under its own name, which the table's line says.
          ...says.summary.filter((line) => !/^Audited as /.test(line)),
        ],
      };
    },
    async apply(entry, ctx) {
      const { mode, opens, says, hosts } = entry.payload;
      const one = hosts.length === 1;
      const stopped = (why) => ({ invalid: `${why.replace(/\s*Nothing was changed\.$/, "").replace(/([^.!?])$/, "$1.")} This press opened no host and sent no answer.` });
      const now = await look(entry.payload, ctx);
      if (!now.says) return stopped(now.trail ?? now.refusal ?? "The question could not be looked at again.");
      if (JSON.stringify(now.hosts) !== JSON.stringify(hosts)) return stopped("This question asks for other hosts than the preview showed. Look at it again.");
      if (now.goesOn !== entry.payload.goesOn || now.pageDigest !== entry.payload.pageDigest) return stopped("The automation this goes on under changed since the preview, its list or another setting of it. Look at the question again.");
      if (opens !== null) {
        const opened = await allow.apply({ ...entry, ...opens }, ctx);
        // Allowed is said only of a list that was written.
        if (opened?.ok !== true) return typeof opened?.invalid === "string" && opened.partial !== true ? stopped(opened.invalid) : opened;
      }
      let answered;
      try {
        answered = await (mode === "fresh" ? fresh : resumed).apply({ ...entry, payload: says }, ctx);
      } catch (error) {
        if (opens === null) throw error;
        answered = { invalid: "sending it ended in an error", partial: true };
      }
      if (answered?.ok === true || opens === null) return answered;
      // `unreachable` is only ever an answer that was not sent, and `partial` one that may have been.
      const refused = answered?.partial !== true && (typeof answered?.invalid === "string" || answered?.unreachable === true);
      if (refused && opens.back !== null) {
        const off = await takeOffList(remove, { ...opens.back, list: "allow" }, entry, ctx);
        const reason = typeof answered.invalid === "string" ? answered.invalid.replace(/\s*Nothing was changed\.$/, "").replace(/([^.!?])$/, "$1.") : "Valkey did not answer.";
        if (off) return { invalid: `The answer was not sent: ${reason} ${one ? "The host was on the automation's list for a moment and is" : "The hosts were on the automation's list for a moment and are"} off it again.` };
      }
      const why = typeof answered?.invalid === "string" ? answered.invalid.replace(/[.\s]+$/, "") : "Valkey did not answer";
      return { invalid: `${one ? "The host is" : "The hosts are"} open: ${one ? "it is" : "they are"} on the automation's list now. ${refused ? "The answer did not go with it, and the question may still be open" : "Whether the answer went with it is not known"}: ${why}. Look at the question again, or take ${one ? "it" : "them"} off on Fleet > Network.`, partial: true };
    },
  };
}

const FIELDS = Object.freeze(["level", "project", "index", "pageDigest", "names", "host"]);
/** And for whom it may be picked in the preview (`choicesOf`), and the run to open from it. */
const OFFERED = Object.freeze([...FIELDS, "levels", "run"]);
const VERB = Object.freeze({ allow: "Allow", block: "Block" });
const hosts = (p) => plural(p.names.length, "host");
/** Whether what a press put on a list is off it again, by `egress-remove` (`remove`): bound to the entry as the press left it. */
export async function takeOffList(remove, body, entry, ctx) {
  try {
    const out = await remove.preview(body, ctx);
    return Boolean(out?.payload) && (await remove.apply({ ...entry, ...out }, ctx))?.ok === true;
  } catch {
    return false;
  }
}

/** The write that puts a list back, or null where none does (everyone's lists where a machine had some of it already). */
export function listBack(out) {
  const p = out.plan;
  const where = p.level === "project" ? { project: p.project } : p.level === "automation" ? { index: p.index, pageDigest: p.after } : out.payload?.undo ? { ...(out.payload.undo.host ? { host: out.payload.undo.host } : {}) } : null;
  if (where === null) return null;
  const body = { level: p.level, ...where, names: p.names };
  return p.change === "remove" ? { action: `egress-${p.list}`, body } : { action: "egress-remove", body: { ...body, list: p.list } };
}
const undoWords = (out) => {
  const p = out.plan;
  if (listBack(out) === null) return "No single step back: some machines had part of it already. Take the hosts off again machine by machine.";
  return p.change === "remove" ? `${VERB[p.list]} ${listed(p.names.slice(0, 3))}${p.names.length > 3 ? ` and ${p.names.length - 3} more` : ""} again` : `Take ${p.names.length === 1 ? p.names[0] : `the ${p.names.length} hosts`} off the list again`;
};
const forWhom = (p) => (p.level === "everyone" ? "everyone" : p.level === "project" ? p.project : p.row);

export const EGRESS_WRITE_RULES = Object.freeze({
  "egress-allow": { fields: OFFERED, danger: false, undo: undoWords, inverse: listBack, confirmLabel: (out) => `Allow ${hosts(out.plan)}`, done: (out) => `Allowed ${listed(out.plan.names)} for ${forWhom(out.plan)}` },
  "egress-block": { fields: OFFERED, danger: false, undo: undoWords, inverse: listBack, confirmLabel: (out) => `Block ${hosts(out.plan)}`, done: (out) => `Blocked ${listed(out.plan.names)} for ${forWhom(out.plan)}` },
  "egress-remove": { fields: Object.freeze([...FIELDS, "list"]), danger: false, undo: undoWords, inverse: listBack, confirmLabel: (out) => `Take ${hosts(out.plan)} off`, done: (out) => `Took ${listed(out.plan.names)} off the ${out.plan.list} list of ${forWhom(out.plan)}` },
});
