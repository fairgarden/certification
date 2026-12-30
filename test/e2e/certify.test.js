import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

/**
 * The checks, checked: the reference service passes them all as it is, and
 * with something wrong for each to find, each finds it. A check that nothing
 * can fail would certify anything.
 *
 * The checks need a distribution to run in: the one around this folder, or for
 * a clone of this repository by itself, the one FG_DISTRIBUTION names.
 */

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const DISTRIBUTION = process.env.FG_DISTRIBUTION ?? ROOT
const FIXTURES = path.join(import.meta.dirname, '..', 'fixtures')
const scratch = mkdtempSync(path.join(tmpdir(), 'fg-certification-test-'))
after(() => rmSync(scratch, { recursive: true, force: true }))

const tools = JSON.parse(readFileSync(path.join(FIXTURES, 'tools.json'), 'utf8'))

/** Certify what a file describes, and read the report. */
const certify = (file, { mode = 'modular', rest = [] } = {}) => {
  const out = path.join(scratch, 'report')
  // Anything built is built by the first of these; turbo has it after that.
  const build = process.env.CERTIFY_NO_BUILD ? ['--no-build'] : []
  const args = [path.join(ROOT, 'dist', 'cli.js'), 'app', file, '--mode', mode, '--out', out, ...build]
  const run = spawnSync(process.execPath, [...args, ...(rest.length ? ['--', ...rest] : [])], {
    cwd: DISTRIBUTION,
    encoding: 'utf8',
    // Nested in one test runner, another would report to it.
    env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  })
  let report
  try {
    report = JSON.parse(readFileSync(path.join(out, 'report.json'), 'utf8'))
  } catch {
    assert.fail(`There is no report. It said:\n${run.stdout}\n${run.stderr}`)
  }
  const checks = report.requirements.flatMap((requirement) => requirement.checks)
  return { code: run.status, report, checks, output: run.stdout }
}

/** The reference service, with something of its own in its environment. */
const having = (name, env) => {
  const file = path.join(scratch, `${name}.json`)
  const service = path.join(ROOT, 'dist', 'reference', 'service.js')
  writeFileSync(file, JSON.stringify({ ...tools, start: `node ${service}`, env: { ...tools.env, ...env } }))
  return file
}

/** What an app shows to someone who isn't signed in: pages with a way in, or nothing, as it sends them straight on. */
const WAYS_IN = {
  'has a page to sign in from': {},
  // Asking again at once is what one of these may do with an answer it refuses.
  'sends everybody straight to the id service': { STRAIGHT_ON: '1', BEGINS_AGAIN: '1' },
}

/** Which check finds each flaw, and what it says. */
const FINDS = {
  'needs-everything': ['lets in someone who shares nothing but their account ID', /where it puts someone it knows nothing about|waitForURL/],
  'needs-verified-email': ['lets in someone who has not verified their email address', /where it puts someone with no address it can use|waitForURL/],
  'fails-on-cancel': ['copes with someone who changes their mind at the id service', /where it puts someone who cancelled|waitForURL/],
  'keeps-session': ['signs people out, there and at the id service', /nobody is signed in any more/],
  'drops-claims-reviews': ['answers the id service for the claims it keeps', /what it answered a signed ClaimsReview/],
  'password-page': ['asks for a password on no page', /\/login, signed out/],
  'other-provider': ['offers no other account to sign in with', /accounts\.google\.com/],
  'fixed-domain': ['serves its pages at the domain it is given, and says they are there', /says it is at https:\/\/tools\.acme-sheds\.example/],
  'sign-in-elsewhere': ['signs people in without taking them anywhere but the id service', /http:\/\/tools\.localhost/],
  'wide-page': ['fits a phone, and can be zoomed', /\/about is \d+px wider than the screen/],
  'no-viewport': ['fits a phone, and can be zoomed', /3240\/ has no viewport/],
  'tiny-controls': ['has controls a finger can hit', /“Home” is/],
  'sign-in-popup': ['signs people in inside a web view, which has no other window', /another window to sign in/],
  'own-name': ['goes by the organization’s name', /does not say Orchard Street Garden/],
  'vendor-in-text': ['names its maker nowhere', /text “Welcome to Acme Sheds\.”/],
  'large-attribution': ['names its maker nowhere but in a small line in the footer', /is 32px, over 14px/],
  framed: ['tells the browser what may be done with its pages', /can be framed/],
  'readable-session': ['keeps its session where no script, and no other site, can use it', /HttpOnly/],
  'token-in-page': ['gives the browser no token and no secret', /a token in/],
  'ignores-issuer': ['takes no answer that does not say it is from the id service', /one from another issuer/],
  'accepts-no-issuer': ['takes no answer that does not say it is from the id service', /one with no issuer/],
  'open-member-page': ['keeps its members’ pages for someone signed in', /\/history opens for someone signed out/],
  'unbound-callback': ['finishes no sign-in but one this browser began', /another browser began/],
  'open-redirect': ['sends nobody on to another site', /https:\/\/elsewhere\.example/],
  'reflects-input': ['runs nothing that came in its address', /runs on/],
  'exposed-files': ['shows no files or workings of its own', /\/\.env/],
  'shares-with-any-origin': ['lets no other site read what it says', /from https:\/\/elsewhere\.example/],
  'trusts-any-review': ['answers for its claims to the id service alone', /with no token, it answered 200/],
}
/**
 * And what only an app can have that sends everybody straight on, or has a page
 * that works to say what went wrong: found by a check that finds something else
 * above, and so tried apart from it.
 */
