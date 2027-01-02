import { forwardedEnvNames, isPrivateEndpointEnvName } from "./reserved-env.mjs";
import { egressEnv } from "./egress.mjs";
import { FORGE_HOST_VARS } from "./forges.mjs";
import { KEYLESS_ENV_NAME } from "./reserved-env.mjs";
import { scrubAnswerText } from "./console-answer.mjs";
import { withoutUnseen } from "./unseen.mjs";
import { StringDecoder } from "node:string_decoder";

/**
 * Take a job's own secrets out of text the agent wrote, before that text leaves the host (issue #643,
 * `DES-LIVE-TRANSCRIPT-STREAM`).
 *
 * The live transcript is agent-writable, so it is untrusted data, and it can hold anything the agent saw: a
 * `printenv`, a token pasted into a curl, a header in a tool's error. `scrubCredentials` (redact.mjs) handles URL
 * userinfo and home names only, and is the wrong tool here: it keeps the useful half of a fault line, where this
 * removes VALUES this worker itself handed the container. Two rules, applied in this order:
 *
 *   1. Every secret VALUE of at least `MIN_SECRET_LENGTH` characters, in three spellings: literal, JSON-escaped
 *      (as `JSON.stringify` writes it inside a string, which is how a tool call's arguments reach the stream) and
 *      URL-encoded (`encodeURIComponent`, both hex cases, which is how a token in a query string looks). Longest
 *      first, so a value that contains another is taken whole rather than leaving its tail behind.
 *   2. Known token SHAPES, for a secret this job was never handed (a token the agent found in a repository, or one
 *      an operator forwarded under a name this rule cannot see): GitHub's five prefixes and fine-grained PATs,
 *      GitLab PATs, Anthropic and OpenAI style keys, Slack bot and user tokens, this project's own console tokens,
 *      AWS access key ids, the credential half of a `Bearer` or `Authorization:` header, and the userinfo of a
 *      URL (`scheme://user:password@`).
 *
 * A match becomes `[redacted]`. A header keeps its scheme (`Authorization: Basic [redacted]`), because the scheme
 * is what tells a reader which kind of credential was there, and it is never itself secret.
 *
 * WHY THE LENGTH FLOOR. A value shorter than eight characters is a port, a flag or a word, and replacing every
 * occurrence of it would make the transcript unreadable while protecting nothing a guess could not reach. Real
 * credentials are longer: the shortest this worker hands out is a minted forge token.
 *
 * NOT DEFENDED, named here and in SECURITY.md: a secret the agent TRANSFORMS (base64, reversed, split across two
 * tool calls, one character per line) is not caught by either rule, and cannot be by any rule that does not know
 * the transformation. Redaction bounds an accident; it is not a boundary against an agent trying to leak.
 */

/** The shortest value rule 1 takes. Shorter values pass through untouched. */
export const MIN_SECRET_LENGTH = 8;

/** What every match becomes. */
export const REDACTED = "[redacted]";

/**
 * The token shapes of rule 2. Each body has a floor long enough that an ordinary identifier with the same prefix
 * (`sk-learn`, `ghp_test`) is left alone, and each is anchored so a prefix inside a longer word (`task-...`,
 * `disk-...`) does not match.
 */
