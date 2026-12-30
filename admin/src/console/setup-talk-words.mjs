/** What the setup talk says of a forge, a folder and a machine that is not there yet (issue #1762): shared by its actions and its pages. */
export const FORGE_NAMES = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** A path as one word of a shell. */
const shellWord = (path) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(path) ? path : `'${String(path).replace(/'/g, "'\\''")}'`);
/** Each no of a look (`SETUP_LOOK_REASONS`), as a sentence. `what` is the forge's name, or the folder. */
export const LOOK_WORDS = Object.freeze({
  "invalid-request": () => "That could not be asked. Reload the page and try again.",
  "logins-unread": () => "Which logins this machine has could not be read. Run pi-dispatch auth status there.",
  unavailable: () => "This console may not look at its machine. Set pi-dispatch up by hand.",
  "not-connected": (what) => `${what} is not connected yet.`,
  refused: (what) => `${what} does not take the key that is here. Connect it again.`,
  unreachable: (what) => `${what} did not answer. Try again in a moment.`,
  "no-installation": () => "pi's GitHub App is there, and no repository was chosen for it yet.",
  "not-installed": () => "GitHub says that nobody installed the App yet. In an organization an owner may have to approve it first. Press this again then.",
  unwritten: () => "GitHub answered, and this machine could not write it in its settings just now. Try again in a moment.",
  "installations-many": () => "The App is installed in more than one place, so which one is a choice. Set GITHUB_APP_INSTALLATION_ID on this machine's Settings.",
  "not-absolute": () => "Give the whole path of the folder, such as /Users/you/notes.",
  missing: (what) => `There is no folder ${what} on this machine.`,
  "not-a-folder": (what) => `${what} is a file. Give the folder it is in.`,
  "not-git": (what) => `pi works in a folder that keeps its history, so nothing gets lost. In a terminal: cd ${shellWord(what)} && git init && git add -A && git commit -m start`,
  "no-commit": (what) => `That folder has no history yet. In a terminal: cd ${shellWord(what)} && git add -A && git commit -m start`,
});
/** What did not start on this machine: what it is, and what to do. */
export const UNREADY_WORDS = Object.freeze({
  again: "It starts what is missing and leaves what is there.",
  engine: (host, engine) => [`${engine} does not answer on ${host}`, `Start ${engine === "Podman" ? "Podman" : "Docker Desktop, or Docker"}. This goes on by itself then.`],
  queue: (host) => [`The queue does not start on ${host}`, "Something else may use its port. What it saw says what."],
  proxy: (host) => [`The network proxy does not start on ${host}`, "Without it no job may go online, so none starts."],
  worker: (host) => [`The worker does not start on ${host}`, "It starts the jobs. What it saw says why."],
  image: (host) => [`The box that jobs run in did not come down to ${host}`, "It is over a gigabyte. Look at the connection and the free space on the disk."],
  busy: (host) => [`Something else is changing ${host}`, "Another setup is at work there. Try again once it is done."],
  stopped: (host) => [`Setting up ${host} was stopped`, "What was done stays, and it goes on where it was."],
});
