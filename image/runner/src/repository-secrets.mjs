/**
 * What of a repository never goes to a model that only drafts a task (issue #1358 part 2, `INT-TASK-DRAFTS`): a key someone committed.
 * A run of the repository reads its files as a person would and is the repository's own; a draft is asked for by whoever may press
 * the button, and its provider is told of nothing that looks like a key.
 *
 *   - a file that holds secrets by its name (`SECRET_FILE_NAMES`, the one list) is never opened, and no list names it;
 *   - in anything else, a name in the file list, the README, a skill's description, a file read and a line found, what has a key's or a token's
 *     shape is taken out. The shapes are the worker's redactor's (redact-secrets.mjs, doctor-results.mjs), which the person's words
 *     are judged by too; the image does not ship the worker, so they are copied here and held equal by a worker test.
 *
 * It bounds an accident. A key in a shape nobody knows, in a file with an ordinary name, is not seen.
 */

/**
 * Names, in any case, of files that hold secrets: each a whole name. `.env.example` and a public key hold none, nor does source that only has
 * such a word in its name (`id_map.ts`, `credentials.ts`): a key in one is taken out by its shape, as in any other file.
 */
export const SECRET_FILE_NAMES = Object.freeze([
	/^\.env(?:rc|[.-](?!example$).+)?$/i,
	/\.env$/i,
	/\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx)$/i,
	/\.(?:tfvars(?:\.json)?|tfstate(?:\..+)?)$/i,
	// A key by ssh's own names, whatever follows; and one a person named, which has no extension.
	/^id_(?!.*\.pub$)(?:(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?(?:[._-].*)?|[^.]+)$/i,
	// With no extension, or a data file's: `credentials`, `credentials-prod.yml`, `credentials.prod.json`.
	/^credentials(?:[_-][\w-]*|\.[\w-]+(?=\.))?(?:\.(?:json|ya?ml|toml|ini|csv|xml|txt))?$/i,
	/^\.(?:npmrc|netrc|pypirc|pgpass|git-credentials|htpasswd|dockercfg)$/i,
	/^_netrc$/i,
]);
/** Whether the file at `path` holds secrets by its name. */
export const holdsSecretsByName = (path) => {
	const name = String(path).split("/").at(-1);
	return SECRET_FILE_NAMES.some((re) => re.test(name));
};

export const REDACTED = "[redacted]";
/** The worker's `TOKEN_SHAPES` and `PUBLISH_TOKEN_SHAPES`. */
export const TOKEN_SHAPES = Object.freeze([
	/(?<![A-Za-z0-9_])gh[pousr]_[A-Za-z0-9]{16,}/g,
	/(?<![A-Za-z0-9_])github_pat_[A-Za-z0-9_]{16,}/g,
	/(?<![A-Za-z0-9_])glpat-[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9_])sk-ant-[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9_])xox[bp]-[A-Za-z0-9-]{10,}/g,
	/(?<![A-Za-z0-9_])pdc_[A-Za-z0-9_-]{16,}/g,
	/(?<![A-Za-z0-9])AKIA[0-9A-Z]{16}(?![0-9A-Z])/g,
	/(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
	/(?<![A-Za-z0-9_])AIza[0-9A-Za-z_-]{28,}/g,
	/(?<![A-Za-z0-9_])hf_[A-Za-z0-9]{20,}/g,
	/(?<![A-Za-z0-9_])npm_[A-Za-z0-9]{20,}/g,
]);
/** The worker's header, bearer and address rules, each with what stays of a match. */
export const HEADER_SHAPES = Object.freeze([
	[/(authorization["']?\s*[:=]\s*["']?)([A-Za-z][A-Za-z0-9_-]*)(\s+["']?)([^\s"',;]+)/gi, (_, head, scheme, gap) => `${head}${scheme}${gap}${REDACTED}`],
	[/(authorization["']?\s*[:=]\s*["']?)([^\s"',;]{1024,}|[^\s"',;]{8,1023}(?=\s*(?:["',;]|$)))/gim, (_, head) => `${head}${REDACTED}`],
	[/(\bbearer\s+)([A-Za-z0-9._~+/=-]{8,})/gi, (_, head) => `${head}${REDACTED}`],
	[/([a-z0-9+.-]:\/\/)[^\s/?#"'`<>]*@/gi, (_, scheme) => `${scheme}${REDACTED}@`],
]);
/** A private key's block, to its end or, where that is cut off, to the text's. */
const PRIVATE_KEY = /-----BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----|$)/g;
/** What draws nothing, the worker's `withoutUnseen`: a key with one in it is a key to whoever reads it. */
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\ufffc\u05c2]/gu;

function redact(text) {
	let out = text.replace(PRIVATE_KEY, REDACTED);
	for (const [shape, keeps] of HEADER_SHAPES) out = out.replace(shape, keeps);
	for (const shape of TOKEN_SHAPES) out = out.replace(shape, REDACTED);
	return out;
}
/** `text` with the keys and tokens in it taken out, judged as it is read (the worker's `redactAsRead`). */
export function withoutKeys(text) {
	const read = text.replace(UNSEEN, "");
	const safe = redact(read);
	return safe === read ? redact(text) : safe;
}

/**
 * A repository's reader (repository-reader.mjs) with the above held back. `held()` says whether anything was: that a file was left
 * out or something taken out of a text, and not what or where.
 */
export function holdingBack(reader) {
	let held = false;
	const clean = (text) => {
		const safe = withoutKeys(text);
		if (safe !== text) held = true;
		return safe;
	};
	return {
		held: () => held,
		list(prefix) {
			const { paths, partial } = reader.list(prefix);
			const shown = paths.filter((path) => !holdsSecretsByName(path));
			if (shown.length < paths.length) held = true;
			return { paths: shown.map(clean), partial };
		},
		read(path) {
			if (holdsSecretsByName(path)) {
				held = true;
				throw new Error("source-unavailable");
			}
			return clean(reader.read(path));
		},
	};
}
