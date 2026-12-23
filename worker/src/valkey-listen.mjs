/**
 * The address of this machine that the deployment's own Valkey listens on besides 127.0.0.1 (issue #1361, `PI_VALKEY_LISTEN`),
 * so that a second machine can join. Changed by a person alone, in a console on this very machine started with `--host-setup`:
 * it is no host request, so neither another machine nor a writer of Valkey can ask for it (OQ-063).
 *
 * CLOSED BY DEFAULT, AND NEVER OPEN TO EVERYBODY. One IPv4 address of this machine, on a private network: no wildcard, no public
 * address. Refused without a password. 127.0.0.1 always stays, so nothing on this machine changes where it dials.
 *
 * ONE SETTING, EVERY CARRIER: `up`'s container and the Quadlet unit are both made from the `.env`, so an upgrade or an install
 * keeps the address. A Valkey that compose or a person started is theirs to change, and is refused.
 *
 * A published port cannot be changed on a container, so Valkey starts again: stopped cleanly, the same volume, the same image, a
 * few seconds away. Where it does not come up, the one before is put back. Cut short in between, `pi-dispatch up` starts it.
 */
import { createHash } from "node:crypto";
import { spawn as nodeSpawn } from "node:child_process";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { runWithInput } from "./endpoint-grants.mjs";
import { envDigestInputs, planEnvChange, writeEnvChange } from "./host-env-ops.mjs";
import { DEFAULT_VALKEY_PORT, QUADLET_FILES, valkeyTarget, withValkeyListen } from "./podman-stack.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";
import { DEPLOYMENT_LABEL, VALKEY_HEALTH_SCRIPT, VALKEY_LISTEN_KEY, VALKEY_PASSWORD_KEY, isLoopbackHost, listenAddressProblem, valkeyContainerIsOurs, valkeyDockerRunArgs, valkeyPasswordProblem } from "./valkey-auth.mjs";

const NAME = "pi-dispatch-valkey";
const UNIT = "pi-dispatch-valkey.service";
const READY_MS = 25_000;
const refused = (refusal) => ({ refusal });
const hash = (text) => createHash("sha256").update(text).digest("hex");
/** What a container or a unit publishes 6379 on besides 127.0.0.1: an address, null for nothing, or false for what is not ours to read. */
const beside = (rows, port) => {
	const rest = rows.filter((r) => r.ip !== "127.0.0.1");
	if (rows.length !== rest.length + 1 || rest.length > 1 || rows.some((r) => r.port !== port)) return false;
	return rest.length === 0 ? null : listenAddressProblem(rest[0].ip) === null ? rest[0].ip : false;
};

/** Which Valkey of this deployment runs here, and where it listens: `{ carrier, address, port, ... }` or `{ refusal }`. */
async function valkeyNow({ dir, home, fs, platform, port, run }) {
	const unit = home && platform === "linux" ? join(home, ".config", "containers", "systemd", QUADLET_FILES.valkey.file) : null;
	if (unit && fs.existsSync(unit)) {
		const text = String(fs.readFileSync(unit, "utf8"));
		const address = beside([...text.matchAll(/^PublishPort=(.*):(\d+):6379$/gm)].map((m) => ({ ip: m[1], port: Number(m[2]) })), port);
		return address === false ? refused("valkey-by-hand") : { carrier: "podman", address, unit, text, id: hash(text) };
	}
	const seen = await run("docker", ["container", "inspect", NAME]);
	if (seen.code !== 0) return refused("valkey-by-hand");
	let info;
	try { info = JSON.parse(seen.stdout)[0]; } catch { return refused("unavailable"); }
	const label = info?.Config?.Labels?.[DEPLOYMENT_LABEL];
	if (typeof label !== "string" || !valkeyContainerIsOurs(info, { dirs: [dir], port }) || info.State?.Running !== true) return refused("valkey-by-hand");
	const address = beside((info.HostConfig?.PortBindings?.["6379/tcp"] ?? []).map((b) => ({ ip: b.HostIp, port: Number(b.HostPort) })), port);
	return address === false ? refused("valkey-by-hand") : { carrier: "docker", address, image: info.Config.Image, id: info.Id };
}

const runnerOf = (ctx) => ctx.runValkey ?? ((bin, args, { env, timeoutMs = 45_000 } = {}) => runWithInput((b, a, o) => nodeSpawn(b, a, { ...o, env: env ?? ctx.env }), bin, args, "", { timeoutMs, maxStdout: 256 * 1024 }));

