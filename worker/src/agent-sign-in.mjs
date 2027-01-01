/**
 * `pi-dispatch agent sign-in|sign-out <agent>` (issue #1843, `DES-AGENT-JOB`): the sign-in of an agent that is not pi, for this machine's jobs, at its own terminal.
 *
 * IT IS MADE IN A CONTAINER, by the agent's own program and as the agent's own user, so what a person types and what Google answers passes through nothing of pi-dispatch but this pipe. The program prints an address, the person opens it in any
 * browser and types back the code they get. It is another sign-in than that of the `agy` a person may have on this machine, and that one is neither read nor used.
 *
 * NO JOB MAY SEE WHAT IT KEEPS. Its folder is made first, and from then on no job starts in a folder that holds it. One that is at work in such a folder already would read the sign-in, so then nobody is signed in: looked at before a person is asked
 * for anything, and again right before it is written.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { agentAuthDir, makeAgentAuth, signInShaped } from "./agent-auth.mjs";
import { TRIAL_AGENTS, TRIAL_FAULTS } from "./agent-trial-record.mjs";
import { agentImageReady } from "./agent-trial.mjs";
import { agentAskArgs, agentAskName, agentAuthExposed } from "./agent-wiring.mjs";
import { AGENT_VENUE_BINS } from "./agents.mjs";
import { JOB_NAME_PREFIX, RESIDENT_NAME_PREFIX } from "./container-names.mjs";
import { makeDockerExec } from "./disk-docker.mjs";
import { privateStoreExposed } from "./private-store-boundary.mjs";
import { SANDBOX_NAME_PREFIX } from "./sandbox.mjs";

/** A person has to find a browser, an account and perhaps a phone. */
const SIGN_IN_MS = 20 * 60_000, ANSWER_MAX = 256 * 1024;
/** Where a person sees and ends what Google's programs may do with their account. */
const GOOGLE_ACCESS = "https://myaccount.google.com/connections";

const refused = (words) => Object.assign(new Error(words), { said: words });
const OURS = [JOB_NAME_PREFIX, RESIDENT_NAME_PREFIX, SANDBOX_NAME_PREFIX];

/** The containers of jobs, residents and kept sandboxes that run now with a folder in them that holds `dir`. Throws where a runtime can't say. One that is named in the settings and is not on this machine runs nothing. */
export async function atWorkAbove(dir, { bins, spawnFn = nodeSpawn, env }) {
	const above = [];
	for (const bin of bins) {
		const exec = makeDockerExec({ spawn: spawnFn, bin, env });
		const listed = async () => { const got = await exec(["ps", "--format", "{{.Names}}"]); if (got.missing === true) return []; if (got.code !== 0) throw refused(`Nothing was changed: ${bin} did not say which jobs are at work.`); return got.stdout.split("\n").map((line) => line.trim()).filter((name) => OURS.some((prefix) => name.startsWith(prefix))); };
		for (const name of await listed()) {
			const got = await exec(["inspect", "--format", "{{json .Mounts}}", name]);
			let mounts = null;
			try { if (got.code === 0) mounts = JSON.parse(got.stdout); } catch { /* Said below. */ }
			if (!Array.isArray(mounts)) { if ((await listed()).includes(name)) throw refused(`Nothing was changed: ${bin} did not say which folders ${name} works in.`); continue; }
			// Docker Desktop may put the place of this machine's disk in its own before the path.
			if (mounts.some((mount) => mount?.Type === "bind" && typeof mount.Source === "string" && [mount.Source, mount.Source.replace(/^\/host_mnt(?=\/)/, "")].some((source) => privateStoreExposed(source, dir)))) above.push(name);
		}
	}
	return above;
}

