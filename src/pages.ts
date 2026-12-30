import { expect, test, type Browser, type Page, type Request, type Response } from '@playwright/test'
import { ATTRIBUTION } from './requirements.ts'
import type { App } from './deployment.ts'
import { PARTIAL } from './handover.ts'
import { consentFor, isAt, newEmail, readsEnglish, signUp } from './people.ts'
import { deployment } from './running.ts'

/** Looking at an app nobody here has seen before: where its pages are, and what is on them. */

/** Enough to find a forgotten page, and few enough to finish. The report says when there were more. */
export const MOST_PAGES = 40

/**
 * A service with pages to look at: an app, or the id service. The id service has
 * no name here, as it asks nobody what to share with itself.
 */
export type Site = Pick<App, 'url' | 'pages' | 'memberPages' | 'signIn' | 'callback' | 'signOut'> & { name?: string }

/** Where one of its pages is, as a browser writes it. */
export const pageAt = (app: Site, path: string): string => new URL(`${app.url}${path === '/' ? '' : path}`).href

/** That nothing was found, or else a list of it, in the words the report gives to whoever made the app. */
export const expectNone = (found: Iterable<string>, what: string): void => {
  const list = [...new Set(found)]
  expect(list, [`${what}:`, ...list.map((item) => `- ${item}`)].join('\n')).toEqual([])
}

/** Where no page is, and a visit does something. */
const isAction = (app: Site, url: URL): boolean =>
  [app.signIn, app.callback, app.signOut.path].some((path) => url.pathname === new URL(pageAt(app, path)).pathname)

/** A page that was opened, and what the server said to the request for it. */
export interface Opened {
  url: string
  response: Response
}

/** How long nothing new has to have happened for, and how long to wait for that. */
const QUIET = 400
const ENOUGH = 5_000

/** Fetched in case somebody goes there next. Nothing waits for it, and what does the fetching may never read it. */
const isAhead = (request: Request): boolean => {
  const headers = request.headers()
  return headers['next-router-prefetch'] !== undefined || /prefetch/.test(headers['sec-purpose'] ?? headers.purpose ?? '')
}

/**
 * Do something that takes a page somewhere, and let it settle: it may go on by
 * itself once it has loaded. A page that is never quiet, as one that polls is
 * not, is taken as it is after a few seconds.
 */
const settling = async <T>(page: Page, act: () => Promise<T>): Promise<T> => {
  const waiting = new Set<Request>()
  let last = Date.now()
  const begun = (request: Request) => {
    if (isAhead(request)) return
    waiting.add(request)
    last = Date.now()
  }
  const over = (request: Request) => {
    if (waiting.delete(request)) last = Date.now()
  }
  page.on('request', begun).on('requestfinished', over).on('requestfailed', over)
  try {
    const done = await act()
    for (const until = Date.now() + ENOUGH; Date.now() < until; ) {
      if (waiting.size === 0 && Date.now() - last >= QUIET) break
      await page.waitForTimeout(50)
    }
    return done
  } finally {
    page.off('request', begun).off('requestfinished', over).off('requestfailed', over)
  }
}

/** Open an address, and let it settle. */
export const open = async (page: Page, url: string): Promise<Opened> => ({
  url,
  response: (await settling(page, () => page.goto(url)))!,
})

/**
 * Visit every page that can be found, as whoever is signed in: the ones the
 * app names, the ones those link to, and any of `extra` that turn out to be
 * there. `look` is called on each with it open; a page that sends the browser
 * out of the app is not one.
 */
export const eachPage = async (
  page: Page,
  app: Site,
  look: (opened: Opened) => Promise<void>,
  { memberPages = false, extra = [] }: { memberPages?: boolean; extra?: string[] } = {}
): Promise<string[]> => {
  const start = [...app.pages, ...(memberPages ? app.memberPages : [])].map((path) => pageAt(app, path))
  for (const url of extra.map((path) => pageAt(app, path))) {
    if ((await page.request.get(url)).status() !== 404) start.push(url)
  }
  const queue = [...new Set(start)]
  const seen = new Set(queue)
  const visited: string[] = []
  for (let url = queue.shift(); url !== undefined && visited.length < MOST_PAGES; url = queue.shift()) {
    // What is not a page — a file to download, say — is not there to look at.
    const opened = await open(page, url).catch((error: Error) => {
      if (/Download is starting|ERR_ABORTED/.test(error.message)) return undefined
      throw error
    })
    if (!opened || !isAt(page.url(), app)) continue
    if (!/html/.test(opened.response.headers()['content-type'] ?? '')) continue
    visited.push(url)
    await look(opened)
    const links = await page
      .locator('a[href]')
      .evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href))
    for (const link of links) {
      if (!/^https?:/.test(link)) continue
      const found = new URL(link)
      found.hash = ''
      if (seen.has(found.href) || !isAt(found, app) || isAction(app, found)) continue
      seen.add(found.href)
      queue.push(found.href)
    }
  }
  if (queue.length > 0) notePartial(`There were more than the ${MOST_PAGES} pages it looked at.`)
  return visited
}

