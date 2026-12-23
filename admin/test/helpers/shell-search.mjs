/**
 * A signed-in page without the top line's search (issue #1356, `shell.mjs` `toplineHtml`): the one form every such page
 * has, a GET to `/search` that changes nothing (issue #1449). A test that says a page offers no form (no write, no answer, no
 * copy) means the page's own; this takes that one form out, exactly as the shell draws it, and nothing else.
 */
export const SHELL_SEARCH_RE = /<form class="wf-search" action="\/search" method="get" role="search"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-search"><\/use><\/svg><input type="search" name="q" placeholder="Search tasks, projects, runs" aria-label="Search tasks, projects and runs" maxlength="200"><\/form>/;

export function withoutShellSearch(page) {
  return String(page).replace(SHELL_SEARCH_RE, "");
}
