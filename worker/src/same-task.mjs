/**
 * Looks like one you have (issue #1698, `DES-SAME-TASK`, `REQ-SAME-TASK`): whether a task a person is writing looks like one there is, by the words both
 * have. NO MODEL READS THEM, and nothing is paid: it is told in one sentence why each is there, which a person can judge at a glance.
 *
 * WHAT COUNTS. Words, but no common ones (`STOP`), none that many of the project's own titles have (`commonWordsOf`), and a word in another form is the
 * same word (`stemOf`: export, exports, exported). A file both name counts most. A task looks the same where most of its title is in the person's words, or
 * most of theirs in how it begins, or where both name a file and share a word of their titles beside it. Neither one word nor one file is ever enough: half a
 * project has it, and a long issue names twenty.
 *
 * WHAT GOES TO A FORGE is this module's too (`askedOf`): a few loose words and file names, never a sentence a person wrote.
 *
 * A leaf both sides import: the console compares the titles it has, the worker what the forge found, and one rule judges both.
 */

/** The most the page shows, and the most a forge is asked for of each repository. */
export const SAME_TASKS_SHOWN = 3;
export const SAME_TASKS_FOUND = 10;
/** The most words of a person's that are compared, and the most a forge is asked for at once: GitHub takes at most five ORs. */
export const SAME_WORDS_MAX = 40;
/** The most words that say nothing in a project (`commonWordsOf`) which go with them. */
export const SAME_COMMON_MAX = 60;
export const SAME_WORDS_ASKED = 6;
/** How much of a text is read, and how much of an issue's own: it begins with what it is about, and goes on with what everything else is about too. */
const TEXT_MAX = 8_192;
const ISSUE_START = 600;
/** The most files a text may name for one of them to say what it is about. */
const FILES_ABOUT = 6;
const WORD_MAX = 32;

/** Words that say nothing of what a task is about: English's own and what nearly every issue says, then the commonest of German, Dutch, French and Spanish. */
const STOP = new Set(`
a about above after again against all also although always am an and another any anyway are aren around as ask at away back be because been before being below between
both but by came can cannot come could couldn did didn do does doesn doing don done down during each either else enough etc even ever every everything few first for
from further get gets give given go goes going gone got had has hasn have haven having he her here hers him his how however if in instead into is isn it its itself
just keep kind know last least less let like little long look looks made make makes making many may maybe me might mine more most much must my need needs never new next no
nobody none nor not nothing now of off often on once one only onto or other our out over own part people per perhaps person place please put quite rather really right said
same say says second see seem seems seen set several shall she should shouldn show shows side since so some somebody someone something somewhere soon still such sure take
takes than that the their them then there these they thing things think this those though three through till time to today together too took two under until up upon us use
used user users uses using very want wants was wasn way we well went were weren what when where whether which while who whole whom whose why will with within without won
work works would wouldn write yes yet you your yours
add added adds bug bugs change changed changes feature fix fixed fixes improve issue issues problem problems request support task tasks todo update updated updates
alle alles aber als auch auf aus bei beim dann das dass dem den der des die dort durch ein eine einem einen einer eines fehler funktioniert geht gegen gibt habe haben hat hatte hier ich ihr immer ist
kann kein keine keinen können macht machen man mehr mein mit muss nach neu neue neuen neuer neues nicht nie noch nur ob oder ohne schon sehr sein sich sie sind soll sollte über und uns unter vom von vor
war waren warum wegen weil wenn werden wie wieder wir wird wurde zeigen zeigt zum zur
alleen altijd alweer bij daar dan dat deze dit door een ene fout gaat geeft geen geeft gegeven had hebben heeft het hier hoe hij ik jij kan kunnen maak maakt maar meer met mijn mis moet moeten naar niet nieuw
nieuwe nog nooit nu omdat onder ons onze ook opnieuw over steeds te toch toon toont tonen uit van vanaf veel voor waar waarom wanneer wat weer welke werd werden werkt wie wij wil worden wordt zal zelf zich zijn zonder zou
au aussi aux avec ce ces cet cette chez dans des donc dont du elle elles encore erreur est et être fait faire il ils jamais la le les leur mais mon ne nos notre nous ont ou où par pas pour quand que
quel quelle qui quoi sa ses sont sous sur toujours tous tout toute toutes très une vers votre vous
aquí con cuando de del desde donde el ella ellos entre eres es esa ese esta está están este esto funciona hace hacer hay la las lo los más mi muy nunca para pero por porque que quien se ser si siempre sin
sobre solo su sus también tiene todo todos una uno unos ya
`.split(/\s+/).filter((w) => w !== ""));

