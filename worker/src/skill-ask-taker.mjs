/**
 * The worker's side of a project's skills (issue #1355, `DES-SKILLS-PAGE`): the asks a host takes and what it answers
 * (skill-asks.mjs has the keys and the console's side). Apart from it, so the console's bundle holds none of the fetch.
 */
import * as nodeFs from "node:fs";
import { askedRepository, askOf, cutShort, freshFor, HOST_PLACES_MAX, HOST_SKILLS_ASK, hostSkillsKey, repositorySkillsKey, repositorySkillsOf, SKILL_ANSWER_MAX_BYTES, SKILL_ASK_MS, SKILL_ASKS_KEY, skillsDirDigest, SKILLS_KEEP_MS, SKILLS_UNREAD_FRESH_MS } from "./skill-asks.mjs";
import { listedFacts, listSkills, SKILL_LIST_LIMITS } from "./skill-listing.mjs";
import { readingTime } from "./skill-file.mjs";
import { hostTiers, skillsIn } from "./skill-steps-read.mjs";

/** How often a worker looks for asks, and the most repositories it reads in one look. */
export const SKILL_ASKS_TICK_MS = 2_000;
export const SKILL_READS_A_TICK = 4;
/** How far the console's clock and this host's may be apart for an ask to count. */
const CLOCK_SLACK_MS = 60_000;

/** Take one ask: only while it is as it was read, so one host has it. KEYS: the asks. ARGV: field, as read, as taken. */
const TAKE_SCRIPT = "if redis.call('HGET', KEYS[1], ARGV[1]) ~= ARGV[2] then return 0 end redis.call('HSET', KEYS[1], ARGV[1], ARGV[3]) return 1";
/** Drop an ask this host took. KEYS: the asks. ARGV: field, as taken. */
const DROP_SCRIPT = "if redis.call('HGET', KEYS[1], ARGV[1]) == ARGV[2] then return redis.call('HDEL', KEYS[1], ARGV[1]) end return 0";

/**
 * What this host gives its jobs beside their repository, as its answer holds it: the overlay, each staged package and each
 * folder a trigger's `run.skillsDir` names. The first two are the job's own tiers (`hostTiers`); a skills folder is read
 * where it is, and a job gets a copy of it without its links (copy-tree.mjs).
 */
export async function readHostSkills({ globalPiDir = null, skillsDirs = [], fs = nodeFs }) {
	const places = [];
	const within = readingTime();
	const list = async (tier) => (tier.roots === null ? { skills: [], more: 0, unnamed: 0, unknown: "patterns" } : listSkills(await skillsIn(tier, { fs, max: SKILL_LIST_LIMITS.skills, within, look: listedFacts }), { within }));
	for (const tier of hostTiers({ globalPiDir, fs })) places.push({ source: tier.source, ...(tier.source === "package" ? { package: tier.package, version: tier.version } : {}), ...(await list(tier)) });
	for (const dir of new Set(skillsDirs)) places.push({ source: "trigger", digest: skillsDirDigest(dir), ...(await list({ mount: dir, roots: [dir], base: dir })) });
	return places.slice(0, HOST_PLACES_MAX);
}

/**
 * The worker's side. `tick()` takes what this host can answer and never throws: `members()` is every repository its
 * projects.json names now, `serves(kind)` whether it holds that forge's credential, `readRepository({ kind, repo, known })`
 * answers `readRepositorySkills`' shape, and `hostPlaces()` is `readHostSkills`. One look at a time, one repository after
 * another.
 */
