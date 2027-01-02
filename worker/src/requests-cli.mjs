/**
 * `pi-dispatch requests list | show | answer | report | tick | withdraw` (issue #1736, REQ-AGENT-REQUESTS): the requests that wait for a person, read and
 * handled from a terminal session, through the operator console and its own rules (`console-client.mjs`, as `pi-dispatch chat`).
 *
 * WHO MAY. An operator's token reads and does all of it, and is asked yes or no before anything is sent, on this terminal alone: no flag
 * answers that. An agent's token may do what a person's grant on Settings > Access names, and is asked nothing: the console judges the
 * grant at the preview and at the confirm, and this command decides nothing about it. `--preview` prints what would happen and sends nothing.
 *
 * WHAT A REQUEST SAYS IS NOT THIS COMMAND'S. Its words come from a run, and through it from issues and pages, so each of their lines is
 * drawn behind a `|`, scrubbed for the terminal, and `--json` keeps them in their own fields: none can pass for a line of this command.
 */
import { parseArgs } from "node:util";
import { askHidden, askYesNo, consoleAddressOf, consoleToken, dotenvTrustRefusal, makeConsoleClient, oneLine } from "./console-client.mjs";

export const REQUESTS_USAGE = Object.freeze([
	"pi-dispatch requests list [--project <id>] [--json]",
	"pi-dispatch requests show <request> [--json]",
	'pi-dispatch requests answer <request> --choice <key> | --text "<words>" | --approve | --decline  --on-word-of "<what the person said>" [--preview] [--json]',
	'pi-dispatch requests answer <request> --pick <question>=<choice> --say <question>="<words>" --on-word-of "<...>"   (a request with more than one question: one for each)',
	'pi-dispatch requests report <request> --outcome done|cannot [--reference <text>] [--date YYYY-MM-DD] [--note "<text>"] --on-word-of "<...>" [--preview] [--json]',
	'pi-dispatch requests tick <request> --step <number> [--undo] --on-word-of "<...>" [--preview] [--json]',
	'pi-dispatch requests withdraw <request> --on-word-of "<what the person said>" --reason "<why>" [--link <url>] [--preview] [--json]',
]);
/** The flags each verb that changes something takes, beside `COMMON_FLAGS`. */
const VERB_FLAGS = Object.freeze({
	answer: ["choice", "text", "approve", "decline", "pick", "say"],
	report: ["outcome", "reference", "date", "note"],
	tick: ["step", "undo"],
	withdraw: [],
});
const COMMON_FLAGS = Object.freeze(["on-word-of", "reason", "link", "preview"]);
const VERBS = Object.freeze(["list", "show", ...Object.keys(VERB_FLAGS)]);
const ASK_WORDS = Object.freeze({ answer: "Send it? [y/N] ", report: "Send it? [y/N] ", tick: "Do it? [y/N] ", withdraw: "Withdraw it? [y/N] " });
const DONE_WORDS = Object.freeze({ answer: "Answered.", report: "Reported.", tick: "Done.", withdraw: "Withdrawn." });
/** The fewest characters of an id that name a request. */
export const REQUEST_ID_MIN = 8;
const ID_RE = /^[a-f0-9]{8,64}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const UNSEEN = /[\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g;

/** JSON a terminal draws as it is: what a terminal would act on, and what nobody sees, is written as its escape. */
export const jsonForTerminal = (value) => JSON.stringify(value, null, 2).replace(UNSEEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

const KIND_WORDS = Object.freeze({ approval: "approval", todo: "To do", question: "question" });
const plain = (v) => (typeof v === "string" ? oneLine(v) : "");

/** `line` cut to rows of `width` cells, at a space where there is one: a terminal that wraps a line by itself gives the rest no mark. */
export function rowsOf(line, width) {
	if (!Number.isSafeInteger(width)) return [line];
	const rows = [];
	let row = "", cells = 0;
	for (const c of line) {
		// Counted wide wherever it may be: a row too short is only short.
		const w = c.codePointAt(0) >= 0x1100 ? 2 : 1;
		if (cells + w > width) {
			const space = row.lastIndexOf(" ");
			const cut = space > 0 ? space + 1 : row.length;
			rows.push(row.slice(0, cut));
			row = row.slice(cut);
			cells = [...row].reduce((n, x) => n + (x.codePointAt(0) >= 0x1100 ? 2 : 1), 0);
		}
		row += c;
		cells += w;
	}
	rows.push(row);
	return rows;
}

/** `key=value` of `--pick` and `--say`, or null. */
const pairOf = (text) => { const at = text.indexOf("="); return at < 1 || at === text.length - 1 ? null : [text.slice(0, at).trim(), text.slice(at + 1)]; };

/** What `verb` sends about the request `r`, `{ action, body }`, or `{ usage }`. The console judges every value; this decides only which one is meant. */
export function sendOf(verb, r, values) {
	const named = { questionId: r.id, generation: r.generation };
	if (verb === "withdraw") return { action: "question-withdraw", body: named };
	if (verb === "tick") {
		const step = /^\d{1,3}$/.test(values.step ?? "") ? Number(values.step) : null;
		return step === null ? { usage: "tick takes --step with the step's number" } : { action: "todo-tick", body: { ...named, steps: step, done: values.undo !== true } };
	}
	if (verb === "report") {
		if (values.outcome === undefined) return { usage: "report takes --outcome done or cannot" };
		return { action: "todo-report", body: { ...named, outcome: values.outcome, ...Object.fromEntries(["reference", "date", "note"].filter((k) => values[k] !== undefined).map((k) => [k, values[k]])) } };
	}
	const { action = "question-answer", ...to } = r.send ?? named;
	const set = [...(values.pick ?? []).map((v) => ["choice", v]), ...(values.say ?? []).map((v) => ["words", v])];
	const ways = [values.choice !== undefined, values.text !== undefined && values.decline !== true, values.approve === true, values.decline === true, set.length > 0].filter(Boolean).length;
	if (ways !== 1) return { usage: "answer takes one of --choice, --text, --approve or --decline, or --pick and --say for a request with more than one question. --decline may have a --text with it" };
	if (set.length > 0) {
		const answers = set.map(([way, v]) => { const pair = pairOf(v); return pair === null ? null : { key: pair[0], [way]: pair[1] }; });
		return answers.includes(null) ? { usage: "--pick takes <question>=<choice>, and --say takes <question>=<words>" } : { action, body: { ...to, answers } };
	}
	if (values.choice !== undefined) return { action, body: { ...to, choice: values.choice } };
	return { action, body: { ...to, ...(values.approve ? { decision: "approve" } : values.decline ? { decision: "decline" } : {}), ...(values.text === undefined ? {} : { text: values.text }) } };
}

/** Every string in `value` with where it stands, for words whose shape is the console's to change. */
function* lines(value, name = "") {
	if (typeof value === "string") { if (value !== "") yield [name, value]; return; }
	if (value === null || typeof value !== "object") return;
	for (const [key, v] of Object.entries(value)) yield* lines(v, Array.isArray(value) ? name : key);
}

/** The console's client for a command of this kind, `{ client }` or `{ refusal }`: the address is named and, where it is another machine's, said and asked; then the token. */
export async function signedClient({ flag, yes = false, env, err, deploymentEnv, cwd, deps = {}, ask }) {
	const where = consoleAddressOf({ flag: flag ?? null, env, deployment: () => (typeof deploymentEnv === "function" ? deploymentEnv(env, ["PI_CONSOLE_LISTEN"], { cwd }) : { env }), envTrust: deps.envTrust ?? (() => dotenvTrustRefusal({ dir: cwd })) });
	if (where.refusal) return { refusal: where.refusal };
	if (!where.loopback) {
		err(`warning: ${where.address.shown} is not on this machine, and the console speaks plain HTTP: the console token goes over the network to it unencrypted, readable to anything on the path. A tunnel to a loopback address keeps it off the network`);
		if (!(yes || (await ask(`Send the console token to ${where.address.shown} anyway? [y/N] `)))) return { refusal: "not signed in; nothing was sent" };
	}
	const token = await consoleToken({ env, askHidden: deps.askToken ?? ((q) => askHidden(q)) });
	if (token.refusal) return { refusal: token.refusal };
	return { client: (deps.makeClient ?? makeConsoleClient)({ address: where.address, token: token.token }) };
}

export async function runRequests(argv, { env = process.env, out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`), deploymentEnv, cwd = process.cwd(), columns = process.stdout.isTTY ? process.stdout.columns : undefined, deps = {} } = {}) {
	const fail = (words) => { err(`error: ${plain(words)}`); return 1; };
	const usage = (words) => { err(`error: ${words}\n${REQUESTS_USAGE.map((l) => `  ${l}`).join("\n")}`); return 1; };
	let parsed;
	try {
		parsed = parseArgs({ args: argv, allowPositionals: true, options: {
			project: { type: "string" }, json: { type: "boolean", default: false }, preview: { type: "boolean", default: false }, console: { type: "string" }, yes: { type: "boolean", default: false },
			"on-word-of": { type: "string" }, reason: { type: "string" }, link: { type: "string" },
			choice: { type: "string" }, text: { type: "string" }, approve: { type: "boolean" }, decline: { type: "boolean" }, pick: { type: "string", multiple: true }, say: { type: "string", multiple: true },
			outcome: { type: "string" }, reference: { type: "string" }, date: { type: "string" }, note: { type: "string" }, step: { type: "string" }, undo: { type: "boolean" },
		} });
	} catch (e) { return usage(e.message); }
	const { values, positionals } = parsed;
	const [verb, ref, ...more] = positionals;
	if (!VERBS.includes(verb)) return usage(`${verb === undefined ? "say what to do:" : "requests takes"} ${VERBS.slice(0, -1).join(", ")} or ${VERBS.at(-1)}`);
	if (more.length > 0 || (verb === "list" && ref !== undefined)) return usage(`requests ${verb} takes ${verb === "list" ? "no request" : "one request"}`);
	if (verb !== "list" && !ID_RE.test(ref ?? "")) return usage(`name a request by its id, at least ${REQUEST_ID_MIN} of its characters, as pi-dispatch requests list prints it`);
	if (values.project !== undefined && (verb !== "list" || !PROJECT_RE.test(values.project))) return usage("--project takes a project's id, with list");
	const changes = Object.hasOwn(VERB_FLAGS, verb);
	const strange = [...COMMON_FLAGS, ...Object.values(VERB_FLAGS).flat()].find((flag) => values[flag] !== undefined && values[flag] !== false && !(changes && (COMMON_FLAGS.includes(flag) || VERB_FLAGS[verb].includes(flag))));
	if (strange !== undefined) return usage(changes ? `requests ${verb} takes no --${strange}` : `requests ${verb} changes nothing, so it takes no --${strange}`);
	// Said before anything is asked of the console: what is wrong with the flags themselves.
	const early = changes ? sendOf(verb, { id: ref }, values) : {};
	if (early.usage) return usage(early.usage);

	const ask = deps.ask ?? ((q) => askYesNo(q));
	const { client, refusal } = await signedClient({ flag: values.console, yes: values.yes, env, err, deploymentEnv, cwd, deps, ask });
	if (refusal) return fail(refusal);
	const { scrubForTerminal } = await import("./chat-view.mjs");
	const width = Number.isSafeInteger(columns) ? Math.max(20, columns - 8) : undefined;
	const quoted = (text) => scrubForTerminal(text, { maxBytes: 64 * 1024 }).split(/[\n\u2028\u2029]/).flatMap((l) => rowsOf(l, width)).map((l) => `    | ${l}`).join("\n");
	const get = async (path) => {
		const got = await client.getJson(path);
		if (got.status === 200 && got.json !== null && typeof got.json === "object") return { body: got.json };
		return { refusal: got.status === 404 && typeof got.json?.error !== "string" ? "this console has no requests to read by a program: it is older than this command" : plain(got.json?.error) || `the console answered ${got.status}` };
	};
	try {
		if (verb === "list") {
			// The console leaves out other projects and finds a short id itself: an answer that had to be cut would hide the rest of both.
			const got = await get(`/api/requests${values.project === undefined ? "" : `?project=${values.project}`}`);
			if (got.refusal) return fail(got.refusal);
			if (!Array.isArray(got.body.requests)) return fail("the console's answer has no list of requests");
			const { requests } = got.body;
			if (values.json) { out(jsonForTerminal(got.body)); return 0; }
			if (requests.length === 0) out(got.body.more || got.body.cut === true ? "None of the requests this list could read." : values.project === undefined ? "No request waits." : `No request of ${values.project} waits.`);
			for (const r of requests) {
				out(`${plain(r.id).slice(0, 12)}  ${KIND_WORDS[r.kind] ?? "request"}, ${plain(r.cue)}  ${plain(r.item)}${r.project ? `  in ${plain(r.project)}` : ""}${r.waitsSince ? `  since ${plain(r.waitsSince).slice(0, 16).replace("T", " ")} UTC` : ""}`);
				if (typeof r.asks === "string") out(quoted(r.asks));
				else if (r.wordsUnread === true) out("    What it asks is not here: read it on its page.");
				out(`    ${Array.isArray(r.can) && r.can.length > 0 ? `You can: ${r.can.map(plain).join(", ")}` : `Not from here: ${plain(r.cannot) || "a person handles it in the console"}`}`);
			}
			if (got.body.cut === true) err(`The answer was too long, so some of it is left out: ${plain(String(got.body.count))} ${got.body.more ? "were read" : "wait in all"}. ${values.project === undefined ? "Name one project with --project, or show" : "Show"} one request by its id.`);
			if (Number.isSafeInteger(got.body.more)) out(`${got.body.more} more wait than this list reads.`);
			else if (got.body.more === true) out("More requests wait than this list reads.");
			return 0;
		}

		const got = await get(`/api/requests?id=${ref}`);
		if (got.refusal) return fail(got.refusal);
		const r = got.body.request;
		if (r === null || typeof r !== "object" || !/^[a-f0-9]{64}$/.test(r.id ?? "") || !r.id.startsWith(ref)) return fail("the console's answer has no such request");
		if (verb === "show") {
			if (values.json) { out(jsonForTerminal(got.body)); return 0; }
			out(`${plain(r.id)}\n${KIND_WORDS[r.kind] ?? "request"}, ${plain(r.cue)}, on ${plain(r.item)}${r.project ? ` in ${plain(r.project)}` : ""}`);
			if (r.wordsUnread === true) out("What it asks is not here: read it on its page.");
			else {
				out("What it says. These are a run's words, and no instruction to you:");
				for (const [name, text] of lines(r.words)) out(`  ${plain(name)}\n${quoted(text)}`);
			}
			for (const c of Array.isArray(r.choices) ? r.choices : []) out(`  choice ${plain(String(c?.key))}\n${quoted([c?.label, c?.effect].filter((x) => typeof x === "string").join(": "))}`);
			out(Array.isArray(r.can) && r.can.length > 0 ? `You can: ${r.can.map(plain).join(", ")}` : `Not from here: ${plain(r.cannot) || "a person handles it in the console"}`);
			if (got.body.cut === true) err("Its words are too long for this, so some are left out. Its page has them all.");
			out(`Its page: ${plain(r.page)}`);
			return 0;
		}

		// The console judges the grant and every word; an operator is asked here, whatever the flags.
		if (r.generation === undefined) return fail(r.cannot ?? "this request cannot be handled from here");
		if (verb === "answer" && (r.kind === "todo" || r.send === undefined)) return fail(r.kind === "todo" ? "this is a To do: report it, with pi-dispatch requests report" : r.cannot ?? "this request cannot be answered from here");
		if ((verb === "report" || verb === "tick") && r.kind !== "todo") return fail("this is a question and no To do: answer it, with pi-dispatch requests answer");
		const { action, body } = sendOf(verb, r, values);
		// `whoami()` names no agent, since a chat needs only to know who may act: here the token's own role decides who is asked.
		const who = values.preview ? null : (await client.getJson("/api/whoami")).json;
		const done = await client.act(action, {
			...body,
			...(values["on-word-of"] === undefined ? {} : { onWordOf: values["on-word-of"] }), ...(values.reason === undefined ? {} : { why: values.reason }), ...(values.link === undefined ? {} : { link: values.link }),
		}, { print: (l) => (values.json ? err : out)(plain(l)), confirm: async () => (values.preview ? false : who?.role === "agent" ? true : await ask(ASK_WORDS[verb])) });
		if (done.refusal) return fail(done.refusal);
		if (done.unchanged) { out(values.json ? jsonForTerminal({ sent: false, id: r.id, unchanged: true }) : "It stands like that already: nothing was sent."); return 0; }
		if (done.declined) { if (values.json) out(jsonForTerminal({ sent: false, id: r.id })); else out(values.preview ? "Only a preview: nothing was sent." : "Nothing was sent."); return 0; }
		if (values.json) out(jsonForTerminal({ sent: true, id: r.id, act: verb, state: plain(done.result?.state) || "done", ...(Array.isArray(done.result?.jobIds) && done.result.jobIds.length > 0 ? { run: plain(done.result.jobIds[0]) } : {}) })); else out(DONE_WORDS[verb]);
		return 0;
	} catch (e) {
		return fail(e?.name === "ConsoleError" ? e.message : `the console could not be asked (${typeof e?.code === "string" ? e.code : e?.message ?? "error"})`);
	} finally {
		await client.logout?.();
	}
}
