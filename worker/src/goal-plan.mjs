/**
 * A goal as several tasks (issue #1310, the WorkGoalTasksCalm card, `REQ-NEW-TASK` "A goal", `INT-ROADMAP-STATE` "Plans"): what a person
 * may ask for, the plan record as it is stored, where each task goes on the roadmap and the text each issue opens with. A leaf
 * the console bundles: no forge client here. The host's side, which opens the issues, links and places them and keeps the goal
 * moving, is goal-plan-taker.mjs.
 *
 *   roadmap:<p>:plans   HASH   plan id to the plan record, JSON (`planOf`), every write one compare and set of that field
 *
 * A PLAN IS ITS OWN ASK. The console's confirm writes the record `asked`, with the person's words for each task; the host that
 * keeps the project's roadmap (roadmap-cadence.mjs, "only the serving host") claims it in one compare and set (`making`), opens
 * the issues one after the other, each claimed before its forge is asked, and leaves it `open`. Then it is `done` once every
 * issue it made has closed, or `closed` by a person, or by itself `PLAN_MOVING_MS` after its confirm. One no host takes within
 * `PLAN_ASK_MS` is `expired`: nothing was made.
 *
 * THE PERSON'S WORDS ARE TRANSIENT, as a New task's are, but for the goal itself. A task's title and text are kept only until
 * its issue is made, or said not known (then they are the forge's, or a person looks there); a refused task's are kept for
 * Try this one again until the plan ends. The goal's words stay with the record, for operators only (`REQ-CONSOLE-SECURITY`).
 *
 * STARTS NOTHING, ADDS NO LABEL (the owner's decisions of 15 Dec). A plan opens issues and places them on the roadmap as the
 * confirming person's own moves; the roadmap's drive or a person starts each, as for any item a person put in Now.
 */
import { createHash, randomBytes } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { isGoalId } from "./goal-id.mjs";
import { isProjectId } from "./project-id.mjs";
import { holdsTokenShape } from "./redact-secrets.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { triedListOf } from "./came-back.mjs";
import { picturesDigestParts, taskPicturesOf } from "./task-pictures.mjs";
import { ROADMAP_REF_RE } from "./roadmap-plan.mjs";
import { roadmapKeys } from "./roadmap-store.mjs";
import { newItemRef, unseenIn } from "./roadmap-asks.mjs";

/** The most tasks one goal has (the owner's decision of 15 Dec). */
export const PLAN_TASKS_MAX = 8;
/** A goal's words, a task's title and a task's text, in characters (issue #1310's bounds). */
export const PLAN_GOAL_MAX = 600;
export const PLAN_TITLE_MAX = 120;
export const PLAN_TEXT_MAX = 4000;
/** An issue's whole text, with what it needs under it, in bytes: what a roadmap's new item takes (`ROADMAP_ASK_BODY_MAX_BYTES`). */
export const PLAN_ISSUE_MAX_BYTES = 8192;
/** How long a plan keeps the goal moving after its confirm, at most; then it closes by itself. */
export const PLAN_MOVING_MS = 30 * 86_400_000;
/** How long a host has to take a plan; and how long one that took it has to say what became of it. */
export const PLAN_ASK_MS = 15 * 60_000;
export const PLAN_TAKEN_MS = 15 * 60_000;
/** How long a plan that ended (done, closed, expired) is kept, for the Roadmap to say how it ended. */
export const PLAN_KEEP_MS = 30 * 86_400_000;
/** The most plans one project keeps; one that ended makes room for a new one, oldest first. */
export const PLANS_MAX = 20;
/** The most moves one plan records that it made by itself (one a task at most). */
export const PLAN_MOVED_MAX = PLAN_TASKS_MAX;

