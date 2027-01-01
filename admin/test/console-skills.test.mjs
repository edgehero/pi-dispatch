import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { chosenSkill, projectSkillsView, projectStartsOf, SKILL_FOLDERS_MAX, SKILL_ROWS_MAX, skillMembersOf, skillsForAgent, triggerMembers } from "../src/skills-view.mjs";
import { TRIGGER_STEPS_PLACES } from "../src/console/panels/skills.mjs";
import { REPOSITORY_SKILLS_WHY } from "@edgehero/pi-dispatch/skill-asks";
import { answer, drawSkills, keptOf, listOf, NOW, skillMd, TRIGGERS, WEB, WEB_FILES } from "./helpers/skills-goldens.mjs";

// Issue #1355: what a project's Skills page says of each skill (skills-view.mjs), who reads what of it (panels/skills.mjs),
// and the same steps on a trigger's page and a run's.

const viewOf = (over = {}) => projectSkillsView({ project: { id: "web", members: ["github:acme/web"] }, triggers: TRIGGERS, kept: WEB(), hostNames: ["mini1", "mini2"], now: NOW, ...over });
const rowOf = (view, name, kind = null) => view.rows.find((r) => r.skill.name === name && (kind === null || r.place.kind === kind));
const starters = (row) => row.startedBy.map((s) => (s.kind === "step" ? `${s.skill}#${s.step}` : `${s.kind} ${s.index}`));
const REPO = "github:acme/web";
const textOf = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const panel = (html, id) => new RegExp(`<section id="${id}" data-panel>(.*?)</section>`, "s").exec(html)?.[1] ?? "";

test("a name is the skill a job would load: the repository's own, then the trigger's folder, the overlay and the packages a trigger keeps", () => {
  const own = { "lint-fix/SKILL.md": skillMd("lint-fix", "The repository's.") };
  const plain = viewOf();
  assert.deepEqual(starters(rowOf(plain, "frontend-fix")), ["trigger 0"]);
  assert.deepEqual(starters(rowOf(plain, "playwright-check")), ["frontend-fix#4"]);
  assert.deepEqual(starters(rowOf(plain, "lint-fix")), ["trigger 3"], "the overlay's, where the repository has none");
  assert.deepEqual([starters(rowOf(plain, "house-review")), rowOf(plain, "house-review").hosts], [["trigger 2"], ["mini1", "mini2"]], "a package's, named on both machines");
  assert.deepEqual([starters(rowOf(plain, "release-notes")), rowOf(plain, "release-notes").startsKnown, plain.known], [[], true, true], "nothing starts it, and that is known");
  // The repository's own comes first, and the overlay's is then behind it.
  const both = viewOf({ kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf({ ...WEB_FILES, ...own })) } }) });
  assert.deepEqual([starters(rowOf(both, "lint-fix", "repository")), starters(rowOf(both, "lint-fix", "overlay")), rowOf(both, "lint-fix", "overlay").behind], [["trigger 3"], [], ["acme/web"]]);
  // One name in the overlay and in a package is the overlay's.
  const twice = viewOf({ kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf({})) }, hosts: { mini1: [{ source: "package", package: "pi-more", version: "1.0.0", ...listOf(own) }, { source: "overlay", ...listOf(own) }], mini2: [] } }) });
  assert.deepEqual([starters(rowOf(twice, "lint-fix", "overlay")), starters(rowOf(twice, "lint-fix", "package"))], [["trigger 3"], []]);
  // A trigger that keeps the packages out does not reach one's skill.
  const kept = viewOf({ triggers: TRIGGERS.map((t) => (t.index === 2 ? { ...t, packages: false } : t)) });
  assert.deepEqual([starters(rowOf(kept, "house-review")), kept.starts.find((s) => s.index === 2).found], [[], false]);
  const left = viewOf({ triggers: TRIGGERS.map((t) => (t.index === 2 ? { ...t, excludeExtensions: ["@acme/pi-house-skills"] } : t)) });
  assert.deepEqual(starters(rowOf(left, "house-review")), []);
  // A merge grant's review loads no package, whatever its trigger's jobs do.
  const grant = viewOf({ triggers: [{ ...TRIGGERS[0], mergeGrant: { review: { flow: "house-review" } } }, { ...TRIGGERS[1], mergeGrant: { review: { flow: "lint-fix" } } }] });
  assert.deepEqual([starters(rowOf(grant, "house-review")), starters(rowOf(grant, "lint-fix"))], [[], ["review 1"]]);
  // A trigger's skills folder no machine has told of: what its flow means is not known.
  const told = viewOf({ triggers: [{ ...TRIGGERS[3], skillsDir: "/srv/skills" }] });
  assert.deepEqual([told.untold, rowOf(told, "lint-fix").startsKnown, starters(rowOf(told, "lint-fix")), told.starts[0].found], [[3], false, [], null]);
});

