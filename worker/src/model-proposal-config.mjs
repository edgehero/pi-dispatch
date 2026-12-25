/**
 * What `model-proposals.json` may say (issue #717), the one rule doctor reads it by and the console writes it by (issue #1361). PURE.
 */
import { splitModelEntry } from "./model-ref.mjs";

export const MODEL_PROPOSALS_FILE = "model-proposals.json";
/** The providers whose own models API says when a model retires. */
export const LIFECYCLE_PROVIDERS = Object.freeze(["anthropic", "openai"]);
/** How many days before a retirement doctor warns where the file says none (`roleProposalChecks`). */
export const DEFAULT_NOTICE_DAYS = 90;

export function parseProposalConfig(text) {
	const value = JSON.parse(text);
	if (!value || value.version !== 1 || Object.keys(value).some((key) => !["version", "lifecycleProviders", "proxyUrl", "noticeDays", "replacements", "routes"].includes(key))) throw new Error("invalid proposal configuration");
	const providers = value.lifecycleProviders ?? [];
	if (!Array.isArray(providers) || providers.length > 2 || new Set(providers).size !== providers.length || providers.some((p) => !LIFECYCLE_PROVIDERS.includes(p))) throw new Error("unsupported lifecycle provider");
	if (value.noticeDays !== undefined && (!Number.isInteger(value.noticeDays) || value.noticeDays < 1 || value.noticeDays > 365)) throw new Error("invalid notice window");
	if (providers.length) {
		const proxy = new URL(value.proxyUrl);
		if (!["http:", "https:"].includes(proxy.protocol) || proxy.username || proxy.password || proxy.pathname !== "/" || proxy.search || proxy.hash) throw new Error("invalid lifecycle egress proxy");
	}
	const ref = (v) => splitModelEntry(v) !== null;
	if (value.replacements !== undefined && (!value.replacements || typeof value.replacements !== "object" || Array.isArray(value.replacements) || Object.entries(value.replacements).some(([a, b]) => !ref(a) || !ref(b)))) throw new Error("invalid replacements");
	if (value.routes !== undefined && (!Array.isArray(value.routes) || value.routes.length > 100 || value.routes.some((r) => !r || Object.keys(r).some((k) => !["model", "alternative"].includes(k)) || !ref(r.model) || !ref(r.alternative)))) throw new Error("invalid declared equivalent routes");
	return { ...value, lifecycleProviders: providers };
}
