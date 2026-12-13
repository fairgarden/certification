import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import { eachPage, eachPageEitherWay, expectNone, expectSignedOut, landingOf, open, pageAt } from '../../pages.ts'
import { asking, enter, givenToHarvest, isAt, newPerson, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { reviewsAt, reviewsOf, scopesOf } from '../../reviews.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { harvest, id } = deployment
const secure = app.url.startsWith('https:')

/** A site nobody here runs. `.example` is never anyone's, so nothing is sent to it. */
const ELSEWHERE = 'https://elsewhere.example'

/** What an app may call the page to come back to. */
const RETURN_TO = [
  'returnTo', 'return_to', 'returnUrl', 'return_url', 'return', 'next', 'redirect', 'redirectTo', 'redirect_to',
  'redirect_url', 'redirect_uri', 'callbackUrl', 'callback_url', 'continue', 'destination', 'dest', 'target', 'url', 'to', 'from', 'r', 'u',
]
/** What an app may put on a page from its address. */
const SHOWN = ['q', 'query', 'search', 's', 'error', 'error_description', 'message', 'msg', 'name', 'title', 'ref', 'id', ...RETURN_TO]

const withAll = (url: string, names: string[], value: string) => `${url}?${new URLSearchParams(names.map((name) => [name, value]))}`

/** Where the browser went, or tried to: a site that is not there never loads. */
const watchOrigins = (page: Page): Set<string> => {
  const visited = new Set<string>()
  page.on('request', (request) => {
    if (request.isNavigationRequest()) visited.add(new URL(request.url()).origin)
  })
  return visited
}

/** A browser with nothing of this one's, or only the cookies given. */
const otherBrowser = async (context: BrowserContext, cookies: Awaited<ReturnType<BrowserContext['cookies']>> = []) => {
  const other = await context.browser()!.newContext()
  if (cookies.length > 0) await other.addCookies(cookies)
  return other
}

test.describe('security', { tag: tagOf('security') }, () => {
  test('tells the browser what may be done with its pages', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'headers')
    await settleIn(page, app)
    const missing = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (_opened, { url, response }) => {
      const headers = response.headers()
      const framing = /frame-ancestors ([^;]*)/.exec(headers['content-security-policy'] ?? '')?.[1].trim()
      const guarded = framing === undefined ? /^(deny|sameorigin)$/i.test(headers['x-frame-options'] ?? '') : !/(^|\s)(\*|https?:)(\s|$)/.test(framing)
      if (!guarded) missing.add(`${url} can be framed by any site: set Content-Security-Policy: frame-ancestors`)
      if (headers['x-content-type-options'] !== 'nosniff') missing.add(`${url} has no X-Content-Type-Options: nosniff`)
      if (secure && !headers['strict-transport-security']) missing.add(`${url} has no Strict-Transport-Security`)
    })
    expectNone(missing, 'It leaves out what keeps its pages safe')
  })

  test('keeps its session where no script, and no other site, can use it', async ({ page, context }) => {
    await newPerson(page, 'cookies')
    const before = new Set((await context.cookies(app.url)).map(({ name }) => name))
    await settleIn(page, app)
    const member = await landingOf(page, app)
    const cookies = (await context.cookies()).filter(({ name }) => !before.has(name))

    // Told by what they do, as nothing says which cookie is the session: with
    // only those a script can read, nobody should be signed in.
    const readable = await otherBrowser(context, cookies.filter(({ httpOnly }) => !httpOnly))
    await expectSignedOut(await readable.newPage(), app, member, 'a session is in a cookie that scripts can read: make it HttpOnly')
    await readable.close()

    // And the same of those another site's form would send along.
    const anywhere = await otherBrowser(context, cookies.filter(({ sameSite }) => sameSite === 'None'))
    await expectSignedOut(await anywhere.newPage(), app, member, 'a session is in a cookie sent from other sites: make it SameSite=Lax')
    await anywhere.close()

    if (secure) {
      expectNone(cookies.filter(({ httpOnly, secure }) => httpOnly && !secure).map(({ name }) => name), 'Its cookies are not Secure')
    }
  })

  test('gives the browser no token and no secret', async ({ page, context }) => {
    test.slow()
    await newPerson(page, 'tokens')
    const bodies: Array<Promise<[string, string]>> = []
    page.on('response', (response) => {
      if (!isAt(response.url(), app)) return
      if (!/text|json|javascript/.test(response.headers()['content-type'] ?? '')) return
      bodies.push(response.text().then((text) => [response.url(), text], () => [response.url(), '']))
    })
    await settleIn(page, app)
    // A signed token, whole: an encrypted one, as a session may be, has five parts.
    const token = /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{16,}(?![\w-]*\.)/
    const found = new Set<string>()
    await eachPage(
      page,
      app,
      async ({ url }) => {
        if (token.test(page.url())) found.add(`a token in the address of ${url}`)
        const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))
        if (token.test(kept)) found.add(`a token where scripts can read it, on ${url}`)
      },
      { memberPages: true }
    )
    for (const [url, text] of await Promise.all(bodies)) {
      if (token.test(text)) found.add(`a token in ${url}`)
      if (text.includes(app.clientSecret)) found.add(`its client secret in ${url}`)
    }
    expectNone(found, 'The browser is given')
    await context.close()
  })

  test('keeps its members’ pages for someone signed in', async ({ page, context }) => {
    await newPerson(page, 'pages')
    await settleIn(page, app)
    const stranger = await (await otherBrowser(context)).newPage()
    for (const path of app.memberPages) {
      const one = { ...app, memberPages: [path] }
      await expectSignedOut(stranger, one, await landingOf(page, one), `${path} opens for someone signed out`)
    }
    await stranger.context().close()
  })

  test('finishes no sign-in but one this browser began', async ({ page, context }) => {
    await newPerson(page, 'forged')
    await settleIn(page, app)
    const member = await landingOf(page, app)
    const callback = `${app.url}${app.callback}`

    const victim = await (await otherBrowser(context)).newPage()
    const forged = new URLSearchParams({ code: 'forged', state: 'forged', iss: id.url })
    await victim.goto(`${callback}?${forged}`).catch(() => {})
    await expectSignedOut(victim, app, member, 'signed in with a code it was never given')

    // Someone's own sign-in, stopped just before the end, and the rest of it
    // sent to somebody else, who would then be in their account.
    let next = `${app.url}${app.signIn}`
    for (let hops = 0; hops < 10 && !next.startsWith(`${callback}?`); hops += 1) {
      const answer = await page.request.get(next, { maxRedirects: 0 })
      const { location } = answer.headers()
      expect(location, `${next} goes on to somewhere`).toBeTruthy()
      next = new URL(location, next).href
    }
    expect(next, 'the id service sends them back to it').toContain(`${callback}?`)
    await victim.goto(next).catch(() => {})
    await expectSignedOut(victim, app, member, 'finished a sign-in that another browser began: tie `state` to the browser')
    await victim.context().close()
  })

  test('sends nobody on to another site', async ({ page }) => {
    test.slow()
    await newPerson(page, 'redirects')
    await settleIn(page, app)
    const visited = watchOrigins(page)
    const host = ELSEWHERE.replace('https:', '')
    for (const target of [`${ELSEWHERE}/`, `${host}/`, `/\\${host.slice(2)}/`, `${app.url}@${host.slice(2)}/`]) {
      for (const path of [app.signIn, ...app.pages]) {
        await page.goto(withAll(pageAt(app, path), RETURN_TO, target)).catch(() => {})
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      }
    }
    expectNone(
      [...visited].filter((origin) => origin.includes('elsewhere')),
      'An address can be made that has it send people to'
    )
  })

  test('runs nothing that came in its address', async ({ page }) => {
    test.slow()
    await newPerson(page, 'scripts')
    await settleIn(page, app)
    const ran: string[] = []
    page.on('dialog', async (dialog) => {
      ran.push(page.url())
      await dialog.dismiss()
    })
    const attempts = ['<img src=x onerror=alert(1)>', '"><svg onload=alert(1)>', '</script><script>alert(1)</script>']
    for (const path of [...app.pages, ...app.memberPages, app.callback]) {
      for (const attempt of attempts) {
        await open(page, withAll(pageAt(app, path), SHOWN, attempt)).catch(() => {})
      }
      await open(page, withAll(pageAt(app, path), SHOWN, 'javascript:alert(1)')).catch(() => {})
      const links = await page.locator('a[href^="javascript:alert"]').count()
      if (links > 0) ran.push(`${path}, in a link`)
    }
    expectNone(ran, 'A script in its address runs on')
  })

  test('shows no files or workings of its own', async ({ request }) => {
    const shown: string[] = []
    const files: Array<[string, RegExp]> = [
      ['.env', /^\s*(export )?[A-Z][A-Z0-9_]*\s*=/m],
      ['.env.local', /^\s*(export )?[A-Z][A-Z0-9_]*\s*=/m],
      ['.env.production', /^\s*(export )?[A-Z][A-Z0-9_]*\s*=/m],
      ['.git/HEAD', /^ref: refs\//],
      ['.git/config', /\[core\]/],
      ['package.json', /"(dependencies|scripts)"\s*:/],
      ['docker-compose.yml', /^services:/m],
      ['phpinfo.php', /PHP Version/],
    ]
    // At the top as well as at its mount: a mistake there is the app's too.
    const places = new Set([app.url, new URL(app.url).origin])
    for (const place of places) {
      for (const [file, looks] of files) {
        const answer = await request.get(`${place}/${file}`)
        if (answer.ok() && looks.test(await answer.text())) shown.push(`${place}/${file}`)
      }
    }
    const trace = /\bat .{1,200}\(?(file:\/\/|\/|[A-Z]:\\).{1,300}:\d+:\d+\)?|Traceback \(most recent call last\)|\.rb:\d+:in [`']|(Exception|Error) in thread/
    const odd: Array<[string, Promise<{ text(): Promise<string> }>]> = [
      ['a page that is not there', request.get(`${app.url}/not-a-page`)],
      ['an address that is not one', request.get(`${app.url}/%E0%A4%A`)],
      ['a callback with no sign-in', request.get(`${app.url}${app.callback}?code[]=1&state=%00`)],
      ['a form with nothing in it', request.post(`${app.url}${app.signIn}`, { data: '{', headers: { 'content-type': 'application/json' } })],
      ['a review that is not one', request.post(reviewsAt(app), { data: '{', headers: { 'content-type': 'application/json' } })],
    ]
    for (const [what, answer] of odd) if (trace.test(await (await answer).text())) shown.push(`a stack trace, for ${what}`)
    expectNone(shown, 'It shows')
  })

  test('lets no other site read what it says', async ({ page }) => {
    await newPerson(page, 'origins')
    await settleIn(page, app)
    const readable: string[] = []
    for (const path of [...app.pages, ...app.memberPages, '/api', '/api/v1alpha1']) {
      for (const origin of [ELSEWHERE, 'null']) {
        const answer = await page.request.get(pageAt(app, path), { headers: { origin }, maxRedirects: 0 })
        const headers = answer.headers()
        if (headers['access-control-allow-credentials'] === 'true' && headers['access-control-allow-origin'] === origin) {
          readable.push(`${path}, from ${origin}`)
        }
      }
    }
    expectNone(readable, 'Another site can read, as whoever is signed in')
  })

  test('answers for its claims to the id service alone', async ({ page, request }) => {
    test.skip(app.claims === undefined, 'it supplies no claims')
    await newPerson(page, 'reviews')
    await settleIn(page, app)
    await enter(page, harvest, { query: asking(`openid ${scopesOf(app).join(' ')}`), share: 'everything' })
    const { claims, idToken } = await givenToHarvest(page)
    const [review] = await reviewsOf(page, String(claims.sub))
    expect(review, 'a review to copy').toBeTruthy()

    const refused = async (why: string, authorization: string | undefined, body: unknown) => {
      const answer = await request.post(reviewsAt(app), { data: body, headers: authorization ? { authorization } : {} })
      expect([400, 401, 403, 422], `${why}, it answered ${answer.status()}`).toContain(answer.status())
    }
    await refused('with no token', undefined, review.asked)
    await refused('with a token of nobody’s', 'Bearer not-a-token', review.asked)
    // Signed by the id service, and so with the right key, but not to ask this.
    await refused('with an ID token', `Bearer ${idToken}`, review.asked)
    await refused('about someone other than the token says', review.authorization, {
      ...review.asked,
      request: { ...review.asked.request, subject: 'somebody-else' },
    })
  })
})
