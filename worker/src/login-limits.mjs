/**
 * Which logins some work may use at all, and the one it starts on (issue #1778, `REQ-LOGIN-LIMITS`). `logins` (login-choice.mjs) names the
 * login that pays; without more, a full plan may still move the job on to the next login of its machine's list. `onlyLogins` takes that
 * away, or narrows it, for each provider:
 *
 *   "onlyLogins": { "openai-codex": true }      only the login `logins` names there
 *   "onlyLogins": { "openai-codex": "batch" }   only the logins of the group `batch`, in its order, starting with the first
 *
 * A GROUP is a name for a list of one provider's logins, in the triggers file's `loginGroups` beside `modelPools`:
 *
 *   "loginGroups": { "batch": { "provider": "openai-codex", "logins": ["client-b", "own"] } }
 *
 * IT ONLY NARROWS. No group opens a login: a job moves between two of them only where the list of next logins of the machine that keeps
 * its own login has both, with the plans' terms read by a person (login-next.mjs). An automation can narrow what its project allows and
 * never widen it: what both allow is what is left, in the automation's order. Where nothing is left, or the login that was chosen is not
 * in it, the job is refused by name before anything is spent, and no other login takes its place.
 *
 * `chooseLogins` is the one place this is worked out. The pickup, a resident, the previews and the pages all ask it.
 *
 * It imports leaves alone, so the files' readers, the receiver and the console can use it.
 */
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** The job data field a producer puts its automation's `onlyLogins` in. A word for the pickup, which reads the files: it never opens a login. */
export const ONLY_LOGINS_ASKED = "onlyLoginsAsked";
export const LOGIN_GROUP_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export const LOGIN_GROUPS_MAX = 32;
export const LOGIN_GROUP_LOGINS_MAX = 16;
/** Why a job is refused: the login it would run on is not one it may use; or it names a group nobody has, or one of another provider. */
export const LOGIN_NOT_ALLOWED = "login-not-allowed";
export const LOGIN_GROUP_UNKNOWN = "login-group-unknown";

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const configError = (message) => Object.assign(new Error(message), { piDispatchConfig: true });
const shapeOf = (key) => String(key).normalize("NFKC").replace(/[^a-z0-9]/gi, "").toLowerCase();

/** Whether `name` may be a group's. The words an object has of its own are none. */
export const isLoginGroupName = (name) => typeof name === "string" && LOGIN_GROUP_NAME_RE.test(name) && !["constructor", "prototype"].includes(name);

/** A miss of `onlyLogins`: dropped, the work could move to a login its file reads as though it could not. */
export const isOnlyLoginsNearMiss = (key) => key !== "onlyLogins" && ["onlylogin", "onlylogins", "onlythislogin", "onlytheselogin", "onlytheselogins", "loginslimit", "exclusivelogin", "exclusivelogins", "loginonly", "loginsonly", "onlyloginsasked", "loginlimit", "loginlimits", "allowedlogins", "allowedlogin", "loginsallowed", "allowonlylogins", "allowlogins", "limitlogins", "restrictlogins", "onlylogingroup", "logingroup", "logingroups"].includes(shapeOf(key));
/** Either word, or a miss of one, where neither belongs: dropped there, a file reads as though it held the work. */
export const isMisplacedLimit = (key) => key === "onlyLogins" || key === "loginGroups" || isOnlyLoginsNearMiss(key) || isLoginGroupsNearMiss(key);
/** A miss of the block: dropped, every job that names one of its groups would be refused. */
export const isLoginGroupsNearMiss = (key) => key !== "loginGroups" && ["logingroup", "logingroups", "loginsgroup", "loginsgroups", "groupsoflogins"].includes(shapeOf(key));

/**
 * An `onlyLogins` map as a file holds it, checked against the `logins` beside it, or a refusal that names where it sits. `true` needs the
 * login it holds the work to, on the same level: a default can change, and a project's choice too. A group says where to start itself.
 */
