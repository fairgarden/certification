import { pathToFileURL } from 'node:url'
import { expect, type APIRequestContext, type BrowserContext, type Locator, type Page } from '@playwright/test'
import type { App, Service } from './deployment.ts'
import { deployment } from './running.ts'

/**
 * Someone with a browser, and what they do at the id service on the way into
 * another. It is the real one, so this goes by what its pages say, in
 * English. A change to its words is made here, and nowhere else.
 */

const { id, domain } = deployment

interface Message {
  to: string
  subject: string
  text: string
}

const LETTERS: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'" }
/** What a piece of a page says. */
const wordsOf = (html = ''): string => html.replace(/<[^>]*>/g, '').replace(/&(#x27|\w+);/g, (whole, name: string) => LETTERS[name] ?? whole)

/**
 * The last emails sent, the newest first. The id service's mock mailbox has an
 * API. The delivery service's is a page and nothing else, so that is read as it
 * is written: a section for each, with its subject, whom it is from and to, and
 * its plain text.
 */
const mailbox = async (request: APIRequestContext): Promise<Message[]> => {
  if (!deployment.mailbox) {
    const { items } = (await (await request.get(`${id.url}/api/v1alpha1/mockmessages`)).json()) as { items: { spec: Message }[] }
    return items.map(({ spec }) => spec)
  }
  const page = await (await request.get(deployment.mailbox)).text()
  return page
    .split('<section')
    .slice(1)
    .map((section) => {
      const [, subject, line, text] = /<h2[^>]*>(.*?)<\/h2><p[^>]*>(.*?)<\/p>.*?<pre[^>]*>(.*?)<\/pre>/s.exec(section) ?? []
      return { to: wordsOf(line).split(' ').at(-1) ?? '', subject: wordsOf(subject), text: wordsOf(text) }
    })
}

let count = 0
/** An address nobody else in the run has, so that no two tests share a person. */
export const newEmail = (label: string): string =>
  `${label}-${Date.now().toString(36)}-${process.pid}-${(count += 1)}@example.com`

/** Whether an address is this service's, rather than another's on the same origin. */
export const isAt = (address: string | URL, service: { url: string }): boolean => {
  const { origin, pathname } = new URL(address)
  const own = new URL(service.url)
  const mount = own.pathname.replace(/\/$/, '')
  return origin === own.origin && (pathname === mount || pathname.startsWith(`${mount}/`) || mount === '')
}

/** Have this browser read English on the whole site already, so that it is not asked which language to go on in. */
export const readsEnglish = (context: BrowserContext): Promise<void> =>
  context.addCookies([{ name: 'locale', value: 'en', domain: `.${domain}`, path: '/', sameSite: 'Lax' }])

/** The newest email to someone, once it is there: a code to sign in with, or the link to verify their address. */
export const emailTo = async (request: APIRequestContext, to: string, kind: 'code' | 'verify') => {
  const subject = kind === 'code' ? /\d{6}/ : /^Verify/
  let found: Message | undefined
  await expect
    .poll(
      async () => {
        found = (await mailbox(request)).find((message) => message.to === to && subject.test(message.subject))
        return found !== undefined
      },
      { message: `an email to ${to}` }
    )
    .toBe(true)
  return {
    code: /\d{6}/.exec(found!.subject)?.[0] ?? '',
    link: /https?:\/\/\S+/.exec(found!.text)![0],
  }
}

/** What opens from the person in an app's bar. */
export const openAccount = async (page: Page): Promise<Locator> => {
  await page.getByRole('button', { name: 'Account', exact: true }).click()
  const account = page.getByRole('dialog', { name: 'Account' })
  await expect(account).toBeVisible()
  return account
}

export const giveEmail = async (page: Page, email: string): Promise<void> => {
  await page.getByLabel('Email Address').fill(email)
  await page.getByRole('button', { name: 'Continue' }).click()
}

export const skipPasskey = async (page: Page): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Sign in faster next time' })).toBeVisible()
  await page.getByRole('button', { name: 'Not Now' }).click()
}

/** A new account's legal name, the one they go by where that is another, and how to address them. */
export const introduce = async (page: Page, name: string, { preferredName, gender = 'I prefer not to share' }: { preferredName?: string; gender?: string } = {}): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
  await page.getByLabel('Legal Name').fill(name)
  if (preferredName) await page.getByLabel('Preferred Name').fill(preferredName)
  await page.getByRole('radio', { name: gender, exact: true }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
}

/** The way in on a service's own page, where it shows one. */
const wayIn = (page: Page): Locator => page.getByRole('link', { name: 'Sign In', exact: true }).first()

/**
 * Open a page of a service as somebody who isn't signed in there, and go on to
 * the id service. Some have a page of their own first, with a link; others send
 * everybody straight on.
 */
export const goToSignIn = async (page: Page, url: string): Promise<void> => {
  const isThere = (address: URL) => isAt(address, id) && address.pathname.includes('/interaction/')
  await page.goto(url)
  const there = page.waitForURL(isThere).then(() => 'there' as const)
  // Waited for again below, if it is not the first to happen.
  there.catch(() => {})
  const link = wayIn(page)
    .waitFor()
    .then(() => 'link' as const)
  link.catch(() => {})
  if ((await Promise.race([there, link])) === 'there') return
  await wayIn(page).click()
  await page.waitForURL(isThere)
}

/**
 * What a service comes to for somebody who isn't signed in there: its own page
 * with a way in, or the id service asking who they are.
 */
export const asksWhoItIs = (page: Page, { name }: { name: string }): Locator =>
  wayIn(page).or(page.getByRole('heading', { name: `Sign in to ${name}`, exact: true })).first()

/** The way in on the page a service has for a sign-in that went wrong, or that ended somewhere else. */
export const asksAgain = (page: Page): Locator => wayIn(page).or(page.getByRole('link', { name: 'Try Again', exact: true })).first()

/** On the sign-in page of the id service, as someone it has never seen: as far as what they will share. */
export const signUp = async (page: Page, { email, name, preferredName }: { email: string; name: string; preferredName?: string }): Promise<void> => {
  await giveEmail(page, email)
  await skipPasskey(page)
  await introduce(page, name, { preferredName })
}

/** On the sign-in page, as someone with an account and no passkey. */
export const signInByEmail = async (page: Page, email: string): Promise<void> => {
  await giveEmail(page, email)
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await page.getByLabel('Code').fill((await emailTo(page.request, email, 'code')).code)
  await page.getByRole('button', { name: 'Continue' }).click()
  await skipPasskey(page)
}

/** Open the link asking to verify an address, in the browser signed in to its account. */
export const verifyEmail = async (page: Page, email: string): Promise<void> => {
  await page.goto((await emailTo(page.request, email, 'verify')).link)
  await expect(page.getByRole('heading', { name: 'Your email address is verified' })).toBeVisible()
}

export interface Person {
  email: string
  /** Their legal name, which is what a service is told where they prefer no other. */
  name: string
}

/** Someone with an account, signed in to the id service in this browser and to nothing else yet. */
export const newPerson = async (
  page: Page,
  label: string,
  { verified = true, name = 'Robin Gardener', preferredName }: { verified?: boolean; name?: string; preferredName?: string } = {}
): Promise<Person> => {
  const email = newEmail(label)
  await readsEnglish(page.context())
  await goToSignIn(page, `${id.url}/account`)
  await signUp(page, { email, name, preferredName })
  // The page before has a field of that name as well.
  await expect(page).toHaveURL(`${id.url}/account`)
  await expect(page.getByLabel('Legal Name')).toHaveValue(name)
  if (verified) await verifyEmail(page, email)
  return { email, name }
}

/** The id service asking what to share with a service. */
export const consentFor = (page: Page, { name }: { name: string }) =>
  page.getByRole('heading', { name: `Share with ${name}?`, exact: true })

/** One of the things it asks about, by the start of what it is called. */
export const scope = (page: Page, title: string) => page.getByRole('checkbox', { name: new RegExp(`^${title}`) })

export type Share = 'everything' | 'as offered' | 'nothing'

/**
 * Answer what to share, and go on. `nothing` is only the account ID, which is
 * always shared; `everything` includes what is sensitive.
 */
export const answerConsent = async (page: Page, share: Share): Promise<void> => {
  if (share !== 'as offered') {
    for (const box of await page.getByRole('checkbox').all()) {
      if (await box.isEnabled()) await box.setChecked(share === 'everything')
    }
  }
  await page.getByRole('button', { name: 'Allow' }).click()
}

/** Join members, for whoever may at once: signed in there, on its first page. */
export const join = async (page: Page): Promise<void> => {
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('link', { name: 'See Your Status' })).toBeVisible()
  await expect(page.getByRole('main').getByText('Active', { exact: true })).toBeVisible()
}