const FINDS_TOO = {
  'turns-away-nameless': ['lets in someone who shares nothing but their account ID', /it knows they are signed in/],
  'goes-on-after-cancel': ['copes with someone who changes their mind at the id service', /it leaves someone who cancelled there/],
  'comes-back-signed-out': ['signs people out, there and at the id service', /post_logout_redirect_uri/],
  'password-after-cancel': ['asks for a password on no page', /3240\/(\?error=cancelled)?, signed out/],
  'reflects-when-out': ['runs nothing that came in its address', /runs on/],
  // Its only way in is on the page for who turned back, and with `fails-on-cancel` there is none.
  'sign-in-popup': FINDS['sign-in-popup'],
}
/** These leave nobody signed in, so every other check would fail as well: each is tried alone. */
const ALONE = {
  'private-keys': ['publishes only the public half of its keys', /the private part of [\w-]+, “d”/],
  // Sent on to sign in from every page, they go round and round.
  'loses-sign-in': ['signs people in through the id service', /\/shelf opens for them|ERR_TOO_MANY_REDIRECTS/],
  'never-signs-in': ['signs people in through the id service', /\/shelf opens for them/],
  'no-par': ['asks the id service ahead of the browser, as FAPI 2.0 has it', /a reference to a request pushed ahead/],
}

for (const [way, env] of Object.entries(WAYS_IN)) {
  const name = env.STRAIGHT_ON ? 'straight' : 'usual'

  test(`a service that does everything right passes, on both plans, where it ${way}`, () => {
    const { code, report, checks, output } = certify(having(name, env))
    const failed = checks.filter(({ outcome }) => outcome !== 'passed')
    assert.deepEqual(failed, [], output)
    assert.equal(report.passed, true)
    assert.equal(code, 0)
    assert.deepEqual(new Set(checks.map(({ plan }) => plan)), new Set(['full', 'basic']))
    // Each looked at all there is, also at what someone signed out is shown.
    assert.deepEqual(checks.filter(({ note }) => note), [])
    // Passing is not being certified: somebody still has to look.
    assert.ok(report.review.length > 0)
  })

  test(`each check finds what it is for, where it ${way}`, () => {
    const { code, checks } = certify(having(`${name}-flawed`, { ...env, FLAWS: Object.keys(FINDS).join() }))
    const failed = new Map(checks.filter(({ outcome }) => outcome === 'failed').map(({ title, note }) => [title, note]))
    assert.equal(code, 1)
    for (const [flaw, [title, says]] of Object.entries(FINDS)) {
      if (env.STRAIGHT_ON && flaw in FINDS_TOO) continue
      assert.ok(failed.has(title), `${flaw} got past “${title}”`)
      assert.match(failed.get(title), says, flaw)
    }
    // And says nothing of what is not wrong.
    const passed = new Set(checks.filter(({ outcome }) => outcome === 'passed').map(({ title }) => title))
    for (const [title] of Object.values(ALONE)) assert.ok(passed.has(title), `“${title}” failed for something else’s reason`)
    // So there is no check here that nothing has been seen to fail.
    const known = new Set([...Object.values(FINDS), ...Object.values(ALONE)].map(([title]) => title))
    assert.deepEqual([...new Set(checks.map(({ title }) => title))].filter((title) => !known.has(title)), [])
  })
}

