/**
 * The host's side of a goal (issue #1310, `INT-ROADMAP-STATE` "Plans", `CONST-TRIGGER-AUTHOR-GATE` "AN OPERATOR START"): the host
 * that keeps a project's roadmap (it serves the project's roadmap trigger, roadmap-cadence.mjs) takes each plan a person
 * confirmed, opens its issues with its own forge identity, links what waits on what, places them as that person's own moves, and
 * then keeps the goal moving. What may be asked and how it is stored is goal-plan.mjs's, which the console shares.
 *
 * EACH ISSUE IS MADE AT MOST ONCE. A task is claimed in the record (`taken`) in one compare and set before its forge is asked,
 * and the audit row is written before that: an answer that does not say the forge refused it (a timeout, a server error, a body
 * with no number, a host that stopped) leaves the task `unknown`, and a person looks. Nobody asks a forge again whether it would
 * make the same issue. One after the other, in order, so a later task's text can name the earlier one's number.
 *
 * WHOSE IT IS. Each issue's work record says who confirmed it (`openedFor`, `INT-WORK-RECORD`), written from the forge's own
 * answer by this host alone, as New task's are: that is what lets its follow-ups stand on the person's confirm where the forge
 * names pi-dispatch's own account as the author (`saidSoOn`, follow-up-start.mjs). No run is named there: a plan starts none.
 *
 * WHERE IT GOES. Each made issue is placed at once, as the confirming person's move (written as theirs, audited as theirs, and
 * for drive a person's say-so in Now): into Now while Now has room under its limit and every task before it went there too,
 * else into Next, after what is there. Never past the limit.
 *
 * KEEP THE GOAL MOVING (the owner's decision of 9 Dec, question 2). While a plan is open, and for 30 days after its confirm at
 * most, each issue of it that closed lets one more of it into Now once Now has room: the first that still stands in Next, as the
 * confirming person's placement, the log row naming the plan. One a person moved elsewhere, dropped or pinned is passed over. A
 * plan whose every issue closed is `done`; one past its days closes by itself. Closing moves nothing back.
 */
import { PLAN_TAKEN_MS, endedPlan, issueTextOf, planMoving, tidiedPlan, wordlessTask } from "./goal-plan.mjs";
import { makeRefused, newItemRef } from "./roadmap-asks.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { planPersonMove } from "./roadmap-person.mjs";
import { readIsIncomplete } from "./roadmap-collect.mjs";
import { positionsOf } from "./roadmap-plan.mjs";
import { personsNow } from "./roadmap-store.mjs";
import { workItemOf } from "./work-record.mjs";
import { ROADMAP_DEFAULTS } from "./projects.mjs";
import { WORK_KEPT_MS } from "./retention.mjs";
import { withPicturesNote } from "./task-pictures.mjs";