/** Endings by which a name with a dot in it is a file, so that a sentence without its space and a web address are none. */
const FILE_ENDINGS = "astro|bash|c|cc|cfg|cjs|conf|cpp|cs|css|csv|cts|env|ex|exs|go|gradle|graphql|h|hpp|htm|html|ini|java|jl|js|json|jsx|kt|less|lock|lua|m|md|mdx|mjs|mts|php|pl|plist|prisma|properties|proto|ps1|py|r|rb|rs|rst|sass|scala|scss|sh|sql|svelte|swift|tf|toml|ts|tsx|txt|vue|xml|yaml|yml|zig";
const FILE_RE = new RegExp(`(?<![\\p{L}\\p{N}._@/-])(?:[\\p{L}\\p{N}._@-]+/)*[\\p{L}\\p{N}_@-][\\p{L}\\p{N}._@-]*\\.(?:${FILE_ENDINGS})(?![\\p{L}\\p{N}/_-]|\\.[\\p{L}\\p{N}])`, "giu");

/** A file as two spellings of it compare: a path's own end is its name, so `ExportButton.tsx` is `src/export/ExportButton.tsx`. */
const nameOf = (path) => path.toLowerCase().split("/").at(-1);

/**
 * A word as its other forms compare: `exports`, `exported` and `exporting` are `export`, `clicking` and `clicked` `click`. Plain endings alone, and only
 * where a word of four letters stays: a rule that knows more words would also join more that are not the same.
 */
export function stemOf(word) {
	const root = rootOf(word);
	// `caching` and `cached` are `cache`: compared without its e, as `caches` and `cache` are below.
	return root === word ? word : root.replace(/e$/u, "");
}
/** A word without its plain ending, its own e kept: `notes` is `note`, so it is no `not`. */
function rootOf(word) {
	const end = /(?:ings?|ed|es|s)$/u.exec(word)?.[0] ?? "";
	if (end === "" || (end === "s" && /(?:ss|us|is)$/u.test(word))) return word;
	let stem = word.slice(0, -end.length);
	// `files` is `file` and `uses` is `use`: only the s goes there, but for `boxes` and `pushes`.
	if (end === "es" && !/(?:x|z|ch|sh|ss)$/u.test(stem)) stem = word.slice(0, -1);
	if (end !== "s" && end !== "es" && /([^aeiouls])\1$/u.test(stem)) stem = stem.slice(0, -1);
	return [...stem].length < (end === "s" || end === "es" ? 3 : 4) ? word : stem;
}
const bare = (word) => stemOf(word).replace(/e$/u, "");

/**
 * What a text says that can be compared: `{ words, files }`, `words` a Map of each word's stem to the word as it stands there first, `files` a Map of each
 * file's name to its longest path. A name written as one (`ExportButton`) is its words too. Numbers alone, and anything as long as a key, are none.
 */
