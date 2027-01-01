/**
 * How a subscription's sign-in ended without one, in words a person can act on (issue #1756), by the closed code its machine gives. A code that is
 * not here is shown as it is. An agent's (issue #1870) have codes of their own. A leaf: the page's script holds this table.
 */
export const LOGIN_ENDED_WORDS = Object.freeze({
  "agent-auth-at-work": "A job began to work in a folder that holds the place for the sign-in. Try again when nothing works there",
  "agent-auth-build-failed": "Its image could not be made. Look at the worker's log, and try again",
  "agent-auth-busy": "Something else there uses the sign-in now. Try again in a minute",
  "agent-auth-elsewhere": "It went another way than this release knows, so nothing could be kept. End its access at Google, and report it",
  "agent-auth-exposed": "It would be kept in a folder that every job can read. Set PI_AUTH_STORE_DIR on the machine",
  "agent-auth-image-missing": "The job image is not on that machine. Pull it there first, on Updates",
  "agent-auth-image-older": "The job image there is older than its worker. Pull the newer one first, on Updates",
  "agent-auth-no-runtime": "Docker or Podman is not there",
  "agent-auth-refused": "Google did not take the code. Start again for a new one",
  "agent-auth-runtime-away": "Docker or Podman did not answer. Try again",
  "agent-auth-unavailable": "It did not work. Look at the worker's log, and try again",
  "auth-account-changed": "That is another account",
  "auth-adapter-conflicting": "More than one package for Claude is staged here. Choose the login on Subscriptions",
  "auth-already-connected": "One is signed in already. Reload, or use Add another",
  "auth-binding-changed": "The login was taken out, signed out or changed while you signed in",
  "auth-callback-invalid": "What you pasted is not the answer of this sign-in. Start again, and copy the whole of it",
  "auth-interaction-required": "Nothing was filled in",
  "auth-login-cancelled": "You stopped it",
  "auth-login-failed": "The provider did not take what you pasted. Start again for a new code",
  "auth-login-timeout": "It took too long. Start again",
  "auth-login-too-many-asks": "It asked too often. Start again",
  "auth-network-unavailable": "Its machine could not reach the provider. Try again",
  "auth-package-unavailable": "The package for Claude could not be fetched from npm. Check the network, and that npm is there. Then try again",
  "auth-permission-missing": "The account gave less than a job needs. Allow everything it asks",
  "auth-provider-refused": "The provider refused it. Start again for a new code",
  "auth-response-invalid": "The provider's answer could not be read. Try again",
  "auth-setup-busy": "Something else changes this machine now. Try again in a minute",
  "auth-terms-missing": "Google's terms are not accepted yet",
});
