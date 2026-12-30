/**
 * The buttons of the setup talk (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`, the WorkSetupCalm and WorkFirstRunCalm cards), entries of the one
 * action table, each a person's alone (`action-policy.mjs`) and each previewed, confirmed and audited through the one pipeline:
 *
 *   setup-talk-say      One answer, kept for this deployment. Its press confirms itself (`atOnce`): it writes down what was said and no more.
 *   setup-talk-github   Create on GitHub: the App, its key on this machine and the repositories chosen, in one press (`setup-talk-host.mjs`).
 *   setup-talk-apply    Set it up. THE PAGE IS ITS PREVIEW: the look stands there whole, the form carries its digest, and a look that would
 *                       differ by now is refused and drawn again. So its press asks no second time.
 *   setup-talk-undo     Takes all of it away again, after a preview that says what waits in line for it and what stays.
 *   setup-ready-again   Try again what did not start on this machine by itself.
 *
 * The audit names the question an answer was for, never the answer: a name and a sentence are a person's words. No key, code or address with
 * a code comes through here; those have boxes of their own.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { taskAutomationsOf } from "@edgehero/pi-dispatch/new-task";
import { githubAppName } from "@edgehero/pi-dispatch/setup-contract";
import { TALK_ASKS, TALK_FORGES, TALK_MAX, TALK_PICKS, TALK_REPOS_AS_THEY_ARE, askedNext, nameOf, picksOf, placeOf } from "../setup-talk.mjs";
import { readTaskTriggers } from "../new-task-view.mjs";
import { githubAppReasonWords } from "./github-app-words.mjs";
import { FORGE_NAMES, LOOK_WORDS, UNREADY_WORDS } from "./setup-talk-words.mjs";

export const SETUP_TALK_ACTION_NAMES = Object.freeze(["setup-talk-say", "setup-talk-github", "setup-talk-apply", "setup-talk-undo", "setup-ready-again"]);
/** The questions an answer can be for. `back` opens an earlier one again, with what was said in it. */
export const SETUP_TALK_QUESTIONS = Object.freeze(["name", "jobs", "where", "connected", "repositories", "folder", "extra", "change", "back", "task"]);
const FIELDS = Object.freeze({
  "setup-talk-say": ["question", "text", "picks", "forge", "repos", "path", "ask", "key", "repo", "usd", "step"],
  "setup-talk-github": ["org"], "setup-talk-apply": ["digest"], "setup-talk-undo": [], "setup-ready-again": [],
});
const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refuse = (refusal, status = 409) => ({ refusal, status });
const list = (v) => (Array.isArray(v) ? v : typeof v === "string" && v !== "" ? [v] : []);
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const said = (v, max) => (typeof v === "string" && v.trim() !== "" && v.length <= max ? v.trim() : null);

/** Which step the talk stands at after `talk`'s answers, walking on from `from`. */
export function stepAfter(talk, from) {
  if (from === "name") return "jobs";
  if (from === "jobs") return "where";
  return askedNext(talk) === null ? "look" : "where";
}
const placed = (talk, place) => ({ ...talk, place: { ...talk.place, ...place } });
const onward = (talk) => ({ ...talk, step: stepAfter(talk, "where") });
/** The repositories a forge opened, as the talk keeps them: a few are taken as they are, more become a question. */
export function withRepositories(talk, forge, got) {
  const found = got.repositories, few = forge === "azure" ? 1 : TALK_REPOS_AS_THEY_ARE;
  return onward(placed(talk, { forge, connected: true, found, more: (got.more ?? 0) + (got.left ?? 0), repos: found.length <= few ? found : talk.place.repos.filter((r) => found.includes(r)) }));
}

/**
 * What one answer makes of the talk: `{ change(talk) }`, or a refusal in words. `host` looks at a folder or a forge where the answer needs it.
 * An answer to an earlier question keeps what was said after it, so a person who changes one thing is not asked the rest again.
 */
