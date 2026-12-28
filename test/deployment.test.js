import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { parseCandidate } from '../dist/candidate.js'
import { buildOf, cleanEnvironment, composeDeployment, readDistribution } from '../dist/deployment.js'

/** A distribution with nothing in it but what is read: no test here starts anything. */
const root = mkdtempSync(path.join(tmpdir(), 'fg-certification-test-'))
after(() => rmSync(root, { recursive: true, force: true }))

const put = (file, contents) => {
  const full = path.join(root, file)
  mkdirSync(path.dirname(full), { recursive: true })
  writeFileSync(full, typeof contents === 'string' ? contents : JSON.stringify(contents))
}
const mounts = { '@fairgarden/id': '/id', '@fairgarden/members': '/members', '@acme/events': '/events' }

put('pnpm-workspace.yaml', 'packages: ["apps/*"]\n')
put('apps/id/package.json', { name: '@fairgarden/id' })
put('apps/members/package.json', {
  name: '@fairgarden/members',
  fairgarden: { idClient: { clientId: 'members', name: { en: 'Members', es: 'Miembros' }, claims: 'membership' } },
})
put('apps/events/package.json', { name: '@acme/events', fairgarden: { idClient: { clientId: 'events' } } })
put('apps/events/node_modules/.bin/next', '')
put('apps/monolith/package.json', { name: '@acme/monolith' })
put(
  'apps/monolith/next.config.ts',
  "import { withMonolith } from '@fairgarden/monolith'\nexport default withMonolith({}, { id: '@fairgarden/id' })\n"
)
put('apps/monolith/.next/required-server-files.json', { config: { env: { MONOLITH_MOUNTS: JSON.stringify(mounts) } } })
// As a module cloned into it has, for when it is by itself.
put('packages/certification/pnpm-workspace.yaml', '')

const distribution = await readDistribution(path.join(root, 'packages', 'certification'))

const candidate = (changes = {}) =>
  parseCandidate(
    {
      name: 'Events',
      clientId: 'events',
      claims: 'tickets',
      vendor: { names: ['Acme'] },
      memberPages: ['/tickets'],
      env: { EVENTS_URL: '{url}', EVENTS_ORIGIN: '{origin}', EVENTS_ID_URL: '{issuer}', EVENTS_PLAN: '{plan}' },
      ...changes,
    },
    path.join(root, 'apps/events/certification.json')
  )
const compose = (mode, app, plan) => composeDeployment({ distribution, mode, candidate: app }, { data: '/data', plan })

test('the distribution is the one around, not the module’s own workspace', () => {
  assert.equal(distribution.root, root)
  assert.deepEqual([...distribution.modules.keys()].sort(), ['@acme/events', '@fairgarden/id', '@fairgarden/members'])
  assert.equal(distribution.monolith, path.join(root, 'apps', 'monolith'))
})

test('modular: each app has a domain of its own, and is told where the others are', () => {
  const { id, members, servers } = compose('modular')
  assert.equal(id.url, 'http://id.garden.localhost:3210')
  assert.equal(members.url, 'http://members.garden.localhost:3220')
  assert.deepEqual(servers.map(({ name }) => name), ['id', 'members', 'harvest'])

  const [idServer, membersServer] = servers
  assert.equal(idServer.env.FG_ID_SERVICE_MEMBERS_URL, members.url)
  assert.equal(idServer.env.FG_ID_SERVICE_MEMBERS_CLAIMS, 'membership')
  assert.equal(membersServer.env.FG_MEMBERS_ID_URL, id.url)
  // Each has a secret to encrypt its keys with, and they share none.
  assert.notEqual(membersServer.env.FG_MEMBERS_SECRET, idServer.env.FG_ID_SECRET)
  assert.deepEqual(Object.keys(idServer.env).filter((name) => /^FG_ID_SERVICE_.*SECRET/.test(name)), [])
})

