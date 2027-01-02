/**
 * `pi-dispatch failed list | remove` (issue #1885, REQ-FAILED-JOBS-TERMINAL): the failed jobs, seen and cleared from a terminal through the
 * operator console and its own rules (`console-client.mjs`, as `pi-dispatch requests`), so a session needs a token and never the queue's password.
 *
 * WHO MAY. An agent's token and an operator's, as in the console (`remove-all-failed` is unattended, since a removal starts nothing). An
 * agent is asked nothing; an operator is asked yes or no on this terminal, and no flag answers that. `--preview` removes nothing.
 *
 * WHICH JOBS IS THE CONSOLE'S TO SAY. This names them or says which kind is meant; the console finds them, looks at each once more right
 * before it goes, and leaves one that changed. Nothing here retries a job: that starts a paid run, and stays as it is.
 */
import { parseArgs } from "node:util";
import { connectConsole, oneLine } from "./console-client.mjs";
import { jsonForTerminal } from "./requests-cli.mjs";

export const FAILED_USAGE = Object.freeze([
	"pi-dispatch failed list [--json]",
	"pi-dispatch failed remove <jobId> [<jobId> ...] [--preview] [--json]",
	"pi-dispatch failed remove --replaced [--before YYYY-MM-DD] [--preview] [--json]",
	"pi-dispatch failed remove --all [--before YYYY-MM-DD] [--preview] [--json]",
]);
/** The most jobs one removal takes, the console's own (`BULK_MAX`). */
const AT_ONCE = 100;
const JOB_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;
/** What a removal is, said before it and after it. */
export const REMOVE_WORDS = "Their run records stay. A removed job can't be tried again.";

const plain = (v) => (typeof v === "string" ? oneLine(v) : "");
const some = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const count = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
/** `YYYY-MM-DD` that is a day there is. */
const isDay = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) && new Date(`${text}T00:00:00.000Z`).getTime() > 0 && new Date(`${text}T00:00:00.000Z`).toISOString().slice(0, 10) === text;

/** One failed job of the list, as lines. */
function jobLines(j, laterRunsUnread) {
	const when = plain(j.failedAt).slice(0, 16).replace("T", " ");
	return [
		`${plain(j.id)}  ${plain(j.item) || "no item"}${j.flow ? `  ${plain(j.flow)}` : ""}${when ? `  failed ${when} UTC` : ""}`,
		`    ${j.reason ? plain(j.reason) : j.reasonHeld === true ? "its reason is for a person to read" : j.reasonUnread === true ? "its reason could not be read" : "no reason on record"}, ${some(count(j.attempts), "attempt")}. ${laterRunsUnread ? "Whether a later run did it could not be read." : j.laterRun ? `Done since by ${plain(j.laterRun)}.` : "No later run that did it was found."}`,
	];
}

/** What a removal leaves, from the preview's own numbers (`rest`), as lines. */
function leftLines(rest) {
	const more = count(rest?.more), unseen = count(rest?.unseen), least = rest?.atLeast === true ? "at least " : "";
	return [
		...(Array.isArray(rest?.missing) && rest.missing.length > 0 ? [`Left alone, as no failed job now: ${rest.missing.map(plain).join(", ")}`] : []),
		...(more > 0 ? [`${least}${more} more ${more === 1 ? "matches" : "match"}: one removal takes ${AT_ONCE} at most, so run this again for ${more === 1 ? "it" : "them"}.`] : []),
		...(unseen > 0 ? [`${some(unseen, "older failed job")} ${unseen === 1 ? "was" : "were"} not looked at. Name a day with --before to reach ${unseen === 1 ? "it" : "them"}.`] : []),
	].map((l) => `${l[0].toUpperCase()}${l.slice(1)}`);
}

