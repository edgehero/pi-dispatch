/**
 * The setup talk (issue #1762, `REQ-BROWSER-FIRST-RUN-SETUP`): what a person said in five questions, and the one look made of it.
 *
 * WHAT IS KEPT. `setup-talk.json` beside the triggers file, 0600: the answers, for this deployment and not for a browser, so another browser
 * goes on at the same question. It never holds a key, a code or an address with one; those go into their own boxes.
 *
 * WHAT IS WRITTEN. Nothing before Set it up. `plan()` says what that writes, from the answers alone and by rules: a project of each repository
 * with a cap, which model does the strong and which the cheap work where none is set, and the starters that fit, planned by the starters' own
 * preview over what comes before it (`overlayFs`). `setUp(digest)` writes exactly the plan with that digest, by the writers every other change
 * goes through, and takes all of it back when one of them refuses.
 *
 * UNDO. `setup-talk-undo.json`, 0600, keeps the bytes of the three files from before and the digest of those after. Where a file is still as
 * Set it up left it, its old bytes go back as they were; where somebody changed one since, the starters' own Undo takes out what is unchanged
 * and says what stays.
 *
 * WHO. `setUp` and `undo` take the caller's own `who` (`{ surface, role }`) and hand it to the starters, which refuse anyone but a person.
 * Only the look is planned as an operator would see it, since planning writes nothing.
 *
 * No model is asked here. What a person types is matched on words (`picksOf`); a sentence that names nothing here is kept as they wrote it,
 * and is the first thing to make with the Assistant afterwards.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { RESERVED_PROJECT_IDS, parseProjects } from "@edgehero/pi-dispatch/projects";
import { builtinStarters, deskAlone, startersDirOf } from "@edgehero/pi-dispatch/starter-format";
import { roleEntriesFor } from "@edgehero/pi-dispatch/model-roles";
import { restoreTriggersText, triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";
import { planProjectsWrite, restoreFileText, writeInputs, writeProjects, writeScopedLimits } from "./read-model.mjs";
import { createStarterActions, overlayFs, roleModelOf } from "./starter-apply.mjs";
import { startKey, startsOf } from "./task-start-view.mjs";
export const TALK_FILE = "setup-talk.json";
export const TALK_UNDO_FILE = "setup-talk-undo.json";
export const TALK_STEPS = Object.freeze(["name", "jobs", "where", "look", "task", "done"]);
export const TALK_FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
export const TALK_MAX = Object.freeze({ name: 40, own: 280, extra: 2000, repos: 12, found: 100, people: 20, file: 256 * 1024 });
/** Up to this many repositories are taken as they are: whoever gave pi so few chose them already. */
export const TALK_REPOS_AS_THEY_ARE = 3;
const PERSON_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
const DOCS_RE = /(?:^|[-_.\/])(?:docs?|documentation|handbook|manual|wiki|guide|website|site)(?:$|[-_.])/i;

/**
 * What pi can take off a person's hands, in their words. `repo` and `folder` are the starter's parts for each place, so a pick with one of the
 * two needs that place; `forges` limits it to those. `usd` is what its work adds to its project's day, never above its starter's own cap.
 * `runs` says what starts it: `event` runs in each repository, `clock` in one. `takes` is the label of one that works on an ordinary issue: only
 * those start a first task, since another's label is for something else, such as a pull request of an upgrade.
 */
export const TALK_PICKS = Object.freeze({
  fix: { label: "Fix issues", takes: "pi:fix", icon: "issue", starter: "dev-light", repo: ["fix"], usd: 10, runs: "event", line: (at) => [`Fix issues you label pi:fix, in ${at}`, "Each ends as a pull request. You merge, pi never does"] },
  review: { label: "Review pull requests", icon: "eye", starter: "dev-team", repo: ["review", "address-review"], forges: ["github"], usd: 15, runs: "event", line: (at) => [`Review each new pull request, in ${at}`, "It says what it found. You decide, and you merge"] },
  sort: { label: "Sort new issues", icon: "tag", starter: "dev-team", repo: ["sort"], forges: ["github"], usd: 1, runs: "clock", line: (at) => [`Sort the new issues of ${at}, each morning at 07:00`, "It gives them a label you have already"] },
  deps: { label: "Update dependencies", icon: "box", starter: "maintenance", repo: ["upgrade-notes", "upgrade-fix"], forges: ["github"], usd: 8, runs: "event", line: (at) => [`Read each upgrade in ${at}, and make it pass`, "It says what an upgrade changes. Label it pi:fix-upgrade and pi makes it pass"] },
  docs: { label: "Keep the docs true", icon: "audit", starter: "docs", repo: ["docs-nightly"], folder: ["docs-sweep"], forges: ["github"], usd: 6, runs: "clock", line: (at, place) => (place === "folder" ? [`Keep the docs true in ${at}, each night at 04:00`, "It ends as a branch of its own"] : [`Keep the docs true in ${at}, each night at 02:00`, "As a pull request"]) },
  answer: { label: "Answer support questions", takes: "pi:answer", icon: "comment", starter: "support", repo: ["answer"], usd: 10, runs: "event", line: (at) => [`Answer the questions you label pi:answer, in ${at}`, "It names where each answer comes from"] },
  posts: { label: "Posts and newsletters", icon: "edit", more: true, starter: "marketing", folder: ["repurpose", "release-post", "newsletter"], usd: 3, runs: "clock", asks: "voice", line: (at) => [`Draft posts and a newsletter, in ${at}`, "Drafts only. Nothing is ever sent"] },
  sales: { label: "Sales follow-ups", icon: "fleet", more: true, starter: "sales", folder: ["follow-up", "pipeline"], usd: 4, runs: "clock", line: (at) => [`Draft follow-ups after your calls, in ${at}`, "Put your notes in calls. Nothing is ever sent"] },
  digest: { label: "A digest each morning", icon: "layers", more: true, starter: "research", folder: ["digest"], usd: 2, runs: "clock", asks: "sources", line: (at) => [`A digest of your sources each morning at 05:00, in ${at}`, "Ten things worth your time"] },
  monday: { label: "A page each Monday", icon: "clock", more: true, starter: "founder-weekly", folder: ["weekly"], usd: 1, runs: "clock", line: (at) => [`A page each Monday at 07:00, in ${at}`, "What moved, what is stuck, and what only you decide"] },
});
/** The one question more a folder's work asks, and the file of the folder its answer becomes, where that is not there yet. */
export const TALK_ASKS = Object.freeze({
  sources: { title: "What should pi read each morning?", sub: "One address on a line: a feed, or a page.", file: "sources.md" },
  voice: { title: "How do you write?", sub: "A few lines: your tone, words you use, and words you never do.", file: join("brand", "voice.md") },
});

