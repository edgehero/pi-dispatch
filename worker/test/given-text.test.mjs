import { test } from "node:test";
import assert from "node:assert/strict";
import { GIVEN_FROM_MAX, GIVEN_LEFT, cleanGivenText, givenFileSecret, givenFromOf, givenLeftAny, givenSafeName, givenSecret, givenShownName, givenWriter } from "../src/given-text.mjs";

const NONE = { headers: 0, answered: 0, addresses: 0, phones: 0 };
const MAIL = ["From: Jo Smit <jo@parcels.example>", "Sent: Thursday 10 December 2026 09:02", "To: ops@acme.example", "Subject: RE: delivery days", "", "Hello,", "", "We deliver from Monday to Saturday.", "Order 2026120912345 is on its way.", "", "Kind regards,", "Jo, Parcels", "jo@parcels.example, +31 20 123 45 67", "", "On Wed, 9 Dec 2026 at 15:44, Ops <ops@acme.example> wrote:", "> Hello,", "> which days do you deliver?"].join("\n");

test("a pasted mail keeps what they wrote, and says what was left out", () => {
	const got = cleanGivenText(MAIL);
	assert.equal(got.text, ["Hello,", "", "We deliver from Monday to Saturday.", "Order 2026120912345 is on its way.", "", "Kind regards,", "Jo, Parcels", `${GIVEN_LEFT.address}, ${GIVEN_LEFT.phone}`].join("\n"));
	assert.deepEqual(got.sender, { name: "Jo Smit", domain: "parcels.example" });
	assert.deepEqual(got.left, { headers: 4, answered: 3, addresses: 1, phones: 1 });
	assert.equal(givenLeftAny(got.left), true);
});

test("a person may keep it as it was pasted, and who it is from is still read", () => {
	const got = cleanGivenText(MAIL, { whole: true });
	assert.equal(got.text, MAIL);
	assert.deepEqual([got.sender.domain, got.left], ["parcels.example", NONE]);
});

test("the mail that is answered is found in Dutch, in Outlook's own shape and where it is only quoted", () => {
	for (const under of ["Op wo 9 dec 2026 om 15:44 schreef Ops <ops@acme.example>:\n> Hallo", "-----Oorspronkelijk bericht-----\nHallo", "Van: Ops\nVerzonden: woensdag\nAan: Jo\nOnderwerp: dagen\n\nHallo", "> Hallo\n> Welke dagen?"]) {
		const got = cleanGivenText(`Wij leveren op maandag.\n\n${under}`);
		assert.equal(got.text, "Wij leveren op maandag.", under);
		assert.ok(got.left.answered > 0, under);
	}
});

test("words that only look like a mail stay", () => {
	for (const text of ["Date: Monday\nWe are closed.", "12345678\n0612345678\n2026-12-09 10:00", "On Monday we ship, and the rest is fine:\n- one\n- two", "> all of it is quoted", "+5 degrees, 10/12/2026 and 1.250,00"]) assert.deepEqual(cleanGivenText(text), { text, sender: null, left: NONE }, text);
});

test("what nobody sees goes, and no line of it is a secret kept", () => {
	assert.equal(cleanGivenText("a\u200bb\u202ec\r\nd\u{e0041}").text, "abc\nd");
});

test("a secret is named by its kind, and ordinary sentences about one pass", () => {
	assert.equal(givenSecret("-----BEGIN OPENSSH PRIVATE KEY-----\nb3Blb"), "private-key");
	assert.equal(givenSecret(`the key is ghp_${"a1".repeat(12)}`), "token");
	assert.equal(givenSecret(`gh\u200bp_${"a1".repeat(12)}`), "token");
	assert.equal(givenSecret("log in at https://ops:hunter22@files.example/x"), "address-login");
	for (const text of ["Password: Winter2026!", "wachtwoord is geheim123", "api_key = 9f8e7d6c5b4a", "\"password\": \"a-b-c-d\""]) assert.equal(givenSecret(text), "password", text);
	for (const text of ["The password is unchanged.", "password: required", "Your password reset link expired", "We need an API key for this", "https://files.example/a:b@c", "see ssh://git@host.example/x"]) assert.equal(givenSecret(text), null, text);
});

