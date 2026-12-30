import { existsSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'

/**
 * An app to certify, as it describes itself: under `fairgarden` in its
 * package.json, or in a JSON file for one that has none.
 *
 * ```json
 * "fairgarden": {
 *   "idClient": { "clientId": "events", "name": "Events", "claims": "tickets" },
 *   "certification": {
 *     "vendor": { "names": ["Acme Events"], "domains": ["acme.app"] },
 *     "pages": ["/", "/calendar"],
 *     "memberPages": ["/tickets"],
 *     "env": { "EVENTS_URL": "{url}", "EVENTS_ID_URL": "{issuer}", "EVENTS_SECRET": "{secret}" }
 *   }
 * }
 * ```
 *
 * The JSON file has the two together, without the nesting.
 */
export interface Candidate {
  /** What it is called in English where the id service lists it. */
  name: string
  clientId: string
  /** Scopes it supplies claims for, as `FG_ID_SERVICE_<NAME>_CLAIMS` takes them. */
  claims: string | undefined
  /** Who makes it, and so what a white-label page never says. */
  vendor: { names: string[]; domains: string[] }
  /** Pages anyone may open, or that an app opens on: one that sends everybody to sign in first names them as well. */
  pages: string[]
  /** Pages for someone signed in: anyone else is sent elsewhere, or answered 401, 403 or 404. */
  memberPages: string[]
  /** Sends the browser to the id service to sign in. */
  signIn: string
  /** Where the id service sends them back. */
  callback: string
  /** Where it publishes the keys it signs in to the id service with. */
  jwks: string
  signOut: { method: 'GET' | 'POST'; path: string }
  /**
   * A JavaScript file that gets someone new past what they are asked once,
   * such as joining, so that the pages after it are looked at too. Its default
   * export is given Playwright's `page`, signed in, and the app's `url`.
   */
  prepare: string | undefined
  /** The package of this name in the distribution, rather than one in `directory`. */
  module: string | undefined
  /** How to start it, when it is not a Next.js app: run by a shell in `directory`. */
  start: string | undefined
  /** What it is told when it starts, with `{url}` and the like filled in: see `PLACEHOLDERS`. */
  env: Record<string, string>
  /** Where its package.json or JSON file is. */
  directory: string
}

/** What `env` and `start` may have filled in. */
export const PLACEHOLDERS = {
  url: 'where it is served, any mount point and all',
  origin: 'the same, without the mount point',
  port: 'the port to listen on, also given as PORT; in a monolith, the monolith’s',
  issuer: 'the id service it signs in with',
  clientId: 'what the id service knows it by',
  secret: 'a long random value, such as for encrypting a session, or keys in a database',
  data: 'a folder of its own, empty each time, for an embedded database',
  plan: '`full`, or `basic`, when it may name its maker in the footer',
} as const

export type Placeholder = keyof typeof PLACEHOLDERS

export class CandidateError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CandidateError'
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The app `target` describes: a folder with a package.json, or a JSON file. */
export const readCandidate = (target: string): Candidate => {
  const full = path.resolve(target)
  if (!existsSync(full)) throw new CandidateError(`There is nothing at ${target}.`)
  const file = statSync(full).isDirectory() ? path.join(full, 'package.json') : full
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    throw new CandidateError(`${file} could not be read: ${(error as Error).message}`)
  }
  return parseCandidate(parsed, file)
}