/**
 * Load a service's page until it has something it was only just told of by the
 * id service: nobody signs in again for it. Id tells of it at once, and once
 * more after 2 s. What is still left is sent with somebody's request 15 s
 * later at most, so waiting for that long would pass where the first never is.
 */
export const soonShows = async (page: Page, url: string, shown: Locator): Promise<void> => {
  await expect(async () => {
    await page.goto(url)
    await expect(shown).toBeVisible({ timeout: 1_000 })
  }).toPass({ timeout: 8_000 })
}

/** Wait until the browser is back at a service, and done signing in there. */
export const arriveAt = async (page: Page, service: Service): Promise<void> => {
  const passing = [service.signIn, service.callback].map((path) => new URL(`${service.url}${path}`).pathname)
  await page.waitForURL((url) => isAt(url, service) && !passing.includes(url.pathname), { timeout: 20_000 })
}

/**
 * Wait until signing out is done, which a service asked the id service for: back
 * at the service, or at the id service's own page, which says so. A service that
 * sends everybody straight on to sign in asks to be left there, or they would be
 * in again before they knew that they were out.
 */
export const arriveSignedOut = async (page: Page, service: Service): Promise<void> => {
  const isAsked = (url: URL) => isAt(url, id) && url.pathname.includes('/interaction/')
  await page.waitForURL((url) => isAt(url, service) || isAsked(url) || (isAt(url, id) && url.pathname.endsWith('/signed-out')), {
    timeout: 20_000,
  })
  // A page may go on by itself once it has loaded.
  await page.waitForTimeout(1_000)
  expect(
    isAsked(new URL(page.url())),
    'signing out leaves them signed out, and not at the id service asking who they are: an app that sends everybody there asks for no `post_logout_redirect_uri`'
  ).toBe(false)
}