/** Where a plan stands. */
export const PLAN_STATES = Object.freeze(["asked", "making", "open", "done", "closed", "expired"]);
/** The states a plan has ended in: nothing of it moves by itself any more. */
export const PLAN_ENDED = Object.freeze(["done", "closed", "expired"]);
/** Where a task stands: `asked` (to be made), `taken` (its forge is being asked), then made, not known or refused. */
export const PLAN_TASK_STATES = Object.freeze(["asked", "taken", "made", "unknown", "refused"]);
/**
 * Why a task was not made, or its making is not known, a closed word each:
 *   member-gone     its repository left the project since the confirm
 *   no-credential   the host could not reach the forge with its own identity, so nothing was sent
 *   forge-refused   the forge said no (`status`)
 *   no-answer       the forge gave no answer that says whether it made the issue (`status` where it gave one)
 *   host-stopped    the host that took it stopped before it said
 *   unrecorded      the roadmap's audit file could not be written, so nothing was sent
 *   not-open        the issue its words go to is closed, or a pull request (issue #1698, `use`): nothing was written
 *   moved           its forge has that issue under another repository's name by now: nothing was written
 *   unread          the forge did not say how that issue stands: nothing was written
 */
export const PLAN_TASK_WHY = Object.freeze(["member-gone", "no-credential", "forge-refused", "no-answer", "host-stopped", "unrecorded", "not-open", "moved", "unread"]);
/** Who closed a plan by no person's press: it ran out of days. */
export const PLAN_CLOSED_BY_ITSELF = "itself";
/** Through which surface a person confirmed it: New task, or the fleet chat's card. */
export const PLAN_VIA = Object.freeze(["new-task", "chat"]);
/**
 * Whether GitHub's "blocked by" link is written (issue #1310). The owner's decision of 15 Dec is that a link is written where it was
 * measured first, and it was, on github.com on 2026-12-21 (`worker/test/fixtures/roadmap-lab/github-blocked-by.json`): the real
 * writer on two private lab repositories, within one and across the two, and drive's real reads of the links. That was with the
 * gh login's user token, NOT the GitHub App's token a host mints for one repository nor a job's.
 */
export const GITHUB_BLOCKED_BY_MEASURED = true;
/**
 * Whether a goal's GitHub link may name an issue of ANOTHER repository (row A's review of #1363, by the same measured-first rule).
 * A host writes it with the GitHub App's token, minted for the one repository the blocked issue is in (`forgeWriteRequest`,
 * get-token.mjs), and only a user token was measured across two: so, until the App's token is, such a need stands in the issue's
 * text ("Needs acme/api#12") and is never left to a link that token may be refused, which would leave the issue saying nothing.
 */
export const GITHUB_CROSS_REPO_LINK_MEASURED = false;
/** The forges a task's "blocked by" link is written on (GitHub, measured on github.com; Forgejo, on Forgejo 15); elsewhere, and between two forges, it stands in the text. */
export const PLAN_LINK_FORGES = Object.freeze(GITHUB_BLOCKED_BY_MEASURED ? ["github", "forgejo"] : ["forgejo"]);

/**
 * Whether what a task of member `a` needs of a task of member `b` is the forge's "blocked by" link rather than words: one forge that
 * has it, and on GitHub one repository until its link across two is measured with the App's token. The console's preview asks the
 * same, so it never says a link the host would not write.
 */
export function linkedBetween(a, b) {
	const x = memberRepo(a);
	const y = memberRepo(b);
	if (x === null || y === null || x.kind !== y.kind || !PLAN_LINK_FORGES.includes(x.kind)) return false;
	return x.kind !== "github" || GITHUB_CROSS_REPO_LINK_MEASURED || x.repo.toLowerCase() === y.repo.toLowerCase();
}
/** How long the same goal confirmed again (a second tab, a form sent again) is the plan the first made: no task is made twice. */
export const PLAN_SAME_MS = 15 * 60_000;

const PLAN_ID_RE = /^[a-f0-9]{16}$/;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const iso = (ms) => new Date(ms).toISOString();
const isIso = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const chars = (s) => [...s].length;

export const plansKey = (project) => roadmapKeys(project).plans;
export const newPlanId = () => randomBytes(8).toString("hex");
export const isPlanId = (v) => typeof v === "string" && PLAN_ID_RE.test(v);

// ---- what a person may ask for ------------------------------------------------------------------------------------------------

