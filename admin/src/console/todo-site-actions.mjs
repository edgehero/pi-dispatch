/**
 * `todo-site` (issue #1745): a person lets pi read a site in place of doing a To do, in one press. The site goes on a list of allowed hosts, and the To do is
 * answered with Look it up itself, which names it. Both are the actions that were there, `egress-allow` and `todo-report`, so each keeps its own checks
 * at the preview and at the Confirm; this one is `egress-answer`'s neighbour, and holds to the same order for the same reasons.
 *
 * WHERE THE NAME COMES FROM. A ticked name is one of the record's, counted by the worker or asked for by the agent (`sitesAsked`); nothing a page sends
 * beside it is believed. The preview says where pi had it from, since a name can stand in a stranger's comment, and says so too where that is not known.
 *
 * FOR WHOM is the person's choice in the preview: the task's project, which is picked (issue #1875), the automation that works on it, or everyone. Each is that list's own
 * preview, so what it widens is said by the act that widens it.
 *
 * THE CONFIRM LOOKS AGAIN at everything the preview stood on, right before a list is written: the To do open and the same, the sites, the automation as it
 * was, and no block on any level. A press that finds one of them changed opens nothing and sends no answer. The list first, then the answer: an answer that
 * says Open to you now before the list holds it would be untrue. Where the answer is refused for certain, what this press opened is shut again.
 *
 * ANY SITE, FOR ITS PROJECT (issue #1876) is the last choice: the switch of `project-any-site` in place of a list, with what it lets out said as its own
 * preview says it. A person's pick alone: a kept page that asks for it is refused, and its card does not offer it.
 *
 * NO HOST'S NAME IS IN THE AUDIT ROW'S WORDS, nor in the comment on the item, which says that the person chose another way.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { closedSiteTrusted } from "@edgehero/pi-dispatch/closed-sites";
import { withTools } from "../tool-hosts.mjs";
import { listed } from "../egress-plans.mjs";
import { asksStill, SITE_LEVELS, sitesAsked } from "../egress-answer.mjs";
import { plural } from "./confirm-view.mjs";
import { shortRef } from "../words.mjs";
import { anySiteOffAgain } from "./any-site-actions.mjs";
import { anySiteChoice, listBack, takeOffList } from "./egress-actions.mjs";
import { LOOK_MAX, siteFrom } from "./todo-ways.mjs";

const NOTHING = "Nothing was changed.";
const sentence = (text) => String(text).replace(/\s*Nothing was changed\.$/, "").replace(/([^.!?])$/, "$1.");
/** The level that is no list: the project's switch for every public site. */
const ANY = "any-site";

