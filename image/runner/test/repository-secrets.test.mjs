import assert from "node:assert/strict";
import { test } from "node:test";
import { holdingBack, holdsSecretsByName, withoutKeys } from "../src/repository-secrets.mjs";

// What of a repository a draft's provider is never sent (issue #1358 part 2): files that hold secrets by their name, and a key's shape anywhere else.

const key = (kind = "RSA ") => `-----BEGIN ${kind}PRIVATE KEY-----\n${"QUJD".repeat(20)}\n-----END ${kind}PRIVATE KEY-----`;
const TOKEN = `ghp_${"a1B2".repeat(9)}`;

test("a file that holds secrets by its name is one wherever it stands and however it is written; its example and a public key are not", () => {
	for (const path of [".env", "app/.env", ".ENV.local", ".env.production", ".env.example.local", "prod.env", "certs/server.pem", "server.KEY", "a/id_rsa", "id_ed25519", "id_ecdsa_sk", "ID_RSA.old", "id_rsa-web", "id_deploy", ".npmrc", "web/.netrc", "credentials", ".aws/credentials", "credentials.json", "Credentials-prod.yml", "credentials.prod.json", "credentials_old.txt", "store.p12", "x.pfx", ".git-credentials", ".pypirc", ".envrc", ".env-prod", "AuthKey_1.p8", "terraform.tfvars", "prod.auto.tfvars.json", "terraform.tfstate", "terraform.tfstate.backup"]) assert.equal(holdsSecretsByName(path), true, path);
	for (const path of [".env.example", ".env-example", "main.tf", "tfvars.md", "p8.txt", "env.js", "app.env.ts", ".envrc.md", "src/environment.ts", "id_rsa.pub", "docs/keys.md", "keyboard.js", "src/credential.ts", "src/credentials.ts", "credentials.test.mjs", "credentials-view.tsx", "credentials.d.ts", "credentials.md", "id_map.ts", "src/id_generator.py", "id_rsa_test.pub", "id_rsamap.go", "README.md", "pem.txt", "npmrc.md", "grid_rsa"]) assert.equal(holdsSecretsByName(path), false, path);
});

test("a key's or a token's shape is taken out, whole, also where it is cut off or holds a character nobody sees; ordinary code stays as it is", () => {
	for (const kind of ["", "RSA ", "EC ", "OPENSSH ", "ENCRYPTED "]) assert.equal(withoutKeys(`before\n${key(kind)}\nafter`), "before\n[redacted]\nafter", kind);
	assert.equal(withoutKeys(`a ${key().slice(0, 60)}`), "a [redacted]", "a block with no end goes to the end");
	assert.equal(withoutKeys(`${key()} x ${key("EC ")}`), "[redacted] x [redacted]");
	assert.equal(withoutKeys(`token = "${TOKEN}"`), 'token = "[redacted]"');
	assert.equal(withoutKeys(`token = "${TOKEN.slice(0, 12)}​${TOKEN.slice(12)}"`), 'token = "[redacted]"');
	assert.equal(withoutKeys("postgres://ops:hunter22@db.lan/app"), "postgres://[redacted]@db.lan/app");
	for (const text of ["const key = loadKey();\n", "import { env } from './env';", "-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----", "see https://example.org/a?b=c", "ghp_short", "naïve ‌ joiner"]) assert.equal(withoutKeys(text), text);
});

test("no text of a repository makes the rules slow: 256 KB of any worst case takes a moment (issue #1360)", () => {
	for (const unit of ["a.", "a-", "a", "sk-", "eyJ", "eyJaaaaaaaa.", "authorization:", "authorization: ", "bearer ", " ", "://", "a://u", "@", "-----BEGIN ", "-----BEGIN PRIVATE KEY-----", "a.\n"]) for (const tail of ["", " x"]) {
		const text = unit.repeat(Math.ceil((256 * 1024) / unit.length)) + tail;
		const began = performance.now();
		withoutKeys(text);
		const took = performance.now() - began;
		assert.ok(took < 1000, `${JSON.stringify([unit, tail])}: ${Math.round(took)} ms`);
	}
	assert.equal(withoutKeys(`x${"-very".repeat(20)}://ops:hunter22@db.lan`), `x${"-very".repeat(20)}://[redacted]@db.lan`);
});

test("a reader that holds back names no such file, opens none, and says that it did without saying what", () => {
	const files = { "README.md": `# Web\ntoken ${TOKEN}\n`, ".env": "A=1", "src/a.js": "export const a = 1;\n", [`docs/${TOKEN}.md`]: "x" };
	const opened = [];
	const of = (names) => holdingBack({ list: () => ({ paths: names, partial: false }), read: (path) => { opened.push(path); return files[path]; } });
	const plain = of(["src/a.js"]);
	assert.deepEqual([plain.list(), plain.read("src/a.js"), plain.held()], [{ paths: ["src/a.js"], partial: false }, files["src/a.js"], false]);
	const named = of(Object.keys(files).slice(0, 3));
	assert.deepEqual([named.list().paths, named.held()], [["README.md", "src/a.js"], true]);
	const asked = of([]);
	assert.throws(() => asked.read(".env"), /^Error: source-unavailable$/);
	assert.deepEqual([asked.held(), opened], [true, ["src/a.js"]], "the file is not opened");
	const text = of([]);
	assert.deepEqual([text.read("README.md"), text.held()], ["# Web\ntoken [redacted]\n", true]);
	assert.deepEqual(of([`docs/${TOKEN}.md`]).list().paths, ["docs/[redacted].md"], "the file list's names are text too");
});
