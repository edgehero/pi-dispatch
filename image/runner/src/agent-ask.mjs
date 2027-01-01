import { spawn as nodeSpawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { AGENT_BINS, AGENT_HOMES, AGENT_KEEPS, SIGN_IN_MAX, openAbove } from "./agent-apart.mjs";
/**
 * Issue #1843: what the worker asks an agent that is not pi beside its jobs (`DES-AGENT-JOB`): how full its limits are, and to sign in. In a container of its own, as the agent's own user, with nothing of a job in it. Google forbids to use
 * Antigravity's sign-in outside of its own program, so the program is asked here too, and nothing of pi-dispatch opens the token or speaks to Google with it.
 *
 * The sign-in comes in on stdin and goes out on stdout, since asking may renew it. It stands in no argument, no variable and no log.
 */

/** Its answer may be this large, and it gets this long. */
const ANSWER_MAX = 256 * 1024, ASK_MS = 45_000;
/** What of this container's environment the program gets: the way to the network. */
const PASSED = ["PATH", "LANG", "HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "NO_PROXY", "no_proxy", "SSL_CERT_FILE", "SSL_CERT_DIR"];

/** A sign-in as the agent keeps it, whole and in the shape of a file of JSON, or null. */
export function signInText(text) {
	if (typeof text !== "string" || text.length > SIGN_IN_MAX) return null;
	try { const got = JSON.parse(text); return got !== null && typeof got === "object" && !Array.isArray(got) && Object.keys(got).length > 0 ? text : null; } catch { return null; }
}

/** One folder for one question, closed to every other user, with what stands there before the program starts. */
async function inFolder({ agent, base, open, signIn = null }, work) {
	if (open(base) !== null) throw Object.assign(new Error("somebody else may write above the agent's own folder"), { code: "agent-apart-open" });
	const umask = process.umask(0o077), dir = mkdtempSync(join(base, "ask-")), keeps = AGENT_KEEPS[agent], at = (path) => join(dir, path);
	try {
		for (const one of ["home", "temp", dirname(keeps.signInAt)]) mkdirSync(at(one), { recursive: true });
		writeFileSync(at(keeps.settingsAt), JSON.stringify(keeps.settings));
		if (signIn !== null) { writeFileSync(at(keeps.signInAt), signIn); for (const one of keeps.signInBeside) writeFileSync(at(one), ""); }
		const env = { ...Object.fromEntries(PASSED.filter((name) => process.env[name]).map((name) => [name, process.env[name]])), HOME: at("home"), TMPDIR: at("temp"), NO_BROWSER: "1", NO_COLOR: "1", AGY_CLI_DISABLE_AUTO_UPDATE: "1" };
		return await work({ cwd: at("home"), env, kept: () => { try { return signInText(readFileSync(at(keeps.signInAt), "utf8")); } catch { return null; } } });
	} finally {
		rmSync(dir, { recursive: true, force: true });
		process.umask(umask);
	}
}

const ended = (child) => new Promise((resolve) => { child.once("error", () => resolve(null)); child.once("close", (code) => resolve(code)); });

/**
 * How full its limits are: `{ signedIn, usage, signIn }`. `signedIn` is null where it did not say. It is asked that first, since a program that is signed out could try to sign somebody in. `usage` is its own answer, for the worker to
 * read, and null where there is none; `signIn` what stands in its folder afterwards. It ends with 1 both where nobody is signed in and where Google did not say whether a sign-in still counts, so its words decide.
 */
export const askUse = ({ agent, signIn, bin = AGENT_BINS[agent], base = AGENT_HOMES, open = openAbove, spawnFn = nodeSpawn, timeoutMs = ASK_MS }) => inFolder({ agent, base, open, signIn }, async ({ cwd, env, kept }) => {
	const ran = async (args) => {
		const child = spawnFn(bin, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"], timeout: timeoutMs, killSignal: "SIGKILL" }), parts = [];
		let size = 0, error = "";
		child.stderr?.on("data", (part) => { if (error.length < 4096) error += String(part).slice(0, 4096); });
		child.stdout?.on("data", (part) => { size += part.length; if (size <= ANSWER_MAX) parts.push(part); });
		return { code: await ended(child), error, text: size > ANSWER_MAX ? "" : Buffer.concat(parts).toString("utf8") };
	};
	const { code, error } = await ran(AGENT_KEEPS[agent].status), signedIn = code === 0 ? true : code === 1 && /not signed in/i.test(error) ? false : null;
	if (signedIn !== true) return { signedIn, usage: null, signIn: kept() };
	const asked = await ran(AGENT_KEEPS[agent].use);
	let usage = null;
	try { if (asked.code === 0) usage = JSON.parse(asked.text); } catch { /* No answer this can read is none. */ }
	return { signedIn, usage, signIn: kept() };
});

/**
 * Signs in: the program prints an address, waits for the code that a person gets there, and asks which plan it is for. `input` is what they type and `say` hears what it prints. Resolves with `{ signIn, elsewhere }`: the sign-in it kept,
 * or null, and whether it ended well and kept none where it is looked for (issue #1871). Then Google counts the person as signed in, and nobody here has it.
 */
export const askSignIn = ({ agent, input, say, bin = AGENT_BINS[agent], base = AGENT_HOMES, open = openAbove, spawnFn = nodeSpawn, signal = null }) => inFolder({ agent, base, open }, async ({ cwd, env, kept }) => {
	const child = spawnFn(bin, AGENT_KEEPS[agent].signIn, { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
	child.stdin?.on("error", () => {});
	for (const from of [child.stdout, child.stderr]) from?.on("data", (part) => say(String(part)));
	if (child.stdin) input.pipe(child.stdin);
	signal?.addEventListener("abort", () => child.kill("SIGTERM"), { once: true });
	const well = (await ended(child)) === 0, signIn = well ? kept() : null;
	return { signIn, elsewhere: well && signIn === null };
});
