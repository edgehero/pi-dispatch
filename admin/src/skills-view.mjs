/**
 * A project's skills (issue #1355, the WorkSkillsCalm card), assembled for its page and for a trigger's: every skill pi can load in
 * a job there, what it declares, what it calls, what starts it and where it lives. Pure: the answers come from
 * `makeSkillReads` (the repositories and the hosts' own places) and `readFolderSkills` (a folder on this host), and the
 * triggers from the triggers file, so nothing here reads anything.
 *
 * WHICH SKILL A NAME MEANS is the loader's order (`DES-FLOW-RESOLUTION-TWO-ADVISORY-LAYERS`): the job's repository or folder,
 * the trigger's `run.skillsDir`, the overlay, then the staged packages. A name is followed from where it is written: a
 * trigger's flow from each place the trigger can run in, a step's `uses` from each place its skill is loaded in. Where a place
 * on the way was not read, what the name means is not known, and nothing is said to start or not to start.
 */
import { basename } from "node:path";
import { createHash } from "node:crypto";
import { askedRepository, HOST_SKILLS_ASK, SKILL_ASKS_A_PAGE, skillsDirDigest } from "@edgehero/pi-dispatch/skill-asks";
import { flowInputOf } from "@edgehero/pi-dispatch/host-loads";

/** The most folders one page reads, each a few git processes. */
export const SKILL_FOLDERS_MAX = 8;
/** The most skills one page lists; the rest are counted. */
export const SKILL_ROWS_MAX = 200;

const isFolder = (member) => /^(?:\/|[A-Za-z]:[\\/])/.test(member);
const put = (map, key, value) => (map.has(key) ? map.get(key).push(value) : map.set(key, [value]));
const hash12 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 12);

/** The project's members a page reads: its repositories, and the folders this console may hold. */
export function skillMembersOf(members) {
  const list = (Array.isArray(members) ? members : []).filter((m) => typeof m === "string");
  const repositories = list.filter((m) => askedRepository(m) !== null);
  const folders = list.filter(isFolder);
  return { repositories: repositories.slice(0, SKILL_ASKS_A_PAGE), moreRepositories: Math.max(0, repositories.length - SKILL_ASKS_A_PAGE), folders: folders.slice(0, SKILL_FOLDERS_MAX), moreFolders: Math.max(0, folders.length - SKILL_FOLDERS_MAX) };
}

/**
 * Whether an automation of `forge` that names the repository `named` means `repo`, a member's path. Azure DevOps names it by its last part alone:
 * a work item belongs to a project there, so the file says which repository, and never whose.
 */
export function namesRepository(forge, named, repo) {
  const [a, b] = [named.toLowerCase(), repo.toLowerCase()];
  return a === b || (forge === "azure" && !a.includes("/") && b.split("/").at(-1) === a);
}

/**
 * The repository all jobs of a trigger are in, where it names one. A comment rule of Azure DevOps names it for a work item alone, which belongs to none there: it takes the comments of every
 * repository, and a pull request brings its own (issue #1865).
 */
export const onlyRepositoryOf = ({ type, forge, repository }) => (typeof repository === "string" && !(forge === "azure" && type === "comment") ? repository : undefined);

/** The members a trigger's jobs run in: a folder's own, the repository it names, or every one of its forge, whose events it takes. */
export function triggerMembers(trigger, members) {
  if (trigger === null || typeof trigger !== "object" || trigger.type === "watch") return [];
  if (trigger.forge === undefined || trigger.forge === null || trigger.runKind === "local") return typeof trigger.folder === "string" ? members.filter((m) => isFolder(m) && m === trigger.folder.replace(/(?<=.)\/+$/, "")) : [];
  const only = onlyRepositoryOf(trigger);
  return members.filter((m) => {
    const asked = askedRepository(m);
    return asked?.kind === trigger.forge && (only === undefined || namesRepository(trigger.forge, only, asked.repo));
  });
}

/**
 * Which automations start work in project `id`, by index, the ones of those that name no repository and so take the events of every one their
 * forge sends (`anywhere`), and the one that keeps its roadmap: `{ here, anywhere, roadmap }`, or null where the triggers file or the project
 * was not read. An agent's copy of a trigger holds neither its forge nor whose roadmap it keeps, so the load says it.
 */
