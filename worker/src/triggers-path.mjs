/**
 * Where the deployment's triggers file is, by doctor's rule: a leaf, so `pi-dispatch triggers check`'s judge
 * (`triggers-cli.mjs`) and the console's whole-file check (issue #1359) find it without loading doctor, whose graph
 * reaches the model providers' SDKs. doctor.mjs re-exports it, so every caller that asked doctor for it still does.
 */
import { isAbsolute, join, resolve } from "node:path";

/**
 * The triggers file the worker reads, and the path a parse failure names. Unset is `./triggers.json` in the deployment
 * folder (the receiver's default). A RELATIVE PI_TRIGGERS_FILE resolves against doctor's `cwd`, the deployment folder,
 * exactly as the worker's own read does (issue #471): `loadSchedules` hands the value to `readFileSync` as written, so
 * it lands under the process's working directory, which is the service's `WorkingDirectory=`, the deployment folder.
 * Doctor resolved it against its own process's directory instead, so a `cwd` seam aimed elsewhere judged another file.
 * An empty value stays empty: the worker refuses to boot on it (no such file), and doctor then finds no file either.
 */
export function triggersPath(env, cwd) {
	const raw = env.PI_TRIGGERS_FILE;
	if (raw === undefined) return join(cwd, "triggers.json");
	return raw === "" || isAbsolute(raw) ? raw : resolve(cwd, raw);
}
