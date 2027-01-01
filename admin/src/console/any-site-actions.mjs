/**
 * `project-any-site` (issue #1876, REQ-EGRESS-ANY-SITE, the WorkNetworkCalm card's `p-wnc-any`): whether the jobs of one project may reach every
 * public site that nobody blocks. A person's switch, in the project's Settings and beside each Allow: no tool, no agent, no chat card and no
 * kept page has it (`action-policy.mjs`, `PAGE_UNASKABLE`). Off applies at once, with an Undo; on waits for a Confirm.
 *
 * WHAT THE PREVIEW SAYS BEFORE IT IS ON is what that lets out: what the project's jobs hold, by name; whether whoever likes may write what they
 * read; and what stays shut. Names of secrets, never a value: an automation's own from the triggers file, a bundle's as its last run recorded
 * them. Who may write an issue is asked of the machines (`issue-writers`), since the console holds no forge credential. What could not be
 * read is said, and never left out: a gap there would read as "nothing" and "nobody".
 */
import { projectsOfTrigger } from "@edgehero/pi-dispatch/trigger-projects";
import { planProjectAnySite, listed } from "../egress-plans.mjs";
import { anySiteHeld } from "../egress-view.mjs";
import { plural } from "./confirm-view.mjs";

export const ANY_SITE_ACTION = "project-any-site";
const FORGES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
const MACHINES_ASKED = 3;
const REPOS_ASKED = 16;
const NAMES_SHORT = 84;
const byOf = (ctx) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ctx.session?.name ?? "") ? ctx.session.name : "console");
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const forgeOf = (member) => { const at = member.indexOf(":"); return at > 0 && Object.hasOwn(FORGES, member.slice(0, at)) ? member.slice(0, at) : null; };

/** The repositories and folders of a project, by what gives access to them. */
function membersBy(project) {
  const repos = (project.members ?? []).filter((m) => typeof m === "string" && forgeOf(m) !== null);
  return { repos, folders: (project.members ?? []).length - repos.length };
}

/**
 * `{ names, unnamed, unread, folderForge }`: the secrets the project's jobs may hold, each once, the bundles whose names no run has recorded, whether the
 * triggers file was not read, and whether a task on a folder of it gets a GitHub token (`run.github`). `forward` is what this machine hands every job (`PI_FORWARD_ENV`).
 */
function secretsOf({ project, projects, doc, bundles, forward = [] }) {
  if (doc === null) return { names: [...new Set(forward)], unnamed: [], unread: true, folderForge: false };
  const names = new Set();
  let folderForge = false;
  for (const entry of Array.isArray(doc.triggers) ? doc.triggers : []) {
    if (!projectsOfTrigger(entry, projects).includes(project.id)) continue;
    folderForge ||= entry.run?.github === true;
    for (const held of [entry.run?.secrets, entry.run?.secretFiles]) if (plain(held)) for (const name of Object.keys(held)) names.add(name);
  }
  const unnamed = [];
  for (const [id, bound] of Object.entries(plain(doc.secretBundles) ? doc.secretBundles : {})) {
    if (!plain(bound) || bound.project !== project.id) continue;
    const said = (bundles ?? []).find((b) => b.id === id)?.last?.variables;
    if (Array.isArray(said) && said.length > 0) for (const name of said) names.add(String(name)); else unnamed.push(id);
  }
  for (const name of forward) names.add(name);
  return { names: [...names], unnamed, unread: false, folderForge };
}

/**
 * The forge access the jobs hold, a phrase for each forge. Only a GitHub App gives a token for one repository that ends with the job; any other is the
 * machine's own, which reaches what that login reaches and goes on after the job (`held-by-jobs.mjs` says the same of one automation). A machine that
 * doesn't say which it has is taken for the wider one, and said so.
 */
