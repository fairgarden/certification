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

/** A message in the id service's mock mailbox, as its API has it. */
interface Message {
  spec: { to: string; subject: string; text: string }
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
        const { items } = (await (await request.get(`${id.url}/api/v1alpha1/mockmessages`)).json()) as { items: Message[] }
        found = items.find(({ spec }) => spec.to === to && subject.test(spec.subject))
        return found !== undefined
      },
      { message: `an email to ${to}` }
    )
    .toBe(true)
  return {
    code: /\d{6}/.exec(found!.spec.subject)?.[0] ?? '',
    link: /https?:\/\/\S+/.exec(found!.spec.text)![0],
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

/** A new account's name, and how to address them. */
export const introduce = async (page: Page, name: string, gender = 'I prefer not to share'): Promise<void> => {
  await expect(page.getByRole('heading', { name: 'Welcome' })).toBeVisible()
  await page.getByLabel('Your Name').fill(name)
  await page.getByRole('radio', { name: gender, exact: true }).click()
  await page.getByRole('button', { name: 'Continue' }).click()
}

/** On the sign-in page of the id service, as someone it has never seen: as far as what they will share. */
export const signUp = async (page: Page, { email, name }: { email: string; name: string }): Promise<void> => {
  await giveEmail(page, email)
  await skipPasskey(page)
  await introduce(page, name)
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
  name: string
}

/** Someone with an account, signed in to the id service in this browser and to nothing else yet. */
export const newPerson = async (
  page: Page,
  label: string,
  { verified = true, name = 'Robin Gardener' }: { verified?: boolean; name?: string } = {}
): Promise<Person> => {
  const email = newEmail(label)
  await readsEnglish(page.context())
  await page.goto(`${id.url}/account`)
  await page.getByRole('link', { name: 'Sign In' }).click()
  await signUp(page, { email, name })
  await expect(page.getByLabel('Name', { exact: true })).toHaveValue(name)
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

/** Wait until the browser is back at a service, and done signing in there. */
export const arriveAt = async (page: Page, service: Service): Promise<void> => {
  const passing = [service.signIn, service.callback].map((path) => new URL(`${service.url}${path}`).pathname)
  await page.waitForURL((url) => isAt(url, service) && !passing.includes(url.pathname), { timeout: 20_000 })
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
  const { default: prepare } = (await import(pathToFileURL(app.prepare).href)) as {
    default: (given: { page: Page; url: string }) => Promise<void>
  }
  await prepare({ page, url: app.url })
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