export function projectStartsOf(snapshot, id) {
  const list = snapshot?.triggers;
  const project = (Array.isArray(snapshot?.projects?.projects) ? snapshot.projects.projects : []).find((p) => p?.id === id) ?? null;
  if (project === null || !Array.isArray(list?.triggers) || list.invalid || list.unreadable) return null;
  const here = list.triggers.filter((t) => triggerMembers(t, project.members ?? []).length > 0);
  return { here: here.map((t) => t.index), anywhere: here.filter((t) => typeof t.forge === "string" && t.runKind !== "local" && onlyRepositoryOf(t) === undefined).map((t) => t.index), roadmap: list.triggers.find((t) => t.roadmap === id)?.index ?? null };
}

/** Where a repository's read stands, for the page: its own answer, or what became of the ask. */
function repositoryPlace(member, kept, now) {
  const { kind, repo } = askedRepository(member);
  const at = { id: member, kind: "repository", forge: kind, repo, label: repo };
  if (kept === null) return { ...at, state: "unkept", list: null };
  const answer = kept.repositories.get(member) ?? null;
  if (answer !== null) {
    const { state, skills, more, unnamed, unknown, ...rest } = answer;
    return { ...at, ...rest, state, list: state === "read" ? { skills, more, unnamed, ...(unknown ? { unknown } : {}) } : null };
  }
  const ask = kept.asks.get(member);
  return { ...at, state: ask ? "reading" : "unasked", ...(ask ? { askedMs: Math.max(0, now - ask.at), taken: ask.state === "taken" } : {}), list: null };
}

function folderPlace(member, read) {
  const at = { id: member, kind: "folder", label: basename(member) || member };
  if (read?.over) return { ...at, state: "over", commit: read.head, reason: read.over, list: null };
  if (!read || read.unreachable || !read.listed) return { ...at, state: "absent", list: null };
  return { ...at, state: "read", commit: read.head, list: read.listed };
}

/** The hosts' own places as one list: the same skill on two hosts is one row that names both. */
function hostPlaces(kept, hostNames) {
  const silent = [];
  const cut = [];
  const by = new Map();
  for (const name of hostNames) {
    const answer = kept?.hosts.get(name) ?? null;
    if (answer === null) {
      silent.push(name);
      continue;
    }
    if (answer.cut) cut.push(name);
    for (const place of answer.places) {
      const at = { source: place.source, ...(place.package ? { package: place.package, version: place.version } : {}), ...(place.digest ? { digest: place.digest } : {}) };
      const key = JSON.stringify(at);
      const held = by.get(key) ?? { ...at, hosts: [], rows: new Map(), more: 0, unnamed: 0, unknown: [] };
      held.hosts.push(name);
      held.more = Math.max(held.more, place.more);
      held.unnamed = Math.max(held.unnamed, place.unnamed);
      if (place.unknown) held.unknown.push({ host: name, why: place.unknown });
      for (const skill of place.skills) {
        const sig = JSON.stringify(skill);
        held.rows.set(sig, { skill, hosts: [...(held.rows.get(sig)?.hosts ?? []), name] });
      }
      by.set(key, held);
    }
  }
  const order = ["trigger", "overlay", "package"];
  return { silent, cut, places: [...by.values()].sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source)) };
}

/**
 * `{ places, shared, silent, cut, untold, rows, more, unnamed, whole, declared, total, known, starts, moreRepositories, moreFolders, hostsAsked }`,
 * `starts` whether each trigger's skill was found in each place it runs in: `{ index, place, found }`, null where not known.
 *
 * `project` is `{ id, members }`; `triggers` the display triggers, null where the file could not be read; `kept` is
 * `makeSkillReads().read()`'s answer, null where Valkey did not give one; `folders` a map of a folder to
 * `readFolderSkills({ listed: true })`; `hostNames` the hosts whose workers run. Each row is one skill of one place:
 * `{ id, place, skill, hosts?, startedBy, calls, behind, startsKnown }`.
 */
