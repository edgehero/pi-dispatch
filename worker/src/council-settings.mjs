/**
 * A project's council settings (issue #1240, `INT-PROJECTS-FILE-CONTRACT`, `REQ-PROJECT-COUNCIL`): who votes on a request
 * before it reaches a person, what it may cost, and what it may decide. One `council` block in the project's entry of
 * projects.json; a project without one, or with `mode: "off"`, has no council and every request goes to a person.
 *
 * THE FLOOR IS CODE. No value here reaches it: `security` and `money` are no mandate classes and are refused by name, and
 * the count (council-count.mjs) judges the floor without reading the mandate at all, so a settings object made by hand
 * moves nothing either.
 *
 * Every field a person leaves out takes the narrower reading: no mandate is an empty one, no decision model is no class,
 * and both send every request to a person. The free text (`looksFor`, `notes`) is the person's own and never echoed in a
 * refusal, as a project's name and goals are not.
 */
import { configError } from "./config.mjs";
import { fingerprintWhole } from "./fingerprint.mjs";
import { formatMicros, parseUsdMicros } from "./money.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { holdsTokenShape } from "./redact-secrets.mjs";
import { outOfSight } from "./unseen.mjs";

/**
 * The words a council's settings may hold, each with the version of projects.json that brought it
 * (`DES-STORE-VERSION-WHEN-NEEDED`, the value rule): the modes this build runs, the request classes a mandate may name, each a class
 * the decision model answers with (`ANSWER_CLASSIFICATIONS`) but `roadmap`, which a request is by what it is (a project's roadmap
 * asks it, council-roadmap.mjs) and no model has to say, and the gates it may name, today the one pi-dispatch itself
 * enforces, and only up to the cap its trigger declares. An older build refuses a word it does not know and with it the whole
 * file, so a release that adds one gives it that release's version here, and a file holding it is written at that version and
 * refused below it. `decide` (issue #1241) is the one mode a file alone does not turn on: without the switch a person presses it is
 * `shadow` (`council-decide.mjs`).
 */
export const COUNCIL_MODE_VERSIONS = Object.freeze({ off: 4, advise: 4, shadow: 4, decide: 5 });
export const COUNCIL_MANDATE_CLASS_VERSIONS = Object.freeze({ convention: 4, "how-to": 4, decided: 4, scope: 4, product: 4, roadmap: 4 });
export const COUNCIL_MANDATE_GATE_VERSIONS = Object.freeze({ "budget-raise": 4 });
export const COUNCIL_MODES = Object.freeze(Object.keys(COUNCIL_MODE_VERSIONS));
export const COUNCIL_MANDATE_CLASSES = Object.freeze(Object.keys(COUNCIL_MANDATE_CLASS_VERSIONS));
export const COUNCIL_MANDATE_GATES = Object.freeze(Object.keys(COUNCIL_MANDATE_GATE_VERSIONS));
/** The version of projects.json one council's words need, by the tables above. */
export function councilVersionFor(c, { modes = COUNCIL_MODE_VERSIONS, classes = COUNCIL_MANDATE_CLASS_VERSIONS, gates = COUNCIL_MANDATE_GATE_VERSIONS } = {}) {
	const of = (table, word) => (Object.hasOwn(table, word ?? "") ? table[word] : 1);
	const listed = (v) => (Array.isArray(v) ? v : []);
	return Math.max(1, of(modes, c?.mode), ...listed(c?.mandate?.classes).map((word) => of(classes, word)), ...listed(c?.mandate?.gates).map((word) => of(gates, word)));
}
/** The classes no council decides, whatever a mandate says: refused here by name, and judged by the count on its own. */
export const COUNCIL_FLOOR_CLASSES = Object.freeze(["security", "money"]);

export const COUNCIL_MEMBERS_MIN = 2;
export const COUNCIL_MEMBERS_MAX = 5;
export const COUNCIL_LOOKS_FOR_MAX = 200;
export const COUNCIL_NOTES_MAX = 2000;
export const COUNCIL_MINUTES_MAX = 30;
export const COUNCIL_DEFAULTS = Object.freeze({ rounds: 2, maxCostUsd: "0.30", dayUsd: "3.00", maxMinutes: 5 });

