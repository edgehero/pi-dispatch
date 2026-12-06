/**
 * `pi-dispatch resident <list|pause|resume|restart|logs> [<name>]` (issue #1136, `REQ-RESIDENT-SERVICES`): a person's view
 * of the residents and the three acts a person takes on one, from any host of the deployment.
 *
 *   list            every entry of the `residents` block, with what its worker last said (`resident:status:<name>`, a
 *                   grant that has not held since a check among it, issue #1152), where it runs elsewhere by its lease
 *                   (`residentElsewhereOf`, issue #1153), its stored pause and, for a model-side resident, its spend
 *                   today from its day ledger: the hold, what its segments settled and what they still hold. `--json`
 *                   prints the same as data.
 *   pause <name>    stores a `person` pause (`resident:paused`), which its supervisor reads on its next tick and stops the
 *                   resident for, withdrawing its credential first. A stop, so a pause whose audit row cannot be written
 *                   still happens, and says so. A resident already stopped by a stored pause is left as it is, one stored
 *                   between this command's read and its write too (set-if-absent, issue #1153).
 *   resume <name>   clears that resident's stored pause, whatever its kind, after a person confirms at a terminal or with
 *                   `--yes`, and only if the pause is still the one shown. It admits the resident again from the CURRENT
 *                   configuration, so a narrowed entry is narrow from its next container. Resuming starts spending again,
 *                   so a resume whose audit row cannot be written does not happen.
 *   restart <name>  (issue #1191) asks its worker to stop it and start it again at once, from the CURRENT configuration,
 *                   after a person confirms at a terminal or with `--yes`: `resident:restart:<name>`, set only if absent
 *                   and for 2 minutes, which the worker that holds its lease takes on its next tick. A resident stopped by
 *                   a stored pause is refused (resume it instead), and a restart already asked is left as it is. It starts
 *                   a new segment, so a restart whose audit row cannot be written does not happen.
 *   logs <name>     the tail of the current segment's log on this host (`residentLogPath`), or which host runs it.
 *
 * Read like `capacity` and `cancel`: the Valkey URL by the kill switch's rule (`killSwitchValkeyUrls`), refusing until
 * `--valkey-url` says which when this shell and the deployment's `.env` name different ones, since a pause written to
 * the wrong Valkey stops nothing; the triggers file, the logs folder and this host's name from the deployment
 * (`cliDeploymentEnv`). Never `loadConfig`: a resident can be paused on a deployment whose forge auth is broken.
 * Exit 0 done, 1 could not do it, 2 asked for something else.
 */

import * as nodeFs from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { logsDirPath, workerName } from "./config.mjs";
import { residentNameProblem } from "./container-names.mjs";
import { formatMicros } from "./money.mjs";
import { makeResidentAudit, currentResidentSegment, residentLogPath } from "./resident-records.mjs";
import { readResidentLease } from "./resident-lease.mjs";
import { RESIDENT_EGRESS_UNREAD_TEXT, askResidentRestart, residentPauseWords, clearResidentPaused, readResidentPause, readResidentPauses, readResidentRestart, readResidents, residentEgressLostText, residentElsewhereOf, setResidentPaused } from "./resident-state.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** The deployment keys this command reads beside the Valkey URL. */
export const RESIDENT_CLI_ENV_KEYS = Object.freeze(["PI_TRIGGERS_FILE", "PI_LOGS_DIR", "PI_WORKER_NAME"]);
/** How many lines `logs` prints by default, and at most. */
export const RESIDENT_LOG_LINES_DEFAULT = 100;
export const RESIDENT_LOG_LINES_MAX = 2000;
/** How much of a segment log's end `logs` reads: the lines come from its last 256 KiB at most. */
const LOG_TAIL_BYTES = 256 * 1024;

const USAGE = "usage: pi-dispatch resident list [--json] | pause <name> | resume <name> [--yes] | restart <name> [--yes] | logs <name> [--lines <n>]  [--valkey-url <url>]";