test("a place that was not read leaves what starts a skill unknown, and is never read as holding nothing", () => {
  const cases = {
    "a machine that has not answered": { kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf(WEB_FILES)) }, hosts: { mini1: [], mini2: null } }) },
    "a machine whose answer was cut": { kept: (() => { const k = keptOf({ repositories: { [REPO]: answer(REPO, listOf(WEB_FILES)) }, hosts: { mini1: [], mini2: [] } }); k.hosts.get("mini2").cut = true; return k; })() },
    "a repository cut short": { kept: keptOf({ repositories: { [REPO]: answer(REPO, { ...listOf(WEB_FILES), more: 3 }) }, hosts: { mini1: [], mini2: [] } }) },
    "a registry that was not read": { hostNames: [], hostsUnread: true },
    "a registry read in part": { hostsPart: true, kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf(WEB_FILES)) }, hosts: { mini1: [], mini2: [] } }) },
  };
  const triggers = [...TRIGGERS.slice(0, 2), { ...TRIGGERS[3], flow: "release-note" }];
  for (const [what, over] of Object.entries(cases)) {
    const v = viewOf({ triggers, ...over });
    assert.deepEqual([v.known, v.whole, v.starts.find((s) => s.index === 3).found], [false, false, null], what);
    assert.deepEqual(starters(rowOf(v, "frontend-fix")), ["trigger 0"], `${what}: what was read stands`);
  }
  const none = viewOf({ triggers: null });
  assert.deepEqual([none.triggersUnread, none.rows.every((r) => !r.startsKnown)], [true, true], "a triggers file that was not read says nothing of what starts a skill");
  assert.equal(viewOf({ kept: null }).unkept, true);
});

/** web's files with `names` left as a machine's read leaves them: `busy`, or `shut`. */
const leftOut = (names, state) => {
  const list = listOf(WEB_FILES);
  return keptOf({ repositories: { [REPO]: answer(REPO, { ...list, ...(state === "busy" ? { unknown: "busy" } : {}), skills: list.skills.map((skill) => (names.includes(skill.name) ? { name: skill.name, file: skill.file, state, ai: false } : skill)) }) } });
};

test("a file the machine was too busy to read, or that did not open, may be any skill: nothing is said to be absent, and only the second is a person's to mend", async () => {
  for (const state of ["busy", "shut"]) {
    const v = viewOf({ kept: leftOut(["triage"], state) });
    assert.equal(v.starts.find((s) => s.index === 3).found, null, `${state}: lint-fix may be that file, and not the overlay's`);
    assert.deepEqual(starters(rowOf(v, "frontend-fix")), ["trigger 0"]);
  }
  for (const role of ["operator", "viewer"]) {
    const page = await drawSkills({ kept: leftOut(["triage"], "busy"), role, query: "&skill=triage" });
    assert.match(textOf(panel(page, "p-wskc-list")), /acme\/web: the machine was too busy to read every file there\. It is read again after a minute\./);
    assert.match(textOf(panel(page, "p-wskc-list")), /triage still to come/);
    assert.doesNotMatch(textOf(panel(page, "p-wskc-look")), /triage/);
    assert.match(textOf(panel(page, "p-wskc-one")), /Its steps are still to come: the machine was too busy .* pi may start it itself not known The machine was too busy to read the file/);
  }
  const shut = textOf(await drawSkills({ kept: leftOut(["triage"], "shut"), query: "&skill=triage" }));
  assert.match(shut, /triage did not open/);
  // On the trigger's page, where pi may well load the file: not that it skips it. Inside Build on its chain (issue #1359).
  for (const [state, want] of [["busy", /acme\/web: the machine was too busy to read \.pi\/skills\/triage\/SKILL\.md \./], ["shut", /acme\/web: \.pi\/skills\/triage\/SKILL\.md did not open, or is past what is read here, so what a run does with it is not said\./]]) {
    const { data } = await load("trigger", "index=1", { role: "operator" }, { kept: leftOut(["triage"], state) });
    const text = textOf((await pagePanels("trigger", { query: { index: 1 }, session: { name: "ops", role: "operator" }, data })).find((p) => p.id === "p-wa1c-steps").html);
    assert.match(text, want);
    assert.doesNotMatch(text, /pi skips|finds no skill/);
  }
});