/** Where an app may say what went wrong, beside what else it has open to someone signed out. */
const SAYS_SO = {
  'on a page of its own, with another open to them': { STRAIGHT_ON: '1', OPEN_ABOUT: '1' },
  'once, on the page they came from': { SAYS_ONCE: '1' },
}

for (const [where, env] of Object.entries(SAYS_SO)) {
  test(`what an app shows to someone who turned back is looked at, where it says so ${where}`, () => {
    // Coming back once signed out is only wrong where they would be sent on again.
    const finds = Object.entries(FINDS_TOO).filter(([flaw]) => env.STRAIGHT_ON || flaw !== 'comes-back-signed-out')
    const file = having(env.STRAIGHT_ON ? 'straight-flawed-too' : 'usual-flawed-too', { ...env, FLAWS: finds.map(([flaw]) => flaw).join() })
    const { code, checks } = certify(file, { rest: ['--grep', finds.map(([, [title]]) => title).join('|')] })
    assert.equal(code, 1)
    for (const [flaw, [title, says]] of finds) {
      const [check] = checks.filter((one) => one.title === title && one.plan === 'full')
      assert.equal(check.outcome, 'failed', `${flaw} got past “${title}”`)
      assert.match(check.note, says, flaw)
    }
  })
}

/**
 * What an app may well do, that a check has to see past: it passes with nothing
 * wrong, and what is wrong is found all the same. Flaws are tried apart where
 * with one of them there, a check finds another whatever it does.
 */
const SEES_PAST = {
  'finishes a sign-in by a script': [{ STRAIGHT_ON: '1', BY_SCRIPT: '1' }, ['ignores-issuer', 'accepts-no-issuer', 'unbound-callback']],
  'shows somebody around once': [{ SHOWS_AROUND: '1' }, ['ignores-issuer', 'unbound-callback', 'keeps-session', 'open-member-page'], ['readable-session']],
  'knows a browser by a cookie of the whole site': [{ KNOWS_BY_SITE: '1' }, ['ignores-issuer', 'accepts-no-issuer']],
}

for (const [does, [env, ...groups]] of Object.entries(SEES_PAST)) {
  const finds = groups.flat().map((flaw) => [flaw, ...FINDS[flaw]])
  const rest = ['--grep', [...new Set(finds.map(([, title]) => title))].join('|')]
  const name = Object.keys(env).at(-1).toLowerCase()

  test(`an app that ${does} passes, and with something wrong it is found`, () => {
    const right = certify(having(name, env), { rest })
    assert.deepEqual(right.checks.filter(({ outcome }) => outcome === 'failed'), [], right.output)
    for (const flaws of groups) {
      const { code, checks } = certify(having(`${name}-flawed`, { ...env, FLAWS: flaws.join() }), { rest })
      assert.equal(code, 1)
      for (const [flaw, title, says] of finds.filter(([one]) => flaws.includes(one))) {
        const [check] = checks.filter((one) => one.title === title && one.plan === 'full')
        assert.equal(check.outcome, 'failed', `${flaw} got past “${title}”`)
        assert.match(check.note, says, flaw)
      }
    }
  })
}

for (const [flaw, [title, says]] of Object.entries(ALONE)) {
  test(`“${title}” finds ${flaw}`, () => {
    // The harder way for each to be seen: a page of its own for them would do for one that signs nobody in.
    const { code, report, checks } = certify(having(flaw, { STRAIGHT_ON: '1', FLAWS: flaw }), { rest: ['--grep', title] })
    const [check] = checks.filter(({ plan }) => plan === 'full')
    assert.equal(code, 1)
    assert.equal(check.outcome, 'failed')
    assert.match(check.note, says)
    assert.equal(report.passed, false)
  })
}