const WORDS = Object.freeze({
  fix: /\b(?:fix(?:es|ing)?|bugs?|debug(?:ging)?|solve|repair)\b/i,
  review: /\b(?:review(?:s|ing|er)?|pull requests?|merge requests?|\bprs?\b|\bmrs?\b)\b/i,
  sort: /\b(?:sort(?:s|ing)?|triag(?:e|es|ing)|label(?:s|ling|ing)? (?:the )?(?:new )?issues)\b/i,
  deps: /\b(?:dependenc(?:y|ies)|dependabot|renovate|upgrades?|updates? (?:of |my |our |the )?(?:packages?|librar(?:y|ies)|dependencies))\b/i,
  docs: /\b(?:docs?|documentation|readme|handbook|manual)\b/i,
  answer: /\b(?:support|customer questions?|faq|answer(?:s|ing)?(?: \w+){0,3} questions?|help ?desk)\b/i,
  posts: /\b(?:posts?|newsletters?|blog|social media|linkedin|marketing)\b/i,
  sales: /\b(?:sales|follow[- ]ups?|leads?|crm|prospects?)\b/i,
  digest: /\b(?:digest|news|research|keep up with|read(?:ing)? up)\b/i,
  monday: /\b(?:weekly|each week|every week|mondays?)\b/i,
});
/** What a sentence names, in the order the page lists them. "Do not", "never" and "no" before a word take it out again. */
export function picksOf(text) {
  const said = String(text ?? "");
  return Object.keys(WORDS).filter((key) => {
    const at = said.search(WORDS[key]);
    return at >= 0 && !/\b(?:not|never|no|don't|dont|without|except)\b[^.,;]{0,24}$/i.test(said.slice(0, at));
  });
}
/** The name in "I'm Sam", "call me Sam" or "Sam", or null. A name is a person's to choose, so only its length and control characters are held. */
export function nameOf(text) {
  const line = String(text ?? "").replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  const name = line.replace(/^(?:hi|hello|hey)[,!. ]+/i, "").replace(/^(?:i am|i'm|my name is|call me|it is|it's|you can call me)\s+/i, "").replace(/[.!]+$/, "").trim();
  return name === "" || [...name].length > TALK_MAX.name ? null : name;
}
/** Where a sentence says the work lives: `{ forge }`, `{ folder }` by its whole path, `{ aFolder: true }` or null. */
export function placeOf(text) {
  const said = String(text ?? "").trim(), path = /(?:^|\s)(\/[^\s"'<>|]+)/.exec(said)?.[1];
  if (/\bgithub\b/i.test(said)) return { forge: "github" };
  if (/\bgitlab\b/i.test(said)) return { forge: "gitlab" };
  if (/\b(?:forgejo|gitea|codeberg)\b/i.test(said)) return { forge: "forgejo" };
  if (/\bazure\b|\bdevops\b/i.test(said)) return { forge: "azure" };
  if (path) return { folder: path.replace(/[.,;]+$/, "") };
  return /\b(?:folder|directory|this (?:computer|machine)|no git|on my (?:mac|laptop|computer))\b/i.test(said) ? { aFolder: true } : null;
}

const sha = (text) => createHash("sha256").update(text).digest("hex");
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const text = (v, max) => (typeof v === "string" && v !== "" && v.length <= max ? v : null);
const instant = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const shortRepo = (repo) => repo.split("/").at(-1);
const refuse = (refusal, extra = {}) => ({ refusal, ...extra });
const picksIn = (list) => (Array.isArray(list) ? Object.keys(TALK_PICKS).filter((k) => list.includes(k)) : []);

/** The kept answers held to their shape, field by field: one that is not what it should be is as if it was not said. */
export function talkOf(raw) {
  if (!plain(raw) || raw.v !== 1 || !TALK_STEPS.includes(raw.step)) return null;
  const at = plain(raw.place) ? raw.place : {}, forge = TALK_FORGES.includes(at.forge) ? at.forge : null;
  const repos = (v, max) => [...new Set((Array.isArray(v) ? v : []).filter((r) => typeof r === "string" && REPO_RE.test(r)))].slice(0, max);
  const found = repos(at.found, TALK_MAX.found), chosen = repos(at.repos, TALK_MAX.repos).filter((r) => found.includes(r));
  const change = plain(raw.change) ? raw.change : {};
  return {
    v: 1, step: raw.step, at: instant(raw.at) ?? 0, by: PERSON_RE.test(raw.by ?? "") ? raw.by : null,
    names: Object.fromEntries(Object.entries(plain(raw.names) ? raw.names : {}).filter(([k, v]) => PERSON_RE.test(k) && nameOf(v) === v).slice(0, TALK_MAX.people)),
    picks: picksIn(raw.picks), own: text(raw.own, TALK_MAX.own),
    place: { forge, connected: forge !== null && at.connected === true, found: forge === null ? [] : found, more: instant(at.more) ?? 0, repos: chosen, folder: typeof at.folder === "string" && isAbsolute(at.folder) ? text(at.folder, 1024) : null, wantsFolder: at.wantsFolder === true, app: forge === "github" && typeof at.app === "string" && /^[a-z0-9][a-z0-9-]{0,99}$/.test(at.app) ? at.app : null },
    extra: Object.fromEntries(Object.keys(TALK_ASKS).filter((k) => typeof raw.extra?.[k] === "string" && raw.extra[k].length <= TALK_MAX.extra).map((k) => [k, raw.extra[k]])),
    change: { homes: Object.fromEntries(Object.entries(plain(change.homes) ? change.homes : {}).filter(([k, v]) => TALK_PICKS[k]?.runs === "clock" && chosen.includes(v))), usd: Object.fromEntries(Object.entries(plain(change.usd) ? change.usd : {}).filter(([k, v]) => (chosen.includes(k) || k === "folder") && Number.isFinite(v) && v > 0 && v <= 500)) },
  };
}
export const newTalk = ({ at, by }) => talkOf({ v: 1, step: "name", at, by });

/** What of the picks each place is for: `{ repo, folder, cannot: [{ key, why }] }`. A pick that can do either goes to the forge where there is one. */
export function placesFor(talk) {
  const { forge, folder, wantsFolder } = talk.place, out = { repo: [], folder: [], cannot: [] };
  for (const key of talk.picks) {
    const pick = TALK_PICKS[key], onForge = pick.repo && forge !== null && (!pick.forges || pick.forges.includes(forge));
    if (onForge) out.repo.push(key);
    else if (pick.folder && (pick.more || folder !== null || wantsFolder)) out.folder.push(key);
    else out.cannot.push({ key, why: !pick.repo ? "folder" : forge === null ? "forge" : "other-forge" });
  }
  return out;
}
/** What question 3 still has to ask: `where`, `connect`, `repositories`, `folder`, one of `TALK_ASKS`, or null. */
export function askedNext(talk) {
  const { forge, connected, repos, folder, wantsFolder } = talk.place, needs = (kind) => talk.picks.some((k) => TALK_PICKS[k][kind] && !(kind === "folder" && TALK_PICKS[k].repo));
  if (forge === null && folder === null && !wantsFolder && (needs("repo") || talk.picks.length === 0)) return "where";
  if (forge !== null && !connected) return "connect";
  if (forge !== null && repos.length === 0) return "repositories";
  if (folder === null && (wantsFolder || needs("folder"))) return "folder";
  const at = placesFor(talk);
  return at.folder.map((k) => TALK_PICKS[k].asks).find((ask) => ask !== undefined && talk.extra[ask] === undefined) ?? null;
}

/** A project's id from a repository's name, one that is free and is no address of the console's own. */
function idFor(name, taken) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "project";
  for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!taken.has(id) && !Object.hasOwn(RESERVED_PROJECT_IDS, id)) return id; }
}