/** The `residents` block of the deployment's triggers file: `{ residents, path }`, or `{ problem }`. A file without the block holds none. */
function readBlock(env, cwd, fs) {
	const path = env.PI_TRIGGERS_FILE || join(cwd, "triggers.json");
	let text;
	try {
		text = fs.readFileSync(path, "utf8");
	} catch (error) {
		if (error?.code === "ENOENT") return { residents: {}, path };
		return { problem: `the triggers file ${path} could not be read (${typeof error?.code === "string" ? error.code : "error"})` };
	}
	try {
		return { residents: parseTriggersDocument(text, path).residents ?? {}, path };
	} catch (error) {
		return { problem: error?.newer ? `the triggers file ${path} was written by a newer pi-dispatch: run this command from that release` : `the triggers file ${path} does not load: ${error?.message ?? "invalid"}` };
	}
}

const usd = (micros) => `$${formatMicros(micros)}`;

/**
 * A model-side resident's day, as `list` says it: the hold, what its segments settled and what they still hold, on the
 * UTC day the ledger was read for; or that it could not be read. Null for a resident with no day hold.
 */
function spendPart(entry, spend) {
	if (spend === undefined || !Number.isSafeInteger(entry?.dayHoldMicros)) return null;
	if (!spend || spend.unreadable || spend.unknown || !Number.isSafeInteger(spend.settledMicros) || !Number.isSafeInteger(spend.heldMicros)) return `today: its spend against its ${usd(entry.dayHoldMicros)} day hold could not be read`;
	return `today (UTC ${spend.day}): hold ${usd(entry.dayHoldMicros)}, settled ${usd(spend.settledMicros)}, held ${usd(spend.heldMicros)}`;
}

/** One line of `list` for a resident: its name, then what its worker last said, then its spend, its stored pause and lease. */
function listLine(entry, row, now) {
	const parts = [row.name.padEnd(24)];
	if (row.status) {
		const s = row.status;
		parts.push(`${s.state}${s.reason ? ` (${s.reason})` : ""} on ${s.host}`);
		if (s.segment) parts.push(`segment ${s.segment.number} since ${s.segment.startedAt}`);
		if (Number.isSafeInteger(s.heartbeatAgeMs)) parts.push(`heartbeat ${Math.round(s.heartbeatAgeMs / 1000)}s ago`);
		if (s.restarts > 0) parts.push(`${s.restarts} restart${s.restarts === 1 ? "" : "s"}`);
		const age = now - Date.parse(s.at);
		if (age > 60_000) parts.push(`said ${Math.round(age / 60_000)} min ago`);
		// Issue #1152: its grant has not held since a check found it so, and none has written it since.
		if (s.egress?.lost) parts.push(`egress lost since ${s.egress.lost.at}: ${residentEgressLostText(s.egress.lost)}`);
		// Issue #1158: no check could read its egress proxy since a first one, and none has read it since.
		if (s.egressUnread) parts.push(`egress unread since ${s.egressUnread.since}: ${RESIDENT_EGRESS_UNREAD_TEXT}`);
	} else {
		parts.push(`no status: its worker ${entry ? entry.worker : "(not in the triggers file)"} has not reported it in the last day`);
	}
	const spend = spendPart(entry, row.spend);
	if (spend !== null) parts.push(spend);
	if (row.paused) parts.push(`paused: ${row.paused.kind}, by ${row.paused.by} at ${row.paused.at}`);
	// Issue #1153: where it runs elsewhere, from the lease by the rule doctor and the console judge by.
	const away = residentElsewhereOf({ entry, lease: row.lease });
	if (away?.why === "lease") parts.push(`lease held by ${away.host}, not ${entry.worker}`);
	else if (away?.why === "twin") parts.push(`lease held by ${away.host}, and two workers carry that name`);
	return parts.join("  ");
}

