import { spawn as nodeSpawn } from "node:child_process";
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { createConnection, createServer } from "node:net";
import { dirname, join, normalize } from "node:path";
import { createInterface } from "node:readline";
/**
 * Issue #1842: an agent that is not pi, as a user of its own (`DES-AGENT-APART`). A job's commands are the job's user, and what that user can read a repository's code can read too: a sign-in in
 * a file, a key in a variable, the memory of a program. So the agent is another user of the same container, with a folder that is closed to every other one, and the kernel keeps the two apart.
 *
 * WHO STARTS IT. Nobody in the container can: a job has no right to change its user, and gets none. The worker starts the HOLDER beside the job, as the agent's user, with the
 * runtime's own `exec`. It hands it the sign-in on its stdin, so the runner and the job's commands never have it.
 *
 * TWO SIDES, ONE LINE EACH. The runner (`openApart`) says what to write and start. The holder (`holdAgent`) does that and passes on what the agent says. They talk over
 * this container's loopback, which the job's commands can reach as well, so each side first proves that it has the key of this run. The runner listens until its holder has come, and then no more.
 *
 * WHERE ITS FOLDER STANDS. In `AGENT_HOMES`, a place of the image that is this user's, below folders of root. An agent reads what is kept for it in the folders ABOVE the one it is started in as well, and
 * runs it: hooks, and the commands of servers. In a folder that the job's user may write, `/tmp` first of all, a job would leave that there for the next start and run as this user, beside the sign-in. So before it
 * writes anything the holder looks whether anybody else may write in a folder above (`openAbove`), and does not start where one may.
 *
 * WHAT THE JOB'S USER MAY READ of it is the skills it was given, for their scripts are run by the job's own tools. It can change none of them.
 *
 * WHAT A JOB'S HOLDER TELLS THE WORKER (issue #1843), on its own stdout, which no process of the job can write or read: a sign-in the agent renewed, and the talk, so that the next run goes on in it. The runner asks for
 * the talk to be kept and hears only whether it was. So what a person said to the agent before is in no file of the job's user either.
 */

/** The agent's user and group. No image and no host has it: a job that runs as this very user would be no other user. */
export const AGENT_UID = 64321;
/** Each such agent's program: owned by root, and to be started by the agent's group alone (0710). Here and not in its adapter, so that the holder, which has the sign-in, loads this file and Node and nothing else. */
export const AGENT_BINS = Object.freeze({ antigravity: "/opt/pi-dispatch/agents/antigravity/agy" });
/**
 * Where each keeps its sign-in on a machine without a keyring, which a container is, below the folder of a run; what has to stand beside it, empty, or it is not read; and what stands there before it is asked anything: that it takes no paid credits (`useG1Credits`), written down because it may
 * inherit another value. Beside its program for the same reason as that one: who has the sign-in loads this file alone.
 */
export const AGENT_KEEPS = Object.freeze({ antigravity: Object.freeze({
	// Measured with 1.6.7 (issue #1871): `login` keeps it here, and a renewal goes here too. An older name without `-unified` is still read, but never written by it.
	signInAt: "home/.gemini/antigravity-cli/antigravity-oauth-token-unified", signInBeside: Object.freeze(["home/.gemini/antigravity-cli/antigravity-oauth-token-unified-session"]), settingsAt: "home/.gemini/antigravity-cli/settings.json", settings: Object.freeze({ useG1Credits: false, sharedServer: "off" }),
	signIn: Object.freeze(["login", "--no-browser"]), status: Object.freeze(["login", "--status"]), use: Object.freeze(["usage", "--json"]),
}) });
/** Where the folders of its runs stand (`image/Dockerfile`): this user's own, and not one folder above it is the job's to write. */
export const AGENT_HOMES = "/opt/pi-dispatch/agents/run";
/** How long the runner waits for its holder, which the worker has yet to start. */
export const APART_MS = 30_000;
/** What a kept talk may hold at most, over all its files. */
export const TALK_MAX_BYTES = 64 * 1024 * 1024;
/** How often a holder looks whether the agent renewed its sign-in, and the most one may hold. */
export const SIGN_IN_MS = 5_000;
export const SIGN_IN_MAX = 64 * 1024;
/** The most one message between the two may be: a talk and its skills, as base64. */
const LINE_MAX = 192 * 1024 * 1024;

/** The key of a job's two ends, from the run's own (issue #545), which the worker has as well: so the line that asks for a holder says a port and nothing secret. */
export const holderKeyOf = (runKey) => createHmac("sha256", runKey).update("agent-holder").digest("base64url");

const proofOf = (key, who, nonce) => createHmac("sha256", key).update(`${who}:${nonce}`).digest("hex");
const same = (a, b) => { const [x, y] = [a, b].map((v) => Buffer.from(typeof v === "string" ? v : "")); return x.length === y.length && timingSafeEqual(x, y); };

