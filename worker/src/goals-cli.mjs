/**
 * `pi-dispatch goals propose` (issue #1912, REQ-GOALS, REQ-AGENT-REQUESTS): a session in a terminal puts new goals before the person it works for, who
 * confirms them on the page Goals. It goes through the operator console and its rules (`console-client.mjs`), as `pi-dispatch requests` does.
 *
 * WHO MAY. An agent's token that a person let propose goals, on Settings > Access. The console judges the grant at the preview and at the confirm, and this
 * command decides nothing about it. An operator makes a goal on Goals itself, so the console refuses theirs here and says so.
 *
 * IT MAKES NO GOAL. What is sent waits on Goals with a box for each. `--preview` prints what would be proposed and sends nothing.
 */
import * as nodeFs from "node:fs";
import { parseArgs } from "node:util";
import { oneLine } from "./console-client.mjs";
import { jsonForTerminal, signedClient } from "./requests-cli.mjs";

export const GOALS_USAGE = Object.freeze([
	'pi-dispatch goals propose --name "<name>" [--why "<what it is for>"] [--day YYYY-MM-DD] [--label <label>] [--project <id>] [--helps <goal id>] --on-word-of "<what the person said>" [--preview] [--json]',
	'pi-dispatch goals propose --from <file.json> --on-word-of "<...>" [--preview] [--json]   (up to 8 goals at once)',
]);
const ONE = Object.freeze(["name", "why", "day", "label", "project", "helps"]);
/** The largest file read: eight goals with every word they may have are far below it. */
export const GOALS_FILE_MAX_BYTES = 64 * 1024;
const plain = (v) => (typeof v === "string" ? oneLine(v) : "");

/** The goals of a file, `{ goals }` or `{ usage }`: a list, or `{ "goals": [...] }`. The console judges each. */
export function goalsOfText(text) {
	let value;
	try { value = JSON.parse(text); } catch { return { usage: "the file of --from is no JSON" }; }
	const goals = Array.isArray(value) ? value : value?.goals;
	return Array.isArray(goals) && goals.length > 0 ? { goals } : { usage: 'the file of --from holds a list of goals, or {"goals": [...]}' };
}

export async function runGoals(argv, { env = process.env, out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`), deploymentEnv, cwd = process.cwd(), fs = nodeFs, deps = {} } = {}) {
	const fail = (words) => { err(`error: ${plain(words)}`); return 1; };
	const usage = (words) => { err(`error: ${words}\n${GOALS_USAGE.map((l) => `  ${l}`).join("\n")}`); return 1; };
	let parsed;
	try {
		parsed = parseArgs({ args: argv, allowPositionals: true, options: {
			name: { type: "string" }, why: { type: "string" }, day: { type: "string" }, label: { type: "string" }, project: { type: "string", multiple: true }, helps: { type: "string", multiple: true }, from: { type: "string" },
			"on-word-of": { type: "string" }, preview: { type: "boolean", default: false }, json: { type: "boolean", default: false }, console: { type: "string" }, yes: { type: "boolean", default: false },
		} });
	} catch (e) { return usage(e.message); }
	const { values, positionals: [verb, ...more] } = parsed;
	if (verb !== "propose") return usage(`${verb === undefined ? "say what to do:" : "goals takes"} propose`);
	if (more.length > 0) return usage("goals propose takes its words with flags alone");
	const given = ONE.filter((flag) => values[flag] !== undefined);
	if (values.from !== undefined && given.length > 0) return usage(`--from names a file with all of it, so it takes no --${given[0]}`);
	if (values.from === undefined && values.name === undefined) return usage("name the goal with --name, or a file of goals with --from");
	if (values["on-word-of"] === undefined) return usage("say on whose word, with --on-word-of: quote what the person said");
	let goals;
	if (values.from === undefined) goals = [{ name: values.name, ...Object.fromEntries(["why", "day", "label"].filter((k) => values[k] !== undefined).map((k) => [k, values[k]])), ...(values.project && { projects: values.project }), ...(values.helps && { helps: values.helps }) }];
	else {
		let text;
		try {
			if (fs.statSync(values.from).size > GOALS_FILE_MAX_BYTES) return fail(`the file of --from is larger than ${GOALS_FILE_MAX_BYTES / 1024} KB`);
			text = fs.readFileSync(values.from, "utf8");
		} catch (e) { return fail(`the file of --from could not be read (${typeof e?.code === "string" ? e.code : "error"})`); }
		const got = goalsOfText(text);
		if (got.usage) return usage(got.usage);
		goals = got.goals;
	}

	const { client, refusal } = await signedClient({ flag: values.console, yes: values.yes, env, err, deploymentEnv, cwd, deps, ask: deps.ask ?? (await import("./console-client.mjs")).askYesNo });
	if (refusal) return fail(refusal);
	try {
		// The console judges the grant and every word. It answers no person's token here, so nobody is asked.
		const done = await client.act("goals-propose", { goals, onWordOf: values["on-word-of"] }, { print: (l) => (values.json ? err : out)(plain(l)), confirm: async () => !values.preview });
		if (done.refusal) return fail(done.refusal);
		if (done.declined) { out(values.json ? jsonForTerminal({ sent: false }) : "Only a preview: nothing was sent."); return 0; }
		const id = plain(done.result?.proposal);
		out(values.json ? jsonForTerminal({ sent: true, proposal: id, goals: goals.length, page: "/goals" }) : "Proposed. It waits on Goals, and is a goal only once a person confirms it there.");
		return 0;
	} catch (e) {
		return fail(e?.name === "ConsoleError" ? e.message : `the console could not be asked (${typeof e?.code === "string" ? e.code : e?.message ?? "error"})`);
	} finally {
		await client.logout?.();
	}
}