/** A member's role: a lowercase word or two ("risk", "cost"), shown to every reader, so it holds no free text. */
export const COUNCIL_ROLE_RE = /^[a-z](?:[a-z0-9 -]{0,22}[a-z0-9])?$/;
/** Every field of a project's `council`; any other refuses the file. */
export const COUNCIL_FIELDS = Object.freeze(["mode", "members", "rounds", "maxCostUsd", "dayUsd", "maxMinutes", "mandate", "notes", "decisionModel"]);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** Text a person wrote: new lines allowed, no other control character, not blank. */
const prose = (v, max) => typeof v === "string" && v.trim() !== "" && v.length <= max && !/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/.test(v) && v.isWellFormed();

/**
 * Parse one project's `council` block, or throw a `configError` naming where it sits. Any key it does not know refuses the
 * file, where the project entry around it drops one: a dropped bound here is a wider council.
 */
export function parseCouncilSettings(raw, at, path) {
	const refuse = (message) => {
		throw configError(`${at}: ${message}: ${path}`);
	};
	if (!plain(raw)) refuse("must be an object");
	for (const key of Object.keys(raw)) if (!COUNCIL_FIELDS.includes(key)) refuse(`unknown key ${JSON.stringify(key).slice(0, 40)} (a council takes ${COUNCIL_FIELDS.join(", ")})`);
	if (!COUNCIL_MODES.includes(raw.mode)) refuse(`mode must be one of ${COUNCIL_MODES.join(", ")}`);
	const members = raw.members === undefined && raw.mode === "off" ? [] : parseMembers(raw.members, refuse);
	const whole = (key, lo, hi) => {
		if (raw[key] === undefined) return COUNCIL_DEFAULTS[key];
		if (!Number.isSafeInteger(raw[key]) || raw[key] < lo || raw[key] > hi) refuse(`${key} must be a whole number from ${lo} to ${hi}`);
		return raw[key];
	};
	const usd = (key) => {
		try {
			return parseUsdMicros(raw[key] ?? COUNCIL_DEFAULTS[key], key);
		} catch (error) {
			return refuse(error.message);
		}
	};
	const [capMicros, dayMicros] = [usd("maxCostUsd"), usd("dayUsd")];
	if (capMicros > dayMicros) refuse("maxCostUsd is above dayUsd, so no council could ever start");
	if (raw.notes !== undefined && raw.notes !== null && !prose(raw.notes, COUNCIL_NOTES_MAX)) refuse(`notes, when given, must be 1 to ${COUNCIL_NOTES_MAX} characters with no control character but a new line`);
	// The fleet chat drafts the notes too, and the person's Confirm is what makes them theirs: so for the page, the chat and the file alike.
	const unseen = typeof raw.notes === "string" ? outOfSight(raw.notes) : null;
	if (unseen !== null) refuse(`notes hold ${unseen}`);
	if (raw.decisionModel !== undefined && splitModelEntry(raw.decisionModel) === null) refuse("decisionModel must be provider/model");
	return Object.freeze({
		mode: raw.mode,
		members: Object.freeze(members),
		rounds: whole("rounds", 1, 2),
		maxCostUsd: formatMicros(capMicros),
		dayUsd: formatMicros(dayMicros),
		maxMinutes: whole("maxMinutes", 1, COUNCIL_MINUTES_MAX),
		mandate: parseMandate(raw.mandate, refuse),
		notes: raw.notes ?? null,
		decisionModel: raw.decisionModel ?? null,
	});
}

