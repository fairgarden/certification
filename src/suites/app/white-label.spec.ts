import { expect, test } from '@playwright/test'
import { eachPageEitherWay, expectNone, mentions, open, openTurnedAway, pageAt, problemsWithAttribution } from '../../pages.ts'
import { isAt, newPerson, readsEnglish, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { organization } = deployment

test.describe('white-label', { tag: tagOf('white-label') }, () => {
  test('goes by the organization’s name', async ({ page }) => {
    test.slow()
    // What the id service says the site is called: a name made up for this run.
    await readsEnglish(page.context())
    const expectNamed = async (where: string) => {
      const title = await page.title()
      const named = page.getByText(organization, { exact: false }).or(page.getByRole('img', { name: organization }))
      expect(title.includes(organization) || (await named.count()) > 0, `${where} does not say ${organization}`).toBe(true)
    }
    const elsewhere: string[] = []
    for (const path of app.pages) {
      await open(page, pageAt(app, path))
      if (isAt(page.url(), app)) await expectNamed(path)
      else elsewhere.push(path)
    }
    await newPerson(page, 'name')
    if (await openTurnedAway(page, app)) await expectNamed('its page for a sign-in that went wrong')
    if (elsewhere.length === 0) return
    // Sent straight to the id service, whose pages have the name in any case: so the app's are looked at from inside.
    await settleIn(page, app)
    for (const path of elsewhere) {
      await open(page, pageAt(app, path))
      expect(isAt(page.url(), app), `${path} opens for someone signed in`).toBe(true)
      await expectNamed(path)
    }
  })

  test(
    app.plan === 'basic'
      ? 'names its maker nowhere but in a small line in the footer'
      : 'names its maker nowhere',
    async ({ page, browser }) => {
      test.slow()
      await newPerson(page, 'whose')
      await settleIn(page, app)
      const problems = new Set<string>()
      await eachPageEitherWay(page, browser, app, async (opened, { url }) => {
        const found = await mentions(opened, app.vendor)
        const wrong =
          app.plan === 'basic'
            ? problemsWithAttribution(found)
            : found.map(({ kind, text }) => `${kind} “${text}”`)
        for (const problem of wrong) problems.add(`${problem}, on ${url}`)
      })
      expectNone(problems, 'It names its maker')
    }
  )
})