async function answerOf(body, { talk, host, session }) {
  const { question } = body;
  if (!SETUP_TALK_QUESTIONS.includes(question)) return refuse("question must name a question of the talk", 400);
  if (question === "name") {
    const name = nameOf(body.text);
    if (name === null) return refuse(`Give a name of at most ${TALK_MAX.name} characters.`, 400);
    return { change: (t) => ({ ...t, names: { ...t.names, [session.name]: name }, step: t.step === "name" ? "jobs" : t.step }) };
  }
  if (question === "jobs") {
    const own = said(body.text, TALK_MAX.own);
    if (typeof body.text === "string" && body.text.trim().length > TALK_MAX.own) return refuse(`Say it in at most ${TALK_MAX.own} characters.`, 400);
    const picked = list(body.picks).filter((k) => Object.hasOwn(TALK_PICKS, k));
    const read = own === null ? [] : picksOf(own);
    // Words that name something here pick it, and the person presses These: what pi understood is theirs to correct first.
    if (own !== null) return { change: (t) => ({ ...t, picks: [...new Set([...picked, ...read])], own: read.length > 0 ? null : own, step: "jobs" }) };
    if (picked.length === 0 && (talk?.own ?? null) === null) return refuse("Pick one at least, or say it in your own words.", 400);
    return { change: (t) => { const next = { ...t, picks: picked }; return { ...next, step: t.step === "task" || t.step === "done" ? t.step : stepAfter(next, "where") }; } };
  }
  if (question === "where") {
    let place = TALK_FORGES.includes(body.forge) ? { forge: body.forge } : body.forge === "folder" ? { aFolder: true } : placeOf(said(body.text, 1024));
    if (place === null) return refuse("Say GitHub, GitLab, Forgejo, Azure DevOps or a folder, or press one of them.", 400);
    if (place.folder) return folder(place.folder, host);
    if (place.aFolder) return { change: (t) => ({ ...placed(t, { wantsFolder: true, folder: null }), step: "where" }) };
    // One that is connected already is asked nothing: its repositories are read at once.
    const got = host.available() ? await host.look({ look: "repositories", forge: place.forge }) : { refusal: "unavailable" };
    if (got.repositories) return { change: (t) => withRepositories(t, place.forge, got) };
    // GitHub has one address, so no answer says nothing of the key here: asked again, and never set up anew over it. Another forge's address may be wrong.
    if (place.forge === "github" && got.refusal === "unreachable") return refuse(LOOK_WORDS.unreachable(FORGE_NAMES.github));
    return { change: (t) => ({ ...placed(t, { forge: place.forge, connected: false, found: [], repos: [], more: 0, app: got.app ?? t.place.app ?? null }), step: "where" }) };
  }
  if (question === "connected") {
    const forge = talk?.place.forge ?? null;
    if (forge === null) return refuse("Say where the work lives first.");
    let got = await host.look({ look: "repositories", forge });
    // GitHub's App is there and nobody told this machine where it was installed: read now, since this press says that it is.
    // It is one more setting of this machine, so it is written at the Confirm and not while the press is judged.
    if (got.refusal === "no-installation") {
      const put = await host.look({ look: "installation", forge, ...(host.writes === true ? { write: true } : {}) });
      if (put.installed === false) return { installs: true };
      got = put.refusal ? put : await host.look({ look: "repositories", forge });
    }
    if (got.refusal) return refuse(LOOK_WORDS[got.refusal]?.(FORGE_NAMES[forge]) ?? LOOK_WORDS.unreachable(FORGE_NAMES[forge]));
    if (got.repositories.length === 0) return refuse(`${FORGE_NAMES[forge]} opens no repository to pi yet. Give its account one, then press this again.`);
    return { change: (t) => withRepositories(t, forge, got) };
  }
  if (question === "repositories") {
    const repos = list(body.repos).filter((r) => talk?.place.found.includes(r));
    if (repos.length === 0) return refuse("Pick one repository at least.", 400);
    if (talk.place.forge === "azure" && repos.length > 1) return refuse("Pick one here: a work item in Azure DevOps belongs to a project, so one label stands for one repository. You can add another later.", 400);
    if (repos.length > TALK_MAX.repos) return refuse(`Pick at most ${TALK_MAX.repos} here. You can add more later.`, 400);
    return { change: (t) => onward(placed(t, { repos })) };
  }
  if (question === "folder") return folder(said(body.path ?? body.text, 1024), host);
  if (question === "extra") {
    if (!Object.hasOwn(TALK_ASKS, body.ask ?? "")) return refuse("ask must name a question of the talk", 400);
    if (typeof body.text === "string" && body.text.length > TALK_MAX.extra) return refuse(`Keep it under ${TALK_MAX.extra} characters. You can add more in ${TALK_ASKS[body.ask].file} later.`, 400);
    return { change: (t) => onward({ ...t, extra: { ...t.extra, [body.ask]: typeof body.text === "string" ? body.text : "" } }) };
  }
  if (question === "change") {
    const usd = body.usd === undefined ? null : Number(body.usd);
    if (usd !== null && (!Number.isFinite(usd) || usd <= 0 || usd > 500)) return refuse("The most for a day is more than 0 and at most 500 dollars.", 400);
    if (usd !== null && body.repo !== "folder" && !talk?.place.repos.includes(body.repo)) return refuse("repo must be one of the repositories you chose", 400);
    if (usd === null && (TALK_PICKS[body.key]?.runs !== "clock" || !talk?.place.repos.includes(body.repo))) return refuse("Pick one of the repositories you chose.", 400);
    return { change: (t) => ({ ...t, change: usd !== null ? { ...t.change, usd: { ...t.change.usd, [body.repo]: Math.round(usd * 100) / 100 } } : { ...t.change, homes: { ...t.change.homes, [body.key]: body.repo } } }) };
  }
  if (question === "task") return { change: (t) => ({ ...t, step: "done" }) };
  // Back to a question: what was said stands in it. The place starts over where it was given up halfway.
  if (!["name", "jobs", "where"].includes(body.step)) return refuse("step must be a question to go back to", 400);
  return { change: (t) => ({ ...(body.step === "where" ? placed(t, { forge: null, connected: false, found: [], more: 0, repos: [], folder: null, wantsFolder: false }) : t), step: body.step }) };
}
async function folder(path, host) {
  if (path === null) return refuse("Give the whole path of the folder, such as /Users/you/notes.", 400);
  const got = await host.look({ look: "folder", path });
  if (got.refusal) return refuse(LOOK_WORDS[got.refusal]?.(path) ?? "That folder could not be looked at. Try again.");
  return { change: (t) => onward(placed(t, { folder: got.folder, wantsFolder: false })) };
}

