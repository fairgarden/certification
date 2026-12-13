import { expect, test } from '@playwright/test'
import { eachPageEitherWay, expectNone, open, pageAt } from '../../pages.ts'
import { answerConsent, arriveAt, consentFor, newPerson, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { id, domain } = deployment

/**
 * The domain it is on was made up for this run, so an app that works here
 * works on any: it cannot have had this one written into it.
 */
test.describe('custom domain', { tag: tagOf('custom-domain') }, () => {
  test('serves its pages at the domain it is given, and says they are there', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'at-home')
    await settleIn(page, app)
    const { origin } = new URL(app.url)

    for (const path of app.pages) {
      await open(page, pageAt(app, path))
      expect(new URL(page.url()).origin, `${path} is served there, rather than sent somewhere else`).toBe(origin)
    }

    const wrong = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
      // Where the page says it is, to a search engine or to whoever it is shared with.
      const own = await opened
        .locator('link[rel~=canonical], meta[property="og:url"], meta[name="twitter:url"]')
        .evaluateAll((elements) => elements.map((element) => element.getAttribute('href') ?? element.getAttribute('content') ?? ''))
      for (const address of own) {
        if (new URL(address, url).origin !== origin) wrong.add(`${url} says it is at ${address}`)
      }
      const links = await opened.locator('a[href], form[action]').evaluateAll((elements) =>
        elements.map((element) => {
          const { href, action } = element as unknown as Record<string, unknown>
          return String(href ?? action)
        })
      )
      for (const link of links) {
        if (!/^https?:/.test(link)) continue
        const { hostname, origin: to } = new URL(link)
        // Another machine's idea of this one: an address left from development.
        const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(hostname)
        const before = hostname.endsWith('.vercel.app') || hostname.endsWith('.netlify.app')
        if (local || (before && to !== origin)) wrong.add(`${url} links to ${link}`)
      }
    })
    expectNone(wrong, 'It has an address other than the one it is served at')
  })

  test('signs people in without taking them anywhere but the id service', async ({ page, context }) => {
    const allowed = [app.url, id.url].map((url) => new URL(url).origin)
    await newPerson(page, 'stays')
    const before = new Set((await context.cookies()).map(({ name, domain }) => `${name} ${domain}`))
    const visited = new Set<string>()
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) visited.add(new URL(request.url()).origin)
    })
    await page.goto(`${app.url}${app.signIn}`)
    await expect(consentFor(page, app)).toBeVisible()
    await answerConsent(page, 'as offered')
    await arriveAt(page, app)
    await open(page, pageAt(app, app.memberPages[0]))
    expectNone(
      [...visited].filter((origin) => !allowed.includes(origin)),
      'On the way in, it takes people to'
    )

    const elsewhere = (await context.cookies())
      .filter(({ name, domain }) => !before.has(`${name} ${domain}`))
      .filter((cookie) => cookie.domain.replace(/^\./, '') !== domain && !cookie.domain.endsWith(`.${domain}`))
    expectNone(
      elsewhere.map((cookie) => `${cookie.name} on ${cookie.domain}`),
      'It leaves cookies on other sites'
    )
  })
})