function parseMembers(raw, refuse) {
	if (!Array.isArray(raw) || raw.length < COUNCIL_MEMBERS_MIN || raw.length > COUNCIL_MEMBERS_MAX) refuse(`members must be ${COUNCIL_MEMBERS_MIN} to ${COUNCIL_MEMBERS_MAX} members`);
	const roles = new Set();
	const models = [];
	return raw.map((member, index) => {
		const which = `member ${index + 1}`;
		if (!plain(member) || Object.keys(member).some((key) => !["role", "model", "looksFor"].includes(key))) refuse(`${which} must be an object of role, model and looksFor`);
		if (typeof member.role !== "string" || !COUNCIL_ROLE_RE.test(member.role)) refuse(`${which}'s role must be 1 to 24 lowercase letters, digits, spaces or dashes, starting with a letter`);
		if (roles.has(member.role)) refuse(`${which} repeats an earlier member's role`);
		roles.add(member.role);
		if (splitModelEntry(member.model) === null) refuse(`${which}'s model must be provider/model`);
		// Issue #1240 asks for members on different models: one model asked three times agrees with itself, and all of them
		// agreeing is what the count reads as proof. The model itself is compared, not the way to it (`sameCouncilModel`).
		if (models.some((model) => sameCouncilModel(model, member.model))) refuse(`${which} is on an earlier member's model; a council's members are on different models, since one model asked twice agrees with itself`);
		models.push(member.model);
		if (member.looksFor !== undefined && (!prose(member.looksFor, COUNCIL_LOOKS_FOR_MAX) || /\n/.test(member.looksFor))) refuse(`${which}'s looksFor, when given, must be one line of 1 to ${COUNCIL_LOOKS_FOR_MAX} characters`);
		const unseen = typeof member.looksFor === "string" ? outOfSight(member.looksFor) : null;
		if (unseen !== null) refuse(`${which}'s looksFor holds ${unseen}`);
		return Object.freeze({ role: member.role, model: member.model, looksFor: member.looksFor ?? null });
	});
}

/**
 * The model behind a `provider/model` entry, so that one model reached two ways reads as one: without its provider and any vendor
 * path (`openrouter/anthropic/claude-opus-5-5`), a region and vendor before it (Bedrock's `us.anthropic.`), a thinking level or a
 * router's variant after a `:`, a snapshot after an `@`, how it is served or set up (`-fast`, `-batch`, `-chat`, `-thinking`), a release date or `latest` at its
 * end, and with a dot in a version read as the dash (or the `p`, `glm-5p3`) another provider writes. Any other word after a `:` stays, since a local
 * model's size stands there (`llama3.1:8b` and `llama3.1:70b` are two models). Wrong only towards refusing: a provider that calls
 * another model `-fast` (`grok-4-fast`) has the two read as one, and its council needs a second model that is plainly another.
 * It knows names and no more: one model two providers call by two names (`deepseek-chat`, `deepseek-v3`) reads as two.
 */
