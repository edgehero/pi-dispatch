/**
 * `pi-dispatch agent sign-in|sign-out <agent>` (issue #1843, `DES-AGENT-JOB`): the sign-in of an agent that is not pi, for this machine's jobs, at its own terminal. With `--frames` (issue #1870) it is the console's button: the same, with what the program
 * says and asks as the frames of any other sign-in (`auth-login-frames.mjs`).
 *
 * IT IS MADE IN A CONTAINER, by the agent's own program and as the agent's own user, so what a person types and what Google answers passes through nothing of pi-dispatch but this pipe. The program prints an address, the person opens it in any
 * browser and types back the code they get. It is another sign-in than that of the `agy` a person may have on this machine, and that one is neither read nor used.
 *
 * NO JOB MAY SEE WHAT IT KEEPS. Its folder is made first, and from then on no job starts in a folder that holds it. One that is at work in such a folder already would read the sign-in, so then nobody is signed in: looked at before a person is asked
 * for anything, and again right before it is written.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { agentAuthDir, agentAuthPlace, makeAgentAuth, signInShaped } from "./agent-auth.mjs";
import { TRIAL_AGENTS, TRIAL_FAULTS } from "./agent-trial-record.mjs";
import { NEVER_STARTED_MS, agentImageReady, endLeftovers } from "./agent-trial.mjs";
import { AGENT_ASK_PREFIX, agentAskArgs, agentAskName, agentAuthExposed } from "./agent-wiring.mjs";
import { AGENT_VENUE_BINS } from "./agents.mjs";
import { JOB_NAME_PREFIX, RESIDENT_NAME_PREFIX } from "./container-names.mjs";
import { makeDockerExec } from "./disk-docker.mjs";
import { privateStoreExposed } from "./private-store-boundary.mjs";
import { SANDBOX_NAME_PREFIX } from "./sandbox.mjs";

/** A person has to find a browser, an account and perhaps a phone. */
const SIGN_IN_MS = 20 * 60_000, ANSWER_MAX = 256 * 1024;
/** How often, and how long after each other, a container is looked for that was being made as it was stopped: less than a worker waits before it ends the command itself. */
const LOOKS = 3, LOOK_MS = 200;
/** Where a person sees and ends what Google's programs may do with their account. */
const GOOGLE_ACCESS = "https://myaccount.google.com/connections";

/** `said` is for a terminal, `code` for the console, which has its own words for each. */
const refused = (words, code = "agent-auth-unavailable") => Object.assign(new Error(words), { said: words, code });
const OURS = [JOB_NAME_PREFIX, RESIDENT_NAME_PREFIX, SANDBOX_NAME_PREFIX];

/** The containers of jobs, residents and kept sandboxes that run now with a folder in them that holds `dir`. Throws where a runtime can't say. One that is named in the settings and is not on this machine runs nothing. */
export async function atWorkAbove(dir, { bins, spawnFn = nodeSpawn, env }) {
	const above = [];
	for (const bin of bins) {
		const exec = makeDockerExec({ spawn: spawnFn, bin, env });
		const listed = async () => { const got = await exec(["ps", "--format", "{{.Names}}"]); if (got.missing === true) return []; if (got.code !== 0) throw refused(`Nothing was changed: ${bin} did not say which jobs are at work.`, "agent-auth-runtime-away"); return got.stdout.split("\n").map((line) => line.trim()).filter((name) => OURS.some((prefix) => name.startsWith(prefix))); };
		for (const name of await listed()) {
			const got = await exec(["inspect", "--format", "{{json .Mounts}}", name]);
			let mounts = null;
			try { if (got.code === 0) mounts = JSON.parse(got.stdout); } catch { /* Said below. */ }
			if (!Array.isArray(mounts)) { if ((await listed()).includes(name)) throw refused(`Nothing was changed: ${bin} did not say which folders ${name} works in.`, "agent-auth-runtime-away"); continue; }
			// Docker Desktop may put the place of this machine's disk in its own before the path.
			if (mounts.some((mount) => mount?.Type === "bind" && typeof mount.Source === "string" && [mount.Source, mount.Source.replace(/^\/host_mnt(?=\/)/, "")].some((source) => privateStoreExposed(source, dir)))) above.push(name);
		}
	}
	return above;
}

/** What its program prints, measured with Antigravity 1.6.7: an address on a line of its own, and two questions that end their line with a colon. */
const LINK = /https:\/\/accounts\.google\.com\/[^\s\u0000-\u001f]+(?=\s)/, CODE = /authorization code[^\n]*:\s*$/i, PLAN = /enter plan number[^\n]*:\s*$/i, PLAN_LINE = /^[ \t]*(\d{1,2})\.[ \t]+(\S[^\n]*)$/gm;
const TALK_MAX = 64 * 1024;
/** A plan by its name. Antigravity 1.6.7 says whose account it is on the line above, and a later one may say it here. */
const planName = (id, said) => said.replace(/[(<[]?[^\s()<>[\]]+@[^\s()<>[\]]+[)>\]]?/g, "").replace(/\s+/g, " ").trim() || `Plan ${id}`;
/**
 * Hands what the program in `child` says to `interaction`, and its answers back (issue #1870). Nothing else of its text goes on: it names the account. A plan is only asked where there is a choice. Rejects once an answer was none, so that the
 * child is stopped; it never resolves.
 */
