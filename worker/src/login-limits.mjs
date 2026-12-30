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
 * HOW IT CHOOSES among its logins, for new work that names no login itself:
 *
 *   nothing more            in its order: the first, and the next where that one is full
 *   "prefer": "room"        the login with the most left of its tightest limit, where every one of them says how much that is (login-next.mjs)
 *   "hours": [{ "from": "22:00", "to": "07:00", "tz": "Europe/Amsterdam", "first": "own" }]
 *                           inside those hours that login goes first; or `"prefer": "room"` or `"order"` there. The first that is on counts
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
import { readHours, windowEndAt, windowStartAfter } from "./clock-windows.mjs";
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

/** The job data field a producer puts its automation's `onlyLogins` in. A word for the pickup, which reads the files: it never opens a login. */
export const ONLY_LOGINS_ASKED = "onlyLoginsAsked";
export const LOGIN_GROUP_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export const LOGIN_GROUPS_MAX = 32;
export const LOGIN_GROUP_LOGINS_MAX = 16;
export const LOGIN_GROUP_HOURS_MAX = 8;
export const LOGIN_HOURS_FIELDS = Object.freeze(["from", "to", "tz", "days", "first", "prefer"]);
/** The providers that say how much of a plan is left before a job starts, so that two of its logins can be compared. */
export const ROOM_PROVIDERS = Object.freeze(SUBSCRIPTION_ROUTE_PROVIDERS.filter((provider) => subscriptionRoute(provider)?.quota.usage === true));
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
		if (!object(group) || Object.keys(group).some((key) => !["provider", "logins", "prefer", "hours"].includes(key))) throw configError(`${at} must be an object with provider and logins, and prefer or hours where it does not go by its order, and nothing else`);
		if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(group.provider)) throw configError(`${at}.provider must be one of ${SUBSCRIPTION_ROUTE_PROVIDERS.join(", ")}`);
		const { logins } = group;
		if (!Array.isArray(logins) || logins.length === 0 || logins.length > LOGIN_GROUP_LOGINS_MAX || !logins.every((id) => typeof id === "string" && LOGIN_ID_RE.test(id)) || new Set(logins).size !== logins.length) throw configError(`${at}.logins must list 1 to ${LOGIN_GROUP_LOGINS_MAX} ids of logins, each once, in the order they are used`);
		return [name, Object.freeze({ provider: group.provider, logins: Object.freeze([...logins]), ...howOf(group, at) })];
	}));
}

/** How a group chooses, as its file says it, checked: `prefer` and `hours`, each only where it has one. */
function howOf({ provider, logins, prefer, hours }, at) {
	const room = (value, where) => {
		if (logins.length < 2) throw configError(`${where} is "room" and the group has one login: there is nothing to compare`);
		if (!ROOM_PROVIDERS.includes(provider)) throw configError(`${where} can't be "room" for ${provider}: it does not say how much of a plan is left (${ROOM_PROVIDERS.join(", ")} does)`);
		return value;
	};
	if (prefer !== undefined && prefer !== "room") throw configError(`${at}.prefer must be "room", or left out for its order`);
	if (hours !== undefined && (!Array.isArray(hours) || hours.length === 0 || hours.length > LOGIN_GROUP_HOURS_MAX)) throw configError(`${at}.hours must list 1 to ${LOGIN_GROUP_HOURS_MAX} hours, each from and to with first or prefer`);
	return {
		...(prefer === undefined ? {} : { prefer: room(prefer, `${at}.prefer`) }),
		...(hours === undefined ? {} : { hours: Object.freeze(hours.map((row, i) => {
			const here = `${at}.hours[${i}]`;
			if (!object(row) || Object.keys(row).some((key) => !LOGIN_HOURS_FIELDS.includes(key))) throw configError(`${here} must be an object with ${LOGIN_HOURS_FIELDS.join(", ")}, and nothing else`);
			readHours(row, (what) => configError(`${here}: ${what}`));
			if ((row.first === undefined) === (row.prefer === undefined)) throw configError(`${here} must have first, a login that goes first then, or prefer, "room" or "order", and not both`);
			if (row.first !== undefined && !logins.includes(row.first)) throw configError(`${here}.first must be one of the group's own logins`);
			if (row.prefer === "room") room(row.prefer, `${here}.prefer`);
			else if (row.prefer !== undefined && row.prefer !== "order") throw configError(`${here}.prefer must be "room" or "order"`);
			return Object.freeze({ ...row, ...(row.days === undefined ? {} : { days: Object.freeze([...row.days]) }) });
		})) }),
	};
}

/**
 * How `group` chooses at `now`: `{ logins, by, until }`, its logins in the order they go then, `by` "order", "room" or "hours" (a login that goes first
 * for some hours), and `until` when those hours end, null outside any. With no `now` it is the group as it is outside its hours.
 */
export function groupAt(group, now = null) {
	for (const row of now === null ? [] : group.hours ?? []) {
		const until = windowEndAt(readHours(row, configError), now);
		if (until === null) continue;
		return row.first === undefined ? { logins: group.logins, by: row.prefer, until } : { logins: [row.first, ...group.logins.filter((id) => id !== row.first)], by: "hours", until };
	}
	return { logins: group.logins, by: group.prefer ?? "order", until: null };
}

