/**
 * `pi-dispatch mcp status | login SERVER | logout SERVER` (issue #1264): this host's sign-ins to MCP servers, at its own
 * terminal. The console runs the very same `login`, with `--frames` (its questions and answers as JSON lines,
 * `auth-login-frames.mjs`) and `--expect`, the digest of the preview the person confirmed. It needs no Valkey.
 */
import { createInterface } from "node:readline/promises";
import { authSelectAnswer } from "./auth-cli.mjs";
import { LOGIN_NOTICES, framesInteraction, lineAnswers } from "./auth-login-frames.mjs";
import { authError } from "./auth-store.mjs";
import { loadConfig } from "./config.mjs";
import { EXIT_POLICY } from "./exit-code.mjs";
import { MCP_SIGN_IN_REDIRECT } from "./mcp-auth.mjs";
import { configuredMcpAuth } from "./mcp-auth-config.mjs";
import { MCP_SERVER_NAME_RE } from "./mcp-config.mjs";
import { openBrowser } from "./open-browser.mjs";

const USAGE = "usage: pi-dispatch mcp status | login SERVER | logout SERVER\n";
const DIGEST_RE = /^[a-f0-9]{64}$/;
/** What each failure means and what to do, at the terminal; any other is its code alone. */
export const MCP_AUTH_WORDS = Object.freeze({
	"mcp-auth-server-unknown": "mcp.json has no such server",
	"mcp-auth-no-sign-in": "that server's entry has no `signIn`: add `\"signIn\": { \"host\": \"<this worker's name>\" }`",
	"mcp-auth-other-host": "another host holds that server's sign-in: run this there",
	"mcp-auth-config-unreadable": "mcp.json could not be read: `pi-dispatch doctor` says why",
	"mcp-auth-discovery-failed": "the server did not say where to sign in",
	"mcp-auth-address-refused": "the server named an address that is not a public https one, so nothing was sent there",
	"mcp-auth-redirect-refused": "the vendor answered with a redirect, which a sign-in does not follow",
	"mcp-auth-registration-refused": "the vendor refused to register pi-dispatch",
	"mcp-auth-client-invalid": "that client id or secret is not one",
	"mcp-auth-unsupported": "the vendor's sign-in lacks something pi-dispatch needs (a code sign-in with PKCE)",
	"mcp-auth-answer-refused": "the vendor's answer was not this sign-in's, or it said no",
	"mcp-auth-exchange-refused": "the vendor did not give a token for the sign-in",
	"mcp-auth-token-unusable": "the vendor's token is not one a job can carry",
	"mcp-auth-token-too-short": "the vendor's tokens last under 10 minutes, too short to keep a job on",
	"mcp-auth-changed": "the server or its entry changed since the preview: look again",
	"auth-store-location": "the folder for sign-ins would lie inside the overlay, the jobs folder or the sandbox folder: set PI_AUTH_STORE_DIR elsewhere",
	"auth-login-cancelled": "it was cancelled or ran out of time",
	"auth-terminal-required": "it needs a terminal to ask you in",
});

export async function runMcpAuth(args, { env = process.env, write = (value) => process.stdout.write(value), writeErr = (value) => process.stderr.write(value), configFn = loadConfig, configure = configuredMcpAuth, openBrowserFn = openBrowser, terminalInput = process.stdin, terminalOutput = process.stdout, createPrompt = createInterface, exitProcess = (code) => process.exit(code), setTimer = setTimeout } = {}) {
	const [command = "status", id, ...rest] = args;
	const frames = command === "login" && rest[0] === "--frames" && (rest.length === 1 || (rest.length === 3 && rest[1] === "--expect" && DIGEST_RE.test(rest[2])));
	if (!["status", "login", "logout"].includes(command) || (rest.length > 0 && !frames) || (command === "status" ? id !== undefined : !MCP_SERVER_NAME_RE.test(id ?? ""))) {
		writeErr(USAGE);
		return 2;
	}
	const send = (frame) => write(`${JSON.stringify(frame)}\n`);
	// As `auth login --frames`: whoever started it going away ends it, and the process 2 seconds on whatever is still open.
	const orphaned = new AbortController();
	let settled = false;
	const answers = frames ? lineAnswers(terminalInput, { onEnd: () => {
		if (settled) return;
		orphaned.abort();
		setTimer(() => exitProcess(2), 2000)?.unref?.();
	} }) : null;
	let prompt = null;
	try {
		const service = configure({ config: configFn(env) });
		if (service === null) { writeErr("No global pi overlay is set (PI_GLOBAL_PI_DIR), so there is no mcp.json and nothing to sign in to.\n"); return 2; }
		if (command === "status") { write(`${JSON.stringify(service.status(), null, 2)}\n`); return 0; }
		if (command === "logout") {
			const out = await service.logout(id, { signal: AbortSignal.timeout(60_000) });
			write(out.revoked === null ? `${id} was not signed in here.\n` : `${id} is signed out here. ${out.revoked ? "The vendor took back the access." : "The vendor did not confirm that it took back the access: remove pi-dispatch in your account there."}\n`);
			return 0;
		}
		const terminal = {
			async notify(event) {
				if (event.type === "notice" && Object.hasOwn(LOGIN_NOTICES, event.id)) write(`${LOGIN_NOTICES[event.id].text} ${LOGIN_NOTICES[event.id].label}: ${LOGIN_NOTICES[event.id].url}\n`);
				if (event.type === "auth_url") {
					write(`Sign in at ${new URL(event.url).origin}: ${event.url}\nThe sign-in returns to ${MCP_SIGN_IN_REDIRECT} on this host. From a browser on another machine, paste the whole address it ends on here.\n`);
					openBrowserFn(event.url);
				}
			},
			async prompt(question) {
				if (!terminalInput.isTTY) throw authError("auth-terminal-required");
				prompt ??= createPrompt({ input: terminalInput, output: terminalOutput });
				return prompt.question(`${question.message}: `, question.signal ? { signal: question.signal } : {});
			},
		};
		const interaction = frames ? framesInteraction({ send, answers, select: authSelectAnswer, originOk: () => true }) : terminal;
		const row = await service.login(id, { interaction, expect: frames ? rest[2] ?? null : null, signal: AbortSignal.any([AbortSignal.timeout(10 * 60_000), orphaned.signal]) });
		if (frames) send({ t: "done", state: row.state });
		else write(`${id} is signed in on this host.${row.expiresAt === null ? "" : ` Its access token lasts ${Math.round(row.lifetimeMs / 60_000)} minutes${row.renewable ? " and is renewed here" : " and the vendor gave nothing to renew it with, so you sign in again when it ends"}.`}\n`);
		return 0;
	} catch (error) {
		if (error?.piDispatchConfig === true) { writeErr(`error: ${error.message}\n`); return EXIT_POLICY; }
		const aborted = ["AbortError", "TimeoutError"].includes(error?.name);
		const code = aborted ? "auth-login-cancelled" : typeof error?.code === "string" && /^(?:auth|mcp-auth)-[a-z-]+$/.test(error.code) ? error.code : "mcp-auth-unavailable";
		if (frames) send({ t: "failed", code });
		writeErr(`MCP sign-in: ${Object.hasOwn(MCP_AUTH_WORDS, code) ? `${MCP_AUTH_WORDS[code]} (${code})` : code}.\n`);
		return error?.transient === true ? 1 : 2;
	} finally {
		settled = true;
		prompt?.close();
		answers?.close();
	}
}