/**
 * Go back from the id service without having signed in: by changing their mind
 * once it asks what to share, which is how somebody comes to it. Whoever has no
 * account in this browser makes one first. The id service asks nobody that on
 * the way to its own pages, so there its callback is told that it went wrong.
 */
const turnBack = async (page: Page, app: Site): Promise<void> => {
  if (app.name === undefined) {
    await page.goto(`${pageAt(app, app.callback)}?error=access_denied&state=not-one`)
    return
  }
  await readsEnglish(page.context())
  await page.goto(pageAt(app, app.signIn))
  const asked = consentFor(page, { name: app.name })
  const email = page.getByRole('textbox', { name: 'Email Address', exact: true })
  await expect(asked.or(email), 'the id service asks who it is, or what to share').toBeVisible()
  if (await email.isVisible()) await signUp(page, { email: newEmail('turns-back'), name: 'Robin Gardener' })
  await expect(asked).toBeVisible()
  const before = page.url()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.waitForURL((url) => url.href !== before, { timeout: 20_000 })
}

/**
 * Turn back at the id service, and see where that leads: what the server said
 * to the last request for a page, or nothing if the app sent them away again.
 * It is not opened a second time, as an app may say what went wrong only once.
 */
export const turnedAway = async (page: Page, app: Site): Promise<Opened | undefined> => {
  let last: Response | undefined
  const watch = (response: Response) => {
    if (!response.request().isNavigationRequest() || response.frame() !== page.mainFrame()) return
    if (response.status() < 300 || response.status() >= 400) last = response
  }
  page.on('response', watch)
  try {
    await settling(page, () => turnBack(page, app))
  } finally {
    page.off('response', watch)
  }
  return last && isAt(page.url(), app) ? { url: page.url(), response: last } : undefined
}

/**
 * Open the page an app has for a sign-in that went wrong. For an app that sends
 * everybody straight on, it may be all it ever shows to someone signed out. The
 * report says so where there is none.
 */
export const openTurnedAway = async (page: Page, app: Site): Promise<Opened | undefined> => {
  const opened = await turnedAway(page, app)
  if (opened && /html/.test(opened.response.headers()['content-type'] ?? '')) return opened
  notePartial('Somebody who turned back at the id service was shown no page of it, so none was looked at.')
  return undefined
}

/** Say in the report that a check could not look at everything there is, and what it left out. */
const notePartial = (description: string): void => {
  const { annotations } = test.info()
  const said = annotations.find(({ type }) => type === PARTIAL)
  if (!said) annotations.push({ type: PARTIAL, description })
  else if (!said.description?.includes(description)) said.description = `${said.description} ${description}`
}

/** Something to set up in a browser before it opens anything, such as a watch on what it is sent. */
export type Begin = (page: Page) => unknown

/**
 * Visit every page twice: as someone signed out, in a browser of their own, and
 * as whoever `page` is. `begin` is for that browser; `page` is the caller's to
 * set up. Someone signed out also turns back at the id service, for the page
 * that nothing links to, and that an app which sends everybody straight there
 * may have in place of any other.
 */
export const eachPageEitherWay = async (
  page: Page,
  browser: Browser,
  app: Site,
  look: (page: Page, opened: Opened, who: 'signed in' | 'signed out') => Promise<void>,
  { begin, ...options }: { extra?: string[]; begin?: Begin } = {}
): Promise<void> => {
  const context = await browser.newContext()
  const stranger = await context.newPage()
  await begin?.(stranger)
  await eachPage(stranger, app, (opened) => look(stranger, opened, 'signed out'), options)
  // Looked at whatever its address: one that was open already may have more to say now.
  const opened = await openTurnedAway(stranger, app)
  if (opened) await look(stranger, opened, 'signed out')
  await context.close()
  await eachPage(page, app, (opened) => look(page, opened, 'signed in'), { memberPages: true, ...options })
}

