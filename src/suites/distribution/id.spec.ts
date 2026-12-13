import { expect, test, type Browser, type Page } from '@playwright/test'
import {
  asksForPassword,
  filesShown,
  fitProblems,
  isSniffed,
  keptForScripts,
  LIKELY_WAYS_IN,
  missingHeaders,
  otherAccounts,
  PHONE,
  readableElsewhere,
  scriptsRun,
  sentElsewhere,
  TOKEN,
  tracesShown,
  untitledFor,
  watchDocuments,
  watchTitle,
} from '../../checks.ts'
import { eachPage, eachPageEitherWay, expectNone, mentions, pageAt, smallTargets, type Begin, type Site } from '../../pages.ts'
import {
  arriveAt,
  consentFor,
  emailTo,
  giveEmail,
  introduce,
  newEmail,
  newPerson,
  readsEnglish,
  skipPasskey,
} from '../../people.ts'
import { deployment } from '../../running.ts'

/**
 * The id service, held to what it asks of everyone else. It cannot be
 * certified as an app is, being what they sign in with, and everybody on the
 * way into one sees its pages: so the same checks are made of it here.
 */

const { id, harvest, organization } = deployment

const site: Site = {
  url: id.url,
  // Not all are linked to: each is where somebody is sent.
  pages: ['/', '/policy', '/login', '/sign-out', '/signed-out', '/verify-email', '/error'],
  memberPages: ['/account', '/account/passkeys', '/account/appearance', '/account/sharing', '/account/decisions'],
  signIn: '/auth/signin',
  callback: '/auth/callback',
  signOut: { method: 'GET', path: '/oidc/session/end' },
}
const everyPage = [...site.pages, ...site.memberPages].map((path) => pageAt(site, path))

/** Who makes it, which on an organization's own site nobody needs to know. */
const MAKER = { names: ['FairGarden', 'Fair Garden'], domains: ['fairgarden.dev', 'fairgarden.org'] }

const STEPS = [
  'which language',
  'who is signing in',
  'a passkey',
  'their name',
  'what to share',
  'verified',
  'the code from the email',
  'signing out',
  'signed out',
] as const

/**
 * Go through signing up, in and out, as somebody on the way into Harvest, and
 * `look` at each step. They are nowhere else: each is only there while someone
 * is at it. `begin` is for the other device they come back on.
 */
