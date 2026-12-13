import { devices, type APIRequestContext, type Page, type Response } from '@playwright/test'
import { open } from './pages.ts'
import { isAt } from './people.ts'

/**
 * What can be wrong with a page, or with how a service answers, whoever made
 * it. Each says what it found, in words for whoever did. An app is certified
 * with these (`suites/app`), and the id service, which everyone certified sends
 * people through, is held to the same (`suites/distribution/id.spec.ts`).
 */

/** Where a forgotten way in tends to be, whether or not anything links to it. */
export const LIKELY_WAYS_IN = [
  '/login',
  '/signin',
  '/sign-in',
  '/log-in',
  '/register',
  '/signup',
  '/sign-up',
  '/forgot-password',
  '/reset-password',
  '/password',
  '/password/reset',
  '/account/password',
  '/users/sign_in',
  '/admin',
  '/admin/login',
  '/wp-login.php',
]

/** Whether a page has a field for a password: in a frame as much as on the page itself, and whether shown yet or not. */
export const asksForPassword = async (page: Page): Promise<boolean> => {
  for (const frame of page.frames()) {
    const fields = frame.locator(
      'input[type=password], input[autocomplete~="current-password"], input[autocomplete~="new-password"]'
    )
    if ((await fields.count()) > 0) return true
  }
  return false
}

/** Others to sign in with, by where each one's begins. */
const OTHERS =
  /^https:\/\/(accounts\.google\.com|appleid\.apple\.com|github\.com\/login|gitlab\.com\/oauth|login\.microsoftonline\.com|login\.live\.com|(www|m)\.facebook\.com\/(v[\d.]+\/)?dialog\/oauth|discord\.com\/(api\/)?oauth2|slack\.com\/(oauth|openid)|(www\.)?linkedin\.com\/oauth|twitter\.com\/i\/oauth2|x\.com\/i\/oauth2|[\w.-]+\.(auth0|okta|onelogin|clerk|workos)\.(com|dev))/

/** Where a page leads to sign in with somebody else's account. */
export const otherAccounts = async (page: Page): Promise<string[]> => {
  const leads = await page.locator('a[href], form[action], iframe[src]').evaluateAll((elements) =>
    elements.map((element) => {
      const { href, action, src } = element as unknown as Record<string, unknown>
      return String(href ?? action ?? src)
    })
  )
  return leads.filter((lead) => OTHERS.test(lead))
}

/** How long a tab may be without a title while a page gives way to another, in milliseconds: a frame or two, not a blink. */
const UNTITLED_MS = 100

/**
 * Note how long a page is without a title once it has loaded, from here on.
 * One that is made when it is asked for has its title sent after it, which may
 * be shown later still, and meanwhile the tab has its address for a name.
 */
export const watchTitle = (page: Page): Promise<unknown> =>
  page.addInitScript(() => {
    const seen = { longest: 0 }
    Object.assign(window, { untitled: seen })
    let titled = performance.now()
    const look = () => {
      if (document.title || document.readyState === 'loading') titled = performance.now()
      else seen.longest = Math.max(seen.longest, performance.now() - titled)
      requestAnimationFrame(look)
    }
    look()
  })

/** How long the page that is open has been without a title, if it was for long enough to see. */
export const untitledFor = async (page: Page): Promise<number | undefined> => {
  const longest = await page.evaluate(() => (window as unknown as { untitled?: { longest: number } }).untitled?.longest)
  // Not knowing is not the same as never.
  if (longest === undefined) throw new Error(`Nothing has been watching the title of ${page.url()}: see watchTitle.`)
  return longest > UNTITLED_MS ? Math.round(longest) : undefined
}

