import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarize, toMarkdown, toText } from '../dist/report.js'
import { REQUIREMENTS } from '../dist/requirements.js'

const app = { name: 'Events', clientId: 'events' }
const now = new Date('2026-12-13T12:00:00Z')
const all = (mode) =>
  REQUIREMENTS.map(({ id }) => ({ requirement: id, title: `checks ${id}`, mode, plan: 'full', outcome: 'passed' }))

test('an app passes when every requirement does, in every mode', () => {
  const report = summarize(app, ['modular', 'monolith'], [...all('modular'), ...all('monolith')], now)
  assert.equal(report.passed, true)
  assert.match(toText(report), /someone still has to review it/)
  const written = toMarkdown(report)
  assert.match(written, /on 2026-12-13, on its own and in a monolith/)
  assert.match(written, /- \[ \] Every dependency/)
})

test('a requirement with nothing checked is not met', () => {
  const some = all('modular').filter(({ requirement }) => requirement !== 'mobile')
  const report = summarize(app, ['modular'], some, now)
  assert.equal(report.passed, false)
  assert.equal(report.requirements.find(({ id }) => id === 'mobile').outcome, 'incomplete')
  assert.match(toText(report), /… Mobile web view, not checked in full/)
  // Nor one checked in only one of the two modes asked for.
  assert.equal(summarize(app, ['modular', 'monolith'], all('modular'), now).passed, false)
})

test('a check that did not run leaves its requirement open, and one with nothing to check does not', () => {
  const extra = { requirement: 'security', title: 'answers for its claims', mode: 'modular', plan: 'full' }
  const outcomeOf = (outcome) =>
    summarize(app, ['modular'], [...all('modular'), { ...extra, outcome, note: 'it supplies no claims' }], now).requirements.find(
      ({ id }) => id === 'security'
    ).outcome
  assert.equal(outcomeOf('not-run'), 'incomplete')
  assert.equal(outcomeOf('not-applicable'), 'passed')
  assert.equal(outcomeOf('failed'), 'failed')
})

test('what failed is named, with what was wrong and where', () => {
  const failed = {
    requirement: 'white-label',
    title: 'names its maker nowhere',
    mode: 'monolith',
    plan: 'basic',
    outcome: 'failed',
    note: 'It names its maker:\n- text “Welcome to Acme”, on http://example.org/',
  }
  const report = summarize(app, ['monolith'], [...all('monolith'), failed], now)
  assert.match(toText(report), /✗ White-label\n {6}names its maker nowhere \(monolith, Basic plan\)\n {8}It names its maker:\n {8}- text/)
  assert.match(toMarkdown(report), /\*\*It is not ready to be certified\.\*\*/)
})
