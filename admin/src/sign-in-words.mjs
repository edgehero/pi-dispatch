/**
 * How a subscription's sign-in ended without one, in words a person can act on (issue #1756), by the closed code its machine gives. A code that is
 * not here is shown as it is. A leaf: the page's script holds this table.
 */
export const LOGIN_ENDED_WORDS = Object.freeze({
  "auth-account-changed": "That is another account",
  "auth-adapter-conflicting": "More than one package for Claude is staged here. Choose the login on Subscriptions",
  "auth-already-connected": "One is signed in already. Reload, or use Add another",
  "auth-binding-changed": "The login was taken out, signed out or changed while you signed in",
  "auth-callback-invalid": "What you pasted is not the answer of this sign-in. Start again, and copy the whole of it",
  "auth-interaction-required": "Nothing was filled in",
  "auth-login-cancelled": "You stopped it",
  "auth-login-failed": "The provider did not take what you pasted. Start again for a new code",
  "auth-login-timeout": "It took longer than 5 minutes",
  "auth-login-too-many-asks": "It asked too often. Start again",
  "auth-network-unavailable": "Its machine could not reach the provider. Try again",
  "auth-package-unavailable": "The package for Claude could not be fetched from npm. Check the network, and that npm is there. Then try again",
  "auth-permission-missing": "The account gave less than a job needs. Allow everything it asks",
  "auth-provider-refused": "The provider refused it. Start again for a new code",
  "auth-response-invalid": "The provider's answer could not be read. Try again",
  "auth-setup-busy": "Something else changes this machine now. Try again in a minute",
  "auth-terms-missing": "Google's terms are not accepted yet",
});
