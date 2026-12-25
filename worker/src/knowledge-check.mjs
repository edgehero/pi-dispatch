/**
 * The daily look at the files standing answers rest on (issue #1317, `REQ-PROJECT-KNOWLEDGE`). No model and no job: git says what
 * blob a path is (`knowledge-git.mjs`), and the look is kept for every reader to judge by (`knowledge.mjs` `freshnessOf`).
 *
 * LANES. A forge's sources are one lane, that any worker with its credential may sweep, and each host's folders are that host's
 * own, since nobody else can read them. A lane is claimed by one worker at a time and reads at most `KNOWLEDGE_READS_A_DAY`
 * sources in 24 hours, the longest not looked at first, each at most once a day. So a host that can read nothing claims nothing, and one
 * lane's list never keeps another's waiting.
 *
 * LANES RUN SIDE BY SIDE, and one that is still going is left to it by the next sweep: a forge that hangs costs each of its own
 * repositories the time a read may take, and no other lane anything. Its claim is renewed for as long as that is, and a sweep that
 * lost it stops at its next repository. Asks run side by side too, by repository or folder: a person waits for each.
 *
 * ONE HOST'S FAILURE IS ITS OWN. Two workers may hold credentials of one forge for different repositories. Each keeps its own row,
 * a read that worked on any host serves them all, and one that failed is not tried again by that host for `RETRY_MS` while the
 * other still tries at once. A failure never changes what was last read.
 *
 * THE TRIGGERS FILE IS READ AND NEVER WRITTEN here, and a sweep reads only a file of a project the answer names.
 *
 * AN ANSWER NOBODY CAN READ WHOLE is named here, once, by its id and the character: the file loads with it and nothing is told it
 * (`freshnessOf`), and the person who wrote it by hand has no other word of that outside the console.
 *
 * AN ASK is the console's, for a person who re-confirms or adds an answer and needs the file's id as it is now. It is answered
 * by any host that can read the source, of any project's repository or folder, outside the day's count: a person made it.
 */
import { DAY_MS, hiddenIn, LOOK_EVERY_MS, memberKey, memberOf, sourcesToRead } from "./knowledge.mjs";
import { hostLane, KNOWLEDGE_ASK_MS, KNOWLEDGE_CLAIM_MS } from "./knowledge-looks.mjs";
import { hasFolder as folderIsHere, readFolderFiles } from "./knowledge-git.mjs";

export const KNOWLEDGE_READS_A_DAY = 300;
export const KNOWLEDGE_SWEEP_TICK_MS = 10 * 60_000;
export const KNOWLEDGE_ASK_TICK_MS = 2_000;
/** After a read that failed, this host leaves the source alone for so long. */
export const RETRY_MS = 6 * 60 * 60_000;
/** The console's clock and this host's may be this far apart. */
const CLOCK_SLACK_MS = 2 * 60_000;

const lastGood = (rows) => rows.reduce((at, row) => Math.max(at, row.at ?? -1), -1);

/**
 * `answers()` the triggers file's standing answers and `projects()` this host's projects, each throwing or empty where they cannot be
 * read; `serves(kind)` whether this host has a credential of that forge, and `readRepository({ kind, repo, paths, known, signal })`
 * one read of it (`readRepositoryFiles`), throwing where no token could be minted.
 */