/** All of `text` on `fd` before it returns, also where that is a pipe that is full for now: a talk is larger than a pipe, and the process that says it ends right after. Throws where nobody reads any more. */
export function writeAll(fd, text, { write = writeSync, wait = () => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5) } = {}) {
	for (let left = Buffer.from(text); left.length > 0;) {
		try { left = left.subarray(write(fd, left)); } catch (error) { if (error?.code !== "EAGAIN") throw error; wait(); }
	}
}

/** One end of the line: each message a line of JSON. `onLost` is told once, when the other end is gone. */
function lineOf(socket, { onMessage, onLost }) {
	let left = false, held = 0;
	const gone = () => { if (left) return; left = true; onLost(); };
	socket.setNoDelay(true);
	socket.on("error", gone);
	socket.on("close", gone);
	socket.on("data", (part) => { const at = part.lastIndexOf(10); held = at < 0 ? held + part.length : part.length - at; if (held > LINE_MAX) socket.destroy(); });
	createInterface({ input: socket }).on("line", (line) => {
		let message;
		try { message = JSON.parse(line); } catch { socket.destroy(); return; }
		if (message !== null && typeof message === "object") onMessage(message);
	}).on("error", gone);
	return { send: (message) => { if (!left && !socket.destroyed) socket.write(`${JSON.stringify(message)}\n`); }, end: () => socket.destroy() };
}

/** Every plain file below `dir` as `{ at, data, exec }`, `at` from `to` on. A link is left out: what it points at is not this folder's. */
export function filesBelow(dir, to) {
	const out = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const path = join(dir, entry.name), at = `${to}/${entry.name}`;
		if (entry.isDirectory()) out.push(...filesBelow(path, at));
		else if (entry.isFile()) out.push({ at, data: readFileSync(path).toString("base64"), exec: (lstatSync(path).mode & 0o111) !== 0 });
	}
	return out;
}

/**
 * The runner's side. `ask({ port, key })` tells the worker to start the holder. Resolves once it is there and proved, or throws with `code` "agent-apart-late".
 *
 * `start(make)` begins one run: `make(dir)` gets the run's own folder and answers `{ files, args, env, cwd, signInAt }`. The run says what the agent says through `onLine`, `onError`, and `exited` settles with
 * `{ code, signal, spawned }`. `look` asks whether a file of the agent's folder holds `words`, and `version` what the program says of itself: both are the trial's, which has to know what stands where nobody else can see it.
 */
export async function openApart({ ask, key = randomBytes(32).toString("base64url"), waitMs = APART_MS }) {
	const runs = new Map(), asked = new Map(), came = Promise.withResolvers();
	let line = null, root = null, conversation = null, count = 0, questions = 0, gone = false;
	const LOST = Object.freeze({ code: null, signal: null, spawned: true, lost: true });
	const lost = () => {
		gone = true;
		for (const run of runs.values()) run.over(LOST);
		for (const { resolve } of asked.values()) resolve(null);
		asked.clear();
	};
	const heard = (message) => {
		if (message.answer !== undefined) { asked.get(message.answer)?.resolve(message.value ?? null); asked.delete(message.answer); return; }
		const run = runs.get(message.run);
		if (run === undefined) return;
		if (typeof message.out === "string") run.onLine(message.out);
		else if (typeof message.err === "string") run.onError(message.err);
		else if (message.exit !== undefined) run.over(message.exit);
	};
	const server = createServer((socket) => {
		const nonce = randomBytes(32).toString("hex"), late = setTimeout(() => socket.destroy(), 5000);
		let proved = false;
		const mine = lineOf(socket, {
			onLost: () => { clearTimeout(late); if (proved) lost(); },
			onMessage(message) {
				if (proved) return heard(message);
				if (typeof message.nonce === "string") return mine.send({ proof: proofOf(key, "runner", message.nonce), nonce });
				if (line !== null || !same(message.proof, proofOf(key, "holder", nonce)) || typeof message.root !== "string") return socket.destroy();
				clearTimeout(late);
				proved = true;
				line = mine;
				root = message.root;
				conversation = typeof message.conversation === "string" ? message.conversation : null;
				came.resolve();
			},
		});
	});
	server.on("error", (error) => came.reject(error));
	await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
	const late = setTimeout(() => came.reject(Object.assign(new Error("the agent's own user was not there in time"), { code: "agent-apart-late" })), waitMs);
	try {
		ask({ port: server.address().port, key });
		await came.promise;
	} finally {
		clearTimeout(late);
		server.close();
	}
	// Once it is gone nothing answers any more, so whatever is asked or started then ends at once.
	const question = (message) => gone ? Promise.resolve(null) : new Promise((resolve) => { const id = ++questions; asked.set(id, { resolve }); line.send({ ...message, question: id }); });
	return {
		root,
		/** The talk the worker handed its holder to go on in, by its id, or null. */
		conversation,
		start(make, { onLine, onError }) {
			const id = ++count, dir = `${root}/${id}`, end = Promise.withResolvers();
			let over = false;
			runs.set(id, { onLine, onError, over: (exit) => { over = true; end.resolve(exit); } });
			if (gone) runs.get(id).over(LOST); else line.send({ op: "start", run: id, ...make(dir) });
			return {
				dir,
				exited: end.promise,
				say: (text) => { if (!over) line.send({ op: "say", run: id, text }); },
				end: () => line.send({ op: "end", run: id }),
				kill: (signal) => { if (!over) line.send({ op: "kill", run: id, signal }); },
				/** The files below `folders` of its folder, as `start` takes them again; null where they are past `TALK_MAX_BYTES`. */
				kept: (folders) => question({ op: "kept", run: id, folders }),
				/** The same, handed to the worker and not to this side: true once it is, null where it is past that bound. */
				keep: (folders, conversation) => question({ op: "keep", run: id, folders, conversation }),
				look: (words) => question({ op: "look", run: id, words }),
				drop: () => { runs.delete(id); line.send({ op: "drop", run: id }); },
			};
		},
		version: () => question({ op: "version" }),
		close: () => line.end(),
	};
}

