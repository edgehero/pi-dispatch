import assert from "node:assert/strict";
import { listedFacts, listing } from "@edgehero/pi-dispatch/skill-listing";
import { skillFileOf } from "@edgehero/pi-dispatch/skill-file";
import { hostSkillsOf, repositorySkillsOf, skillsDirDigest } from "@edgehero/pi-dispatch/skill-asks";
import { parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { projectSkillsView } from "../../src/skills-view.mjs";
import { triggerGolden } from "./trigger-goldens.mjs";

// Issue #1355: a project's Skills page, the WorkSkillsCalm card's story and the states the card only names. Each skill is a real
// SKILL.md put through the worker's own listing and read back as a key gives it, so a golden draws what a host would answer.

export const NOW = Date.UTC(2026, 11, 13, 15, 39, 8);
const iso = (ms) => new Date(ms).toISOString();
const MIN = 60_000;
const DAY = 86_400_000;
const SHA = "9c1e2f4b7d3a5c6e8f0a1b2c3d4e5f6a7b8c9d0e";
const SHA2 = "4d0b7e19c2a8f6351e7d9b0c4a2f8e6d1b3c5a70";

/** A SKILL.md: its frontmatter's fields and, for `[id, name, uses?]` each, its steps. */
export const skillMd = (name, description, steps = [], extra = []) => ["---", `name: ${name}`, `description: ${description}`, ...extra, ...(steps.length ? ["steps:", ...steps.flatMap(([id, text, uses]) => [`  - id: ${id}`, `    name: ${text}`, ...(uses ? [`    uses: ${uses}`] : [])])] : []), "---", "", "# How", ""].join("\n");
/** The worker's own list of these files, gone through at once. */
export const listOf = (files) => {
  const steps = listing({ files: Object.entries(files).map(([path, text]) => skillFileOf(path, Buffer.from(text), { look: listedFacts })) });
  for (;;) {
    const { done, value } = steps.next();
    if (done) return value;
  }
};

export const WEB_FILES = Object.freeze({
  "frontend-fix/SKILL.md": skillMd("frontend-fix", "Fix a frontend bug and open a pull request.", [["read", "Read the issue and the code"], ["reproduce", "Reproduce it in a browser"], ["fix", "Change the code"], ["check", "Run the browser tests", "playwright-check"], ["open-pr", "Open the pull request", "screenshot-diff"]], ["ai-trigger: allow"]),
  "playwright-check/SKILL.md": skillMd("playwright-check", "Run the browser tests.", [["start", "Start the app"], ["run", "Run the tests"], ["report", "Report what failed"]]),
  "screenshot-diff/SKILL.md": skillMd("screenshot-diff", "Compare the screenshots."),
  "triage/SKILL.md": ["---", "name: triage", "description: Sort a new issue.", "# kept short", "steps:", "  - id: read", "    name: Read the issue", "", "  - name: Pick a label", "---", ""].join("\n"),
  "changelog/SKILL.md": ["---", "name: changelog", "description: Write it: the release's changes", "---", ""].join("\n"),
  "release-notes/SKILL.md": skillMd("release-notes", "Write the release notes.", [["collect", "Collect what merged"], ["group", "Group it by who it is for"], ["write", "Write the notes"], ["check", "Check the links"]]),
});
const HOUSE = { "skills/house-review/SKILL.md": skillMd("house-review", "Review it by the house rules.", [["read", "Read the change"], ["say", "Say what breaks a rule"]]) };
const OVERLAY = { "lint-fix/SKILL.md": skillMd("lint-fix", "Mend what the linter says.") };

export const TRIGGERS = Object.freeze([
  { index: 0, type: "label", any: ["pi:frontend"], flow: "frontend-fix", forge: "github" },
  { index: 1, type: "label", any: ["pi:triage"], flow: "triage", forge: "github" },
  { index: 2, type: "cron", id: "weekly-house-audit", pattern: "0 6 * * 1", forge: "github", repository: "acme/web", flow: "house-review" },
  { index: 3, type: "cron", id: "nightly-lint", pattern: "0 3 * * *", forge: "github", repository: "acme/web", flow: "lint-fix" },
]);

/** One repository's answer as its key holds it, read back. */
export const answer = (member, over = {}) => repositorySkillsOf(JSON.stringify({ v: 1, member, at: iso(NOW - 12 * MIN), host: "mini1", state: "read", commit: SHA, branch: "main", author: "sam", committedAt: iso(NOW - 3 * DAY - 2 * 3_600_000), ...over }), member);
export const places = (host, list) => hostSkillsOf(JSON.stringify({ v: 1, at: iso(NOW - 12 * MIN), host, places: list }), host);
const OWN = [{ source: "overlay", ...listOf(OVERLAY) }, { source: "package", package: "@acme/pi-house-skills", version: "1.4.2", ...listOf(HOUSE) }];

/** What `makeSkillReads().read()` gives. */
export const keptOf = ({ repositories = {}, hosts = { mini1: OWN, mini2: OWN }, asks = {}, ...rest } = {}) => ({ repositories: new Map(Object.entries(repositories)), hosts: new Map(Object.entries(hosts).map(([name, list]) => [name, list === null ? null : places(name, list)])), asks: new Map(Object.entries(asks)), ...rest });
export const WEB = () => keptOf({ repositories: { "github:acme/web": answer("github:acme/web", listOf(WEB_FILES)) } });

/** The whole page for one project, its data put together as the loader does. */
export async function drawSkills({ project = { id: "web", members: ["github:acme/web"] }, others = [{ id: "api", members: ["github:acme/api"] }], triggers = TRIGGERS, kept = WEB(), folders = new Map(), hosts = ["mini1", "mini2"], role = "operator", readOnly = false, query = "", data = {}, projectSkills = undefined }) {
  const parsed = parsePageQuery("project-skills", new URLSearchParams(`id=${project.id}${query}`));
  assert.ok(parsed.query, parsed.refusal);
  const snapshot = { projects: { projects: [...others, project] }, triggers: { triggers }, parked: [], hostBudgets: hosts.map((name) => ({ name })), queue: {} };
  const view = projectSkills ?? projectSkillsView({ project, triggers, kept, folders, hostNames: hosts, now: NOW });
  const result = await renderPage("project-skills", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: { page: "project-skills", snapshot, projectSkills: view, now: NOW, env: {}, ...data }, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}

const SITE = "/srv/site";
const folder = (files, head = SHA2) => ({ head, skills: [], truncated: false, unreachable: null, listed: listOf(files) });
/** A project of every state a place can be in: what was read stands, and each other place says why it is not listed. */
const STATES = () => {
  const members = ["github:acme/web", "github:acme/api", "gitlab:acme/billing-ui", "forgejo:acme/docs", "azure:shop/pay", "github:acme/new", "github:acme/empty", SITE, "/srv/elsewhere"];
  const kept = keptOf({
    repositories: {
      "github:acme/web": answer("github:acme/web", { ...listOf(WEB_FILES), lastTry: { at: iso(NOW - MIN), why: "timeout" } }),
      "gitlab:acme/billing-ui": answer("gitlab:acme/billing-ui", { state: "unread", why: "refused" }),
      "forgejo:acme/docs": answer("forgejo:acme/docs", { state: "over", reason: "pi-too-many-files" }),
      "github:acme/empty": answer("github:acme/empty", { state: "empty" }),
    },
    hosts: { mini1: [{ source: "overlay", ...listOf({ ...OVERLAY, "frontend-fix/SKILL.md": skillMd("frontend-fix", "The house's own.") }) }, { source: "package", package: "pi-globbed", version: "2.0.0", ...listOf({}), unknown: "patterns" }], mini2: null },
    asks: { "github:acme/api": { state: "taken", at: NOW - 2_000, host: "mini1" }, "github:acme/new": { state: "waiting", at: NOW - 40_000 } },
  });
  return { project: { id: "web", members }, kept, folders: new Map([[SITE, folder({ "tidy/SKILL.md": skillMd("tidy", "Tidy the site.", [["sweep", "Sweep the old drafts"]], ["ai-trigger: allow"]) })], ["/srv/elsewhere", { head: null, skills: [], truncated: false, unreachable: "not-a-git-repo" }]]), triggers: [...TRIGGERS, { index: 4, type: "cron", id: "nightly-tidy", pattern: "0 3 * * *", folder: SITE, flow: "tidy", skillsDir: "/srv/skills" }] };
};
const LONG = "a-skill-whose-name-is-as-long-as-a-skills-name-may-be-0123456789";
/** More skills than a screen holds, each with the longest name, which has no place to break at, and a step as long as one may be. */
const MANY_NAMES = Array.from({ length: 44 }, (_, i) => `${LONG.slice(0, 61).replaceAll("-", "_")}_${String(i).padStart(2, "0")}`);
const MANY = (role) => drawSkills({
  role, triggers: [...TRIGGERS, { index: 4, type: "label", any: ["W".repeat(90)], flow: MANY_NAMES[0], forge: "github" }, { index: 5, type: "comment", phrase: "@pi go", flow: MANY_NAMES[0], forge: "github" }],
  kept: keptOf({ repositories: { "github:acme/web": answer("github:acme/web", { ...listOf(Object.fromEntries(MANY_NAMES.map((name) => [`${name}/SKILL.md`, skillMd(name, "x".repeat(160), [["a-step-with-the-longest-id-there", "W".repeat(64), MANY_NAMES[0]]])]))), more: 12 }) }, hosts: { mini1: [], mini2: [] } }),
});

/** One trigger's page over what was read of the repositories its event can come from (the WorkAutomation card's Inside Build). */
const triggerSteps = (over = {}) => triggerGolden({ trigger: { ...TRIGGERS[0], instructions: false }, projects: [{ id: "web", members: ["github:acme/web"] }], hosts: ["mini1", "mini2"], skills: WEB(), ...over });
/** A label trigger of every project: one repository's steps, and why each other has none on the page. */
const SPREAD = () => ({
  projects: [{ id: "web", members: ["github:acme/web", "github:acme/site"] }, { id: "api", members: ["github:acme/api", "gitlab:acme/api", "github:acme/new"] }, { id: "docs", members: ["github:acme/docs", "github:acme/more"] }],
  skills: keptOf({
    repositories: {
      "github:acme/web": answer("github:acme/web", listOf(WEB_FILES)),
      "github:acme/site": answer("github:acme/site", listOf({ "frontend-fix/SKILL.md": skillMd("frontend-fix", "Mend the site.") })),
      "github:acme/api": answer("github:acme/api", listOf({ "frontend-fix/SKILL.md": WEB_FILES["triage/SKILL.md"].replaceAll("triage", "frontend-fix") })),
      "github:acme/docs": answer("github:acme/docs", listOf({})),
    },
    asks: { "github:acme/new": { state: "taken", at: NOW - 2_000, host: "mini1" } },
  }),
});

export const SKILLS_DRAW = Object.freeze({
  // The WorkSkillsCalm card: its eight skills, one open beside the list, two files that need a fix.
  "skills.operator": () => drawSkills({}),
  "skills.viewer": () => drawSkills({ role: "viewer" }),
  // A file that needs a fix, open: its text as it stands, the faulty list marked.
  "skills-unreadable.operator": () => drawSkills({ query: "&skill=triage" }),
  "skills-places.operator": () => drawSkills(STATES()),
  // Folders alone, as a viewer reads them: no forge, no link out, the steps as a list.
  "skills-folders.viewer": () => drawSkills({ project: { id: "ops", members: [SITE] }, kept: keptOf({ hosts: { mini1: [] } }), hosts: ["mini1"], folders: STATES().folders, triggers: STATES().triggers, role: "viewer" }),
  "skills-none.operator": () => drawSkills({ kept: keptOf({ repositories: { "github:acme/web": answer("github:acme/web", listOf({})) }, hosts: { mini1: [], mini2: [] } }) }),
  "skills-many.operator": () => MANY("operator"),
  // The same for a viewer, whose steps stand as a list beside it: a name of 64 characters with no space in it wraps.
  "skills-many.viewer": () => MANY("viewer"),
  // Nothing is listed: why comes first, and the line under the title says it.
  "skills-refused.operator": () => drawSkills({ kept: keptOf({ repositories: { "github:acme/web": answer("github:acme/web", { state: "unread", why: "refused" }) }, hosts: { mini1: [], mini2: [] } }) }),
  // Nobody has read it yet, and a viewer's page asks nobody to.
  "skills-unasked.viewer": () => drawSkills({ role: "viewer", kept: keptOf({ hosts: { mini1: null, mini2: null } }) }),
  // A machine that had no time for two of the files: nobody's to mend, and read again.
  "skills-busy.operator": () => {
    const list = listOf(WEB_FILES);
    const busy = ["playwright-check", "triage"];
    return drawSkills({ kept: keptOf({ repositories: { "github:acme/web": answer("github:acme/web", { ...list, unknown: "busy", skills: list.skills.map((skill) => (busy.includes(skill.name) ? { name: skill.name, file: skill.file, state: "busy", ai: false } : skill)) }) } }) });
  },
  // Valkey answered the deployment's read and not this one: said, with the pill.
  "skills-unread.operator": () => drawSkills({ kept: null }),
  // Issue #1355: a trigger's page opens its skill's steps, with the file and the commit.
  "trigger-steps.viewer": () => triggerSteps({ role: "viewer" }),
  "trigger-steps-spread.operator": () => triggerSteps(SPREAD()),
  "trigger-steps-folder.operator": () => triggerSteps({ trigger: { type: "cron", index: 0, id: "nightly-tidy", pattern: "0 3 * * *", folder: SITE, flow: "tidy" }, projects: [], skills: keptOf({ hosts: { mini1: [] } }), hosts: ["mini1"], folderSkills: (path) => STATES().folders.get(path) ?? null }),
});
export const SKILLS_PANEL_STATES = Object.freeze(Object.keys(SKILLS_DRAW));
