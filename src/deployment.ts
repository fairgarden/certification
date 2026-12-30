import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { findMonolith } from '@fairgarden/distribution'
import { fill, fillAll, type Candidate, type Placeholder } from './candidate.ts'

/**
 * A deployment of the distribution to run the tests against: production
 * builds, each service on a domain as it would have, with fresh databases and
 * email kept in a mock mailbox: the id service's own, or where a monolith mounts
 * the delivery service, that one's, which it all goes through as it would live.
 *
 * - `modular`: each app by itself. The id service at id.garden.localhost,
 *   members at members.garden.localhost, and so different origins on one site.
 * - `monolith`: every app in `apps/monolith`, at its mount on garden.localhost.
 *
 * A browser and the system both take any name under `.localhost` for this
 * machine, so no name has to be set up, and no service can have known its
 * domain beforehand: one with an address written into it fails here.
 *
 * Beside them, in either, is Harvest: a service of somebody else's, for what
 * takes three to see. See `reference/service.ts`.
 */

export type Mode = 'monolith' | 'modular'
export const MODES: Mode[] = ['modular', 'monolith']

/** What an app's customer pays for. Only on `basic` may it name its maker. */
export type Plan = 'full' | 'basic'

/** The site, and what the organization calls itself: no app can have this one written into it. */
export const DOMAIN = 'garden.localhost'
export const ORGANIZATION = 'Orchard Street Garden'

const PORTS = { monolith: 3200, id: 3210, members: 3220, harvest: 3230, candidate: 3240 }
const EMBEDDED = { id: 54510, s3: 54511, members: 54520, others: 54530 }

export interface Service {
  /** What people know it by, in English. */
  name: string
  clientId: string
  /** Where it is, any mount point and all, with no slash at the end. */
  url: string
  signIn: string
  callback: string
  /** Where it publishes its keys, which are all the id service knows it by. */
  jwks: string
}

/** Where the id service expects each, unless it is told otherwise. */
const USUAL = { signIn: '/auth/login', callback: '/auth/callback', jwks: '/auth/jwks' }

/** The app being certified, where it is running. */
export interface App extends Service, Omit<Candidate, 'env' | 'start' | 'directory' | 'module' | keyof Service> {
  plan: Plan
  /** What it was given to keep to itself. */
  secret: string
}

export interface Server {
  name: string
  command: string
  cwd: string
  env: Record<string, string>
  /** Answers once it is up; or its port, for one that may send whoever asks on to sign in, and not be able to. */
  ready: string | number
}

/** Everything the tests need to know, as JSON: they run in processes of their own. */
export interface Deployment {
  mode: Mode
  organization: string
  domain: string
  id: { url: string }
  /** The delivery service's mock mailbox, a page, where email goes through that. Otherwise it is in the id service's own. */
  mailbox?: string
  members: Service
  harvest: Service
  app?: App
  servers: Server[]
}

interface Module {
  name: string
  directory: string
  idClient: { clientId?: string; name?: string | Record<string, string>; claims?: string } | undefined
}

export interface Distribution {
  root: string
  modules: Map<string, Module>
  monolith: string | undefined
}

const ID = '@fairgarden/id'
const MEMBERS = '@fairgarden/members'
const DELIVERY = '@fairgarden/delivery'

/** The distribution around `from`: its apps, and the monolith, if it has one. */
export const readDistribution = async (from: string): Promise<Distribution> => {
  let root = path.resolve(from)
  // The topmost: a module has a workspace file too, for when it is cloned by itself.
  let found: string | undefined
  for (;;) {
    if (existsSync(path.join(root, 'pnpm-workspace.yaml')) && existsSync(path.join(root, 'apps'))) found = root
    const above = path.dirname(root)
    if (above === root) break
    root = above
  }
  if (!found) throw new Error(`${from} is not in a distribution: no folder above it has a pnpm-workspace.yaml and apps/.`)

  const monolith = await findMonolith(found, found)
  const modules = new Map<string, Module>()
  for (const entry of readdirSync(path.join(found, 'apps'))) {
    const directory = path.join(found, 'apps', entry)
    const manifest = path.join(directory, 'package.json')
    if (!existsSync(manifest) || directory === monolith) continue
    const { name, fairgarden } = JSON.parse(readFileSync(manifest, 'utf8'))
    if (typeof name === 'string') modules.set(name, { name, directory, idClient: fairgarden?.idClient })
  }
  for (const needed of [ID, MEMBERS]) {
    if (!modules.has(needed)) throw new Error(`${found}/apps has no ${needed}, which every check signs in with.`)
  }
  return { root: found, modules, monolith }
}