export const TOKEN_SHAPES = [
	/(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{16,}/g,
	/(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{16,}/g,
	/(?<![A-Za-z0-9_])glpat-[A-Za-z0-9_-]{16,}/g,
	// `sk-ant-` is matched by the `sk-` shape too; it is listed so the intent survives a later tightening of that one.
	/(?<![A-Za-z0-9_])sk-ant-[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9_])xox[bp]-[A-Za-z0-9-]{10,}/g,
	/(?<![A-Za-z0-9_])pdc_[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![0-9A-Z])/g,
];

/**
 * Whether `text` holds one of the token shapes above, and only those: a key or a token a person pasted (issue #1191, the
 * fleet chat holds such a message back). The redactor's other rules (an `Authorization` header, a bare `Bearer`, a URL's
 * userinfo) are not asked, since a person's question names them ("bearer authentication failed", "ssh://git@host").
 * `search` starts each shape at 0 and leaves its `lastIndex` as it was.
 */
export function holdsTokenShape(text) {
	const value = String(text ?? "");
	return TOKEN_SHAPES.some((shape) => value.search(shape) !== -1);
}

/** `Authorization: <scheme> <credential>`, any case, quoted or not; the scheme is kept. */
const AUTHORIZATION_HEADER = /(authorization["']?\s*[:=]\s*["']?)([A-Za-z][A-Za-z0-9_-]*)(\s+["']?)([^\s"',;]+)/gi;
/**
 * An `Authorization` header with no scheme: the whole value is the credential (`Authorization: <credential>`), where a quote, a
 * separator or the line's end follows it. A run of 1,024 characters or more is taken whatever follows: each `authorization:`
 * inside one long run would else read the run to its end and back again, and the time grew with its square (issue #1360).
 */
const AUTHORIZATION_BARE = /(authorization["']?\s*[:=]\s*["']?)([^\s"',;]{1024,}|[^\s"',;]{8,1023}(?=\s*(?:["',;]|$)))/gim;
/** A bare `Bearer <credential>`, where no `Authorization` precedes it (a curl `-H` split, a log line). */
const BEARER = /(\bbearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi;

/**
 * The userinfo of a URL, `scheme://user:password@` (or a token alone before the `@`), which becomes
 * `scheme://[redacted]@`: a proxy URL an operator forwarded with credentials, a clone URL with a token in it. The
 * URL grammar of `scrubCredentials` (redact.mjs), with the scheme REQUIRED: there a fault line is short and the
 * cost of eating an e-mail address is small, while a transcript is full of addresses and `user@host` prose that
 * carry no credential. The run stops at the first `/`, `?` or `#` (the host's end), so an `@` in a path or a query
 * is never taken, and takes up to the LAST `@` before it, so a password holding a raw `@` goes whole.
 *
 * Of the scheme only its last character is asked for: what stands before it is kept either way, so a scheme of any length still
 * loses its userinfo, and no text makes the rule slow. Asked for whole, one long line of `a.` was read again from each of its
 * characters: 256 KB took 19 seconds, in which the console, or the worker, did nothing else (issue #1360).
 */
const URL_USERINFO = /([a-z0-9+.-]:\/\/)[^\s/?#"'`<>]*@/gi;

/** The header, bearer and address rules, in the order they are applied: what the job image's copy is held equal to (issue #1358). */
export const HEADER_SHAPES = Object.freeze([AUTHORIZATION_HEADER, AUTHORIZATION_BARE, BEARER, URL_USERINFO]);

/** A string's three spellings that rule 1 matches. */
function spellingsOf(value) {
	const json = JSON.stringify(value).slice(1, -1);
	const url = encodeURIComponent(value);
	const lowerUrl = url.replace(/%[0-9A-F]{2}/g, (pct) => pct.toLowerCase());
	return [value, json, url, lowerUrl];
}

/** A file may be printed a line at a time or without its last newline. Register those accidental spellings too. */
export function secretFileRedactionValues(files = {}) {
	return [...new Set(Object.values(files).filter((v) => typeof v === "string").flatMap((v) => [v, v.replace(/\r?\n$/, ""), ...v.split(/\r?\n/)]))];
}

/**
 * Keep enough original text to recognize a value split across pipe chunks, including escaped PEMs. A secret crossing
 * the emission boundary moves that boundary back to its start. Redacting each chunk independently leaks both halves.
 * The parser must still receive the original bytes: this stream is for display/capture only, never exit authentication.
 */
export function makeStreamingRedactor({ values = [], redact = makeRedactor({ values }) } = {}) {
	let forms = [];
	let overlap = 0;
	let registered = -1;
	const refresh = () => {
		if (registered === values.length) return;
		registered = values.length;
		forms = [...new Set(values.filter((v) => typeof v === "string" && v.length >= MIN_SECRET_LENGTH).flatMap(spellingsOf))];
		overlap = forms.reduce((max, v) => Math.max(max, v.length), 1) - 1;
	};
	const decoder = new StringDecoder("utf8");
	let held = "";
	let ended = false;
	return {
		write(chunk) {
			if (ended) return "";
			// Renewed credentials are registered before tools receive them; their longer spellings need a longer tail.
			refresh();
			held += decoder.write(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
			let cut = Math.max(0, held.length - overlap);
			let previous;
			do {
				previous = cut;
				for (const form of forms) {
					const start = held.indexOf(form, Math.max(0, cut - form.length + 1));
					if (start >= 0 && start < cut && start + form.length > cut) cut = start;
				}
			} while (cut !== previous);
			// Pipe writes encode each string separately; never emit half of a UTF-16 surrogate pair.
			if (cut > 0 && /[\uD800-\uDBFF]/.test(held[cut - 1]) && /[\uDC00-\uDFFF]/.test(held[cut] ?? "")) cut--;
			const out = redact(held.slice(0, cut));
			held = held.slice(cut);
			return out;
		},
		end() {
			if (ended) return "";
			ended = true;
			const out = redact(held + decoder.end());
			held = "";
			return out;
		},
	};
}

/** A diagnostic on stderr must not split a secret being printed in chunks on stdout. */
export function makeOutputRedactor(options) {
	const streams = { stdout: makeStreamingRedactor(options), stderr: makeStreamingRedactor(options) };
	return {
		write: (chunk, channel = "stdout") => streams[channel === "stderr" ? "stderr" : "stdout"].write(chunk),
		end: () => streams.stdout.end() + streams.stderr.end(),
	};
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * `makeRedactor({ values, extraPatterns? })` returns `(text) => text`. `values` is every secret this job holds
 * (`secretValuesOf` below builds it from the container env); non-strings and values under the floor are dropped.
 * `extraPatterns` are further global regexps whose whole match is redacted. Never throws: a non-string input is
 * stringified first.
 */
export function makeRedactor({ values = [], extraPatterns = [] } = {}) {
	const forms = new Set();
	for (const value of values) {
		if (typeof value !== "string" || value.length < MIN_SECRET_LENGTH) continue;
		// Every spelling is at least as long as the value, so the floor above covers them all.
		for (const form of spellingsOf(value)) forms.add(form);
		// Issue #1238: a text judged as it is read (`redactAsRead`) has had its line breaks made one kind and its tabs
		// spaces, so a value of several lines, or with a tab, is looked for as it reads too.
		const read = withoutUnseen(scrubAnswerText(value));
		if (read.length >= MIN_SECRET_LENGTH) for (const form of spellingsOf(read)) forms.add(form);
	}
	// Longest first, so the alternation takes the longest value at any position: JavaScript's alternation is
	// ordered, not leftmost-longest, so `abcdefgh|abcdefghij` would leave `ij` behind.
	const sorted = [...forms].sort((a, b) => b.length - a.length);
	const literal = sorted.length > 0 ? new RegExp(sorted.map(escapeRegExp).join("|"), "g") : null;
	const shapes = [...TOKEN_SHAPES, ...extraPatterns.filter((p) => p instanceof RegExp && p.global)];
	return function redact(text) {
		let out = String(text ?? "");
		if (literal) out = out.replace(literal, REDACTED);
		out = out.replace(AUTHORIZATION_HEADER, (_, head, scheme, gap, credential) => (credential === REDACTED ? `${head}${scheme}${gap}${credential}` : `${head}${scheme}${gap}${REDACTED}`));
		out = out.replace(AUTHORIZATION_BARE, (_, head, credential) => (credential === REDACTED ? `${head}${credential}` : `${head}${REDACTED}`));
		out = out.replace(BEARER, (_, head, credential) => (credential === REDACTED ? `${head}${credential}` : `${head}${REDACTED}`));
		out = out.replace(URL_USERINFO, (_, scheme) => `${scheme}${REDACTED}@`);
		for (const shape of shapes) out = out.replace(shape, REDACTED);
		return out;
	};
}

/**
 * `text` with the start of a secret taken off its end (issue #1106). Text another process cut short, as the runner cuts
 * its exit line's `message` inside the container where nothing knows the secrets, can end partway through a value,
 * where `makeRedactor`, which matches whole values, sees only its first characters. The longest end of `text` that
 * begins a spelling of one of `values` (each of at least MIN_SECRET_LENGTH characters, as everywhere) becomes REDACTED,
 * however short that end is: the floor keeps a common word from being redacted all through a text, and at a cut end
 * there is one place to look, where even a few characters are the start of the value. The cost is a last character or
 * two of an ordinary cut text, when they happen to begin a value. Never throws.
 */
export function redactCutEnd(text, values = []) {
	const source = String(text ?? "");
	let longest = 0;
	for (const value of values) {
		if (typeof value !== "string" || value.length < MIN_SECRET_LENGTH) continue;
		for (const form of spellingsOf(value)) {
			for (let n = Math.min(form.length, source.length); n > longest; n -= 1) {
				if (source.endsWith(form.slice(0, n))) {
					longest = n;
					break;
				}
			}
		}
	}
	return longest > 0 ? `${source.slice(0, source.length - longest)}${REDACTED}` : source;
}

/**
 * The container env keys that carry NO secret: everything `buildContainerEnv` (env-allowlist.mjs) writes from a
 * structural input, so a path, a flag, a model name or a count is never redacted out of a transcript.
 *
 * THE RULE IS INVERTED ON PURPOSE: every key NOT listed here is secret-bearing. That covers, by construction, the
 * minted forge token under each of its forge's names, the provider credential under whatever name pi reads it,
 * every `PI_FORWARD_ENV` variable, every resolved trigger secret and every model-endpoint key. A variable added to
 * the container env later is redacted until someone lists it here, which is the safe direction: a missing entry
 * here costs readability, a missing entry in an allowlist of secrets would cost a leak.
 *
 * Derived where a source exists: the forge host variables from `FORGE_HOST_VARS`. The rest are `buildContainerEnv`'s
 * own literals, held to it by a test that builds an env with every structural option set and finds no other key
 * outside the credential.
 *
 * NOT the proxy variables (`HTTPS_PROXY`, `HTTP_PROXY`, `NO_PROXY`, `NODE_USE_ENV_PROXY`). With the egress policy
 * armed the worker writes them itself and they are structural, but with `PI_EGRESS=0` an operator may forward them,
 * and a forwarded proxy URL can carry a password. So they are non-secret only per job, and only with the exact
 * value the worker wrote: `secretValuesOf`'s `workerSet`, which `runContainer` fills from `egressEnv` for that job.
 */
export const NON_SECRET_ENV_KEYS = new Set([
	// Issue #693: a memory-derived concurrency count, never a credential; keep it in the structural venue env.
	"PI_CODEMODE_MAX_WORKERS",
	// Issue #865: the job's size, two integers, never a secret. Listed, or OpenShell would put each in the job's credential
	// provider and the agent would read a placeholder where a tool's worker count needs the number.
	"PI_JOB_SIZE_CPUS",
	"PI_JOB_SIZE_MEMORY_MIB",
	"PI_PROVIDER",
	"PI_MODEL",
	"PI_FORK_ENTRY",
	"PI_FORK_POSITION",
	"PI_THINKING_LEVEL",
	"PI_RUN_THINKING_LEVEL",
	"PI_MAX_TURNS",
	"PI_MAX_TOKENS",
	"PI_MAX_COST_MICROS",
	// Issue #1008: an integer of micro-dollars, never a secret, like the cap beside it.
	"PI_SUBSCRIPTION_ALLOWANCE_MICROS",
	"PI_JOB_ID",
	"PLAYWRIGHT_BROWSERS_PATH",
	"PLAYWRIGHT_MCP_BROWSER",
	"PLAYWRIGHT_MCP_SANDBOX",
	"PI_GLOBAL_ALLOW_EXTENSIONS",
	"PI_PACKAGES",
	"PI_SESSION_FILE",
	"PI_FLOW",
	"PI_COMMAND",
	"PI_EXCLUDE_TOOLS",
	"PI_EXCLUDE_EXTENSIONS",
	"PI_EXCLUDE_EXTENSION_TOOLS",
	"PI_EXCLUDE_TOOLS_STRICT",
	"PI_MCP_SERVERS",
	"PI_AWAIT_INPUT",
	// Issue #1165: `1`, never a secret; on openshell it must ride the exec's --env beside PI_AWAIT_INPUT.
	"PI_QUESTION_CHOICE",
	// Issue #1238: the job's forge kind, web base and repository, never a secret; on openshell it rides the exec's --env too.
	"PI_REQUEST_FIELDS",
	// Issue #1356: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_SUMMARY",
	// Issue #1405: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_IMAGES",
	// Issue #1470: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_TODO",
	// Issue #1475: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_PHOTO",
	// Issue #1566: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_QUESTIONS",
	// Issue #1568: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_SETTLED",
	"PI_REQUEST_EGRESS",
	// Issue #1706: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_READ",
	// Issue #1743: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_TODO.
	"PI_REQUEST_STEPS",
	"PI_REQUEST_TRIED",
	// Issue #1704: `1`, never a secret; on openshell it rides the exec's --env beside PI_REQUEST_FIELDS.
	"PI_REQUEST_TABLES",
	// Approval env holds declared actions and decision identifiers only; human text stays in event.json.
	"PI_APPROVAL_GATES",
	// Issue #1315: path patterns of the reviewed triggers file, never a secret.
	"PI_PROTECTED_FLOOR",
	"PI_APPROVAL_DECISION",
	"PI_REPORT_PROGRESS",
	"PI_PROPOSE_NOTES",
	"PI_PROPOSE_VIEWS",
	// Issue #1568: `1`, never a secret; on openshell it rides the exec's --env as PI_REPORT_PROGRESS does.
	"PI_DONE_MEANS",
	"PI_MAIN_CHECK",
	"PI_MAIN_PARTS",
	"PI_ROADMAP_EDIT",
	"PI_ROADMAP_BOARD",
	"PI_ROADMAP_LISTS",
	"PI_RECOVER",
	"PI_RECOVERING",
	"PI_STEER",
	"PI_QUESTION_PAUSE",
	"PI_WAKE",
	"PI_AGENT",
	"PI_ALLOWED_MODELS",
	"PI_OPTIONAL_HELPERS",
	"PI_OFFLINE",
	"PI_EXIT_AUTH",
	// Issue #686: names the transcript channel (`stderr`), never a secret; on openshell it must ride the exec's --env.
	"PI_TRANSCRIPT",
	// Issue #704 part 3: `1`, the bundle env file's flag, never a secret; on openshell it must ride the exec's --env.
	"PI_BUNDLE_ENV",
	"PI_SECRET_FILES",
	// Issue #683: the runner's layout name, `sandbox` on the openshell venue.
	"PI_JOB_LAYOUT",
	// Issue #730: `1`, the readable runner's flag, never a secret; on openshell it must ride the exec's --env.
	"PI_RUNNER_OBSERVABLE",
	"HOME",
	KEYLESS_ENV_NAME,
	...FORGE_HOST_VARS,
]);

/** The variables the worker writes when the egress policy is armed, by name: what `workerSet` may vouch for. */
export const EGRESS_ENV_KEYS = Object.freeze(Object.keys(egressEnv({ armed: true })));

/**
 * Whether a container env key carries no secret: one of `NON_SECRET_ENV_KEYS`, or (issue #918) a granted private
 * endpoint's host or port, which only the worker writes (every other source of the prefix is refused upstream). Every
 * reader of the list goes through here, so the prefix is never redacted out of a transcript, refused by the checkpoint
 * scanner, or turned into a credential placeholder on a venue whose layer holds credentials.
 */
export function isNonSecretEnvKey(key) {
	return NON_SECRET_ENV_KEYS.has(key) || isPrivateEndpointEnvName(key);
}

/**
 * The secret values of one job: every container env value whose key is not in `NON_SECRET_ENV_KEYS`, plus
 * `extra` (the minted token and the exit-line key, which `runContainer` holds outside the env: the key never
 * enters it at all). `workerSet` is the env the worker itself wrote for this job's egress (`egressEnv`, empty when
 * the policy is off): a key in it counts as structural only while its value is exactly the one written there.
 * Strings only; the length floor is the redactor's.
 */
export function secretValuesOf(env = {}, extra = [], { workerSet = {} } = {}) {
	const values = [];
	for (const [key, value] of Object.entries(env ?? {})) {
		if (isNonSecretEnvKey(key)) continue;
		if (EGRESS_ENV_KEYS.includes(key) && Object.hasOwn(workerSet ?? {}, key) && workerSet[key] === value) continue;
		if (typeof value === "string" && value !== "") values.push(value);
	}
	for (const value of extra) if (typeof value === "string" && value !== "") values.push(value);
	// The password inside a URL-shaped value (a forwarded proxy, a database URL) is a secret on its own: a tool can
	// print it without its URL (`curl -U user:password`, "the password is ..."). Added raw and percent-decoded.
	for (const value of [...values]) {
		const m = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/([^/@\s]+)@/.exec(value);
		if (!m) continue;
		const colon = m[1].indexOf(":");
		if (colon < 0) continue;
		const password = m[1].slice(colon + 1);
		if (password !== "") values.push(password);
		try {
			const decoded = decodeURIComponent(password);
			if (decoded !== password && decoded !== "") values.push(decoded);
		} catch {
			// not valid percent-encoding: the raw form is already listed
		}
	}
	return values;
}

/** The names a deployment's settings hold a secret under. `PWD` and `OLDPWD` alone are a shell's folders. */
const SECRET_SETTING = /KEY|TOKEN|SECRET|PASS|CREDENTIAL|AUTH|_PAT$|(?<!^(?:OLD)?)PWD|PWD./i;

/**
 * The secrets a whole deployment holds in its settings, for a text no job's own env is at hand for (issue #1360, the raw log
 * the console shows): `settings` is a list of `[name, value]`, a name as often as it has a reading. Taken are the values under a
 * secret's name, a URL with a password (a forge's host as well, though that name is on the list of none), and every variable a `PI_FORWARD_ENV` in the list names, whatever it is called: that is what a
 * job gets, and `secretValuesOf`, which judges a job's env for the live transcript, takes it for a secret as well. The two
 * share the names that hold none (`isNonSecretEnvKey`) and the password inside a URL, and a test holds this list to that one.
 * A value of several lines, written so or with `\n`, is also listed line by line, since a tool prints it that way.
 */
export function deploymentSecretValues(settings = []) {
	const held = settings.filter(([, value]) => typeof value === "string" && value !== "");
	const forwarded = new Set(held.filter(([name]) => name === "PI_FORWARD_ENV").flatMap(([, value]) => forwardedEnvNames(value)));
	const secret = ([name, value]) => /^[a-z][a-z0-9+.-]*:\/\/[^/@\s]+@/i.test(value) || (!isNonSecretEnvKey(name) && (forwarded.has(name) || SECRET_SETTING.test(name)));
	const values = held.filter(secret).map(([, value]) => value);
	return [...new Set([...secretValuesOf({}, values), ...secretFileRedactionValues([...values, ...values.map((value) => value.replace(/(?:\\r)?\\n/g, "\n"))])])].filter((value) => value !== "");
}
