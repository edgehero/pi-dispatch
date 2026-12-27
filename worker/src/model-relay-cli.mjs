/**
 * `pi-dispatch relay` (issue #1311, `INT-MODEL-RELAY`): the model relay as a process, run by a service beside the worker.
 *
 * It takes four settings and no secret: its port, and the machine's own HTTPS proxy. What it opens is this deployment's
 * `model-relay` folder. The keys it uses are in the grants the worker writes there, one per running job.
 */

import { readFileSync } from "node:fs";
import { EXIT_WORKER_RESTART } from "./exit-code.mjs";
import { createModelRelay } from "./model-relay-server.mjs";
import { DEFAULT_MODEL_RELAY_PORT, modelRelayPort } from "./model-relay-contract.mjs";
import { makeRelayFolders } from "./model-relay-files.mjs";

export const MODEL_RELAY_ENV_KEYS = Object.freeze(["PI_MODEL_RELAY_PORT", "HTTPS_PROXY", "NO_PROXY"]);

/** How often it looks whether an upgrade replaced its files, and how long it then waits for a moment without calls. */
export const RELAY_REPLACED_CHECK_MS = 30_000;
export const RELAY_REPLACED_WAIT_MS = 15 * 60_000;

/** The version of the package on disk, or null while it cannot be read (npm is replacing it). */
function versionOnDisk() {
	try {
		return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version ?? null;
	} catch {
		return null;
	}
}

/** How long calls that are under way get when the relay is asked to stop: a restart then loses the long ones only. */
export const RELAY_DRAIN_MS = 20_000;

const USAGE = `pi-dispatch relay
    hold the model keys of this machine's jobs, so that a job gets a token of its own instead (docs/model-relay.md). Run by
    a service beside the worker, in the deployment folder. PI_MODEL_RELAY_PORT sets its port (${DEFAULT_MODEL_RELAY_PORT}).
`;

/**
 * Where it listens. Docker Desktop's proxy reaches a server on loopback (`HOST_ROUTES`), so there it is on loopback alone. On Linux no
 * runtime's does, and which address it is differs by runtime and may not be there yet at boot: it is on every address, and
 * the server drops whatever does not come from this machine or a container bridge on it (`makeFromThisHost`).
 */
export const relayListenAddress = (platform = process.platform) => (platform === "linux" ? "0.0.0.0" : "127.0.0.1");

export async function runModelRelay(argv = [], { env = process.env, cwd = process.cwd(), platform = process.platform, out = (text) => process.stdout.write(text), err = (text) => process.stderr.write(text), signals = process, create = createModelRelay, drainMs = RELAY_DRAIN_MS, now = () => new Date(), version = versionOnDisk, checkMs = RELAY_REPLACED_CHECK_MS } = {}) {
	if (argv.length > 0) {
		(argv[0] === "--help" || argv[0] === "-h" ? out : err)(USAGE);
		return argv[0] === "--help" || argv[0] === "-h" ? 0 : 2;
	}
	let port;
	try {
		port = modelRelayPort(env.PI_MODEL_RELAY_PORT);
	} catch (error) {
		err(`${error.message}\n`);
		return 2;
	}
	let folders;
	try {
		folders = makeRelayFolders(cwd);
	} catch (error) {
		err(`the model relay cannot use its folder: ${error.message}\n`);
		return 1;
	}
	const log = (event, fields = {}) => out(`${JSON.stringify({ at: now().toISOString(), event, ...fields })}\n`);
	const relay = create({ folders, log, env, release: version() });
	const address = relayListenAddress(platform);
	const failed = await new Promise((resolve) => {
		relay.server.once("error", resolve);
		relay.server.listen(port, address, () => resolve(null));
	});
	if (failed !== null) {
		await relay.close();
		err(failed.code === "EADDRINUSE" ? `port ${port} is in use: another relay runs here, or set PI_MODEL_RELAY_PORT in .env and restart the relay and the worker\n` : `the model relay cannot listen on ${address}:${port} (${failed.code ?? "error"})\n`);
		return 1;
	}
	log("model_relay_ready", { address, port: relay.server.address().port });
	const again = await new Promise((resolve) => {
		let check = null;
		const done = (value) => {
			clearInterval(check);
			signals.off("SIGTERM", stop);
			signals.off("SIGINT", stop);
			resolve(value);
		};
		const stop = () => done(false);
		signals.on("SIGTERM", stop);
		signals.on("SIGINT", stop);
		// However an upgrade came (npm by hand, the console's Upgrade), the relay follows it by itself. Only under a service manager,
		// which starts it again; a relay someone runs in a terminal stays up.
		// env-internal PI_SERVICE_MANAGED: the shipped units set it.
		if (env.PI_SERVICE_MANAGED !== "1") return;
		const running = version();
		let since = null;
		check = setInterval(() => {
			const onDisk = version();
			if (onDisk === null || running === null || onDisk === running) return;
			since ??= Date.now();
			if (!relay.busy() || Date.now() - since > RELAY_REPLACED_WAIT_MS) done(true);
		}, checkMs);
	});
	await relay.close({ drainMs });
	log("model_relay_stopped", again ? { restarts: "its files were replaced" } : {});
	return again ? EXIT_WORKER_RESTART : 0;
}
