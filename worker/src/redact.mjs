/**
 * Take credentials out of a subprocess's own words, so a fault line can carry them (issue #339).
 *
 * IMPORT-FREE, and it has to stay that way. `backend-registry.mjs` and `retention-sweep.mjs` import nothing
 * at all today, and this is their first import; a heavy one would pull the docker adapter into every graph
 * that reaches `reapAll`. Same shape as `transient.mjs`, which says the same thing about itself.
 *
 * WHY A SCRUBBER AND NOT A FIXED TOKEN, which is the other shape this repo already uses
 * (`classifyEndpointFailure` classifies on values and never reads stderr). The twelve call sites are not one
 * kind of error. Five carry filesystem faults where the message IS the diagnosis (`EACCES: permission
 * denied, scandir '/var/lib/...'`), and two exist to catch a throwing FACTORY, where `makeSandboxReaperFn is
 * not a function` is the entire value of the line. A token would delete the diagnosis at most sites to
 * protect three. A byte COUNTER (`secrets.mjs`) is right where the text is always secret-adjacent; here it
 * is usually not.
 *
 * THE RULE IS THE URL GRAMMAR, never any runtime's prose, so Podman's different wording and its own
 * connection URIs (`ssh://user@host:22/run/user/1000/podman/podman.sock`) are covered by construction.
 * Nothing here mentions docker, a daemon, a context or an exit code.
 *
 * WHAT IT DOES NOT CATCH, stated rather than implied. A credential holding whitespace or a bare quote that
 * the runtime printed UNQUOTED: both docker and podman print an unparseable endpoint through Go's `%q`,
 * which quotes and escapes it, and the quoted rule covers that exactly. Closing the unquoted case needs a
 * rule that crosses whitespace, and such a rule eats the useful half of every line holding an unrelated `@`.
 * It also does not catch a secret that is not in a userinfo position: a bearer token echoed as a bare word,
 * a registry auth blob, the contents of a key. And it deliberately keeps the HOST, which is the fact an
 * operator needs and is never credential material.
 */

/**
 * `scheme://userinfo@host` inside a Go `%q`-quoted region, where `\X` is an escape rather than a delimiter.
 * Both runtimes print an endpoint they could not parse this way, and it is the only form that survives a
 * credential containing whitespace or a quote.
 */