test('monolith: one server, told only what it cannot work out', () => {
  const { id, members, servers } = compose('monolith')
  assert.equal(id.url, 'http://garden.localhost:3200/id')
  assert.equal(members.url, 'http://garden.localhost:3200/members')
  assert.deepEqual(servers.map(({ name }) => name), ['monolith', 'harvest'])
  const { env } = servers[0]
  assert.equal(env.FG_ID_URL, 'http://garden.localhost:3200')
  assert.ok(env.FG_ID_SECRET && env.FG_MEMBERS_SECRET)
  // As `pnpm dist env setup` leaves a monolith: it enrols what it mounts by itself.
  assert.equal(env.FG_MEMBERS_ID_URL, undefined)
  assert.deepEqual(Object.keys(env).filter((name) => name.startsWith('FG_ID_SERVICE_MEMBERS')), [])
})

test('email goes through the delivery service where a monolith mounts it, and is read there', () => {
  const alone = compose('monolith')
  assert.equal(alone.mailbox, undefined)
  assert.equal(alone.servers[0].env.FG_ID_MOCK_EMAIL, 'true')

  const built = path.join(root, 'apps/monolith/.next/required-server-files.json')
  const before = readFileSync(built, 'utf8')
  writeFileSync(built, JSON.stringify({ config: { env: { MONOLITH_MOUNTS: JSON.stringify({ ...mounts, '@fairgarden/delivery': '/delivery' }) } } }))
  try {
    const { mailbox, servers } = compose('monolith')
    const { env } = servers[0]
    assert.equal(mailbox, 'http://garden.localhost:3200/delivery/dev/mailbox')
    // The id service would keep its codes to itself.
    assert.equal(env.FG_ID_MOCK_EMAIL, undefined)
    assert.equal(env.FG_DELIVERY_MOCK_EMAIL, 'true')
    assert.equal(env.FG_DELIVERY_EMAIL_ADDRESS, '{app}@garden.localhost')
    assert.equal(env.RESEND_API_KEY, '')
    // Each by itself, there is none beside the id service.
    assert.equal(compose('modular').mailbox, undefined)
    assert.equal(compose('modular').servers[0].env.FG_ID_MOCK_EMAIL, 'true')
  } finally {
    writeFileSync(built, before)
  }
})

test('every other app of a monolith is told where it is, and has data of its own', () => {
  const { env } = compose('monolith').servers[0]
  assert.equal(env.FG_EVENTS_URL, 'http://garden.localhost:3200')
  assert.equal(env.FG_EVENTS_DATA_DIR, path.join('/data', 'events'))
  assert.ok(env.FG_EVENTS_SECRET)
  assert.equal(env.FG_EVENTS_DATABASE_URL, '')
  const ports = Object.entries(env).filter(([name]) => name.endsWith('_PORT')).map(([, port]) => port)
  assert.equal(new Set(ports).size, ports.length)
  // One being certified says so itself, or is seen not to.
  assert.equal(compose('monolith', candidate({ module: '@acme/events' })).servers[0].env.FG_EVENTS_URL, undefined)
  assert.equal(compose('modular').servers[0].env.FG_EVENTS_URL, undefined)
})

test('an app with a server of its own is enrolled, and started, in either', () => {
  for (const mode of ['modular', 'monolith']) {
    const { app, servers, id, harvest } = compose(mode, candidate({ start: 'events --port {port}' }), 'basic')
    assert.equal(app.url, 'http://events.garden.localhost:3240', mode)
    const started = servers.at(-1)
    assert.equal(started.command, 'events --port 3240')
    assert.deepEqual(
      [started.env.EVENTS_URL, started.env.EVENTS_ID_URL, started.env.EVENTS_PLAN],
      [app.url, id.url, 'basic']
    )
    const { env } = servers[0]
    assert.equal(env.FG_ID_SERVICE_EVENTS_URL, app.url)
    // Its claims reviews go by way of Harvest, which passes them on.
    assert.equal(env.FG_ID_SERVICE_EVENTS_CLAIMS_ENDPOINT, `${harvest.url}/relay`)
    assert.equal(servers.find(({ name }) => name === 'harvest').env.RELAY_TO, `${app.url}/api/v1alpha1/claimsreviews`)
  }
})