function accessOf({ repos, folderForge, hosts }) {
  const nameOf = (repo) => repo.slice(repo.indexOf(":") + 1);
  return [...new Set([...repos.map(forgeOf), ...(folderForge ? ["github"] : [])])].map((kind) => {
    const theirs = repos.filter((repo) => forgeOf(repo) === kind);
    const at = theirs.length === 0 ? null : theirs.length === 1 ? nameOf(theirs[0]) : `${theirs.length} repositories`;
    if (kind === "github" && hosts.length > 0 && hosts.every((h) => h.githubLogin === "app")) return { short: `the GitHub access of ${at ?? "its folder tasks"}`, full: `the GitHub access of ${at ?? "its folder tasks"}, which ends with the job` };
    const own = kind !== "github" ? [] : hosts.filter((h) => ["gh", "pat"].includes(h.githubLogin)).map((h) => h.name);
    const sure = kind !== "github" || own.length > 0;
    return { short: `a machine's own ${FORGES[kind]} login`, full: `${own.length > 0 ? `the ${FORGES[kind]} login of ${listed(own)} itself` : `the machine's own ${FORGES[kind]} login`}, which may reach more than ${at ?? "the folder"} and goes on after the job${sure ? "" : " (no machine says whose login it is, so take it for that)"}` };
  });
}

/** What the jobs hold, `{ short, full }`: the first within a preview's small line, the second with every name. */
export function holdsWords({ repos, folders, secrets, hosts = [] }) {
  const access = accessOf({ repos, folderForge: secrets.folderForge === true, hosts });
  const files = repos.length === 0 && folders > 0 ? [`the files of ${folders === 1 ? "its folder" : "its folders"}`] : [];
  const bundles = secrets.unnamed.map((id) => `the secrets of ${id}`);
  const rest = [...files, ...secrets.names, ...bundles];
  const all = [...access.map((one) => one.short), ...rest], whole = [...access.map((one) => one.full), ...rest];
  const last = secrets.unread || secrets.forwardUnread ? ["secrets that could not be read"] : [];
  const lost = [...(secrets.unread ? last : []), ...(secrets.forwardUnread ? ["what this machine hands to every job, its PI_FORWARD_ENV, which could not be read"] : [])];
  let n = all.length;
  const short = () => listed([...all.slice(0, n), ...(n < all.length ? [plural(all.length - n, "more secret")] : []), ...last]);
  while (n > 1 && short().length > NAMES_SHORT) n -= 1;
  return { short: all.length + last.length === 0 ? "the files it works on" : short(), full: [...(whole.length === 0 ? ["the files it works on"] : whole), ...lost].join("; ") };
}

/** Who may write an issue in its repositories, `{ anyone, accounts, members, unread }` each a list, from the machines that answer. */
async function writersOf(repos, hosts, ctx) {
  const asked = repos.slice(0, REPOS_ASKED), said = new Map();
  const answers = asked.length === 0 ? [] : await Promise.all(hosts.slice(0, MACHINES_ASKED).map((host) => ctx.a.hostRequests.askHost({ host, op: "issue-writers", phase: "plan", input: { repos: asked }, by: byOf(ctx) }).catch(() => null)));
  // The widest of what the machines say: one whose login sees less says less.
  for (const got of answers) for (const { repo, who } of got?.state === "planned" && Array.isArray(got.plan?.rows) ? got.plan.rows : []) {
    const order = ["unread", "members", "accounts", "anyone"];
    if (asked.includes(repo) && order.indexOf(who) > order.indexOf(said.get(repo) ?? "unread")) said.set(repo, who);
  }
  const of = (who) => repos.filter((repo) => (said.get(repo) ?? "unread") === who).map((repo) => repo.slice(repo.indexOf(":") + 1));
  return { anyone: of("anyone"), accounts: of("accounts"), members: of("members"), unread: of("unread") };
}

/** Whose words the jobs read, `{ short: [words, small] | null, full }`. */
export function writersWords({ anyone, accounts, members, unread }) {
  const at = (repos) => (repos.length <= 3 ? listed(repos) : `${repos.length} repositories`);
  const full = [
    ...(anyone.length > 0 ? [`Anyone may write an issue in ${at(anyone)}, and pi reads it: such a text can ask it to send these anywhere`] : []),
    ...(accounts.length > 0 ? [`Everyone with an account there may write an issue in ${at(accounts)}, and pi reads it`] : []),
    ...(members.length > 0 ? [`Only who was let in may write an issue in ${at(members)}`] : []),
    ...(unread.length > 0 ? [`Who may write an issue in ${at(unread)} could not be read, so take it that anyone may. pi reads it`] : []),
  ];
  const short = anyone.length > 0 ? ["Anyone may write an issue there", "and pi reads it"] : accounts.length > 0 ? ["Everyone with an account there may write an issue", "and pi reads it"]
    : unread.length > 0 ? ["Who may write an issue there is not known", "take it that anyone may, and pi reads it"] : null;
  return { short, full };
}

/** What each machine makes of it: one whose proxy can't hold it keeps to the lists, and one with no policy held nothing before. */
export function machineLines(read) {
  if (read === null) return { lines: ["Which machines can hold this could not be read just now: one that can't keeps its jobs to the lists"], cannot: [] };
  const of = (test) => read.hosts.filter(test).map((h) => h.name);
  const cannot = of((h) => Array.isArray(h.egressAnySite) && h.egressAnySite.some((l) => !l.able));
  // One with no policy, or with OpenShell alone, has no proxy that could say it.
  const silent = of((h) => !Array.isArray(h.egressAnySite) && !(Array.isArray(h.egressLists) && h.egressLists.every((l) => l.runtime === "openshell")));
  const none = of((h) => Array.isArray(h.egressLists) && h.egressLists.length === 0);
  const shell = of((h) => Array.isArray(h.egressLists) && h.egressLists.some((l) => l.runtime === "openshell"));
  return {
    cannot,
    lines: [
      ...(cannot.length > 0 ? [`On ${listed(cannot)} the proxy is from before this, so its jobs keep to the lists there. pi-dispatch up on that machine makes its proxy again, once, which ends the connections of the jobs that run`] : []),
      ...(silent.length > 0 ? [`${listed(silent)} ${silent.length === 1 ? "does" : "do"} not say whether ${silent.length === 1 ? "its proxy" : "their proxies"} can hold this. One that can't keeps its jobs to the lists`] : []),
      ...(shell.length > 0 ? [`A job on OpenShell (${listed(shell)}) keeps to the lists: it has a policy of its own`] : []),
      ...(none.length > 0 ? [`${listed(none)} ${none.length === 1 ? "runs" : "run"} no egress policy: jobs there reach every host as it is`] : []),
      ...(read.unread ? ["Some machines could not be read, and are not in this"] : []),
    ],
  };
}

/** Whether the switch a press turned on (`plan`) is off again: only where it still says what that press wrote, so another person's is never undone. */
export async function anySiteOffAgain(anySite, plan, entry, ctx) {
  try {
    const out = await anySite.preview({ project: plan.project, on: false }, ctx);
    return Boolean(out?.payload) && out.plan?.since === plan.since && (await anySite.apply({ ...entry, ...out }, ctx))?.ok === true;
  } catch {
    return false;
  }
}

/** The action, from the table's own file action, its writer and its bounded snapshot read. */
export function makeAnySite({ fileAction, writeProjects, snapshotOf, text, BadRequest }) {
  const base = fileAction({
    name: ANY_SITE_ACTION, kind: ANY_SITE_ACTION,
    build: (body, ctx) => {
      const id = text(body, "project", { required: true, max: 64 });
      if (typeof body.on !== "boolean") throw new BadRequest("on must be true or false");
      return planProjectAnySite({ params: { id, on: body.on, since: new Date(Number(ctx.now())).toISOString(), by: byOf(ctx) }, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs });
    },
    target: (ctx) => ctx.a.paths.projectsFile,
    write: writeProjects,
  });
  return {
    ...base,
    needs: [...base.needs, "hostRequests", "fleet"],
    /**
     * Why a job of a project with any site may still be refused a site now, in words, or null where every machine gives it. A job lands on any of them, so an
     * answer that says Open to you now stands on all: one with an older proxy or OpenShell would spend a run on the same refusal.
     */
    async unheld(ctx) {
      const { snapshot } = (await snapshotOf(ctx)) ?? {}, q = snapshot?.queue ?? {};
      if (!Array.isArray(snapshot?.hostBudgets) || q.fleetDegraded || q.registryReadInPart === true) return "Which machines can give any site could not be read just now";
      const hosts = snapshot.hostBudgets.filter((h) => typeof h?.name === "string");
      if (hosts.length === 0) return "No machine runs now, so none can give any site";
      const cannot = hosts.filter((h) => !anySiteHeld([h])).map((h) => h.name);
      return cannot.length === 0 ? null : `${listed(cannot)} can't give any site yet, and a job there would meet the same closed site. Fleet > Network says what ${cannot.length === 1 ? "it needs" : "they need"}`;
    },
    async preview(body, ctx) {
      const out = await base.preview(body, ctx);
      if (!out.plan) return out;
      if (out.plan.on === false) return { ...out, extra: { ...out.extra, atOnce: true } };
      const got = await snapshotOf(ctx);
      const q = got?.snapshot?.queue ?? {};
      const read = Array.isArray(got?.snapshot?.hostBudgets) ? { hosts: got.snapshot.hostBudgets.filter((h) => typeof h?.name === "string"), unread: Boolean(q.fleetDegraded) || q.registryReadInPart === true } : null;
      let doc = null;
      try { doc = JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8")); } catch (error) { doc = error?.code === "ENOENT" ? { triggers: [] } : null; }
      if (Array.isArray(doc)) doc = { triggers: doc };
      const project = out.plan.subject, { repos, folders } = membersBy(project);
      // What every job here gets beside its own; another machine's list is in its own .env, which nobody here reads.
      // Read from the deployment's .env as the worker reads it: this console's own environment doesn't have the line, and a name left out would read as not held.
      let handed = null;
      try { handed = ctx.a.readHostEnv(["PI_FORWARD_ENV"]); } catch { /* said below */ }
      const forwardUnread = handed === null || handed.unread.includes("PI_FORWARD_ENV");
      const forward = String(handed?.env?.PI_FORWARD_ENV ?? "").split(",").map((name) => name.trim()).filter((name) => /^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name));
      const secrets = secretsOf({ project, projects: out.plan.projects, doc: plain(doc) ? doc : null, bundles: got?.snapshot?.secretBundles?.bundles, forward });
      secrets.forwardUnread = forwardUnread;
      const holds = holdsWords({ repos, folders, secrets, hosts: read?.hosts ?? [] });
      const writers = writersWords(await writersOf(repos, (read?.hosts ?? []).map((h) => h.name), ctx));
      const machines = machineLines(read);
      return {
        ...out,
        widens: true,
        payload: { ...out.payload, anySite: { project: project.id, holds: holds.short, writers: writers.short, cannot: machines.cannot } },
        summary: [
          out.summary[0], out.summary[1],
          `What its jobs hold can be sent anywhere: ${holds.full}; and what a job has for its model`,
          ...((read?.hosts ?? []).length > 1 ? ["What another machine hands to every job, its PI_FORWARD_ENV, is not in this list"] : []),
          ...writers.full, ...out.summary.slice(2), ...machines.lines,
        ],
      };
    },
  };
}

export const ANY_SITE_WRITE_RULE = Object.freeze({
  fields: ["project", "on"], danger: false,
  undo: (out) => (out.plan.on ? `Hold ${out.plan.project} to its lists again` : `Let ${out.plan.project} reach any site again`),
  inverse: (out) => ({ action: ANY_SITE_ACTION, body: { project: out.plan.project, on: !out.plan.on } }),
  confirmLabel: (out) => (out.plan.on ? `Let ${out.plan.project} reach any site` : "Hold it to its lists"),
  done: (out) => (out.plan.on ? `${out.plan.project} may reach any site from now on` : `${out.plan.project} is held to its lists again`),
});
