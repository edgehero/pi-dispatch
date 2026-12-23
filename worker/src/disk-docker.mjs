/**
 * What this machine's Docker says of its own disk and images (issue #1422), and the two removals the disk cleaning makes.
 * Every call is bounded, and every answer that is not a clear one is `null`: "not read", never full, empty or unused.
 *
 * DOCKER'S OWN DISK is not this process's: with Docker Desktop, OrbStack or Colima it is a VM's. The one place every engine
 * shows it is a container's root filesystem, whose `df` answers for the disk the image layers are on (measured on both
 * image stores: 614400 KiB total and 610 MB free inside and out). So the free space is read by a small container of the job
 * image, with no network, no mount, no capability and no pull; about 0.2 s. A daemon with no room left cannot start it and
 * says so ("no space left on device", measured), which is an answer: nothing is free.
 *
 * REMOVAL IS NEVER FORCED. Measured on both stores: by its id, an image with two names or one a container uses, stopped
 * included, is refused; by a name, only that name goes while there is another, and the last one is refused where a container
 * uses the image. Those refusals are the last guard, after the plan's own.
 */
import { spawn as nodeSpawn } from "node:child_process";
import { HELPER_LABEL_KEY } from "./cpu-reserve.mjs";
import { FAMILY_LABEL, IMAGE_ID_RE, RELEASE_LABEL, recordPulled } from "./image-record.mjs";
import { normalizeImageId } from "./image-preflight.mjs";

export const DISK_READ_TIMEOUT_MS = 15_000;
export const DISK_USAGE_TIMEOUT_MS = 60_000;
export const IMAGE_REMOVE_TIMEOUT_MS = 120_000;
export const CACHE_PRUNE_TIMEOUT_MS = 300_000;
const OUTPUT_MAX = 8 * 1024 * 1024;
const ID_ARGS_MAX = 500;
const NO_SPACE = /no space left on device/i;

/** One bounded run of the CLI: `{ code, stdout, stderr, ended }`, `ended` `close`, `timeout`, `error` or `overflow`. */
export function makeDockerExec({ spawn = nodeSpawn, bin = "docker", env = undefined } = {}) {
	return (args, { timeoutMs = DISK_READ_TIMEOUT_MS } = {}) => new Promise((resolve) => {
		let child;
		try {
			child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], ...(env === undefined ? {} : { env }) });
		} catch {
			return resolve({ code: null, stdout: "", stderr: "", ended: "error" });
		}
		let stdout = "", stderr = "", done = false;
		const finish = (code, ended) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			resolve({ code, stdout, stderr, ended });
		};
		const kill = (why) => { try { child.kill("SIGKILL"); } catch { /* it is gone */ } finish(null, why); };
		const timer = setTimeout(() => kill("timeout"), timeoutMs);
		child.stdout?.setEncoding?.("utf8");
		child.stderr?.setEncoding?.("utf8");
		child.stdout?.on("data", (d) => { stdout += d; if (stdout.length > OUTPUT_MAX) kill("overflow"); });
		child.stderr?.on("data", (d) => { if (stderr.length < 65_536) stderr += d; });
		child.on("error", () => finish(null, "error"));
		child.on("close", (code) => finish(code, "close"));
	});
}

/** `1.05MB` as bytes, in the decimal units Docker writes; null for anything else. */
export function sizeBytes(text) {
	const m = /^(\d+(?:\.\d+)?)\s*([kMGT]?)B$/.exec(typeof text === "string" ? text.trim() : "");
	return m ? Math.round(Number(m[1]) * { "": 1, k: 1e3, M: 1e6, G: 1e9, T: 1e12 }[m[2]]) : null;
}

/** Whether every line a listing complained with is about a thing that is no longer there: it went between two calls. */
const onlyVanished = (stderr) => stderr.split("\n").map((l) => l.trim()).filter((l) => l !== "" && l !== "[]").every((l) => /No such (image|container|object)/i.test(l));
const lines = (text) => text.split("\n").filter((l) => l.trim() !== "");
const jsonLines = (text) => lines(text).map((l) => JSON.parse(l));

