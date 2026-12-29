A task that asks several things at once, calm: what does pi need from me, and am I done?

**Built (#1719), by the rules of #1675**, on a task's page. It took the place of the card of #1566, #1567 and #1568. Where the console differs: a picture stands with a question only where pi sent one; the council's votes stand under the question they are about; one question alone keeps the box that saves its answer for the project.

**How a person uses it.**
- **The steps** stand on top of the request: each question with what pi suggests or with your answer, and the last one checks and sends them together. Nothing goes to pi before that.
- **One question at a time**, by the rules of every request: a picture, what pi checked, each choice, and why pi suggests one. Take pi's suggestions answers those where it has one, and leaves the others to you.
- **Where pi suggests nothing**, nothing is picked and the button waits, as on a To do. It says why.
- **pi keeps its place** is one line with its two buttons.
- **When is it done?** is the part that every task has.
- **How should this task end?** is a request too, asked once, after rounds that found nothing new.
- **Its other states** stand under the page on this card, never on it.

**Panels.** `p-wqc-ask`, `p-wqc-place`, `p-wqc-done`, `p-wqc-rest`, `p-wqc-none`, `p-wqc-check`, `p-wqc-end`, `p-wqc-xpause`, `p-wqc-xsettled`, `p-wqc-xagain`, `p-wqc-xlines`, `p-wqc-xstates`.

**The server provides.** The set with each question and each choice (#1566), the sandbox that waits (#1567), and what is settled, the finish line and the rounds (#1568).

**Why it works this way.** It had its own look, and the calm page of a task said of it only that there is one question after another.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaced has a way here, which reach.py checked until that card went.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