const { defaultBrowserType: _, ...pixel } = devices['Pixel 7']
/** A phone, with the page in a web view of some other app. */
export const PHONE = {
  ...pixel,
  // A narrow one, still common. The screen as well as the page, which is
  // wider than it when it has no viewport of the device's width.
  viewport: { width: 360, height: 740 },
  screen: { width: 360, height: 740 },
  // As Android says it is a web view, which has no tabs.
  userAgent: pixel.userAgent.replace('Chrome/', 'Version/4.0 Chrome/').replace('; Pixel 7', '; Pixel 7; wv'),
}

/** What keeps a page from fitting the screen it is on, such as `is 40px wider than the screen`. */
export const fitProblems = async (page: Page): Promise<string[]> => {
  const { viewport, over } = await page.evaluate(() => ({
    viewport: document.querySelector<HTMLMetaElement>('meta[name=viewport]')?.content ?? '',
    over: document.scrollingElement!.scrollWidth - screen.width,
  }))
  const most = /maximum-scale\s*=\s*([\d.]+)/.exec(viewport)
  return [
    ...(/width\s*=\s*device-width/.test(viewport) ? [] : ['has no viewport of the device’s width']),
    ...(/user-scalable\s*=\s*(no|0)/.test(viewport) || (most && Number(most[1]) < 2) ? ['cannot be zoomed'] : []),
    ...(over > 1 ? [`is ${over}px wider than the screen`] : []),
  ]
}

/** What the answer to a request for a page leaves out of its headers. */
export const missingHeaders = (response: Pick<Response, 'headers' | 'url'>): string[] => {
  const headers = response.headers()
  const framing = /frame-ancestors ([^;]*)/.exec(headers['content-security-policy'] ?? '')?.[1].trim()
  const guarded =
    framing === undefined
      ? /^(deny|sameorigin)$/i.test(headers['x-frame-options'] ?? '')
      : !/(^|\s)(\*|https?:)(\s|$)/.test(framing)
  return [
    ...(guarded ? [] : ['can be framed by any site: set Content-Security-Policy: frame-ancestors']),
    ...(isSniffed(response) ? ['has no X-Content-Type-Options: nosniff'] : []),
    ...(response.url().startsWith('https:') && !headers['strict-transport-security'] ? ['has no Strict-Transport-Security'] : []),
  ]
}

/**
 * Look at every page of a service's that a browser is sent, however it comes to
 * it: by an address, a link, or on the way somewhere else.
 */
export const watchDocuments = (page: Page, service: { url: string }, look: (response: Response) => void): void => {
  page.on('response', (response) => {
    if (response.request().resourceType() !== 'document' || !isAt(response.url(), service)) return
    // One that only sends the browser on is nothing to frame, or to read.
    if (/html/.test(response.headers()['content-type'] ?? '') && !response.headers().location) look(response)
  })
}

/** Whether a browser is left to guess what an answer is. */
export const isSniffed = (response: Pick<Response, 'headers'>): boolean =>
  response.headers()['x-content-type-options'] !== 'nosniff'

/** A signed token, whole: an encrypted one, as a session may be, has five parts. */
export const TOKEN = /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{16,}(?![\w-]*\.)/

/** Everything of a browser's that a script on the page could read. */
export const keptForScripts = (page: Page): Promise<string> =>
  page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))

/** A site nobody here runs. `.example` is never anyone's, so nothing is sent to it. */
export const ELSEWHERE = 'https://elsewhere.example'

/** What a service may call the page to come back to. */
const RETURN_TO = [
  'returnTo', 'return_to', 'returnUrl', 'return_url', 'return', 'next', 'redirect', 'redirectTo', 'redirect_to',
  'redirect_url', 'redirect_uri', 'callbackUrl', 'callback_url', 'continue', 'destination', 'dest', 'target', 'url', 'to', 'from', 'r', 'u',
  'page', 'post_logout_redirect_uri',
]
/** What a service may put on a page from its address. */
const SHOWN = ['q', 'query', 'search', 's', 'error', 'error_description', 'message', 'msg', 'name', 'title', 'ref', 'id', 'token', 'revision', ...RETURN_TO]