export function makeSkillAskTaker({ redis, host, members, serves, readRepository, hostPlaces, now = Date.now, log = () => {} }) {
	const stopped = new AbortController();
	let timer = null;
	let looking = false;
	let failing = false;
	let answered = null;
	const keep = (key, doc) => redis.set(key, JSON.stringify(doc), "PX", SKILLS_KEEP_MS);

	async function answerHost(asked) {
		// Its own folders, read in this process: once for one ask, and not again within a minute whatever asks.
		if (asked.at === answered?.ask || (answered !== null && now() - answered.at < SKILLS_UNREAD_FRESH_MS)) return;
		answered = { ask: asked.at, at: now() };
		const doc = { v: 1, at: new Date(now()).toISOString(), host, places: await hostPlaces() };
		// Whole or said to be cut: a list that lost a place would read as a host without it.
		let text = JSON.stringify(doc);
		while (Buffer.byteLength(text, "utf8") > SKILL_ANSWER_MAX_BYTES && doc.places.length > 0) {
			doc.places.pop();
			doc.cut = true;
			text = JSON.stringify(doc);
		}
		await redis.set(hostSkillsKey(host), text, "PX", SKILLS_KEEP_MS);
	}

	async function answerRepository(member, value) {
		const taken = `t:${now()}:${host}`;
		if (Number(await redis.eval(TAKE_SCRIPT, 1, SKILL_ASKS_KEY, member, value, taken)) !== 1) return false;
		const { kind, repo } = askedRepository(member);
		const key = repositorySkillsKey(member);
		const before = repositorySkillsOf(await redis.get(key), member);
		const age = before === null ? null : SKILLS_KEEP_MS - Number(await redis.pttl(key));
		if (age !== null && age < freshFor(before)) {
			await redis.eval(DROP_SCRIPT, 1, SKILL_ASKS_KEY, member, taken);
			return false;
		}
		const kept = before?.state === "read" || before?.state === "over" ? before : null;
		let got;
		try {
			// A list this host had no time for is not what the commit holds, so the same commit is read again.
			got = await readRepository({ kind, repo, known: kept === null || cutShort(kept) ? null : kept.commit, signal: stopped.signal });
		} catch (error) {
			// The mint: a forge that refuses or does not give this host its credential, before anything was fetched.
			got = { state: "unread", why: [401, 403].includes(error?.status) ? "refused" : error?.status === 404 ? "not-found" : error?.piDispatchConfig === true ? "no-credential" : "no-answer" };
		}
		// Stopped with a read under way: what it brought says nothing of the repository, and another host takes it once this ask lapses.
		if (stopped.signal.aborted) return true;
		const at = new Date(now()).toISOString();
		const { lastTry, ...last } = kept ?? {};
		if (got.state === "same" && kept !== null) await keep(key, { v: 1, member, ...last, at, host, ...(got.branch ? { branch: got.branch } : {}) });
		else if (got.state === "unread" && kept !== null) await keep(key, { v: 1, member, ...last, lastTry: { at, why: got.why } });
		else await keep(key, { v: 1, member, at, host, ...got });
		await redis.eval(DROP_SCRIPT, 1, SKILL_ASKS_KEY, member, taken);
		log("repository_skills_read", { kind, state: got.state, ...(got.why ? { why: got.why } : {}), ...(got.reason ? { reason: got.reason } : {}) });
		return true;
	}

	const taker = {
		/** Look now and then, until `close()`, which the worker's shutdown calls and which stops a read under way. */
		start() {
			if (timer === null && typeof redis?.hgetall === "function") {
				timer = setInterval(() => void taker.tick(), SKILL_ASKS_TICK_MS);
				timer.unref?.();
			}
			return taker;
		},
		close() {
			clearInterval(timer);
			stopped.abort();
		},
		async tick() {
			if (looking || stopped.signal.aborted) return;
			looking = true;
			try {
				const asks = Object.entries((await redis.hgetall(SKILL_ASKS_KEY)) ?? {});
				failing = false;
				if (asks.length === 0) return;
				const at = now();
				const due = ([, value]) => {
					const ask = askOf(value);
					// The console's clock beside this host's, so as far apart as `CLOCK_SLACK_MS` is still one ask.
					return ask?.state === "waiting" && at - ask.at <= SKILL_ASK_MS + CLOCK_SLACK_MS && ask.at - at <= CLOCK_SLACK_MS;
				};
				const own = asks.find(([field]) => field === HOST_SKILLS_ASK);
				if (own !== undefined && due(own)) await answerHost(askOf(own[1]));
				const mine = new Set(members());
				let read = 0;
				for (const [member, value] of asks) {
					if (read >= SKILL_READS_A_TICK) break;
					if (!due([member, value]) || !mine.has(member) || askedRepository(member) === null || !serves(askedRepository(member).kind)) continue;
					if (await answerRepository(member, value)) read++;
				}
			} catch (error) {
				// Once for a fault that lasts, since this looks every two seconds, and not of a client that went with the worker.
				if (!failing && !stopped.signal.aborted) log("skill_asks_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				failing = true;
			} finally {
				looking = false;
			}
		},
	};
	return taker;
}