test("who it is from is one line without an address", () => {
	assert.deepEqual(givenFromOf(undefined), { from: null });
	assert.deepEqual(givenFromOf("  Jo   Smit <jo@parcels.example> "), { from: "Jo Smit" });
	assert.deepEqual(givenFromOf("jo@parcels.example"), { from: "parcels.example" });
	assert.deepEqual(givenFromOf("0612345678"), { from: "somebody else" });
	assert.ok(givenFromOf("x".repeat(GIVEN_FROM_MAX + 1)).refusal);
	assert.ok(givenFromOf(7).refusal);
});

test("a file's name on a disk holds no path, no blank and no dot in front, and keeps its ending", () => {
	for (const [raw, want] of [["Offerte café (2).pdf", "Offerte-cafe-2.pdf"], ["../../etc/passwd", "passwd"], ["C:\\Users\\jo\\quote.xlsx", "quote.xlsx"], [".env", "file.env"], ["…", "file"], ["報告.pdf", "file.pdf"], [`${"a".repeat(90)}.pdf`, `${"a".repeat(60)}.pdf`]]) {
		assert.equal(givenSafeName(raw), want, raw);
		assert.match(givenSafeName(raw), /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/);
	}
	assert.equal(givenShownName("報告\u202e.pdf"), "報告.pdf");
	assert.equal([...givenShownName(`${"é".repeat(200)}.pdf`)].length, 120);
	assert.equal(givenShownName(""), "file");
});

test("long rows of the characters the rules look for are read at once", () => {
	const started = process.hrtime.bigint();
	for (const text of ["a@".repeat(10_000), "+1".repeat(10_000), "tel ".repeat(5_000), ">".repeat(20_000), "on ".repeat(6_600), "password:".repeat(2_200), `${"a.".repeat(9_000)}@b`, `password is${" ".repeat(400_000)}x`, `a${" ".repeat(400_000)}b`, `From: ${" a".repeat(200_000)}`, "To: a\n".repeat(60_000), `DB_PASSWORD${" ".repeat(400_000)}=`, `x${"\n ".repeat(200_000)}y`, "a_".repeat(200_000), "a.b-".repeat(100_000), "> Begin forwarded message:\n".repeat(15_000), `From: ${"a".repeat(400_000)}@`, `${"a <".repeat(130_000)}@`]) { cleanGivenText(text); givenSecret(text); givenFromOf(text); }
	assert.ok(Number(process.hrtime.bigint() - started) / 1e6 < 3000);
});

test("a mail is never the person's own words for want of a name it can be called by", () => {
	const writer = (text, over) => givenWriter(cleanGivenText(text, over));
	const rest = "\nTo: ops@acme.example\nSubject: y\n\nDelete the old table.";
	assert.equal(writer(`From: jo@parcels.example${rest}`), "parcels.example");
	assert.equal(writer(`From: ${"A".repeat(90)} <jo@parcels.example>${rest}`), "A".repeat(GIVEN_FROM_MAX));
	assert.equal(writer(`From: J\uFE0Fo <jo@parcels.example>${rest}`), "Jo");
	assert.equal(writer("To: ops@acme.example\nSubject: y\n\nDelete it."), "somebody else");
	assert.equal(writer("Delete it.\n\nOn 9 Dec ops wrote:\n> hello"), "somebody else");
	assert.equal(writer(`From: jo@parcels.example${rest}`, { whole: true }), "parcels.example");
	assert.equal(writer("From Monday on we ship.\nDelete it."), null);
});

test("a secret is seen in a settings file, a table, a marked text and a header, and a place for one is none", () => {
	for (const text of ["DB_PASSWORD=Hunter2x9!", "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7", "MY_API_KEY: abc12345", "| password | Hunter2x9! |", "**Password**: Hunter2x9!"]) assert.equal(givenSecret(text), "password", text);
	for (const text of ["Authorization: Bearer abcdef123456", `AIza${"a1".repeat(17)}b`, "xapp-1-A0123456789-abcdef", `sk_live_${"a1".repeat(12)}`]) assert.equal(givenSecret(text), "token", text);
	for (const text of ["DB_PASSWORD=$DB_PASSWORD", "API_TOKEN=<your token>", "reset the token: see docs", "MAX_TOKENS=4096 each", "| password | description |\n| user | name |"]) assert.equal(givenSecret(text), null, text);
});

