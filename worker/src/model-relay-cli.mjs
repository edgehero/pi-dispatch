/**
 * `pi-dispatch relay` (issue #1311, `INT-MODEL-RELAY`): the model relay as a process, run by a service beside the worker.
 *
 * It takes four settings and no secret: its port, and the machine's own HTTPS proxy. What it opens is this deployment's
 * `model-relay` folder. The keys it uses are in the grants the worker writes there, one per running job.
 */

import { createModelRelay } from "./model-relay-server.mjs";
import { DEFAULT_MODEL_RELAY_PORT, modelRelayPort } from "./model-relay-contract.mjs";
import { makeRelayFolders } from "./model-relay-files.mjs";

export const MODEL_RELAY_ENV_KEYS = Object.freeze(["PI_MODEL_RELAY_PORT", "HTTPS_PROXY", "NO_PROXY"]);

/** How long calls that are under way get when the relay is asked to stop: a restart then loses the long ones only. */
export const RELAY_DRAIN_MS = 20_000;

const USAGE = `pi-dispatch relay
    hold the model keys of this machine's jobs, so that a job gets a token of its own instead (docs/security.md). Run by
    a service beside the worker, in the deployment folder. PI_MODEL_RELAY_PORT sets its port (${DEFAULT_MODEL_RELAY_PORT}).
`;

/**
 * Where it listens. Docker Desktop's proxy reaches a server on loopback (`HOST_ROUTES`), so there it is on loopback alone. On Linux no
 * runtime's does, and which address it is differs by runtime and may not be there yet at boot: it is on every address, and
 * the server drops whatever does not come from this machine or a container bridge on it (`makeFromThisHost`).
 */
export const relayListenAddress = (platform = process.platform) => (platform === "linux" ? "0.0.0.0" : "127.0.0.1");

export async function runModelRelay(argv = [], { env = process.env, cwd = process.cwd(), platform = process.platform, out = (text) => process.stdout.write(text), err = (text) => process.stderr.write(text), signals = process, create = createModelRelay, drainMs = RELAY_DRAIN_MS, now = () => new Date() } = {}) {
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
	const relay = create({ folders, log, env });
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
	await new Promise((resolve) => {
		const stop = () => {
			signals.off("SIGTERM", stop);
			signals.off("SIGINT", stop);
			resolve();
		};
		signals.on("SIGTERM", stop);
		signals.on("SIGINT", stop);
	});
	await relay.close({ drainMs });
	log("model_relay_stopped");
	return 0;
}
