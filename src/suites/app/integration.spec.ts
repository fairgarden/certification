import { expect, test, type Page } from '@playwright/test'
import { expectNone, expectSignedOut, landingOf, open } from '../../pages.ts'
import { answerConsent, arriveAt, asking, consentFor, enter, givenToHarvest, isAt, newPerson } from '../../people.ts'
import { reviewsOf, scopesOf } from '../../reviews.ts'
import { tagOf } from '../../requirements.ts'
import { certified, deployment } from '../../running.ts'

const app = certified()
const { id, harvest } = deployment

interface Answered {
  response: { claims: Record<string, unknown> }
}

/** That a page is one, and not what is left when something broke. */
const expectWorking = async (page: Page, message: string) => {
  expect((await page.reload())!.status(), message).toBeLessThan(400)
}

test.describe('integration', { tag: tagOf('integration') }, () => {
  test('signs people in through the id service', async ({ page }) => {
    await newPerson(page, 'signs-in')
    const stranger = await landingOf(page, app)
    await page.goto(`${app.url}${app.signIn}`)
    await expect(consentFor(page, app), 'the id service asks what to share with it').toBeVisible()
    await answerConsent(page, 'as offered')
    await arriveAt(page, app)
    await expectWorking(page, 'where it puts people who have signed in')
    expect(await landingOf(page, app), `${app.memberPages[0]} opens for them, which it did not before`).not.toBe(stranger)

    // Known from now on: straight in, with nothing to answer.
    await page.goto(`${app.url}${app.signIn}`)
    await arriveAt(page, app)

    await page.goto(id.url)
    await expect(page.getByRole('main').getByRole('link', { name: app.name, exact: true })).toHaveAttribute('href', app.url)
  })

  test('lets in someone who shares nothing but their account ID', async ({ page }) => {
    await newPerson(page, 'private')
    const stranger = await landingOf(page, app)
    await enter(page, app, { share: 'nothing' })
    await expectWorking(page, 'where it puts someone it knows nothing about')
    expect(await landingOf(page, app), 'it knows they are signed in').not.toBe(stranger)
  })

  test('lets in someone who has not verified their email address', async ({ page }) => {
    // The service is told so, and given null for the address.
    await newPerson(page, 'unverified', { verified: false })
    const stranger = await landingOf(page, app)
    await enter(page, app, { share: 'everything' })
    await expectWorking(page, 'where it puts someone with no address it can use')
    expect(await landingOf(page, app), 'it knows they are signed in').not.toBe(stranger)
  })

  test('copes with someone who changes their mind at the id service', async ({ page }) => {
    await newPerson(page, 'cancels')
    const stranger = await landingOf(page, app)
    await page.goto(`${app.url}${app.signIn}`)
    await expect(consentFor(page, app)).toBeVisible()
    await page.getByRole('button', { name: 'Cancel' }).click()
    await arriveAt(page, app)
    await expectWorking(page, 'where it puts someone who cancelled')
    expect(isAt(page.url(), app), 'it does not send them straight back').toBe(true)
    expect(await landingOf(page, app), 'nobody is signed in').toBe(stranger)
  })

  test('signs people out, there and at the id service', async ({ page }) => {
    await newPerson(page, 'signs-out')
    await enter(page, app)
    const member = await landingOf(page, app)
    await open(page, app.url)
    const address = `${app.url}${app.signOut.path}`
    if (app.signOut.method === 'GET') await page.goto(address)
    else {
      // As its own button would: from one of its pages.
      await page.evaluate((action) => {
        const form = Object.assign(document.createElement('form'), { method: 'post', action })
        document.body.append(form)
        form.submit()
      }, address)
    }
    await expect(page.getByRole('heading', { name: 'Sign out?' }), 'the id service asks whether to').toBeVisible()
    await page.getByRole('button', { name: 'Sign Out' }).click()
    await arriveAt(page, app)
    await expectSignedOut(page, app, member, 'nobody is signed in any more')
    await page.goto(`${app.url}${app.signIn}`)
    await expect(page.getByRole('heading', { name: `Sign in to ${app.name}` }), 'the id service asks who it is').toBeVisible()
  })

  test('answers the id service for the claims it keeps', async ({ page }) => {
    test.skip(app.claims === undefined, 'it supplies no claims')
    await newPerson(page, 'claims')
    await enter(page, app)

    // Somebody else's service wants them, and they say yes.
    await enter(page, harvest, { query: asking(`openid ${scopesOf(app).join(' ')}`), share: 'everything' })
    const { claims } = await givenToHarvest(page)
    const reviews = await reviewsOf(page, String(claims.sub))
    expect(reviews.length, 'it was asked').toBeGreaterThan(0)
    for (const { asked, status, answer } of reviews) {
      expect(status, 'what it answered a signed ClaimsReview').toBe(200)
      expect(answer).toMatchObject({ kind: 'ClaimsReview', response: { uid: asked.request.uid, claims: expect.any(Object) } })
      // Any other would be dropped, so it is there by mistake.
      const given = Object.keys((answer as Answered).response.claims)
      expectNone(
        given.filter((name) => !asked.request.claims.includes(name)),
        'It answers with claims nobody asked for'
      )
    }
  })
})