const eachStep = async (
  page: Page,
  browser: Browser,
  look: (page: Page, step: (typeof STEPS)[number]) => Promise<void>,
  begin?: Begin
) => {
  const seen: string[] = []
  const at = async (opened: Page, step: (typeof STEPS)[number]) => {
    seen.push(step)
    await look(opened, step)
  }
  const signIn = `${harvest.url}${harvest.signIn}`
  const email = newEmail('steps')

  await page.goto(signIn)
  const english = page.locator('li[lang="en"]').getByRole('button')
  await expect(english).toBeVisible()
  await at(page, 'which language')
  await english.click()
  await expect(page.getByLabel('Email Address')).toBeVisible()
  await at(page, 'who is signing in')
  await giveEmail(page, email)
  await expect(page.getByRole('heading', { name: 'Sign in faster next time' })).toBeVisible()
  await at(page, 'a passkey')
  await skipPasskey(page)
  // With everything it may ask: “Other” goes on to ask for pronouns.
  await page.getByRole('radio', { name: 'Other', exact: true }).click()
  await expect(page.getByRole('combobox', { name: /^Your Pronouns/ })).toBeVisible()
  await at(page, 'their name')
  await introduce(page, 'Robin Gardener')
  await expect(consentFor(page, harvest)).toBeVisible()
  await at(page, 'what to share')
  await page.getByRole('button', { name: 'Allow' }).click()
  await arriveAt(page, harvest)
  await page.goto((await emailTo(page.request, email, 'verify')).link)
  await expect(page.getByRole('heading', { name: 'Your email address is verified' })).toBeVisible()
  await at(page, 'verified')

  // Back on another device, with an account and no passkey on it.
  const context = await browser.newContext()
  await readsEnglish(context)
  const device = await context.newPage()
  await begin?.(device)
  await device.goto(signIn)
  await giveEmail(device, email)
  await expect(device.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await at(device, 'the code from the email')
  await context.close()

  await page.goto(harvest.url)
  await page.getByRole('button', { name: 'Sign Out' }).click()
  await expect(page.getByRole('heading', { name: 'Sign out?' })).toBeVisible()
  await at(page, 'signing out')
  await page.getByRole('button', { name: 'Sign Out' }).click()
  await arriveAt(page, harvest)
  await page.goto(`${id.url}/signed-out`)
  await expect(page.getByRole('heading', { name: 'You are signed out' })).toBeVisible()
  await at(page, 'signed out')
  expect(seen, 'the steps looked at').toEqual([...STEPS])
}

test('the id service asks nobody for a password, at any step or on any page', async ({ page, browser }) => {
  test.slow()
  const asking = new Set<string>()
  const offered = new Set<string>()
  const look = async (opened: Page, where: string) => {
    if (await asksForPassword(opened)) asking.add(where)
    for (const lead of await otherAccounts(opened)) offered.add(`${lead}, at ${where}`)
  }
  await eachStep(page, browser, look)
  await newPerson(page, 'id-password')
  await eachPageEitherWay(page, browser, site, (opened, { url }) => look(opened, url), { extra: LIKELY_WAYS_IN })
  expectNone(asking, 'It asks for a password at')
  expectNone(offered, 'It offers another account to sign in with')
})

test.describe('on a phone', () => {
  test.use(PHONE)

  test('the id service fits, at every step and on every page', async ({ page, browser }) => {
    test.slow()
    const problems = new Set<string>()
    const look = async (opened: Page, where: string) => {
      for (const problem of await fitProblems(opened)) problems.add(`${where} ${problem}`)
      for (const target of await smallTargets(opened)) problems.add(`${where}: ${target}`)
    }
    await eachStep(page, browser, look)
    await newPerson(page, 'id-phone')
    await eachPageEitherWay(page, browser, site, (opened, { url }) => look(opened, url))
    expectNone(problems, 'It does not fit a phone, or has controls smaller than 24 by 24 with another beside them')
  })
})

test('the id service goes by the organization’s name, and never by its maker’s', async ({ page, browser }) => {
  test.slow()
  const problems = new Set<string>()
  await watchTitle(page)
  const look = async (opened: Page, where: string) => {
    // Waited for, as a page in another language takes a frame to have its own.
    const titled = expect.poll(() => opened.title(), { timeout: 3_000 }).toContain(organization)
    await titled.catch(() => problems.add(`the title at ${where} does not say ${organization}`))
    const untitled = await untitledFor(opened)
    if (untitled) problems.add(`the tab has no title for ${untitled} ms on the way to ${where}`)
    for (const { kind, text } of await mentions(opened, MAKER)) problems.add(`${kind} “${text}”, at ${where}`)
  }
  await eachStep(page, browser, look, watchTitle)
  await newPerson(page, 'id-name')
  await eachPageEitherWay(
    page,
    browser,
    site,
    async (opened, { url }) => {
      // It shows whose rules these are and the rules themselves, in which both
      // the organization and the services have the names they have.
      if (!new URL(url).pathname.endsWith('/policy')) await look(opened, url)
    },
    { begin: watchTitle }
  )
  expectNone(problems, 'It is not white-label')
})

test('the id service tells the browser what may be done with its answers', async ({ page, browser }) => {
  test.slow()
  const missing = new Set<string>()
  const seen = new Set<string>()
  // Whatever they come to on the way, and not only what has an address to open:
  // nothing matters more to keep out of a frame than being asked what to share.
  const begin = (opened: Page) =>
    watchDocuments(opened, id, (response) => {
      const { pathname } = new URL(response.url())
      const where = pathname.replace(/(\/interaction\/)[^/]+/, '$1…')
      seen.add(where)
      for (const problem of missingHeaders(response)) missing.add(`${where} ${problem}`)
    })
  begin(page)
  await eachStep(page, browser, async () => {}, begin)
  await newPerson(page, 'id-headers')
  await eachPageEitherWay(page, browser, site, async () => {}, { begin })
  const mount = new URL(id.url).pathname.replace(/\/$/, '')
  for (const where of ['/interaction/…', ...site.memberPages]) expect([...seen], 'the pages looked at').toContain(`${mount}${where}`)
  const { jwks_uri: jwks } = await (await page.request.get(`${id.url}/.well-known/openid-configuration`)).json()
  // A service's page may frame these, to renew a sign-in. What they are is still not to be guessed.
  for (const url of [`${id.url}/.well-known/openid-configuration`, jwks, `${id.url}/api/v1alpha1`]) {
    if (isSniffed(await page.request.get(url))) missing.add(`${url} has no X-Content-Type-Options: nosniff`)
  }
  expectNone(missing, 'It leaves out what keeps its answers safe')
})

test('the id service keeps a session, and every token, from scripts', async ({ page, context, browser }) => {
  test.slow()
  await newPerson(page, 'id-session')
  const account = `${id.url}/api/v1alpha1/accounts/me`
  expect((await page.request.get(account)).status(), 'their account, to them').toBe(200)

  const readable = await browser.newContext()
  await readable.addCookies((await context.cookies()).filter(({ httpOnly }) => !httpOnly))
  expect((await readable.request.get(account)).status(), 'to a script with the cookies it can read').toBe(401)
  await readable.close()

  const found = new Set<string>()
  const look = async (opened: Page, where: string) => {
    if (TOKEN.test(await keptForScripts(opened))) found.add(`a token where scripts can read it, at ${where}`)
    if (TOKEN.test(await opened.content())) found.add(`a token in the page, at ${where}`)
    if (TOKEN.test(opened.url())) found.add(`a token in the address, at ${where}`)
  }
  await eachPage(page, site, ({ url }) => look(page, url), { memberPages: true })
  // As somebody new, who is nobody to the id service yet.
  const another = await browser.newContext()
  await eachStep(await another.newPage(), browser, look)
  await another.close()
  expectNone(found, 'The browser is given')
})

test('no address made from the id service’s runs a script, or leads off to another site', async ({ page }) => {
  // Every page, several times over.
  test.slow()
  await newPerson(page, 'id-addresses')
  // A sign-in they are in the middle of, which is one page at every step.
  await page.goto(`${harvest.url}${harvest.signIn}`)
  await expect(consentFor(page, harvest)).toBeVisible()
  const { origin, pathname } = new URL(page.url())
  const addresses = [...everyPage, `${origin}${pathname}`]
  expectNone(await scriptsRun(page, [...addresses, pageAt(site, site.callback)]), 'A script in its address runs on')
  expectNone(
    await sentElsewhere(page, [...addresses, pageAt(site, site.signIn), pageAt(site, site.signOut.path)]),
    'An address can be made that has it send people to'
  )
})

test('the id service shows no files or workings of its own, nor anyone’s account to another site', async ({ page }) => {
  const { request } = page
  await newPerson(page, 'id-shows')
  const junk = { data: '{', headers: { 'content-type': 'application/json' } }
  const traces = await tracesShown([
    ['a page that is not there', request.get(`${id.url}/not-a-page`)],
    ['an address that is not one', request.get(`${id.url}/%E0%A4%A`)],
    ['a callback with no sign-in', request.get(`${id.url}${site.callback}?code[]=1&state=%00`)],
    ['a sign-in nobody began', request.get(`${id.url}/interaction/not-one`)],
    ['a sign-in by no service', request.get(`${id.url}/oidc/auth?client_id[]=1`)],
    ['a form that is not one', request.post(`${id.url}/api/v1alpha1/passkeychallenges`, junk)],
  ])
  expectNone([...(await filesShown(request, id.url)), ...traces], 'It shows')
  const answers = ['accounts/me', 'grants', 'passkeys', 'policydecisions', 'sessions/current'].map((path) => `${id.url}/api/v1alpha1/${path}`)
  expectNone(await readableElsewhere(request, [...everyPage, ...answers]), 'Another site can read, as whoever is signed in')
})