/** Sign in to a service as someone the id service knows in this browser, sharing as told if it has not asked before. */
export const enter = async (
  page: Page,
  service: Service,
  { share = 'as offered', query = '' }: { share?: Share; query?: string } = {}
): Promise<void> => {
  await page.goto(`${service.url}${service.signIn}${query}`)
  const back = arriveAt(page, service).then(() => 'back' as const)
  // Waited for again below, if it is not the first to happen.
  back.catch(() => {})
  const asked = consentFor(page, service)
    .waitFor()
    .then(() => 'asked' as const)
  asked.catch(() => {})
  if ((await Promise.race([back, asked])) === 'back') return
  await answerConsent(page, share)
  await arriveAt(page, service)
}

/** Sign in to the app being certified, and past anything it asks of someone new, so that all of it is open to them. */
export const settleIn = async (page: Page, app: App): Promise<void> => {
  await enter(page, app)
  if (!app.prepare) return
  type Prepare = (given: { page: Page; url: string }) => Promise<void>
  const { default: prepare } = (await import(pathToFileURL(app.prepare).href)) as { default: Prepare | { default: Prepare } }
  // One in it, where no package.json beside the file says that it is a module.
  await (typeof prepare === 'function' ? prepare : prepare.default)({ page, url: app.url })
}

/** What Harvest was given. */
export interface Given {
  claims: Record<string, unknown>
  idToken: string
  accessToken: string
  /** As the id service answers now, not as it did when they signed in. */
  userinfo: { status: number; claims: Record<string, unknown> | null }
}

/** What Harvest knows about whoever is signed in there. */
export const givenToHarvest = async (page: Page): Promise<Given> => {
  const answer = await page.request.get(`${deployment.harvest.url}/inspect`)
  expect(answer.status(), 'someone is signed in to Harvest').toBe(200)
  return (await answer.json()) as Given
}

/** How to ask Harvest for more than it usually does. */
export const asking = (scopes: string, prompt?: 'consent'): string =>
  `?${new URLSearchParams({ scope: scopes, ...(prompt ? { prompt } : {}) })}`
