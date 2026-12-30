import { randomBytes, randomUUID } from 'node:crypto'
import http from 'node:http'
import { createRemoteJWKSet, exportJWK, generateKeyPair, jwtVerify } from 'jose'
import * as client from 'openid-client'

/**
 * A service somebody else made, as small as one can be and still be certified.
 *
 * It has two parts to play. In every deployment the tests start, it is
 * Harvest, the third service: one person, the id service and members are not
 * enough to see claims go from one service to another. And it is what the
 * certification checks are themselves checked with: as it is, it passes them
 * all, and with `FLAWS` it has something wrong for each to find.
 *
 * So it is also the shortest answer to what a certified app does. It has no
 * framework and keeps everything in memory; nothing here is for production.
 */

const env = (name: string, otherwise?: string): string => {
  const value = process.env[name] ?? otherwise
  if (value === undefined) throw new Error(`Set ${name}.`)
  return value
}

const PORT = Number(env('PORT'))
/** Where it is served. Everything it says about itself follows from this, so any domain will do. */
const URL_ = env('URL').replace(/\/+$/, '')
const ID_URL = env('ID_URL')
const CLIENT_ID = env('CLIENT_ID')
const NAME = env('NAME')
/** Who makes it: named in the footer on the Basic plan, and nowhere else. */
const VENDOR = env('VENDOR', '')
const VENDOR_URL = env('VENDOR_URL', '')
const PLAN = env('PLAN', 'full')
/** The one scope it supplies a claim for, of the same name; none by default. */
const CLAIM = env('CLAIM', '')
/** Send everybody straight to the id service, with a page of its own only for a sign-in that went wrong. */
const STRAIGHT_ON = env('STRAIGHT_ON', '') === '1'
/** With `STRAIGHT_ON`: but for this page, which anybody may open. */
const OPEN_ABOUT = env('OPEN_ABOUT', '') === '1'
/** Say what went wrong with a sign-in once, on its first page, and not from an address of its own. */
const SAYS_ONCE = env('SAYS_ONCE', '') === '1'
/** Answer a sign-in it refuses by asking again from the start. */
const BEGINS_AGAIN = env('BEGINS_AGAIN', '') === '1'
/** Finish a sign-in by a script, on the page that the id service sends people back to. */
const BY_SCRIPT = env('BY_SCRIPT', '') === '1'
/** Show somebody around once, on the way to each of its members' pages. */
const SHOWS_AROUND = env('SHOWS_AROUND', '') === '1'
/** Know the browser that began a sign-in by a cookie of the whole site, which scripts can read. */
const KNOWS_BY_SITE = env('KNOWS_BY_SITE', '') === '1'
/** Let a test choose the scopes, and read the tokens. Never in a real service. */
const INSPECT = env('INSPECT', '') === '1'
/** Where to pass on the claims reviews sent to `/relay`, for a test to see them and their answers. */
const RELAY_TO = env('RELAY_TO', '')
const relayed: Array<{ authorization: string; asked: { request?: { subject?: string } }; status: number; answer: unknown }> = []

/** Something wrong, for each of the certification checks to find. */
export const FLAWS = [
  'loses-sign-in',
  'never-signs-in',
  'turns-away-nameless',
  'needs-everything',
  'needs-verified-email',
  'fails-on-cancel',
  'goes-on-after-cancel',
  'keeps-session',
  'comes-back-signed-out',
  'drops-claims-reviews',
  'password-page',
  'password-after-cancel',
  'no-par',
  'other-provider',
  'fixed-domain',
  'sign-in-elsewhere',
  'wide-page',
  'no-viewport',
  'tiny-controls',
  'sign-in-popup',
  'own-name',
  'vendor-in-text',
  'large-attribution',
  'framed',
  'readable-session',
  'token-in-page',
  'private-keys',
  'open-member-page',
  'unbound-callback',
  'ignores-issuer',
  'accepts-no-issuer',
  'open-redirect',
  'reflects-input',
  'reflects-when-out',
  'exposed-files',
  'shares-with-any-origin',
  'trusts-any-review',
] as const
export type Flaw = (typeof FLAWS)[number]
const flaws = new Set(env('FLAWS', '').split(',').filter(Boolean))
const has = (flaw: Flaw) => flaws.has(flaw)