/**
 * What a developer's own shell and `.env.local` files may hold that no test
 * should reach: a real database, a real mail server, a real store. Or that
 * has the id service let nobody new in, as `FG_SETUP_KEY` does. Set to
 * nothing rather than left out, since a file fills in what is left out.
 */
const NOTHING_REAL = Object.fromEntries(
  [
    'DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'POSTGRES_URL',
    'FG_ID_DATABASE_URL',
    'FG_MEMBERS_DATABASE_URL',
    'FG_ID_SMTP_URL',
    'FG_ID_EMAIL_FROM',
    'RESEND_API_KEY',
    'RESEND_EMAIL_DOMAIN',
    'BLOB_READ_WRITE_TOKEN',
    'BLOB_STORE_ID',
    'FG_ID_S3_BUCKET',
    'FG_ID_JWKS',
    'FG_ID_COOKIE_SECRETS',
    'FG_ID_PASSKEY_RP_ID',
    'FG_ID_PASSKEY_ORIGINS',
    'FG_SETUP_KEY',
    'FG_PROCEDURE_GITHUB_APP_ID',
    'FG_DELIVERY_EMAIL_ADDRESS',
    'FG_DELIVERY_PREVIEW_EMAIL',
    'FG_DELIVERY_SMTP_URL',
    'FG_DELIVERY_SES_REGION',
    'FG_DELIVERY_SES_INBOUND_BUCKET',
    'FG_DELIVERY_INBOUND',
    'VERCEL',
    'VERCEL_ENV',
    'VERCEL_URL',
    'VERCEL_PROJECT_PRODUCTION_URL',
  ].map((name) => [name, ''])
)

/** This shell's environment, without its own answers to what is being set up here. */
export const cleanEnvironment = (source: NodeJS.ProcessEnv = process.env): Record<string, string> =>
  Object.fromEntries(
    Object.entries(source).filter(
      (entry): entry is [string, string] =>
        entry[1] !== undefined &&
        !(entry[0] in NOTHING_REAL) &&
        // FG_POLICY_* stays: which policy to run is a choice to make here.
        !/^FG_(?!POLICY_)/.test(entry[0]) &&
        entry[0] !== 'PORT'
    )
  )

const variable = (clientId: string, name: string) =>
  `FG_ID_SERVICE_${clientId.toUpperCase().replace(/-/g, '_')}_${name}`

/**
 * What every other app the monolith mounts is told, by the names our apps have
 * for it, since those run there as well: where it is, and a secret, data and
 * ports of its own, so that none of what it writes outlasts the run or is a
 * developer's. An app with other names for them just ignores these. The one
 * being certified has to say by itself what it needs, as it does on its own.
 */
const othersIn = (mounts: Record<string, string>, base: string, data: string, certified?: string): Record<string, string> =>
  Object.fromEntries(
    Object.keys(mounts)
      .filter((name) => name !== ID && name !== MEMBERS && name !== certified)
      .sort()
      .flatMap((name, index) => {
        const own = name.slice(name.lastIndexOf('/') + 1)
        const port = EMBEDDED.others + index * 10
        return Object.entries({
          URL: base,
          SECRET: `certification-${own}-secret-of-no-value`,
          DATABASE_URL: '',
          S3_BUCKET: '',
          DATA_DIR: path.join(data, own),
          EMBEDDED_DATABASE_PORT: String(port),
          EMBEDDED_S3_PORT: String(port + 1),
        }).map(([what, value]) => [`FG_${own.toUpperCase().replace(/-/g, '_')}_${what}`, value])
      })
  )

