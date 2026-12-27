import { expect, test } from '@playwright/test'
import { arriveAt, enter, isAt, join, newPerson, openAccount, readsEnglish, signInByEmail, soonShows } from '../../people.ts'
import { deployment } from '../../running.ts'

/** One account behind every service: found from each of them, and changed for all. */

const { id, members, harvest, organization, domain } = deployment

test('the services someone uses are listed in their account, and a click away', async ({ page }) => {
  await newPerson(page, 'lists')
  await enter(page, members)
  await enter(page, harvest)

  await page.goto(members.url)
  await (await openAccount(page)).getByRole('link', { name: 'Your services' }).click()
  await expect(page.getByRole('heading', { name: 'Your services' })).toBeVisible()
  expect(isAt(page.url(), id)).toBe(true)

  const listed = page.getByRole('main')
  for (const { name, url } of [members, harvest]) {
    await expect(listed.getByRole('link', { name, exact: true })).toHaveAttribute('href', url)
  }
  // Still signed in there.
  await listed.getByRole('link', { name: members.name, exact: true }).click()
  await arriveAt(page, members)
  await expect(page.getByRole('heading', { name: 'Become a member' })).toBeVisible()
})

test('a name somebody prefers is the one members goes by, in place of their legal one', async ({ page }) => {
  await newPerson(page, 'renamed', { name: 'Robin Before' })
  await enter(page, members)
  await join(page)
  await expect(page.getByRole('heading', { name: 'Robin Before' })).toBeVisible()

  await (await openAccount(page)).getByRole('link', { name: 'Your account' }).click()
  await page.getByLabel('Preferred Name').fill('Robin A.')
  await page.getByRole('button', { name: 'Save Details' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Saved.')).toBeVisible()

  await soonShows(page, members.url, page.getByRole('heading', { name: 'Robin A.' }))
  await expect(page.getByText('Robin Before')).toHaveCount(0)
})

test('signing out of members offers to sign out of everything, and does', async ({ page, context }) => {
  await newPerson(page, 'leaves')
  await enter(page, members)
  await (await openAccount(page)).getByRole('button', { name: 'Sign Out' }).click()

  await expect(page.getByRole('heading', { name: 'Sign out?' })).toBeVisible()
  await expect(page.getByText('Members asked to sign you out.', { exact: false })).toBeVisible()
  await page.getByRole('button', { name: 'Sign Out' }).click()
  await arriveAt(page, members)
  await expect(page.getByRole('link', { name: 'Sign In' })).toBeVisible()

  // Nobody is signed in at the id service either, for any service.
  await page.goto(`${harvest.url}${harvest.signIn}`)
  await expect(page.getByRole('heading', { name: 'Sign in to Harvest' })).toBeVisible()
  expect((await context.cookies()).some(({ name }) => name === 'gender')).toBe(false)
})

test('a language and theme picked in one app are the other’s too', async ({ page, context }) => {
  await context.addCookies([{ name: 'locale', value: 'en', domain: `.${domain}`, path: '/' }])
  // Anyone may read the policy, so nobody has to be signed in.
  await page.goto(`${id.url}/policy`)
  await (await openAccount(page)).getByRole('button', { name: 'Dark' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')

  await page.goto(members.url)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await page.getByRole('combobox', { name: 'Language' }).click()
  await page.getByRole('option', { name: 'Français' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')

  await page.goto(`${id.url}/policy`)
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr')
})

test('signing out everywhere ends what they have open at members, on each of their devices', async ({ page, browser }) => {
  const { email } = await newPerson(page, 'everywhere')
  await enter(page, members)
  await join(page)
  const context = await browser.newContext()
  await readsEnglish(context)
  const device = await context.newPage()
  await device.goto(members.url)
  await device.getByRole('link', { name: 'Sign In' }).click()
  await signInByEmail(device, email)
  await expect(device.getByRole('link', { name: 'See Your Status' })).toBeVisible()

  await device.goto(`${id.url}/account/passkeys`)
  await device.getByRole('main').getByRole('button', { name: 'Sign Out Everywhere' }).click()
  await device.getByRole('alertdialog').getByRole('button', { name: 'Sign Out Everywhere' }).click()
  await expect(device).toHaveURL(/\/signed-out\/everywhere$/)
  for (const one of [page, device]) await soonShows(one, members.url, one.getByRole('link', { name: 'Sign In' }))
  await context.close()
})

test('every app goes by the one name, with the logo the id service keeps', async ({ page, context }) => {
  await context.addCookies([{ name: 'locale', value: 'en', domain: `.${domain}`, path: '/' }])
  for (const [service, name] of [
    [id, `${organization} Account`],
    [members, `${organization} ${members.name}`],
  ] as const) {
    await page.goto(service.url)
    await expect(page).toHaveTitle(name)
    const logo = page.getByRole('link', { name: `${name} home` }).locator('img')
    await expect.poll(() => logo.evaluate((image: HTMLImageElement) => image.naturalWidth), name).toBeGreaterThan(0)
  }
})

test('each service shows the rules it goes by, and none of the other’s', async ({ page }) => {
  const { spec } = await (await page.request.get(`${id.url}/api/v1alpha1/policies/current`)).json()
  test.skip(spec.engine !== 'bundle', 'each service is running its built-in rules')

  const rules = page.getByRole('main').getByRole('heading', { level: 2 })
  await page.goto(`${id.url}/policy`)
  await expect(page.getByRole('heading', { level: 1, name: 'Privacy policy' })).toBeVisible()
  await expect(rules.first()).toBeVisible()
  const theirs = await rules.allTextContents()

  await newPerson(page, 'policy')
  await enter(page, members)
  await page.getByRole('link', { name: 'Read the terms of membership' }).first().click()
  await expect(page.getByRole('heading', { level: 1, name: 'Terms of membership' })).toBeVisible()
  expect(isAt(page.url(), members)).toBe(true)
  expect((await rules.allTextContents()).filter((title) => theirs.includes(title))).toEqual([])
})

test('no app is sent another’s session', async ({ page, context }) => {
  await newPerson(page, 'sessions')
  await enter(page, members)
  // What a browser would send each, scripts’ own cookies aside: those are the site’s, and shared.
  const sent = async (url: string) => (await context.cookies(`${url}/`)).filter(({ httpOnly }) => httpOnly).map(({ name }) => name)
  const [toId, toMembers] = [await sent(id.url), await sent(members.url)]
  expect(toId.length, 'the id service has a session').toBeGreaterThan(0)
  expect(toMembers.length, 'members has a session').toBeGreaterThan(0)
  expect(toId.filter((name) => toMembers.includes(name))).toEqual([])
})