test("the places a trigger's jobs run in: its folder, its repository, or every one of its forge", () => {
  const members = ["github:acme/web", "github:Acme/Api", "gitlab:acme/web", "/srv/site"];
  assert.deepEqual(triggerMembers({ type: "label", forge: "github" }, members), ["github:acme/web", "github:Acme/Api"]);
  assert.deepEqual(triggerMembers({ type: "cron", forge: "github", repository: "acme/api" }, members), ["github:Acme/Api"]);
  assert.deepEqual(triggerMembers({ type: "cron", folder: "/srv/site/" }, members), ["/srv/site"]);
  assert.deepEqual(triggerMembers({ type: "pull_request", forge: "github", runKind: "local", folder: "/srv/site" }, members), ["/srv/site"]);
  // Issue #1865: a comment rule of Azure DevOps names the repository of its work items alone, so it takes the comments of every one. Its other rules work in the one they name.
  const azure = ["azure:Shop/widgets", "azure:Shop/gadgets", "github:acme/web"], rule = (over) => ({ type: "comment", forge: "azure", repository: "widgets", ...over });
  assert.deepEqual([rule(), rule({ repository: undefined }), rule({ type: "label" }), rule({ type: "pull_request" })].map((one) => triggerMembers(one, azure)), [azure.slice(0, 2), azure.slice(0, 2), azure.slice(0, 1), azure.slice(0, 1)]);
  assert.deepEqual(triggerMembers({ type: "comment", forge: "github", repository: "acme/web" }, [...members, "github:acme/api"]).length, 1, "a comment rule of another forge that names one is in that one");
  assert.deepEqual([rule(), rule({ type: "label" })].map((one) => projectStartsOf({ triggers: { triggers: [{ index: 4, ...one }] }, projects: { projects: [{ id: "shop", members: [azure[1]] }] } }, "shop")), [{ here: [4], anywhere: [4], roadmap: null }, { here: [], anywhere: [], roadmap: null }]);
  for (const odd of [null, { type: "watch", folder: "/srv/site" }, { type: "cron" }, { type: "label", forge: "forgejo" }]) assert.deepEqual(triggerMembers(odd, members), []);
});

test("one page reads so many repositories and folders and lists so many skills, and counts what it left out", () => {
  const { repositories, moreRepositories, folders, moreFolders } = skillMembersOf([...Array.from({ length: 25 }, (_, i) => `github:acme/r${i}`), ...Array.from({ length: SKILL_FOLDERS_MAX + 3 }, (_, i) => `/srv/f${i}`), 7, "not a member"]);
  assert.deepEqual([repositories.length, moreRepositories, folders.length, moreFolders], [20, 5, SKILL_FOLDERS_MAX, 3]);
  const files = (n) => Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`s${n}-${i}/SKILL.md`, skillMd(`s${n}-${i}`, "d")]));
  const members = ["github:acme/a", "github:acme/b", "github:acme/c"];
  const v = viewOf({ project: { id: "web", members }, triggers: [], kept: keptOf({ repositories: Object.fromEntries(members.map((m, n) => [m, answer(m, listOf(files(n)))])), hosts: { mini1: [], mini2: [] } }) });
  assert.deepEqual([v.rows.length, v.total, v.more], [SKILL_ROWS_MAX, 300, 100]);
});