export function talkOver(child, interaction) {
	let text = "", size = 0, busy = false, over;
	const failed = new Promise((_, reject) => { over = reject; });
	const answer = (said) => child.stdin.write(`${said}\n`);
	const hear = async () => {
		if (busy) return;
		busy = true;
		try {
			for (;;) {
				const link = LINK.exec(text);
				if (link !== null) { text = text.slice(link.index + link[0].length); await interaction.notify({ type: "auth_url", url: link[0] }); }
				else if (CODE.test(text)) { text = ""; answer(await interaction.prompt({ id: "code" })); }
				else if (PLAN.test(text)) {
					const plans = [...text.matchAll(PLAN_LINE)].map(([, id, said]) => ({ id, label: planName(id, said) }));
					if (plans.length === 0 || plans.length > 8 || plans.some((plan, i) => plan.id !== String(i + 1))) throw refused("Nothing was changed: it asked for a plan in a way this release can't read.", "agent-auth-elsewhere");
					text = "";
					answer(plans.length === 1 ? "1" : await interaction.prompt({ type: "select", options: plans }));
				} else return;
			}
		} catch (error) { over(error); } finally { busy = false; }
	};
	child.stdin.on("error", () => {});
	child.stderr.on("data", (part) => {
		size += part.length;
		if (size > TALK_MAX) return over(refused("Nothing was changed: it said more than a sign-in does.", "agent-auth-elsewhere"));
		text += String(part);
		void hear();
	});
	return failed;
}