const ROUTE_SUFFIX = /:(?:off|minimal|low|medium|high|xhigh|max|free|batch|tee|nitro|floor|online|extended|thinking|exacto|beta|latest|\d+)$/;
export function councilModelOf(entry) {
	const name = (splitModelEntry(entry)?.model ?? "").toLowerCase().replace(/^.*\//, "").replace(/^~/, "");
	const bare = name.replace(ROUTE_SUFFIX, "").replace(/@.*$/, "").replace(/^(?:[a-z]+\.)+/, "");
	return bare.replace(/(?:-(?:fast|batch|chat|thinking|latest|v1|\d{8}|\d{4}-\d{2}-\d{2}))+$/, "").replace(/(?<=\d)[.p](?=\d)/g, "-") || name;
}
/** A name that moves to whatever is newest (`claude-opus-latest`), which may be any version of it. With a version in it (`gpt-5.2-chat-latest`) it moves inside that one. */
const moves = (entry) => /-latest\b/i.test(entry) && !/\d/.test(councilModelOf(entry));
const unversioned = (entry) => councilModelOf(entry).split("-").filter((word) => !/^\d+$/.test(word)).sort().join("-");
/** Whether two entries may be answered by one model: the same one by `councilModelOf`, or a moving name beside a version of it. */
export const sameCouncilModel = (a, b) => councilModelOf(a) === councilModelOf(b) || ((moves(a) || moves(b)) && unversioned(a) === unversioned(b));

function parseMandate(raw, refuse) {
	if (raw === undefined) return Object.freeze({ classes: Object.freeze([]), gates: Object.freeze([]) });
	if (!plain(raw) || Object.keys(raw).some((key) => !["classes", "gates"].includes(key))) refuse("mandate must be an object of classes and gates");
	const list = (key, known) => {
		const value = raw[key] ?? [];
		if (!Array.isArray(value)) refuse(`mandate.${key} must be a list`);
		const floor = value.find((v) => COUNCIL_FLOOR_CLASSES.includes(v));
		if (floor !== undefined) refuse(`mandate.${key} names ${floor}, which no council decides: the floor is pi-dispatch's own and no file widens it`);
		if (value.some((v) => !known.includes(v)) || new Set(value).size !== value.length) refuse(`mandate.${key} must list each of ${known.join(", ")} at most once`);
		return Object.freeze([...value]);
	};
	return Object.freeze({ classes: list("classes", COUNCIL_MANDATE_CLASSES), gates: list("gates", COUNCIL_MANDATE_GATES) });
}

/**
 * Where a council's own words hold what looks like a key or a token: `notes`, or a member's `looksFor` by its role (issue #1242).
 * They go to every member's provider with each council, so no writer takes one (the project's page, the fleet chat), and one that
 * stands in the file is taken out of what the members are handed (`council-runtime.mjs`). Never a reason to refuse the file:
 * a worker that stopped over a note would stop every project's jobs.
 */
export function councilHeldWords(c) {
	return [...(holdsTokenShape(c?.notes) ? ["notes"] : []), ...(Array.isArray(c?.members) ? c.members : []).filter((m) => holdsTokenShape(m?.looksFor)).map((m) => `what ${m.role} looks for`)];
}

/** The settings as the file stores them: every set field and no null, so a writer that rebuilds an entry carries them whole. */
export function storedCouncil(c) {
	if (!plain(c)) return undefined;
	return {
		mode: c.mode,
		...(Array.isArray(c.members) && c.members.length > 0 && { members: c.members.map((m) => ({ role: m.role, model: m.model, ...(typeof m.looksFor === "string" && { looksFor: m.looksFor }) })) }),
		rounds: c.rounds,
		maxCostUsd: c.maxCostUsd,
		dayUsd: c.dayUsd,
		maxMinutes: c.maxMinutes,
		mandate: { classes: [...(c.mandate?.classes ?? [])], gates: [...(c.mandate?.gates ?? [])] },
		...(typeof c.notes === "string" && { notes: c.notes }),
		...(typeof c.decisionModel === "string" && { decisionModel: c.decisionModel }),
	};
}

/** Whether these settings run a council at all. */
export const councilOn = (c) => plain(c) && c.mode !== "off" && COUNCIL_MODES.includes(c.mode);

/**
 * The settings a council ran under, as one digest: every field, so any change while it waits or votes is seen
 * (`request-changed`), the notes among them, since the members read those.
 */
export const councilSettingsDigest = (c) => fingerprintWhole(storedCouncil(c));

/**
 * What a council is asked and what its answer has to meet, as a number: raised by a change of the rules its members vote by or of
 * what the count asks of them, so that a record made under other rules proves nothing about these.
 */
export const COUNCIL_RULES_VERSION = 2;
/**
 * Who judges, and what they know, as one digest (issue #1240): the members with their models and what each looks for, the rounds, the notes, the
 * decision model, the rules they vote by, and the project's repositories (`members` of the project, issue #1241): a repository it never
 * looked at is not what it was right about, and a project made anew under an old name is another one. Its caps and its mode are left out, since they change how often it runs and what its
 * answer is for, never who answers. A record keeps it, so how often a council agreed is counted for one council and never
 * across two (`councilShadowTally`).
 */
export function councilSetupDigest(c, repositories) {
	if (!Array.isArray(repositories)) throw new TypeError("a council is its project's: name its repositories");
	const { members, rounds, notes, decisionModel } = storedCouncil(c) ?? {};
	return fingerprintWhole({ rules: COUNCIL_RULES_VERSION, members, rounds, notes: notes ?? null, decisionModel: decisionModel ?? null, repositories: [...repositories].map((one) => String(one).toLowerCase()).sort() });
}
/**
 * The council these settings make, as its record is counted (issue #1241): who judges (`setup`) and what it may decide. The mandate is
 * no part of the digest but stands beside it, since less of it is the same council with less to do, and more of it is another one.
 */
export const councilIdentity = (c, repositories) => ({ setup: councilSetupDigest(c, repositories), mandate: { classes: [...(c?.mandate?.classes ?? [])], gates: [...(c?.mandate?.gates ?? [])] } });
/** Whether everything the mandate `now` holds was in the mandate `then`: what was proved over more says something of less, and never the other way. */
export function mandateWithin(now, then) {
	const within = (key) => Array.isArray(now?.[key]) && Array.isArray(then?.[key]) && now[key].every((word) => then[key].includes(word));
	return within("classes") && within("gates");
}
