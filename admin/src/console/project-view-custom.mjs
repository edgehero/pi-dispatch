/**
 * A custom view (issue #1329, `INT-PROJECT-VIEW`): a page an always-on automation, a run or the repository keeps, shown as a view of a
 * project in the console's sealed frame, with the numbers `project-view-snapshot.mjs` makes. This is where one is drawn, and why not.
 */

/** The three switches a custom view stands behind, in the order a person turns them on: each one's words where it is off. */
export const CUSTOM_VIEW_OFF = Object.freeze({
  scripts: "This console runs no page's scripts: PI_ARTIFACTS_RENDER_HTML and PI_ARTIFACTS_SCRIPTS are not both 1 on its machine.",
  host: "This console draws no custom views: PI_CUSTOM_VIEWS is 0 on its machine.",
  project: "Custom views are off for this project, in its settings.",
});

/** Why a custom view of `project` (its entry of the projects file) is not drawn on a console with `settings`: a word of `CUSTOM_VIEW_OFF`, or null where it is. */
export function customViewOff(settings, project) {
  if (settings?.renderHtml !== true || settings?.scripts !== true) return "scripts";
  if (settings.customViews !== true) return "host";
  return (project?.optOut ?? []).includes("custom-views") ? "project" : null;
}