/** `config` is this deployment's own. `bin` the runtime of its jobs. `place` is where the worker that asks keeps it (`agentAuthPlace`). `interaction` is the console's (`framesInteraction`); without it the program has this terminal. */
export async function signInAgent(agent, { config, bin, write, place = null, interaction = null, signal = null, spawnFn = nodeSpawn, env, imageReady = agentImageReady, auth = makeAgentAuth({ dir: agentAuthDir(config) }), timeoutMs = SIGN_IN_MS, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
	const pin = TRIAL_AGENTS[agent];
	// That worker reads its settings once. It would find nobody signed in, and would let a job work in a folder that holds the new place.
	if (place !== null && place !== agentAuthPlace(config)) throw refused("Nothing was changed: the settings name another place for the sign-in than the worker uses. Restart the worker first.", "agent-auth-moved");
	if (agentAuthExposed(config)) throw refused(`Nothing was changed: the sign-in would be kept in ${auth.dir}, which is in a folder that jobs can read. Move the settings file, or set PI_AUTH_STORE_DIR.`, "agent-auth-exposed");
	const bins = runtimesOf(config, bin);
	const nobodyAbove = async () => {
		const above = await atWorkAbove(auth.dir, { bins, spawnFn, env });
		if (above.length > 0) throw refused(`Nothing was changed: ${above.join(", ")} ${above.length === 1 ? "is" : "are"} at work in a folder that holds ${auth.dir}, where the sign-in is kept, and could read it. Ask again when nothing works there, or set PI_AUTH_STORE_DIR elsewhere.`, "agent-auth-at-work");
	};
	const letGo = auth.hold();
	try { await signIn(); } finally { letGo(); }

	async function signIn() {
		const began = Date.now();
		await nobodyAbove();
		const exec = makeDockerExec({ spawn: spawnFn, bin, env });
		await endAsks(exec, began);
		const { tag } = await imageReady({ agent, bin, image: config.jobImage, spawnFn, env, signal, say: (line) => (interaction === null ? write(`${line}\n`) : void interaction.notify({ type: "notice", id: "agent-image" })) });
		write(`Sign in with the account whose plan this machine's jobs use. ${pin.label} prints an address: open it in any browser, and type the code you get here. Then it asks which plan to use: type its number.\n\n`);
		const name = agentAskName(), parts = [];
		let size = 0, fault = null, tooLate = false, heard = false, coded = false;
		// What is stopped while the runtime still makes it is not there to be taken away yet, and would stay for good, never started.
		const gone = async () => {
			const taken = await exec(["rm", "-f", name]);
			if (heard || taken.stdout?.trim() === name || (fault === null && !tooLate && !signal?.aborted)) return;
			for (let i = 0; i < LOOKS; i++) {
				await wait(LOOK_MS);
				const there = await exec(["ps", "-a", "--filter", `name=${name}`, "--format", "{{.Names}}"]);
				if (there.stdout?.includes(name)) { await exec(["rm", "-f", name]); return; }
			}
		};
		const code = await new Promise((resolve) => {
			// At a terminal what a person types and reads goes straight to the container and back. Its answer alone comes here.
			const child = spawnFn(bin, agentAskArgs({ agent, bin, image: tag, name, verb: "sign-in" }), { stdio: interaction === null ? ["inherit", "pipe", "inherit"] : ["pipe", "pipe", "pipe"], ...(env === undefined ? {} : { env }) });
			const stop = () => child.kill("SIGTERM"), late = setTimeout(() => { tooLate = true; stop(); }, Math.max(1000, timeoutMs - (Date.now() - began)));
			// Only an address is the program's own word: the runtime's client writes on the same stream, also as it is stopped.
			if (interaction !== null) talkOver(child, { notify: (said) => { heard = true; return interaction.notify(said); }, prompt: async (asked) => { heard = true; const said = await interaction.prompt(asked); coded = true; return said; } }).catch((error) => { fault ??= error; stop(); });
			signal?.addEventListener("abort", stop, { once: true });
			child.once("error", () => { clearTimeout(late); resolve(null); });
			child.stdout.on("data", (part) => { size += part.length; if (size <= ANSWER_MAX) parts.push(part); });
			child.once("close", (ended) => { clearTimeout(late); resolve(ended); });
		});
		if (code !== 0) await gone();
		let kept = null, elsewhere = false;
		try { if (code === 0 && size <= ANSWER_MAX) ({ signIn: kept, elsewhere } = JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { /* Said below. */ }
		if (elsewhere === true) throw refused(`${pin.label} says that you are signed in, but it kept that where this release of pi-dispatch does not look. So no job here can use it. End its access at ${GOOGLE_ACCESS}, and report this with the version: ${pin.version}.`, "agent-auth-elsewhere");
		if (fault !== null) throw fault;
		if (signal?.aborted || tooLate || !signInShaped(kept)) throw refused(`Nobody was signed in, and nothing was changed. ${signal?.aborted ? "It was stopped." : `Ask again: ${pin.label} gives a new address each time.`}`, signal?.aborted ? "auth-login-cancelled" : tooLate ? "auth-login-timeout" : coded ? "agent-auth-refused" : "agent-auth-no-code");
		await nobodyAbove();
		if (signal?.aborted) throw refused("Nobody was signed in, and nothing was changed. It was stopped.", "auth-login-cancelled");
		auth.keep(agent, kept);
		write(`\nSigned in. The jobs of this machine use it for the models that you give to ${pin.label} on Models, and for no other. Sign out with: pi-dispatch agent sign-out ${agent}\n`);
	}
}

const endAsks = (exec, now) => endLeftovers(exec, { label: "agent-ask", prefix: AGENT_ASK_PREFIX, olderMs: SIGN_IN_MS, now });
const runtimesOf = (config, bin = null) => [...new Set([bin, ...(config.backends ?? []).map((venue) => AGENT_VENUE_BINS[venue])].filter((one) => one !== undefined && one !== null))];
/** The same for the worker of this machine (`host-auth.mjs`), or null where it runs no job in Docker or Podman. `since` throws where the sign-in there can't be read, and `above` where a runtime does not say what runs. `tidy` takes away, a minute later, a container that a busy runtime made after its sign-in was stopped. */
export function agentSignIns({ config, spawnFn = nodeSpawn, env, now = Date.now, auth = makeAgentAuth({ dir: agentAuthDir(config), now }), setTimer = setTimeout }) {
	const bins = runtimesOf(config);
	if (bins.length === 0) return null;
	return {
		knows: (agent) => Object.hasOwn(TRIAL_AGENTS, agent),
		since: (agent) => auth.read(agent)?.at ?? null,
		exposed: () => agentAuthExposed(config),
		place: () => agentAuthPlace(config),
		above: () => atWorkAbove(auth.dir, { bins, spawnFn, env }),
		drop: (agent) => auth.drop(agent),
		tidy: () => { setTimer(async () => { for (const bin of bins) await endAsks(makeDockerExec({ spawn: spawnFn, bin, env }), Number(now())).catch(() => {}); }, NEVER_STARTED_MS + 10_000)?.unref?.(); },
	};
}

export function signOutAgent(agent, { config, write, auth = makeAgentAuth({ dir: agentAuthDir(config) }) }) {
	const { label } = TRIAL_AGENTS[agent];
	write(auth.drop(agent)
		? `Signed out on this machine. A job at work goes on with it until it ends, and no job starts with ${label} until somebody signs in again. Google still lists it: end its access at ${GOOGLE_ACCESS}\n`
		: `Nobody was signed in to ${label} for this machine's jobs.\n`);
}

/** The same as a closed code, for the console. What went wrong with its image has the trial's own words. */
const IMAGE_FAULTS = ["image-missing", "image-older", "build-failed", "runtime-away"];
export const signInCode = (error) => (error?.reason === "stopped" ? "auth-login-cancelled" : IMAGE_FAULTS.includes(error?.reason) ? `agent-auth-${error.reason}` : /^(?:auth-login|agent-auth)-[a-z-]{1,40}$/.test(String(error?.code)) ? error.code : "agent-auth-unavailable");
/** What a person reads of a sign-in that did not work. */
export const signInFault = (error) => error?.said ?? TRIAL_FAULTS[error?.reason] ?? "The sign-in could not be kept, or this deployment's settings could not be read. Nothing was changed.";
