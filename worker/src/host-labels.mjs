/**
 * What a person says about a machine, and what the machine says of itself (issue #1321, `INT-HOST-REGISTRY-CONTRACT`,
 * `INT-CONFIG-OVERLAY-CONTRACT`): its labels, its one-line description, and its processor architecture.
 *
 *   hostLabels        up to eight labels, which `run.requires` on a trigger asks for (`capabilities.mjs` places by them)
 *   hostDescription   one line, for a person looking at the machine and for nothing else
 *   `arch:arm64`      or `arch:amd64`: the default venue's runtime names it, and nobody writes it
 *
 * The first two live in the host's own settings.json, written by its own worker when a person asks (`overlay-set`), and
 * are `OPERATOR_ONLY_KEYS`: no tool a model calls sets or reads them. A label decides where a job that can spend and
 * push runs, and a description is a person's free text.
 *
 * THE DESCRIPTION IS THE ONE OPERATOR TEXT IN THE REGISTRY, whose content rule is names, integers and digests. It is let
 * in because a machine's name alone does not say which box it is, and it is held to one short line that no reader may
 * take further than a person's page: not into a prompt, a job, a tool's answer or an agent session's page.
 *
 * Two leaves and no filesystem, for `host-registry.mjs`' reason: that module imports this one.
 */
import { ARCH_LABELS, MACHINE_LABEL, MACHINE_LABELS_MAX } from "./capabilities.mjs";

/** The two overlay keys a person sets on a machine, beside the settings a tool may set (`KNOWN_KEYS`). */
export const HOST_PERSON_KEYS = Object.freeze(["hostLabels", "hostDescription"]);
/** The longest description, in characters as a person counts them (code points). */
export const HOST_DESCRIPTION_MAX = 80;
/** The longest text either key is typed as: eight full labels with their separators, or 80 characters of two units each. */
export const HOST_PERSON_TEXT_MAX = 288;

/** Why `value` is not a list of labels a person may give a machine, or null. Names the rule, never the value. */
export function hostLabelsProblem(value) {
	if (!Array.isArray(value) || value.length === 0) return "hostLabels must be a list of 1 to 8 labels (unset it for none)";
	if (value.length > MACHINE_LABELS_MAX) return `hostLabels takes at most ${MACHINE_LABELS_MAX} labels`;
	for (const label of value) {
		if (typeof label === "string" && label.toLowerCase().startsWith("arch:")) return "hostLabels never takes an arch: label: a machine's container runtime says its architecture";
		if (typeof label !== "string" || !MACHINE_LABEL.test(label)) return "each of hostLabels is lower-case letters, digits, dot, dash and underscore, at most 32 characters, starting with a letter or digit";
	}
	if (new Set(value).size !== value.length) return "hostLabels names a label twice";
	return null;
}

/** The labels a person typed, comma or space separated, as the list the settings file keeps; unjudged (`hostLabelsProblem`). */
export function labelsFromText(text) {
	return String(text ?? "").split(/[\s,]+/).filter(Boolean);
}

/**
 * Why `value` is not a description, or null: one line of 1 to 80 characters with no space around it, and no control or
 * format character (`\p{C}`, the bidirectional overrides among them, which reorder the text beside them) nor a line or
 * paragraph separator. Nothing the registry would drop as path-shaped either (`makeHostRegistry`'s write): refused where
 * it is typed, a person learns of it; dropped at the beat, the page would show an old line and no reason.
 */
export function hostDescriptionProblem(value) {
	if (typeof value !== "string" || value === "" || value.trim() !== value) return "hostDescription must be one line of text with no space around it (unset it for none)";
	if ([...value].length > HOST_DESCRIPTION_MAX) return `hostDescription is at most ${HOST_DESCRIPTION_MAX} characters`;
	if (/[\p{C}\p{Zl}\p{Zp}]/u.test(value)) return "hostDescription is one line of plain text: no control, format or line-break character";
	if (/^\/|\\|^[A-Za-z]:\//.test(value)) return "hostDescription must not hold a backslash or start like a path";
	return null;
}

/** A row's description read back: the text, or null for none, a worker before the field, or anything the rule refuses. */
export function parseHostDescription(raw) {
	return hostDescriptionProblem(raw) === null ? raw : null;
}

/** The `arch:` label of an architecture word (`archOf`, daemon-facts.mjs), or null. */
export function archLabelOf(arch) {
	const label = `arch:${arch}`;
	return typeof arch === "string" && ARCH_LABELS.includes(label) ? label : null;
}

/** How long an architecture that was read is kept, and how long after a read that gave none another is asked. */
export const HOST_ARCH_KEEP_MS = 10 * 60_000;
export const HOST_ARCH_RETRY_MS = 60_000;

/**
 * This host's architecture, from its default venue's runtime. `read()` answers `arm64`, `amd64` or null (it may throw,
 * which is null too). `current()` is what is known now and never waits: it is read on every beat, and starts a read
 * where the last is old enough. `resolve()` waits for one where none is known, for the pickup check of a job that
 * requires an `arch:` label, so a job is never refused for a fact nobody asked for yet.
 *
 * `asked` says the caller has just read it itself (the worker's boot does), so the first beat does not ask again at once.
 *
 * A read that gives nothing keeps the last answer: a daemon restarting did not change its processor.
 */
export function makeHostArch({ read, now = Date.now, keepMs = HOST_ARCH_KEEP_MS, retryMs = HOST_ARCH_RETRY_MS, seed = null, asked = seed !== null } = {}) {
	let arch = archLabelOf(seed) === null ? null : seed;
	let askedAt = asked ? now() : -Infinity;
	let inFlight = null;
	const ask = () => {
		inFlight ??= (async () => {
			askedAt = now();
			try {
				const got = await read();
				if (archLabelOf(got) !== null) arch = got;
			} catch {
				// no answer: the last one stands
			} finally {
				inFlight = null;
			}
			return arch;
		})();
		return inFlight;
	};
	return {
		current() {
			if (now() - askedAt >= (arch === null ? retryMs : keepMs)) void ask();
			return arch;
		},
		async resolve() {
			return arch ?? (await ask());
		},
	};
}

/** The labels a host holds: what a person gave it, and its architecture's where the runtime said one. */
export function heldLabels({ labels = [], arch = null } = {}) {
	const own = archLabelOf(arch);
	return [...(Array.isArray(labels) ? labels : []), ...(own === null ? [] : [own])];
}