export async function runFailed(argv, { env = process.env, out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`), deploymentEnv, cwd = process.cwd(), deps = {} } = {}) {
	const fail = (words) => { err(`error: ${plain(words)}`); return 1; };
	const usage = (words) => { err(`error: ${words}\n${FAILED_USAGE.map((l) => `  ${l}`).join("\n")}`); return 1; };
	let parsed;
	try {
		parsed = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: "boolean", default: false }, preview: { type: "boolean", default: false }, replaced: { type: "boolean", default: false }, all: { type: "boolean", default: false }, before: { type: "string" }, console: { type: "string" }, yes: { type: "boolean", default: false } } });
	} catch (e) { return usage(e.message); }
	const { values, positionals: [verb, ...ids] } = parsed;
	if (verb !== "list" && verb !== "remove") return usage(verb === undefined ? "say what to do: list or remove" : "failed takes list or remove");
	if (verb === "list" && (ids.length > 0 || values.preview || values.replaced || values.all || values.before !== undefined)) return usage("failed list changes nothing, and takes --json alone");
	if (verb === "remove") {
		if ([ids.length > 0, values.replaced, values.all].filter(Boolean).length !== 1) return usage("failed remove takes the jobs' ids, or --replaced, or --all");
		const bad = ids.find((id) => !JOB_ID_RE.test(id));
		if (bad !== undefined) return usage("a job's id is letters, digits and . _ : -, as pi-dispatch failed list prints it");
		if (ids.length > AT_ONCE) return usage(`one removal takes ${AT_ONCE} jobs at most`);
		if (values.before !== undefined && (ids.length > 0 || !isDay(values.before))) return usage("--before takes a day, YYYY-MM-DD, and goes with --all or --replaced");
	}

	const open = await connectConsole({ flag: values.console ?? null, yes: values.yes, env, deploymentEnv, cwd, err, deps });
	if (open.refusal) return fail(open.refusal);
	const { client, ask } = open;
	try {
		if (verb === "list") {
			const got = await client.getJson("/api/failed");
			if (got.status !== 200) return fail(got.status === 404 && typeof got.json?.error !== "string" ? "this console has no list of failed jobs for a program: it is older than this command" : plain(got.json?.error) || `the console answered ${got.status}`);
			if (!Array.isArray(got.json?.jobs)) return fail("the console's answer has no list of failed jobs");
			if (values.json) { out(jsonForTerminal(got.json)); return 0; }
			const { jobs, more, laterRunsUnread } = got.json;
			if (jobs.length === 0) out("No failed job.");
			for (const j of jobs) for (const line of jobLines(j, laterRunsUnread === true)) out(line);
			if (count(more) > 0) out(`${more} more failed, older than these.`);
			return 0;
		}

		const body = ids.length > 0 ? { jobIds: [...new Set(ids)] } : { ...(values.replaced ? { replaced: true } : {}), ...(values.before === undefined ? {} : { before: values.before }) };
		const who = values.preview ? null : (await client.getJson("/api/whoami")).json;
		const say = (l) => (values.json ? err : out)(l);
		let shown = null, sent = false;
		const act = () => client.act("remove-all-failed", body, { confirm: async (preview) => {
			shown = { jobs: (Array.isArray(preview.targets) ? preview.targets : []).map((t) => plain(t?.jobId)), rest: preview.rest ?? null };
			say(`${values.preview ? "This would remove" : "To remove"}: ${some(shown.jobs.length, "failed job")}`);
			for (const t of preview.targets ?? []) say(`  ${plain(t?.jobId)}${t?.target ? `  ${plain(t.target)}` : ""}`);
			for (const l of leftLines(shown.rest)) say(l);
			say(REMOVE_WORDS);
			sent = values.preview ? false : who?.role === "agent" ? true : (await ask(`Remove ${shown.jobs.length === 1 ? "it" : "them"}? [y/N] `)) === true;
			return sent;
		} });
		let done;
		try {
			done = await act();
		} catch (e) {
			if (!sent) throw e;
			// The console was told to remove them and its answer did not come, so it may have: never said as a plain failure.
			if (values.json) out(jsonForTerminal({ removed: null, unconfirmed: shown.jobs }));
			return fail(`${e?.name === "ConsoleError" ? e.message : "the console's answer did not come"}. Not known: these jobs may be gone or not. Look with pi-dispatch failed list before you do this again`);
		}
		if (done.refusal) return fail(done.refusal);
		const left = { more: count(shown?.rest?.more), ...(shown?.rest?.atLeast === true ? { atLeast: true } : {}), ...(count(shown?.rest?.unseen) > 0 ? { unseen: shown.rest.unseen } : {}), ...(shown?.rest?.missing?.length > 0 ? { missing: shown.rest.missing } : {}) };
		if (!done.ok) {
			if (values.json) out(jsonForTerminal({ removed: [], preview: values.preview, wouldRemove: shown?.jobs ?? [], left }));
			else out(values.preview ? "Only a preview: nothing was removed." : "Nothing was removed.");
			return 0;
		}
		const results = Array.isArray(done.result?.results) ? done.result.results : [];
		const removed = results.filter((r) => r?.ok === true).map((r) => plain(r.jobId));
		const stayed = results.filter((r) => r?.ok !== true).map((r) => ({ id: plain(r?.jobId), why: plain(r?.reason), ...(r?.partial === true ? { unconfirmed: true } : {}) }));
		if (values.json) out(jsonForTerminal({ removed, stayed, left }));
		else {
			out(`Removed ${some(removed.length, "failed job")}.`);
			for (const r of stayed) out(r.unconfirmed ? `Not known: ${r.id} may be gone or not. Look with pi-dispatch failed list.` : `Stays: ${r.id}, which changed since or could not be removed${r.why ? ` (${r.why})` : ""}`);
		}
		if (done.result?.warning === "tracking-incomplete") err("warning: the audit log could not take the receipt of every removal. They were made, so do not do this again.");
		return removed.length > 0 ? 0 : 1;
	} catch (e) {
		return fail(e?.name === "ConsoleError" ? e.message : `the console could not be asked (${typeof e?.code === "string" ? e.code : e?.message ?? "error"})`);
	} finally {
		await client.logout?.();
	}
}