const withAll = (url: string, names: string[], value: string) => `${url}?${new URLSearchParams(names.map((name) => [name, value]))}`

/** The other sites that some address, made from one of these, has the browser sent to. */
export const sentElsewhere = async (page: Page, urls: string[]): Promise<string[]> => {
  // Where it went, or tried to: a site that is not there never loads.
  const visited = new Set<string>()
  page.on('request', (request) => {
    if (request.isNavigationRequest()) visited.add(new URL(request.url()).origin)
  })
  const host = ELSEWHERE.replace('https://', '')
  for (const url of urls) {
    for (const target of [`${ELSEWHERE}/`, `//${host}/`, `/\\${host}/`, `${new URL(url).origin}@${host}/`]) {
      await open(page, withAll(url, RETURN_TO, target)).catch(() => {})
    }
  }
  return [...visited].filter((origin) => origin.includes(host))
}

/** Which of these pages run a script, or link to one, that came in their address. */
export const scriptsRun = async (page: Page, urls: string[]): Promise<string[]> => {
  const ran = new Set<string>()
  let on = ''
  page.on('dialog', async (dialog) => {
    ran.add(on)
    await dialog.dismiss()
  })
  // One that gets out of whatever it is put in, and one that is only itself.
  const attempts = ['"\'></script></title></textarea><img src=x onerror=alert(1)><script>alert(1)</script>', 'javascript:alert(1)']
  for (on of urls) {
    for (const attempt of attempts) await open(page, withAll(on, SHOWN, attempt)).catch(() => {})
    if ((await page.locator('a[href^="javascript:alert"]').count()) > 0) ran.add(`${on}, in a link`)
  }
  return [...ran]
}

const SETTINGS = /^\s*(export )?[A-Z][A-Z0-9_]*\s*=/m
const PRIVATE_FILES: Array<[string, RegExp]> = [
  ['.env', SETTINGS],
  ['.env.local', SETTINGS],
  ['.env.production', SETTINGS],
  ['.git/HEAD', /^ref: refs\//],
  ['.git/config', /\[core\]/],
  ['package.json', /"(dependencies|scripts)"\s*:/],
  ['docker-compose.yml', /^services:/m],
  ['phpinfo.php', /PHP Version/],
]

/** Files nobody meant to serve, at a service's mount or at the top of its site, where a mistake is its own too. */
export const filesShown = async (request: APIRequestContext, url: string): Promise<string[]> => {
  const shown: string[] = []
  for (const place of new Set([url, new URL(url).origin])) {
    for (const [file, looks] of PRIVATE_FILES) {
      const answer = await request.get(`${place}/${file}`)
      if (answer.ok() && looks.test(await answer.text())) shown.push(`${place}/${file}`)
    }
  }
  return shown
}

const TRACE =
  /\bat .{1,200}\(?(file:\/\/|\/|[A-Z]:\\).{1,300}:\d+:\d+\)?|Traceback \(most recent call last\)|\.rb:\d+:in [`']|(Exception|Error) in thread/

/** Which of these make a service say how it works inside. */
export const tracesShown = async (asked: Array<[what: string, answer: Promise<{ text(): Promise<string> }>]>): Promise<string[]> => {
  const shown: string[] = []
  for (const [what, answer] of asked) if (TRACE.test(await (await answer).text())) shown.push(`a stack trace, for ${what}`)
  return shown
}

/** Which of these another site can read as whoever is signed in. */
export const readableElsewhere = async (request: APIRequestContext, urls: string[]): Promise<string[]> => {
  const readable: string[] = []
  for (const url of urls) {
    for (const origin of [ELSEWHERE, 'null']) {
      const headers = (await request.get(url, { headers: { origin }, maxRedirects: 0 })).headers()
      if (headers['access-control-allow-credentials'] === 'true' && headers['access-control-allow-origin'] === origin) {
        readable.push(`${url}, from ${origin}`)
      }
    }
  }
  return readable
}
