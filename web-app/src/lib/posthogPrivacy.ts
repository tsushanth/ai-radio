// The privacy wording for PostHog (signed-in pages only). It is returned only when the tool itself is switched on (the same
// NEXT_PUBLIC_POSTHOG_KEY that lib/posthog.ts needs), so the text cannot ship without the tool and the tool cannot run without the text.
// Wording needs the owner's approval before the key is set in production (standing rule). The same text belongs on the privacy page at
// kreativekoala.llc/privacy, which is not part of this repository.

export const POSTHOG_PRIVACY_TEXT =
  'The signed-in pages of the web app (episodes, topics and settings) use PostHog, a product analytics service hosted in the United States. ' +
  'It is not loaded on the home, about, sign-in or live pages, on shared Ask links, or in the Android and iOS apps. ' +
  'It receives a random identifier kept in this browser’s local storage (not your name, email address or any account), ' +
  'the pages you open, which include the topic or episode identifier in the address, your browser, operating system and device type, ' +
  'your approximate location worked out from your IP address, a short reason code when an episode fails to generate or audio fails to play, ' +
  'and details of technical errors that happen in your browser. ' +
  'It does not receive the text you type, the titles or content of episodes, or your email or calendar data, and it does not record your screen or your clicks. ' +
  'We use it to see whether people come back and what fails. ' +
  'It is off when you turn off anonymous usage statistics above, and when your browser sends Do Not Track or Global Privacy Control.';

/** The text to show, or null when PostHog is not switched on in this build. */
export function posthogPrivacy(key: string | undefined): string | null {
  if (typeof key !== 'string' || !/^phc_[A-Za-z0-9]{20,80}$/.test(key.trim())) return null; // same test as isProjectKey in lib/posthog.ts
  return POSTHOG_PRIVACY_TEXT;
}