/** The next moment at which the hours of `group` begin or end, null for a group without any: what was chosen by them is chosen anew then. */
export function groupTurnsAt(group, now) {
	const turns = (group.hours ?? []).map((row) => { const read = readHours(row, configError); return windowEndAt(read, now) ?? windowStartAfter(read, now); }).filter((at) => at !== null && at > now);
	return turns.length === 0 ? null : Math.min(...turns);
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

/** The logins one level holds `provider` to, `{ logins, by, until }` in order: null for no limit, `{ unknown }` for a group that is not one of this provider. */
function limitOf(level, provider, groups, now) {
	if (object(level?.allowed) && Object.hasOwn(level.allowed, provider)) return { logins: level.allowed[provider], by: level.prefer?.[provider] === "room" ? "room" : "order", until: null };
	const only = object(level?.onlyLogins) && Object.hasOwn(level.onlyLogins, provider) ? level.onlyLogins[provider] : undefined;
	if (only === undefined) return null;
	if (only === true) return { logins: [level.logins[provider]], by: "order", until: null };
	const group = Object.hasOwn(groups ?? {}, only) ? groups[only] : undefined;
	return group?.provider === provider ? { ...groupAt(group, now), turnsAt: now === null ? null : groupTurnsAt(group, now) } : { unknown: only };
}

/**
 * What an automation and its project choose together: `{ logins, by, allowed, prefer }`, or `{ refused, provider, group? }`.
 *
 *   - `logins`   provider to the login new work starts on, for each provider one of them says something of;
 *   - `by`       who chose that one, "automation" or "project";
 *   - `allowed`  provider to every login the work may use, in the order it uses them, for each provider either holds it to some.
 *                A provider that is not in it has no limit of its own, and the machine's list decides as it always did;
 *   - `prefer`   provider to "room" where a group chose that login and takes the one with the most room instead, or to "hours" where the group put
 *                it first for the hours of `now`. A login that is named itself, by either, is no group's to choose, and is in neither;
 *   - `turnsAt`  where a group with hours holds the work: when the next of them begin or end, and this may answer another login.
 *
 * `automation` and `project` are `{ logins, onlyLogins }` as their files hold them, or null. `allowed` in place of `onlyLogins` is what a
 * run was held to already: a chained child is held to what its parent was, whatever became of the group since.
 */
export function chooseLogins({ automation = null, project = null, groups = {}, now = null } = {}) {
	const logins = {}, by = {}, allowed = {}, prefer = {}, turns = [];
	const named = (level, provider) => (object(level?.logins) && Object.hasOwn(level.logins, provider) ? level.logins[provider] : undefined);
	for (const provider of SUBSCRIPTION_ROUTE_PROVIDERS) {
		const ofAutomation = limitOf(automation, provider, groups, now), ofProject = limitOf(project, provider, groups, now);
		const unknown = [ofAutomation, ofProject].find((one) => one?.unknown !== undefined);
		if (unknown) return { refused: LOGIN_GROUP_UNKNOWN, provider, group: unknown.unknown };
		const may = ofAutomation !== null && ofProject !== null ? ofAutomation.logins.filter((id) => ofProject.logins.includes(id)) : (ofAutomation ?? ofProject)?.logins ?? null;
		const own = named(automation, provider);
		const start = own ?? (ofAutomation !== null ? may[0] : named(project, provider) ?? may?.[0]);
		if (may !== null && !may.includes(start)) return { refused: LOGIN_NOT_ALLOWED, provider };
		if (start === undefined) continue;
		logins[provider] = start;
		by[provider] = own !== undefined || ofAutomation !== null ? "automation" : "project";
		if (may !== null) allowed[provider] = [...may];
		turns.push(...[ofAutomation, ofProject].map((one) => one?.turnsAt ?? null).filter((at) => at !== null));
		// A chained child names its parent's login, and what chose that one: only there does a level say both. Where nothing held the parent, its
		// automation named that login itself, and the project the child is of has no say in it.
		const chose = own !== undefined && (ofAutomation === null || !object(automation?.allowed)) ? null : ofAutomation ?? (named(project, provider) === undefined ? ofProject : null);
		if (may?.length > 1 && chose !== null && (chose.by === "room" || (chose.by === "hours" && chose.logins[0] === start))) prefer[provider] = chose.by;
	}
	return { logins, by, allowed, prefer, ...(turns.length === 0 ? {} : { turnsAt: Math.min(...turns) }) };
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

/** An answer's `prefer` as what comes after it asks: `prefer` the providers that go by room (login-next.mjs), and `how` the ones the hours of a group chose (`parseHow`). */
export const choiceBy = (prefer = {}) => {
	const of = (word, value) => Object.fromEntries(Object.entries(prefer).filter(([, by]) => by === word).map(([provider]) => [provider, value()]));
	return { prefer: of("room", () => "room"), how: of("hours", () => ({ by: "hours", passed: [] })) };
};

/**
 * `[{ index, provider, group }]` over the loader's `triggers`: each automation that names a group nobody has, or one of another provider. The file loads, and its jobs are
 * refused. `off(entry)` says which ones are off.
 */
export const loginGroupNotes = (triggers, groups = {}, off = () => false) => triggers.flatMap((entry, index) => (off(entry) ? [] : Object.entries(entry?.run?.onlyLogins ?? {})
	.filter(([provider, only]) => only !== true && groups[only]?.provider !== provider).map(([provider, group]) => ({ index, provider, group }))));
export const loginGroupNoteText = ({ index, provider, group }, ruleOf) => `${ruleOf(index)}: no group of ${provider} logins is named ${group} in loginGroups, so its jobs are refused as ${LOGIN_GROUP_UNKNOWN} before anything is spent`;