/** The last `lines` lines of a file, from at most its last 256 KiB, without following a link. `null` when it is not there. */
function tail(path, lines, fs) {
	let fd;
	try {
		fd = fs.openSync(path, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
	} catch (error) {
		if (error?.code === "ENOENT") return null;
		throw error;
	}
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile()) throw Object.assign(new Error("not a regular file"), { code: "ENOTFILE" });
		const size = st.size;
		const length = Math.min(size, LOG_TAIL_BYTES);
		const buffer = Buffer.alloc(length);
		fs.readSync(fd, buffer, 0, length, size - length);
		let text = buffer.toString("utf8");
		// A read that started inside a line drops that partial first line.
		if (length < size) text = text.slice(text.indexOf("\n") + 1);
		const all = text.split("\n");
		if (all.at(-1) === "") all.pop();
		return all.slice(-lines).join("\n");
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * Run the command; returns the exit code. Every collaborator is a seam with the production default: `deploymentEnv` is
 * cli.mjs `cliDeploymentEnv` (handed in, so this module does not import the CLI's entry), `redisFn` builds a client for
 * a URL, `isTTY` and `ask` the terminal's question for `resume`.
 */
export async function runResident(args, { env = process.env, cwd = process.cwd(), write = (chunk) => process.stdout.write(chunk), writeErr = (chunk) => process.stderr.write(chunk), now = () => Date.now(), deploymentEnv = (e) => ({ env: e }), valkeyRefusal = async () => null, redisFn = null, pickUrls = null, isTTY = Boolean(process.stdin.isTTY && process.stdout.isTTY), ask = null, fs = nodeFs } = {}) {
	const fail = (message, code = 1) => {
		writeErr(`error: ${message}\n`);
		return code;
	};
	let parsed;
	try {
		parsed = parseArgs({ args, allowPositionals: true, options: { json: { type: "boolean", default: false }, yes: { type: "boolean", default: false }, lines: { type: "string" }, "valkey-url": { type: "string" } } });
	} catch (error) {
		return fail(`${error.message}\n  ${USAGE}`, 2);
	}
	const [verb, name, ...extra] = parsed.positionals;
	if (!["list", "pause", "resume", "restart", "logs"].includes(verb) || extra.length > 0 || (verb === "list" ? name !== undefined : name === undefined)) return fail(USAGE, 2);
	if (verb !== "list" && residentNameProblem(name) !== null) return fail(`${JSON.stringify(name)} is not a resident's name: a resident's name ${residentNameProblem(name)}`, 2);
	let lines = RESIDENT_LOG_LINES_DEFAULT;
	if (parsed.values.lines !== undefined) {
		lines = /^[1-9][0-9]{0,5}$/.test(parsed.values.lines) ? Number(parsed.values.lines) : NaN;
		if (!(lines <= RESIDENT_LOG_LINES_MAX) || verb !== "logs") return fail(`--lines goes with logs and takes 1 to ${RESIDENT_LOG_LINES_MAX}`, 2);
	}
	if (parsed.values.yes && verb !== "resume" && verb !== "restart") return fail("--yes goes with resume or restart", 2);
	if (parsed.values.json && verb !== "list") return fail("--json goes with list", 2);

	const deployment = deploymentEnv(env, RESIDENT_CLI_ENV_KEYS);
	if (deployment.problem) return fail(deployment.problem);
	let host;
	try {
		host = workerName(deployment.env);
	} catch (error) {
		return fail(error.message);
	}
	const logsDir = logsDirPath(deployment.env);
	const block = readBlock(deployment.env, cwd, fs);
	if (block.problem) return fail(block.problem);
	if ((verb === "pause" || verb === "restart") && !Object.hasOwn(block.residents, name)) return fail(`no resident is named ${name} in ${block.path}`);

	const { killSwitchValkeyUrls, makeRedisClient, urlShown } = await import("./connection.mjs");
	const picked = (pickUrls ?? killSwitchValkeyUrls)({ env, cwd, flagUrl: parsed.values["valkey-url"] ?? null });
	if (picked.error) return fail(picked.error);
	if (picked.note) writeErr(`warning: ${picked.note}\n`);
	if (picked.urls.length > 1) return fail(`${picked.disagreement}: a resident's state lives in one of them. Say which: pi-dispatch resident ${verb}${name ? ` ${name}` : ""} --valkey-url <url>`);
	const url = picked.urls[0];
	const refused = await valkeyRefusal(url, env);
	if (refused) return fail(`Valkey at ${urlShown(url)} refused: ${refused}`);
	// Every read and write below is bounded on its own (`RESIDENT_STATE_BOUND_MS`), as capacity's reads are.
	const redis = (redisFn ?? makeRedisClient)(url);
	redis.on?.("error", () => {});
	try {
		if (verb === "list") {
			const names = Object.keys(block.residents);
			// A model-side resident's spend today, read from its day ledger by the read the console uses too.
			const read = await readResidents(redis, names, { spendFor: names.filter((n) => block.residents[n].side === "model"), now: now() });
			if (read.unreadable) writeErr(`warning: Valkey at ${urlShown(url)} did not answer every read (${read.unreadable}): what it did not answer is shown as unknown\n`);
			if (parsed.values.json) {
				write(`${JSON.stringify({ residents: read.residents.map((row) => ({ ...row, worker: block.residents[row.name].worker, venue: block.residents[row.name].venue })), unreadable: read.unreadable })}\n`);
				return 0;
			}
			if (names.length === 0) {
				write(`no residents: ${block.path} has no residents block, or an empty one\n`);
				return 0;
			}
			for (const row of read.residents) write(`${listLine(block.residents[row.name], row, now())}\n`);
			return 0;
		}

		if (verb === "logs") {
			const holder = await readResidentLease(redis, name);
			if (holder && !holder.unreadable && holder.host !== host) {
				write(`${name} runs on ${holder.host}: its segment log is on that host (pi-dispatch resident logs ${name}, there)\n`);
				return 0;
			}
			let text = null;
			try {
				const segment = currentResidentSegment(logsDir, name, { fs });
				text = segment === null ? null : tail(residentLogPath(logsDir, name, segment), lines, fs);
			} catch (error) {
				// A link where the log belongs (ELOOP) or anything that is not a file is never read.
				return fail(`the segment log of ${name} on this host could not be read (${typeof error?.code === "string" ? error.code : "error"})`);
			}
			if (text === null) return fail(`no segment log of ${name} on this host (${host})${holder?.unreadable ? `, and Valkey did not say which host runs it (${holder.unreadable})` : ""}`);
			write(text === "" ? "" : `${text}\n`);
			return 0;
		}

		const audit = makeResidentAudit({ logsDir, host, fs, now });
		const by = `cli@${host}`;
		const pauses = await readResidentPauses(redis);
		if (pauses.unreadable) return fail(`Valkey at ${urlShown(url)} did not answer (${pauses.unreadable}), so nothing was changed`);
		const stored = pauses.pauses[name] ?? null;

		if (verb === "pause") {
			if (stored) {
				write(`${name} is already stopped by a stored pause (${residentPauseWords(stored)} at ${stored.at}); nothing was changed\n`);
				return 0;
			}
			// Set-if-absent (issue #1153): a pause stored since the read above (its worker's crash loop or exit 2) is kept, never
			// written over with this person's.
			const out = await setResidentPaused(redis, name, { by, kind: "person", now, ifAbsent: true });
			if (out.exists) {
				// The row it lost to, read again: a pause, one gone again since (a resume), or one this release cannot read.
				const after = await readResidentPause(redis, name);
				if (after.row) {
					write(`${name} is already paused (${after.row.kind} by ${after.row.by}): its pause was stored after this command read the pauses; nothing was changed\n`);
					return 0;
				}
				if (after.unreadable) return fail(`a pause of ${name} was stored after this command read the pauses, and Valkey at ${urlShown(url)} did not answer the read of it (${after.unreadable}); nothing was changed: run pi-dispatch resident list to see`);
				if (after.raw === null) return fail(`a pause of ${name} was stored after this command read the pauses, and it is gone again (resumed meanwhile): ${name} is not paused and nothing was changed; run pi-dispatch resident pause ${name} again`);
				return fail(`a pause row of ${name} is stored that this release cannot read (a newer release may have written it), so a worker of this release does not stop it for that row, and nothing was changed`);
			}
			if (!out.ok) return fail(`Valkey at ${urlShown(url)} did not answer (${out.unreadable ?? "error"}), so ${name} was not paused`);
			write(`paused ${name}: its worker stops it on its next tick, withdrawing its credential first, and it stays stopped until pi-dispatch resident resume ${name}\n`);
			try {
				audit.append({ event: "pause", name, by, kind: "person" });
			} catch (error) {
				// A stop is never refused for its audit row: the pause stands, and the missing row is said.
				writeErr(`warning: the pause is stored, but its row in the resident audit file could not be written (${typeof error?.code === "string" ? error.code : "error"})\n`);
			}
			return 0;
		}

		if (verb === "restart") {
			// A stored pause stops a resident until a person resumes it, and a restart never clears one: its worker would drop
			// the ask, so it is refused here, where the person can be told what does start it.
			if (stored) return fail(`${name} is stopped by a stored pause (${residentPauseWords(stored)} at ${stored.at}), so a restart would start nothing: pi-dispatch resident resume ${name} starts it; nothing was changed`);
			const waiting = await readResidentRestart(redis, name);
			if (waiting.unreadable) return fail(`Valkey at ${urlShown(url)} did not answer (${waiting.unreadable}), so nothing was changed`);
			if (waiting.row) {
				write(`a restart of ${name} is already asked (by ${waiting.row.by} at ${waiting.row.at}): its worker takes it on its next tick; nothing was changed\n`);
				return 0;
			}
			write(`Restart stops ${name} on its worker's next tick and starts it again at once from the current configuration in ${block.path}: its next container starts with the entry as the file says now, it counts no restart toward a crash loop, and ${block.residents[name].side === "model" ? "it starts a new segment against what is left of today's day hold" : "it starts a new segment"}.\n`);
			if (!parsed.values.yes) {
				if (!isTTY) return fail("restart starts a new segment of a resident that may spend: confirm at a terminal, or pass --yes", 2);
				const answer = await (ask ?? defaultAsk)(`Restart ${name}? [y/N] `);
				if (!/^y(es)?$/i.test(String(answer ?? "").trim())) {
					write("not restarted; nothing was changed\n");
					return 0;
				}
			}
			// The row first, as a resume's: a restart admits a start, and no start is admitted without its row. An ask that
			// then loses to another leaves that row standing for a restart this command did not ask, the direction that
			// admits nothing more.
			try {
				audit.append({ event: "restart", name, by });
			} catch (error) {
				return fail(`the resident audit file could not be written (${typeof error?.code === "string" ? error.code : "error"}), so ${name} was not restarted: a start is never admitted without its row`);
			}
			const out = await askResidentRestart(redis, name, { by, now });
			if (out.exists) {
				write(`a restart of ${name} was asked by someone else while you were asked: its worker takes that one on its next tick; nothing more was asked\n`);
				return 0;
			}
			if (!out.ok) return fail(`Valkey at ${urlShown(url)} did not answer (${out.unreadable ?? "error"}), so ${name} may or may not restart: run pi-dispatch resident list to see`);
			write(`asked: ${name}'s worker stops it and starts it again on its next tick (an ask its worker has not taken within 2 minutes lapses, and restarts nothing)\n`);
			return 0;
		}

		// resume
		if (!stored) {
			write(`${name} has no stored pause; nothing was changed${block.residents[name] ? "" : ` (and it is not in ${block.path})`}\n`);
			return 0;
		}
		write(`${name} is stopped by a stored pause: ${residentPauseWords(stored)} at ${stored.at}.\nResume admits it again from the current configuration in ${block.path}: its next container starts with the entry as the file says now${block.residents[name] ? "" : " (it is not in the file, so nothing will start)"}, and it may spend again.\n`);
		if (!parsed.values.yes) {
			if (!isTTY) return fail("resume starts a resident that may spend: confirm at a terminal, or pass --yes", 2);
			const answer = await (ask ?? defaultAsk)(`Resume ${name}? [y/N] `);
			if (!/^y(es)?$/i.test(String(answer ?? "").trim())) {
				write("not resumed; nothing was changed\n");
				return 0;
			}
		}
		// The row first: a resume admits a start, and no start is admitted without its row. A clear that then finds the
		// pause changed leaves that row standing for a resume that did not happen, the direction that admits nothing.
		try {
			audit.append({ event: "resume", name, by, kind: stored.kind });
		} catch (error) {
			return fail(`the resident audit file could not be written (${typeof error?.code === "string" ? error.code : "error"}), so ${name} was not resumed: a start is never admitted without its row`);
		}
		const out = await clearResidentPaused(redis, name, { expect: stored.raw });
		if (out.changed) return fail(`${name}'s pause changed while you were asked (another person or its worker wrote it); nothing was cleared: run resume again to see it`);
		if (!out.ok) return fail(`Valkey at ${urlShown(url)} did not answer (${out.unreadable ?? "error"}), so ${name} may not be resumed: run pi-dispatch resident list to see`);
		write(`resumed ${name}: its worker admits it again from the current configuration on its next tick\n`);
		return 0;
	} finally {
		try {
			redis.disconnect?.();
		} catch {
			// a dropped client has stopped mattering
		}
	}
}

/** The terminal's question: one line from stdin. */
async function defaultAsk(question) {
	const { createInterface } = await import("node:readline/promises");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		return await rl.question(question);
	} finally {
		rl.close();
	}
}
