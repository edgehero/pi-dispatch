/**
 * The portfolio manager, set up and turned off from Spend's Budget split (issue #1361, `docs/portfolio-manager.md`): what a person
 * did by copying `examples/portfolio-manager/`, editing three files and running `valkey-cli DEL`, as one preview and one Confirm.
 *
 * SETTING IT UP writes, in this order, only what is missing: its flow with the person's priorities, in `portfolio-manager/` beside the
 * triggers file; the project its own runs are paid from, with its folder as a member; that project's floor in the envelope, with plans
 * allowed from the portfolio job; and last its weekly schedule. The order is the safety: nothing can start before the schedule is
 * there, and a set-up that stops half way is finished by setting it up again, since each step that is done already is skipped.
 *
 * WHERE THE PRIORITIES ARE. In the flow's own folder, not in the person's repository: the console makes no commit in it. The flow reads
 * them there first and falls back to `/workspace/priorities.md`, where the example keeps them.
 *
 * TURNING IT OFF has three steps, each its own press: delete its schedule (`trigger-delete`), stop every plan (`envelope-set`,
 * delegation off), and remove the split (`split-remove`, here). The last deletes the split and its digest in Valkey, and only while
 * no machine names an envelope: a machine that still does would refuse its jobs, or write the split again.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatMicros, parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { NO_ENVELOPE_FINGERPRINT } from "@edgehero/pi-dispatch/allocation";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { escapeInterpreted } from "./panel.mjs";
import { overlayFs, starterFolderRefusal } from "./starter-apply.mjs";

export const MANAGER_NAME = "portfolio-manager";
export const MANAGER_PATTERN = "0 6 * * 1";
export const MANAGER_CHANNELS = Object.freeze(["none", "github", "webhook"]);
export const MANAGER_FIELDS = Object.freeze(["folder", "project", "floorUsd", "priorities", "channel", "repo", "issue", "secret", "model"]);
const PRIORITIES_MAX = 20_000;
/** What a plan may do where the envelope says nothing yet: at most 25 of 100 points a step, one a day, for two weeks. */
const PLAN_LIMITS = Object.freeze({ maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 });
const TASK = "Plan this week's budget split and report it. Follow the steps of the flow in order.";
const NOTHING = "Nothing was changed.";
const FLOW_FILES = Object.freeze(["SKILL.md", "report.mjs"]);
const HERE = fileURLToPath(new URL(".", import.meta.url));
/** Where the flow's files are: the example itself in the repository, and `manager/` beside the published bundle, its copy (`build.mjs`). */
export const MANAGER_FLOW_DIRS = Object.freeze([join(HERE, "../../examples/portfolio-manager/.pi/skills/portfolio-manager"), join(HERE, "../manager")]);

const text = (v) => (typeof v === "string" ? v.trim() : "");
const said = (v) => escapeInterpreted(String(v));
const usd = (micros) => `$${formatMicros(micros)}`;
const refuse = (refusal, status = 400) => ({ refusal, status });
const sha = (v) => createHash("sha256").update(v).digest("hex");
/** A writer's refusal without its own frame and without the file's path, which the sentence around it has said. */
const bare = (v) => String(v).replace(/^rejected: /, "").replace(/\. Nothing was written$/, "").split(": /")[0];
const ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** What a person must not paste: the token or the address itself, which would then stand in the triggers file. */
const RAW_SECRET_RE = /^(?:gh[pousr]_|github_pat_|glpat-|xox[a-z]-|https?:\/\/)/i;

/** The priorities a form opens with: a section per project of the envelope, as the example has them. */
export function prioritiesStart(projects) {
  return `# Priorities\n\n${projects.map((id) => (id === "_other" ? "## _other\n\n- Jobs in no project. Nothing planned.\n- Minimum weight: 0\n" : `## ${id}\n\n- Goal this month:\n- Deadlines: none.\n- On fire: nothing.\n- Minimum weight: 1\n`)).join("\n")}`;
}

function flowFiles(dirs, fs) {
  for (const dir of dirs) {
    try {
      return FLOW_FILES.map((name) => ({ name, text: fs.readFileSync(join(dir, name), "utf8") }));
    } catch {
      // the next place
    }
  }
  return null;
}

function readText(fs, path) {
  try {
    return { text: fs.readFileSync(path, "utf8") };
  } catch (error) {
    return error?.code === "ENOENT" ? { text: null } : { unreadable: true };
  }
}