export function makeTodoSite({ allow, remove, report, anySite }) {
  const look = async (body, ctx) => {
    const { paths, rm } = ctx.a;
    const read = rm.readProjects({ projectsPath: paths.projectsFile, fs: ctx.fs });
    const projects = Array.isArray(read?.projects) ? read.projects : read?.missing || read?.unset ? [] : null;
    const ticked = body.sites === undefined ? [] : Array.isArray(body.sites) ? body.sites : [body.sites];
    const asked = await sitesAsked({ url: paths.valkeyUrl, id: body.questionId, generation: Number(body.generation), ticked, typed: body.site ?? null, triggersPath: paths.triggersPath, projects, dir: ctx.config?.dir ?? null, fs: ctx.fs, now: ctx.now, ...(ctx.a.redisFn ? { redisFn: ctx.a.redisFn } : {}) });
    if (asked.refusal) return asked;
    const { record, hosts, levels, automation, project } = asked;
    const sites = withTools(asked.sites, () => rm.readStagedPackages({ globalPiDir: paths.globalPiDir, fs: ctx.fs }).packages);
    if (body.level !== undefined && body.level !== "" && !SITE_LEVELS.includes(body.level) && body.level !== ANY) return { refusal: `level must be automation, project or everyone. ${NOTHING}`, status: 400 };
    // One that names no list is for where the site is open already, if it is, and opens nothing wider.
    const on = project?.anySite !== undefined;
    const level = body.level ? body.level : asked.openAt ?? (on && (await anySite.unheld(ctx)) === null ? ANY : levels[0]);
    const pages = { refusal: `Any site is turned on by a person, for the project of this task, and never because a page asks for it. ${NOTHING}`, status: 403 };
    if (level === ANY && (project === null || (ctx.filledIn === true && !on))) return pages;
    // The answer says that the site is open, so that has to hold wherever its job lands: at the preview, and again at the Confirm.
    const unheld = level === ANY ? await anySite.unheld(ctx) : null;
    if (unheld !== null) return { refusal: `${unheld}. Open the site for project ${project.id} alone, and pi can read it there too. ${NOTHING}`, status: 409 };
    if (level !== ANY && !levels.includes(level)) return { refusal: `${level === "project" ? "This task is in no project" : "Which automation works on this is not known"} now, so the site can't open for ${level === "project" ? "one" : "it"} alone. ${NOTHING}`, status: 409 };
    const says = await report.preview({ questionId: record.id, generation: record.generation, outcome: "lookup", ...(typeof body.note === "string" ? { note: body.note } : {}), ...(body.keep !== undefined && body.keep !== null ? { keep: body.keep, rule: body.rule } : {}) }, ctx, { hosts });
    if (!says.payload) return says;
    // A report that may wait in line already would leave the site open for an answer that is refused.
    if (says.payload.plan?.lineUnread === true) return { refusal: `Whether an answer to this To do waits in line already could not be read, so no site was opened for one. Try again in a moment. ${NOTHING}`, status: 503 };
    // On the list it stands open on, nothing has to change. Everyone's is a file on each machine, and this console reads its own alone: each is asked, and only where
    // none runs is that the answer.
    const stands = level === asked.openAt;
    let opens = stands && level !== "everyone" ? {} : level === ANY ? await anySite.preview({ project: project.id, on: true }, ctx) : await allow.preview({ level, names: hosts, ...(level === "automation" ? { index: automation.index, pageDigest: automation.digest } : level === "project" ? { project: project.id } : {}) }, ctx);
    if (stands && opens.noList === true) opens = {};
    if (opens.refusal) return opens;
    // Switched off while this looked: a page may look again at what is open, and turns nothing on.
    if (level === ANY && ctx.filledIn === true && opens.plan) return pages;
    if (level === "automation" && record.mode !== "page" && opens.plan && !asksStill({ record, index: automation.index, after: opens.policyEvidence.after, triggersPath: paths.triggersPath })) {
      return { refusal: `Another automation asks the same way as the one that asked this, or it stands elsewhere in the file by now, so a change of its list would withdraw the To do. Open the site for ${project === null ? "everyone" : "its project"} instead. ${NOTHING}`, status: 409, insteadLevel: project === null ? "everyone" : "project" };
    }
    return { ...asked, sites, level, says, opens };
  };
  return {
    name: "todo-site",
    kind: "todo-site",
    paid: true,
    mayBeFree: true,
    // Opening a site weighs what `egress-allow`'s does on Network, whatever the answer's run may cost.
    redOverPaid: true,
    bulk: false,
    forgetsQuestions: true,
    answers: true,
    needs: [...new Set([...allow.needs, ...(report.needs ?? [])])],
    async preview(sent, ctx) {
      // Every field once, whatever ends the preview first.
      const { questionId, generation, sites: ticked, site, level: whomFor, note, keep, rule } = sent;
      const body = { questionId, generation, ...(ticked !== undefined ? { sites: ticked } : {}), ...(site !== undefined ? { site } : {}), ...(whomFor !== undefined ? { level: whomFor } : {}), ...(note !== undefined ? { note } : {}), ...(keep !== undefined ? { keep } : {}), ...(rule !== undefined ? { rule } : {}) };
      let got = await look(body, ctx);
      // The narrowest level that would withdraw the To do is never the one a person has to find their way out of.
      if (got.insteadLevel !== undefined && !body.level) got = await look({ ...body, level: got.insteadLevel }, ctx);
      if (!got.says) return got;
      const { record, hosts, sites, typed, inside, level, levels, automation, project, says, opens } = got;
      const one = hosts.length === 1;
      const who = typeof says.payload.plan?.resident === "string" ? says.payload.plan.resident : "pi";
      const automationSays = automation === null ? null : automationName(automation.entry, automation.index);
      const whom = { automation: automationSays, project: project === null ? null : `Project ${project.id}`, everyone: "Everyone", [ANY]: project === null ? null : `every public site, for project ${project.id}` };
      // A kept page that asks fills the field itself: what stands there was written by a job, and by no person.
      const wrote = (site) => ctx.filledIn !== true && typed.includes(site.host);
      const origins = sites.map((site) => ({ host: site.host, ...siteFrom(site, wrote(site)) }));
      const wide = opens.plan ? opens.danger === true : false;
      return {
        ...says,
        // Its project and its own automation are what the card draws calm: every line of the preview says what opens. Everyone is marked, and
        // so is a site whose name may be a stranger's, unless the person wrote it.
        danger: wide && (level === "everyone" || origins.some((from) => from.stranger)),
        // What a person picks from in the preview itself: each a list of its own.
        choices: { name: "level", title: "For whom", picked: level, rows: levels.map((key) => ({ value: key, label: whom[key], small: { automation: "its jobs only", project: `every automation and task of ${project?.id}`, everyone: "every job of every project" }[key] })).concat(project === null || ctx.filledIn === true ? [] : [{ value: ANY, ...anySiteChoice(project.id) }]) },
        payload: { ...says.payload, body: { questionId: record.id, generation: record.generation, ...(hosts.length > typed.length ? { sites: hosts.filter((host) => !typed.includes(host)) } : {}), ...(typed.length > 0 ? { site: typed.join(" ") } : {}), level, ...(typeof body.note === "string" ? { note: body.note } : {}), ...(body.keep !== undefined && body.keep !== null ? { keep: body.keep, rule: body.rule } : {}) }, says: says.payload, automation: automation === null ? null : { index: automation.index, digest: automation.digest }, opens: opens.plan ? { target: opens.target, expect: opens.expect, payload: opens.payload, beforeDigest: opens.beforeDigest, afterDigest: opens.afterDigest, ...(level === ANY ? { plan: { project: opens.plan.project, since: opens.plan.since }, back: null } : { back: listBack(opens)?.body ?? null }) } : null, hosts, level, whom: whom[level], who, resident: record.mode === "page", item: record.item ?? null, project: project?.id ?? null, origins, rule: says.payload.keep?.rule?.answer ?? null },
        summary: [
          // Of an always-on automation's To do the site opens for the one that works on the issue, so that one is named and not who asked.
          level === ANY && opens.plan ? `Let project ${project.id} reach any site, and let ${who} go on` : record.mode === "page" ? `Open ${listed(hosts)} for ${whom[level] ?? "its automation"}` : `Let ${who} read ${listed(hosts)}, for ${level === ANY ? `project ${project.id}` : whom[level] ?? "its automation"}`,
          ...origins.map(({ host, words }) => `${one ? "" : `${host}: `}${words}`),
          ...(opens.plan ? opens.summary : [level === ANY ? `Any site is on for ${project.id} already` : `${listed(hosts)} ${one ? "is" : "are"} on that list already`]),
          ...inside.map(({ whose, names }) => `${listed(names)} ${names.length === 1 ? "stays" : "stay"} blocked: ${whose} has ${names.length === 1 ? "it" : "them"}, and a block wins over every allow`),
          level === ANY ? `Any site stays on until a person switches it off, in the Settings of ${project.id} or on Fleet > Network: not only for this answer` : `${one ? "The site stays" : "The sites stay"} open until a person closes ${one ? "it" : "them"} on Fleet > Network: not only for this answer`,
          // One press has one row, under its own name, which the table's line says.
          ...says.summary.filter((line) => !/^Audited as /.test(line)),
        ],
      };
    },
    async apply(entry, ctx) {
      const { body, automation, opens, says, hosts, level } = entry.payload;
      const one = hosts.length === 1;
      const stopped = (why) => ({ invalid: `${sentence(why)} This press opened no site and sent no answer.` });
      const now = await look(body, ctx);
      if (!now.says) return stopped(now.trail ?? now.refusal ?? "The To do could not be looked at again.");
      if (JSON.stringify(now.hosts) !== JSON.stringify(hosts)) return stopped("The sites of this To do are others than the preview showed. Look at it again.");
      if (level === "automation" && (now.automation?.index !== automation?.index || now.automation?.digest !== automation?.digest)) return stopped("The automation this opens for changed since the preview, its list or another setting of it. Look at the To do again.");
      if (opens === null && now.opens.plan) return stopped(`${one ? "The site was" : "The sites were"} open at the preview and ${one ? "is" : "are"} closed by now.`);
      if (opens !== null) {
        const opened = await (level === ANY ? anySite : allow).apply({ ...entry, ...opens }, ctx);
        if (opened?.ok !== true) return typeof opened?.invalid === "string" && opened.partial !== true ? stopped(opened.invalid) : opened;
      }
      let answered;
      try {
        answered = await report.apply({ ...entry, payload: says }, ctx);
      } catch (error) {
        if (opens === null) throw error;
        answered = { invalid: "sending it ended in an error", partial: true };
      }
      if (answered?.ok === true || opens === null) return answered;
      // `unreachable` is only ever an answer that was not sent, and `partial` one that may have been.
      const refused = answered?.partial !== true && (typeof answered?.invalid === "string" || answered?.unreachable === true);
      if (refused && level === ANY && (await anySiteOffAgain(anySite, opens.plan, entry, ctx))) {
        return { invalid: `The answer was not sent: ${typeof answered.invalid === "string" ? sentence(answered.invalid) : "Valkey did not answer."} Any site was on for a moment and is off again.` };
      }
      if (refused && level !== ANY && opens.back !== null && (await takeOffList(remove, { ...opens.back, list: "allow" }, entry, ctx))) {
        return { invalid: `The answer was not sent: ${typeof answered.invalid === "string" ? sentence(answered.invalid) : "Valkey did not answer."} ${one ? "The site was open for a moment and is" : "The sites were open for a moment and are"} closed again.` };
      }
      const why = typeof answered?.invalid === "string" ? answered.invalid.replace(/[.\s]+$/, "") : "Valkey did not answer";
      if (level === ANY) return { invalid: `Any site is on for ${opens.plan.project} now. ${refused ? "The answer did not go with it, and the To do may still be open" : "Whether the answer went with it is not known"}: ${why}. Look at the To do again, or switch it off in the project's Settings. Nothing else was changed.`, partial: true };
      return { invalid: `${plural(hosts.length, "site")} ${one ? "is" : "are"} open now. ${refused ? "The answer did not go with it, and the To do may still be open" : "Whether the answer went with it is not known"}: ${why}. Look at the To do again, or close ${one ? "it" : "them"} on Fleet > Network.`, partial: true };
    },
  };
}