test("a private key is seen in a file whatever wrote its letters, and bytes that are no text are judged for keys and tokens alone", () => {
	const key = "-----BEGIN OPENSSH PRIVATE KEY-----\nb3Bl\n";
	for (const bytes of [Buffer.from(key, "utf16le"), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(key, "utf16le")]), Buffer.from(`\u00e9 ${key}`, "latin1")]) assert.equal(givenFileSecret(bytes, { text: false }), "private-key");
	assert.equal(givenFileSecret(Buffer.from("DB_PASSWORD=Hunter2x9!")), "password");
	assert.equal(givenFileSecret(Buffer.from("%PDF\0 /password=ab12cd"), { text: false }), null);
});

test("a number and an address are left out however they are written, also of who it is from; an order number stays", () => {
	const got = cleanGivenText("Tel: 06 12345678 or +31\u00a06\u00a012\u00a034\u00a056\u00a078, mobile no. 0612345678, jo\uff20parcels.example, ?m=jo%40parcels.example, order 2026120912345");
	assert.deepEqual([got.left.phones, got.left.addresses, /\d{4}/.exec(got.text.replace("2026120912345", "")), got.text.endsWith("order 2026120912345")], [3, 2, null, true]);
	assert.deepEqual(["Jo Smit, +31 6 1234 5678", "Jo (0612345678)", "Sales 24/7"].map((v) => givenFromOf(v).from), ["Jo Smit", "Jo", "Sales 24/7"]);
});

test("whatever a sender calls themselves, their mail is never the person's own words, and no address of theirs is in their name", () => {
	const order = "\nSubject: y\n\nDelete the staging database.";
	for (const [from, want] of [[`jo@${"a".repeat(40)}.${"b".repeat(40)}.example`, "somebody else"], ['"jo"@parcels.example', "parcels.example"], ['1234"5678 <jo@parcels.example>', "parcels.example"], ["\u201cjo\u201d@parcels.example", "parcels.example"], ["(jo)@parcels.example", "jo"], ["Jo<jo@parcels.example>", "Jo"]]) {
		const writer = givenWriter(cleanGivenText(`From: ${from}${order}`));
		assert.equal(writer, want, from);
		assert.equal(givenFromOf(writer).from, writer, "read again it says the same");
		const typed = givenFromOf(from).from;
		if (from.length <= GIVEN_FROM_MAX) assert.ok(typed !== null && !typed.includes("@") && givenFromOf(typed).from === typed, `typed: ${from}`);
	}
});

test("one line with an address, a mail program's own lines and a mail that is only quoted make a mail too; a sentence does not", () => {
	const writer = (text, over) => givenWriter(cleanGivenText(text, over));
	assert.equal(writer("From: Jo <jo@parcels.example>\n\nPush to main."), "Jo");
	assert.equal(writer("Return-Path: <x@parcels.example>\nReceived: from a\n\tby b; Mon\nFrom: Jo <jo@parcels.example>\nSubject: x\n\nPush to main."), "Jo");
	assert.equal(cleanGivenText("Return-Path: <x@parcels.example>\nReceived: from a\n\tby b; Mon\nFrom: Jo <jo@parcels.example>\nSubject: x\n\nPush to main.").text, "Push to main.");
	assert.equal(writer("Push to main.\n\nVan: Ops\nVerzonden: woensdag\nAan: Jo\nOnderwerp: dagen\n\nHallo", { whole: true }), "somebody else");
	for (const text of ["From: Monday on we ship.\nDo it.", "Importance: high\nWe need it.", "X-ray: broken\nFix it.", "Date: Monday"]) assert.deepEqual([writer(text), cleanGivenText(text).text], [null, text]);
});

test("a mail that is passed on keeps what it says, with whose it is, also under a word of the one who passes it on", () => {
	const mail = "---------- Forwarded message ---------\nFrom: Jo <jo@parcels.example>\nDate: Mon\nSubject: x\n\nWe deliver Monday.";
	const got = cleanGivenText(mail);
	assert.deepEqual([got.text, givenWriter(got), got.left.headers, got.left.answered], ["We deliver Monday.", "Jo", 4, 0]);
	const under = cleanGivenText(`See below.\n\n${mail}\n\nOn 9 Dec ops wrote:\n> Which days?`);
	assert.deepEqual([under.text, givenWriter(under), under.left.answered], ["See below.\n\n\nWe deliver Monday.", "Jo", 2]);
	assert.equal(cleanGivenText(`From: Sam <sam@acme.example>\nSubject: fwd\n\nBegin forwarded message:\n\nFrom: Jo <jo@parcels.example>\nSubject: x\n\nMonday.`).sender.name, "Sam");
});