const QUESTION_WORDS = Object.freeze({ name: "your name", jobs: "what pi may do", where: "where the work lives", connected: "where the work lives", repositories: "which repositories", folder: "which folder", extra: "what your work needs", change: "the one look", back: "an earlier question", task: "a first task" });

const say = {
  name: "setup-talk-say", kind: "setup-talk-say", paid: false, bulk: false, needs: ["setupTalk"],
  async preview(raw, ctx) {
    const said = Object.fromEntries(FIELDS["setup-talk-say"].map((key) => [key, raw[key]]).filter(([, value]) => value !== undefined)), body = said;
    const { talk, host } = ctx.a.setupTalk, got = talk.read();
    if (got.unread) return refuse("What was said before could not be read on this machine. Set pi-dispatch up by hand, or look at setup-talk.json there.", 503);
    if (talk.undoPlan() !== null && body.question !== "task" && body.question !== "name") return refuse("It is set up already. Undo it first, or change it on its own pages.");
    let seen = null;
    const answer = await answerOf(body, { talk: got.talk, host: { available: host.available, look: async (request) => (seen = await host.look(request)) }, session: ctx.session });
    if (answer.refusal) return answer;
    const installs = answer.installs === true;
    return { target: "setup", payload: { said, seen, installs }, plan: { question: body.question }, summary: [`Answer ${QUESTION_WORDS[body.question]}`, installs ? "This machine writes down where pi's App is installed. Nothing else is made yet." : "It is kept for this deployment. Nothing is made yet."], extra: { atOnce: true } };
  },
  async apply(entry, ctx) {
    // Judged again of the answers as they are kept now, with what the machine saw then, so two browsers never write one over the other whole.
    const { talk, host } = ctx.a.setupTalk, { said, seen, installs } = entry.payload;
    const answer = await answerOf(said, { talk: talk.read().talk ?? null, host: installs ? { available: host.available, look: host.look, writes: true } : { available: () => seen !== null, look: async () => seen ?? { refusal: "unreachable" } }, session: ctx.session });
    if (answer.refusal) return { invalid: answer.refusal };
    const got = talk.save(ctx.session.name, answer.change);
    return got.ok ? { ok: true } : { invalid: got.refusal };
  },
};