/** How GitHub is heard of here, as the `.env` says it now (`readHostEnv(keys)`), and which list of repositories the setup itself wrote (`readListen()`). */
export function hearingHere(readHostEnv, readListen) {
  const { env: is } = readHostEnv(["GITHUB_INGEST", "POLL_REPOS", "WEBHOOK_SECRET"]);
  return { ingest: is.GITHUB_INGEST || null, repos: is.POLL_REPOS ?? null, secret: (is.WEBHOOK_SECRET ?? "").trim() !== "", ours: readListen()?.repos ?? null };
}

/**
 * The talk of one deployment. `models()` answers what this machine holds (`readHeldModels`): `{ held, suggested, mapped }`. `readHosts` and
 * `workerName` are the starters' own. `paths` are the console's.
 */
export function createSetupTalk({ paths, env = {}, fs = nodeFs, now = Date.now, uid = process.geteuid?.(), models = () => ({}), readHosts = async () => ({ hosts: [] }), workerName = null, versions = {}, random = randomBytes, builtins = builtinStarters, hearing, log = () => {} }) {
  // Left out, the look would promise what this machine does not hold to.
  if (typeof hearing !== "function") throw new TypeError("how GitHub is heard of here has to be given");
  const here = typeof paths?.triggersPath === "string" ? dirname(paths.triggersPath) : null;
  const at = (name) => join(here, name);
  const kept = (path, max = TALK_MAX.file) => {
    try {
      const st = fs.lstatSync(path);
      if (!st.isFile() || st.uid !== uid || (st.mode & 0o022) || st.size > max) return { unread: true };
      return { doc: JSON.parse(fs.readFileSync(path, "utf8")) };
    } catch (error) { return error?.code === "ENOENT" ? { doc: null } : { unread: true }; }
  };
  const keep = (path, doc) => {
    const tmp = `${path}.${random(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(doc)}\n`, { mode: 0o600, flag: "wx" });
    try { fs.renameSync(tmp, path); } catch (error) { try { fs.unlinkSync(tmp); } catch { /* gone */ } throw error; }
  };
  const textOf = (path) => { try { return path ? fs.readFileSync(path, "utf8") : null; } catch (error) { if (error?.code === "ENOENT") return null; throw error; } };

  /** `{ talk }` (null: nobody began), `{ unread: true }` for a file that is not this account's own or does not read. */
  function read() {
    if (here === null) return { unread: true };
    const got = kept(at(TALK_FILE));
    if (got.unread) return { unread: true };
    const talk = got.doc === null ? null : talkOf(got.doc);
    return got.doc !== null && talk === null ? { unread: true } : { talk };
  }
  /** Keep the answers as `change(talk)` makes them; `{ ok, talk }` or `{ refusal }`. */
  function save(by, change) {
    const got = read();
    if (got.unread) return refuse(`What was said before could not be read (${TALK_FILE} beside the triggers file). Look at that file on the machine, or set pi-dispatch up by hand.`);
    const next = talkOf({ ...change(got.talk ?? newTalk({ at: now(), by })), at: now(), by });
    try { keep(at(TALK_FILE), next); } catch (error) { return refuse(`Your answer could not be kept (${error?.code ?? "error"}). Nothing was changed.`); }
    return { ok: true, talk: next };
  }

  /** What Set it up writes, whole: `{ look, payload, digest }`, or `{ refusal, needs? }` where it cannot be made of these answers. */
  async function plan() {
    const got = read();
    if (got.unread || got.talk === null) return refuse("There is nothing to set up yet.");
    const talk = got.talk;
    if (undoable()) return refuse("It is set up already.");
    if (!paths.projectsFile || !paths.scopedLimitsPath) return refuse("This deployment keeps no projects or limits file, so this cannot set it up. Run pi-dispatch up on the machine, or do it by hand.");
    const left = askedNext(talk);
    if (left !== null) return refuse("One question is still open.", { needs: left });
    const places = placesFor(talk);
    if (places.repo.length + places.folder.length === 0) return refuse(talk.picks.length === 0 ? "Pick what pi may do first." : "None of what you picked works there.", { needs: talk.picks.length === 0 ? "jobs" : "where" });
    let before, raw, projects;
    try {
      before = Object.fromEntries([paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath].map((p) => [p, textOf(p)]));
      if (before[paths.triggersPath] === null) throw new Error("missing");
      raw = JSON.parse(before[paths.triggersPath]);
      projects = before[paths.projectsFile] === null ? [] : parseProjects(before[paths.projectsFile], paths.projectsFile);
    } catch { return refuse("The triggers or the projects file could not be read, so nothing can be planned. Run doctor on the machine."); }
    const roles = rolesFor(raw);
    if (roles.refusal) return roles;

    // Its home: the repository each pick runs in, where a clock starts it, and whose cap it adds to.
    const { repos, folder, forge } = talk.place;
    const homeOf = (key) => (TALK_PICKS[key].runs !== "clock" ? repos[0] : talk.change.homes[key] ?? (key === "docs" ? repos.find((r) => DOCS_RE.test(r)) ?? repos[0] : repos[0]));
    const events = places.repo.filter((k) => TALK_PICKS[k].runs === "event");
    // A repository nothing runs in gets no project: where only a clock starts work, that is each one but its home.
    const used = places.repo.length === 0 ? [] : events.length > 0 ? repos : repos.filter((r) => places.repo.some((k) => homeOf(k) === r));
    // A run counts under the project that spells its repository as the forge does. One in other capitals would get no run and its limit would hold nothing.
    for (const repo of used) {
      const is = `${forge}:${repo}`, other = projects.flatMap((p) => p.members).find((m) => m !== is && m.toLowerCase() === is.toLowerCase());
      if (other !== undefined && !projects.some((p) => p.members.includes(is))) return refuse(`projects.json has ${other.slice(forge.length + 1)}, and ${repo} is how the repository is written on its git host. Change it there first, so its limit holds.`);
    }
    const taken = new Set(projects.map((p) => p.id)), made = [], limits = [], all = [];
    const add = (member, name, keys, fallback) => {
      const held = projects.find((p) => p.members.includes(member));
      const usd = talk.change.usd[member === folder ? "folder" : member.slice(forge.length + 1)] ?? (keys.reduce((sum, k) => sum + TALK_PICKS[k].usd, 0) || fallback);
      if (held) { all.push({ id: held.id, name: held.name ?? held.id, member, held: true, usd: null }); return; }
      const id = idFor(name, taken);
      taken.add(id);
      made.push({ id, name, members: [member] });
      limits.push({ scope: `project:${id}`, dayUsd: String(usd) });
      all.push({ id, name, member, held: false, usd });
    };
    const eventUsd = Math.max(0, ...events.map((k) => TALK_PICKS[k].usd));
    for (const repo of used) add(`${forge}:${repo}`, shortRepo(repo), places.repo.filter((k) => homeOf(k) === repo), eventUsd);
    if (places.folder.length > 0) add(folder, basename(folder), places.folder, 0);

    // The three files with the projects, the caps and the models in them, by the writers' own words, and then each starter over that.
    const next = structuredClone(raw);
    if (Object.keys(roles.add).length > 0) next.modelRoles = { ...(plain(raw.modelRoles) ? raw.modelRoles : {}), default: { ...(plain(raw.modelRoles?.default) ? raw.modelRoles.default : {}), ...roles.add } };
    const files = {};
    if (Object.keys(roles.add).length > 0) files[paths.triggersPath] = triggersFileText(next.triggers ?? [], next, versions);
    if (made.length > 0) {
      const judged = planProjectsWrite({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => [...list, ...made], fs });
      if (judged.invalid) return refuse(`The projects could not be made: ${judged.invalid}`);
      files[paths.projectsFile] = judged.text;
      const caps = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => [...list, ...limits], dryRun: true, fs: overlayFs(fs, files) });
      if (caps.invalid) return refuse(`The caps could not be set: ${caps.invalid}`);
      files[paths.scopedLimitsPath] = caps.text;
    }
    // What starters need beside them, where the folder has none yet: a person's own words, in the file that starter reads.
    const seeds = places.folder.map((k) => TALK_PICKS[k].asks).filter((ask) => ask !== undefined && talk.extra[ask]?.trim()).map((ask) => ({ path: join(folder, TALK_ASKS[ask].file), text: `${talk.extra[ask].trim()}\n` })).filter((seed) => !fs.existsSync(seed.path)).map((seed) => (fs.existsSync(dirname(seed.path)) ? seed : { ...seed, dir: dirname(seed.path) }));
    const docs = new Map(builtins().map((s) => [s.name, s.doc]));
    const bodies = [], steps = [];
    for (const [where, keys] of [["repo", places.repo], ["folder", places.folder]]) {
      const byStarter = new Map();
      // One starter for what two picks share: with a review or a sort beside it, the fix is the bigger one's, whose fix is the same.
      const big = keys.some((k) => TALK_PICKS[k].starter === "dev-team");
      for (const key of keys) { const name = TALK_PICKS[key].starter === "dev-light" && big ? "dev-team" : TALK_PICKS[key].starter; byStarter.set(name, [...(byStarter.get(name) ?? []), key]); }
      for (const [name, picks] of byStarter) {
        const doc = docs.get(name), parts = picks.flatMap((k) => TALK_PICKS[k][where]);
        if (!doc) return refuse(`This release has no ${name} starter, so ${TALK_PICKS[picks[0]].label} cannot be set up.`);
        // A desk is work of its own, which none of these picks names: always left out, by its own word, since a part can have the same name.
        const others = [...[...doc.parts.map((p) => p.key), ...(doc.health ? ["health"] : [])].filter((k) => !parts.includes(k)), ...Object.keys(doc.residents ?? {}).map((k) => deskAlone(k))];
        const clock = picks.find((k) => TALK_PICKS[k].runs === "clock");
        bodies.push({ starters: [{ name, leaveOut: others, include: doc.parts.filter((p) => p.optional === true && parts.includes(p.key)).map((p) => p.key) }], ...(where === "repo" ? { forge, repo: homeOf(clock ?? picks[0]) } : { folder }) });
      }
    }
    // Every text this writes of each file, so Undo knows its own work from a change of somebody else, also where the writing was cut short.
    const ours = Object.fromEntries([paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath].map((path) => [path, files[path] === undefined ? [] : [sha(files[path])]]));
    for (const body of bodies) {
      const planned = await starters(overlayFs(fs, files)).preview("starter-apply", body, { surface: "console", role: "operator" });
      if (!planned.plan) return refuse(planned.refusal ?? "It could not be planned.");
      steps.push(body);
      files[paths.triggersPath] = planned.afterText;
      ours[paths.triggersPath].push(sha(planned.afterText));
    }
    const cap = all.filter((p) => !p.held).reduce((sum, p) => sum + p.usd, 0);
    // A label and a review start work wherever pi listens, so it listens to these alone, also where they are all that GitHub opens now: what
    // happens in another, or in one that is added there later, would be in no project and under no cap that stands here. Only what asks GitHub
    // by itself can be held to a list. What GitHub sends is not, and a list of a person's own is theirs: the look says so of both.
    const hears = forge === "github" && events.length > 0 ? hearsOf(repos) : { watch: null, all: false, misses: [], wider: [] }, { watch } = hears;
    const payload = { before, made, limits, watch, roles: roles.add, bodies: steps, seeds, after: files[paths.triggersPath], ours };
    const payer = roles.payer;
    return {
      digest: sha(JSON.stringify(payload)), payload,
      look: {
        name: talk.by === null ? null : talk.names[talk.by] ?? null, projects: all, cap, payer, strong: roles.strong, cheap: roles.cheap,
        does: [...places.repo.map((key) => ({ key, home: TALK_PICKS[key].runs === "clock" ? shortRepo(homeOf(key)) : listed(repos.length > 2 ? [`${repos.length} repositories`] : repos.map(shortRepo)), place: "repo" })), ...places.folder.map((key) => ({ key, home: basename(folder), place: "folder" }))],
        cannot: places.cannot, own: talk.own, forge, watch, all: hears.all, misses: hears.misses, wider: hears.wider, folder: places.folder.length > 0 ? folder : null, repos: used, homes: Object.fromEntries(places.repo.filter((k) => TALK_PICKS[k].runs === "clock").map((k) => [k, homeOf(k)])),
        files: [
          { file: "projects.json", before: before[paths.projectsFile] ?? "", after: files[paths.projectsFile] ?? before[paths.projectsFile] ?? "" },
          { file: "triggers.json", before: before[paths.triggersPath], after: files[paths.triggersPath] ?? before[paths.triggersPath] },
          { file: basename(paths.scopedLimitsPath), before: before[paths.scopedLimitsPath] ?? "", after: files[paths.scopedLimitsPath] ?? before[paths.scopedLimitsPath] ?? "" },
          ...(watch === null ? [] : [{ file: ".env", before: "", after: `POLL_REPOS=${watch.join(",")}\n` }]),
          ...seeds.map((seed) => ({ file: seed.path, before: "", after: seed.text })),
        ].filter((f) => f.before !== f.after),
      },
    };
  }
  /** What this machine hears of on GitHub once `repos` are set up: `watch`, the list it writes; `all`, any repository
   * that pi's App opens starts work, now or later; `misses` and `wider`, what a person's own list leaves out and what it names beside them. */
  function hearsOf(repos) {
    let is;
    try { is = hearing(); } catch { is = {}; }
    const own = typeof is.repos === "string" && is.repos.trim() !== "" && is.repos !== is.ours ? is.repos.split(",").map((r) => r.trim()).filter((r) => r !== "") : null;
    // Without a word on how, a list of a person's own is a poller they made, unless GitHub's secret is here too: then its events may come as
    // well, and those are held to no list.
    if (is.ingest !== "poll" && !(is.ingest === null && own !== null && is.secret !== true)) return { watch: null, all: true, misses: [], wider: [] };
    if (own === null) return { watch: repos, all: false, misses: [], wider: [] };
    const without = (list, less) => { const has = new Set(less.map((r) => r.toLowerCase())); return list.filter((r) => !has.has(r.toLowerCase())); };
    return { watch: null, all: false, misses: without(repos, own), wider: without(own, repos) };
  }
  /** Which model does the strong and which the cheap work: as it is set, else the first this machine holds that suits it. */
  function rolesFor(raw) {
    let view;
    try { view = models() ?? {}; } catch { view = {}; }
    const now = roleEntriesFor(raw.modelRoles, null), add = {}, out = {};
    for (const role of ["strong", "cheap"]) {
      const set = roleModelOf(now[role]), first = set ?? (Array.isArray(view.suggested?.[role]) ? view.suggested[role][0] : undefined);
      if (typeof first !== "string") return refuse("pi has no model to work with yet. Sign in to a subscription first, or add a key.", { needs: "model" });
      if (set === undefined || set === null) add[role] = first;
      out[role] = first;
    }
    const provider = out.strong.split("/")[0], held = (Array.isArray(view.held) ? view.held : []).find((h) => h?.provider === provider);
    return { add, ...out, payer: held?.kind === "subscription" ? { kind: "subscription", provider } : { kind: "key", provider } };
  }
  const starters = (over = fs) => createStarterActions({ paths, env, fs: over, now, readHosts, workerName, versions, builtins });

  /** Write the plan with `digest`: `{ ok }`, or `{ invalid }` with all of it taken back, `partial` where that was refused too. */
  let writing = false;
  async function setUp(...args) {
    if (writing) return { invalid: "It is being set up right now." };
    writing = true;
    try { return await write(...args); } finally { writing = false; }
  }
  async function write(digest, by, who) {
    const got = await plan();
    if (got.refusal) return { invalid: got.refusal };
    if (got.digest !== digest) return { invalid: "Something changed since you looked. Look at it again: what stands there now is what is written." };
    const p = got.payload, names = p.bodies.map((b) => b.starters[0].name), wrote = { ...p.before }, applied = [], seeded = [];
    const mark = (path) => { wrote[path] = textOf(path); };
    const back = async () => {
      const failed = [];
      for (const body of [...applied].reverse()) {
        const undo = await starters().preview("starter-undo", { names: [body.starters[0].name] }, who);
        const res = undo.plan ? await starters().apply(undo, who) : { invalid: undo.refusal };
        if (res?.ok !== true) failed.push(`starters/${body.starters[0].name}`);
      }
      if (applied.length > 0) mark(paths.triggersPath);
      for (const seed of seeded) removeSeed(seed);
      for (const path of [paths.triggersPath, paths.scopedLimitsPath, paths.projectsFile]) if (wrote[path] !== p.before[path] && putBack(path, p.before[path], wrote[path]).invalid) failed.push(basename(path));
      if (failed.length === 0) { try { fs.unlinkSync(at(TALK_UNDO_FILE)); } catch { /* not there */ } }
      return failed;
    };
    const stop = async (why) => { const failed = await back(); return { invalid: failed.length === 0 ? `${why} Nothing was changed.` : `${why} ${listed(failed)} could not be put back: press Undo, or look at it on the machine.`, ...(failed.length > 0 ? { partial: true } : {}) }; };
    // Before the first write, so a console that ends halfway leaves an Undo that knows the bytes from before.
    try { keep(at(TALK_UNDO_FILE), undoDoc({ p, names, by })); } catch (error) { return { invalid: `Its Undo could not be kept (${error?.code ?? "error"}), so nothing was changed.` }; }
    try {
      const expect = (list) => list.map((path) => ({ path, text: wrote[path] }));
      if (Object.keys(p.roles).length > 0) {
        const res = writeTriggers({ triggersPath: paths.triggersPath, mutate: (entries) => entries, mutateDocument: (doc) => ({ ...doc, modelRoles: { ...(plain(doc.modelRoles) ? doc.modelRoles : {}), default: { ...(plain(doc.modelRoles?.default) ? doc.modelRoles.default : {}), ...p.roles } } }), expect: expect([paths.triggersPath]), fs, now, ...versions });
        if (res.invalid) return await stop(`The models could not be set: ${res.invalid}.`);
        mark(paths.triggersPath);
      }
      if (p.made.length > 0) {
        const res = writeProjects({ projectsPath: paths.projectsFile, scopedLimitsPath: paths.scopedLimitsPath, triggersPath: paths.triggersPath, mutate: (list) => [...list, ...p.made], expect: expect([paths.projectsFile, paths.scopedLimitsPath]), fs });
        if (res.invalid) return await stop(`The projects could not be made: ${res.invalid}.`);
        mark(paths.projectsFile);
        const caps = writeScopedLimits({ scopedLimitsPath: paths.scopedLimitsPath, projectsPath: paths.projectsFile, mutate: (list) => [...list, ...p.limits], expect: expect([paths.scopedLimitsPath, paths.projectsFile]), fs });
        if (caps.invalid) return await stop(`The caps could not be set: ${caps.invalid}.`);
        mark(paths.scopedLimitsPath);
      }
      for (const seed of p.seeds) { fs.mkdirSync(dirname(seed.path), { recursive: true }); fs.writeFileSync(seed.path, seed.text, { flag: "wx" }); seeded.push(seed); }
      for (const body of p.bodies) {
        const entry = await starters().preview("starter-apply", body, who);
        const res = entry.plan ? await starters().apply(entry, who) : { invalid: entry.refusal };
        if (res?.ok !== true) return await stop(`${TALK_PICKS[picksWith(body)]?.label ?? "It"} could not be set up: ${res?.invalid ?? "it was refused"}.`);
        applied.push(body);
        mark(paths.triggersPath);
      }
      if (wrote[paths.triggersPath] !== (p.after ?? p.before[paths.triggersPath])) return await stop("What was written is not what stood in the look.");
      keep(at(TALK_UNDO_FILE), { ...undoFile(), done: true });
      const said = save(by, (talk) => ({ ...talk, step: "task" }));
      if (said.refusal) log(said.refusal);
    } catch (error) { return await stop(`It could not be written (${error?.code ?? "error"}).`); }
    return { ok: true, applied: names, projects: p.made.map((m) => m.id), watch: p.watch };
  }
  const picksWith = (body) => Object.keys(TALK_PICKS).find((k) => TALK_PICKS[k].starter === body.starters[0].name);
  /** `ours`: the digest of each text this writes of a file. `done`: all of it stands; a file without it was left by a console that ended halfway. */
  const undoDoc = ({ p, names, by }) => ({ v: 1, at: now(), by, done: false, watch: p.watch, before: p.before, ours: p.ours, names, made: p.made.map((m) => m.id), seeds: p.seeds.map((s) => ({ path: s.path, digest: sha(s.text), ...(s.dir ? { dir: s.dir } : {}) })) });
  const removeSeed = (seed) => {
    try { if (sha(fs.readFileSync(seed.path, "utf8")) !== (seed.digest ?? sha(seed.text))) return false; fs.unlinkSync(seed.path); } catch { return false; }
    // The folder that was made for it goes with it, unless something else is in it by now.
    if (seed.dir) { try { fs.rmdirSync(seed.dir); } catch { /* it holds more */ } }
    return true;
  };
  /** The folder of a starter whose record was never written, where it holds nothing but what is left of that write. */
  const removeUnbegun = (name) => {
    const folder = join(startersDirOf(paths.triggersPath), name);
    try {
      const left = fs.readdirSync(folder);
      if (left.some((file) => !/^applied\.json\.\d+\.tmp$/.test(file))) return false;
      for (const file of left) fs.unlinkSync(join(folder, file));
      fs.rmdirSync(folder);
      return true;
    } catch { return false; }
  };
  const putBack = (path, was, is) => (path === paths.triggersPath ? restoreTriggersText({ triggersPath: path, text: was, expect: is, fs, now }) : restoreFileText({ path, text: was, expect: is, fs }));

  function undoFile() {
    if (here === null) return null;
    const { doc } = kept(at(TALK_UNDO_FILE), 4 * 1024 * 1024);
    const paths3 = [paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath];
    if (!plain(doc) || doc.v !== 1 || !plain(doc.before) || !Array.isArray(doc.names) || !paths3.every((p) => doc.before[p] === null || typeof doc.before[p] === "string") || typeof doc.before[paths.triggersPath] !== "string" || !plain(doc.ours) || !paths3.every((p) => Array.isArray(doc.ours[p]))) return null;
    return doc;
  }
  const undoable = () => undoFile() !== null;
  /** The files that hold neither their bytes from before nor a text of ours: somebody changed those since. */
  const changedOf = (doc) => Object.keys(doc.before).filter((path) => { const is = textOf(path); return is !== doc.before[path] && !(is !== null && doc.ours[path].includes(sha(is))); });
  /** What Undo would do: `{ whole, halfway, names, changed }`, or null where nothing was set up here. `whole` puts every byte back. */
  function undoPlan() {
    const doc = undoFile();
    if (doc === null) return null;
    let changed;
    try { changed = changedOf(doc); } catch { return null; }
    return { whole: changed.length === 0, halfway: doc.done !== true && !writing, names: doc.names, changed: changed.map((p) => basename(p)), at: doc.at, digest: sha(JSON.stringify([doc.at, doc.done === true, doc.names, changed])) };
  }
  async function undo(digest, by, who) {
    const plan = undoPlan(), doc = undoFile();
    if (plan === null) return { invalid: "There is nothing to undo here." };
    if (digest !== undefined && plan.digest !== digest) return { invalid: "Something changed since you looked. Read it again." };
    const said = [];
    // The starters first, by their own Undo, which also takes their folders away and keeps an entry somebody changed.
    const listed_ = starters().listApplied(), names = [];
    for (const name of doc.names) {
      const is = listed_.find((s) => s.name === name);
      if (is === undefined) continue;
      // A folder that was made and has no record yet: the writing ended right there, so nothing of it is in any file.
      if (is.ledger === null && doc.done !== true && removeUnbegun(name)) continue;
      names.push(name);
    }
    for (const name of names) {
      const entry = await starters().preview("starter-undo", { names: [name] }, who);
      // What this leaves is ours too, said before it is written: a second press after a failure further on still knows it from a person's change.
      if (typeof entry.afterText === "string" && changedOf(doc).length === 0) { doc.ours[paths.triggersPath].push(sha(entry.afterText)); try { keep(at(TALK_UNDO_FILE), doc); } catch (error) { return { invalid: `It could not be written (${error?.code ?? "error"}). Press Undo again.`, partial: true }; } }
      const res = entry.plan ? await starters().apply(entry, who) : { invalid: entry.refusal };
      if (res?.ok !== true) return { invalid: `${res?.invalid ?? "It could not be undone."} Press Undo again.`, partial: true };
    }
    // Asked again: the starters took their time, and a change made meanwhile is a person's.
    const changed = changedOf(doc).map((path) => basename(path));
    if (changed.length === 0) {
      for (const path of [paths.triggersPath, paths.scopedLimitsPath, paths.projectsFile]) {
        const is = textOf(path);
        if (is === doc.before[path]) continue;
        // Changed after the look above: a person's or another process's, so it is not put back over.
        if (is === null || !doc.ours[path].includes(sha(is))) return { invalid: `${basename(path)} changed just now, so it was left as it is. Press Undo again.`, partial: true };
        const res = putBack(path, doc.before[path], is);
        if (res.invalid) return { invalid: `${basename(path)} could not be put back: ${res.invalid}. Press Undo again.`, partial: true };
      }
      // The folder of the starters goes too where it was made for these: an empty one is no starter's.
      try { fs.rmdirSync(startersDirOf(paths.triggersPath)); } catch { /* it holds others, or was not there */ }
    } else said.push(`${listed(changed)} changed since, so the projects ${listed(doc.made)}, their limits and the models stay. Take them away on their own pages.`);
    for (const seed of doc.seeds ?? []) if (!fs.existsSync(seed.path)) { if (seed.dir) { try { fs.rmdirSync(seed.dir); } catch { /* not made, or it holds something */ } } } else if (!removeSeed(seed)) said.push(`${seed.path} stays, since you changed it.`);
    if (Array.isArray(doc.watch)) said.push(`On GitHub pi still watches ${listed(doc.watch.map(shortRepo))} alone, by POLL_REPOS in its settings.`);
    try { fs.unlinkSync(at(TALK_UNDO_FILE)); } catch { /* gone */ }
    save(by, (talk) => ({ ...talk, step: "look" }));
    return { ok: true, said };
  }

  /** Whether nothing stands yet: a triggers file with no automation and nobody resident in it. One that is not there or does not read is not that. */
  function fresh() {
    try { const raw = JSON.parse(textOf(paths.triggersPath)); return plain(raw) && Array.isArray(raw.triggers) && raw.triggers.length === 0 && Object.keys(plain(raw.residents) ? raw.residents : {}).length === 0; } catch { return false; }
  }
  /** What starts an issue of `repo` on `forge`, by the files as they are: `{ project, with, label }`, `with` as Start it names an automation (`startKey`), or null where nothing meant for an issue does. */
  function starts(forge, repo) {
    try {
      // An Azure DevOps work item belongs to its whole project, so it is named without the repository.
      const member = `${forge}:${repo}`.toLowerCase(), got = startsOf(`${forge === "azure" ? `azure:${repo.split("/")[0]}` : `${forge}:${repo}`}#1`, { projects: parseProjects(textOf(paths.projectsFile) ?? "[]", paths.projectsFile).filter((p) => p.members.some((m) => m.toLowerCase() === member)), triggers: { entries: JSON.parse(textOf(paths.triggersPath)).triggers } });
      for (const label of Object.values(TALK_PICKS).map((p) => p.takes).filter(Boolean)) {
        const found = got?.offers.find((o) => o.member.toLowerCase() === member && o.automation.labels.includes(label));
        if (found) return { project: got.project, with: startKey(found.automation), label };
      }
      return null;
    } catch { return null; }
  }
  /** What this machine holds to work with (`readHeldModels`), or nothing where that could not be read. */
  const held = () => { try { return models() ?? {}; } catch { return {}; } };

  /** What this machine is to hear of since Set it up: `{ at, repos }`, or null where nothing stands or it is in a folder alone. */
  const hears = () => { const doc = undoFile(), forge = read().talk?.place.forge ?? null; return doc?.done === true && forge !== null ? { at: doc.at, repos: Array.isArray(doc.watch) ? doc.watch : null } : null; };

  return { read, save, plan, setUp, undoPlan, undo, hears, fresh, held, starts, inputs: () => writeInputs({ paths: [paths.triggersPath, paths.projectsFile, paths.scopedLimitsPath], fs }) };
}
