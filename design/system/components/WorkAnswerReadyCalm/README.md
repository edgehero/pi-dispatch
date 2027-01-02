A question with its answer ready, calm: what do they say, where did they find it, and can I send it?

**Planned by #1909**, part of #1675. Today answer rules and a project's council are two pages and two settings. Both need a model on an API key to sort a question, so on subscriptions alone nothing is drafted and a council only advises.

**How a person uses it.**
- **The answer stands in the field**, in words that can be changed, with Send this answer. Write my own empties it.
- **Where they found it**: the file and the line, an earlier answer, an issue, each with the words that stand there. Each opens that place. An answer without a place is not shown as one.
- **What each one found**: a tile for each seat, with its model, its login, its reason and its places. No colour: purple is for what you have to do.
- **What they did not find** is said too. Tell them where it is opens one field, and they look again.
- **They don't agree**: each answer with who gave it and why. Nothing is picked for you.
- **They find too little**: nobody guesses. The question is yours, and a place you name can be read each time from then on.
- **You answer first**, one time in three until it is proven: the page says that an answer exists, and not what it is. After yours has gone you see theirs, and say whether it is the same. Show me theirs is always there, and then it does not count.
- **It answered for you**: the task says so with the places, and Home for a day. Take it back stops what came of it, and counts against the council.
- **While they look** the question is not in Needs you, for 10 minutes at most. Answer it now is always there.
- It takes the place of a council's page (WorkCouncilCalm), whose checks and runs stand behind The rest of it.

**Panels.** `p-wardc-ask`, `p-wardc-each`, `p-wardc-looked`, `p-wardc-gap`, `p-wardc-used`, `p-wardc-rest`, `p-wardc-split`, `p-wardc-line`, `p-wardc-lost`, `p-wardc-first`, `p-wardc-same`, `p-wardc-self`, `p-wardc-busy`, `p-wardc-states`.

**The server provides.** For each seat its answer, its places with file, line, commit and the words it read there, its kind, how sure it is, and what it looked for and did not find. pi-dispatch looks each place up again before it shows one: words that do not stand there are no place. For a question in words the second round picks one of the answers of the first, so that it can be counted as choices are. Whether the person had seen the answer when they gave theirs.

**Why it works this way.** A draft named its sources in a list under it, and a council gave a reason without one. A person could not see whether an answer came from the project or from the model's memory, and had to look it up, which is the work that was to be saved.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
