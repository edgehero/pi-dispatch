# Words used here

| Word | What it means |
|---|---|
| **Agent** | A program that uses an AI model to read code, change it and run it |
| **Swarm** | Many agents working at the same time, each on its own job |
| **Token** | A password-like key: one signs you in to the console, and another lets a job reach your code |
| **`.env`** | A small settings file in the folder you installed into |
| **Dark engineering** | Software work that runs with nobody watching it, the way a dark factory runs with the lights off |
| **pi** | The open source coding agent that does the work here. pi-dispatch runs it, and adds no agent of its own |
| **Job**, or **run** | One piece of work, from start to finish |
| **Trigger**, or **automation** | A rule for what starts a job: a schedule, a label, a comment |
| **Triggers file** | `triggers.json`, the file on a machine that holds your triggers. The console edits it for you |
| **Flow** | A short text file in your project with the standing instructions for a kind of job |
| **Skill** | A short text file that teaches the agent one kind of task. A job's flow is one of them |
| **Extension** | An add-on for pi, which can give the agent new tools |
| **Overlay** | The console's word for your setup on one machine, which jobs there start with |
| **Host** | The console's word for a machine that runs jobs |
| **MCP server** | An outside system a job can connect to |
| **Package** | An add-on you installed with `pi install`, which can bring extensions, skills and tools |
| **Tool** | One thing the agent can do, such as read a file |
| **Container** | The sealed box a job runs in, thrown away afterwards |
| **Forge** | The place your code lives: GitHub, GitLab, Forgejo or Azure DevOps |
| **Repository** | A project's code and its history, on a forge or in a folder (a "git repository") |
| **Base commit** | The version of a repository a job started from |
| **Staged** | Set up on a machine, ready for its jobs to load |
| **Job cap** | The most one job may spend, in dollars. A trigger can only lower the limit you set for all jobs |
| **Fallback model** | The model a job tries on its next attempt when the one before it is rate limited or out of quota |
| **Doctor** | pi-dispatch's own check of a machine's setup, which also says what that machine's jobs can load |
| **Pull request** | A proposed change to a repository, for a person to review |
| **Merge** | Accepting a pull request into the project. pi-dispatch never does this |
| **Issue**, **label** | A note about work to do on a forge, and a tag you can put on it |
| **Worker** | The part of pi-dispatch that takes jobs from the queue and runs them |
| **Terminal** | The window where a developer types commands |
| **Model relay** | A part of pi-dispatch that keeps an Anthropic, OpenAI or OpenRouter key out of the box and gives each job a token that ends with it |
| **Provider key** | The password-like key your AI provider gives you, which pays for what the agent uses |
| **Console** | The web page shown here |
| **Panel** | The same information inside pi, as `/dispatch` |
