/**
 * The views an always-on automation proposes of its project (issue #1328, `INT-PROJECT-VIEW` "Proposals"). One whose entry names a
 * project (`project`) and keeps pages (`pages`) writes `/pages/views.json`, a reserved name in its own folder, and reads what
 * became of it in its read-only `/inbox`, as `views.json`. It never makes a view: a person adopts or dismisses each.
 *
 * THE FILE: `{ "version": 1, "views": [spec, ...] }`, at most `RESIDENT_VIEWS_MAX` specs and `RESIDENT_VIEWS_BYTES` in all, each judged
 * by the one validator. A custom view's `"page": {"name": "deps.html"}` is a page of its own (issue #1329). The worker reads it on each pages pass, behind the lease, and proposes a spec once: what each id last
 * asked is kept in Valkey (`resident:views:<name>`), so the same words read again a minute later, or after a restart, ask
 * nothing, and one a person dismissed comes back only once its words are others. One turned away for room (`view-full`,
 * `view-busy`, `view-store-unread`) is asked again on the next pass. A spec that leaves the file is forgotten here, and its proposal
 * stays with the person it waits for.
 *
 * THE ANSWER: `{ "version": 1, "at", "project", "views": [{ "id", "outcome", "reason"?, "field"?, "rule"? }] }`, or
 * `{ "version": 1, "at", "refused" }` for a file that is not one. Never throws.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { judgeProjectView } from "./project-view.mjs";
import { proposeProjectView, withOwnPage } from "./project-view-collect.mjs";
import { projectViewDigest } from "./project-view-store.mjs";
import { readResidentReservedFile } from "./resident-pins.mjs";

/** The reserved name in `/pages` (never kept as a page, for an entry with a project) and in `/inbox`. */
export const RESIDENT_VIEWS_FILE = "views.json";
export const RESIDENT_VIEWS_MAX = 4;
export const RESIDENT_VIEWS_BYTES = 40 * 1024;
export const RESIDENT_VIEWS_VERSION = 1;
export const RESIDENT_VIEWS_REFUSED = `views.json must be {"version": 1, "views": [up to ${RESIDENT_VIEWS_MAX} views]} of at most ${RESIDENT_VIEWS_BYTES} bytes`;
export const residentViewsKey = (name) => `resident:views:${name}`;
/** What is asked again on the next pass: the project had no room or could not be read, which says nothing of the spec. */
const AGAIN = Object.freeze(["view-full", "view-busy", "view-store-unread"]);

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/** What `views.json` in `dir` asks: `{ absent }`, `{ changing }`, `{ views }`, `{ refused }` or `{ unreadable }`. */
export function readResidentViewsFile(dir, { fs = nodeFs } = {}) {
	const file = readResidentReservedFile(dir, RESIDENT_VIEWS_FILE, { maxBytes: RESIDENT_VIEWS_BYTES, fs });
	if (file.refused) return { refused: RESIDENT_VIEWS_REFUSED };
	if (file.text === undefined) return file;
	let raw;
	try { raw = JSON.parse(file.text); } catch { return { refused: RESIDENT_VIEWS_REFUSED }; }
	if (raw === null || typeof raw !== "object" || Array.isArray(raw) || Object.keys(raw).sort().join(",") !== "version,views" || raw.version !== RESIDENT_VIEWS_VERSION || !Array.isArray(raw.views) || raw.views.length > RESIDENT_VIEWS_MAX) return { refused: RESIDENT_VIEWS_REFUSED };
	return { views: raw.views };
}

/** The sync the supervisor asks on each pages pass: `sync({ name, project, file, inbox, held })`, `file` the reader's answer. */
export function makeResidentViewsSync({ store, redis, now = () => Date.now(), fs = nodeFs, log = () => {} } = {}) {
	const asked = new Map(); // name -> { project, views: { id: { digest, outcome, reason } } }
	const said = new Map();
	const askedOf = async (name, project) => {
		if (!asked.has(name)) {
			let kept = null;
			try { kept = JSON.parse(await redis.get(residentViewsKey(name)) ?? "null"); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
			asked.set(name, kept !== null && typeof kept === "object" && kept.views !== null && typeof kept.views === "object" && !Array.isArray(kept.views) ? kept : { project, views: {} });
		}
		const held = asked.get(name);
		return held.project === project ? held : { project, views: {} };
	};
	const answer = (name, inbox, held, body) => {
		if (inbox === null || !held()) return;
		const key = JSON.stringify(body);
		if (said.get(name) === key) return;
		const temp = join(inbox, `.${RESIDENT_VIEWS_FILE}.${randomBytes(6).toString("hex")}`);
		try {
			fs.writeFileSync(temp, `${JSON.stringify({ ...body, at: new Date(now()).toISOString() })}\n`, { mode: 0o644, flag: "wx" });
			fs.renameSync(temp, join(inbox, RESIDENT_VIEWS_FILE));
			said.set(name, key);
		} catch (error) {
			log("resident_views_unanswered", { name, code: codeOf(error) });
		}
	};
	return {
		async sync({ name, project, file, inbox = null, held = () => true }) {
			try {
				if (typeof project !== "string" || !file || file.changing) return { skipped: true };
				if (file.unreadable) {
					log("resident_views_unread", { name, code: file.unreadable });
					return { skipped: true };
				}
				if (file.refused) {
					answer(name, inbox, held, { version: RESIDENT_VIEWS_VERSION, refused: file.refused });
					return { refused: file.refused };
				}
				const before = await askedOf(name, project);
				if (file.absent && Object.keys(before.views).length === 0) return { views: [] };
				const views = {};
				const answers = [];
				for (const asked of file.views ?? []) {
					if (!held()) return { skipped: true };
					const spec = withOwnPage(asked, { resident: name });
					const judged = judgeProjectView(spec);
					if (!judged.ok) {
						answers.push({ id: null, outcome: "refused", reason: judged.reason, field: judged.field, rule: judged.rule });
						continue;
					}
					const digest = projectViewDigest(judged.view);
					const prior = Object.hasOwn(before.views, judged.view.id) ? before.views[judged.view.id] : null;
					const got = prior?.digest === digest ? { outcome: prior.outcome, reason: prior.reason ?? null } : await proposeProjectView({ store, project, spec: judged.view, by: { kind: "resident", name } });
					if (!AGAIN.includes(got.reason)) views[judged.view.id] = { digest, outcome: got.outcome, reason: got.reason ?? null };
					answers.push({ id: judged.view.id, outcome: got.outcome, ...(got.reason ? { reason: got.reason } : {}) });
				}
				const next = { project, views };
				if (JSON.stringify(next) !== JSON.stringify(before) && held()) {
					if (Object.keys(views).length === 0) await redis.del(residentViewsKey(name));
					else await redis.set(residentViewsKey(name), JSON.stringify(next));
					asked.set(name, next);
				}
				answer(name, inbox, held, { version: RESIDENT_VIEWS_VERSION, project, views: answers });
				return { views: answers };
			} catch (error) {
				log("resident_views_failed", { name, code: codeOf(error) });
				return { failed: codeOf(error) };
			}
		},
		forget(name) {
			asked.delete(name);
			said.delete(name);
		},
	};
}
