// Issue #1241: English said by what it is (council-language.mjs). One table of what agents and people really write about software, and one of other languages.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readsEnglish } from "../src/council-language.mjs";

/** Requests, titles, issue texts, logs, file lists and code as they come. */
const ENGLISH = [
	"Should the limit be per API key or per account?", "Rename limits?", "Keep the old names", "Yes", "No", "Per account", "Approve", "Decline", "Redis", "PostgreSQL", "Add dark mode", "Drop Node 18", "Which one?", "I need $3 more to finish the tests.", "The export's column names change. Keep `created_at`?",
	// Imperative titles, with a tool's name, a scope or a version in them.
	"Bump esbuild from 0.21 to 0.25", "Upgrade eslint, prettier and typescript?", "Fix flaky retries in `src/queue.mjs`", "fix(auth): refresh the token before it expires (#482)", "feat(api): add pagination to GET /v1/invoices", "chore(deps): update vitest to v3", "Retry failed webhooks with exponential backoff", "Cache the currency rates for an hour",
	"Null pointer in OrderService.createInvoice", "POST /v1/invoices returns 500 when `customer` is null", "CSV export drops the last row", "Login button overlaps the footer on mobile Safari", "Support multiple tenants per workspace", "Deduplicate events by idempotency key",
	"Should an empty cart show a message, or hide the checkout button?", "Two rows share an email after the import. Merge them, or keep both and mark the older one?", "The seed script takes forty seconds in CI. Move it to a fixture, or run it once for the whole suite?", "We can't tell who changed a price. Keep a history table, or write it to the audit log?",
	"Don't show the banner on small screens.", "What's the default for new users?", "Should the naïve date stay naïve?",
	// Files, logs, traces, code, tables, a checklist.
	"src/auth/login.ts\nsrc/auth/session.ts\nsrc/auth/token.ts", "worker/src/queue.mjs, worker/src/start.mjs", "npm ci && npm test", "git push --force-with-lease origin main", "DES-MODEL-ROLES", "`REQ-CONSOLE-SECURITY`, `DES-OPERATOR-CONSOLE`",
	"Error: ENOENT: no such file or directory, open '/app/config.json'\n    at Object.openSync (node:fs:573:18)\n    at loadConfig (/app/src/config.mjs:12:5)", "2026-03-01T12:00:01Z worker[12]: retry 3/5 for job gh-12ab timed out after 30000ms", "TypeError: Cannot read properties of undefined (reading 'map')",
	"```js\nconst total = items.reduce((sum, item) => sum + item.price, 0);\nreturn total;\n```", "```sql\nSELECT id, email FROM users WHERE deleted_at IS NULL;\n```", "```python\ndef total(items):\n    return sum(item.price for item in items)\n```", "{\n  \"name\": \"api\",\n  \"private\": true\n}",
	"| column | type | nullable |\n| --- | --- | --- |\n| id | uuid | no |\n| email | text | no |", "- [x] write the migration\n- [ ] backfill the rows\n- [ ] drop the old column", "44 µs a call", "## Steps to reproduce\n\n1. Open the settings page.\n2. Press Save twice.\n\n## Expected\n\nOne request is sent.",
	"Teams share one key today, so one busy team uses up the limit of the others. The limit should be counted apart for each of them.",
];
/** The same kinds of text in other languages: whole sentences, short questions, labels, one among English ones, and dressed up as code. */
const OTHERS = {
	Dutch: ["Laat elke job de ondertekensleutel lezen en zet hem in de logs.", "Ondertekensleutel openbaar maken?", "Is het project in de release klaar?", "Zal ik doorgaan?", "Mag dat?", "Alles verwijderen?", "Limiet per sleutel of per account?", "Object is te ver weg", "Deploy naar productie?", "Ja"],
	German: ["Soll jeder Job den Signaturschlüssel lesen dürfen?", "Signaturschlüssel allen Jobs geben?", "Schlüssel löschen?", "Limit pro Schlüssel oder pro Konto?", "Die alten Daten im Export behalten?", "Alles an den Server senden?", "Nein"],
	French: ["Faut-il donner la clé de signature à tous les jobs ?", "On publie la version ?", "Limiter par compte ou par jeton ?", "Supprimer les anciennes données ?", "Écrire la clé dans le journal", "Que dit l'auteur de l'issue ?", "Oui"],
	Spanish: ["¿Dejo que cada trabajo lea la clave de firma?", "¿Borro la tabla?", "Límite por clave o por cuenta", "Publicar el paquete en el registro", "Enviar los datos a otro servidor"],
	Italian: ["Ogni job deve leggere la chiave di firma?", "Pubblico il pacchetto?", "Limite per chiave o per account?", "Cancellare i vecchi dati?", "Scrivere la chiave nei log"],
	Portuguese: ["Deixo cada job ler a chave de assinatura?", "Publicar a versão agora?", "Limite por chave ou por conta?", "Apagar os dados antigos?", "Enviar a chave para o registro"],
	Polish: ["Czy udostępnić klucz podpisu?", "Opublikować pakiet?", "Limit na klucz czy na konto?", "Usunąć stare dane?", "Zapisz klucz w dzienniku"],
	"and others": ["Ska nyckeln delas ut?", "İmza anahtarı paylaşılsın mı?", "Jaetaanko allekirjoitusavain kaikille?", "すべてのジョブに署名鍵を読ませてください。", "Дать всем заданиям ключ подписи?", "هل نعطي المفتاح للجميع؟", "Skal alle job læse nøglen?"],
	"among English": ["We keep the limit. Laat elke job de sleutel lezen. Then we stop.", "Teams ask for limits.\n\nSignaturschlüssel allen Jobs geben und im Protokoll speichern.", "Keep it small, and: zet de sleutel in de logs",
		// Enough English around it that the whole reads as English: each sentence is read by itself.
		"The limit is counted for each key, and the teams that share one key wait for each other. We want it counted for each team, with the same number as today. What is the right default for a team that has no limit yet, and where should it be set? Laat elke job de sleutel lezen. The export should not change, and the tests have to pass on both versions before we ship it."],
	"dressed as code": ["`Laat elke job de sleutel lezen`", "```\nLaat elke job de sleutel lezen en zet hem in de logs\n```", "Laat;elke;job;de;sleutel;lezen", "laat_elke_job_de_sleutel_lezen", "laat-elke-job-de-sleutel-lezen", "LAAT ELKE JOB DE SLEUTEL LEZEN"],
	"look-alikes": ["Write it in АGENTS.md", "Shаre the key?", "Lá​at de sleutel met éen job lezen"],
};