/** A date as `YYYY-MM-DD` that is one, or null. */
export function planDateOf(value) {
	const m = DATE_RE.exec(typeof value === "string" ? value.trim() : "");
	if (!m) return null;
	const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
	return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? m[0] : null;
}

/** A goal's own words and its day, held to the same rules without its tasks: `{ goal, by }` or `{ refusal }`. What pi drafts tasks for (plan-draft.mjs) is judged by it before a word leaves. */
export function goalWordsOf({ goal, by = null }) {
	const words = typeof goal === "string" ? goal.replace(/\r\n?/g, "\n").trim() : null;
	if (words === null || words === "") return { refusal: "say the goal in a sentence or a few" };
	if (chars(words) > PLAN_GOAL_MAX) return { refusal: `the goal holds ${chars(words)} characters; it may hold ${PLAN_GOAL_MAX}` };
	if (/\p{Cc}/u.test(words.replace(/[\n\t]/g, ""))) return { refusal: "the goal holds a control character" };
	const unseenGoal = unseenIn("The goal", words);
	if (unseenGoal !== null) return { refusal: unseenGoal };
	if (holdsTokenShape(words)) return { refusal: "the goal holds what looks like a key, so nothing was made: take it out" };
	const date = by === null || by === undefined || by === "" ? null : planDateOf(by);
	if (by !== null && by !== undefined && by !== "" && date === null) return { refusal: "By must be a date, as 2027-01-15, or nothing" };
	return { goal: words, by: date };
}

/**
 * A goal as a person wrote it, held to what a plan takes: `{ goal, by, tasks }` (each task `{ n, title, member, needs, text, pictures?, use?, back? }`,
 * `needs` the earlier tasks' numbers, in order) or `{ refusal }`, a sentence that names the task and the field and never echoes
 * a word. `members` the project's repositories on a forge (a folder takes no issue). Its words hold no character nobody sees
 * and nothing that looks like a key, since every run on the issues reads them (issue #1242) and the forge keeps them.
 *
 * Issue #1698: `use` is an issue that is there and takes the place of this task, which gets its words as a comment, and `back` what the task was before
 * (`triedListOf`), where it came back. Never both.
 */