export const parseCandidate = (parsed: unknown, file: string): Candidate => {
  const fail = (problem: string): never => {
    throw new CandidateError(`${file}: ${problem}`)
  }
  if (!isRecord(parsed)) return fail('should be a JSON object.')

  const manifest = path.basename(file) === 'package.json'
  const fairgarden = isRecord(parsed.fairgarden) ? parsed.fairgarden : {}
  if (manifest && !isRecord(fairgarden.certification)) {
    return fail('has no `fairgarden.certification`, which says how to certify it.')
  }
  const said: Record<string, unknown> = manifest
    ? { ...(isRecord(fairgarden.idClient) ? fairgarden.idClient : {}), ...(fairgarden.certification as object) }
    : parsed

  const text = (name: string, value: unknown = said[name]): string | undefined => {
    if (value === undefined) return undefined
    return typeof value === 'string' && value.trim() ? value.trim() : fail(`\`${name}\` should be text.`)
  }
  const texts = (name: string, value: unknown): string[] => {
    if (value === undefined) return []
    return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim())
      ? value.map((item: string) => item.trim())
      : fail(`\`${name}\` should be a list of text.`)
  }
  const address = (name: string, value: string): string =>
    value.startsWith('/') && !value.startsWith('//') ? value : fail(`\`${name}\` has ${value}, which should start with one “/”.`)

  const known = new Set([
    'name', 'clientId', 'claims', 'vendor', 'pages', 'memberPages', 'signIn', 'callback', 'jwks', 'signOut', 'prepare', 'module', 'start', 'env',
    '$schema',
  ])
  for (const name of Object.keys(said)) if (!known.has(name)) fail(`\`${name}\` is not something an app says here.`)

  const clientId = text('clientId') ?? fail('`clientId` is missing: what the id service knows it by.')
  if (!/^[a-z0-9][a-z0-9-]*$/.test(clientId)) fail('`clientId` should be lowercase letters, digits and “-”.')
  // Each language's, as idClient has it: the checks read the English one.
  const name = text('name', isRecord(said.name) ? said.name.en : said.name) ?? fail('`name` is missing: what people know it by.')

  const vendor = isRecord(said.vendor) ? said.vendor : fail('`vendor` is missing: who makes it, which its pages should not say.')
  const names = texts('vendor.names', vendor.names)
  if (names.length === 0) fail('`vendor.names` is empty: what its maker, and the product, are called.')
  const domains = texts('vendor.domains', vendor.domains).map((domain) => domain.toLowerCase())
  for (const domain of domains) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain)) fail(`\`vendor.domains\` has ${domain}, which should be like acme.app.`)
  }

  const memberPages = texts('memberPages', said.memberPages).map((page) => address('memberPages', page))
  if (memberPages.length === 0) {
    fail('`memberPages` is empty: name a page only someone signed in may see, so the checks can tell who is.')
  }
  const pages = texts('pages', said.pages).map((page) => address('pages', page))

  const signOut = /^(?:(GET|POST) )?(\/(?!\/)\S*)$/.exec(text('signOut') ?? '/auth/logout')
  if (!signOut) return fail('`signOut` should be a path, or like “GET /logout”. Without a method it is POST.')

  const prepare = text('prepare') && path.resolve(path.dirname(file), text('prepare')!)
  if (prepare && !existsSync(prepare)) fail(`\`prepare\` names ${prepare}, which is not there.`)

  const env = said.env === undefined ? {} : isRecord(said.env) ? said.env : fail('`env` should be an object.')
  for (const [variable, value] of Object.entries(env)) {
    if (typeof value !== 'string') return fail(`\`env.${variable}\` should be text.`)
    for (const [, placeholder] of value.matchAll(/\{(\w+)\}/g)) {
      if (!(placeholder in PLACEHOLDERS)) {
        fail(`\`env.${variable}\` has {${placeholder}}; it can be ${Object.keys(PLACEHOLDERS).map((key) => `{${key}}`).join(', ')}.`)
      }
    }
  }

  return {
    name,
    clientId,
    claims: text('claims'),
    vendor: { names, domains },
    pages: pages.length > 0 ? pages : ['/'],
    memberPages,
    signIn: address('signIn', text('signIn') ?? '/auth/login'),
    callback: address('callback', text('callback') ?? '/auth/callback'),
    jwks: address('jwks', text('jwks') ?? '/auth/jwks'),
    signOut: { method: (signOut[1] as 'GET' | 'POST' | undefined) ?? 'POST', path: signOut[2] },
    prepare,
    module: text('module') ?? (manifest ? text('name', parsed.name) : undefined),
    start: text('start'),
    env: env as Record<string, string>,
    directory: path.dirname(file),
  }
}

/**
 * Whether it is told which plan it is on. One that is not shows everyone the
 * same pages, so it may not name its maker on any.
 */
export const hasPlans = (candidate: Candidate): boolean =>
  [candidate.start ?? '', ...Object.values(candidate.env)].some((value) => value.includes('{plan}'))

/** `{url}/x` with what is known filled in; undefined when it needs something that is not. */
export const fill = (value: string, known: Partial<Record<Placeholder, string>>): string | undefined => {
  let complete = true
  const filled = value.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in PLACEHOLDERS)) return whole
    const given = known[name as Placeholder]
    if (given === undefined) complete = false
    return given ?? whole
  })
  return complete ? filled : undefined
}

/** Variables with what is known filled in, leaving out any that need something that is not. */
export const fillAll = (
  env: Record<string, string>,
  known: Partial<Record<Placeholder, string>>
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(env).flatMap(([name, value]) => {
      const filled = fill(value, known)
      return filled === undefined ? [] : [[name, filled]]
    })
  )