export function makeDiskDocker({ exec = makeDockerExec(), image, helperName = `pi-dispatch-disk-${process.pid}`, now = () => Date.now() }) {
	let helperLeft = false;
	const inspectMany = async (kind, ids, format) => {
		const rows = [];
		for (let i = 0; i < ids.length; i += ID_ARGS_MAX) {
			const got = await exec([kind, "inspect", "--format", format, ...ids.slice(i, i + ID_ARGS_MAX)], { timeoutMs: DISK_USAGE_TIMEOUT_MS });
			if (got.ended !== "close" || (got.code !== 0 && !onlyVanished(got.stderr))) return null;
			try { rows.push(...jsonLines(got.stdout.replace(/^\[\]$/gm, ""))); } catch { return null; }
		}
		return rows;
	};
	return {
		/** Whether the daemon answers at all. */
		async answers() {
			const got = await exec(["version", "--format", "{{.Server.Version}}"], { timeoutMs: DISK_READ_TIMEOUT_MS });
			return got.ended === "close" && got.code === 0 && got.stdout.trim() !== "";
		},
		/** `{ totalBytes, availableBytes }` of the disk Docker writes to, `{ full: true }` where it has no room to say, or null. */
		async free() {
			if (helperLeft) helperLeft = (await exec(["rm", "-f", helperName])).ended !== "close";
			const got = await exec(["run", "--rm", "--pull=never", "--name", helperName, "--label", `${HELPER_LABEL_KEY}=disk`, "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "65534:65534", "--memory", "64m", "--pids-limit", "32", "--entrypoint", "df", image, "-kP", "/"]);
			if (got.ended !== "close" || got.code !== 0) helperLeft = true;
			if (got.ended === "close" && got.code !== 0) return NO_SPACE.test(got.stderr) ? { full: true } : null;
			const m = /^\S+\s+(\d+)\s+\d+\s+(-?\d+)\s+\d+%\s+\/\s*$/m.exec(got.stdout);
			if (got.ended !== "close" || !m || Number(m[1]) <= 0) return null;
			return { totalBytes: Number(m[1]) * 1024, availableBytes: Math.max(0, Number(m[2])) * 1024 };
		},
		/**
		 * What Docker's own data takes: `{ images, imagesUsed, containers, volumes, cache, cacheOld, valkey }`, bytes, or null.
		 * `cacheOld` is the build cache not used for `keepHours`, `valkey` the volume the deployment's own Valkey is on.
		 */
		async usage({ keepHours, valkeyVolume }) {
			const got = await exec(["system", "df", "-v", "--format", "{{json .}}"], { timeoutMs: DISK_USAGE_TIMEOUT_MS });
			if (got.ended !== "close" || got.code !== 0) return null;
			let v;
			try { v = JSON.parse(got.stdout); } catch { return null; }
			const list = (rows) => (Array.isArray(rows) ? rows : []);
			const sum = (rows, size) => rows.reduce((n, r) => n + (sizeBytes(size(r)) ?? 0), 0);
			// One row a name: an image with two is counted once.
			const images = [...new Map(list(v.Images).map((r) => [r.ID, r])).values()];
			const unique = Object.create(null);
			for (const r of images) unique[normalizeImageId(r.ID)] = sizeBytes(r.UniqueSize) ?? 0;
			const cache = list(v.BuildCache);
			const old = now() - keepHours * 3_600_000;
			const lastUsed = (r) => Date.parse(String(r.LastUsedAt ?? "").replace(/^(\S+) (\S+) (\S+).*$/, "$1T$2$3"));
			return {
				// What the images hold together: their own layers, and the shared ones once each, which Docker does not say; the
				// largest shared part is the least it can be.
				images: sum(images, (r) => r.UniqueSize) + Math.max(0, ...images.map((r) => sizeBytes(r.SharedSize) ?? 0)),
				unique,
				containers: sum(list(v.Containers), (r) => String(r.Size ?? "").split(" ")[0]),
				volumes: sum(list(v.Volumes), (r) => r.Size),
				valkey: sizeBytes(list(v.Volumes).find((r) => r.Name === valkeyVolume)?.Size),
				cache: sum(cache, (r) => r.Size),
				cacheOld: sum(cache.filter((r) => String(r.InUse) !== "true" && lastUsed(r) < old), (r) => r.Size),
			};
		},
		/** Every image with its names, digests, making time and own labels, or null where the listing is not whole. */
		async images() {
			const ls = await exec(["image", "ls", "-q", "--no-trunc"], { timeoutMs: DISK_USAGE_TIMEOUT_MS });
			if (ls.ended !== "close" || ls.code !== 0) return null;
			const ids = [...new Set(lines(ls.stdout).map((l) => l.trim()))];
			const rows = await inspectMany("image", ids, '{"id":{{json .Id}},"tags":{{json .RepoTags}},"created":{{json .Created}},"size":{{json .Size}},"config":{{json .Config}}}');
			if (rows === null) return null;
			const out = [];
			for (const r of rows) {
				const id = normalizeImageId(r.id);
				if (!IMAGE_ID_RE.test(id ?? "")) return null;
				const labels = r.config?.Labels ?? {};
				out.push({ id, tags: (Array.isArray(r.tags) ? r.tags : []).filter((t) => typeof t === "string" && t !== "<none>:<none>"), created: Date.parse(r.created) || 0, size: Number.isSafeInteger(r.size) ? r.size : 0, family: labels[FAMILY_LABEL] ?? null, release: labels[RELEASE_LABEL] ?? null });
			}
			return out;
		},
		/** The ids of the images any container uses, stopped ones included, or null. */
		async usedImages() {
			const ls = await exec(["ps", "-aq", "--no-trunc"], { timeoutMs: DISK_USAGE_TIMEOUT_MS });
			if (ls.ended !== "close" || ls.code !== 0) return null;
			const ids = lines(ls.stdout).map((l) => l.trim());
			const rows = ids.length === 0 ? [] : await inspectMany("container", ids, '{"image":{{json .Image}}}');
			return rows === null ? null : new Set(rows.map((r) => normalizeImageId(r.image)));
		},
		/** The id a name stands for now: a string, `{ absent: true }`, or null where the daemon did not say. */
		async resolve(ref) {
			const got = await exec(["image", "inspect", "--format", "{{.Id}}", ref]);
			if (got.ended !== "close") return null;
			if (got.code !== 0) return /No such (image|object)/i.test(got.stderr) ? { absent: true } : null;
			const id = normalizeImageId(got.stdout.trim());
			return IMAGE_ID_RE.test(id) ? id : null;
		},
		/** One image's id and labels by name, for a pull's record; null where it is not read. */
		async inspect(ref) {
			const got = await exec(["image", "inspect", "--format", '{"id":{{json .Id}},"config":{{json .Config}}}', ref]);
			if (got.ended !== "close" || got.code !== 0) return null;
			try { const v = JSON.parse(got.stdout); return { id: normalizeImageId(v.id), labels: v.config?.Labels ?? {} }; } catch { return null; }
		},
		/**
		 * Remove one image without force, by its id, or name by name where it has several: `removed`, `gone`, `refused`
		 * (Docker keeps it), `full` (no room to write the change) or `unread`. Right before each name goes it must still be
		 * this image's, so a name that moved meanwhile stays.
		 */
		async remove({ id, tags }) {
			const names = tags.length > 1 ? tags : [id];
			let did = false;
			for (const name of names) {
				if (name !== id) {
					const at = await this.resolve(name);
					if (at === null) return "unread";
					if (at !== id) { if (typeof at === "string") return "refused"; continue; }
				}
				const got = await exec(["image", "rm", name], { timeoutMs: IMAGE_REMOVE_TIMEOUT_MS });
				if (got.ended !== "close") return "unread";
				if (got.code !== 0) {
					if (/No such image/i.test(got.stderr)) continue;
					return NO_SPACE.test(got.stderr) ? "full" : /conflict|cannot be forced|must be forced/i.test(got.stderr) ? "refused" : "unread";
				}
				did = true;
			}
			return did ? "removed" : "gone";
		},
		/** Remove the build cache not used for `keepHours`: `{ freedBytes }`, or null where it did not say. */
		async pruneCache(keepHours) {
			const got = await exec(["builder", "prune", "--all", "--force", "--filter", `until=${keepHours}h`], { timeoutMs: CACHE_PRUNE_TIMEOUT_MS });
			if (got.ended !== "close" || got.code !== 0) return null;
			const m = /Total(?: reclaimed space)?:\s*(\S+)\s*$/m.exec(got.stdout);
			return { freedBytes: m ? sizeBytes(m[1]) ?? 0 : 0 };
		},
	};
}

/** Right after this process's own `docker pull` of `ref`: its id joins the deployment's image list (`image-record.mjs`). Never throws. */
export const recordPull = ({ spawn, dir, ref, fs }) => recordPulled({ dir, ref, ...(fs ? { fs } : {}), inspect: makeDiskDocker({ exec: makeDockerExec({ spawn }) }).inspect }).catch(() => ({ ok: false, reason: "not-read" }));

/** The exits of a container that a signal ended: SIGKILL, SIGTERM. */
export const CUT_SHORT_EXITS = Object.freeze([137, 143]);
/**
 * Whether a job's container that began at `since` was cut short, `(name, venue, since)`: true, false (it ended by itself, or
 * nothing says how it ended) or null (the runtime does not say now). One that still runs is removed, which cuts it short.
 *
 * Measured with `kill -9` of dockerd 27.5.1: the client exits 125 whatever the container does. One that still ran when the
 * daemon came back was killed by it and removed, and the daemon's events say `die 137`; one that had ended meanwhile was
 * removed with no `die` at all, and one that ended by itself as the daemon came back says `die 0`. Podman, which has no
 * daemon to lose it by, answers for a container that is still there alone.
 */
export function makeCutShort({ execOf, containerGone, now = () => Date.now() }) {
	const ended = (got) => (got.ended === "close" && got.code === 0 ? got.stdout : null);
	const byExit = (text) => CUT_SHORT_EXITS.includes(Number(text.trim().split("\n").pop() || NaN));
	return async (name, venue, since) => {
		const exec = execOf(venue);
		const listed = ended(await exec(["ps", "-a", "--filter", `name=${name}`, "--format", "{{.Names}}\t{{.State}}"]));
		if (listed === null) return null;
		const state = lines(listed).map((l) => l.trim().split("\t")).find(([n]) => n === name)?.[1]?.toLowerCase();
		if (state === "exited" || state === "dead" || state === "stopped") {
			const code = ended(await exec(["inspect", "--format", "{{.State.ExitCode}}", name]));
			return code === null ? null : byExit(code);
		}
		if (state !== undefined && (await containerGone(name, venue, { force: true })) !== true) return null;
		if (state === "created") return true;
		if (venue !== "local") return state !== undefined;
		const died = ended(await exec(["events", "--since", String(Math.floor(since / 1000)), "--until", (now() / 1000).toFixed(3), "--filter", `container=${name}`, "--filter", "event=die", "--format", "{{.Actor.Attributes.exitCode}}"]));
		// One that ran until this very removal is cut short unless its own end came first.
		return died === null ? null : died.trim() === "" ? state !== undefined : byExit(died);
	};
}
