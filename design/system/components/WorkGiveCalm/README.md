Give pi whatever you have, calm: I have something for pi, where do I put it?

**Planned by #1895**, part of #1675. The box on a task's page (`p-wadc-box`) and the list (`p-wadc-kept`) are built; the other places, the wait, a project and the terminal are not. Today seven places take something for pi, each with its own bounds: New task and Add this to it have 4 pictures, a To do one photo where pi asked for it, the others words alone, and none a PDF or another file.

**How a person uses it.**
- **One box takes it all**: words, pictures, a PDF, a sheet, a drawing or any other file, from you or from somebody else. It is the same in every place, with the same bounds. Only its button has another name, since that says what happens there: Send, Done, Message pi, Add it.
- **Every place has it**: a question of pi, something to do, a task that waits, any other open task, New task, an always-on automation, Ask pi, and a project, whose things each of its tasks can read.
- **Before anything starts** the box says what does, for how much, and who can read it. **Only keep it** starts nothing. Only operators and pi read it, and one tick puts the text on the issue too.
- **From** says who wrote it. What somebody else wrote reaches pi as their words: a site, a right or a payment in it still takes a person's yes. Your own mail under theirs, addresses and phone numbers are left out, and Show tells which.
- **One kind of wait**: an answer to a mail, a parcel, a quote, a file from a designer, a yes from a colleague. What a person can do today ends the To do, such as **I sent it** (WorkTodoCalm). The task then waits for that, until a day, out of the count of Needs you, and costs nothing.
- **I have it** ends the wait, and is the same button in each list and on the task, where the box stands open as long as it waits.
- **On its day** Needs you asks once. A reminder is written, or you take another day, or pi goes on without it. Two that have to answer have a line each.
- **You forgot for what it was**: paste it or drop it on any page, and pi-dispatch asks where it belongs. What waits for the one who sent it stands first.
- **What this task was given** is one list, with who added it, when, and which runs read it. Each later run has it too. Take one away deletes it.
- **In a terminal** `pi-dispatch add` takes an item and files, and Ask pi takes them in its talk. Both show the same preview.

**Panels.** `p-wadc-wait`, `p-wadc-done`, `p-wadc-rest`, `p-wadc-box`, `p-wadc-where`, `p-wadc-waits`, `p-wadc-new`, `p-wadc-kept`, `p-wadc-day`, `p-wadc-two`, `p-wadc-ways`, `p-wadc-states`.

**The server provides.** One record of a thing that was given (`INT-GIVEN-THINGS`): its text of up to 20,000 characters, its files with their bounds, from whom, who added it and when, what it belongs to, and whether it starts a run. Each field that takes words for pi today writes one. One hold of a To do in place of ordered: `waits`, for what, from whom and until which day (`docs/questions.md`). It reaches pi as files, with the text between marks that say whose words they are. Which waiting task a thing belongs to, by the domain of a mail's sender.

**Why it works this way.** The owner, 1 Jan: a task asks me to email someone, and the response can not be added to the task, images, other files and text. And an hour later: is there a way to make it more generic, so that it solves several use cases? Seven places took something for pi, and none of them a file. A place of its own for a mail would have been the eighth.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