/** The variables that say where a service is, and who it is, to the id service: `FG_ID_SERVICE_<NAME>_*`. */
const enrolment = (service: Service, claims: string | undefined): Record<string, string> => {
  const called = (name: string) => variable(service.clientId, name)
  return {
    [called('URL')]: service.url,
    [called('ID')]: service.clientId,
    [called('NAME')]: service.name,
    ...(claims ? { [called('CLAIMS')]: claims } : {}),
    ...whereElse(service),
  }
}

/** The same for what it has somewhere unusual, which a monolith cannot work out about an app it mounts either. */
const whereElse = ({ clientId, url, callback, jwks }: Service): Record<string, string> => ({
  ...(callback === USUAL.callback ? {} : { [variable(clientId, 'REDIRECT_URIS')]: `${url}${callback}` }),
  ...(jwks === USUAL.jwks ? {} : { [variable(clientId, 'JWKS_URI')]: `${url}${jwks}` }),
})

const english = (name: string | Record<string, string> | undefined, otherwise: string): string =>
  typeof name === 'string' ? name : (name?.en ?? otherwise)

const quote = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`

/** `next start`, from the app's own copy of Next. */
const nextStart = (directory: string, port: number): string =>
  `${quote(path.join(directory, 'node_modules', '.bin', 'next'))} start -p ${port}`

export interface Build {
  /** What turbo builds. */
  packages: string[]
  env: Record<string, string>
}

export interface SetUp {
  distribution: Distribution
  mode: Mode
  candidate?: Candidate
}

const moduleOf = ({ distribution, candidate }: SetUp): Module | undefined => {
  if (!candidate?.module) return undefined
  const module = distribution.modules.get(candidate.module)
  if (!module) {
    throw new Error(
      `${candidate.module} is not in ${distribution.root}/apps. Add it with \`pnpm dist add-module\`, ` +
        'or describe it in a JSON file that says how to `start` it.'
    )
  }
  return module
}

const idUrl = (mode: Mode, mounts: Record<string, string>): string =>
  mode === 'modular' ? `http://id.${DOMAIN}:${PORTS.id}` : `http://${DOMAIN}:${PORTS.monolith}${mounts[ID] ?? ''}`

/** What a candidate's placeholders stand for, as far as it is known yet. */
const placeholders = (
  mode: Mode,
  candidate: Candidate,
  { mounts, plan, data }: { mounts?: Record<string, string>; plan?: Plan; data?: string }
): Partial<Record<Placeholder, string>> => {
  const mounted = mode === 'monolith' && candidate.module !== undefined
  const origin = mounted
    ? `http://${DOMAIN}:${PORTS.monolith}`
    : `http://${candidate.clientId}.${DOMAIN}:${PORTS.candidate}`
  const mount = mounted ? mounts?.[candidate.module!] : ''
  return {
    origin,
    ...(mount === undefined ? {} : { url: `${origin}${mount}` }),
    port: String(mounted ? PORTS.monolith : PORTS.candidate),
    ...(mode === 'modular' || mounts ? { issuer: idUrl(mode, mounts ?? {}) } : {}),
    clientId: candidate.clientId,
    secret: `certification-${candidate.clientId}-secret-of-no-value`,
    ...(data ? { data: path.join(data, candidate.clientId) } : {}),
    ...(plan ? { plan } : {}),
  }
}

/**
 * What to build first, and with what: the tenant, name and id service are in
 * the bundle. A candidate's variables go along as far as they are known, and
 * turbo passes on those its `env` lists.
 */
