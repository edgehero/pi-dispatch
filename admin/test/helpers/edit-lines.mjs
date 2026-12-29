// An automation's Edit tab (issue #1710), cut out of a drawn page: all its panels, or one line with what it opens.

/** The tab from its chips to its bar; or the one card that stands for a row it could not read. */
export function editOf(page) {
  const at = page.indexOf('<section id="p-waec-top" data-panel>');
  if (at < 0) throw new Error("the page draws no Edit tab");
  const bar = page.indexOf('<section id="p-waec-bar" data-panel>');
  return page.slice(at, page.indexOf("</section>", bar < 0 ? at : bar));
}
/** One line of it by its name after `wae-`, up to the next line of its panel; null where it is not drawn. */
export function lineOf(page, name) {
  const at = page.indexOf(` id="wae-${name}"`);
  if (at < 0) return null;
  const ends = [page.indexOf("<li data-line=", at), page.indexOf("</section>", at)].filter((i) => i >= 0);
  return page.slice(at, Math.min(...ends));
}

/** `page` with one line open, as a press leaves it; `now` is what the script says of it once a field in it was changed. */
export function openedLine(page, name, now = null) {
  const at = page.indexOf(`<details id="wae-${name}" data-setting`);
  if (at < 0) throw new Error(`no line ${name} to open`);
  const end = page.indexOf("</summary>", at);
  let head = page.slice(at, end);
  if (!/^<details[^>]* open/.test(head)) head = head.replace(/^<details[^>]*/, (tag) => `${tag} open`);
  if (now !== null) head = head.replace(/^<details[^>]*/, (tag) => `${tag} data-setting-moved`).replace(" data-setting-value>", " data-setting-value hidden>").replace("<b data-setting-now hidden></b>", `<b data-setting-now>${now}</b>`);
  return page.slice(0, at) + head + page.slice(end);
}
/** The bar as the script shows it (`settingRefresh`): `said` is a sentence a line. */
export function barShown(page, said) {
  const swap = (out, from, to) => { if (out.split(from).length !== 2) throw new Error(`the page holds ${from} once`); return out.replace(from, () => to); };
  let out = swap(page, 'role="status" data-setting-bar hidden>', 'role="status" data-setting-bar>');
  out = swap(out, "<b data-setting-count>What you change</b>", `<b data-setting-count>${said.length === 1 ? "1 change." : `${said.length} changes.`}</b>`);
  out = swap(out, "<span data-setting-words>is said here before it is written.</span>", `<span data-setting-words>${said.join(" ")}</span>`);
  return swap(out, "<span data-setting-then hidden>", "<span data-setting-then>");
}
