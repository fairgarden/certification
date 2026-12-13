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

/**
 * The end of a sign-in that `page`'s browser began, as someone the id service
 * and the app know: the address it would have gone to next, with a code that
 * has not been used.
 */
const stoppedAtCallback = async (page: Page): Promise<URL> => {
  const callback = `${app.url}${app.callback}?`
  let next = `${app.url}${app.signIn}`
  for (let hops = 0; hops < 10 && !next.startsWith(callback); hops += 1) {
    const { location } = (await page.request.get(next, { maxRedirects: 0 })).headers()
    expect(location, `${next} goes on to somewhere`).toBeTruthy()
    next = new URL(location, next).href
  }
  expect(next, 'the id service sends them back to it').toContain(callback)
  return new URL(next)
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
      if (text.includes(app.secret)) found.add(`its own secret in ${url}`)
    }
    expectNone(found, 'The browser is given')
    await context.close()
  })

  test('publishes only the public half of its keys', async ({ request }) => {
    // Asked to sign someone in first, as an app may make its keys when it comes
    // to need them. Not waited for: the id service lets nobody in to an app
    // that publishes the rest of one, and this is to say why.
    await request.get(`${app.url}${app.signIn}`, { maxRedirects: 0 })
    const answer = await request.get(`${app.url}${app.jwks}`)
    expect(answer.status(), `${app.jwks} is where its keys are`).toBe(200)
    const { keys } = (await answer.json()) as { keys: Array<Record<string, string>> }
    expect(keys.length, 'how many keys it has').toBeGreaterThan(0)
    expectNone(
      keys.flatMap(({ kid, kty, alg, ...rest }) => [
        ...['d', 'p', 'q', 'dp', 'dq', 'qi', 'oth', 'k']
          .filter((name) => name in rest)
          .map((name) => `the private part of ${kid}, “${name}”`),
        ...(kty === 'oct' ? [`${kid}, which is a shared secret and no key pair`] : []),
        ...(alg !== undefined && !['ES256', 'PS256', 'EdDSA', 'Ed25519'].includes(alg) ? [`${kid}, for ${alg}, which FAPI 2.0 does not allow`] : []),
      ]),
      `It publishes, at ${app.jwks}`
    )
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
    await victim.goto((await stoppedAtCallback(page)).href).catch(() => {})
    await expectSignedOut(victim, app, member, 'finished a sign-in that another browser began: tie `state` to the browser')
    await victim.context().close()
  })

  test('takes no answer that does not say it is from the id service', async ({ page, context }) => {
    await newPerson(page, 'issuer')
    await enter(page, app)
    const member = await landingOf(page, app)

    // Someone the id service knows, who is not signed in here any more: what
    // they share with it agreed already, so it answers at once.
    const here = new Set((await context.cookies(app.url)).filter(({ httpOnly }) => httpOnly).map(({ name }) => name))
    const known = (await context.cookies(id.url)).filter(({ name }) => !here.has(name))

    const took: string[] = []
    const answers: Array<[what: string, change: (answer: URL) => void]> = [
      ['one from another issuer: compare `iss` with the id service’s', ({ searchParams }) => searchParams.set('iss', ELSEWHERE)],
      // The id service says that it always has one, so one without it is not its own (RFC 9207).
      ['one with no issuer: refuse it when `iss` is missing, too', ({ searchParams }) => searchParams.delete('iss')],
    ]
    for (const [what, change] of answers) {
      const again = await (await otherBrowser(context, known)).newPage()
      const answer = await stoppedAtCallback(again)
      expect(answer.searchParams.get('iss'), 'who the id service says it is').toBe(id.url)
      change(answer)
      await again.goto(answer.href).catch(() => {})
      // Seen without the id service's session, which would sign them in again.
      const left = await (await otherBrowser(context, await again.context().cookies(app.url))).newPage()
      if ((await landingOf(left, app)) === member) took.push(what)
      await again.context().close()
      await left.context().close()
    }
    expectNone(took, 'It took an answer that is not the id service’s')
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
