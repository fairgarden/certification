import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { fill, fillAll, hasPlans, parseCandidate, readCandidate } from '../dist/candidate.js'

const FIXTURES = path.join(import.meta.dirname, 'fixtures')

const events = {
  name: 'Events',
  clientId: 'events',
  vendor: { names: ['Acme Events'], domains: ['Acme.app'] },
  memberPages: ['/tickets'],
}
const parse = (changes = {}) => parseCandidate({ ...events, ...changes }, '/apps/events/certification.json')

test('an app says what it has to, and the rest has defaults', () => {
  assert.deepEqual(parse(), {
    name: 'Events',
    clientId: 'events',
    claims: undefined,
    vendor: { names: ['Acme Events'], domains: ['acme.app'] },
    pages: ['/'],
    memberPages: ['/tickets'],
    signIn: '/auth/login',
    callback: '/auth/callback',
    jwks: '/auth/jwks',
    signOut: { method: 'POST', path: '/auth/logout' },
    prepare: undefined,
    module: undefined,
    start: undefined,
    env: {},
    directory: '/apps/events',
  })
})

test('a module says it in its package.json, beside how it signs in', () => {
  const manifest = {
    name: '@acme/events',
    fairgarden: {
      idClient: { clientId: 'events', name: { en: 'Events', es: 'Eventos' }, claims: 'tickets' },
      certification: { vendor: { names: ['Acme Events'] }, memberPages: ['/tickets'], signOut: 'GET /bye' },
    },
  }
  const { name, clientId, claims, module, signOut, directory } = parseCandidate(manifest, '/apps/events/package.json')
  assert.deepEqual(
    { name, clientId, claims, module, signOut, directory },
    {
      name: 'Events',
      clientId: 'events',
      claims: 'tickets',
      module: '@acme/events',
      signOut: { method: 'GET', path: '/bye' },
      directory: '/apps/events',
    }
  )
})

test('what is wrong with it is said by name, with the file', () => {
  for (const [changes, says] of [
    [{ clientId: undefined }, /certification\.json: `clientId` is missing/],
    [{ clientId: 'Events!' }, /`clientId` should be lowercase/],
    [{ vendor: undefined }, /`vendor` is missing/],
    [{ vendor: { names: [] } }, /`vendor\.names` is empty/],
    [{ vendor: { names: ['Acme'], domains: ['https://acme.app'] } }, /should be like acme\.app/],
    [{ memberPages: [] }, /`memberPages` is empty/],
    [{ pages: ['calendar'] }, /`pages` has calendar/],
    [{ pages: ['//elsewhere.example'] }, /should start with one “\/”/],
    [{ prepare: 'nowhere.js' }, /`prepare` names \/apps\/events\/nowhere\.js/],
    [{ signOut: 'DELETE /session' }, /`signOut` should be a path/],
    [{ env: { EVENTS_URL: '{uri}' } }, /\{uri\}; it can be \{url\}/],
    [{ env: { EVENTS_PORT: 3000 } }, /`env\.EVENTS_PORT` should be text/],
    [{ singIn: '/login' }, /`singIn` is not something/],
  ]) {
    assert.throws(() => parse(changes), says, JSON.stringify(changes))
  }
  assert.throws(
    () => parseCandidate({ name: '@acme/events' }, '/apps/events/package.json'),
    /has no `fairgarden\.certification`/
  )
  assert.throws(() => readCandidate('no/such/app'), /There is nothing at/)
})

test('only an app that is told its plan has two to check', () => {
  assert.equal(hasPlans(parse()), false)
  assert.equal(hasPlans(parse({ env: { EVENTS_PLAN: '{plan}' } })), true)
  assert.equal(hasPlans(parse({ start: 'events --plan {plan}' })), true)
})

test('placeholders are filled in, and what needs one not known yet is left out', () => {
  const known = { issuer: 'http://id.garden.localhost:3210', port: '3240' }
  assert.equal(fill('{issuer}/account:{port}', known), 'http://id.garden.localhost:3210/account:3240')
  assert.equal(fill('{url}/{port}', known), undefined)
  assert.equal(fill('{"json": true}', known), '{"json": true}')
  assert.deepEqual(fillAll({ ID: '{issuer}', URL: '{url}', MODE: 'live' }, known), {
    ID: 'http://id.garden.localhost:3210',
    MODE: 'live',
  })
})

test('the fixtures can be read', () => {
  assert.equal(readCandidate(path.join(FIXTURES, 'tools.json')).name, 'Tool Library')
  const members = readCandidate(path.join(FIXTURES, 'members.json'))
  assert.equal(members.module, '@fairgarden/members')
  assert.equal(members.prepare, path.join(FIXTURES, 'members.prepare.js'))
})
