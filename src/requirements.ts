/**
 * What an app meets to be certified. Every check in `suites/app` is tagged
 * with the one it is for, and the report has a line for each.
 */
export const REQUIREMENTS = [
  {
    id: 'integration',
    title: 'Works with the other services',
    summary: 'Signs people in with the id service, whatever they chose to share, and signs them out again.',
  },
  {
    id: 'oidc-only',
    title: 'OIDC only, with no password input',
    summary: 'The id service is the only way in: no page asks for a password, or offers another account to sign in with.',
  },
  {
    id: 'custom-domain',
    title: 'Custom domain',
    summary: 'Served on the organization’s own domain, and never sends anyone off it but to the id service.',
  },
  {
    id: 'mobile',
    title: 'Mobile web view',
    summary: 'Every page fits a phone, and signing in works inside another app’s web view.',
  },
  {
    id: 'white-label',
    title: 'White-label',
    summary:
      'Goes by the organization’s name. Its maker is named nowhere, except in a small line in the footer on the Basic plan.',
  },
  {
    id: 'security',
    title: 'Basic security audit',
    summary: 'Passes the checks a machine can make. The rest is for a person: see the review below.',
  },
] as const

export type RequirementId = (typeof REQUIREMENTS)[number]['id']

/** How a check says which requirement it is for, as Playwright tags tests. */
export const tagOf = (id: RequirementId): string => `@${id}`

/**
 * The part of the security audit nothing here can decide. The report lists
 * these, unticked, for whoever reviews the app: passing every check is not
 * yet being certified.
 */
export const REVIEW = [
  'Every dependency is without known serious vulnerabilities (`pnpm audit --prod`), and someone is told of new ones.',
  'Each route that reads or changes someone’s data checks that it is theirs, not only that they are signed in.',
  'Input is checked on the server, and queries and commands are never built from it as text.',
  'Uploaded files, if there are any, are checked, and served so that they run nothing.',
  'It asks the id service only for the scopes it uses, and its privacy notice says what it keeps and for how long.',
  'Secrets are in the deployment’s environment, not in the repository or its history, and can be rotated.',
  'Nothing personal, and no token, is written to its logs.',
  'There is an address to report a vulnerability to, and someone who answers it.',
]

/**
 * How small a Basic plan's attribution has to be. A line of small print, not
 * a banner: these are the largest it may be, in CSS pixels.
 */
export const ATTRIBUTION = { fontSize: 14, imageHeight: 32, perPage: 1 }
