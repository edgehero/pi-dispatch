/**
 * The GitHub App's setup in words (issue #1265): each closed reason of `GITHUB_APP_REASONS` as a sentence of what happened
 * and what to do in the console, never a command. A leaf, so a page draws the words with no action module in its graph.
 */
export function githubAppReasonWords(reason, { host = "the host", holder = null } = {}) {
  const words = {
    "state-missing": "The address carries no state, so it is not GitHub's way back to this setup. Nothing was done.",
    "state-mismatch": "The address belongs to another setup, or to none: its state is not this setup's, so it was refused before GitHub was asked.",
    "code-missing": "The address carries no code from GitHub. Copy the whole address from the tab GitHub sent back, then preview again.",
    "code-used": "GitHub's code for this setup was already taken, and a code is converted once only. Nothing was done.",
    "callback-not-listener": `That is not the address of this setup's listener on ${host}: GitHub sends the browser to 127.0.0.1, this setup's port and /callback, and nothing else is taken.`,
    "session-ended": "This GitHub App setup has ended, so nothing was done. Start it again from Create on GitHub.",
    "conversion-failed": "GitHub did not turn its code into the App's credentials (a code works once, within an hour), and the setup ended. If GitHub created the App, delete it on its settings page and start again.",
    "conversion-unreachable": `${host} could not reach GitHub to finish the App, and the setup ended. If GitHub created the App, delete it on its settings page and start again.`,
    "not-created": "GitHub has not created the App yet: finish its form in the tab it opened, or paste the address it sent you back to.",
    "not-written": `The App's key is not written on ${host} yet: write it first.`,
    "key-file-exists": `A key file for this App is already in the deployment folder on ${host}, or its settings already name an App key of their own, and a key file is never written over. Nothing was written.`,
    "env-unsafe": `The deployment's settings file on ${host} is missing, or not private to its account, so nothing was written. Run doctor on ${host} to see why.`,
    "unsafe-deployment": `The deployment folder on ${host} is not private to its account, so nothing was written.`,
    "plan-stale": `The deployment's settings on ${host} changed since the preview, so nothing was written. Preview it again.`,
    "setup-busy": holder ? `A GitHub App setup ${holder} started is under way on ${host}: one runs at a time. Wait for it, or ask ${holder} to stop it.` : `Another setup operation holds the deployment on ${host}. Wait for it, then preview again.`,
    "installations-unreachable": "GitHub's list of the App's installations could not be read just now. Nothing was written; try again.",
    "installations-none": "GitHub lists no installation of the App yet. Install it in the tab its install page opens, then preview again.",
    "installation-unknown": "GitHub does not list that installation for the App. Nothing was written.",
    "set-already": `${host} has a GitHub App or key already, and this writes over nothing. Connections shows what is there.`,
    "not-connected": `${host} has no key for GitHub that it can read, so it could not look. Try again.`,
    refused: "GitHub does not take the key of this App. If the App was deleted there, connect GitHub again on Connections.",
    unreachable: "GitHub did not answer. What was made stays: go on from here in a moment.",
    "seal-refused": "The setup could not seal the App's key for that host, so nothing was sent.",
    "listen-failed": `The setup could not open its listener on ${host}, so GitHub's form cannot be served. Nothing was created; try again.`,
    "callback-timeout": "GitHub did not come back within 10 minutes, and the setup ended. If GitHub created the App, delete it there and start again.",
    "session-timeout": "The setup ended after its 30 minutes. What it wrote stays.",
    cancelled: "The setup was stopped.",
    "process-failed": `The setup on ${host} went away, or gave an answer it should not. Nothing more was asked; start it again if it ended.`,
    "invalid-request": "That is not a request this setup takes, so nothing was done.",
    unavailable: "This console has no host setup grant, so it cannot run the GitHub App's setup on its host.",
  };
  return words[reason] ?? `The setup on ${host} answered ${reason}; nothing more was done.`;
}