test("one skill that every step of 128 others uses costs a view no more than the rows it has", () => {
  const files = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`s${i}/SKILL.md`, skillMd(`s${i}`, "d", Array.from({ length: 12 }, (_, j) => [`a${j}`, `A ${j}`, i === 0 ? "s1" : "s0"]))]));
  const members = Array.from({ length: 5 }, (_, i) => `github:acme/r${i}`);
  const kept = keptOf({ repositories: Object.fromEntries(members.map((m) => [m, answer(m, listOf(files))])), hosts: { mini1: [], mini2: [] } });
  const from = performance.now();
  const v = viewOf({ project: { id: "web", members }, triggers: [], kept });
  assert.ok(performance.now() - from < 400, `${performance.now() - from} ms`);
  assert.equal(v.rows[0].startedBy.length, 127 * 12);
});

/** The page of one repository, or of one folder, with nothing on it. */
const nothing = (place, { role = "operator" } = {}) => drawSkills(place.over ? { role, project: { id: "web", members: ["/srv/site"] }, folders: new Map([["/srv/site", { head: "4d0b7e19c2a8f6351e7d9b0c4a2f8e6d1b3c5a70", over: place.over }]]), kept: keptOf({ hosts: { mini1: [], mini2: [] } }) } : { role, kept: keptOf({ repositories: place.state ? { [REPO]: answer(REPO, place) } : {}, hosts: { mini1: [], mini2: [] } }) });

test("where nothing is listed the reason is said, in Needs a look with the red mark and what to do where no other try mends it", async () => {
  const mended = new Set(["no-credential", "refused", "not-found", "redirected"]);
  for (const why of REPOSITORY_SKILLS_WHY) {
    const page = await nothing({ state: "unread", why });
    const [look, list] = ["p-wskc-look", "p-wskc-list"].map((id) => panel(page, id));
    assert.deepEqual([look, list].map((part) => textOf(part).includes("acme/web is not listed: ")), [mended.has(why), !mended.has(why)], why);
    assert.deepEqual([look.includes('aria-label="Needs a fix"'), /tried again in a minute/.test(textOf(list))], [mended.has(why), ["no-answer", "timeout", "failed"].includes(why)], why);
    assert.equal(list.includes('href="#p-wskc-look"'), mended.has(why), `${why}: the list leads to it`);
    assert.doesNotMatch(textOf(list), /pi finds no skill here/, why);
  }
  const moved = textOf(await nothing({ state: "unread", why: "redirected" }));
  assert.match(moved, /Its jobs still run\. It was renamed or moved: write its new name in the projects file\./);
  for (const reason of ["pi-too-many-files", "pi-file-too-large", "pi-too-large", "pi-path-collision"]) {
    for (const place of [{ state: "over", reason }, { over: reason }]) {
      const page = await nothing(place);
      assert.match(textOf(page), /is not listed: its \.pi\/ holds [^.]+, so every job on it is refused\. [A-Z]/, reason);
      assert.ok(panel(page, "p-wskc-look").includes('aria-label="Needs a fix"'));
    }
  }
  // Read whole and empty is no skills, and nobody's read yet is said to a viewer with who has it read.
  const none = await drawSkills({ kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf({})) }, hosts: { mini1: [], mini2: [] } }) });
  assert.match(textOf(panel(none, "p-wskc-list")), /pi finds no skill here/);
  assert.equal(textOf(panel(none, "p-wskc-look")).trim(), "");
  const yet = await nothing({}, { role: "viewer" });
  assert.match(textOf(yet), /no machine read it in the last half hour\. A machine reads it when an operator opens this page\./);
  assert.doesNotMatch(textOf(await nothing({})), /when an operator opens/);
});