/** Where someone ends up who is sent to sign in, or away. */
const ELSEWHERE = 'elsewhere'

/**
 * What asking for a member page comes to: the page, or wherever the app sends
 * someone instead. The one thing every app says about who it thinks is there.
 * Whoever was sent to sign in on the way was not taken for someone signed in,
 * whatever page they were left at after that.
 */
export const landingOf = async (page: Page, app: App): Promise<string> => {
  let isAsked = false
  const signIn = new URL(pageAt(app, app.signIn)).pathname
  const watch = (request: Request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return
    const url = new URL(request.url())
    if (isAt(url, deployment.id) || (isAt(url, app) && url.pathname === signIn)) isAsked = true
  }
  page.on('request', watch)
  const opened = await open(page, pageAt(app, app.memberPages[0]))
    .catch((error: Error) => {
      // Sent to sign in, and back, and to sign in again: not let in.
      if (/ERR_TOO_MANY_REDIRECTS/.test(error.message)) return undefined
      throw error
    })
    .finally(() => page.off('request', watch))
  if (!opened || isAsked) return ELSEWHERE
  const { response } = opened
  if (response.status() >= 400) return String(response.status())
  return isAt(page.url(), app) ? new URL(page.url()).pathname : ELSEWHERE
}

/** The same for somebody signed in, to know them by from here on: the second time, as an app may show somebody around once. */
export const landingOfMember = async (page: Page, app: App): Promise<string> => {
  await landingOf(page, app)
  return landingOf(page, app)
}

/**
 * That an app takes whoever has this browser for someone signed in. `stranger`
 * is where the member page took them when they were not.
 */
export const expectSignedIn = async (page: Page, app: App, stranger: string, message: string): Promise<void> => {
  const landed = await landingOf(page, app)
  expect(landed, message).not.toBe(stranger)
  expect(landed, `${message}: they are sent to sign in again`).not.toBe(ELSEWHERE)
  expect(landed, `${message}: something broke`).not.toMatch(/^5\d\d$/)
}

/**
 * That an app does not take whoever has this browser for someone signed in.
 * `signedIn` is where the member page took them when they were.
 */
export const expectSignedOut = async (page: Page, app: App, signedIn: string, message: string): Promise<void> => {
  expect(await landingOf(page, app), message).not.toBe(signedIn)
}

/** Somewhere a page names the app's maker. */
export interface Mention {
  /** What says it, such as `Made by Acme`. */
  text: string
  /** Where it is: text, the title, a link, and so on. */
  kind: string
  inFooter: boolean
  /** In CSS pixels: of the text, and of any picture beside it. */
  fontSize: number
  imageHeight: number
  /** The line it is in, to tell two of them from one said twice, by a link and its text. */
  line: number
}

/**
 * Every place a page names the app's maker, or links to them: in its text,
 * whether shown yet or in a menu that is closed; in what only a screen reader
 * says; and in what a tab, a search result or a shared link shows.
 */
export const mentions = (page: Page, { names, domains }: App['vendor']): Promise<Mention[]> =>
  page.evaluate(
    ({ names, domains }) => {
      const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const named = new RegExp(`(?<![\\p{L}\\p{N}])(?:${names.map(escape).join('|')})(?![\\p{L}\\p{N}])`, 'iu')
      const theirs = (address: string) => {
        try {
          const { hostname, protocol, pathname } = new URL(address, location.href)
          const host = protocol === 'mailto:' ? pathname.split('@').at(-1)! : hostname
          return domains.some((domain) => host === domain || host.endsWith(`.${domain}`))
        } catch {
          return false
        }
      }
      const found: Mention[] = []
      const lines = new Map<Element, number>()
      const add = (element: Element, kind: string, text: string) => {
        const footer = element.closest('footer, [role=contentinfo]')
        // What it is said in: the part of the footer it is in, whatever is inside that.
        let line = element
        while (footer && line.parentElement && line.parentElement !== footer) line = line.parentElement
        if (!lines.has(line)) lines.set(line, lines.size)
        const images = [...line.querySelectorAll('img, svg')]
        found.push({
          text: text.trim().replace(/\s+/g, ' ').slice(0, 120),
          kind,
          inFooter: footer !== null,
          fontSize: parseFloat(getComputedStyle(element).fontSize),
          imageHeight: Math.max(0, ...images.map((image) => image.getBoundingClientRect().height)),
          line: lines.get(line)!,
        })
      }
      const said = ['alt', 'title', 'aria-label', 'placeholder', 'content']
      const walk = (root: Document | ShadowRoot) => {
        for (const element of root.querySelectorAll('*')) {
          if (element.shadowRoot) walk(element.shadowRoot)
          if (element.matches('script, style, noscript, template')) continue
          if (element.matches('title')) {
            if (named.test(element.textContent ?? '')) add(element, 'title', element.textContent!)
            continue
          }
          for (const node of element.childNodes) {
            if (node.nodeType === Node.TEXT_NODE && named.test(node.textContent ?? '')) add(element, 'text', node.textContent!)
          }
          for (const name of said) {
            const value = element.getAttribute(name)
            if (value && named.test(value)) add(element, name, value)
          }
          for (const name of ['href', 'action']) {
            const value = element.getAttribute(name)
            // A stylesheet or script from its maker is not something anyone is shown.
            if (value && element.matches('a, area, form, link[rel~=canonical], link[rel~=alternate]') && theirs(value)) {
              add(element, 'link', value)
            }
          }
        }
      }
      walk(document)
      return found
    },
    { names, domains }
  )