/** The form's answers, checked: `{ asked }` or a refusal. */
function askedOf(body) {
  const folder = text(body.folder);
  if (!folder.startsWith("/") || folder.includes("\0") || folder.length > 1024) return refuse("Name the folder it runs in, as a whole path that starts with /.");
  const project = text(body.project) || null;
  if (project !== null && !ID_RE.test(project)) return refuse("A project's id is up to 32 small letters, digits and dashes.");
  let floorMicros;
  try { floorMicros = parseUsdMicros(text(body.floorUsd), "the floor"); } catch { return refuse("The floor is an amount in dollars, such as 5 or 2.50."); }
  if (!(floorMicros > 0)) return refuse("The floor must be above $0: it is what keeps the manager running when a plan gives its project nothing.");
  const priorities = typeof body.priorities === "string" ? body.priorities.replace(/\r\n?/g, "\n").trim() : "";
  if (priorities === "") return refuse("Say what matters, a section for each project. The manager follows it.");
  if (priorities.length > PRIORITIES_MAX) return refuse(`The priorities are at most ${PRIORITIES_MAX} characters.`);
  if (priorities.startsWith("---")) return refuse("Leave out the part between --- lines: where the report goes has fields of its own.");
  const channel = text(body.channel) || "none";
  if (!MANAGER_CHANNELS.includes(channel)) return refuse("The report goes to an issue, to a webhook, or nowhere.");
  const [repo, issue, secret] = [text(body.repo), text(body.issue), text(body.secret)];
  if (channel === "github" && (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo) || !/^[1-9]\d{0,8}$/.test(issue))) return refuse("For a report on an issue, name its repository as owner/name and its number.");
  if (channel !== "none" && secret === "") return refuse(`Say where the ${channel === "github" ? "token" : "webhook's address"} is kept: the reference your secret resolver reads.`);
  if (RAW_SECRET_RE.test(secret)) return refuse("That is the secret itself. Give the reference your secret resolver reads, such as op://ops/report/token: what stands here is written in the triggers file.");
  return { asked: { folder, project, floorMicros, priorities, channel, repo, issue, secret, model: text(body.model) || null } };
}

/**
 * `makePortfolioManager({ rm, plans, paths, env, fs, versions })` -> `{ plan(body), write(body, digest), readSplit(), removeSplit(split) }`.
 * `rm` and `plans` are the read model and the planners every other writer of these files uses, so each file is judged by its own rules.
 */
