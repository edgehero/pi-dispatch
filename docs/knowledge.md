# What a project knows

A project can keep answers that hold for all its work: which command runs one test, where the queue names live, who deploys.
A person agrees to each one, and from then on it is a **standing answer** of that project. Answer drafts and the project's
council may cite its exact words, and a job can be given it in a file, so nobody has to find it out again.

An answer that rests on files says so. Once a day pi-dispatch looks whether each file still is what it was. When one changed, or
when the answer's own review date passed, the answer is **held back**: nothing is told it until a person agrees to it again.

Everything here is off, or stays as it was, until you use it.

- [Add an answer](#add-an-answer)
- [The files an answer rests on](#the-files-an-answer-rests-on)
- [An answer that is held back](#an-answer-that-is-held-back)
- [Jobs that read it](#jobs-that-read-it)
- [Notes a run proposes](#notes-a-run-proposes)
- [Notes a resident proposes](#notes-a-resident-proposes)
- [Who reads what](#who-reads-what)
- [In the triggers file](#in-the-triggers-file)

## Add an answer

There are three ways, and a person takes the last step in each. Each has a preview, a Confirm and an audit row, and all of them stand on the
project's [Knowledge](console.md#a-projects-knowledge) tab.

- **Add one yourself** (`standing-answer-add`): a title, the text, the projects it is for, the repository or folder it is about, up to four files
  it rests on and, if you want, after how many days to ask you again (7 to 730).
- **Keep an answer you sent from a draft.** [Answer rules](answer-rules.md) offer this after sending. The files the draft cited become the
  files the answer rests on, as they were when the draft read them. One that cannot be read, or is gone, is left off, and the preview says so.
- **Adopt a note a run or a resident proposed** (`knowledge-adopt`), as it is or after you changed its words
  ([below](#notes-a-run-proposes)).
- **Adopt an answer that is kept for the whole project**, with **Adopt it** on the Knowledge page. It is one you ticked
  [Use it for other tasks too](questions.md#an-answer-for-the-whole-project) for. The new answer names the run that asked you. Where that is not
  known, because an earlier release kept it, the answer names no run and the preview says so.

**You agree to what you can see.** An answer with a character nobody sees in its title, its text, a path or a folder's name is refused, and
the refusal names the character. So is one with words pushed out of sight by many empty lines or a long gap. Emoji are fine, and so
are the joiners some scripts spell with.

The console writes who agreed, when, and which run the answer came from. Nobody can type those: whatever a page sends for them is ignored.

No tool can do any of this: no `dispatch_*` tool, no agent token, not the Assistant, no job, no resident and no dispatcher. A page a job
wrote cannot ask you for it either.

## The files an answer rests on

A source is a file of the answer's repository or folder, by its path. pi-dispatch records the file's git blob id, which changes when the
file's content does and stays when only other files change.

- **A repository** is read at the tip of its default branch, over git, with the credential this host has for that forge. Only file names
  and their ids are fetched, never the content.
- **A folder** is read at its own `HEAD` commit, on each host that has the folder. A change nobody committed does not count.
- **A link counts as gone.** Only a plain file can be a source, so a path that leads out of the repository never is one.
- **Only a project's own files are read.** A source in a repository or folder that none of the answer's projects has is never looked at,
  and the console refuses to add one.

Each host's worker looks once a day, at most 300 files a day for each forge and for each host's folders. The files looked at longest ago
go first, so a deployment with more than that looks at each one less often. It costs no model call.

When you add, adopt or confirm an answer, the console asks a worker to read its files at that moment, since the console has no forge
credential of its own. It waits for a worker that could read them: one that tried and could not does not end the wait. If none can within
about 9 seconds, the preview says which look it uses instead and how old that is. A file that was never read cannot be recorded, and the preview
says why.

One forge that does not answer delays only its own repositories. The other forges and the folders are looked at beside it.

## An answer that is held back

An answer is held back when one of its files **changed**, when one is **gone**, when one is in a repository or folder that **none of the
answer's projects has** any more, so that no worker looks at it, or when its **review date** passed. An answer whose words hold **a character
nobody sees** is held back too: it can only have come in by hand or from an earlier release. From then on:

- a job with `run.knowledge` does not get it;
- no new answer draft may cite it, and a council is not shown it;
- a draft that already cites it and waits for you is not offered any more and cannot be sent. It comes back once you agree to the answer
  again without changing it.

**Agree again** (`knowledge-reconfirm`) shows the answer and records its files as they are now. You can change its words, its files
or its review date in the same step. Emptying the field of its files takes them off. A file of a repository that left the project, or
a hidden character, has to go first. Changing the words, the projects or what it is about ends the drafts that wait under a rule of
those projects, because what they may cite changed. Agreeing again to the same words does not.

A file that cannot be read says nothing about the answer. The last state that was read stands, and after two days the page says since when
the file has not been read, and why.

With folders, every host that looked in the last three days counts. One host whose copy differs is enough to hold the answer back. The page
names that host, and so does the preview when you agree again: until the copies are the same, the answer is held back again.

An answer with a hidden character is named on the Answer rules page, on the project's page, and once in the worker's log
(`standing_answer_hidden_character`, with the answer's id and the character).

## Jobs that read it

```json
{ "on": { "type": "label", "any": ["pi:fix"] }, "run": { "flow": "fix-issue", "knowledge": true } }
```

In the console it is a switch on the automation's Edit tab, on the line of what its project knows. The one for notes is under **May propose**.

With `"knowledge": true` the automation's jobs get `/job/knowledge.md`, read-only. It holds the answers of the job's own project that are
about its own repository or folder and are not held back, the newest agreed to first, up to 32 KiB. One sentence in the job's
instructions names the file. The answers themselves never stand in the prompt: they are reference the agent reads like any other file.

Every line of an answer starts with `> `, so its text can pass neither for another answer nor for a line of the file itself.

The worker reads the switch when it starts the job, so turning it on or off counts for jobs already in line. When the answers cannot be
checked, the job runs without the file and its record says so.

These never get the file, whatever the automation says:

| Run | Why |
|---|---|
| A pull request from another repository, or one whose repository could not be read | It reads a stranger's text |
| A job another job started, a step of a workflow, a run a dispatcher started, a watch investigation, a task on a folder | Nobody turned it on for them |
| A review before a merge, an answer draft, a council, a draft of a task | Each reads what its own page names. Drafts and councils read standing answers their own way, and never one that is held back |
| A resident | It is no job |

A run you start again, a follow-up and an answered question's next run do get it, if the automation still says so.

## Notes a run proposes

```json
{ "on": { "type": "label", "any": ["pi:fix"] }, "run": { "flow": "fix-issue", "proposeNotes": true } }
```

With `"proposeNotes": true` the agent has one more tool, `note_propose`. It can propose at most three notes in a run: a question, the answer, and up
to four files it rests on.

- **A note reaches no job.** It waits for a person, who adopts it, changes and adopts it, or dismisses it.
- **Nothing the agent wrote is believed.** The worker reads the notes after a completed run, checks their size and shape, takes out
  credentials it knows, and looks up each file in the commit the run started from. A note about a file that is not in that commit
  is dropped, and so is one with a character nobody sees (`hidden` on the run's record), or with more than 8 spaces or two empty lines in a row (`gap`). A bad file of notes never fails the run.
- **It runs out.** A project holds 100 open notes for 30 days each. When it is full, new notes are dropped and the old ones stay. The same note is not
  proposed again for 30 days after you adopted or dismissed it.
- **If a file changed since the run read it**, the preview of Adopt says so. You then agree to the answer with the file as it is now.

The same runs as [above](#jobs-that-read-it) are left out, and so is a failed run. The tool needs a job image that has it. An older image refuses the
automation's jobs before they cost anything ([`job-image-notes-unsupported`](reasons.md)).

A run's record holds counts only: how many answers it was given, how many were held back, how many notes it proposed and how many were kept.
Its page says them under **What it loaded**, with why when there was none.

## Notes a resident proposes

A [resident](residents.md), a starter's desk among them, may propose notes too. A person switches it on, on its page (Edit, "May propose notes") or in
its entry:

```json
"triage": { "project": "web", "pages": {}, "proposeNotes": true }
```

It needs `project`, `pages` and the job image of this release, and the Assistant takes none. A desk is then asked for notes when it writes its page. Another
resident with models has the tool `note_propose`. A command of your own writes the file itself ([the file](residents.md#notes-it-proposes)).

A person reads its notes with the runs' notes and decides on them the same way. They are held to the same size, shape and checks, and a
resident never adopts one and never gets `/job/knowledge.md`. Two things differ, since a resident has no end and no commit:

- **At most three notes a day are kept**, counted by UTC day for each resident. A restart, a new container or another worker does not start the count
  again. A fourth waits in the file and is looked at after midnight UTC. A note you dismissed, or one that is already there, takes no place.
- **Its files are looked up when its worker takes the note in**, within about a minute: at the tip of the repository's default branch, or at
  the folder's `HEAD` on that host. When the project has more than one repository or folder, each note says which one it is about. A worker
  that has no credential for that forge, or does not have that folder, keeps a note only when it names no files.

The resident is told what became of each note, and why.

## Who reads what

| | An operator | A viewer, an agent token |
|---|---|---|
| Titles, texts, files, runs, who agreed and when | yes | no |
| The notes proposed | yes | no |
| How many answers, how many to agree to again, how many notes, for each project | yes | yes |

What could not be read is said. A count that is not known is never shown as 0. Notes in a form your release does not know, as a newer
one may write them, are counted and said beside the others.

## In the triggers file

Answers are kept in `triggers.json`, under `standingAnswers`:

```json
{
  "version": 24,
  "triggers": [],
  "standingAnswers": [{
    "id": "one-test",
    "title": "How do I run one test file?",
    "text": "node --test test/name.test.mjs, from the package's own folder.",
    "projects": ["web"],
    "repo": "github:acme/web",
    "sources": [{ "repo": "github:acme/web", "path": "package.json", "sha": "3b18e512dba79e4c8300dd08aeb37f8e728b8dad" }],
    "adopted": { "at": "2026-12-24T09:30:00.000Z", "by": "sam", "from": "gh-1042" },
    "reviewAfterDays": 90
  }]
}
```

| Field | What it says |
|---|---|
| `repo` or `folder` | What the answer is about: a forge-qualified repository or an absolute folder, one of the two |
| `sources` | 1 to 4 files, each `repo` or `folder`, `path` and the blob id `sha` |
| `adopted` | Written by the console: when, by whom and from which run |
| `adoptedAt` | What earlier releases wrote. It is still read. Agreeing again adds `adopted` beside it, and `adopted` then counts |
| `reviewAfterDays` | 7 to 730. It counts from `adopted`, or from `adoptedAt` |

A file with `sources`, `adopted`, `reviewAfterDays`, an answer's `folder`, `run.knowledge`, `run.proposeNotes` or a resident's `proposeNotes` needs version 24
([the file's version](triggers.md#the-files-version)), so **upgrade every worker, receiver, poller and console before you use one**. An
earlier worker holds its jobs while it reads such a file.

What the daily look found and the notes that wait are in Valkey ([backup](backup.md)). The answers are not, so losing Valkey loses no
answer.