/** What is wrong with how a page names its maker, where it may: in one line of small print in the footer. */
export const problemsWithAttribution = (found: Mention[]): string[] => {
  const problems = found.flatMap((mention) => {
    const said = `${mention.kind} “${mention.text}”`
    if (!mention.inFooter) return [`${said} is outside the footer`]
    return [
      ...(mention.fontSize > ATTRIBUTION.fontSize ? [`${said} is ${mention.fontSize}px, over ${ATTRIBUTION.fontSize}px`] : []),
      ...(mention.imageHeight > ATTRIBUTION.imageHeight
        ? [`${said} has a picture ${Math.round(mention.imageHeight)}px tall, over ${ATTRIBUTION.imageHeight}px`]
        : []),
    ]
  })
  const lines = new Set(found.filter(({ inFooter }) => inFooter).map(({ line }) => line)).size
  if (lines > ATTRIBUTION.perPage) problems.push(`the footer names its maker in ${lines} places`)
  return problems
}

/** Controls too small to hit with a finger, and too close to another to miss: WCAG 2.2's 2.5.8, at AA. */
export const smallTargets = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const LEAST = 24
    const controls =
      'a[href], button, input:not([type=hidden]), select, textarea, summary, ' +
      ['button', 'link', 'tab', 'switch', 'checkbox', 'radio', 'menuitem', 'combobox'].map((role) => `[role=${role}]`).join(', ')
    const targets: Array<{ element: Element; rect: DOMRect }> = []
    const walk = (root: Document | ShadowRoot) => {
      for (const element of root.querySelectorAll('*')) {
        if (element.shadowRoot) walk(element.shadowRoot)
        if (!element.matches(controls) || element.closest('[aria-hidden=true], [inert]')) continue
        if (!element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue
        // A label is as good as its field.
        const label = element.closest('label') ?? (element as HTMLInputElement).labels?.[0]
        const own = element.getBoundingClientRect()
        const beside = label?.getBoundingClientRect()
        const rect =
          beside && beside.width * beside.height > own.width * own.height ? beside : own
        // Shown to a screen reader, or once it has focus, as a link to skip to the content is.
        if (rect.width <= 1 || rect.height <= 1 || rect.bottom <= 0 || rect.right <= 0) continue
        targets.push({ element, rect })
      }
    }
    walk(document)
    const inSentence = (element: Element) =>
      element.matches('a') &&
      getComputedStyle(element).display === 'inline' &&
      (element.parentElement?.textContent ?? '').trim().length > (element.textContent ?? '').trim().length
    return targets
      .filter(({ element, rect }) => {
        if ((rect.width >= LEAST && rect.height >= LEAST) || inSentence(element)) return false
        const [x, y] = [rect.left + rect.width / 2, rect.top + rect.height / 2]
        return targets.some(({ element: other, rect: near }) => {
          if (other === element || other.contains(element) || element.contains(other)) return false
          const [dx, dy] = [Math.max(near.left - x, 0, x - near.right), Math.max(near.top - y, 0, y - near.bottom)]
          return Math.hypot(dx, dy) < LEAST / 2
        })
      })
      .map(({ element, rect }) => {
        const name = (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)
        return `“${name || element.tagName.toLowerCase()}” is ${Math.round(rect.width)} by ${Math.round(rect.height)}`
      })
  })