export function makePortfolioManager({ rm, plans, paths, env = {}, fs = nodeFs, versions = undefined, now = Date.now, flowDirs = MANAGER_FLOW_DIRS }) {
  const base = () => join(dirname(paths.triggersPath), MANAGER_NAME);

  /** Everything a set-up writes, worked out and judged, with nothing written: `{ steps, ... }` or a refusal. */
  function plan(body) {
    const got = askedOf(body);
    if (got.refusal) return got;
    const { asked } = got;
    for (const [path, word] of [[paths?.triggersPath, "triggers file"], [paths?.projectsFile, "projects file"], [paths?.envelopeFile, "envelope (PI_ENVELOPE_FILE)"]]) if (typeof path !== "string" || path === "") return refuse(`This deployment names no ${word}, and the manager needs one. ${NOTHING}`, 409);
    const bad = starterFolderRefusal(fs, asked.folder);
    if (bad) return refuse(`${said(bad)} ${NOTHING}`, 409);
    const triggers = readText(fs, paths.triggersPath);
    let raw;
    try {
      parseTriggersDocument(triggers.text, paths.triggersPath, versions);
      raw = JSON.parse(triggers.text);
    } catch {
      return refuse(`The triggers file could not be read or does not load. Correct it first. ${NOTHING}`, 409);
    }
    const list = Array.isArray(raw.triggers) ? raw.triggers : [];
    if (list.some((t) => t?.run?.portfolio === true)) return refuse(`An automation writes the budget split already. Turn it off first. ${NOTHING}`, 409);
    if (list.some((t) => t?.on?.type === "cron" && t.on.id === MANAGER_NAME)) return refuse(`A schedule named ${MANAGER_NAME} is there already and writes no split. Rename or delete it first. ${NOTHING}`, 409);

    // Its project: the one the folder is in, else the one named, else `ops`.
    const held = rm.readProjects({ projectsPath: paths.projectsFile, fs });
    if (held?.invalid || held?.unreadable) return refuse(`The projects file could not be read or does not load. Correct it first. ${NOTHING}`, 409);
    const projects = held?.projects ?? [];
    const inOne = projects.find((p) => p.members.includes(asked.folder)) ?? null;
    if (inOne && asked.project !== null && inOne.id !== asked.project) return refuse(`${said(asked.folder)} is in the project ${inOne.id} already, and a folder is in one project. Leave the project empty, or name ${inOne.id}. ${NOTHING}`, 409);
    const id = inOne?.id ?? asked.project ?? "ops";
    const steps = [];
    let projectsText = null;
    if (!inOne) {
      const cur = projects.find((p) => p.id === id) ?? null;
      const made = cur
        ? plans.planProjectEdit({ params: { id, members: [...cur.members, asked.folder] }, paths, env, fs })
        : plans.planProjectAdd({ params: { id, members: [asked.folder] }, paths, env, fs });
      if (!made.plan) return refuse(`The projects file would refuse it: ${bare(made.refusal ?? made.unchanged)}. ${NOTHING}`, 409);
      const judged = rm.planProjectsWrite({ ...made.plan.writeArgs, fs });
      if (judged.invalid) return refuse(`The projects file would refuse it: ${said(bare(judged.invalid))}. ${NOTHING}`, 409);
      projectsText = judged.text;
      steps.push({ step: "project", file: paths.projectsFile, before: readText(fs, paths.projectsFile).text ?? "", after: projectsText, said: cur ? `the project ${id} gets ${said(asked.folder)}` : `a new project ${id}, of ${said(asked.folder)}`, write: () => rm.writeProjects({ ...made.plan.writeArgs, fs }) });
    }

    // Its floor, judged against the projects as they will be.
    const seen = projectsText === null ? fs : overlayFs(fs, { [paths.projectsFile]: projectsText });
    let envelope;
    try { envelope = JSON.parse(readText(fs, paths.envelopeFile).text); } catch { envelope = null; }
    if (envelope === null || typeof envelope !== "object" || Array.isArray(envelope)) return refuse(`The envelope could not be read. Set the week's money and its floors on this page first. ${NOTHING}`, 409);
    const floors = { ...(envelope.floorsUsd ?? {}) };
    const floorWas = Number(floors[id] ?? 0);
    const floorUsd = Math.max(floorWas, asked.floorMicros / 1e6);
    const change = {
      floorsUsd: { ...floors, [id]: floorUsd }, defaultWeights: { ...(envelope.defaultWeights ?? {}), [id]: envelope.defaultWeights?.[id] ?? 1 },
      // The steps, waits and length a plan may have: the envelope's own, else the example's.
      ...Object.fromEntries(Object.entries(PLAN_LIMITS).map(([key, value]) => [key, envelope.delegation?.[key] ?? value])),
      enabled: true, writers: [...new Set([...(envelope.delegation?.writers ?? ["operator-session"]), "portfolio-job"])],
    };
    const env_ = plans.planEnvelope({ params: change, paths, env, fs: seen });
    if (env_.refusal) return refuse(`The envelope would refuse it: ${bare(env_.refusal)}. ${NOTHING}`, 409);
    if (env_.plan) steps.push({
      step: "envelope", file: paths.envelopeFile, before: env_.plan.beforeText ?? "", after: env_.plan.afterText, said: `${id} keeps at least ${usd(Math.round(floorUsd * 1e6))} a ${env_.plan.afterText ? JSON.parse(env_.plan.afterText).window : "window"}, and the portfolio job may write plans`,
      write: () => rm.writeEnvelope({ ...env_.plan.files, change: env_.plan.change, url: paths.valkeyUrl, fs }),
    });

    // Its flow and the priorities, and last its schedule.
    const flow = flowFiles(flowDirs, fs);
    if (flow === null) return refuse(`This console's package holds no portfolio manager flow. Install the console again. ${NOTHING}`, 409);
    const front = asked.channel === "github" ? `---\nreport-repo: ${asked.repo}\nreport-issue: ${asked.issue}\n---\n\n` : "";
    const dir = join(base(), "skills", MANAGER_NAME);
    const files = [...flow, { name: "priorities.md", text: `${front}${asked.priorities}\n` }].map((f) => ({ ...f, path: join(dir, f.name), before: readText(fs, join(dir, f.name)) }));
    if (files.some((f) => f.before.unreadable)) return refuse(`A file of an earlier set-up in ${said(dir)} could not be read. ${NOTHING}`, 409);
    const slash = asked.model?.startsWith("role:") ? -1 : (asked.model ?? "").indexOf("/");
    const entry = {
      on: { type: "cron", id: MANAGER_NAME, pattern: MANAGER_PATTERN },
      run: {
        kind: "local", folder: asked.folder, flow: MANAGER_NAME, task: TASK, skillsDir: join(base(), "skills"), portfolio: true, maxTurns: 15, excludeTools: ["edit"],
        ...(asked.model === null ? {} : slash > 0 ? { provider: asked.model.slice(0, slash), model: asked.model.slice(slash + 1) } : { model: asked.model }),
        ...(asked.channel === "none" ? {} : { secrets: { [asked.channel === "github" ? "REPORT_GH_TOKEN" : "REPORT_WEBHOOK_URL"]: asked.secret } }),
        // As every schedule a form adds: its project's whole environment is given on the automation's own page, never here.
        secretBundle: false,
      },
    };
    let after;
    try {
      after = triggersFileText([...list, entry], raw, versions);
      parseTriggersDocument(after, paths.triggersPath, versions);
    } catch (error) {
      return refuse(`The triggers file would refuse its schedule: ${said(String(error?.message ?? "").split(": /")[0].slice(0, 300))}. ${NOTHING}`, 409);
    }
    let cap = null;
    try { cap = rm.envelopeJobCap({ settingsFile: paths.settingsFile, env, fs }); } catch { cap = null; }
    const writeFiles = () => {
      for (const f of files) {
        if (f.before.text === f.text) continue;
        fs.mkdirSync(dir, { recursive: true });
        const tmp = `${f.path}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, f.text, { mode: 0o644 });
        fs.renameSync(tmp, f.path);
      }
      return { ok: true };
    };
    const all = [
      { step: "flow", said: `its flow and your priorities, in ${MANAGER_NAME}/ beside the triggers file`, write: writeFiles }, ...steps,
      { step: "schedule", file: paths.triggersPath, before: triggers.text, after, said: "its schedule", write: () => rm.writeTriggers({ triggersPath: paths.triggersPath, mutate: (cur) => [...cur, entry], expect: [{ path: paths.triggersPath, text: triggers.text }], fs }) },
    ];
    return {
      project: id, floorMicros: Math.round(floorUsd * 1e6), capMicros: cap, channel: asked.channel, folder: asked.folder, model: asked.model, steps: all, files,
      floorKept: floorWas * 1e6 > asked.floorMicros,
      digest: sha(JSON.stringify([all.map((s) => [s.step, s.before ?? null, s.after ?? null]), files.map((f) => [f.path, f.before.text, f.text])])),
    };
  }

  /** The set-up a person confirmed, worked out again and written only where every file is as the preview read it. */
  async function write(body, digest) {
    const p = plan(body);
    if (p.refusal) return { invalid: p.refusal };
    if (p.digest !== digest) return { invalid: `A file it writes changed since this preview. ${NOTHING} Look again.` };
    const done = [];
    for (const step of p.steps) {
      let res;
      try {
        res = await step.write();
      } catch (error) {
        if (done.length === 0 && error?.valkeyNotSent !== true) throw error;
        res = { invalid: error?.valkeyNotSent === true ? "Valkey could not be reached, and the envelope is written only with it" : `${step.said} could not be written (${error?.code ?? "error"})` };
      }
      if (res?.invalid) return { invalid: `${said(res.invalid)}. ${done.length === 0 ? NOTHING : `Written so far: ${done.join("; ")}. It has no schedule, so nothing starts. Set it up again to finish it.`}`, ...(done.length > 0 || res.partial === true ? { partial: true } : {}) };
      done.push(step.said);
    }
    return { ok: true };
  }

  /**
   * The split and who still holds one: `{ state: "none" }`, `{ state: "remove", split, silent }` or `{ state: "refused", why, unread? }`.
   * `split` is the two keys' own text, which the removal must still find.
   */
  async function readSplit() {
    if (typeof paths?.envelopeFile === "string" && paths.envelopeFile !== "") return { state: "refused", why: "this machine still names an envelope (PI_ENVELOPE_FILE in its .env)" };
    let split;
    let read;
    try {
      [split, read] = await Promise.all([rm.readRawSplit({ url: paths.valkeyUrl }), rm.readHosts({ url: paths.valkeyUrl, now, prune: false })]);
    } catch {
      return { state: "refused", unread: true, why: "Valkey did not answer, so whether a split is there is not known" };
    }
    if (!Array.isArray(read?.hosts) || read.unreachable || read.incomplete) return { state: "refused", unread: true, why: "the list of machines could not be read whole, so whether one still names an envelope is not known" };
    if (split.plan === null && split.expected === null) return { state: "none" };
    const names = (list) => list.map((h) => said(h.name)).join(", ");
    const holding = read.hosts.filter((h) => typeof h.fpEnvelope === "string" && h.fpEnvelope !== "" && h.fpEnvelope !== NO_ENVELOPE_FINGERPRINT);
    if (holding.length > 0) return { state: "refused", why: `${names(holding)} still ${holding.length === 1 ? "names" : "name"} an envelope (PI_ENVELOPE_FILE in its .env). Take it out there and restart the worker first` };
    const silent = read.hosts.filter((h) => typeof h.fpEnvelope !== "string" || h.fpEnvelope === "");
    return { state: "remove", split, silent: silent.map((h) => said(h.name)), machines: read.hosts.length };
  }

  return { plan, write, readSplit, removeSplit: (split) => rm.removeRawSplit({ url: paths.valkeyUrl, split }) };
}

/** One digest over the split a preview read, which its Confirm must still find. */
export const splitDigestOf = (split) => sha(JSON.stringify([split?.plan ?? null, split?.expected ?? null]));