/** `config` is this deployment's own. `bin` the runtime of its jobs. */
export async function signInAgent(agent, { config, bin, write, signal = null, spawnFn = nodeSpawn, env, imageReady = agentImageReady, auth = makeAgentAuth({ dir: agentAuthDir(config) }), timeoutMs = SIGN_IN_MS }) {
	const pin = TRIAL_AGENTS[agent];
	if (agentAuthExposed(config)) throw refused(`Nothing was changed: the sign-in would be kept in ${auth.dir}, which is in a folder that jobs can read. Move the settings file, or set PI_AUTH_STORE_DIR.`);
	const bins = [...new Set([bin, ...(config.backends ?? []).map((venue) => AGENT_VENUE_BINS[venue]).filter((one) => one !== undefined)])];
	const nobodyAbove = async () => {
		const above = await atWorkAbove(auth.dir, { bins, spawnFn, env });
		if (above.length > 0) throw refused(`Nothing was changed: ${above.join(", ")} ${above.length === 1 ? "is" : "are"} at work in a folder that holds ${auth.dir}, where the sign-in is kept, and could read it. Ask again when nothing works there, or set PI_AUTH_STORE_DIR elsewhere.`);
	};
	const letGo = auth.hold();
	try { await signIn(); } finally { letGo(); }

	async function signIn() {
		await nobodyAbove();
		const { tag } = await imageReady({ agent, bin, image: config.jobImage, spawnFn, env, signal, say: (line) => write(`${line}\n`) });
		write(`Sign in with the account whose plan this machine's jobs use. ${pin.label} prints an address: open it in any browser, and type the code you get here. Then it asks which plan to use: type its number.\n\n`);
		const name = agentAskName(), parts = [];
		let size = 0;
		const gone = () => makeDockerExec({ spawn: spawnFn, bin, env })(["rm", "-f", name]);
		const code = await new Promise((resolve) => {
			// What a person types and reads goes straight to the container and back. Its answer alone comes here.
			const child = spawnFn(bin, agentAskArgs({ agent, bin, image: tag, name, verb: "sign-in" }), { stdio: ["inherit", "pipe", "inherit"], ...(env === undefined ? {} : { env }) });
			const stop = () => child.kill("SIGTERM"), late = setTimeout(stop, timeoutMs);
			signal?.addEventListener("abort", stop, { once: true });
			child.once("error", () => { clearTimeout(late); resolve(null); });
			child.stdout.on("data", (part) => { size += part.length; if (size <= ANSWER_MAX) parts.push(part); });
			child.once("close", (ended) => { clearTimeout(late); resolve(ended); });
		});
		if (code !== 0) await gone();
		let kept = null, elsewhere = false;
		try { if (code === 0 && size <= ANSWER_MAX) ({ signIn: kept, elsewhere } = JSON.parse(Buffer.concat(parts).toString("utf8"))); } catch { /* Said below. */ }
		if (elsewhere === true) throw refused(`${pin.label} says that you are signed in, but it kept that where this release of pi-dispatch does not look. So no job here can use it. End its access at ${GOOGLE_ACCESS}, and report this with the version: ${pin.version}.`);
		if (!signInShaped(kept)) throw refused(`Nobody was signed in, and nothing was changed. ${signal?.aborted ? "It was stopped." : `Ask again: ${pin.label} gives a new address each time.`}`);
		await nobodyAbove();
		auth.keep(agent, kept);
		write(`\nSigned in. The jobs of this machine use it for the models that you give to ${pin.label} on Models, and for no other. Sign out with: pi-dispatch agent sign-out ${agent}\n`);
	}
}

export function signOutAgent(agent, { config, write, auth = makeAgentAuth({ dir: agentAuthDir(config) }) }) {
	const { label } = TRIAL_AGENTS[agent];
	write(auth.drop(agent)
		? `Signed out on this machine. A job at work goes on with it until it ends, and no job starts with ${label} until somebody signs in again. Google still lists it: end its access at ${GOOGLE_ACCESS}\n`
		: `Nobody was signed in to ${label} for this machine's jobs.\n`);
}

/** What a person reads of a sign-in that did not work. */
export const signInFault = (error) => error?.said ?? TRIAL_FAULTS[error?.reason] ?? "The sign-in could not be kept, or this deployment's settings could not be read. Nothing was changed.";
