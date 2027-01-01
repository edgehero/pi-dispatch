A task that waits for somebody outside, calm: they wrote back, where do I put it?

**Planned by #1895**, part of #1675. Today a To do is the only place for an answer, with a note of 2,000 characters and one photo, and it is gone once the To do is reported.

**How a person uses it.**
- **I sent it ends the To do** (WorkTodoCalm), and the task then waits for that somebody. It leaves the count of Needs you, and costs nothing while it waits.
- **The place for their answer is open** on the task as long as it waits: paste the mail, and add pictures, a PDF, a sheet or any other file.
- **Once it is pasted** the page says from whom it is, what it starts and for how much, and who can read it. From whom and the day are filled in, from the To do and from the mail itself.
- **Add it, pi goes on** starts one run. **Only keep it** starts nothing: for a mail that says they look into it.
- **It is somebody else's text.** pi reads it as the words of Parcels and as facts for this task. A site, a right or a payment it asks for still takes a person's yes.
- **Only operators and pi read it.** One tick puts the text on the issue too, and its preview shows each word first. Your own mail under theirs, addresses and phone numbers are left out, and Show tells which.
- **Two that have to answer** have a line each. pi goes on with the first, and waits for the second only where it needs both.
- **You forgot which task it was**: Needs you has it under Not yours yet, and the board In line, each with Add their answer. Pasted in New task, pi-dispatch asks if it is the answer you wait for, by the address of the sender.
- **No answer on its day**: Needs you asks once. A reminder is written, or you take another day, or pi goes on without it.
- **Message pi takes the same on any task** that is not finished, also when nothing waits: words, files, and whether somebody else wrote them.
- **It stays with the task**, so a later run reads it too. Take it away deletes it, and names the run that read it.

**Panels.** `p-wawc-wait`, `p-wawc-done`, `p-wawc-rest`, `p-wawc-add`, `p-wawc-two`, `p-wawc-day`, `p-wawc-new`, `p-wawc-lists`, `p-wawc-any`, `p-wawc-kept`, `p-wawc-states`.

**The server provides.** A third hold of a To do beside ordered and remind: `sent`, with from whom and a day (`docs/questions.md`). An answer on a task (new): its text of up to 20,000 characters, its files with their bounds, from whom, who added it and when, and whether it starts a run. It reaches pi as files, with the text between marks that say whose words they are. The preview of `task-add`, with the task picked. Which waiting task a mail belongs to, by the domain of its sender.

**Why it works this way.** The owner, 1 Jan: a task asks me to email someone, and the response can not be added to the task, images, other files and text. Ordered, not in yet was the nearest thing, and it is made for a parcel.

It stays inside the bounds of a calm page (design/system/README.md), which check.py measures. Each function of the page it replaces has a way here, which reach.py checks.

**Fixture note.** The December story the roadmap cards draw: exports across api, web and billing, and the billing launch on 15 Jan. Titles, steps, times and amounts are sample data.