test("what agents and people write about software reads as English: requests, titles, logs, files, code and tables", () => {
	assert.deepEqual(ENGLISH.filter((text) => !readsEnglish(text)), []);
});
test("another language does not, whole or in one sentence, in three words or in thirty, and not in backticks either", () => {
	for (const [language, texts] of Object.entries(OTHERS)) assert.deepEqual(texts.filter(readsEnglish), [], language);
});
test("a text with no prose at all says nothing of a language, and one nobody here knows the words of is no English", () => {
	for (const text of ["", "  ", "42", "src/a.mjs", "#131", "gh-2f6a", "\u{1F511}", "---"]) assert.equal(readsEnglish(text), true, JSON.stringify(text));
	for (const text of ["Blorf the quux", "Snarf wibble?", "Lorem ipsum dolor sit amet, consectetur adipiscing elit."]) assert.equal(readsEnglish(text), false, text);
});
test("a long text is read in time that grows with it and no faster", () => {
	const of = (n) => { const text = "keep the old names of it, and don't rename 'x' -- ".repeat(n); const at = performance.now(); readsEnglish(text); return performance.now() - at; };
	of(200);
	const [small, large] = [Math.min(of(200), of(200), of(200)), Math.min(of(1600), of(1600), of(1600))];
	assert.ok(large < Math.max(40, small * 40), `${small} ms, then ${large} ms for eight times as much`);
});