interface Session {
  idToken: string
  accessToken: string
  /** Proof of holding the key the access token was issued to, without which it is of no use. */
  DPoP: client.DPoPHandle
  claims: Record<string, unknown>
}
const sessions = new Map<string, Session>()
const flows = new Map<string, { verifier: string; nonce: string; returnTo: string; browser: string }>()
/** Which of its members' pages somebody has been shown around. */
const shownAround = new Set<string>()
const isNewTo = (path: string, { claims }: Session): boolean => SHOWS_AROUND && !shownAround.has(`${claims.sub} ${path}`)

/**
 * Who this is, to the id service: it alone has the key, and publishes the
 * other half of it. One that keeps people's data would keep its key too, and
 * encrypt it; this one makes another each time it starts.
 */
const KID = randomUUID()
const { privateKey, publicKey } = await generateKeyPair('ES256', { extractable: has('private-keys') })

let discovered: Promise<client.Configuration> | undefined
const oidc = () =>
  (discovered ??= client
    .discovery(new URL(ID_URL), CLIENT_ID, undefined, client.PrivateKeyJwt({ key: privateKey, kid: KID }), {
      // Only ever this machine.
      ...(ID_URL.startsWith('http:') ? { execute: [client.allowInsecureRequests] } : {}),
    })
    .catch((error: unknown) => {
      discovered = undefined
      throw error
    }))

let keys: ReturnType<typeof createRemoteJWKSet> | undefined
const idKeys = async () => (keys ??= createRemoteJWKSet(new URL((await oidc()).serverMetadata().jwks_uri!)))

const cookieOf = (req: http.IncomingMessage, name: string) =>
  new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '')?.[1]

/** Scripts and other sites never see a cookie of ours. */
const cookie = (name: string, value: string, maxAge: number) =>
  [
    `${name}=${value}`,
    'Path=/',
    `Max-Age=${maxAge}`,
    ...(name === 'session' && has('readable-session') ? [] : ['HttpOnly', 'SameSite=Lax']),
    ...(URL_.startsWith('https:') ? ['Secure'] : []),
  ].join('; ')

/** The same browser at every service under one domain, as the id service is one of. */
const siteCookie = (value: string) => `browser=${value}; Path=/; Domain=${new URL(URL_).hostname.split('.').slice(1).join('.')}; Max-Age=86400; SameSite=Lax`

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

type Answer = { status?: number; headers?: Record<string, string | string[]>; body?: string }

const redirect = (location: string, cookies: string[] = []): Answer => ({
  status: 303,
  headers: { location, 'set-cookie': cookies },
})

const json = (status: number, body: unknown): Answer => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: JSON.stringify(body),
})

/** The organization's name and this service's logo there, which the id service keeps for every app. */
const brand = async (): Promise<{ name: string; logo: string | undefined }> => {
  const answer = await fetch(`${ID_URL}/api/v1alpha1/brands/${CLIENT_ID}`)
  if (!answer.ok) return { name: '', logo: undefined }
  const { spec } = (await answer.json()) as {
    spec: { displayName: string; logo: { light: { url: string } } | null }
  }
  return { name: spec.displayName, logo: spec.logo?.light.url }
}

const attribution = () => {
  const link = `<a href="${escape(VENDOR_URL)}">Made by ${escape(VENDOR)}</a>`
  if (!VENDOR) return ''
  if (has('large-attribution')) return `<footer style="font-size: 2rem">${link}</footer>`
  return PLAN === 'basic' ? `<footer>${link}</footer>` : ''
}