/** Where a file of a run may stand: below that run's own folder, however it is written. */
function placeIn(dir, at) {
	const path = normalize(join(dir, String(at)));
	if (!path.startsWith(`${dir}/`)) throw new Error("a file outside the run's folder");
	return path;
}

/** The first folder from `dir` up to the root of the machine in which somebody else than root and this user may write, or null. A link counts as one: where it goes can change. */
export function openAbove(dir, { uid = process.getuid(), stat = lstatSync } = {}) {
	for (let at = normalize(dir); ; at = dirname(at)) {
		const { mode, uid: owner } = stat(at);
		if ((mode & 0o170000) !== 0o040000 || (mode & 0o022) !== 0 || (owner !== 0 && owner !== uid)) return at;
		if (at === dirname(at)) return null;
	}
}

/**
 * The holder's side, as the agent's user. `given` is the one line the worker wrote: `{ port, key, signIn, talk }`, `talk` an earlier run's `{ conversation, files }` where there is one. `bin` is the agent's program. `tell` hands the worker
 * `{ signIn }`, each time the agent wrote another one, and `{ talk }`. Resolves when the runner is gone or done, or `signal`
 * says so, with every program ended and every folder taken away. Throws with `code` "agent-apart-open" where a folder above its own is somebody else's to write.
 */