test("an answer kept past a read that failed says both, and an over-full repository's too", async () => {
  const at = (over) => drawSkills({ kept: keptOf({ repositories: { [REPO]: answer(REPO, { ...over, lastTry: { at: new Date(NOW - 60_000).toISOString(), why: "refused" } }) }, hosts: { mini1: [], mini2: [] } }) });
  const said = /acme\/web: the last try, 1m ago ?, brought nothing: GitHub refused the credential\. Renew it, or let it read this repository \(Settings, Connections\)\./;
  assert.match(textOf(await at(listOf(WEB_FILES))), said);
  assert.match(textOf(await at({ state: "over", reason: "pi-too-large" })), said);
});

test("the open skill says what the list says of it wherever its steps do not stand below, and who starts it to the last", async () => {
  const files = {
    ...WEB_FILES, "many/SKILL.md": skillMd("many", "d"), "moved/SKILL.md": skillMd("other-name", "d", [], ["ai-trigger: allow"]),
    ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`by${i}/SKILL.md`, skillMd(`by${i}`, "d", [["a", "A", "many"]])])),
  };
  const kept = keptOf({ repositories: { [REPO]: answer(REPO, listOf(files)) } });
  for (const role of ["operator", "viewer"]) {
    const open = async (skill) => textOf(panel(await drawSkills({ kept, role, query: `&skill=${skill}` }), "p-wskc-one"));
    assert.match(await open("triage"), /Its steps can&#39;t be read, so a run shows the phases pi names\. Started by/);
    assert.match(await open("changelog"), /No job runs this file as a skill\. Started by/);
    assert.match(await open("screenshot-diff"), /It declares no steps, so a run shows the phases pi names\. Started by/);
    assert.match(await open("frontend-fix"), /1 Read the issue and the code 2 Reproduce it/);
    const many = await open("many");
    assert.equal(many.match(/by\d+, step 1/g).length, 8);
    const links = panel(await drawSkills({ kept, role, query: "&skill=many" }), "p-wskc-one");
    assert.equal(links.match(/<div><a class="link" href="[^"]*">by\d+, step 1<\/a><\/div>/g).length, 8, "each on a line of its own");
    assert.match(many, /and 3 more/);
    // Why no job or agent may start it: the gate reads one file, and what it says.
    assert.match(await open("many"), /pi may start it itself no Its first lines have no ai-trigger: allow/);
    assert.match(await open("other-name"), /pi may start it itself no A job or an agent starts only the file at \.pi\/skills\/other-name\/SKILL\.md/);
    assert.match(await open("lint-fix"), /pi may start it itself no A job or an agent starts only a skill committed with the work/);
  }
});