/** The change planned, in the shape of a setting's (`planEnvChange`), or `{ refusal }`. `value` undefined takes the address off. */
export async function planValkeyListen({ value, unset }, ctx) {
	const { dir, fs, uid, platform, env } = ctx;
	const interfaces = ctx.interfaces ?? networkInterfaces;
	if (!unset) {
		if (listenAddressProblem(value) !== null) return refused("invalid-value");
		if (!Object.values(interfaces()).flat().some((i) => i?.address === value)) return refused("invalid-value");
	}
	const read = deploymentServiceEnv({ env: {}, dir, keys: ["VALKEY_URL", VALKEY_PASSWORD_KEY], fs, uid, platform });
	if (read.untrusted || read.unreadable || read.unread?.length || read.hazardSkipped?.length) return refused("env-unsafe");
	const target = valkeyTarget(read.env.VALKEY_URL);
	if (target.error || !isLoopbackHost(target.host)) return refused("valkey-by-hand");
	const password = read.fromFile?.[VALKEY_PASSWORD_KEY];
	if (!unset && valkeyPasswordProblem(password) !== null) return refused("valkey-no-password");
	const port = target.port ?? DEFAULT_VALKEY_PORT;
	const now = await valkeyNow({ dir, home: ctx.serviceDeps?.home, fs, platform, port, run: runnerOf(ctx) });
	if (now.refusal) return now;
	const planned = planEnvChange({ op: unset ? "env-unset" : "env-set", key: VALKEY_LISTEN_KEY, value, dir, fs, uid, platform, processEnv: env, origin: "valkey-listen" });
	if (planned.refusal) return planned;
	const wanted = unset ? null : value;
	return {
		component: "env", key: VALKEY_LISTEN_KEY, before: now.address, after: wanted, widens: wanted !== null && wanted !== now.address, unchanged: planned.unchanged && now.address === wanted,
		effects: now.address === wanted ? ["write-env"] : ["write-env", "restart-valkey"], inputs: { ...envDigestInputs(planned), valkey: now.id, before: now.address }, envPlanned: planned,
		valkey: { ...now, port, password: password ?? "", wanted },
	};
}

/** The change made: the `.env` first, then Valkey, which is put back as it was where it does not answer. `{ state, reason, effects }`. */
export async function applyValkeyListen(plan, ctx) {
	const { dir, fs, uid, platform } = ctx;
	const run = runnerOf(ctx);
	const { carrier, port, password, wanted, address, image, unit, text } = plan.valkey;
	const wrote = writeEnvChange(plan.envPlanned, { dir, fs, uid, platform });
	if (!["applied", "unchanged"].includes(wrote.state)) return { ...wrote, effects: [] };
	if (address === wanted) return { state: "applied", reason: "ready", effects: ["write-env"] };
	const bin = carrier;
	const env = { ...ctx.env, [VALKEY_PASSWORD_KEY]: password };
	const answers = async () => {
		const until = Date.now() + (ctx.readyMs ?? READY_MS);
		do {
			if ((await run(bin, ["exec", NAME, "sh", "-c", VALKEY_HEALTH_SCRIPT], { timeoutMs: 5_000 })).code === 0) return true;
			await new Promise((r) => setTimeout(r, ctx.pollMs ?? 500));
		} while (Date.now() < until);
		return false;
	};
	const start = async (listen) => {
		if (carrier === "docker") {
			const args = valkeyDockerRunArgs({ port, deployment: dir, listen, image });
			if ((await run("docker", args, { env })).code !== 0) return false;
		} else {
			const next = `${unit}.pi-dispatch-tmp`;
			fs.writeFileSync(next, withValkeyListen(text, port, listen), { mode: 0o644 });
			fs.renameSync(next, unit);
			if ((await run("systemctl", ["--user", "daemon-reload"])).code !== 0 || (await run("systemctl", ["--user", "restart", UNIT])).code !== 0) return false;
		}
		return answers();
	};
	const gone = async () => carrier !== "docker" || (await run("docker", ["rm", "-f", NAME])).code === 0;
	if (carrier === "docker") {
		// Stopped by its own shutdown, so what it holds is on the volume before anything else starts on that.
		if ((await run("docker", ["stop", "-t", "20", NAME])).code !== 0) return { state: "partial", reason: "process-failed", effects: ["write-env"] };
		if ((await run("docker", ["rm", NAME])).code !== 0) return { state: "partial", reason: "process-failed", effects: ["write-env"] };
	}
	if (await start(wanted)) return { state: "applied", reason: "ready", effects: ["write-env", "restart-valkey"] };
	const back = (await gone()) && (await start(address));
	const undo = planEnvChange({ op: address === null ? "env-unset" : "env-set", key: VALKEY_LISTEN_KEY, value: address ?? undefined, dir, fs, uid, platform, processEnv: ctx.env, origin: "valkey-listen" });
	const unwritten = !undo.refusal && ["applied", "unchanged"].includes(writeEnvChange(undo, { dir, fs, uid, platform }).state);
	return { state: back && unwritten ? "refused" : "partial", reason: "valkey-not-back", effects: back && unwritten ? [] : ["restart-valkey"] };
}