export function projectSkillsView({ project, triggers = null, kept = null, folders = new Map(), hostNames = [], hostsUnread = false, hostsPart = false, now = Date.now() }) {
  const { repositories, folders: named, moreRepositories, moreFolders } = skillMembersOf(project.members);
  const members = [...repositories.map((m) => repositoryPlace(m, kept, now)), ...named.map((m) => folderPlace(m, folders.get(m)))];
  const { silent, cut, places } = hostPlaces(kept, hostNames);
  const list = Array.isArray(triggers) ? triggers : [];
  const reach = new Map(list.map((t) => [t, triggerMembers(t, members.map((p) => p.id))]).filter(([, places_]) => places_.length > 0));
  const digests = new Map();
  for (const t of reach.keys()) if (typeof t.skillsDir === "string") digests.set(skillsDirDigest(t.skillsDir), [...(digests.get(skillsDirDigest(t.skillsDir)) ?? []), t]);

  const rows = [];
  // The rows by what is asked of them below, once a step of every skill: a place's skill of a name that loads, every row of a name.
  const loading = new Map();
  const everyOf = new Map();
  const row = (place, skill, extra = {}) => {
    const made = { id: hash12(JSON.stringify([place.id, skill.file, extra.hosts ?? null])), place, skill, startedBy: [], behind: [], startsKnown: true, ...extra };
    rows.push(made);
    put(everyOf, skill.name, made);
    if (skill.state === "loads") put(loading, `${place.id}\0${skill.name}`, made);
    return made;
  };
  for (const place of members) for (const skill of place.list?.skills ?? []) row(place, skill);
  const shared = places.filter((p) => p.source !== "trigger" || digests.has(p.digest)).map((p) => ({ ...p, kind: p.source, id: `${p.source}:${p.package ?? p.digest ?? ""}:${p.version ?? ""}`, ...(p.digest ? { triggers: digests.get(p.digest).map((t) => t.index), label: basename(digests.get(p.digest)[0].skillsDir) } : {}) }));
  for (const place of shared) for (const { skill, hosts } of place.rows.values()) row(place, skill, { hosts });

  const loads = (place, name) => loading.get(`${place.id}\0${name}`) ?? [];
  const whole = (place) => place.list !== null && place.list.unknown === undefined && place.list.more === 0;
  // A file that did not open may be a skill of any name, so a name that is not among the others is not known to be absent.
  const allNamed = (skills) => skills.every(({ state }) => state !== "shut" && state !== "busy");
  /** The rows a name is loaded from in one member for one trigger (null for no trigger's own folder), or null where it is not known. */
  const resolve = (member, trigger, name) => {
    const own = loads(member, name);
    if (own.length > 0) return own;
    if (!whole(member) || !allNamed(member.list.skills)) return null;
    const input = trigger === null ? { packages: true, excludeExtensions: [], skillsDir: null } : flowInputOf({ run: trigger });
    for (const source of ["trigger", "overlay", "package"]) {
      if (source === "trigger" && !input.skillsDir) continue;
      if (source === "package" && !input.packages) continue;
      const tier = shared.filter((p) => p.source === source && (source !== "trigger" || p.digest === skillsDirDigest(input.skillsDir)) && !(source === "package" && input.excludeExtensions.includes(p.package)));
      if (source === "trigger" && tier.length === 0) return null;
      for (const p of tier) {
        const hit = loads(p, name);
        if (hit.length > 0) return hit;
        if (p.unknown.length > 0 || p.more > 0 || !allNamed([...p.rows.values()].map(({ skill }) => skill))) return null;
      }
    }
    return silent.length > 0 || cut.length > 0 || kept === null || hostsUnread || hostsPart ? null : [];
  };

  let known = triggers !== null;
  const starts = [];
  const said = new Map();
  const begin = (found, entry, name) => {
    if (found === null) {
      known = false;
      for (const r of everyOf.get(name) ?? []) r.startsKnown = false;
      return;
    }
    const key = `${entry.kind} ${entry.index ?? `${entry.skill} ${entry.step}`}`;
    for (const r of found) {
      const keys = said.get(r) ?? said.set(r, new Set()).get(r);
      if (keys.has(key)) continue;
      keys.add(key);
      r.startedBy.push(entry);
    }
  };
  // One that is switched off (issue #1359) still names the skill, which is what a person looks for here, and starts nothing: the
  // page says so beside it. A merge grant's review goes on for work already begun, so it says nothing of its trigger's switch.
  const offOf = (t) => (t.off === true ? { off: true } : {});
  for (const [t, where] of reach) {
    for (const member of members.filter((p) => where.includes(p.id))) {
      if (typeof t.flow === "string") {
        const found = resolve(member, t, t.flow);
        starts.push({ index: t.index, place: member.id, found: found === null ? null : found.length > 0 });
        begin(found, { kind: "trigger", index: t.index, ...offOf(t) }, t.flow);
        // The place's own file of that name, where pi does not load it: what names it is who misses it.
        begin((everyOf.get(t.flow) ?? []).filter((r) => r.place === member && r.skill.state !== "loads" && r.skill.state !== "taken"), { kind: "trigger", index: t.index, ...offOf(t) }, t.flow);
      }
      // A merge grant's review loads no staged package and no skills folder (merge-review.mjs), whatever its trigger's jobs load.
      if (typeof t.mergeGrant?.review?.flow === "string") begin(resolve(member, { packages: false }, t.mergeGrant.review.flow), { kind: "review", index: t.index }, t.mergeGrant.review.flow);
    }
  }
  for (const r of rows) {
    r.calls = [...new Set((r.skill.steps ?? []).map((s) => s.uses).filter(Boolean))];
    if (r.skill.state !== "loads") continue;
    const from = members.includes(r.place) ? [r.place] : members;
    (r.skill.steps ?? []).forEach((step, i) => {
      if (step.uses) for (const member of from) begin(resolve(member, null, step.uses), { kind: "step", skill: r.skill.name, step: i + 1 }, step.uses);
    });
    if (from !== members) continue;
    r.behind = members.filter((member) => loads(member, r.skill.name).length > 0).map((member) => member.label);
  }
  if (triggers === null) for (const r of rows) r.startsKnown = false;

  return {
    id: project.id,
    places: members,
    shared: shared.map(({ rows: _rows, ...place }) => place),
    silent,
    cut,
    // A trigger's skills folder no host told of: what it holds is not known, so it is said.
    untold: [...digests].filter(([digest]) => !shared.some((p) => p.digest === digest)).flatMap(([, ts]) => ts.map((t) => t.index)),
    rows: ordered(rows).slice(0, SKILL_ROWS_MAX),
    more: Math.max(0, rows.length - SKILL_ROWS_MAX) + members.reduce((n, p) => n + (p.list?.more ?? 0), 0) + shared.reduce((n, p) => n + p.more, 0),
    unnamed: members.reduce((n, p) => n + (p.list?.unnamed ?? 0), 0) + shared.reduce((n, p) => n + p.unnamed, 0),
    whole: members.every(whole) && silent.length === 0 && cut.length === 0 && !hostsUnread && !hostsPart && kept !== null && moreRepositories + moreFolders === 0,
    declared: rows.filter((r) => r.skill.steps).length,
    total: rows.length,
    known,
    starts,
    moreRepositories,
    moreFolders,
    hostsAsked: silent.length > 0 && kept?.asks.has(HOST_SKILLS_ASK) === true,
    ...(kept?.askFailed ? { askFailed: true } : {}),
    ...(kept === null ? { unkept: true } : {}),
    ...(triggers === null ? { triggersUnread: true } : {}),
    ...(hostsUnread ? { hostsUnread: true } : hostsPart ? { hostsPart: true } : {}),
  };
}