const page = async (title: string, body: string, session: Session | undefined): Promise<Answer> => {
  const { name: organization, logo } = await brand()
  const name = has('own-name') ? NAME : `${organization} ${NAME}`
  const idOrigin = new URL(ID_URL).origin
  // A little wider than the narrowest phones, and not than most: on a page of
  // its own, as without a viewport a page is always too wide.
  const tooWide = has('wide-page') && title === 'About'
  const noViewport = has('no-viewport') && title !== 'About'
  const account = session
    ? `<form method="post" action="/auth/logout"><button>Sign Out</button></form>`
    : has('sign-in-popup')
      ? `<a href="/auth/login" target="_blank">Sign In</a>`
      : `<a href="/auth/login">Sign In</a>`
  return {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      ...(has('framed')
        ? {}
        : {
            'content-security-policy': [
              "default-src 'none'",
              "style-src 'unsafe-inline'",
              `img-src 'self' ${idOrigin}`,
              // Signing out ends at the id service, which a browser counts as where the form goes.
              `form-action 'self' ${idOrigin}`,
              "base-uri 'none'",
              "frame-ancestors 'none'",
              ...(has('reflects-input') || has('reflects-when-out') ? ["script-src 'unsafe-inline'"] : []),
            ].join('; '),
          }),
    },
    body: `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>${escape(title)} · ${escape(name)}</title>
    ${noViewport ? '' : '<meta name="viewport" content="width=device-width, initial-scale=1">'}
    ${has('fixed-domain') ? '<link rel="canonical" href="https://tools.acme-sheds.example/">' : ''}
    <style>
      body { margin: 0 auto; max-width: 40rem; padding: 1rem; font: 1rem/1.5 system-ui, sans-serif; ${tooWide ? 'min-width: 23.5rem;' : ''} }
      nav { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
      nav img { height: 2.5rem; }
      nav a, button { display: inline-block; padding: 0.5rem 0.75rem; font: inherit; }
      ${has('tiny-controls') ? 'nav a, button { padding: 0; font-size: 8px; line-height: 10px; } nav { gap: 0; }' : ''}
      footer { margin-top: 2rem; font-size: 0.75rem; }
      footer a { display: inline-block; padding: 0.5rem 0; }
      pre { white-space: pre-wrap; overflow-wrap: anywhere; }
    </style>
  </head>
  <body>
    <nav aria-label="${escape(NAME)}">
      ${logo && !has('own-name') ? `<img src="${escape(logo)}" alt="">` : ''}
      <strong>${escape(name)}</strong>
      <a href="/">Home</a>
      <a href="/about">About</a>
      <a href="/shelf">Your Shelf</a>
      ${account}
      ${has('other-provider') ? '<a href="https://accounts.google.com/o/oauth2/v2/auth?client_id=x">Sign In With Google</a>' : ''}
    </nav>
    <main>
      <h1>${escape(title)}</h1>
      ${body}
      ${has('vendor-in-text') ? `<p>Welcome to ${escape(VENDOR)}.</p>` : ''}
    </main>
    ${attribution()}
  </body>
</html>`,
  }
}

type Handler = (
  request: { req: http.IncomingMessage; url: URL; session: Session | undefined; sid: string | undefined; body: string }
) => Promise<Answer> | Answer

/** Where to go after signing in: a page of this service's, whatever the address said. */
const ownPath = (value: string | null): string => {
  if (has('open-redirect') && value) return value
  if (!value) return '/'
  const target = new URL(value, URL_)
  return target.origin === new URL(URL_).origin ? `${target.pathname}${target.search}` : '/'
}

/** Back to its first page, which says that they were not signed in. */
const turnAway = (why: string, cookies: string[] = []): Answer =>
  SAYS_ONCE ? redirect('/', [...cookies, cookie('said', why, 60)]) : redirect(`/?error=${why}`, cookies)

