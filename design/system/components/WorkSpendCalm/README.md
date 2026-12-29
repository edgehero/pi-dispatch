System > Spend, calm: what does pi cost, and is it inside my limits?

**Built (#1716, part of #1675).** It took the place of WorkSpend, on the same address. It took WorkSpendDetail in too. A range of more than seven days draws as many days as it has. A counter that was lost, and what could not be read, stand on top in `p-wspc-state`. How full each plan is, over the whole width and as WorkPlanUse draws it, comes with #1746.

**How a person uses it.**
- **More or less than before (#1724)** is one sentence under the numbers, with the automation that made most of the difference. Paid dollars only.
- **Paid** leads: today, the last 7 days and what merged for it. A bar for each day against the limit of a day, and under it how many merged. A run on a plan is in no bar.
- **Limits**: a bar for each, today, this week, this month and the ones of a project. Change them opens the form.
- **On plans**: the runs, what they would have cost at list price, and each plan in its own unit, as WorkPlanUse draws it (#1746): the number its provider gave with the time it was read, and words for ChatGPT, which gives none. It is never added to what was paid (#1457).
- **Where it went**: a bar for each project, with what merged for it and the price of each.
- **What if** says in one sentence what the same runs would have cost on another model.
- **The rest of it**: job sizes, how the numbers add up, the addresses for your own dashboards (#1312), and the counters after a restore.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wspc-days`, `p-wspc-where`, `p-wspc-limits`, `p-wspc-if`, `p-wspc-plans`, `p-wspc-rest`, `p-wspc-states`, `p-wspc-caps`, `p-wspc-restore`, `p-wspc-each`, `p-wspc-today`, `p-wspc-sizes`, `p-wspc-whatif`, `p-wspc-planrows`, `p-wspc-skill`, `p-wspc-model`, `p-wspc-export`.

**The server provides.** As before: the run records of every machine that is up, the counters and limits in Valkey, the plans file, the logins' own use and what each project's work became. New: merged work by project, and the cheapest model a role or a pool already uses, for What if.

**Why it works this way.** The page had its numbers twice: four in tiles, and again in ten panels below the first screen.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
