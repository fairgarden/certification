import { expect, test } from '@playwright/test'
import { asksForPassword, LIKELY_WAYS_IN, otherAccounts } from '../../checks.ts'
import { eachPageEitherWay, expectNone } from '../../pages.ts'
import { isAt, newPerson, readsEnglish, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { id } = deployment

test.describe('OIDC only', { tag: tagOf('oidc-only') }, () => {
  test('asks for a password on no page', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'no-password')
    await settleIn(page, app)
    const asking: string[] = []
    await eachPageEitherWay(
      page,
      browser,
      app,
      async (opened, { url }, who) => {
        if (await asksForPassword(opened)) asking.push(`${url}, ${who}`)
      },
      { extra: LIKELY_WAYS_IN }
    )
    expectNone(asking, 'It asks for a password on')
  })

  test('asks the id service ahead of the browser, as FAPI 2.0 has it', async ({ page }) => {
    await readsEnglish(page.context())
    const sent = page.waitForRequest((request) => request.isNavigationRequest() && isAt(request.url(), id))
    // However it gets there: by a redirect, or by a script once it has loaded.
    await page.goto(`${app.url}${app.signIn}`)
    const request = new URL((await sent).url())
    const { authorization_endpoint: endpoint } = await (
      await page.request.get(`${id.url}/.well-known/openid-configuration`)
    ).json()
    expect(`${request.origin}${request.pathname}`, 'where it sends the browser').toBe(endpoint)
    expect(
      Object.fromEntries(request.searchParams),
      'What the browser carries should be a reference to a request pushed ahead of it (PAR)'
    ).toMatchObject({
      client_id: app.clientId,
      request_uri: expect.stringMatching(/^urn:ietf:params:oauth:request_uri:/),
    })
    // It takes no request that was not signed with the app's own key, for a
    // code, with PKCE and an address it knows: so this one was.
    await expect(
      page.getByRole('heading', { name: `Sign in to ${app.name}`, exact: true }),
      'the id service takes the request'
    ).toBeVisible()
  })

  test('offers no other account to sign in with', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'one-way-in')
    await settleIn(page, app)
    const offered = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
      for (const lead of await otherAccounts(opened)) offered.add(`${lead} on ${url}`)
    })
    expectNone(offered, 'It offers another account to sign in with')
  })
})