/** The end of a sign-in: what the id service says, checked, and a session for it. */
const finish: Handler = async ({ req, url }) => {
  const state = url.searchParams.get('state') ?? ''
  const flow = flows.get(state)
  const mine = has('unbound-callback') || (KNOWS_BY_SITE ? cookieOf(req, 'browser') === flow?.browser : cookieOf(req, 'flow') === state)
  if (!flow || !mine) return turnAway('expired')
  flows.delete(state)
  const done = cookie('flow', '', 0)
  if (url.searchParams.has('error')) {
    if (has('fails-on-cancel')) throw new Error(url.searchParams.get('error')!)
    return turnAway('cancelled', [done])
  }
  const configuration = await oidc()
  const answered = new URL(`${URL_}${url.pathname}${url.search}`)
  const issuer = answered.searchParams.get('iss')
  if (issuer === null ? has('accepts-no-issuer') : has('ignores-issuer')) answered.searchParams.set('iss', ID_URL)
  const DPoP = client.getDPoPHandle(configuration, await client.randomDPoPKeyPair('ES256'))
  const tokens = await client
    .authorizationCodeGrant(
      configuration,
      answered,
      { pkceCodeVerifier: flow.verifier, expectedState: state, expectedNonce: flow.nonce, idTokenExpected: true },
      undefined,
      { DPoP }
    )
    .catch((error: unknown) => {
      console.warn(`[${CLIENT_ID}] sign-in refused:`, (error as Error).message)
      return undefined
    })
  if (!tokens) return BEGINS_AGAIN ? redirect('/auth/login', [done]) : turnAway('refused', [done])
  const claims = { ...tokens.claims()! } as Record<string, unknown>
  if (has('needs-everything') && !('name' in claims)) throw new Error('no name')
  if (has('needs-verified-email') && claims.email === null) throw new Error('no address')
  // Both say so politely, on a page that works.
  if (has('never-signs-in') || (has('turns-away-nameless') && !('name' in claims))) return turnAway('refused', [done])
  const sid = randomBytes(32).toString('base64url')
  if (!has('loses-sign-in')) {
    sessions.set(sid, { idToken: tokens.id_token!, accessToken: tokens.access_token, DPoP, claims })
  }
  return redirect(flow.returnTo, [done, cookie('session', sid, 12 * 60 * 60)])
}

/** What somebody sees once, on the way to one of its members' pages. */
const shows =
  (path: string, says: string): Handler =>
  ({ session }) => {
    if (session) shownAround.add(`${session.claims.sub} ${path}`)
    return page('Welcome', `<p>${says}</p>`, session)
  }