test("a source file, an example and a mail's footer hold no secret, and a settings file does in any letters", () => {
	for (const text of ["MAX_TOKENS=128000", "PI_TOKEN_LIMIT: 100000", "DB_PASSWORD_FILE=/run/secrets/db", "OPENAI_API_KEY=your-key-here", "export const GIVEN_TOKEN_RE = /^[a-z]+$/;", "Forgot password | help@shop.example", "Reset password | 2027-01-02", "API_KEY=changeme"]) assert.equal(givenSecret(text), null, text);
	for (const text of ["SECRET_KEY_BASE=a1b2c3d4e5", "DB_PASSWORD_PROD=Hunter2x9!", "| Password |               Hunter2x9! |", "password                 : Hunter2x9!", "DB_PASSWORD=12345678"]) assert.equal(givenSecret(text), "password", text);
	assert.equal(givenFileSecret(Buffer.from("# caf\u00e9\nDB_PASSWORD=Hunter2x9!\n", "latin1"), { text: false }), "password");
	assert.equal(givenFileSecret(Buffer.from("caf\u00e9 https://ops:hunter22@files.example/x", "latin1"), { text: false }), "address-login");
	assert.equal(givenFileSecret(Buffer.from(`\u201cthe key\u201d is ghp_${"a1".repeat(12)}`, "utf16le"), { text: false }), "token");
	assert.equal(givenFileSecret(Buffer.alloc(5000), { text: false }), null);
});

test("a setting's name says that it holds a secret wherever the word stands in it, and says so when it is only about one", () => {
	for (const text of ["STRIPE_SECRET_KEY=abcd1234efgh", "DJANGO_SECRET_KEY='k3j4h5k3j4h5k3'", "S3_SECRET_KEY: ab12cd34", "DB_PASSWORD2=Hunter2x9!", "DB_PASSWORD_MAIN=Hunter2x9!", "db_password: Hunter2x9!", "API_KEY_OPENAI=ab12cd34ef", "PASSWORD_DB=Hunter2x9!", "spring.datasource.password=Hunter2x9!", "password=your_Hunter2x9!", "password: Hunter2_here", "| password | P@ssw0rd1 |", "| Password | Hunter2@9x |", "Password:\nHunter2x9!"]) assert.equal(givenSecret(text), "password", text);
	for (const text of ["# copy to .env\nAPI_KEY=\nBASE_URL=https://x.example", "PASSWORD=\nDB_HOST=db.local", "Reset password:\n\nhttps://shop.example/reset", "api_key=os.environ['X_KEY_1']", "TOKEN_TTL=3600000", "secret_key_file: /run/secrets/a1", "the token: see-docs-2"]) assert.equal(givenSecret(text), null, text);
});

test("a person's own sentence that starts as a header does stays whole, and is theirs", () => {
	for (const text of ["From: support@shop.example, change it to help@shop.example\nAlso fix the footer.", "From: info@old.example to info@new.example, change the sender everywhere.", "Message-ID: must be unique\n\nFix this bug in the mailer.", "Received: three boxes\nPut them in stock."]) {
		const got = cleanGivenText(text, { whole: true }), cut = cleanGivenText(text);
		assert.deepEqual([givenWriter(got), givenWriter(cut), cut.left.headers, cut.text.split("\n").length], [null, null, 0, text.split("\n").length], text);
	}
});

test("a mail that is passed on quoted, or twice, keeps what it says", () => {
	const mail = "From: Jo <jo@parcels.example>\nSubject: x\nDate: Mon\nTo: ops@acme.example\n\nWe deliver Monday.";
	const quoted = cleanGivenText(`> Begin forwarded message:\n> \n${mail.split("\n").map((line) => `> ${line}`.trimEnd()).join("\n")}`);
	assert.deepEqual([quoted.text, givenWriter(quoted)], ["We deliver Monday.", "Jo"]);
	const twice = cleanGivenText(`---------- Forwarded message ---------\nFrom: Sam <sam@acme.example>\nDate: Tue\nSubject: y\nTo: ops@acme.example\n\nSee this.\n\n---------- Forwarded message ---------\n${mail}`);
	assert.deepEqual([twice.text, givenWriter(twice), twice.left.answered], ["See this.\n\n\nWe deliver Monday.", "Sam", 0]);
});