test("every name, step and line of a file is a repository's: it is text on the page, and no address of its making", async () => {
  const evil = `<img src=x onerror=alert(1)>"'&`;
  const md = ["---", "name: fix", `description: ${evil}`, "steps:", "  - id: read", `    name: <b>bold</b> <script>alert(1)</script>`, "---", "body"].join("\n");
  const kept = keptOf({ repositories: { [REPO]: { ...answer(REPO, listOf({ "fix/SKILL.md": md })), author: evil, branch: "main" } }, hosts: { mini1: [], mini2: [] } });
  for (const role of ["operator", "viewer"]) {
    const page = await drawSkills({ kept, role });
    for (const tag of ["<img", "<b>bold", "<script>alert"]) assert.ok(!page.includes(tag), `${role}: ${tag}`);
    assert.ok(page.includes("&lt;b&gt;bold&lt;/b&gt;"), `${role}: the step's name is shown as written`);
  }
  // A file or branch the rebuilt answer could not vouch for gives no link out, and no path on the page.
  const odd = viewOf({ kept: keptOf({ repositories: { [REPO]: { ...answer(REPO, listOf({ "fix/SKILL.md": md })) } } }) });
  odd.rows[0].skill.file = "?";
  const page = await drawSkills({ projectSkills: odd });
  assert.ok(page.includes("a file whose path is not shown"));
  assert.ok(!/href="https:\/\/github\.com\/acme\/web\/blob/.test(page));
});

test("an overlay's skill behind the repository's own says so in the list, where each one lives and on its own", async () => {
  const kept = keptOf({ repositories: { [REPO]: answer(REPO, listOf({ ...WEB_FILES, "lint-fix/SKILL.md": skillMd("lint-fix", "The repository's.") })) } });
  const html = await drawSkills({ kept });
  assert.match(textOf(panel(html, "p-wskc-list")), /in the overlay on mini1 and mini2, after acme\/web(?:'|&#39;)s own/);
  assert.match(textOf(panel(html, "p-wskc-rest")), /lint-fix \(after acme\/web(?:'|&#39;)s own\)/);
  const overlay = [...html.matchAll(/href="([^"]*skill=lint-fix[^"]*)"/g)].map((m) => m[1].replaceAll("&amp;", "&"));
  const opened = await Promise.all(overlay.map(async (href) => textOf(panel(await drawSkills({ kept, query: `&${href.split("?")[1].split("#")[0]}` }), "p-wskc-one"))));
  assert.equal(opened.filter((text) => /Where a job loads another acme\/web It has its own/.test(text)).length, 1, opened.join("\n"));
  // One that was read and holds none is named, and is no gap.
  assert.match(textOf(panel(await drawSkills({ kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf({})) } }) }), "p-wskc-rest")), /acme\/web no skill/);
});

test("a viewer reads the names and the steps, an operator the file too; a read-only console shows an operator the same", async () => {
  const [operator, viewer, readOnly] = await Promise.all([drawSkills({}), drawSkills({ role: "viewer" }), drawSkills({ readOnly: true })]);
  const open = (page) => panel(page, "p-wskc-one");
  assert.ok(open(operator).includes('class="sk-yaml"') && panel(operator, "p-wskc-list").includes("Fix a frontend bug") && open(operator).includes("by sam"));
  assert.ok(open(readOnly).includes('class="sk-yaml"'));
  for (const text of ["sk-yaml", "Fix a frontend bug", "by sam"]) assert.ok(!viewer.includes(text), `a viewer's page: ${text}`);
  assert.match(textOf(open(viewer)), /Run the browser tests with playwright-check/);
  assert.ok(viewer.includes("The file&#39;s own text is shown to operators only."));
  // No form, button or action on any of them: the page changes nothing.
  for (const page of [operator, viewer, readOnly]) for (const id of ["p-wskc-list", "p-wskc-look", "p-wskc-rest", "p-wskc-one"]) assert.doesNotMatch(panel(page, id), /<(?:form|button)|data-action/, id);
});

test("an agent's copy holds which skills are where and how many steps each has: no step's name, no text, no author", async () => {
  const copy = skillsForAgent(viewOf());
  const text = JSON.stringify(copy);
  for (const said of ["Read the issue and the code", "Fix a frontend bug", "sam", "ai-trigger: allow"]) assert.ok(!text.includes(said), said);
  assert.equal(rowOf(copy, "frontend-fix").skill.stepCount, 5);
  assert.deepEqual(rowOf(copy, "triage").skill.unreadable, { line: 9, fault: "no-id" });
  // The projection every agent read passes takes both pages' own fields out: the page's agent copy is the one above.
  const projected = agentReadProjection({ page: "trigger", projectSkills: viewOf(), triggerSkills: { view: viewOf() }, possibleCalls: { skill: "fix", names: ["tidy"] } });
  assert.deepEqual(projected, { page: "trigger" });
});

/** The real loader over a canned deployment, every ask for a read kept. */
function deps(over = {}) {
  const asked = [];
  const snapshot = { projects: { projects: [{ id: "web", members: [REPO, "/srv/site"] }] }, triggers: { triggers: [...TRIGGERS, { index: 4, type: "cron", id: "tidy", pattern: "0 3 * * *", folder: "/srv/lone", flow: "tidy" }, { index: 5, type: "label", any: ["x"], forge: "azure", flow: "fix" }] }, hostBudgets: [{ name: "mini1" }, { name: "mini2" }], parked: [], queue: {}, ...over.snapshot };
  const folder = { head: "4d0b7e19c2a8f6351e7d9b0c4a2f8e6d1b3c5a70", skills: [], truncated: false, unreachable: null, listed: listOf({ "tidy/SKILL.md": skillMd("tidy", "Tidy.", [["sweep", "Sweep the old drafts"]]), "ask/SKILL.md": skillMd("ask", "Ask.") + "Then use tidy." }) };
  return { asked, deps: { now: () => NOW, env: {}, folderSkills: () => folder, fleet: { snapshot: async () => snapshot, skills: { read: async (q) => (asked.push(q), over.kept === undefined ? WEB() : over.kept) }, runById: async () => over.run ?? { missing: true } } } };
}
const load = async (page, qs, who, over) => {
  const d = deps(over);
  return { data: await loadPageData(page, parsePageQuery(page, new URLSearchParams(qs)).query, d.deps, who), asked: d.asked };
};

test("an operator's page asks the workers to read; a viewer's, an agent's, the Assistant's and one without a project read only what is kept", async () => {
  // A live load names no role where an operator's tab may draw it (live.mjs), and the role where none may.
  for (const [who, ask] of [[{ role: "operator" }, true], [{ role: "operator", readOnly: true }, true], [{ live: true }, true], [{ live: true, role: "viewer" }, false], [{ role: "viewer" }, false], [{ role: "agent" }, false], [{ role: "operator", chat: true }, false], [{}, false]]) {
    const { data, asked } = await load("project-skills", "id=web", who);
    assert.deepEqual(asked, [{ members: [REPO], hosts: ["mini1", "mini2"], ask }], JSON.stringify(who));
    assert.ok(data.projectSkills.rows.length > 5);
  }
  const gone = await load("project-skills", "id=nope", { role: "operator" });
  assert.deepEqual([gone.asked, gone.data.projectSkills], [[], null]);
  const page = await renderPage("project-skills", { query: { id: "nope" }, session: { name: "ops", role: "operator" }, data: gone.data });
  assert.equal(page.status, 404);
  // Valkey's silence is the page's, and the folder this machine holds is listed all the same.
  const silent = await load("project-skills", "id=web", { role: "operator" }, { kept: null });
  assert.deepEqual([silent.data.projectSkills.unkept, silent.data.projectSkills.rows.map((r) => r.skill.name).sort()], [true, ["ask", "tidy"]]);
});

test("a machine whose answer was cut says so, so a place it left out is never read as not there", async () => {
  const kept = WEB();
  kept.hosts.get("mini2").cut = true;
  assert.match(textOf(await drawSkills({ kept })), /mini2 holds more skills than one answer takes, so some of its places are not listed\./);
});

test("the skill a page's address names is the one beside the list, and one that is not there is said", async () => {
  const v = viewOf();
  assert.equal(chosenSkill(v).skill.name, "frontend-fix", "the first that loads");
  assert.equal(chosenSkill(v, { skill: "triage" }).skill.name, "triage");
  assert.equal(chosenSkill(v, { skill: "nope" }), null);
  const both = viewOf({ kept: keptOf({ repositories: { [REPO]: answer(REPO, listOf({ "lint-fix/SKILL.md": skillMd("lint-fix", "Own.") })) } }) });
  const overlay = rowOf(both, "lint-fix", "overlay");
  assert.equal(chosenSkill(both, { skill: "lint-fix", of: overlay.id }), overlay, "two of one name, by the row");
  assert.match(textOf(await drawSkills({ query: "&skill=nope" })), /No skill of that name is here\./);
  for (const bad of ["id=web&skill=%3Cb%3E", "id=web&of=zz", `id=web&skill=${"a".repeat(65)}`, "id=web&x=1", "skill=fix"]) assert.ok(parsePageQuery("project-skills", new URLSearchParams(bad)).refusal, bad);
});

test("a trigger's page opens its skill's steps in each place its jobs run, with the file and the commit, and none for an agent", async () => {
  const draw = async (index, who = { role: "operator" }, over) => {
    const { data, asked } = await load("trigger", `index=${index}`, who, over);
    const panels = await pagePanels("trigger", { query: { index }, session: { name: "ops", role: who.role }, data });
    return { asked, text: textOf(panels.find((p) => p.id === "p-wa1c-steps").html), data };
  };
  const label = await draw(0);
  assert.deepEqual(label.asked, [{ members: [REPO], hosts: ["mini1", "mini2"], ask: true }]);
  assert.match(label.text, /The 5 steps frontend-fix declares Skills in web/);
  assert.match(label.text, /From steps: in \.pi\/skills\/frontend-fix\/SKILL\.md , acme\/web&#39;s main at 9c1e2f4\./);
  // A folder no project names is this trigger's own, read here.
  assert.match((await draw(4)).text, /The one step tidy declares 1 Sweep the old drafts sweep From steps: in \.pi\/skills\/tidy\/SKILL\.md , the folder lone at its HEAD, 4d0b7e1\./);
  const none = await draw(5);
  assert.deepEqual([none.asked, /No project names a repository this trigger runs in/.test(none.text)], [[], true]);
  assert.match((await draw(1)).text, /acme\/web: steps unreadable, line 9 of \.pi\/skills\/triage\/SKILL\.md : a step has name but no id \. Its runs show the phases pi names\./);
  const agent = await draw(0, { role: "agent" });
  // Issue #1359: the steps are folded inside Build on the automation's chain, which an agent's page draws with no fold.
  assert.deepEqual([agent.asked, agent.data.triggerSkills, /declares|Inside Build/.test(agent.text)], [[], undefined, false]);
  // A trigger of many places draws the first few, and says how many more there are.
  const members = Array.from({ length: TRIGGER_STEPS_PLACES + 2 }, (_, i) => `github:acme/r${i}`);
  const wide = await draw(0, { role: "viewer" }, { snapshot: { projects: { projects: [{ id: "web", members }] } } });
  assert.deepEqual([wide.asked[0].members.length, wide.asked[0].ask], [TRIGGER_STEPS_PLACES, false]);
  assert.match(wide.text, /2 more places this trigger runs in are on the Skills page of their projects\./);
});

test("a run of a skill with no steps says what its text may call, as a guess, asked for by an operator's own request and never by a live tick or a viewer's", async () => {
  const record = { jobId: "gh-1", kind: "github", target: "acme/web#4", flow: "screenshot-diff", outcome: "completed", startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW - 1000).toISOString() };
  const kept = keptOf({ repositories: { [REPO]: answer(REPO, listOf({ ...WEB_FILES, "screenshot-diff/SKILL.md": `${skillMd("screenshot-diff", "Compare.")}Then use release-notes.` })) } });
  const run = async (over, who = { role: "operator" }) => {
    const { data, asked } = await load("run", "id=gh-1", who, { kept, run: { record: { ...record, ...over }, source: "local" } });
    const panels = await pagePanels("run", { query: { id: "gh-1" }, session: { name: "v", role: who.role }, data });
    return { data, asked, text: textOf(panels.find((p) => p.id === "p-wr-did").html) };
  };
  const guess = await run({});
  assert.deepEqual([guess.asked, guess.data.possibleCalls.names], [[{ members: [REPO], ask: true }], ["release-notes"]]);
  assert.match(guess.text, /Possible calls: release-notes \. Named in the text of screenshot-diff at 9c1e2f4 on acme\/web\. It is a guess, not a step, and nothing counts or decides on it\./);
  for (const who of [{ live: true }, { role: "operator", live: true }, { role: "viewer" }]) assert.equal((await run({}, who)).asked[0].ask, false, JSON.stringify(who));
  // The panel speaks of steps, so what it counts is tool calls.
  assert.match(guess.text, /Possible calls/);
  const agent = await run({}, { role: "agent" });
  assert.deepEqual([agent.asked, agent.data.possibleCalls], [[], undefined]);
  // A skill that declares steps is taken at its word, and so is a run whose record holds its steps.
  assert.equal((await run({ flow: "frontend-fix" })).data.possibleCalls, undefined);
  assert.deepEqual((await run({ skillSteps: { skill: "screenshot-diff", source: "repository", steps: [{ id: "a", name: "A" }], reported: false, why: "image" } })).asked, []);
  assert.doesNotMatch((await run({ flow: "playwright-check" })).text, /Possible calls/);
});
