---
name: collect
description: Fetch what is new since the last digest from the sources in sources.md, and nothing else.
---

# Collect

1. Read `sources.md`: one source per line, a feed address or a page, with an optional note. Fetch only those.
2. Read `out/seen.txt` (one address per line) and keep only items not in it.
3. For each new item keep its title, its address, its date and its first paragraph. Never follow links out of an item.
4. A source that cannot be reached (refused, timed out): note its host once; the egress allowlist may not hold it.
