The steps of a To do: what do I do, where, and how do I see that it worked?

**Its steps are built (#1743)**, part of #1675, wherever a request with steps stands: on its task, in Needs you, on the page of an always-on automation and in the terminal. **Not built yet: #1872**, how a To do ends. Today the answer is a form beside the steps, where Done is picked once all are ticked. A To do of an always-on automation has that form on the page of that automation alone: in Needs you and on a task's page it has no answer at all. Also not built: a line that says that a command's file changed since. The step links to its lines as they were when pi asked.

**How a person uses it.**
- **What to do** is one line that begins with a verb, with a box to tick.
- **Where** stands under it with its glyph: a computer and its Terminal, a page, or a thing in the room. A phone shows the same words, so a person sees at once if it can be done there.
- **The thing itself** is in the step. A command stands there whole, as text, with every line of it, and Copy takes exactly what is seen. A page has a button that opens the place itself, such as the secrets of one repository or a line of a file, never a home page. Work by hand has its small steps and the page of the manual.
- **A message is ready to send**: to whom, its subject, all of its text and its files. It opens in the person's own mail, and pi never sends one.
- **Steps can build on each other.** What a step shows is filled in once, and stands marked in the commands after it. A step that may be over already has a button for that.
- **What it changes, and what you see when it worked** stand under the command. What deletes, or can't be taken back, says so above it.
- **Where a command comes from**: a file on main that has the same lines, with a link to them. Otherwise it says that pi wrote it. pi-dispatch compares the two, and pi can't say so itself.
- **The name of a file is no step**, and neither is in this issue. The tool gives such a step back to pi. For an older request and for one of an always-on automation, the page makes a button of the name, and Ask pi for the steps asks for the rest: its preview is one short run, the request stays, and it gets its steps.
- **A secret never stands in a command.** Where one was, it is taken out, and there is no Copy.
- **On a phone** the steps come before the answer.
- **It ends where its last step ends (#1872).** Right under the steps stands one button, **Done, tell pi**, with what comes of it and the most that may cost. For an always-on automation it has that one's name. It is there from the start, and becomes the filled one once all steps are ticked.
- **A tick tells pi nothing**, and once all are ticked the part says so. With one step there is no box: the button is enough.
- **It never sends by itself.** Done starts a run, and a wrong tick would too. Its preview opens in the place of the button, and it can be taken back until that run starts.
- **Ticked and not sent is one press** in every list, with that button. After it the To do is off the list, and the page names what pi looks at and which task goes on then.
- **What pi asked to have back**, such as an answer or a number, is filled in above the button. Any other answer stands beside the steps, each a press that opens its own form.
- **The same on every page** where a To do stands: one record, so pressing it once ends it everywhere.

**Panels.** `p-wtd-kinds`, `p-wtd-end`, `p-wtd-list`, `p-wtd-same`, `p-wtd-chain`, `p-wtd-has`, `p-wtd-own`, `p-wtd-gone`, `p-wtd-phone`, `p-wtd-less`, `p-wtd-states`.

**The server provides.** A To do's steps, up to 8 (`docs/questions.md`, A step holds the thing itself): the place, the command, the page, the message or the small steps, what it changes and what you see then, and where the worker found a command. A step that only names a file goes back to the agent. The button sends the report there is today, with its preview, its note and what pi asked to have back. New in a list: that all steps are ticked and nothing was sent.

**Why it works this way.** WorkTodoCalm has one with a message, and what a person can do when they don't agree. WorkTaskCalm has one in full, with what comes after Done. The owner, 1 Jan: he can do them and then not submit, so the queue does not know, while other work depends on it. WorkTasksCalm has one with something to buy, and WorkResidentCalm one of an always-on automation. WorkHostCalm uses the same steps, without boxes, for what to try on a machine. The build stops on a step without a place, on one that has no command, no page and is no work by hand, and on a To do without its button under its steps.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