export const buildOf = (setUp: SetUp): Build => {
  const { distribution, mode, candidate } = setUp
  const module = moduleOf(setUp)
  const env = {
    ...(candidate ? fillAll(candidate.env, placeholders(mode, candidate, {})) : {}),
    ...NOTHING_REAL,
    FG_TENANT: DOMAIN,
    FG_ID_NAME: ORGANIZATION,
    ...(mode === 'modular' ? { FG_MEMBERS_ID_URL: idUrl(mode, {}) } : {}),
  }
  if (mode === 'modular') {
    return { packages: [...new Set([ID, MEMBERS, ...(module ? [module.name] : [])])], env }
  }
  if (!distribution.monolith) throw new Error(`${distribution.root} has no monolith; use \`--mode modular\`.`)
  return { packages: [JSON.parse(readFileSync(path.join(distribution.monolith, 'package.json'), 'utf8')).name], env }
}

/** Where the monolith that was built has each app. */
const readMounts = (monolith: string): Record<string, string> => {
  const built = path.join(monolith, '.next', 'required-server-files.json')
  const { config } = JSON.parse(readFileSync(built, 'utf8')) as { config: { env?: Record<string, string> } }
  return JSON.parse(config.env?.MONOLITH_MOUNTS ?? '{}')
}

/**
 * The deployment, once it is built: what to start, and where everything will
 * be. `data` is an empty folder for the databases.
 */