export function wordsOf(text) {
	const files = new Map();
	const words = new Map();
	if (typeof text !== "string") return { words, files };
	const read = text.slice(0, TEXT_MAX).normalize("NFC").replace(/https?:\/\/\S+/giu, " ").replace(FILE_RE, (path) => {
		if (path.length <= 200) {
			const name = nameOf(path);
			if ((files.get(name) ?? "").length < path.length) files.set(name, path);
		}
		return " ";
	});
	for (const [token] of read.matchAll(/[\p{L}\p{N}]+(?:['\u2019][\p{L}]+)?/gu)) {
		const parts = token.replace(/['\u2019].*$/u, "").split(/(?<=\p{Ll})(?=\p{Lu})|(?<=\p{L})(?=\p{N})|(?<=\p{N})(?=\p{L})/u);
		for (const part of parts) {
			const word = part.toLowerCase();
			const length = [...word].length;
			if (length < 3 || length > WORD_MAX || /^\p{N}+$/u.test(word) || STOP.has(word) || STOP.has(rootOf(word))) continue;
			const stem = bare(word);
			if (!words.has(stem)) words.set(stem, word);
		}
	}
	return { words, files };
}

/** How many of a project's titles have a word before it says nothing there: a tenth of them, and never fewer than four. */
export function commonWordsOf(titles) {
	const count = new Map();
	for (const title of titles) for (const stem of wordsOf(title).words.keys()) count.set(stem, (count.get(stem) ?? 0) + 1);
	const most = Math.max(4, Math.ceil(titles.length / 10));
	return new Set([...count].filter(([, n]) => n >= most).map(([stem]) => stem));
}

/**
 * What is compared of a task being written: `{ title, words, files }`, `title` the stems of its first line, which say best what it is about: the title where
 * there is one, else the first sentence. `common` the words that say nothing in this project.
 */
export function taskSaid({ title = "", body = "" }, common = new Set()) {
	const first = wordsOf(firstOf({ title, body }));
	const all = wordsOf(`${title}\n${body}`);
	const keep = (stem) => !common.has(stem);
	const words = new Map([...first.words, ...all.words].filter(([stem]) => keep(stem)).slice(0, SAME_WORDS_MAX));
	return { title: new Set([...first.words.keys()].filter(keep)), words, files: all.files };
}

/** What was compared as plain lists, `{ title, words, files, common }`, for the ask a worker reads, and back (`saidOf`): every word as it stands, its stem worked out again. */
export const saidLists = (said, common = new Set()) => ({
	title: [...said.words].filter(([stem]) => said.title.has(stem)).map(([, word]) => word),
	words: [...said.words.values()], files: [...said.files.values()].slice(0, SAME_WORDS_MAX), common: [...common].slice(0, SAME_COMMON_MAX),
});
export const saidOf = ({ title, words, files, common = [] }) => ({
	said: { title: new Set(title.map(bare)), words: new Map(words.map((word) => [bare(word), word])), files: new Map(files.map((path) => [nameOf(path), path])) },
	common: new Set(common),
});

/** The first line of what a person writes: the title where there is one, else the first sentence. */
const firstOf = ({ title = "", body = "" }) => (typeof title === "string" && title.trim() !== "" ? title : (/^\s*[^\n]*?[.!?](?=\s|$)|^\s*[^\n]+/u.exec(typeof body === "string" ? body : "")?.[0] ?? ""));
const plainly = (text) => (text.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).join(" ");
/** Whether a title says word for word what the first line does, two words at least: the same task, though every one of them may be too common to look for. */
export function sameTitle(said, title) {
	const own = plainly(firstOf(said));
	return own.includes(" ") && own === plainly(title);
}

/** Words that a title may have or leave out and still say the same. No `not`, and no number: with one of those it says something else. */
const SMALL = new Set("a an the is are was were be been being it its this that these those".split(" "));
/** What stands around a word and says nothing of it: quotes and brackets on both sides, the marks of a sentence at its end. Every other sign is a part of it: `c++`, `<`, `!=`, `-5`, and so is one that stands alone. */
const AROUND = /^["'\u2018\u201c\u00ab([`]+|[)"'\u2019\u201d\u00bb\]`.,;:?!]+$/gu;
/** Whether a title was cut, by its last sign: nobody knows its rest. */
const isCut = (text) => /(?:\u2026|\.{3})\s*$/u.test(text);
/** The words of a title as they stand there, none looked away from, each `{ word, name }`: `name` for one with a capital inside the title, which may be a name, `Column A` or `Teams`. */
const exactly = (text) => text.normalize("NFC").trim().split(/\s+/u).map((one, i) => { const word = one.replace(AROUND, "") || one; return { word: word.toLowerCase(), name: i > 0 && /^\p{Lu}/u.test(word) }; });
/** A word without the s of more than one, `files` as `file`: that ending alone, and only where four letters stay. `past` and `paste`, `not` and `notes` stay two. */
const single = (word) => (/^[a-z]{4,}(?<!s|u|i)s$/.test(word) ? word.slice(0, -1) : word);
/** From how many letters on a title with no space in it, as Chinese and Japanese are written, is a sentence. */
const SENTENCE_FROM = 8;
/**
 * Whether two titles SURELY say the same (issue #1835), for what is written with nobody looking on: the same words and signs in the same order, two words at
 * least, or three where only small words (`SMALL`) and the s of more than one differ. Stricter than what New task compares by (`stemOf`), which a person reads:
 * every sign counts, and so does every other ending. A title that was cut is never one. Everything short of it only looks the same (`bothSay`), and a person judges it.
 */
export function surelySame(title, other) {
	if (isCut(title) || isCut(other)) return false;
	const [a, b] = [title, other].map(exactly);
	const same = (x, y) => x.length === y.length && x.every(({ word }, i) => word === y[i].word);
	if (same(a, b)) return a.length >= 2 || [...a[0].word].length >= SENTENCE_FROM;
	const [x, y] = [a, b].map((words) => words.filter(({ word, name }) => name || !SMALL.has(word)).map(({ word, name }) => ({ word: name ? word : single(word) })));
	return x.length >= 3 && same(x, y);
}

/** An issue by one name, lower case: a work item of Azure DevOps belongs to its project, and a record names it by the repository the work is for. */
export const oneName = (ref) => String(ref).toLowerCase().replace(/^(azure:[^/#!]+)\/[^#!]+(?=#)/, "$1");

/** What is known here of how a task stands, by its lane facts (`workFactsOf`): `{ state, at?, pr? }`, `state` null where it is not. A task on a folder says it itself (`folder`). */
export function standsOf(facts) {
	if (facts === null || facts === undefined) return { state: null };
	if (facts.folder !== undefined) return facts.folder;
	const { pr = null, itemState = null, closedAt = null, closedAs = null } = facts;
	if (itemState === "open") return { state: "open" };
	if (itemState !== "closed") return { state: null };
	if (closedAs === "not-planned") return { state: "not-planned", at: closedAt };
	return pr?.state === "merged" ? { state: "fixed", at: closedAt ?? pr.closedAt ?? null, pr: pr.number } : { state: "closed", at: closedAt };
}

/** Whether there is enough to look for anything: a file, or two words. */
export const saysEnough = (said) => said.files.size > 0 || said.words.size >= 2;

/** The loose words a forge is asked for, the strongest first: names of files, the words of the first line, then the longest of the rest. */
export function askedOf(said, most = SAME_WORDS_ASKED) {
	const rest = [...said.words].filter(([stem]) => !said.title.has(stem)).sort((a, b) => b[1].length - a[1].length);
	return { files: [...said.files.keys()].slice(0, 2), words: [...[...said.words].filter(([stem]) => said.title.has(stem)).sort((a, b) => b[1].length - a[1].length), ...rest].map(([, word]) => word).slice(0, Math.max(1, most - Math.min(2, said.files.size))) };
}

/**
 * The least that is said of two tasks before a person is told: of at most 5, and 2 more for files. Set on the 740 issues of this repository on 31 December
 * 2026: at 2.5 one new issue in three had one that looks the same, and every pair known to be the same subject was among them; at 2 it was one in two.
 */
const CLOSE_ENOUGH = 2.5;
const share = (part, whole) => (whole === 0 ? 0 : part / whole);
/**
 * What a task there is shares with the one being written, `{ files, words, score }`, or null where it does not look the same. `files` and `words` as the
 * person wrote them, the words of its title first.
 */
export function bothSay(said, { title, body = "" }, common = new Set()) {
	const its = wordsOf(title);
	const start = wordsOf((body ?? "").slice(0, ISSUE_START));
	const named = wordsOf(body ?? "").files;
	for (const words of [its.words, start.words]) for (const stem of [...words.keys()]) if (common.has(stem)) words.delete(stem);
	const files = [...said.files].filter(([name]) => its.files.has(name) || (named.has(name) && named.size <= FILES_ABOUT))
		.map(([name, path]) => { const other = its.files.get(name) ?? named.get(name); return path.length >= other.length ? path : other; });
	const inTitle = [...said.words].filter(([stem]) => its.words.has(stem));
	const inStart = [...said.words].filter(([stem]) => !its.words.has(stem) && start.words.has(stem));
	// Of the person's own first line, how much its title says, and how much it says as it begins.
	const oursInTitle = [...said.title].filter((stem) => its.words.has(stem)).length;
	const ours = [...said.title].filter((stem) => its.words.has(stem) || start.words.has(stem)).length;
	const ofTitle = share(inTitle.length, its.words.size);
	const ofOurs = share(ours, said.title.size);
	const same = (inTitle.length >= 2 && ofTitle >= 0.6 && oursInTitle >= 1)
		|| (oursInTitle >= 2 && ours >= 3 && ofOurs >= 0.6)
		|| (oursInTitle >= 2 && share(oursInTitle, said.title.size) >= 0.6)
		|| (files.length > 0 && oursInTitle >= 1 && (oursInTitle >= 2 || ofTitle >= 0.3));
	const score = Math.round(1_000 * (Math.min(files.length, 2) + 2 * ofTitle + 2 * share(oursInTitle, said.title.size) + ofOurs)) / 1_000;
	return same && score >= CLOSE_ENOUGH ? { files, words: [...inTitle, ...inStart].map(([, word]) => word), score } : null;
}

/**
 * The tasks that look the same, the closest first, of equals an open one, then the newest: at most `most` of `tasks`, each with `both` added. `not` the
 * references a person said are not the same.
 */
export function sameTasksOf(said, tasks, { common = new Set(), not = [], most = SAME_TASKS_SHOWN } = {}) {
	const away = new Set(not.map((ref) => String(ref).toLowerCase()));
	return tasks.filter((t) => !away.has(String(t.ref).toLowerCase()))
		.flatMap((task) => { const both = bothSay(said, task, common); return both === null ? [] : [{ task, both }]; })
		.sort((a, b) => b.both.score - a.both.score || Number(b.task.state === "open") - Number(a.task.state === "open") || (b.task.at ?? 0) - (a.task.at ?? 0))
		.slice(0, most)
		.map(({ task, both }) => ({ ...task, both }));
}
