/** Closed proposal metadata. A generic successful doctor check never gains publishable prose. */
import { splitModelEntry, providerIdProblem } from "./model-ref.mjs";
import { MODEL_ROLE_RE } from "./model-roles.mjs";
import { isProjectId } from "./project-id.mjs";
/** The day a model retires (issue #1716), `YYYY-MM-DD` in UTC as its provider gave it: a real day, or nothing. */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
export const retireDayOf = (value) => { const at = typeof value === "string" ? Date.parse(value) : NaN; return Number.isFinite(at) && at >= 0 && at < Date.UTC(10_000, 0, 1) ? new Date(at).toISOString().slice(0, 10) : null; };
export const MODEL_PROPOSAL_KINDS = Object.freeze(["retirement", "newer-sibling", "cheaper-route", "catalog-checked", "unavailable"]);
export function modelProposalOf(value) {
	if (!value || typeof value !== "object" || Array.isArray(value) || !MODEL_PROPOSAL_KINDS.includes(value.kind)) return null;
	const out = { kind: value.kind };
	for (const key of ["model", "candidate"]) if (value[key] !== undefined) {
		if (!splitModelEntry(value[key])) return null;
		out[key] = value[key];
	}
	if (value.scope !== undefined) { if (!isProjectId(value.scope)) return null; out.scope = value.scope; }
	if (value.role !== undefined) { if (!MODEL_ROLE_RE.test(value.role) || ["inherit", "constructor", "prototype"].includes(value.role)) return null; out.role = value.role; }
	if (value.provider !== undefined) { if (providerIdProblem(value.provider) !== null) return null; out.provider = value.provider; }
	// A day that is none is left out and the proposal stays: without it a page says "retires", and names no day.
	if (out.kind === "retirement" && DAY_RE.test(value.retires ?? "") && retireDayOf(value.retires) === value.retires) out.retires = value.retires;
	if (["retirement", "newer-sibling"].includes(out.kind) && (!out.model || !out.scope || !out.role)) return null;
	if (["newer-sibling", "cheaper-route"].includes(out.kind) && !out.candidate) return null;
	if (out.kind === "cheaper-route" && !out.model) return null;
	if (out.kind === "catalog-checked" && !out.provider) return null;
	return out;
}