const iso = (ms) => new Date(ms).toISOString();
const goalCodeOf = (error) => (typeof error?.code === "string" ? error.code : "error");
const numberOf = (ref) => Number(/#([1-9][0-9]*)$/.exec(ref)?.[1]);
const links = (list) => (Array.isArray(list) ? list.filter((r) => typeof r === "string") : []);

/** The plan with task `n` changed by `change`. */
const withTask = (plan, n, change) => ({ ...plan, tasks: plan.tasks.map((t) => (t.n === n ? change(t) : t)) });

/**
 * The taker. `plans` is `makePlans`'s; `store` the roadmap store; `projects()` the live parsed projects.json; `makeItem(member,
 * { title, body })` `{ number, actor?, id? }` and `linkItem(member, number, blocker)` as new-task-forges.mjs says, each throwing
 * with the HTTP `status` or `notSent`; `work` the work store; `pictures` `makeTaskPictures`'s and `consoleUrl` the console's address as its readers
 * reach it, or null (issue #1697): without the first this host takes no plan with a picture. `openNow({ member, ref })` an issue as its forge has it now
 * (`makeOpenNow`) and `addComment(scope, number, text)` one comment on it (issue #1698), both for a task that an issue takes the place of: without them this host
 * takes no plan that has one. `cameBack` is `makeCameBack`'s. `take(project)` never throws for one plan.
 */
export function makePlanTaker({ plans, store, projects = () => [], makeItem, linkItem, work, pictures = null, consoleUrl = null, openNow = null, addComment = null, cameBack = null, host = "worker", now = Date.now, log = () => {} }) {
	/** Write `next` over `held`: the new `{ id, raw, plan }`, or null where the plan was not as read (another host has it). */
	async function put(project, held, next) {
		const out = await plans.swap(project, held.id, held.raw, next);
		if (out !== "swapped") {
			log("plan_unwritten", { project, plan: held.id, outcome: out });
			return null;
		}
		return { id: held.id, raw: JSON.stringify(next), plan: next };
	}

	/** The audit row, as every roadmap write's: `true` once appended. */
	function audited(project, row) {
		try {
			store.record({ at: iso(now()), project, ...row });
			return true;
		} catch (error) {
			log("roadmap_audit_unwritten", { project, code: goalCodeOf(error) });
			return false;
		}
	}

	/** Its work record says who it was opened for, before anything starts on it: the follow-ups' say-so (`saidSoOn`). */
	async function noteOpened(member, number, { by, at, actor, title }) {
		const m = memberRepo(member);
		const item = workItemOf(m.kind, m.repo, { type: "issue", number });
		try {
			const openedFor = { by, at, actor: actor ?? null };
			const written = await work.update(item, (current) => (current.openedFor ? current : { ...current, type: current.type ?? "issue", openedFor }), { create: true });
			if (written !== "ok" && written !== "unchanged") log("plan_opened_for_unwritten", { item, code: typeof written === "string" ? written : written?.error ?? "error" });
		} catch (error) {
			log("plan_opened_for_unwritten", { item, code: goalCodeOf(error) });
		}
		// Its title for the board and the plan's page, which show a task before any run of it ends. Never what anything waits for.
		await Promise.resolve(work.noteTitle?.(item, title)).catch(() => {});
	}

	/**
	 * Issue #1697: a task's pictures are its issue's from here on, before the roadmap can start anything on it. Its issue is made and is never made
	 * again, so this is tried a few times and then said: the issue's own text says that they are there, and a run of it reads that.
	 */
	async function notePictures(task, item) {
		if (task.pictures === undefined) return;
		let code = "unwired";
		for (let i = 0; pictures !== null && i < 3; i += 1) {
			if (i > 0) await new Promise((resolve) => setTimeout(resolve, 250 * i));
			// One that was there may have pictures of its own, which stay.
			const got = await (task.use === undefined ? pictures.attach(item, task.pictures) : pictures.attachMore(item, task.pictures));
			if (got.error === undefined) return;
			code = got.error;
			if (["full", "newer"].includes(code)) break;
		}
		log("plan_pictures_unwritten", { item, code });
	}

	/**
	 * Put `ref` on the roadmap as the confirming person's move: into Now where `lane` asks for it and Now has room under its limit,
	 * else at the end of Next. The lane it went to, or null where it could not be placed (the issue stays on the forge, and the plan
	 * says so).
	 */
	async function place(project, entry, plan, task, ref, lane) {
		const at = now();
		const nowLimit = entry.roadmap?.nowLimit ?? ROADMAP_DEFAULTS.nowLimit;
		// Where it stood in Now, once it is out of it for the way back in below: left there, it is one of Next like any other of the goal.
		let again = null;
		// Its facts beside the last read's, so a person's move judges it open: no title, no author and no text.
		try {
			const prior = await store.items(project);
			const base = prior && !prior.corrupt && Array.isArray(prior.items) ? prior : { at: iso(at), cut: true, repos: [], items: [] };
			const before = base.items.find((i) => i?.ref === ref) ?? null;
			// One that was there before the plan (issue #1698) keeps what the read said of it.
			const fact = task.use !== undefined && before !== null ? before : { ref, member: task.member, kind: "issue", draft: false, updatedAt: at, blockedBy: links(before?.blockedBy), blocks: links(before?.blocks), parent: before?.parent ?? null, children: links(before?.children), closes: [], entered: Number.isFinite(before?.entered) ? before.entered : at };
			const facts = { ...base, items: [...base.items.filter((i) => i?.ref !== ref), fact] };
			await store.setItems(project, facts);
			for (let attempt = 0; attempt < 5; attempt += 1) {
				const [current, pins] = await Promise.all([store.current(project), store.pins(project)]);
				if (current?.corrupt) return null;
				// And where it stood in Now already, it stays there. One that only the roadmap's own update put there is nobody's word that pi may start it
				// (`personsNow`), which this goal is: out of Now and in again is how a person says that, and drive then starts it as the others.
				const was = positionsOf(current?.roadmap ?? null).get(ref) ?? null;
				const stands = task.use !== undefined && was?.lane === "now";
				if (stands && (entry.roadmap?.mode !== "drive" || personsNow(current, pins ?? {}, entry.roadmap?.alone ?? ROADMAP_DEFAULTS.alone).has(ref))) return "now";
				const inNow = (current?.roadmap?.lanes?.now ?? []).filter((r) => r !== ref).length;
				const to = !stands && (again !== null || (lane === "now" && inNow < nowLimit)) ? "now" : "next";
				const planned = planPersonMove({ project, current, facts, pins: pins ?? {}, ref, lane: to, position: again === null || stands ? null : Math.min(again, inNow + 1) });
				if (planned.refusal) {
					log("plan_unplaced", { project, plan: plan.id, ref });
					return again === null ? null : "next";
				}
				if (planned.unchanged) return positionsOf(current?.roadmap ?? null).get(ref)?.lane ?? to;
				const change = planned.changes[0];
				const out = await store.write(project, { roadmap: planned.roadmap, expectedId: planned.expectedId, writer: { kind: "person", by: plan.who.by }, row: { outcome: "applied", kind: "person-move", ref, from: change.from, to: change.to, ask: "plan", plan: plan.id }, now: now(), touched: [ref] });
				if (out?.outcome === "applied" && !stands) return to;
				if (out?.outcome === "applied") again = was.index + 1;
			}
		} catch (error) {
			log("plan_unplaced", { project, plan: plan.id, ref, code: goalCodeOf(error) });
		}
		return again === null ? null : "next";
	}

	/**
	 * Issue #1698: the words of a task that an issue takes the place of, as one comment on it: `{ got, more }`, the issue as `makeItem` would have answered it, or
	 * `{ state, more }`, how the task ends. THE COMMENT IS WRITTEN AT MOST ONCE, as an issue is made once. The issue is there whether its answer came or not, so
	 * one that says nothing leaves the task made, and the page says that nobody knows whether its words are.
	 */
	async function useOne(project, h, task, text, writer) {
		const number = numberOf(task.use);
		const row = { plan: h.id, task: task.n, ref: task.use, member: task.member, writer };
		let there;
		try {
			there = await openNow({ member: task.member, ref: task.use });
		} catch (error) {
			log("plan_use_unread", { project, plan: h.id, task: task.n, code: Number.isSafeInteger(error?.status) ? error.status : goalCodeOf(error) });
			there = { why: "unread" };
		}
		if (there.why !== undefined) return { state: "refused", more: { why: there.why } };
		const got = { number, ...(Number.isSafeInteger(there.item.id) && { id: there.item.id }) };
		try {
			await addComment(there.scope, number, text);
			audited(project, { outcome: "commented", ...row });
			return { got, more: {} };
		} catch (error) {
			const status = Number.isSafeInteger(error?.status) ? { status: error.status } : {};
			const refused = makeRefused(error);
			audited(project, { outcome: refused || error?.notSent === true ? "comment-refused" : "comment-unknown", ...row, ...status });
			if (error?.notSent === true) return { state: "refused", more: { why: "no-credential" } };
			return refused ? { state: "refused", more: { why: "forge-refused", ...status } } : { got, more: { unsaid: true } };
		}
	}

	/** Make task `n` of the held plan: the held plan after it, or null once another host has it. */
	async function makeOne(project, entry, held, n) {
		let h = held;
		const task = h.plan.tasks.find((t) => t.n === n);
		const writer = { kind: "person", by: h.plan.who.by };
		// Claimed first: from here on nobody asks a forge for this task again.
		h = await put(project, h, withTask(h.plan, n, (t) => ({ ...t, state: "taken" })));
		if (h === null) return null;
		// One the forge refuses can be tried again as long as the goal goes on, with its pictures.
		if (task.pictures !== undefined) await pictures?.hold(task.pictures, WORK_KEPT_MS);
		const end = async (state, more) => {
			log(`plan_task_${state}`, { project, plan: h.id, task: n, ...(more.why && { why: more.why }), ...(Number.isSafeInteger(more.status) && { status: more.status }) });
			// A refused task keeps its words for Try this one again; one not known keeps its title, which a later task's text names it by.
			return put(project, h, withTask(h.plan, n, (t) => ({ ...(state === "refused" ? t : { ...wordlessTask(t), title: t.title }), state, ...more })));
		};
		if (!(Array.isArray(entry.members) && entry.members.includes(task.member))) return end("refused", { why: "member-gone" });
		const used = task.use !== undefined;
		if (!audited(project, used ? { outcome: "comment", plan: h.id, task: n, ref: task.use, member: task.member, writer } : { outcome: "make", plan: h.id, task: n, member: task.member, writer })) return end("refused", { why: "unrecorded" });
		const { text, linked } = issueTextOf(task, h.plan.tasks);
		const use = !used ? null : await useOne(project, h, task, withPicturesNote([`**${task.title}**`, text].filter((part) => part !== "").join("\n\n"), task.pictures ?? [], consoleUrl), writer);
		if (use?.state !== undefined) return end(use.state, use.more);
		let got = use?.got;
		try {
			got ??= await makeItem(task.member, { title: task.title, body: withPicturesNote(text === "" ? null : text, task.pictures ?? [], consoleUrl) });
		} catch (error) {
			const status = Number.isSafeInteger(error?.status) ? error.status : null;
			const refused = makeRefused(error);
			audited(project, { outcome: refused ? "make-refused" : "make-unknown", plan: h.id, task: n, member: task.member, ...(status !== null && { status }), writer });
			if (error?.notSent === true) return end("refused", { why: "no-credential" });
			if (refused) return end("refused", { why: "forge-refused", ...(status !== null && { status }) });
			return end("unknown", { why: "no-answer", ...(status !== null && { status }) });
		}
		const number = Number(got?.number);
		const ref = newItemRef(task.member, number);
		if (ref === null) return end("unknown", { why: "no-answer" });
		const madeAt = now();
		const item = workItemOf(memberRepo(task.member).kind, memberRepo(task.member).repo, { type: "issue", number });
		// Whose it is, on the item's record, before anything else: whatever becomes of the plan's own write, its follow-ups know it. An issue that was there keeps
		// who opened it, and its title.
		if (!used) {
			audited(project, { outcome: "made", plan: h.id, task: n, ref, member: task.member, writer });
			await noteOpened(task.member, number, { by: h.plan.who.by, at: madeAt, actor: got.actor, title: task.title });
			if (task.back !== undefined && cameBack !== null && (await cameBack.note(item, task.back)) !== "ok") log("plan_came_back_unwritten", { project, plan: h.id, task: n });
		}
		await notePictures(task, item);
		// The reference next, the person's words out: they are on the forge now.
		const made = (t) => ({ ...wordlessTask(t), state: "made", ref, madeAt: iso(madeAt), ...(Number.isSafeInteger(got.id) && { id: got.id }), ...(typeof got.actor === "string" && { actor: got.actor }), ...(use?.more ?? {}) });
		const texted = task.needs.filter((k) => !linked.includes(k));
		const id = h.id;
		h = await put(project, h, withTask(h.plan, n, made));
		if (h === null) {
			// The plan changed under this host (a person's press, another host): read it again, and where the task still waits for
			// what this host made, say what it made, so an issue that is on the forge is never lost to its plan. Its links are not
			// written now, on a plan this host no longer holds as read: each is said unlinked, with no status since no forge was
			// asked, so the plan's page asks a person to add it (row A's review of #1363), and what its text names is said too.
			const again = await plans.one(project, id);
			const left = (t) => ({ ...made(t), ...(linked.length > 0 && { unlinked: linked.map((k) => ({ n: k })) }), ...(texted.length > 0 && { texted }) });
			if (again?.plan && again.plan.tasks.find((t) => t.n === n)?.state === "taken") await put(project, again, withTask(again.plan, n, left));
			log("plan_task_made", { project, plan: id, task: n, item: ref, late: true, ...(linked.length > 0 && { unlinked: linked.length }) });
			return null;
		}
		log("plan_task_made", { project, plan: h.id, task: n, item: ref });
		// What waits on what, where the forge has a link for it; what it could not write is said, and its text names nothing more.
		const done = [];
		const failed = [];
		for (const k of linked) {
			const need = h.plan.tasks.find((t) => t.n === k);
			try {
				await linkItem(task.member, number, { repo: memberRepo(need.member).repo, number: numberOf(need.ref), ...(Number.isSafeInteger(need.id) && { id: need.id }) });
				done.push(k);
			} catch (error) {
				failed.push({ n: k, ...(Number.isSafeInteger(error?.status) && { status: error.status }) });
				log("plan_link_failed", { project, plan: h.id, task: n, need: k, status: Number.isSafeInteger(error?.status) ? error.status : null });
			}
		}
		if (done.length + failed.length + texted.length > 0) {
			h = await put(project, h, withTask(h.plan, n, (t) => ({ ...t, ...(done.length > 0 && { linked: done }), ...(failed.length > 0 && { unlinked: failed }), ...(texted.length > 0 && { texted }) })));
			if (h === null) return null;
		}
		return placed(project, entry, h, task, ref);
	}

	/** The plan once `task`, whose issue is `ref`, has its place on the roadmap; null where the plan changed under it. */
	async function placed(project, entry, h, task, ref) {
		// Into Now only while every task of it before this one went there too: the order is the person's.
		const earlier = h.plan.tasks.filter((t) => t.n < task.n && t.state === "made");
		const lane = await place(project, entry, h.plan, task, ref, earlier.every((t) => t.lane === "now") ? "now" : "next");
		return put(project, h, withTask(h.plan, task.n, (t) => ({ ...t, lane, ...(lane !== null && { placedAt: iso(now()) }) })));
	}

	/** Every task that waits to be made, in order, then the plan open. */
	async function make(project, entry, held) {
		let h = await put(project, held, { ...held.plan, state: "making", host, takenAt: iso(now()) });
		if (h === null) return null;
		log("plan_taken", { project, plan: h.id });
		for (const task of h.plan.tasks.filter((t) => t.state === "asked")) {
			h = await makeOne(project, entry, h, task.n);
			if (h === null) return null;
		}
		const { host: _host, takenAt: _taken, ...rest } = h.plan;
		return put(project, h, { ...rest, state: "open" });
	}

	/**
	 * Keep an open plan moving: what closed of it, done once all of it has, closed past its days, and one more of it into Now for
	 * each of its issues that closed while Now has room.
	 */
	async function keep(project, entry, held) {
		const at = now();
		let h = held;
		if (!planMoving(h.plan, at)) {
			log("plan_closed", { project, plan: h.id, by: "itself" });
			return put(project, h, endedPlan(h.plan, "closed", at, { closedBy: null }));
		}
		const facts = await store.items(project);
		// Only a whole read says that an item is not open: one cut short may have missed it.
		if (!facts || facts.corrupt || !Array.isArray(facts.items) || readIsIncomplete(facts)) return h;
		const open = new Set(facts.items.map((i) => i?.ref));
		// And a read made after the issue was: one that began before it existed would not hold it, and say nothing of it.
		const readAt = Date.parse(facts.at ?? "");
		const closing = h.plan.tasks.filter((t) => t.state === "made" && !t.closedAt && !open.has(t.ref) && readAt > Date.parse(t.madeAt ?? t.placedAt ?? h.plan.at));
		if (closing.length > 0) {
			h = await put(project, h, { ...h.plan, tasks: h.plan.tasks.map((t) => (closing.includes(t) ? { ...t, closedAt: iso(at) } : t)) });
			if (h === null) return null;
		}
		const made = h.plan.tasks.filter((t) => t.state === "made");
		const waiting = h.plan.tasks.some((t) => t.state === "asked" || t.state === "taken");
		if (made.length > 0 && !waiting && made.every((t) => t.closedAt)) {
			log("plan_done", { project, plan: h.id });
			return put(project, h, endedPlan(h.plan, "done", at));
		}
		// One more into Now for each issue of it that closed and has not let one in yet; and, once in the plan's life, one where none
		// of its open issues stands in Now, so a plan placed whole into Next while Now was full has its first go in once there is
		// room. Only once: a person who takes its issues out of Now again has said so, and nothing closed lets another in.
		for (let tries = 0; tries < h.plan.tasks.length; tries += 1) {
			const [current, pins] = await Promise.all([store.current(project), store.pins(project)]);
			if (!current || current.corrupt) return h;
			const nowLimit = entry.roadmap?.nowLimit ?? ROADMAP_DEFAULTS.nowLimit;
			if ((current.roadmap?.lanes?.now ?? []).length >= nowLimit) return h;
			const where = positionsOf(current.roadmap);
			const moved = new Set(h.plan.moved.map((m) => m.ref));
			const credit = made.filter((t) => t.closedAt).length - h.plan.moved.filter((m) => m.why !== "room").length;
			// A used issue (issue #1698) stood in Now before the goal was there. While the plan has a task before it in Next, that says nothing of the goal's own
			// order: it may wait for that one, which would then never go in. One that a person took out of Now is their word, and lets nothing in.
			const going = made.filter((t) => !t.closedAt), laneNow = (t) => where.get(t.ref)?.lane;
			const inNow = going.some((t) => laneNow(t) === "now" && !(t.use !== undefined && going.some((e) => e.n < t.n && e.lane === "next" && laneNow(e) === "next")));
			const why = credit > 0 ? "closed" : !inNow && !h.plan.moved.some((m) => m.why === "room") ? "room" : null;
			if (why === null) return h;
			// The first of it that stands in Next where the plan put it: one a person moved (out of Now too), dropped or pinned is
			// passed over, and an item a person took out of Now is never put back.
			const next = made.find((t) => !t.closedAt && !moved.has(t.ref) && t.lane === "next" && where.get(t.ref)?.lane === "next" && !Object.hasOwn(pins ?? {}, t.ref));
			if (!next) return h;
			const planned = planPersonMove({ project, current, facts, pins: pins ?? {}, ref: next.ref, lane: "now" });
			if (planned.refusal || planned.unchanged) return h;
			// The plan's own write first, over the plan as it was read: a plan a person closed meanwhile is not as read, and nothing moves.
			const at = iso(now());
			const before = h;
			h = await put(project, h, { ...h.plan, moved: [...h.plan.moved, { ref: next.ref, at, why }], tasks: h.plan.tasks.map((t) => (t.n === next.n ? { ...t, lane: "now" } : t)) });
			if (h === null) return null;
			// Where nobody knows whether it was written, the item itself says so: the plan goes back too, unless it is in Now.
			const out = await store.write(project, { roadmap: planned.roadmap, expectedId: planned.expectedId, writer: { kind: "person", by: h.plan.who.by }, row: { outcome: "applied", kind: "person-move", ref: next.ref, from: "next", to: "now", ask: "plan", plan: h.id, moving: true }, now: now(), touched: [next.ref] }).catch(async (error) => {
				const there = await store.current(project).catch(() => null);
				if (positionsOf(there?.roadmap ?? null).get(next.ref)?.lane !== "now") await put(project, h, before.plan).catch(() => null);
				throw error;
			});
			if (out?.outcome !== "applied") {
				// Not moved after all: the plan says so again, so the move is tried at the next look.
				await put(project, h, before.plan);
				return null;
			}
			log("plan_moved", { project, plan: h.id, item: next.ref, why });
		}
		return h;
	}

	/** One plan of `project`, as it stands. */
	async function one(project, entry, row) {
		const at = now();
		const tidy = tidiedPlan(row.plan, at);
		if (tidy !== row.plan) {
			if (tidy?.state === "expired") log("plan_expired", { project, plan: row.id });
			await plans.swap(project, row.id, row.raw, tidy);
			return;
		}
		let held = row;
		const p = held.plan;
		if (p.state === "making") {
			if (at - Date.parse(p.takenAt ?? p.at) <= PLAN_TAKEN_MS) return;
			// The host that took it went quiet: what it was asking a forge is not known, and is never asked again.
			log("plan_taken_stale", { project, plan: held.id, host: p.host ?? null });
			// One that an issue takes the place of (issue #1698) is there all the same, and only its comment is not known.
			const used = p.tasks.filter((t) => t.state === "taken" && t.use !== undefined);
			if (pictures === null && used.some((t) => t.pictures !== undefined)) return;
			held = await put(project, held, { ...p, state: "open", tasks: p.tasks.map((t) => (t.state !== "taken" ? t : t.use !== undefined ? { ...wordlessTask(t), state: "made", ref: t.use, madeAt: iso(at), unsaid: true } : { ...wordlessTask(t), title: t.title, state: "unknown", why: "host-stopped" })) });
			if (held === null) return;
			for (const task of used) {
				await notePictures(task, workItemOf(memberRepo(task.member).kind, memberRepo(task.member).repo, { type: "issue", number: numberOf(task.use) }));
				held = await placed(project, entry, held, task, task.use);
				if (held === null) return;
			}
		}
		if (pictures === null && held.plan.tasks.some((t) => t.pictures !== undefined)) return;
		if ((openNow === null || addComment === null) && held.plan.tasks.some((t) => t.use !== undefined && t.state === "asked")) return;
		if (held.plan.state === "asked" || (held.plan.state === "open" && held.plan.tasks.some((t) => t.state === "asked"))) {
			held = await make(project, entry, held);
			if (held === null) return;
		}
		if (held.plan.state === "open") await keep(project, entry, held);
	}

	return {
		/** Take and keep each plan of `project`, a host that keeps its roadmap; never throws for one plan. */
		async take(project) {
			const entry = (projects() ?? []).find((p) => p.id === project);
			if (!entry?.roadmap || entry.roadmap.mode === "off") return;
			for (const row of await plans.rows(project)) {
				if (row.plan === null) continue;
				try {
					await one(project, entry, row);
				} catch (error) {
					log("plan_failed", { project, plan: row.id, code: goalCodeOf(error) });
				}
			}
		},
	};
}