export function parseOnlyLogins(raw, logins, at, path) {
	if (!object(raw)) throw configError(`${at} must be an object of a provider and true, or the name of a group in loginGroups: ${path}`);
	for (const provider of Object.keys(raw)) {
		if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) throw configError(`${at}: ${JSON.stringify(provider).slice(0, 40)} is not a provider with logins (${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}): ${path}`);
		const only = raw[provider], named = object(logins) && Object.hasOwn(logins, provider);
		if (only !== true && !isLoginGroupName(only)) throw configError(`${at}.${provider} must be true, for only the login that logins names, or the name of a group in loginGroups: ${path}`);
		if (only === true && !named) throw configError(`${at}.${provider} is true and logins names no login for ${provider}: name the one it is held to: ${path}`);
		if (only !== true && named) throw configError(`${at}.${provider} names a group and logins names a login for ${provider} too: keep one of them, since a group starts with its first login: ${path}`);
	}
	const only = Object.fromEntries(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => Object.hasOwn(raw, provider)).map((provider) => [provider, raw[provider]]));
	if (Object.keys(only).length === 0) throw configError(`${at} names no provider: leave it out: ${path}`);
	return Object.freeze(only);
}

/** The validated `loginGroups`, `{}` when the file has none. Throws a config error that names the group. */
export function validateLoginGroups(value) {
	if (value === undefined) return {};
	if (!object(value) || Object.keys(value).length > LOGIN_GROUPS_MAX) throw configError(`loginGroups must map at most ${LOGIN_GROUPS_MAX} names to a provider and its logins`);
	return Object.fromEntries(Object.entries(value).map(([name, group]) => {
		if (!isLoginGroupName(name)) throw configError("loginGroups holds a group with no valid name: a lowercase letter, then letters, digits, dash and underscore, at most 32 characters");
		const at = `loginGroups.${name}`;
		if (!object(group) || Object.keys(group).some((key) => key !== "provider" && key !== "logins")) throw configError(`${at} must be an object with provider and logins, and nothing else`);
		if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(group.provider)) throw configError(`${at}.provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}`);
		const { logins } = group;
		if (!Array.isArray(logins) || logins.length === 0 || logins.length > LOGIN_GROUP_LOGINS_MAX || !logins.every((id) => typeof id === "string" && LOGIN_ID_RE.test(id)) || new Set(logins).size !== logins.length) throw configError(`${at}.logins must list 1 to ${LOGIN_GROUP_LOGINS_MAX} ids of logins, each once, in the order they are used`);
		return [name, Object.freeze({ provider: group.provider, logins: Object.freeze([...logins]) })];
	}));
}

/** An `onlyLogins` map as a writer stores it, or undefined where it names none. */
export const storedOnlyLogins = (only) => (!object(only) || Object.keys(only).length === 0 ? undefined : { ...only });

/** The field a producer puts on a job of `run` (an automation's), and nothing where it holds its work to no login. */
export const askedOnlyLogins = (run) => (storedOnlyLogins(run?.onlyLogins) === undefined ? {} : { [ONLY_LOGINS_ASKED]: { ...run.onlyLogins } });

/** What a queued job says of it: a map that is one, `null` for none said, `undefined` for one nobody can read. */
export function onlyLoginsAskedOf(job) {
	const asked = job?.onlyLoginsAsked;
	if (asked === undefined || asked === null) return null;
	return object(asked) && Object.keys(asked).length > 0 && Object.entries(asked).every(([provider, only]) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && (only === true || isLoginGroupName(only))) ? asked : undefined;
}

/** The logins one level holds `provider` to, in order: null for no limit, `{ unknown }` for a group that is not one of this provider. */
function limitOf(level, provider, groups) {
	if (object(level?.allowed) && Object.hasOwn(level.allowed, provider)) return level.allowed[provider];
	const only = object(level?.onlyLogins) && Object.hasOwn(level.onlyLogins, provider) ? level.onlyLogins[provider] : undefined;
	if (only === undefined) return null;
	if (only === true) return [level.logins[provider]];
	const group = Object.hasOwn(groups ?? {}, only) ? groups[only] : undefined;
	return group?.provider === provider ? group.logins : { unknown: only };
}

