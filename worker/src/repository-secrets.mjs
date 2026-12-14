/**
 * Which files hold secrets by their name (issue #1358, `INT-TASK-DRAFTS`, `DES-FOLDER-TASK`). One list with the image's
 * (`image/runner/src/repository-secrets.mjs`), which keeps them from a draft's provider; here they are kept out of the copy of a
 * person's uncommitted work, whether git ignores them or not. The worker does not ship the image, so the list is written twice and a test
 * holds the two equal.
 *
 * It bounds an accident. A key in a file with an ordinary name is not seen, so the form and the preview name every file that goes along.
 */

/** Names, in any case, of files that hold secrets: each a whole name. `.env.example` and a public key hold none. */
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