/**
 * An agent token's copy of the view: which skills are where, how many steps each declares and what starts it. No step's name,
 * no line of any file and no author: a model is handed no text a repository chose but its skills' names, which are held to
 * their charset.
 */
export function skillsForAgent(view) {
  if (view === null || typeof view !== "object") return null;
  const place = ({ author: _author, list, ...rest }) => ({ ...rest, list: list === null || list === undefined ? null : { skills: [], more: list.more, unnamed: list.unnamed, ...(list.unknown ? { unknown: list.unknown } : {}) } });
  const places = new Map([...view.places, ...view.shared].map((p) => [p.id, place(p)]));
  return {
    ...view,
    places: view.places.map((p) => places.get(p.id)),
    shared: view.shared.map(({ list: _list, ...p }) => p),
    rows: view.rows.map(({ skill: { steps, what: _what, front: _front, mentions: _mentions, ...skill }, place: at, ...row }) => ({ ...row, place: places.get(at.id), skill: { ...skill, ...(steps ? { stepCount: steps.length } : {}) } })),
  };
}

/**
 * Place by place, and in each what something starts first, every skill followed by the ones it calls, then what nothing
 * reaches: the reader meets a flow before its parts, and what is left over last.
 */
function ordered(rows) {
  const out = new Set();
  const places = [...new Set(rows.map((r) => r.place))];
  for (const place of places) {
    const own = rows.filter((r) => r.place === place).sort((a, b) => (a.skill.name < b.skill.name ? -1 : a.skill.name > b.skill.name ? 1 : 0));
    const follow = (r) => {
      if (out.has(r)) return;
      out.add(r);
      for (const name of r.calls) for (const called of own) if (called.skill.name === name) follow(called);
    };
    for (const r of own) if (r.startedBy.some((s) => s.kind !== "step")) follow(r);
    for (const r of own) if (r.startedBy.length > 0) follow(r);
    for (const r of own) follow(r);
  }
  return [...out];
}

/** The row a page opens beside the list: the one its address names, else the first that loads, else the first. */
export function chosenSkill(view, { skill = null, of = null } = {}) {
  const rows = view?.rows ?? [];
  if (skill !== null) return rows.find((r) => r.skill.name === skill && (of === null || r.id === of)) ?? null;
  return rows.find((r) => r.skill.state === "loads") ?? rows[0] ?? null;
}
