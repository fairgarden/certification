import { expect, test } from '@playwright/test'
import {
  answerConsent,
  arriveAt,
  asksAgain,
  consentFor,
  enter,
  givenToHarvest,
  goToSignIn,
  isAt,
  join,
  newEmail,
  newPerson,
  readsEnglish,
  signInByEmail,
  signUp,
  soonShows,
  verifyEmail,
} from '../../people.ts'
import { deployment } from '../../running.ts'

/** Getting into one service by way of another, which is where the most modules meet. */

const { id, members, harvest, organization } = deployment

test('each service asks the id service ahead of the browser, and is known there', async ({ page }) => {
  await readsEnglish(page.context())
  const discovery = await (await page.request.get(`${id.url}/.well-known/openid-configuration`)).json()
  expect(discovery.issuer).toBe(id.url)

  for (const service of [members, harvest]) {
    const sent = await page.request.get(`${service.url}${service.signIn}`, { maxRedirects: 0 })
    const request = new URL(sent.headers().location)
    expect(`${request.origin}${request.pathname}`, service.name).toBe(discovery.authorization_endpoint)
    // All the browser carries: who is asking, and a reference to what for.
    expect(Object.fromEntries(request.searchParams), service.name).toEqual({
      client_id: service.clientId,
      request_uri: expect.stringMatching(/^urn:ietf:params:oauth:request_uri:/),
    })
    await page.goto(`${service.url}${service.signIn}`)
    await expect(page.getByRole('heading', { name: `Sign in to ${service.name}` })).toBeVisible()
  }
})

test('each service is known by keys that nobody else has', async ({ request }) => {
  const { jwks_uri: own } = await (await request.get(`${id.url}/.well-known/openid-configuration`)).json()
  const seen = new Map<string, string>()
  for (const [name, at] of [
    ['the id service', own],
    ...[members, harvest].map((service) => [service.name, `${service.url}${service.jwks}`]),
  ]) {
    // Members makes its first when somebody first signs in.
    if (name === members.name) await request.get(`${members.url}${members.signIn}`, { maxRedirects: 0 })
    const { keys } = (await (await request.get(at)).json()) as { keys: Array<Record<string, string>> }
    expect(keys.length, name).toBeGreaterThan(0)
    for (const key of keys) {
      expect(key, `the private half of one of ${name}’s`).not.toHaveProperty('d')
      expect(seen.get(key.x), `${name} has a key of its own`).toBeUndefined()
      seen.set(key.x, name)
    }
  }
})

test('someone new goes from members to an account and back, in the language they picked', async ({ page }) => {
  await goToSignIn(page, members.url)
  await page.locator('li[lang="es"]').getByRole('button').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')

  // The rest in Spanish, so by what each control is.
  await page.getByRole('textbox').fill(newEmail('nueva'))
  await page.locator('button[type=submit]').click()
  await expect(page.getByRole('textbox')).toHaveCount(0)
  // No passkey for now, which is the last of what they can do.
  await page.getByRole('main').getByRole('button').last().click()
  // Their legal name, then the one they go by.
  await page.getByRole('textbox').first().fill('Ada Jardinera')
  await page.getByRole('textbox').nth(1).fill('Ada J.')
  await page.getByRole('radio').nth(1).click()
  await page.locator('button[type=submit]').click()
  await expect(page.getByRole('checkbox').first()).toBeVisible()
  await page.getByRole('main').getByRole('button').first().click()

  // Members was told nothing but who they are, and goes on in Spanish.
  await arriveAt(page, members)
  await expect(page).toHaveURL(`${members.url}/es`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.getByText('Ada J.', { exact: false })).toBeVisible()
  await expect(page.getByText('Jardinera', { exact: false })).toHaveCount(0)
})

test('someone signs in once, and other services only ask what to share', async ({ page }) => {
  const { name } = await newPerson(page, 'once')
  for (const service of [members, harvest]) {
    await page.goto(`${service.url}${service.signIn}`)
    await expect(consentFor(page, service)).toBeVisible()
    await answerConsent(page, 'as offered')
    await arriveAt(page, service)
  }
  const given = await givenToHarvest(page)
  expect(given.claims).toMatchObject({ name, email_verified: true })

  // And not even that the second time.
  await page.goto(`${harvest.url}${harvest.signIn}`)
  await expect(page).toHaveURL(`${harvest.url}/`)
})

test('an address verified at the id service is what lets someone join members', async ({ page }) => {
  const { email } = await newPerson(page, 'joining', { verified: false })
  await enter(page, members)
  await expect(page.getByText('Verify your email address: open the link we sent you.', { exact: false })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Join' })).toHaveCount(0)

  await verifyEmail(page, email)
  await soonShows(page, members.url, page.getByRole('button', { name: 'Join' }))
  await join(page)
})

test('someone sent to sign in comes back to the page they asked for', async ({ page, browser }) => {
  const { email } = await newPerson(page, 'deep')
  await enter(page, members)
  await join(page)

  // On another device: signed in to nothing, and with a link to one page.
  const context = await browser.newContext()
  await readsEnglish(context)
  const device = await context.newPage()
  await device.goto(`${members.url}/referrals`)
  await expect(device.getByRole('heading', { name: 'Sign in to Members' })).toBeVisible()
  await signInByEmail(device, email)
  await expect(device).toHaveURL(`${members.url}/referrals`)
  await expect(device.getByRole('heading', { name: 'Refer someone' })).toBeVisible()
  await context.close()
})

test('someone who changes their mind at the id service is told so by the service they came from', async ({ page }) => {
  await readsEnglish(page.context())
  await goToSignIn(page, members.url)
  await signUp(page, { email: newEmail('mind'), name: 'Robin Gardener' })
  await expect(consentFor(page, members)).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await arriveAt(page, members)
  await expect(page.getByText('You cancelled signing in.')).toBeVisible()
  // Its own page, with a way to try again: it does not send them straight back.
  await expect(asksAgain(page)).toBeVisible()
  expect(isAt(page.url(), members)).toBe(true)
  // The one page every kind of service has for somebody who isn't signed in there: under the organization's name too.
  const name = `${organization} ${members.name}`
  await expect(page).toHaveTitle(name)
  const logo = page.getByRole('link', { name: `${name} home` }).locator('img')
  await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
})
