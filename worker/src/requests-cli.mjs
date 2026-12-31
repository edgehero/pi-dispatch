/**
 * `pi-dispatch requests list | show <id> | withdraw <id>` (issue #1736, REQ-AGENT-REQUESTS): the requests that wait for a person, read and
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
	'pi-dispatch requests withdraw <request> --on-word-of "<what the person said>" --reason "<why>" [--link <url>] [--preview] [--json]',
]);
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

/** Every string in `value` with where it stands, for words whose shape is the console's to change. */
function* lines(value, name = "") {
	if (typeof value === "string") { if (value !== "") yield [name, value]; return; }
	if (value === null || typeof value !== "object") return;
	for (const [key, v] of Object.entries(value)) yield* lines(v, Array.isArray(value) ? name : key);
}

export async function runRequests(argv, { env = process.env, out = (l) => process.stdout.write(`${l}\n`), err = (l) => process.stderr.write(`${l}\n`), deploymentEnv, cwd = process.cwd(), columns = process.stdout.isTTY ? process.stdout.columns : undefined, deps = {} } = {}) {
	const fail = (words) => { err(`error: ${plain(words)}`); return 1; };
	const usage = (words) => { err(`error: ${words}\n${REQUESTS_USAGE.map((l) => `  ${l}`).join("\n")}`); return 1; };
	let parsed;
	try {
		parsed = parseArgs({ args: argv, allowPositionals: true, options: {
			project: { type: "string" }, json: { type: "boolean", default: false }, preview: { type: "boolean", default: false }, console: { type: "string" }, yes: { type: "boolean", default: false },
			"on-word-of": { type: "string" }, reason: { type: "string" }, link: { type: "string" },
		} });
	} catch (e) { return usage(e.message); }
	const { values, positionals } = parsed;
	const [verb, ref, ...more] = positionals;
	if (!["list", "show", "withdraw"].includes(verb)) return usage(verb === undefined ? "say what to do: list, show or withdraw" : "requests takes list, show or withdraw");
	if (more.length > 0 || (verb === "list" && ref !== undefined)) return usage(`requests ${verb} takes ${verb === "list" ? "no request" : "one request"}`);
	if (verb !== "list" && !ID_RE.test(ref ?? "")) return usage(`name a request by its id, at least ${REQUEST_ID_MIN} of its characters, as pi-dispatch requests list prints it`);
	if (values.project !== undefined && (verb !== "list" || !PROJECT_RE.test(values.project))) return usage("--project takes a project's id, with list");
	if (verb !== "withdraw" && (values.preview || values.link !== undefined || values.reason !== undefined || values["on-word-of"] !== undefined)) return usage(`requests ${verb} changes nothing, so it takes no --preview, --on-word-of, --reason or --link`);

	const where = consoleAddressOf({ flag: values.console ?? null, env, deployment: () => (typeof deploymentEnv === "function" ? deploymentEnv(env, ["PI_CONSOLE_LISTEN"], { cwd }) : { env }), envTrust: deps.envTrust ?? (() => dotenvTrustRefusal({ dir: cwd })) });
	if (where.refusal) return fail(where.refusal);
	const ask = deps.ask ?? ((q) => askYesNo(q));
	if (!where.loopback) {
		err(`warning: ${where.address.shown} is not on this machine, and the console speaks plain HTTP: the console token goes over the network to it unencrypted, readable to anything on the path. A tunnel to a loopback address keeps it off the network`);
		if (!(values.yes || (await ask(`Send the console token to ${where.address.shown} anyway? [y/N] `)))) return fail("not signed in; nothing was sent");
	}
	const token = await consoleToken({ env, askHidden: deps.askToken ?? ((q) => askHidden(q)) });
	if (token.refusal) return fail(token.refusal);
	const client = (deps.makeClient ?? makeConsoleClient)({ address: where.address, token: token.token });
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
			if (requests.length === 0) out(got.body.more > 0 || got.body.cut === true ? "None of the requests this list could read." : values.project === undefined ? "No request waits." : `No request of ${values.project} waits.`);
			for (const r of requests) {
				out(`${plain(r.id).slice(0, 12)}  ${KIND_WORDS[r.kind] ?? "request"}, ${plain(r.cue)}  ${plain(r.item)}${r.project ? `  in ${plain(r.project)}` : ""}${r.waitsSince ? `  since ${plain(r.waitsSince).slice(0, 16).replace("T", " ")} UTC` : ""}`);
				if (typeof r.asks === "string") out(quoted(r.asks));
				else if (r.wordsUnread === true) out("    What it asks is not here: read it on its page.");
				out(`    ${Array.isArray(r.can) && r.can.length > 0 ? `You can: ${r.can.map(plain).join(", ")}` : `Not from here: ${plain(r.cannot) || "a person handles it in the console"}`}`);
			}
			if (got.body.cut === true) err(`The answer was too long, so some of it is left out: ${plain(String(got.body.count))} ${got.body.more > 0 ? "were read" : "wait in all"}. ${values.project === undefined ? "Name one project with --project, or show" : "Show"} one request by its id.`);
			if (Number.isSafeInteger(got.body.more)) out(`${got.body.more} more wait than this list reads.`);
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

		// A withdrawal. The console judges the grant and every word; an operator is asked here, whatever the flags.
		if (r.generation === undefined) return fail(r.cannot ?? "this request cannot be withdrawn from here");
		// `whoami()` names no agent, since a chat needs only to know who may act: here the token's own role decides who is asked.
		const who = values.preview ? null : (await client.getJson("/api/whoami")).json;
		const done = await client.act("question-withdraw", {
			questionId: r.id, generation: r.generation,
			...(values["on-word-of"] === undefined ? {} : { onWordOf: values["on-word-of"] }), ...(values.reason === undefined ? {} : { why: values.reason }), ...(values.link === undefined ? {} : { link: values.link }),
		}, { print: (l) => (values.json ? err : out)(plain(l)), confirm: async () => (values.preview ? false : who?.role === "agent" ? true : await ask("Withdraw it? [y/N] ")) });
		if (done.refusal) return fail(done.refusal);
		if (done.declined) { if (values.json) out(jsonForTerminal({ sent: false, id: r.id })); else out(values.preview ? "Only a preview: nothing was sent." : "Nothing was sent."); return 0; }
		if (values.json) out(jsonForTerminal({ sent: true, id: r.id, act: "withdraw", state: plain(done.result?.state) || "done" })); else out("Withdrawn.");
		return 0;
	} catch (e) {
		return fail(e?.name === "ConsoleError" ? e.message : `the console could not be asked (${typeof e?.code === "string" ? e.code : e?.message ?? "error"})`);
	} finally {
		await client.logout?.();
	}
}
