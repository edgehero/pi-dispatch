Where a task is, on its own page: Build, Test, Review, You, Merge, and why it came back.

**Built by #1568**, first on a task's page (`admin/src/task-chain.mjs` judges the steps, `panels/task-chain.mjs` draws them). **Planned**: the state beside it, `p-wtc-secret` by #1569. `p-wtc-gone` was built by #1542, on the refused run's page.

**How a person uses it.**
- **One line of five steps**, first on a task's page, in place of the line about its lane. Each step says one short thing: done, now, waits for you, sent it back, later, or dashed where nothing in it is needed.
- **Why it came back** is one sentence under it, with the rounds and what the task cost. The rounds themselves are folded.
- **You** is a step of its own and nearly always dashed. It lights up for a protected file, a gate, or how the task should end. A question stands at the step it came from.
- **A failed or missing test goes back to pi**, never to a person. A test only a person can do stands at Review as `a test for a person`.
- **When something is yours**, the request stands right under the line, as on every task today.
- **An automation that holds a secret** (#1569): follow-ups go in a new run, without the earlier conversation. Off until a person switches it on. The run says so.
- **Its automation went while it waited** (#1542): a deleted one ends the task before it starts, with nothing spent; a changed one leaves it as it was put in line.
- **Every state**: pi builds it, pi has a question, a test failed, the reviewer found something, a test for a person, in line, the rounds are used, no tests and no review, merged, closed.

**Panels.** `p-wtc-chain`, `p-wtc-yours`, `p-wtc-states`, `p-wtc-words`, `p-wtc-secret`, `p-wtc-gone`.

**The server provides.** The work record of the item: its runs, the checks and the review of the newest commit, its rounds, the merge gate's word and what waits for a person (#1568). Whether a job's automation is still the one that queued it (#1542).

**Why it works this way.** A task that came back said so in four places: its lane, its story, its runs and its request. One line says where it is and one sentence why.

**It adds no part to the page.** #1568 built it on the task's page of then, and since #1706 WorkTaskCalm draws the same steps in When is it done? A viewer reads the same steps and counts, and no finding. On a phone the steps stand under each other.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