export const composeDeployment = (setUp: SetUp, { data, plan = 'full' }: { data: string; plan?: Plan }): Deployment => {
  const { distribution, mode, candidate } = setUp
  const { modules } = distribution
  const monolith = mode === 'monolith' ? distribution.monolith! : undefined
  const mounts = monolith ? readMounts(monolith) : {}
  const module = moduleOf(setUp)
  if (monolith && module && mounts[module.name] === undefined) {
    throw new Error(`${module.name} is not mounted in ${path.relative(distribution.root, monolith)}/next.config.ts.`)
  }

  const id = { url: idUrl(mode, mounts) }
  const base = `http://${DOMAIN}:${PORTS.monolith}`
  const delivery = monolith && mounts[DELIVERY] !== undefined ? `${base}${mounts[DELIVERY]}` : undefined

  const client = modules.get(MEMBERS)!.idClient
  const members: Service = {
    name: english(client?.name, 'Members'),
    clientId: client?.clientId ?? 'members',
    url: monolith ? `${base}${mounts[MEMBERS] ?? ''}` : `http://members.${DOMAIN}:${PORTS.members}`,
    ...USUAL,
  }
  const membersSecret = 'certification-members-secret-of-no-value'
  const harvest: Service = {
    name: 'Harvest',
    clientId: 'harvest',
    url: `http://harvest.${DOMAIN}:${PORTS.harvest}`,
    ...USUAL,
  }

  // Members is in every deployment: to certify it is to look at the one there.
  const isMembers = module?.name === MEMBERS
  let app: App | undefined
  if (candidate) {
    const known = placeholders(mode, candidate, { mounts, plan, data })
    const { name, clientId, signIn, callback, jwks, signOut, claims, vendor, pages, memberPages, prepare } = candidate
    app = {
      plan,
      claims,
      vendor,
      pages,
      memberPages,
      signOut,
      prepare,
      ...(isMembers
        ? { ...members, secret: membersSecret }
        : { name, clientId, secret: known.secret!, url: known.url!, signIn, callback, jwks }),
    }
  }
  const candidateEnv =
    candidate && !isMembers ? fillAll(candidate.env, placeholders(mode, candidate, { mounts, plan, data })) : {}

  // Where they are, for an app with a server of its own; a monolith works that out.
  const servicesOf = (here: boolean): Record<string, string> => ({
    ...enrolment(harvest, undefined),
    ...(here ? {} : enrolment(members, client?.claims)),
    ...(app && !isMembers ? (here && module ? whereElse(app) : enrolment(app, candidate!.claims)) : {}),
    // By way of Harvest, which notes what is asked and answered: see `reviews.ts`.
    ...(app?.claims ? { [variable(app.clientId, 'CLAIMS_ENDPOINT')]: `${harvest.url}/relay` } : {}),
  })
  const shared = { ...NOTHING_REAL, FG_TENANT: DOMAIN }
  const idEnv = {
    FG_ID_URL: monolith ? base : id.url,
    FG_ID_NAME: ORGANIZATION,
    // Beside the delivery service it hands that its codes, as it does live, and each has to prove itself to the other.
    ...(delivery ? { FG_DELIVERY_MOCK_EMAIL: 'true', FG_DELIVERY_EMAIL_ADDRESS: `{app}@${DOMAIN}` } : { FG_ID_MOCK_EMAIL: 'true' }),
    FG_ID_SECRET: 'certification-id-secret-of-no-value',
    FG_ID_DATA_DIR: path.join(data, 'id'),
    FG_ID_EMBEDDED_DATABASE_PORT: String(EMBEDDED.id),
    FG_ID_EMBEDDED_S3_PORT: String(EMBEDDED.s3),
    ...servicesOf(monolith !== undefined),
  }
  const membersEnv = {
    FG_MEMBERS_URL: monolith ? base : members.url,
    FG_MEMBERS_SECRET: membersSecret,
    FG_MEMBERS_DATA_DIR: path.join(data, 'members'),
    FG_MEMBERS_EMBEDDED_DATABASE_PORT: String(EMBEDDED.members),
  }

  const servers: Server[] = monolith
    ? [
        {
          name: 'monolith',
          command: nextStart(monolith, PORTS.monolith),
          cwd: monolith,
          env: { ...othersIn(mounts, base, data, module?.name), ...(module ? candidateEnv : {}), ...shared, ...idEnv, ...membersEnv },
          ready: `${id.url}/.well-known/openid-configuration`,
        },
      ]
    : [
        {
          name: 'id',
          command: nextStart(modules.get(ID)!.directory, PORTS.id),
          cwd: modules.get(ID)!.directory,
          env: { ...shared, ...idEnv },
          ready: `${id.url}/.well-known/openid-configuration`,
        },
        {
          name: 'members',
          command: nextStart(modules.get(MEMBERS)!.directory, PORTS.members),
          cwd: modules.get(MEMBERS)!.directory,
          env: {
            ...shared,
            ...membersEnv,
            FG_MEMBERS_ID_URL: id.url,
            FG_MEMBERS_CLIENT_ID: members.clientId,
          },
          ready: members.url,
        },
      ]

  servers.push({
    name: 'harvest',
    command: `${quote(process.execPath)} ${quote(path.join(import.meta.dirname, 'reference', 'service.js'))}`,
    cwd: distribution.root,
    env: {
      PORT: String(PORTS.harvest),
      URL: harvest.url,
      ID_URL: id.url,
      CLIENT_ID: harvest.clientId,
      NAME: harvest.name,
      // Lets a test ask for more, and see what it was given.
      INSPECT: '1',
      ...(app?.claims ? { RELAY_TO: `${app.url}/api/v1alpha1/claimsreviews` } : {}),
    },
    ready: `${harvest.url}/health`,
  })

  // One mounted in the monolith is running there already.
  if (app && candidate && !isMembers && !(monolith && module)) {
    const directory = module?.directory ?? candidate.directory
    if (!candidate.start && !existsSync(path.join(directory, 'node_modules', '.bin', 'next'))) {
      throw new Error(`${app.name} is not a Next.js app, so it has to say how to \`start\` it.`)
    }
    servers.push({
      name: app.clientId,
      command: candidate.start
        ? fill(candidate.start, placeholders(mode, candidate, { mounts, plan, data }))!
        : nextStart(directory, PORTS.candidate),
      cwd: directory,
      env: { ...NOTHING_REAL, FG_TENANT: DOMAIN, PORT: String(PORTS.candidate), ...candidateEnv },
      ready: PORTS.candidate,
    })
  }

  return { mode, organization: ORGANIZATION, domain: DOMAIN, id, ...(delivery ? { mailbox: `${delivery}/dev/mailbox` } : {}), members, harvest, ...(app ? { app } : {}), servers }
}

/** Every host in it, which this machine has to find itself at. */
export const hostsOf = ({ id, members, harvest, app }: Deployment): string[] => [
  ...new Set([id, members, harvest, ...(app ? [app] : [])].map(({ url }) => new URL(url).hostname)),
]