export function makeKnowledgeCheck({ looks, host, answers, projects, serves, readRepository, hasFolder = folderIsHere, readFolder = readFolderFiles, renewMs = KNOWLEDGE_CLAIM_MS / 4, now = Date.now, log = () => {} }) {
	const stopped = new AbortController();
	const timers = [];
	/** The lanes this host is sweeping. A claim says so to the others; this one asks its disk before it claims, and a mount that is gone never answers. */
	const sweeping = new Set();
	/** The repositories and folders an ask is being read of. */
	const asking = new Set();
	/** Whether a tick waits for Valkey's word of the asks: the next would only wait beside it. */
	let listing = false;
	const failing = { sweep: false, asks: false };
	const named = new Set();
	const mine = (rows) => rows.find((row) => row.host === host) ?? null;

	/** Read these sources, of one repository or one folder, and answer this host's new row of each. */
	async function readMember(some, kept, { fresh = false } = {}) {
		const { repo, folder } = some[0].source;
		const paths = some.map(({ source }) => source.path);
		const before = some.map(({ key }) => mine(kept.get(key) ?? []));
		let got;
		if (folder !== undefined) got = await readFolder({ folder, paths });
		else {
			const [kind, name] = [repo.slice(0, repo.indexOf(":")), repo.slice(repo.indexOf(":") + 1)];
			// One commit all of them were read at, so a tip that is still that one says all of them stand.
			const commits = new Set(before.map((row) => row?.commit ?? null));
			const known = !fresh && commits.size === 1 ? [...commits][0] : null;
			try {
				got = await readRepository({ kind, repo: name, paths, known, signal: stopped.signal });
			} catch (error) {
				got = { state: "unread", why: [401, 403].includes(error?.status) ? "refused" : error?.status === 404 ? "not-found" : error?.piDispatchConfig === true ? "no-credential" : "no-answer" };
			}
		}
		// Stopped with a read under way: what it brought says nothing.
		if (stopped.signal.aborted) return null;
		const triedAt = now();
		return some.map(({ key }, i) => {
			const last = before[i];
			if (got.state === "unread") return [key, { triedAt, why: got.why, ...(last?.at != null && { at: last.at, sha: last.sha, commit: last.commit }) }];
			return [key, { triedAt, at: triedAt, commit: got.commit, sha: got.state === "same" ? last.sha : got.files.get(paths[i]) ?? null }];
		});
	}

	const byMember = (list) => {
		const groups = new Map();
		for (const one of list) {
			const key = memberKey(memberOf(one.source));
			if (!groups.has(key)) groups.set(key, []);
			groups.get(key).push(one);
		}
		return [...groups.values()];
	};

	/** What a lane has to read, the longest not looked at first. A repository's sources stay together, since one fetch serves them. */
	function dueOf(sources, kept, at) {
		return sources.flatMap(({ key, source }) => {
			const rows = kept.get(key) ?? [];
			const own = mine(rows);
			const read = source.folder !== undefined ? own?.at ?? -1 : lastGood(rows);
			if (read >= 0 && at - read < LOOK_EVERY_MS) return [];
			if (own?.why && at - own.triedAt < RETRY_MS) return [];
			// A failed try counts as a look here: sources nobody can read would otherwise stand first every day, and use it up.
			return [{ key, source, looked: Math.max(read, own?.triedAt ?? -1) }];
		}).sort((a, b) => a.looked - b.looked);
	}

	/** What of these this host has at all: every repository of a forge it serves, and the folders that are here. */
	async function hereOf(list) {
		const folders = [...new Set(list.map((one) => one.source.folder).filter((folder) => folder !== undefined))];
		const have = new Map(await Promise.all(folders.map(async (folder) => [folder, await hasFolder(folder)])));
		return list.filter(({ source }) => (source.folder !== undefined ? have.get(source.folder) : serves(source.repo.slice(0, source.repo.indexOf(":")))));
	}

	/** Run `each` of these side by side, each to its own end, and throw the first fault after. */
	async function sideBySide(list, each) {
		const ends = await Promise.allSettled(list.map(each));
		const failed = ends.find((end) => end.status === "rejected");
		if (failed) throw failed.reason;
		return ends.reduce((sum, end) => sum + end.value, 0);
	}

	async function sweepLane(lane, named) {
		if (sweeping.has(lane)) return 0;
		sweeping.add(lane);
		try { return await sweepOnce(lane, named); } finally { sweeping.delete(lane); }
	}

	async function sweepOnce(lane, named) {
		const sources = await hereOf(named);
		if (dueOf(sources, await looks.read(), now()).length === 0) return 0;
		const claim = await looks.claim(lane);
		if (claim === null) return 0;
		let read = 0;
		let ours = true;
		const renewing = setInterval(() => void claim.renew().then((still) => { ours = still; }, () => {}), renewMs);
		renewing.unref?.();
		try {
			// Again under the claim: the worker that had it may have read them all.
			const kept = await looks.read();
			const due = dueOf(sources, kept, now());
			const may = due.length === 0 ? 0 : await looks.reserve(lane, due.length, KNOWLEDGE_READS_A_DAY, DAY_MS);
			for (const some of byMember(due.slice(0, may))) {
				if (!ours) break;
				const rows = await readMember(some, kept);
				if (rows === null) break;
				await looks.keep(host, rows);
				read += rows.length;
			}
		} finally {
			clearInterval(renewing);
			await claim.release();
		}
		return read;
	}

	const check = {
		/** One sweep of every lane this host can read. Answers how many sources it read. */
		async sweep() {
			const held = answers();
			for (const { id, title, text } of held) {
				const character = hiddenIn(title) ?? hiddenIn(text);
				if (character === null) named.delete(id);
				else if (!named.has(id)) { named.add(id); log("standing_answer_hidden_character", { id, character }); }
			}
			const wanted = sourcesToRead(held, projects());
			await looks.prune(new Set(wanted.keys()));
			const lanes = new Map();
			for (const [key, source] of wanted) {
				const lane = source.folder !== undefined ? hostLane(host) : source.repo.slice(0, source.repo.indexOf(":"));
				if (!lanes.has(lane)) lanes.set(lane, []);
				lanes.get(lane).push({ key, source });
			}
			const read = await sideBySide([...lanes], ([lane, sources]) => sweepLane(lane, sources));
			if (read > 0) log("knowledge_sources_read", { read });
			return read;
		},
		/** Answer the console's asks this host can. */
		async answerAsks() {
			if (listing) return 0;
			listing = true;
			const at = now();
			let asks;
			let kept;
			try {
				asks = (await looks.asks()).filter((ask) => at - ask.at <= KNOWLEDGE_ASK_MS + CLOCK_SLACK_MS && ask.at - at <= CLOCK_SLACK_MS);
				if (asks.length === 0) return 0;
				kept = await looks.read();
			} finally {
				listing = false;
			}
			const members = new Set(projects().flatMap((project) => project.members).map(memberKey));
			const open = asks.filter((ask) => {
				const rows = kept.get(ask.key) ?? [];
				// Answered by this host, or, for a repository, read well by another: the forge says the same to both.
				if (mine(rows)?.ask === ask.id || (ask.source.repo !== undefined && rows.some((row) => row.ask === ask.id && row.why === null))) return false;
				return members.has(memberKey(memberOf(ask.source)));
			});
			const memberOfAsk = (some) => memberKey(memberOf(some[0].source));
			return sideBySide(byMember(open).filter((some) => !asking.has(memberOfAsk(some))), async (asked) => {
				const member = memberOfAsk(asked);
				asking.add(member);
				try {
					const some = await hereOf(asked);
					if (some.length === 0) return 0;
					const rows = await readMember(some, kept, { fresh: true });
					if (rows !== null) await looks.keep(host, rows.map(([key, row], i) => [key, { ...row, ask: some[i].id }]));
					return some.length;
				} finally {
					asking.delete(member);
				}
			});
		},
		start() {
			const every = (what, run, ms) => {
				const tick = async () => {
					if (stopped.signal.aborted) return;
					try {
						await run();
						failing[what] = false;
					} catch (error) {
						// Once for a fault that lasts, and not of a client that went with the worker.
						if (!failing[what] && !stopped.signal.aborted) log("knowledge_check_failed", { what, code: typeof error?.code === "string" ? error.code : error?.newer === true ? "newer" : "error" });
						failing[what] = true;
					}
				};
				const timer = setInterval(() => void tick(), ms);
				timer.unref?.();
				timers.push(timer);
				return tick;
			};
			if (timers.length === 0) {
				every("asks", check.answerAsks, KNOWLEDGE_ASK_TICK_MS);
				void every("sweep", check.sweep, KNOWLEDGE_SWEEP_TICK_MS)();
			}
			return check;
		},
		close() {
			for (const timer of timers) clearInterval(timer);
			stopped.abort();
		},
	};
	return check;
}