/**
 * What an automation and its project choose together: `{ logins, by, allowed }`, or `{ refused, provider, group? }`.
 *
 *   - `logins`   provider to the login new work starts on, for each provider one of them says something of;
 *   - `by`       who chose that one, "automation" or "project";
 *   - `allowed`  provider to every login the work may use, in the order it uses them, for each provider either holds it to some.
 *                A provider that is not in it has no limit of its own, and the machine's list decides as it always did.
 *
 * `automation` and `project` are `{ logins, onlyLogins }` as their files hold them, or null. `allowed` in place of `onlyLogins` is what a
 * run was held to already: a chained child is held to what its parent was, whatever became of the group since.
 */
export function chooseLogins({ automation = null, project = null, groups = {} } = {}) {
	const logins = {}, by = {}, allowed = {};
	const named = (level, provider) => (object(level?.logins) && Object.hasOwn(level.logins, provider) ? level.logins[provider] : undefined);
	for (const provider of SUBSCRIPTION_ROUTE_PROVIDERS) {
		const ofAutomation = limitOf(automation, provider, groups), ofProject = limitOf(project, provider, groups);
		const unknown = [ofAutomation, ofProject].find((one) => one?.unknown !== undefined);
		if (unknown) return { refused: LOGIN_GROUP_UNKNOWN, provider, group: unknown.unknown };
		const may = ofAutomation !== null && ofProject !== null ? ofAutomation.filter((id) => ofProject.includes(id)) : ofAutomation ?? ofProject;
		const own = named(automation, provider);
		const start = own ?? (ofAutomation !== null ? may[0] : named(project, provider) ?? may?.[0]);
		if (may !== null && !may.includes(start)) return { refused: LOGIN_NOT_ALLOWED, provider };
		if (start === undefined) continue;
		logins[provider] = start;
		by[provider] = own !== undefined || ofAutomation !== null ? "automation" : "project";
		if (may !== null) allowed[provider] = [...may];
	}
	return { logins, by, allowed };
}

/** Whether `id` is a login `allowed` lets work use for `provider`: any where it says nothing of that provider. */
export const loginAllowed = (allowed, provider, id) => !Object.hasOwn(allowed ?? {}, provider) || allowed[provider].includes(id);
/** The same of a whole pin's `logins`, where null says an API key pays: none does for a provider the work is held to a login of. */
export const loginsAllowed = (allowed, logins) => Object.entries(logins ?? {}).every(([provider, id]) => (id === null ? !Object.hasOwn(allowed ?? {}, provider) : loginAllowed(allowed, provider, id)));

/**
 * The lists of next logins as they are for work that is held to `allowed`: where it says nothing the machine's own, else the logins of it
 * that the machine's list has too, in the order the work uses them. `lists` is `{ provider: { logins } }`.
 */
export const narrowedLists = (lists, allowed) => Object.fromEntries(Object.entries(lists ?? {}).map(([provider, list]) => [provider,
	Object.hasOwn(allowed ?? {}, provider) ? { ...list, logins: allowed[provider].filter((id) => list.logins.includes(id)) } : list]));

/**
 * `[{ index, provider, group }]` over the loader's `triggers`: each automation that names a group nobody has, or one of another provider. The file loads, and its jobs are
 * refused. `off(entry)` says which ones are off.
 */
export const loginGroupNotes = (triggers, groups = {}, off = () => false) => triggers.flatMap((entry, index) => (off(entry) ? [] : Object.entries(entry?.run?.onlyLogins ?? {})
	.filter(([provider, only]) => only !== true && groups[only]?.provider !== provider).map(([provider, group]) => ({ index, provider, group }))));
export const loginGroupNoteText = ({ index, provider, group }, ruleOf) => `${ruleOf(index)}: no group of ${provider} logins is named ${group} in loginGroups, so its jobs are refused as ${LOGIN_GROUP_UNKNOWN} before anything is spent`;
