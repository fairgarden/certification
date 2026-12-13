import { expect, test } from '@playwright/test'
import { eachPageEitherWay, expectNone, mentions, open, pageAt, problemsWithAttribution } from '../../pages.ts'
import { newPerson, readsEnglish, settleIn } from '../../people.ts'
import { tagOf } from '../../requirements.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { organization } = deployment

test.describe('white-label', { tag: tagOf('white-label') }, () => {
  test('goes by the organization’s name', async ({ page }) => {
    // What the id service says the site is called: a name made up for this run.
    await readsEnglish(page.context())
    for (const path of app.pages) {
      await open(page, pageAt(app, path))
      const title = await page.title()
      const named = page.getByText(organization, { exact: false }).or(page.getByRole('img', { name: organization }))
      expect(title.includes(organization) || (await named.count()) > 0, `${path} does not say ${organization}`).toBe(true)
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