const github = {
  name: "setup-talk-github", kind: "setup-talk-github", paid: false, bulk: false, needs: ["setupTalk"],
  async preview(body, ctx) {
    const asked = body.org, org = typeof asked === "string" && asked.trim() !== "" ? asked.trim() : null, { host, hostName } = ctx.a.setupTalk;
    if (org !== null && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(org)) return refuse("An organization is its GitHub login: letters, digits and hyphens, at most 39.", 400);
    if (!host.githubAvailable()) return refuse(githubAppReasonWords("unavailable", { host: hostName(), holder: null }));
    return {
      target: hostName(), payload: { org, name: githubAppName(`pi-dispatch-${hostName()}`) },
      summary: ["Make pi its own GitHub App", `GitHub's form opens in a new tab. ${hostName()} then keeps the App's key and reads which repositories you chose. It writes over no setting that is there.`],
      extra: { atOnce: true },
    };
  },
  async apply(entry, ctx) {
    const { host, hostName } = ctx.a.setupTalk;
    const got = await host.createApp({ session: ctx.session, name: entry.payload.name, org: entry.payload.org });
    if (got.refusal) return { invalid: githubAppReasonWords(got.refusal, { host: hostName(), holder: null }) };
    return { ok: true, githubApp: { id: got.id, open: got.open.url, expiresAt: got.open.expiresAt } };
  },
};

const apply = {
  name: "setup-talk-apply", kind: "setup-talk-apply", paid: false, bulk: false, needs: ["setupTalk"],
  async preview(body, ctx) {
    const { digest } = body, plan = await ctx.a.setupTalk.talk.plan();
    if (plan.refusal) return refuse(plan.refusal);
    if (typeof digest !== "string" || digest !== plan.digest) return refuse("Something changed since this page was drawn. Reload it: what stands there then is what is written.");
    const { look } = plan;
    return {
      target: "setup", payload: { digest: plan.digest }, plan: { projects: look.projects.map((p) => p.id) },
      summary: ["Set it up", ...look.projects.map((p) => `${p.held ? "In the project" : "A project"} ${p.name}: ${p.member}${p.usd === null ? "" : `, at most $${p.usd} a day`}`), ...look.does.map((d) => TALK_PICKS[d.key].line(d.home, d.place)[0]), ...(look.watch !== null ? [`On GitHub pi watches ${listed(look.watch)}, and no other repository`] : look.all ? ["On GitHub a label in any repository that pi's App opens starts work, also one you did not pick"] : [...(look.misses?.length > 0 ? [`pi hears nothing of ${listed(look.misses)} yet, as POLL_REPOS leaves it out`] : []), ...(look.wider?.length > 0 ? [`On GitHub a label in ${listed(look.wider)} starts work too, as POLL_REPOS names it`] : [])]), `${look.strong} does the work, and ${look.cheap} sorts`],
      extra: { atOnce: true },
    };
  },
  async apply(entry, ctx) {
    const { talk, host } = ctx.a.setupTalk;
    const res = await talk.setUp(entry.payload.digest, ctx.session.name, { surface: "console", role: ctx.session.role });
    if (res.ok !== true) return { invalid: res.invalid, ...(res.partial ? { partial: true } : {}) };
    // The forge's key was written at question 3; its services read it when they start.
    if ((talk.read().talk?.place.forge ?? null) !== null) host.hear({ repos: res.watch ?? null });
    return { ok: true };
  },
};