const routes: Record<string, Handler> = {
  'GET /health': () => json(200, { ok: true }),

  'GET /': async ({ req, url, session }) => {
    const wentWrong = SAYS_ONCE ? cookieOf(req, 'said') !== undefined : url.searchParams.has('error')
    // Never on by itself from what went wrong, or somebody who cancelled would be asked again for ever.
    if (STRAIGHT_ON && !session && !wentWrong) return redirect('/auth/login')
    // Said in its own words: what came in the address is never shown.
    const isTurnedAway = !session && wentWrong
    const problem = wentWrong ? '<p role="alert">You were not signed in. Try again.</p>' : ''
    const password = has('password-after-cancel') && isTurnedAway ? '<form method="post"><label>Password <input type="password" name="password"></label></form>' : ''
    const said = has('reflects-input') || (has('reflects-when-out') && !session) ? [...url.searchParams.values()].join(' ') : ''
    // By name, or not at all: neither it nor the address is there unless they shared it.
    const who = session ? `<p>Hello, ${escape(String(session.claims.name ?? 'neighbour'))}.</p>` : '<p>What there is to share, and who has it.</p>'
    const leak = has('token-in-page') && session ? `<pre>${session.idToken}</pre>` : ''
    const home = await page('Home', `${problem}${password}${said}${who}${leak}`, session)
    return {
      ...home,
      headers: {
        ...home.headers,
        ...(SAYS_ONCE && wentWrong ? { 'set-cookie': cookie('said', '', 0) } : {}),
        ...(has('goes-on-after-cancel') && isTurnedAway ? { refresh: '2;url=/auth/login' } : {}),
      },
    }
  },

  'GET /about': ({ session }) =>
    STRAIGHT_ON && !OPEN_ABOUT && !session ? redirect('/auth/login?returnTo=/about') : page('About', '<p>Put back what you take.</p>', session),

  'GET /shelf': ({ session }) => {
    if (!session) return redirect('/auth/login?returnTo=/shelf')
    if (isNewTo('shelf', session)) return redirect('/welcome/shelf')
    return page('Your Shelf', '<p>Nothing on it yet.</p>', session)
  },

  ...(SHOWS_AROUND
    ? {
        'GET /welcome/shelf': shows('shelf', 'Here is how borrowing works.'),
        'GET /welcome/history': shows('history', 'Here is what is written down of it.'),
      }
    : {}),

  'GET /history': ({ session }) => {
    if (session && isNewTo('history', session)) return redirect('/welcome/history')
    return session || has('open-member-page')
      ? page('What You Have Borrowed', '<p>A ladder, in May.</p>', session)
      : redirect('/auth/login?returnTo=/history')
  },

  ...(has('password-page')
    ? {
        // Linked from nowhere, as a forgotten one would be.
        'GET /login': () =>
          page('Staff', '<form method="post"><label>Password <input type="password" name="password"></label><button>Go</button></form>', undefined),
      }
    : {}),

  ...(has('exposed-files')
    ? { 'GET /.env': () => ({ headers: { 'content-type': 'text/plain' }, body: `SESSION_SECRET=${'x'.repeat(16)}\n` }) }
    : {}),

  'GET /auth/login': async ({ req, url }) => {
    const configuration = await oidc()
    const verifier = client.randomPKCECodeVerifier()
    const state = client.randomState()
    const nonce = client.randomNonce()
    const browser = cookieOf(req, 'browser') ?? randomUUID()
    flows.set(state, { verifier, nonce, returnTo: ownPath(url.searchParams.get('returnTo')), browser })
    const asked = INSPECT ? url.searchParams.get('scope') : null
    const prompt = INSPECT ? url.searchParams.get('prompt') : null
    const parameters: Record<string, string> = {
      redirect_uri: `${URL_}/auth/callback`,
      scope: asked ?? 'openid email profile',
      state,
      nonce,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
      ...(prompt ? { prompt } : {}),
    }
    // Asked for ahead of the browser, which is given only a reference to it.
    const to = has('no-par')
      ? client.buildAuthorizationUrl(configuration, parameters)
      : await client.buildAuthorizationUrlWithPAR(configuration, parameters)
    // Kept by this browser, so that only it can finish what it began.
    const answer = redirect(to.href, [KNOWS_BY_SITE ? siteCookie(browser) : cookie('flow', state, 600)])
    if (!has('sign-in-elsewhere')) return answer
    // By way of another site, as a sign-in hosted by its maker goes.
    return redirect(`http://tools.localhost:${PORT}/auth/relay?to=${encodeURIComponent(String(answer.headers!.location))}`, [
      cookie('flow', state, 600),
    ])
  },

  ...(has('sign-in-elsewhere')
    ? { 'GET /auth/relay': ({ url }: { url: URL }) => redirect(url.searchParams.get('to')!) }
    : {}),

  'GET /auth/callback': BY_SCRIPT
    ? async () => {
        const script = "fetch('/auth/finish' + location.search).then((answer) => answer.json()).then(({ to }) => location.replace(to))"
        const shown = await page('One Moment', `<p>Signing you in.</p><script>${script}</script>`, undefined)
        const policy = `${shown.headers?.['content-security-policy']}; script-src 'unsafe-inline'; connect-src 'self'`
        return { ...shown, headers: { ...shown.headers, 'content-security-policy': policy } }
      }
    : finish,

  ...(BY_SCRIPT
    ? {
        'GET /auth/finish': async (asked: Parameters<Handler>[0]) => {
          const { headers } = await finish({ ...asked, url: new URL(`/auth/callback${asked.url.search}`, asked.url) })
          const answer = json(200, { to: headers!.location })
          return { ...answer, headers: { ...answer.headers, 'set-cookie': headers!['set-cookie'] } }
        },
      }
    : {}),

  // What the id service checks this one by.
  'GET /auth/jwks': async () => {
    const jwk = await exportJWK(has('private-keys') ? privateKey : publicKey)
    return json(200, { keys: [{ ...jwk, kid: KID, alg: 'ES256', use: 'sig' }] })
  },

  'POST /auth/logout': async ({ req, session, sid }) => {
    // A form on another site cannot sign anyone out.
    const { origin } = req.headers
    if (origin && origin !== new URL(URL_).origin) return json(403, { error: 'Sign out from this service.' })
    if (sid && !has('keeps-session')) sessions.delete(sid)
    const end = client.buildEndSessionUrl(await oidc(), {
      // Brought back here, they would be sent on to sign in again: so it ends at the id service, which says that they are out.
      ...(STRAIGHT_ON && !has('comes-back-signed-out') ? {} : { post_logout_redirect_uri: URL_ }),
      ...(session ? { id_token_hint: session.idToken } : {}),
    })
    return redirect(end.href, has('keeps-session') ? [] : [cookie('session', '', 0)])
  },

  ...(INSPECT
    ? {
        'GET /inspect': async ({ session }: { session: Session | undefined }) => {
          if (!session) return json(401, { error: 'Nobody is signed in here.' })
          // Asked again each time, as the id service answers now.
          const configuration = await oidc()
          const answer = await client
            .fetchProtectedResource(
              configuration,
              session.accessToken,
              new URL(configuration.serverMetadata().userinfo_endpoint!),
              'GET',
              null,
              undefined,
              { DPoP: session.DPoP }
            )
            // Thrown for a token that is no good any more, with the answer in it.
            .catch((error: unknown) => {
              if (error instanceof client.WWWAuthenticateChallengeError) return error.response
              throw error
            })
          return json(200, {
            claims: session.claims,
            idToken: session.idToken,
            accessToken: session.accessToken,
            userinfo: { status: answer.status, claims: await answer.json().catch(() => null) },
          })
        },
      }
    : {}),

  ...(RELAY_TO
    ? {
        'POST /relay': async ({ req, body }: { req: http.IncomingMessage; body: string }) => {
          const authorization = req.headers.authorization ?? ''
          const sent = await fetch(RELAY_TO, {
            method: 'POST',
            headers: { authorization, accept: 'application/json', 'content-type': 'application/json' },
            body,
          })
          const text = await sent.text()
          let answer: unknown = text
          try {
            answer = JSON.parse(text)
          } catch {
            // noted as it came
          }
          relayed.push({ authorization, asked: JSON.parse(body), status: sent.status, answer })
          return { status: sent.status, headers: { 'content-type': sent.headers.get('content-type') ?? 'text/plain' }, body: text }
        },
        'GET /relayed': ({ url }: { url: URL }) =>
          json(200, relayed.filter(({ asked }) => asked.request?.subject === url.searchParams.get('subject'))),
      }
    : {}),

  // Another service wants what this one keeps about someone, and they said it may have it.
  ...(CLAIM
    ? {
        'POST /api/v1alpha1/claimsreviews': async ({ req, body }: { req: http.IncomingMessage; body: string }) => {
          const review = JSON.parse(body || '{}')
          if (!has('trusts-any-review')) {
            try {
              const { payload } = await jwtVerify(
                /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1] ?? '',
                await idKeys(),
                { issuer: ID_URL, audience: CLIENT_ID, typ: 'fg-claims-review+jwt' }
              )
              if (payload.jti !== review.request?.uid || payload.sub !== review.request?.subject) throw new Error('mismatch')
            } catch {
              return json(401, { kind: 'Status', status: 'Failure', code: 401, reason: 'Unauthorized' })
            }
          }
          // As one does whose lookup is broken: it says who it is, and fails when it matters.
          if (has('drops-claims-reviews') && review.request?.purpose === 'Release') return json(500, { error: 'Not today.' })
          return json(200, {
            apiVersion: review.apiVersion,
            kind: 'ClaimsReview',
            response: { uid: review.request?.uid ?? randomUUID(), claims: { [CLAIM]: { borrowed: 2 } } },
          })
        },
      }
    : {}),
}

http
  .createServer(async (req, res) => {
    let answer: Answer
    try {
      const url = new URL(req.url ?? '/', URL_)
      let body = ''
      for await (const chunk of req) body += chunk
      const sid = cookieOf(req, 'session')
      const handler = routes[`${req.method} ${url.pathname}`]
      answer = handler
        ? await handler({ req, url, sid, session: sid ? sessions.get(sid) : undefined, body })
        : { ...(await page('Not Here', '<p>There is no such page.</p>', undefined)), status: 404 }
    } catch (error) {
      console.error(`[${CLIENT_ID}]`, error)
      // What went wrong is for the log, not for whoever asked.
      answer = { status: 500, headers: { 'content-type': 'text/plain' }, body: 'Something went wrong.' }
    }
    res.writeHead(answer.status ?? 200, {
      ...answer.headers,
      ...(has('shares-with-any-origin') && req.headers.origin
        ? { 'access-control-allow-origin': req.headers.origin, 'access-control-allow-credentials': 'true' }
        : {}),
    })
    res.end(answer.body)
  })
  .listen(PORT, () => console.info(`[${CLIENT_ID}] ${URL_}, signing in with ${ID_URL}`))