export async function holdAgent({ given, bin, base = AGENT_HOMES, open = openAbove, spawnFn = nodeSpawn, signal = null, tell = null, everyMs = SIGN_IN_MS }) {
	if (open(base) !== null) throw Object.assign(new Error("somebody else may write above the agent's own folder"), { code: "agent-apart-open" });
	const umask = process.umask(0o077), root = mkdtempSync(join(base, "agent-")), children = new Map(), over = Promise.withResolvers();
	// The job's user may pass through to the skills and list nothing here.
	chmodSync(root, 0o711);
	const socket = createConnection({ host: "127.0.0.1", port: given.port }), nonce = randomBytes(32).toString("hex");
	let proved = false;
	const line = lineOf(socket, { onLost: () => over.resolve(), onMessage: (message) => {
		if (!proved) {
			if (!same(message.proof, proofOf(given.key, "runner", nonce)) || typeof message.nonce !== "string") return socket.destroy();
			proved = true;
			return line.send({ proof: proofOf(given.key, "holder", message.nonce), root, ...(given.talk ? { conversation: given.talk.conversation } : {}) });
		}
		try { act(message); } catch (error) {
			if (message.question !== undefined) line.send({ answer: message.question, value: null });
			else if (message.op === "start") line.send({ run: message.run, exit: { code: null, signal: null, spawned: false, why: String(error?.code ?? "error") } });
		}
	} });
	const dirOf = (run) => { if (!Number.isSafeInteger(run)) throw new Error("no such run"); return join(root, String(run)); };
	const write = (dir, { at, data, text, exec = false }) => {
		const path = placeIn(dir, at), open = String(at).startsWith("skills/");
		for (let missing = [], up = dirname(path); ; up = dirname(up)) {
			if (!existsSync(up)) { missing.push(up); continue; }
			for (const one of missing.reverse()) { mkdirSync(one); chmodSync(one, open ? 0o755 : 0o700); }
			break;
		}
		writeFileSync(path, data === undefined ? String(text) : Buffer.from(data, "base64"), { flag: "wx" });
		chmodSync(path, (open ? 0o644 : 0o600) | (exec ? (open ? 0o111 : 0o100) : 0));
	};
	// Where the agent's sign-in stands in the run that has one, and what it said last. A program that renews it writes a new file in its place.
	let signInAt = null, signIn = given.signIn;
	/** Whether the worker has it. One that is gone hears nothing, and that must not keep this side from taking its folder away. */
	const tellIt = (what) => { try { tell(what); return true; } catch { return false; } };
	const renewed = () => {
		if (tell === null || signInAt === null) return;
		let text;
		try { text = readFileSync(signInAt, "utf8"); } catch { return; }
		// Half of one is not told: it is read again a moment later, and at the end.
		if (text === signIn || text.length > SIGN_IN_MAX) return;
		try { if (JSON.parse(text) === null) return; } catch { return; }
		signIn = text;
		tellIt({ signIn });
	};
	const looking = tell === null ? null : setInterval(renewed, everyMs);
	const talkOf = (dir, folders) => {
		const files = folders.flatMap((at) => { const path = placeIn(dir, at); return existsSync(path) ? filesBelow(path, at) : []; });
		return files.reduce((sum, { data }) => sum + data.length, 0) > TALK_MAX_BYTES * 4 / 3 ? null : files.map(({ at, data }) => ({ at, data }));
	};
	const act = (message) => {
		const { op, run } = message, child = children.get(run), answer = (value) => line.send({ answer: message.question, value });
		switch (op) {
			case "start": {
				const dir = dirOf(run), home = join(dir, "home"), temp = join(dir, "temp");
				mkdirSync(dir);
				chmodSync(dir, 0o711);
				for (const one of [home, temp, join(dir, "empty")]) mkdirSync(one, { mode: 0o700 });
				for (const file of message.files ?? []) write(dir, file);
				// What the worker kept of the run before this one, which the runner never had.
				if (message.goOn === true) for (const file of given.talk?.files ?? []) write(dir, file);
				if (typeof message.signInAt === "string" && typeof signIn === "string") { write(dir, { at: message.signInAt, text: signIn }); signInAt = placeIn(dir, message.signInAt); }
				// It gets the variables it is handed and no other: what this process was started with is not its business.
				const one = spawnFn(bin, message.args, { cwd: message.cwd ?? join(dir, "empty"), stdio: ["pipe", "pipe", "pipe"], env: { ...message.env, HOME: home, TMPDIR: temp } });
				children.set(run, one);
				one.stdin.on("error", () => {});
				one.stderr.on("data", (part) => line.send({ run, err: String(part) }));
				createInterface({ input: one.stdout }).on("line", (out) => line.send({ run, out }));
				const ended = (exit) => { if (children.get(run) !== one) return; children.delete(run); renewed(); line.send({ run, exit }); };
				one.once("error", () => ended({ code: null, signal: null, spawned: false }));
				one.once("close", (code, signal) => ended({ code, signal, spawned: true }));
				return;
			}
			case "say": if (child && !child.stdin.destroyed) child.stdin.write(`${message.text}\n`); return;
			case "end": child?.stdin.end(); return;
			case "kill": child?.kill(message.signal); return;
			case "drop": if (!child) rmSync(dirOf(run), { recursive: true, force: true }); return;
			case "kept": return answer(talkOf(dirOf(run), message.folders));
			case "keep": {
				const files = tell === null || typeof message.conversation !== "string" ? null : talkOf(dirOf(run), message.folders);
				return answer(files !== null && tellIt({ talk: { conversation: message.conversation, files } }) ? true : null);
			}
			case "look": {
				const dir = dirOf(run);
				return answer(existsSync(dir) && ["home", "temp"].flatMap((at) => filesBelow(join(dir, at), at)).some(({ data }) => Buffer.from(data, "base64").includes(message.words)));
			}
			case "version": {
				const one = spawnFn(bin, ["--version"], { cwd: root, stdio: ["ignore", "pipe", "ignore"], env: { HOME: root, AGY_CLI_DISABLE_AUTO_UPDATE: "1" } }), late = setTimeout(() => one.kill(), 20_000);
				let said = "";
				one.stdout.on("data", (part) => { said += part; });
				one.once("error", () => answer(null));
				one.once("close", () => { clearTimeout(late); answer(said.trim()); });
			}
		}
	};
	socket.once("connect", () => line.send({ nonce }));
	signal?.addEventListener("abort", () => over.resolve(), { once: true });
	try {
		await over.promise;
	} finally {
		socket.destroy();
		if (looking !== null) clearInterval(looking);
		for (const child of children.values()) child.kill("SIGKILL");
		// Once more before the folder goes: a job that was stopped may have renewed its sign-in a second ago, and Google may count the one before no more.
		renewed();
		rmSync(root, { recursive: true, force: true });
		process.umask(umask);
	}
	return { proved };
}
