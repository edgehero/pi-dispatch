/**
 * One model server or private device of this machine, declared, changed or taken away by a person (issue #1362, INT-HOST-REQUESTS
 * `endpoint-set`, REQ-EGRESS-ALLOWLIST). The file is this machine's own (`model-endpoints.json`, `private-endpoints.json`, or the one
 * the `.env` names), judged by the rules the worker loads it with, and by the rule across the two (`endpointsOverlap`).
 *
 * THE FILE FIRST, THEN THE RULES, THEN THE PROXY. The rules are made by `pi-dispatch egress render`, the command a person would run, so
 * there is one way they come about, with its own check that this proxy can hold them. Where it refuses, the file is put back as it was.
 * A proxy that does not take the reload keeps its old rules, and that is said (`partial`): what was taken away is then still open.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { MODEL_ENDPOINTS_VERSION, modelEndpointsPath, parseModelEndpoints, valkeyPortOf } from "./model-endpoints.mjs";
import { PRIVATE_ENDPOINTS_VERSION, endpointsOverlap, parsePrivateEndpoints, privateEndpointsPath } from "./private-endpoints.mjs";

const FILE_MAX = 256 * 1024;
const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason) => ({ state: "refused", reason });
/** A row as a plan says it. */
const shown = (e) => (e === undefined ? null : { host: e.host, port: e.port, slots: e.slots ?? null, keyless: e.keyless === true });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * `render()` makes the proxy's rules of the two files and answers whether it did; `reload()` has the proxies that run read them, and
 * answers `"done"`, `"none"` (no proxy runs, or jobs have no egress policy) or `"failed"`. `lock()` is the deployment's setup lock.
 */
export function makeEndpointSet({ host, dir, config = {}, fs = nodeFs, lock = () => ({ release() {} }), render, reload, random = randomBytes, log = () => {} }) {
	const valkeyPort = valkeyPortOf(config.valkeyUrl);
	const lists = {
		model: { at: () => modelEndpointsPath(config, dir), parse: parseModelEndpoints, version: MODEL_ENDPOINTS_VERSION },
		private: { at: () => privateEndpointsPath(config, dir), parse: parsePrivateEndpoints, version: PRIVATE_ENDPOINTS_VERSION },
	};
	/** One file as it is: its text (null where there is none and none has to be) and its rows. Throws where it is no plain file or does not load. */
	function read({ at, parse }) {
		const { path, explicit } = at();
		if (path === "") throw new Error("no path");
		let st = null;
		try { st = fs.lstatSync(path); } catch (error) { if (error?.code !== "ENOENT" || explicit) throw error; }
		if (st === null) return { path, text: null, rows: [] };
		if (!st.isFile() || st.nlink !== 1 || st.size > FILE_MAX) throw new Error("not a plain file");
		const text = fs.readFileSync(path, "utf8");
		return { path, text, rows: parse(text, path, { valkeyPort }) };
	}
	function put(path, text) {
		if (text === null) { fs.unlinkSync(path); return; }
		const mode = (() => { try { return fs.statSync(path).mode & 0o777; } catch { return 0o644; } })();
		const tmp = `${path}.${random(6).toString("hex")}.tmp`;
		try {
			fs.writeFileSync(tmp, text, { mode, flag: "wx" });
			fs.renameSync(tmp, path);
		} catch (error) {
			try { fs.unlinkSync(tmp); } catch { /* never made */ }
			throw error;
		}
	}
	function planned({ list, id, endpoint }) {
		let files;
		try {
			if (!fs.lstatSync(dirname(lists[list].at().path)).isDirectory()) return refused("endpoints-unread");
			files = { model: read(lists.model), private: read(lists.private) };
		} catch {
			return refused("endpoints-unread");
		}
		// `egress render` writes over the rules file that `pi-dispatch init` made, and makes none: without one it would fail after the write.
		if (!fs.existsSync(join(dir, "model-endpoints.conf"))) return refused("endpoint-no-rules");
		const file = files[list];
		const had = file.rows.find((e) => e.id === id);
		if (endpoint === null && had === undefined) return { state: "unchanged", reason: "ready" };
		const row = endpoint === null ? null : { id, host: endpoint.host, port: endpoint.port, ...(endpoint.slots === null ? {} : { slots: endpoint.slots }), ...(list === "model" && endpoint.keyless ? { keyless: true } : {}) };
		const kept = file.text === null ? { version: lists[list].version, endpoints: [] } : JSON.parse(file.text);
		const at = kept.endpoints.findIndex((e) => e.id === id);
		const next = kept.endpoints.filter((e) => e.id !== id);
		if (row !== null) next.splice(at < 0 ? next.length : at, 0, row);
		const text = `${JSON.stringify({ ...kept, endpoints: next }, null, 2)}\n`;
		// By itself first, so a wrong address and one that is there already are told apart.
		if (row !== null) try { lists[list].parse(JSON.stringify({ version: lists[list].version, endpoints: [row] }), file.path, { valkeyPort }); } catch { return refused("endpoint-invalid"); }
		let rows;
		try { rows = lists[list].parse(text, file.path, { valkeyPort }); } catch { return refused("endpoint-taken"); }
		const other = list === "model" ? [rows, files.private.rows] : [files.model.rows, rows];
		if (row !== null && endpointsOverlap(...other).length > 0) return refused("endpoint-taken");
		const before = shown(had), after = row === null ? null : shown(rows.find((e) => e.id === id));
		if (same(before, after)) return { state: "unchanged", reason: "ready" };
		return { path: file.path, was: file.text, text, plan: { list, id, before, after }, digest: hash({ op: "endpoint-set", host, dir, list, model: files.model.text, private: files.private.text, next: text }) };
	}
	return {
		async plan(input) { const got = planned(input); return got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan }; },
		async apply(input, expected) {
			const held = lock();
			if (held?.refusal) return refused(held.refusal);
			let got;
			try {
				got = planned(input);
				if (got.state) return got;
				if (got.digest !== expected) return refused("plan-stale");
				try { put(got.path, got.text); } catch { return refused("process-failed"); }
				if (!(await render())) {
					// The file it had, and the rules made of it: a render that got half way may have written one of the two.
					let back = true;
					try { put(got.path, got.was); back = await render(); } catch { back = false; }
					log("endpoint_put_back", { list: input.list, id: input.id, back });
					return back ? refused("endpoint-not-rendered") : { state: "partial", reason: "endpoint-not-rendered", effects: ["write-endpoints"], plan: got.plan };
				}
			} finally {
				held?.release?.();
			}
			const read = await reload();
			log("endpoint_set", { list: input.list, id: input.id, gone: got.plan.after === null, proxy: read });
			const effects = ["write-endpoints"];
			if (read === "failed") return { state: "partial", reason: "egress-reload-failed", effects, plan: got.plan };
			if (read === "done") effects.push("reload-egress");
			return { state: "applied", reason: "ready", effects, plan: got.plan };
		},
	};
}
