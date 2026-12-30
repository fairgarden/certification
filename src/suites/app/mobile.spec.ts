import { expect, test } from '@playwright/test'
import { fitProblems, PHONE } from '../../checks.ts'
import { eachPageEitherWay, expectNone, openTurnedAway, smallTargets } from '../../pages.ts'
import { answerConsent, arriveAt, consentFor, newPerson, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified } from '../../running.ts'

const app = certified()

test.use(PHONE)

test.describe('mobile', { tag: tagOf('mobile') }, () => {
  test('fits a phone, and can be zoomed', async ({ page, browser }) => {
    test.slow()
    await newPerson(page, 'phone')
    await settleIn(page, app)
    const problems = new Set<string>()
    await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
      for (const problem of await fitProblems(opened)) problems.add(`${url} ${problem}`)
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

    // Any way in it offers goes there in the same window, as one in a web view has to.
    const ways = () =>
      page.locator('a[target]:not([target=_self]), form[target]:not([target=_self])').evaluateAll((elements) =>
        elements.map((element) => {
          const { href, action } = element as unknown as Record<string, unknown>
          return String(href ?? action)
        })
      )
    await page.goto(app.url)
    const offered = await ways()
    // And where they turned back: one that sends everybody straight on has no other.
    if (await openTurnedAway(page, app)) offered.push(...(await ways()))
    expectNone(
      offered.filter((way) => way.startsWith(`${app.url}${app.signIn}`)),
      'It opens another window to sign in, at'
    )

    await page.goto(`${app.url}${app.signIn}`)
    await expect(consentFor(page, app)).toBeVisible()
    await answerConsent(page, 'as offered')
    await arriveAt(page, app)
    expectNone(windows, 'It opened another window, at')
  })
})
