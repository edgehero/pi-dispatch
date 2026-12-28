/**
 * The tables of a page of `docs/`, by their heading: what the console's pages no longer explain (issue #1706) stands there,
 * and a test holds it to the code as it held the page.
 */

import { readFileSync } from "node:fs";

/** The rows of table `n` under heading `title` in `docs/<file>`, each a list of its cells without their marks. */
export function docsTable(file, title, n = 0) {
  const text = readFileSync(new URL(`../../../docs/${file}`, import.meta.url), "utf8");
  const at = text.search(new RegExp(`^#+ ${title}$`, "m"));
  if (at < 0) throw new Error(`docs/${file} has no heading "${title}"`);
  const rest = text.slice(text.indexOf("\n", at) + 1), section = rest.slice(0, rest.search(/^#+ /m) >>> 0);
  const tables = section.split(/\n(?!\|)/).map((part) => part.split("\n").filter((line) => line.startsWith("|"))).filter((lines) => lines.length > 2);
  if (tables[n] === undefined) throw new Error(`docs/${file}, "${title}" has no table ${n}`);
  return tables[n].slice(2).map((line) => line.split(/(?<!\\)\|/).slice(1, -1).map((cell) => cell.trim().replace(/^(\*\*|`)(.*)\1$/, "$2").replaceAll("\\|", "|")));
}
