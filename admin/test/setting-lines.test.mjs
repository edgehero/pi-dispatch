import assert from "node:assert/strict";
import { test } from "node:test";
import { SETTING_UNKNOWN, settingLines } from "../src/console/panels/setting-lines.mjs";

test("a setting's line: bold where it is set here, grey where it is not, not known where it was not read, and no link for who changes nothing", () => {
  const out = String(settingLines([{ name: "At most", value: "$5.00", own: true, href: "/x#a" }, { name: "Turns", value: "60", href: "/x#b" }, null, { name: "Tools", value: null, own: true }, { name: "Its <name>", value: "<b>x</b>" }], { label: "Limits" }));
  assert.match(out, /^<ul class="sets" aria-label="Limits">/);
  assert.match(out, /<li><a href="\/x#a"><span>At most<\/span><b>\$5\.00<\/b><\/a><\/li>/);
  assert.match(out, /<li><a href="\/x#b"><span>Turns<\/span><small>60<\/small><\/a><\/li>/);
  assert.ok(out.includes(`<li><div><span>Tools</span><small>${SETTING_UNKNOWN}</small></div></li>`), "what was not read is never bold");
  assert.ok(out.includes("<span>Its &lt;name&gt;</span><small>&lt;b&gt;x&lt;/b&gt;</small>"));
  assert.equal(settingLines([null]), null);
});