/** Whether the automation of an ask stands in the triggers file as it was when a person confirmed it. A file that does not read says that it does. */
function stands(ctx, ask) {
  const got = readTaskTriggers({ path: ctx.a.paths.triggersPath, fs: ctx.fs ?? nodeFs });
  return got.unread === true || ask.automation === undefined || ask.automation === null || taskAutomationsOf(got.entries, ask.member).some((a) => a.digest === ask.automation.digest);
}
/** `undoLine(ctx, before, names)` is the starters' own Undo's: what waits in line for the automations it removes, and cancelling it. */
export const makeSetupTalkActions = ({ undoLine }) => [say, github, apply, {
  name: "setup-talk-undo", kind: "setup-talk-undo", paid: false, bulk: false, movesTask: true, forgetsQuestions: true, needs: ["setupTalk", "rm", "paths", "fleet"],
  async preview(_body, ctx) {
    const { talk } = ctx.a.setupTalk, plan = talk.undoPlan();
    if (plan === null) return refuse("There is nothing of the setup talk to undo here.");
    const line = await undoLine.plan(ctx, plan.names);
    if (line.refusal) return line;
    const asked = await ctx.a.newTask?.waiting?.((ask) => (line.removes ?? []).includes(ask.automation?.digest)) ?? { waiting: 0 };
    return {
      target: "setup", payload: { digest: plan.digest, line: line.line }, plan: { whole: plan.whole, ...(asked.waiting > 0 ? { waiting: asked.waiting } : {}) },
      summary: ["Undo what Set it up made", plan.whole ? "The projects, their limits, the models and the automations go, and the files are as they were before, to the byte" : `The automations go. ${listed(plan.changed)} changed since, so the projects, their limits and the models stay`, "What you said stays, so you can set it up again", ...line.lines, ...(asked.waiting > 0 ? [`${asked.waiting === 1 ? "One start waits" : `${asked.waiting} starts wait`} for a machine to take ${asked.waiting === 1 ? "it" : "them"}: called off`] : [])],
    };
  },
  async apply(entry, ctx) {
    const { talk } = ctx.a.setupTalk, moved = await undoLine.moved(ctx, entry.payload.line);
    if (moved !== null) return { invalid: moved };
    const res = await talk.undo(entry.payload.digest, ctx.session.name, { surface: "console", role: ctx.session.role });
    if (res.ok !== true && res.partial !== true) return res;
    const more = await undoLine.cancel(ctx, entry.payload.line);
    // An ask outlives its automation by up to five minutes, and Set it up again writes the very same one: what a person took back would then start.
    const off = await ctx.a.newTask?.callOff?.((ask) => !stands(ctx, ask));
    if (off?.unreadable) res.said?.push("Whether a start still waits for a machine could not be read. Wait five minutes before you set it up again.");
    return res.ok === true ? { ok: true, ...more, ...(res.said.length > 0 ? { note: [res.said.join(" "), more.note].filter(Boolean).join(" ") } : {}) } : res;
  },
}, {
  name: "setup-ready-again", kind: "setup-ready-again", paid: false, bulk: false, needs: ["setupTalk"],
  async preview(_body, ctx) {
    const { host, hostName } = ctx.a.setupTalk, at = host.view();
    if (at === null || (at.failed === null && !String(at.listen).startsWith("failed"))) return refuse("Nothing is waiting to be tried again.");
    return { target: hostName(), payload: {}, summary: [`Try again on ${hostName()}`, UNREADY_WORDS.again], extra: { atOnce: true } };
  },
  async apply(_entry, ctx) {
    const got = ctx.a.setupTalk.host.again();
    return got.ok ? { ok: true } : { invalid: got.refusal === "running" ? "It is at it already." : "This console may not start services on its machine. Use the terminal there." };
  },
}];

export const SETUP_TALK_WRITE_RULES = Object.freeze({
  "setup-talk-say": { fields: FIELDS["setup-talk-say"], danger: false, undo: () => "Answer it again.", inverse: () => null, confirmLabel: () => "Send", done: () => "Kept your answer" },
  "setup-talk-github": { fields: FIELDS["setup-talk-github"], danger: false, undo: () => "An App that GitHub made stays there until you delete it on its settings page.", inverse: () => null, confirmLabel: () => "Create on GitHub", done: () => "Opened GitHub's form" },
  "setup-talk-apply": { fields: FIELDS["setup-talk-apply"], danger: false, undo: () => "Undo takes all of it away again.", inverse: () => null, confirmLabel: () => "Set it up", done: () => "Set it up" },
  "setup-talk-undo": { fields: FIELDS["setup-talk-undo"], danger: false, undo: () => "Set it up again from the same answers.", inverse: () => null, confirmLabel: () => "Undo it", done: () => "Took it all away again" },
  "setup-ready-again": { fields: FIELDS["setup-ready-again"], danger: false, undo: () => "It only starts what is missing.", inverse: () => null, confirmLabel: () => "Try again", done: (out) => `Trying again on ${out.target}` },
});