const QUOTED = /"((?:[^"\\\n]+|\\.)*)("?)/g;
/** The same, unquoted: in a run of non-delimiter characters, up to and including the LAST `@` in it. */
const RUN = /[^\s"'`<>]+/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/*
 * EACH CHARACTER IS READ ONCE (issue #1600). Written as one expression with the `@` in it, either rule read a region or a run to its
 * end from EVERY character it could start at, found no `@`, and started again one further: 40,000 characters in one word held the
 * worker up for five seconds, with no heartbeat and no lock renewal. So the expressions above match a whole region or run, which
 * cannot fail, and `takeUserinfo` looks for the `@` in it. The result is the same: a region or run that holds none holds none from
 * any later start either.
 */
/** The account segment of a home path, which an identity-file error carries (no-pii-in-logs). */
const POSIX_HOME = /(\/(?:home|Users)\/)[^/\s"'`<>:,;]+/g;
const WINDOWS_HOME = /([A-Za-z]:\\Users\\)[^\\\s"'`<>,;]+/g;

/**
 * The cap. Applied AFTER scrubbing, never before: a cut that lands inside a credential leaves its prefix,
 * which is the whole failure mode this file exists to prevent.
 */
export const SCRUBBED_MAX = 300;

/**
 * The most of a text that is read. Cut only between two words and never in a quoted region (`cutBetweenWords`), since a cut inside
 * a credential leaves its prefix, as the cap below would. What stands past it is not read, so a piece of a credential that is echoed before
 * it, further away than this from the address it came out of, stays: a runtime prints the two in one line.
 */
export const SCRUBBED_READ_MAX = 1024 * 1024;

/** Below this, a fragment is too short to redact elsewhere without eating the diagnosis around it. */
const MIN_ECHOED = 2;
/** How much of a fragment is looked for in what was taken: a longer one that begins as a credential goes on does not stay. */
const ECHOED_READ = 256;

/** `text` no longer than SCRUBBED_READ_MAX, ended before the word or the quoted region that crosses that length. */
function cutBetweenWords(text) {
	if (text.length <= SCRUBBED_READ_MAX) return text;
	// Two more than the length says whether a region crosses it, an escape at its end included; the expression overflows the stack on a
	// region of many millions of escapes.
	const start = text.slice(0, SCRUBBED_READ_MAX + 2);
	QUOTED.lastIndex = 0;
	for (let m = QUOTED.exec(start); m !== null && m.index < SCRUBBED_READ_MAX; m = QUOTED.exec(start)) {
		const end = m.index + 1 + m[1].length;
		if (end > SCRUBBED_READ_MAX) return text.slice(0, m.index);
		// Every quote opens a region here, a closing one too, as in `takeUserinfo`.
		QUOTED.lastIndex = end;
	}
	let end = SCRUBBED_READ_MAX;
	while (end > 0 && /[^\s"'`<>]/.test(text[end - 1])) end--;
	return text.slice(0, end);
}

/** Where the last `@` of a quoted region stands that no backslash escapes, or -1. */
function lastPlainAt(region) {
	let at = -1;
	for (let i = 0; i < region.length; i++) {
		if (region[i] === "\\") i++;
		else if (region[i] === "@") at = i;
	}
	return at;
}

/** The two userinfo rules over `text`; `remember(taken, scheme)` answers what stands in a match's place. */
function takeUserinfo(text, remember) {
	const take = (piece, at) => remember(piece.slice(0, at + 1), SCHEME.exec(piece)?.[0]) + piece.slice(at + 1);
	let out = "";
	let from = 0;
	QUOTED.lastIndex = 0;
	for (let m = QUOTED.exec(text); m !== null; m = QUOTED.exec(text)) {
		const at = lastPlainAt(m[1]);
		// The quote that closes a region may open the next one: a message with an odd quote in it would else hide what follows.
		const end = m.index + 1 + m[1].length;
		out += `${text.slice(from, m.index)}"${at === -1 ? m[1] : take(m[1], at)}`;
		from = QUOTED.lastIndex = end;
	}
	return (out + text.slice(from)).replace(RUN, (run) => {
		const at = run.lastIndexOf("@");
		return at === -1 ? run : take(run, at);
	});
}

/** `text` up to where its capped form ends, with each quoted fragment of what was `taken` out of it gone too. */
function takeEchoes(text, taken) {
	let out = "";
	let from = 0;
	QUOTED.lastIndex = 0;
	// Past the cap nothing is shown, so nothing is looked up: many fragments beside many credentials took the square of the text.
	for (let m = QUOTED.exec(text); m !== null && out.length + m.index - from <= SCRUBBED_MAX; m = QUOTED.exec(text)) {
		out += text.slice(from, m.index);
		const echoed = m[2] !== "" && m[1].length >= MIN_ECHOED && taken.some((t) => t.includes(m[1].slice(0, ECHOED_READ)));
		out += echoed ? '"[redacted]"' : m[0];
		from = m.index + m[0].length;
	}
	return out + text.slice(from);
}

/**
 * A subprocess's message with anything in a userinfo position, and any home-directory account, replaced.
 *
 * TWO PASSES, because one is not enough against a MEASURED error. Go's URL parser quotes the offending
 * fragment a second time in its own words: `parse "ssh://bob:pa?ss@remote": invalid port ":pa" after host`.
 * The first pass takes the userinfo inside the URL and leaves `":pa"` standing beside it. So whatever the
 * first pass removed is treated as a known secret for the rest of the string, and any QUOTED region that is
 * a substring of it goes too.
 *
 * QUOTED regions only, and a length floor, because the safe direction here has a cost: a one-character
 * password would otherwise redact every occurrence of that character and destroy the diagnosis this file
 * exists to preserve. A fragment shorter than two characters, or one echoed UNQUOTED, survives -- stated
 * rather than claimed away, and neither runtime is known to echo one that way.
 */
export function scrubCredentials(value) {
	if (typeof value !== "string" || value === "") return "unknown";
	const taken = [];
	const remember = (m, scheme) => {
		taken.push(m);
		return `${scheme ?? ""}[redacted]@`;
	};
	const read = cutBetweenWords(value);
	let out = takeUserinfo(read, remember).replace(POSIX_HOME, "$1[redacted]").replace(WINDOWS_HOME, "$1[redacted]");
	if (taken.length > 0) out = takeEchoes(out, taken);
	if (read !== value && out.length <= SCRUBBED_MAX) out += "\u2026";
	return out.length > SCRUBBED_MAX ? `${out.slice(0, SCRUBBED_MAX)}\u2026` : out;
}
