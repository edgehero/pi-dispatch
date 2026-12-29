/**
 * What a line of a calm page holds when it is opened: the whole `<details id="…">` of that id, the ones inside it with it. "" where the
 * page draws none, so a test that expects words there fails on them.
 */
export function openedPart(page, id) {
  const text = String(page), at = text.search(new RegExp(`<details[^>]* id="${id}"`));
  if (at < 0) return "";
  let depth = 0;
  for (const tag of text.slice(at).matchAll(/<details\b|<\/details>/g)) {
    depth += tag[0] === "</details>" ? -1 : 1;
    if (depth === 0) return text.slice(at, at + tag.index + tag[0].length);
  }
  return "";
}