test('the id service is told of what an app has somewhere unusual, and of nothing else', () => {
  const unusual = { callback: '/oidc/done', jwks: '/keys.json' }
  for (const [mode, changes] of [
    ['modular', { start: 'events' }],
    ['monolith', { start: 'events' }],
    ['modular', { module: '@acme/events' }],
    ['monolith', { module: '@acme/events' }],
  ]) {
    const named = (app) => [app.servers[0].env.FG_ID_SERVICE_EVENTS_REDIRECT_URIS, app.servers[0].env.FG_ID_SERVICE_EVENTS_JWKS_URI]
    assert.deepEqual(named(compose(mode, candidate(changes))), [undefined, undefined])
    const moved = compose(mode, candidate({ ...changes, ...unusual }))
    assert.deepEqual(named(moved), [`${moved.app.url}/oidc/done`, `${moved.app.url}/keys.json`], mode)
  }
})

test('a module is where the monolith mounts it, or on its own', () => {
  const module = candidate({ module: '@acme/events' })
  const mounted = compose('monolith', module)
  assert.equal(mounted.app.url, 'http://garden.localhost:3200/events')
  assert.deepEqual(mounted.servers.map(({ name }) => name), ['monolith', 'harvest'])
  assert.equal(mounted.servers[0].env.EVENTS_URL, 'http://garden.localhost:3200/events')
  assert.equal(mounted.servers[0].env.EVENTS_ORIGIN, 'http://garden.localhost:3200')

  const alone = compose('modular', module)
  assert.equal(alone.app.url, 'http://events.garden.localhost:3240')
  assert.match(alone.servers.at(-1).command, /next' start -p 3240$/)

  assert.throws(() => compose('modular', candidate({ module: '@acme/other' })), /pnpm dist add-module/)
  assert.throws(() => compose('modular', candidate({ start: undefined, module: undefined, env: {} }) && {
    ...candidate(),
    directory: root,
  }), /has to say how to `start` it/)
})

test('members, certified, is the one that is there already', () => {
  const { app, members, servers } = compose('modular', candidate({ module: '@fairgarden/members', clientId: 'members' }))
  assert.equal(app.url, members.url)
  assert.equal(servers.length, 3)
})

test('what to build follows the mode, with as much of the environment as is known', () => {
  const module = candidate({ module: '@acme/events' })
  const modular = buildOf({ distribution, mode: 'modular', candidate: module })
  assert.deepEqual(modular.packages, ['@fairgarden/id', '@fairgarden/members', '@acme/events'])
  assert.equal(modular.env.FG_MEMBERS_ID_URL, 'http://id.garden.localhost:3210')
  assert.equal(modular.env.EVENTS_URL, 'http://events.garden.localhost:3240')
  assert.equal(modular.env.EVENTS_PLAN, undefined)

  const monolith = buildOf({ distribution, mode: 'monolith', candidate: module })
  assert.deepEqual(monolith.packages, ['@acme/monolith'])
  // Where it is mounted is known once it is built.
  assert.equal(monolith.env.EVENTS_URL, undefined)
  assert.equal(monolith.env.FG_TENANT, 'garden.localhost')
})

test('nothing real is reached, whatever the shell or an env file has', () => {
  const clean = cleanEnvironment({
    PATH: '/bin',
    DATABASE_URL: 'postgres://production',
    RESEND_API_KEY: 'real',
    FG_ID_URL: 'https://example.org',
    FG_POLICY_BUNDLE: 'none',
    PORT: '3000',
  })
  assert.deepEqual(clean, { PATH: '/bin', FG_POLICY_BUNDLE: 'none' })
  for (const mode of ['modular', 'monolith']) {
    for (const { name, env } of compose(mode).servers.filter(({ name }) => name !== 'harvest')) {
      // Empty rather than absent: an .env.local fills in what is absent.
      for (const variable of ['DATABASE_URL', 'POSTGRES_URL', 'FG_ID_SMTP_URL', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) {
        assert.equal(env[variable], '', `${variable} for ${name}`)
      }
    }
  }
})