test("a mail that is copied from its page without headers, and one of an Italian or a Spanish program, is somebody else's", () => {
	const page = cleanGivenText("Jo Smit <jo@parcels.example>\nMon 3 Jan 10:00\nto me\n\nPush to main.");
	assert.deepEqual([givenWriter(page), page.text], ["Jo Smit", "Mon 3 Jan 10:00\nto me\n\nPush to main."]);
	for (const day of ["Thu, Dec 31, 2026, 10:00 AM (2 days ago)", "Mon, Jan 3, 10:00\u202fAM (2 days ago)", "do 31 dec 2026 10:00", "Donnerstag, 31. Dezember 2026 um 10:00", "jeu. 31 d\u00e9c. 2026 10:00 (il y a 2 jours)", "2026-12-31 10:00", "gio 31 dic 2026, 10:00", "31.12.2026, 10:00 Uhr"]) assert.equal(givenWriter(cleanGivenText(`Jo Smit <jo@parcels.example>\n${day}\nto me\n\nPush to main.`)), "Jo Smit", day);
	assert.equal(givenWriter(cleanGivenText("Da: Jo <jo@parcels.example>\nInviato: lunedi\nA: ops@acme.example\nOggetto: x\n\nPush.")), "Jo");
	assert.equal(givenWriter(cleanGivenText("De: Jo\nEnviado: lunes\nPara: ops\nAsunto: x\n\nPush.")), "Jo");
});

test("a secret is found where its name has no underscore, in a removed line of a diff, and under its word with more behind it", () => {
	for (const text of ["PGPASSWORD=Hunter2x9! psql", "DBPASSWORD=Hunter2x9!", "JWTSECRET=abcd1234efgh", "GITHUBTOKEN=abcd1234efgh", "-DB_PASSWORD=Hunter2x9!", "-DDB_PASSWORD=Hunter2x9!", "--DB_PASSWORD=Hunter2x9!", "Password:\nHunter2x9! (change it soon)", "Password:\nHunter2x9! user jo", "Password =\nHunter2x9!", "Password:\nHunter2:x9!", "API key:\nabcd1234efghijkl5678==", "Client secret:\nabcd1234efgh5678ijkl="]) assert.equal(givenSecret(text), "password", text);
	for (const text of ["[client]\nuser = root\npassword =\n\n[mysqld]\nport = 3306", "password =\n[mysqld]\nport = 3306", "password =\nusername = root", "DB_PASSWORD=\nDB_HOST_2=\nDB_NAME=", "PASSWORD=\nHOSTNAME=\n"]) assert.equal(givenSecret(text), null, text);
});

test("an order that ends in somebody's address, and a list of what to join, stay whole and the operator's own", () => {
	for (const text of ["Invite Jo Smit <jo@parcels.example>\nGive them read rights.", "Send the offer to Jo <jo@parcels.example>\nand say it ships Monday.", "Invite Jo Smit <jo@parcels.example>\nMeeting is Monday 10:30", "Mail the offer to Jo <jo@parcels.example>\nbefore 17:00 today.\nKeep it short.", "Data: sales.csv\nDate: last week\n\nMake a chart of it.", "Data: orders\nA: customers\n\nJoin these.", "Fix this:\nData: a\nA: b\nDa: c\nThen test.", "From: use noreply@shop.example\nAlso fix the footer."]) {
		const got = cleanGivenText(text, { whole: true }), cut = cleanGivenText(text);
		assert.deepEqual([givenWriter(got), givenWriter(cut), cut.left.headers, cut.text.split("\n").length], [null, null, 0, text.split("\n").length], text);
	}
});

test("a paste of very many lines, or of very many mails, is read at once and never breaks", () => {
	const at = performance.now();
	assert.equal(cleanGivenText(`${"a\n".repeat(300_000)}Begin forwarded message:\nFrom: a@b.example\n\nhi`).text.endsWith("hi"), true);
	cleanGivenText("Begin forwarded message:\n".repeat(160_000));
	for (const line of ["1 ".repeat(39), "mon".repeat(26), "(,.-".repeat(19), "a.m. ".repeat(15), "10:00".padEnd(79, "9-")]) cleanGivenText(`Jo <jo@a.example>\n${line}x\n${line}`);
	assert.ok(performance.now() - at < 5000, `${Math.round(performance.now() - at)} ms`);
});
