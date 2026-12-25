System > Spend: what pi cost and what it delivered for it, by day and by project.

**Built by #1361**, with #1312 and #1318, part of #1352. Merged changes are the ones the records name; what one cost says ≥ where a run's cost or a merge is not known.

**How a person uses it.**
- **Four numbers**: today, the last 7 days, merged in them, and cost per merged change (#1308).
- **The last 7 days, by day**: spend as bars, with the merged count under each day.
- **By project** (#1318): spend against allocation, merged, cost per merged change, Now and Next on the roadmap, and item cost as median and p80, or not known.
- **For your dashboards** (#1312): the JSON reads and the metrics file.

**Panels.** `p-wsp-top`, `p-wsp-days`, `p-wsp-projects`, `p-wsp-export`.

**The server provides.** The cost fold, outcome records (#1308), the portfolio snapshot (#1318).

**Why it works this way.** Spend means more next to what it bought.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