/**
 * `todo-look` (issue #1872): a site that stopped several To dos is open by now, and pi looks again for all of them in one press. Each is `todo-site` for that one To do, with
 * its preview and its look again at the Confirm, and it opens nothing: one that the site is not open for any more is left out and said so. A bulk act, so each has
 * its own audit row and ends by itself; the report of each is taken back on its own task.
 */
export function makeTodoLook({ site, reserveOf }) {
  return {
    name: "todo-look", kind: "todo-site", paid: true, mayBeFree: true, bulk: true, forgetsQuestions: true, answers: true, needs: site.needs,
    async preview(body, ctx) {
      const { host, questions } = body;
      if (typeof host !== "string" || host === "" || host.length > 253) return { refusal: `host must name one site. ${NOTHING}`, status: 400 };
      if (!Array.isArray(questions) || questions.length === 0 || questions.length > LOOK_MAX || !questions.every((q) => Array.isArray(q) && /^[a-f0-9]{64}$/.test(q[0]) && Number.isSafeInteger(q[1]) && [...SITE_LEVELS, ANY].includes(q[2])) || new Set(questions.map(([id]) => id)).size !== questions.length) return { refusal: `questions must name 1 to ${LOOK_MAX} To dos that met the site. ${NOTHING}`, status: 400 };
      const looked = [];
      // One after the other: each reads the lists, the record and the line, and 20 at once would crowd a slow Valkey.
      for (const [questionId, generation, level] of questions) looked.push(await site.preview({ questionId, generation, sites: [host], level }, ctx));
      const goes = looked.filter((out) => out.payload && out.payload.opens === null);
      const why = looked.find((out) => !out.payload);
      const left = looked.length - goes.length;
      if (goes.length === 0) return { refusal: why ? why.refusal ?? why.unchanged ?? `None of them can be looked at again now. ${NOTHING}` : `${host} is open for none of them now. ${NOTHING}`, status: 409 };
      // A person knows a To do by its task, and not by its record's id.
      const nameOf = (plan, item) => (typeof plan?.resident === "string" ? `A To do of ${plan.resident}${typeof item === "string" ? ` on ${shortRef(item)}` : ""}` : typeof plan?.target === "string" && plan.target !== "" ? shortRef(plan.target) : "A To do");
      const targets = goes.map((out) => ({ jobId: out.target, name: nameOf(out.payload.says?.plan, out.payload.item), payload: out.payload, reserve: out.free === true ? { free: true, dollarsMicros: 0 } : out.reserve ?? null, resident: out.payload.says?.plan?.resident ?? null }));
      const paid = targets.filter((t) => t.reserve?.free !== true);
      return {
        target: host,
        targets,
        payload: { host, count: targets.length, left, inbox: targets.filter((t) => t.resident !== null).length, names: targets.map((t) => t.name) },
        reserve: paid.length === 0 ? null : reserveOf(paid.map((t) => t.reserve)),
        ...(paid.length === 0 ? { free: true } : { holds: goes.flatMap((out) => out.holds ?? []) }),
        summary: [
          `Let pi look again on ${host}, for ${plural(targets.length, "To do")}`,
          ...goes.map((out) => String(out.about ?? out.target)),
          ...(left > 0 ? [`Left out: ${plural(left, "To do")} that ${left === 1 ? "was" : "were"} answered since, or that the site is not open for.`] : []),
          "It is open already, so no list changes. Each is answered with Look it up yourself, which names the site.",
          "Each is re-checked and answered alone.",
        ],
      };
    },
    async apply(entry, ctx) {
      const results = [];
      for (const t of entry.targets) {
        let out;
        try { out = await site.apply({ ...entry, target: t.jobId, payload: t.payload }, ctx); } catch { out = { invalid: "sending it ended in an error", partial: true }; }
        results.push(out?.ok === true ? { jobId: t.jobId, name: t.name, ok: true, ...(typeof out.jobIds?.[0] === "string" ? { sent: out.jobIds[0] } : {}) } : { jobId: t.jobId, name: t.name, ok: false, ...(out?.partial === true ? { partial: true } : {}), reason: out?.unreachable !== undefined ? "Valkey did not answer" : String(out?.invalid ?? "refused") });
      }
      return { ok: true, results };
    },
  };
}
