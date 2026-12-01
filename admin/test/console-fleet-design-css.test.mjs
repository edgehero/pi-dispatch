import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FLEET_DESIGN_CSS } from "../src/console/fleet-css.mjs";
import { HOST_DETAIL_CSS, VENUE_DETAIL_CSS } from "../src/console/host-venue-css.mjs";
import { PAGE_CSS, pageCss } from "../src/console/page-css.mjs";
import { OVERVIEW_RESIDENTS_CSS, RESIDENT_CSS, RESIDENTS_DESIGN_CSS } from "../src/console/residents-css.mjs";

// The reference's local card rules are part of the design, just like the shared bundle. Export existence alone
// missed the whole fleet-bar, checklist, host-resource and capacity treatment in the first implementation.
for (const [card, css, page] of [
  ["FleetScreen", FLEET_DESIGN_CSS, "fleet"],
  ["FleetPartPaused", FLEET_DESIGN_CSS, "fleet"],
  ["HostDetail", HOST_DETAIL_CSS, "host"],
  ["VenueDetail", VENUE_DETAIL_CSS, "venue"],
  // Issue #1136, calmer since issue #1167: the Residents tab's four cards share one sheet, and a resident's page's three
  // cards another, each drawn as the console renders it.
  ["ResidentsScreen", RESIDENTS_DESIGN_CSS, "residents"],
  ["ResidentsViewer", RESIDENTS_DESIGN_CSS, "residents"],
  ["ResidentsPhone", RESIDENTS_DESIGN_CSS, "residents"],
  ["ResidentsCompact", RESIDENTS_DESIGN_CSS, "residents"],
  ["ResidentDetail", RESIDENT_CSS, "resident"],
  ["ResidentPage", RESIDENT_CSS, "resident"],
  ["ResidentPageStates", RESIDENT_CSS, "resident"],
  // Issue #1168: Overview's Residents card, its chips' own rules served on the overview.
  ["OverviewResidents", OVERVIEW_RESIDENTS_CSS, "overview"],
]) {
  test(`${card}: the page includes its published card rules, confined to its own page`, () => {
    const source = readFileSync(new URL(`../../design/system/components/${card}/preview.html`, import.meta.url), "utf8");
    const reference = /<style>([\s\S]*?)<\/style>/.exec(source)?.[1].trim();
    assert.ok(reference, `${card} has its page-local stylesheet`);
    assert.ok(css.includes(reference), `${card}'s local rules are pasted intact, rather than replaced with generic tables`);
    assert.ok(PAGE_CSS[page].includes(css), `${page} actually serves the copied card rules`);
    const served = pageCss({ [page]: PAGE_CSS[page] });
    assert.ok(served.includes(`body[data-page="${page}"]`));
    assert.doesNotMatch(served, /@import|style=/);
  });
}
