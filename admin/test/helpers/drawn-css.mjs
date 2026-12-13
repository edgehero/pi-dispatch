/**
 * The rules of a card's stylesheet that a page still draws something for (issue #1357). A page rebuilt from another card
 * keeps the parts of the old one it still shows, and the rest of that card's rules match nothing and are only served.
 *
 * `css` is the generator's text, a rule or an `@media` line at a time, as the generators write them. A selector is kept
 * when every class and id of `own` it names is in `drawn`; a rule when a selector of it is; an `@media` when a rule of it is.
 */
export function drawnRules(css, own, drawn) {
  const kept = (selector) => (selector.match(/[.#][A-Za-z][\w-]*/g) ?? []).every((token) => !own.test(token) || drawn.has(token));
  const rules = (text) => text.replace(/[^{}]+\{[^{}]*\}/g, (rule) => {
    const at = rule.indexOf("{");
    const lead = /^\s*/.exec(rule)[0];
    const selectors = rule.slice(0, at).trim().split(/,\s*/).filter(kept);
    return selectors.length === 0 ? "" : `${lead}${selectors.join(", ")} ${rule.slice(at)}`;
  });
  return css.replace(/@media[^{]+\{(?:[^{}]+\{[^{}]*\})*\s*\}|[^{}]+\{[^{}]*\}/g, (block) => {
    if (!/^\s*@media/.test(block)) return rules(block);
    const open = block.indexOf("{") + 1, inner = rules(block.slice(open, block.lastIndexOf("}")));
    return inner.trim() === "" ? "" : `${block.slice(0, open)}${inner}}`;
  }).replace(/\n{2,}/g, "\n");
}
