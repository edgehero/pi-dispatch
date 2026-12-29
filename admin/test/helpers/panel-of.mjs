/** One panel of a stored or drawn page, by its id and to its own end, whatever stands after it: `""` where the page draws none. */
export function panelOf(page, id) {
  const html = String(page);
  const [, tag] = new RegExp(`<(section|div|span|nav) id="${id}"[^>]* data-panel`).exec(html) ?? [];
  if (tag === undefined) return "";
  const from = html.indexOf(`<${tag} id="${id}"`);
  let depth = 0;
  for (const m of html.slice(from).matchAll(new RegExp(`<(/?)${tag}\\b[^>]*>`, "g"))) {
    depth += m[1] === "/" ? -1 : 1;
    if (depth === 0) return html.slice(from, from + m.index + m[0].length);
  }
  throw new Error(`panel ${id} does not end`);
}

/** What stands in that panel, as the stream sends it. */
export const panelInner = (page, id) => panelOf(page, id).replace(/^<\w+ [^>]*>/, "").replace(/<\/\w+>$/, "");
