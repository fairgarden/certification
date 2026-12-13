import { devices, expect, test } from '@playwright/test'
import { eachPageEitherWay, expectNone, smallTargets } from '../../pages.ts'
import { answerConsent, arriveAt, consentFor, newPerson, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified } from '../../running.ts'

const app = certified()

const { defaultBrowserType: _, ...phone } = devices['Pixel 7']
test.use({
  ...phone,
  // A narrow one, still common. The screen as well as the page, which is
  // wider than it when it has no viewport of the device's width.
  viewport: { width: 360, height: 740 },
  screen: { width: 360, height: 740 },
  // As Android says it is a web view in some other app, which has no tabs.
  userAgent: phone.userAgent.replace('Chrome/', 'Version/4.0 Chrome/').replace('; Pixel 7', '; Pixel 7; wv'),
})

test.describe('mobile', { tag: tagOf('mobile') }, () => {
  test('fits a phone, and can be zoomed', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'phone')
    await settleIn(page, app)
    const problems = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
      const viewport = await opened.evaluate(
        () => document.querySelector<HTMLMetaElement>('meta[name=viewport]')?.content ?? ''
      )
      if (!/width\s*=\s*device-width/.test(viewport)) problems.add(`${url} has no viewport of the device’s width`)
      const most = /maximum-scale\s*=\s*([\d.]+)/.exec(viewport)
      if (/user-scalable\s*=\s*(no|0)/.test(viewport) || (most && Number(most[1]) < 2)) {
        problems.add(`${url} cannot be zoomed`)
      }
      const over = await opened.evaluate(() => document.scrollingElement!.scrollWidth - screen.width)
      if (over > 1) problems.add(`${url} is ${over}px wider than the screen`)
    })
    expectNone(problems, 'It does not fit a phone')
  })

  test('has controls a finger can hit', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'finger')
    await settleIn(page, app)
    const small = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
      for (const target of await smallTargets(opened)) small.add(`${target} on ${url}`)
    })
    expectNone(small, 'It has controls smaller than 24 by 24, with another beside them')
  })

  test('signs people in inside a web view, which has no other window', async ({ page, context }) => {
    await newPerson(page, 'web-view')
    const windows: string[] = []
    context.on('page', (opened) => windows.push(opened.url()))
    await page.goto(app.url)

    // Any way in it offers goes there in the same window, as one in a web view has to.
    const ways = await page.locator('a[target]:not([target=_self]), form[target]:not([target=_self])').evaluateAll((elements) =>
      elements.map((element) => {
        const { href, action } = element as unknown as Record<string, unknown>
        return String(href ?? action)
      })
    )
    expectNone(
      ways.filter((way) => way.startsWith(`${app.url}${app.signIn}`)),
      'It opens another window to sign in, at'
    )

    await page.goto(`${app.url}${app.signIn}`)
    await expect(consentFor(page, app)).toBeVisible()
    await answerConsent(page, 'as offered')
    await arriveAt(page, app)
    expectNone(windows, 'It opened another window, at')
  })
})