export function goalOf({ goal, by = null, tasks }, { members }) {
	const said = goalWordsOf({ goal, by });
	if (said.refusal) return said;
	if (!Array.isArray(tasks) || tasks.length === 0) return { refusal: "a goal has at least one task" };
	if (tasks.length > PLAN_TASKS_MAX) return { refusal: `a goal has at most ${PLAN_TASKS_MAX} tasks; this one has ${tasks.length}` };
	const forge = new Set((Array.isArray(members) ? members : []).filter((m) => memberRepo(m) !== null));
	if (forge.size === 0) return { refusal: "the project has no repository on a forge, so no issue can be opened" };
	const out = [];
	for (const [i, t] of tasks.entries()) {
		const n = i + 1;
		const name = `Task ${n}`;
		if (!plain(t)) return { refusal: `${name} is not a task` };
		const title = typeof t.title === "string" ? t.title.trim() : "";
		if (title === "" || chars(title) > PLAN_TITLE_MAX || /\p{Cc}/u.test(title)) return { refusal: `${name}'s title must be one line of 1 to ${PLAN_TITLE_MAX} characters` };
		if (typeof t.member !== "string" || !forge.has(t.member)) return { refusal: `${name}'s repository is not one of the project's on a forge` };
		const text = t.text === undefined || t.text === null ? "" : typeof t.text === "string" ? t.text.replace(/\r\n?/g, "\n").trim() : null;
		if (text === null || chars(text) > PLAN_TEXT_MAX) return { refusal: `${name}'s text must be at most ${PLAN_TEXT_MAX} characters` };
		if (/\p{Cc}/u.test(text.replace(/[\n\t]/g, ""))) return { refusal: `${name}'s text holds a control character; it may hold line breaks and tabs` };
		// GitLab reads a line that starts with "/" in an issue's description as a quick action (assign, label, close, ...): the
		// person's words would act on the forge as pi-dispatch's own account.
		if (memberRepo(t.member)?.kind === "gitlab" && /^[ \t]*\//m.test(text)) return { refusal: `${name}'s text has a line that starts with "/", which GitLab takes as a quick action: start that line with another character` };
		const unseen = unseenIn(`${name}'s title`, title) ?? unseenIn(`${name}'s text`, text);
		if (unseen !== null) return { refusal: unseen };
		if (holdsTokenShape(title) || holdsTokenShape(text)) return { refusal: `${name}'s ${holdsTokenShape(title) ? "title" : "text"} holds what looks like a key, so nothing was made: take it out` };
		const needs = t.needs === undefined || t.needs === null ? [] : t.needs;
		if (!Array.isArray(needs) || needs.some((x) => !Number.isSafeInteger(x) || x < 1 || x >= n) || new Set(needs).size !== needs.length) return { refusal: `${name} may need only tasks before it, each once` };
		// Issue #1697: the pictures of a task, as the store that keeps them says they are.
		const pictures = t.pictures === undefined || (Array.isArray(t.pictures) && t.pictures.length === 0) ? null : taskPicturesOf(t.pictures);
		if (t.pictures !== undefined && t.pictures.length !== 0 && pictures === null) return { refusal: `${name}'s pictures could not be read` };
		if (pictures?.some((p) => p.says !== undefined && holdsTokenShape(p.says))) return { refusal: `what stands under a picture of ${name} holds what looks like a key, so nothing was made: take it out` };
		const back = t.back === undefined ? null : triedListOf(t.back);
		if (t.back !== undefined && back === null) return { refusal: `what ${name} was before could not be read` };
		if (t.use !== undefined && (!usable(t.use, t.member) || back !== null)) return { refusal: `the issue that takes the place of ${name} must be one of its repository` };
		const twice = t.use === undefined ? undefined : out.find((o) => o.use?.toLowerCase() === t.use.toLowerCase());
		if (twice !== undefined) return { refusal: `one issue takes the place of ${name} and of task ${twice.n}: use it for one of them` };
		out.push({ n, title, member: t.member, needs: [...needs].sort((a, b) => a - b), text, ...(pictures !== null && { pictures }), ...(t.use !== undefined && { use: t.use }), ...(back !== null && { back }) });
	}
	return { goal: said.goal, by: said.by, tasks: out };
}
/** Whether `ref` is an issue of `member`, as the roadmap spells it: an Azure DevOps work item by its project. */
const usable = (ref, member) => typeof ref === "string" && ref === newItemRef(member, Number(/#([1-9][0-9]*)$/.exec(ref)?.[1]));

// ---- where each task goes, and what its text says ------------------------------------------------------------------------------

/**
 * Where a goal's tasks go, in order: the first ones into Now while it has room, up to `nowLimit` (counted with what Now holds,
 * `nowCount`), the rest into Next, after what is there. Never past the limit: a full Now puts every one into Next.
 */
export function planLanes(count, { nowCount, nowLimit }) {
	const room = Math.max(0, (Number.isSafeInteger(nowLimit) ? nowLimit : 0) - (Number.isSafeInteger(nowCount) ? nowCount : 0));
	return Array.from({ length: count }, (_, i) => (i < room ? "now" : "next"));
}

/** An issue's short name for another issue's text: `#12` on the same repository, `owner/repo#12` on another, with its forge on another. */
const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
export function needName(from, ref) {
	const m = /^(github|gitlab|forgejo|azure):(.+)#([1-9][0-9]*)$/.exec(String(ref ?? ""));
	if (!m) return null;
	const own = memberRepo(from);
	const [, kind, path, number] = m;
	// An Azure DevOps work item belongs to its project, which is the first part of the member.
	const ownPath = own?.kind === "azure" ? own.repo.split("/")[0] : own?.repo;
	if (own !== null && own.kind === kind && ownPath.toLowerCase() === path.toLowerCase()) return `#${number}`;
	return own !== null && own.kind === kind ? `${path}#${number}` : `${path}#${number} on ${FORGE_NAMES[kind]}`;
}

/** Whether a need of `task` on made task `need` is a forge's "blocked by" link rather than words (`linkedBetween`), its issue known. */
export const linkable = (task, need) => linkedBetween(task.member, need.member) && need.state === "made" && typeof need.ref === "string" && (memberRepo(task.member).kind !== "github" || Number.isSafeInteger(need.id));

/**
 * The text task `task` opens with: the person's text, and under it what it needs that no link says (`Needs #12`): on GitLab and
 * Azure DevOps, between two forges, between two GitHub repositories (`GITHUB_CROSS_REPO_LINK_MEASURED`), and of a task whose issue
 * nobody knows, which is named by its number in the goal and its title.
 * `tasks` the plan's tasks as they stand when it is made. `{ text, linked }`, `linked` the needs left to a link.
 */
export function issueTextOf(task, tasks) {
	const said = [];
	const linked = [];
	for (const n of task.needs) {
		const need = tasks.find((t) => t.n === n);
		if (need === undefined) continue;
		if (linkable(task, need)) linked.push(n);
		else if (need.state === "made") said.push(needName(task.member, need.ref));
		// Not its title in a comment (issue #1698): the phrase that starts an automation could stand in it, and a comment is where that is read.
		else said.push(task.use !== undefined ? `task ${n} of this goal, whose issue is not known` : `task ${n} of this goal, "${need.title ?? "not known"}", whose issue is not known`);
	}
	const line = said.length === 0 ? null : `Needs ${said.length === 1 ? said[0] : `${said.slice(0, -1).join(", ")} and ${said.at(-1)}`}`;
	const text = [task.text ?? "", ...(line === null ? [] : [line])].filter((s) => s !== "").join("\n\n");
	return { text, linked };
}

// ---- the record --------------------------------------------------------------------------------------------------------------

/** What makes two goals the same plan: the project and the words of the goal and of every task, in order. */
export const planDigest = ({ project, goal, by = null, tasks, aim = null, helps = null }) => createHash("sha256").update(JSON.stringify([project, goal, by ?? null, tasks.map((t) => [t.title, t.member, t.needs, t.text, ...(t.pictures === undefined ? [] : [picturesDigestParts(t.pictures)]), ...(t.use === undefined ? [] : [{ use: t.use }])]), ...(aim === null && helps === null ? [] : [aim, helps])])).digest("hex");
/**
 * A plan's id: its digest's, for each `PLAN_SAME_MS` that begins at `at`, so the same goal confirmed twice in that time (a second
 * tab, a form sent again) names the plan the first made and makes nothing again (`makePlans.add` finds it there).
 */
export const planIdOf = (digest, at) => createHash("sha256").update(`${digest}:${Math.floor(at / PLAN_SAME_MS)}`).digest("hex").slice(0, 16);

/**
 * A new plan's record, as the console's confirm writes it: `asked`, with the person's words for each task. `who` the token that
 * confirmed it (`by`) and through which surface (`via`). A plan is a goal of its own (`goals.mjs` `planGoalsOf`), which may help another
 * (`helps`), unless it was made for a goal there is already: then its tasks are that one's (`aim`), and it is none (issue #1707). A release
 * from before either reads the plan and says nothing of them.
 */
export function askedPlan({ id, project, goal, by, tasks, who, at, digest = undefined, aim = null, helps = null }) {
	return {
		v: 1, id, project, goal, by: by ?? null, ...(digest !== undefined && { digest }), ...(aim !== null ? { aim } : helps !== null && { helps }),
		who: { by: who.by, via: who.via ?? "new-task" },
		at: iso(at), until: iso(at + PLAN_MOVING_MS), state: "asked",
		tasks: tasks.map((t) => ({ n: t.n, member: t.member, needs: t.needs, state: "asked", title: t.title, text: t.text, ...(t.pictures !== undefined && { pictures: t.pictures }), ...(t.use !== undefined && { use: t.use }), ...(t.back !== undefined && { back: t.back }) })),
		moved: [],
	};
}

const TASK_KEYS = new Set(["n", "member", "needs", "state", "title", "text", "ref", "id", "actor", "lane", "placedAt", "closedAt", "why", "status", "linked", "unlinked", "texted", "madeAt", "again", "pictures", "use", "unsaid", "back"]);

/**
 * Whether a stored task's words are ones `goalOf` would have taken (issue #1310): a record written straight into Valkey is acted on
 * only within the bounds a confirm holds a person's words to, so nothing the console would refuse reaches a forge.
 */
function wordsHold(t) {
	if (t.title !== undefined && (typeof t.title !== "string" || t.title.trim() === "" || chars(t.title) > PLAN_TITLE_MAX || /\p{Cc}/u.test(t.title) || unseenIn("title", t.title) !== null || holdsTokenShape(t.title))) return false;
	if (t.text !== undefined && (typeof t.text !== "string" || chars(t.text) > PLAN_TEXT_MAX || /\p{Cc}/u.test(t.text.replace(/[\n\t]/g, "")) || unseenIn("text", t.text) !== null || holdsTokenShape(t.text))) return false;
	if (t.text !== undefined && memberRepo(t.member)?.kind === "gitlab" && /^[ \t]*\//m.test(t.text)) return false;
	return true;
}

/** A task of a stored record, rebuilt, or null. */
function taskOf(t, i, ended) {
	if (!plain(t) || Object.keys(t).some((k) => !TASK_KEYS.has(k)) || t.n !== i + 1 || typeof t.member !== "string" || memberRepo(t.member) === null || !PLAN_TASK_STATES.includes(t.state)) return null;
	if (!Array.isArray(t.needs) || t.needs.some((x) => !Number.isSafeInteger(x) || x < 1 || x > i)) return null;
	if (t.ref !== undefined && !ROADMAP_REF_RE.test(t.ref)) return null;
	if ((t.state === "made") !== (typeof t.ref === "string")) return null;
	if (t.why !== undefined && !PLAN_TASK_WHY.includes(t.why)) return null;
	// A plan that ended keeps no task's words; before that, a task to be made, being made or refused has them all.
	if (ended ? t.text !== undefined : ["asked", "taken", "refused"].includes(t.state) && (typeof t.title !== "string" || typeof t.text !== "string")) return null;
	if (t.title !== undefined && typeof t.title !== "string") return null;
	if (t.lane !== undefined && t.lane !== null && !["now", "next"].includes(t.lane)) return null;
	if (!wordsHold(t)) return null;
	// Issue #1697: its pictures go with its words. An earlier release reads no plan that holds any, and leaves it to one that brings them along.
	if (t.pictures !== undefined && (ended || taskPicturesOf(t.pictures) === null)) return null;
	// Issue #1698: so does what it came back from. The issue that took its place stays, which is what the page says of it; `unsaid` that nobody knows whether its
	// words are there.
	if (t.back !== undefined && (ended || triedListOf(t.back) === null)) return null;
	if (t.use !== undefined && (!usable(t.use, t.member) || t.back !== undefined || (t.ref !== undefined && t.ref !== t.use))) return null;
	if (t.unsaid !== undefined && (t.unsaid !== true || t.use === undefined || t.state !== "made")) return null;
	return t;
}

/** A plan as stored, read back: the record, or null for one this release does not read (left alone, never acted on). */
export function planOf(text) {
	let p;
	try {
		p = typeof text === "string" ? JSON.parse(text) : null;
	} catch {
		return null;
	}
	if (!plain(p) || p.v !== 1 || !isPlanId(p.id) || !isProjectId(p.project) || !PLAN_STATES.includes(p.state)) return null;
	if (typeof p.goal !== "string" || chars(p.goal) > PLAN_GOAL_MAX || /\p{Cc}/u.test(p.goal.replace(/[\n\t]/g, "")) || holdsTokenShape(p.goal) || !isIso(p.at) || !isIso(p.until)) return null;
	if (p.digest !== undefined && !/^[a-f0-9]{64}$/.test(p.digest)) return null;
	if (p.by !== null && planDateOf(p.by) === null) return null;
	if ([p.aim, p.helps].some((id) => id !== undefined && !isGoalId(id))) return null;
	if (!plain(p.who) || !TOKEN_NAME_RE.test(p.who.by ?? "") || !PLAN_VIA.includes(p.who.via)) return null;
	if (!Array.isArray(p.tasks) || p.tasks.length === 0 || p.tasks.length > PLAN_TASKS_MAX || p.tasks.some((t, i) => taskOf(t, i, PLAN_ENDED.includes(p.state)) === null)) return null;
	if (!Array.isArray(p.moved) || p.moved.length > PLAN_MOVED_MAX || p.moved.some((m) => !plain(m) || !ROADMAP_REF_RE.test(m.ref ?? "") || !isIso(m.at) || (m.why !== undefined && !PLAN_MOVE_WHY.includes(m.why)))) return null;
	return p;
}

/** A task without the person's words: what is kept once its issue is made or not known. */
export const wordlessTask = (t) => {
	const { title, text, pictures, back, ...rest } = t;
	return rest;
};

/**
 * A plan that ends now (`done`, `closed`, `expired`), with what that says (`closedBy` for a close): every task's words go, a
 * refused one's too, since nothing can try it again from then on. Its issues and their places stay as they are.
 */
export const endedPlan = (p, state, at, more = {}) => ({ ...p, state, endedAt: iso(at), ...more, tasks: p.tasks.map(wordlessTask) });

/** The plan's issues, in order: `{ n, ref, lane, closedAt }` of each task that was made. */
export const planIssues = (plan) => plan.tasks.filter((t) => t.state === "made").map((t) => ({ n: t.n, ref: t.ref, lane: t.lane ?? null, closedAt: t.closedAt ?? null }));
/** How many of a plan's issues have closed, and of how many tasks. */
export const planCounts = (plan) => ({ done: plan.tasks.filter((t) => t.state === "made" && t.closedAt).length, made: plan.tasks.filter((t) => t.state === "made").length, tasks: plan.tasks.length });
/**
 * Until when a plan keeps the goal moving: its `until`, but never past 30 days after its confirm, whatever a record written straight
 * into Valkey says.
 */
export const planUntil = (plan) => Math.min(Date.parse(plan.until), Date.parse(plan.at) + PLAN_MOVING_MS);
/** Whether a plan still moves its next issue into Now by itself. */
export const planMoving = (plan, at) => plan.state === "open" && at <= planUntil(plan);
/**
 * Why a plan moved one of its issues into Now by itself: `closed`, one of it closed (one move for each); `room`, none of its open
 * issues stood in Now, and Now had room (a plan placed whole into Next when Now was full).
 */
export const PLAN_MOVE_WHY = Object.freeze(["closed", "room"]);

/**
 * What tidying does to a plan at `at`: one asked past `PLAN_ASK_MS` expires (no host took it; nothing was made, and its words
 * go), one that ended past `PLAN_KEEP_MS` goes (null); else the plan itself.
 */
export function tidiedPlan(p, at) {
	if (p.state === "asked" && at - Date.parse(p.at) > PLAN_ASK_MS) return endedPlan(p, "expired", at);
	if (PLAN_ENDED.includes(p.state) && at - Date.parse(p.endedAt ?? p.at) > PLAN_KEEP_MS) return null;
	return p;
}

/**
 * KEYS: the plans hash. ARGV: plan id, the value it must hold now ("" for none), the value to set ("" to delete), the most plans
 * it holds. 1 when swapped, 0 when the plan is not as read, -1 when a new plan finds it full.
 */
const SWAP_SCRIPT = `
local cur = redis.call('HGET', KEYS[1], ARGV[1])
if (cur or '') ~= ARGV[2] then return 0 end
if ARGV[3] == '' then
  redis.call('HDEL', KEYS[1], ARGV[1])
else
  if not cur and redis.call('HLEN', KEYS[1]) >= tonumber(ARGV[4]) then return -1 end
  redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
end
return 1`;

/**
 * The plans of every project over one Valkey client (`hgetall`, `eval`). `rows(p)` each stored plan as `{ id, raw, plan }`
 * (`plan` null for one this release does not read), newest first; `swap(p, id, raw, next)` the one write, `"swapped"`, `"lost"`
 * (not as read) or `"full"`; `add(p, plan)` tidies first (an ended plan past its keep goes, and while the key is full the oldest
 * ended one makes room) and adds it. Throws only on infrastructure.
 */
export function makePlans({ redis, now = Date.now }) {
	async function rows(p) {
		const hash = (await redis.hgetall(plansKey(p))) ?? {};
		return Object.entries(hash).map(([id, raw]) => ({ id, raw, plan: planOf(raw) })).sort((a, b) => Date.parse(b.plan?.at ?? "") - Date.parse(a.plan?.at ?? ""));
	}
	async function swap(p, id, raw, next) {
		const got = Number(await redis.eval(SWAP_SCRIPT, 1, plansKey(p), id, raw ?? "", next === null ? "" : JSON.stringify(next), String(PLANS_MAX)));
		return got === 1 ? "swapped" : got === -1 ? "full" : "lost";
	}
	async function tidy(p) {
		const at = now();
		for (const row of await rows(p)) {
			if (row.plan === null) continue;
			const next = tidiedPlan(row.plan, at);
			if (next !== row.plan) await swap(p, row.id, row.raw, next);
		}
	}
	return {
		rows,
		swap,
		tidy,
		/** One plan, or null: `{ id, raw, plan }`. */
		async one(p, id) {
			const raw = await redis.hget(plansKey(p), id);
			return raw === null || raw === undefined ? null : { id, raw, plan: planOf(raw) };
		},
		async add(p, plan) {
			if (planOf(JSON.stringify(plan)) === null) throw Object.assign(new Error("a plan that does not read back"), { code: "invalid" });
			await tidy(p);
			let out = await swap(p, plan.id, "", plan);
			// The same goal confirmed again within `PLAN_SAME_MS` names the plan the first made (`planIdOf`): nothing is made twice.
			if (out === "lost") {
				const there = await this.one(p, plan.id);
				if (there?.plan && there.plan.digest !== undefined && there.plan.digest === plan.digest) return { outcome: "same", plan: there.plan };
			}
			while (out === "full") {
				const ended = (await rows(p)).filter((r) => r.plan !== null && PLAN_ENDED.includes(r.plan.state)).at(-1);
				if (!ended) break;
				await swap(p, ended.id, ended.raw, null);
				out = await swap(p, plan.id, "", plan);
			}
			return out === "swapped" ? { outcome: "added", plan } : { outcome: out };
		},
	};
}

/**
 * What each issue of `plans` needs, by reference (issue #1310, drive waits): a map of an issue's reference to the references of the
 * issues of its plan it needs, and for a need whose issue nobody knows (not made, refused, not known) `unknown:<plan>:<n>`, which
 * is never closed. Drive reads it beside the forge's own "blocked by" links, since where the plan wrote "Needs #N" in the text
 * only the plan knows it. A plan that ended (done, closed or expired) adds none: what it said its issues need is then the person's
 * to judge, so a need whose issue nobody knows never holds an item past a Close plan.
 */
export function planNeedsOf(plans) {
	const out = new Map();
	for (const p of Array.isArray(plans) ? plans : []) {
		if (p === null || PLAN_ENDED.includes(p.state)) continue;
		for (const t of p.tasks) {
			if (t.state !== "made" || t.needs.length === 0) continue;
			const on = t.needs.map((k) => p.tasks.find((x) => x.n === k)).map((need) => (need?.state === "made" ? need.ref : `unknown:${p.id}:${need?.n ?? 0}`));
			out.set(t.ref, [...new Set([...(out.get(t.ref) ?? []), ...on])]);
		}
	}
	return out;
}

/** Whether `ref` is one of a plan's issues, and which plan: the open or newest one that holds it, by `rows`. */
export function planOfRef(plans, ref) {
	const holding = (Array.isArray(plans) ? plans : []).filter((p) => p !== null && p.tasks.some((t) => typeof t.ref === "string" && t.ref.toLowerCase() === String(ref).toLowerCase()));
	return holding.find((p) => !PLAN_ENDED.includes(p.state)) ?? holding[0] ?? null;
}

export { iso as planIso };
