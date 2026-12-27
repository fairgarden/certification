import { expect, test, type Page } from '@playwright/test'
import { arriveAt, asking, consentFor, enter, givenToHarvest, join, newPerson, scope } from '../../people.ts'
import { deployment } from '../../running.ts'

/**
 * Three services, and one person between them: members keeps the membership,
 * Harvest wants to know of it, and the id service asks the person, and then
 * members, each time.
 */

const { id, members, harvest } = deployment
const asked = asking('openid membership')

const becomeMember = async (page: Page) => {
  await enter(page, members)
  await join(page)
}

test('what members keeps reaches another service, once its owner has seen it and said so', async ({ page }) => {
  await newPerson(page, 'shares')
  await becomeMember(page)

  await page.goto(`${harvest.url}${harvest.signIn}${asked}`)
  await expect(consentFor(page, harvest)).toBeVisible()
  await expect(page.getByText('From Members')).toBeVisible()
  // Never agreed to for them.
  await expect(scope(page, 'Membership')).not.toBeChecked()
  await scope(page, 'Membership').check()
  await page.getByRole('button', { name: 'Allow' }).click()
  await arriveAt(page, harvest)

  // A name is the id service's to give, with their profile.
  const membership = { status: 'active', since: expect.any(String), roles: [] }
  const given = await givenToHarvest(page)
  expect(given.claims.membership).toEqual(membership)
  expect(given.userinfo).toMatchObject({ status: 200, claims: { membership } })
})

test('what someone did not choose to share is not shared, with the claim or without it', async ({ page }) => {
  await newPerson(page, 'declines')
  await becomeMember(page)
  await enter(page, harvest, { query: asked })
  const given = await givenToHarvest(page)
  expect(given.claims).not.toHaveProperty('membership')
  expect(given.userinfo.claims).not.toHaveProperty('membership')
})

test('a service with the right to ask learns nothing of someone who is not a member', async ({ page }) => {
  await newPerson(page, 'stranger')
  await enter(page, harvest, { query: asked, share: 'everything' })
  expect((await givenToHarvest(page)).claims).not.toHaveProperty('membership')
})

test('a service sees what members says now, not what it said when they signed in', async ({ page }) => {
  await newPerson(page, 'changes')
  await enter(page, harvest, { query: asked, share: 'everything' })
  expect((await givenToHarvest(page)).userinfo.claims).not.toHaveProperty('membership')

  await becomeMember(page)
  expect((await givenToHarvest(page)).userinfo.claims).toMatchObject({ membership: { status: 'active' } })
})

test('a service is told the name somebody prefers, and their legal one only where they choose to share it', async ({ page }) => {
  await newPerson(page, 'prefers', { name: 'Robin Fullname', preferredName: 'Robin F.' })
  await enter(page, harvest)
  const usual = await givenToHarvest(page)
  expect(usual.claims).toMatchObject({ name: 'Robin F.' })
  expect(JSON.stringify(usual)).not.toContain('Fullname')

  await page.goto(`${harvest.url}${harvest.signIn}${asking('openid profile legal_name')}`)
  await expect(consentFor(page, harvest)).toBeVisible()
  // Never agreed to for them.
  await expect(scope(page, 'Legal name')).not.toBeChecked()
  await scope(page, 'Legal name').check()
  await page.getByRole('button', { name: 'Allow' }).click()
  await arriveAt(page, harvest)
  expect((await givenToHarvest(page)).claims).toMatchObject({ name: 'Robin F.', legal_name: 'Robin Fullname', legal_name_verified: false })
})

test('a service that asks for a legal name is not told it unless its owner says so', async ({ page }) => {
  await newPerson(page, 'withholds', { name: 'Robin Fullname', preferredName: 'Robin F.' })
  await enter(page, harvest, { query: asking('openid profile legal_name') })
  const given = await givenToHarvest(page)
  expect(given.claims).toMatchObject({ name: 'Robin F.' })
  expect(JSON.stringify(given)).not.toContain('Fullname')
})

test('access taken back at the id service is gone at once', async ({ page }) => {
  await newPerson(page, 'withdraws')
  await enter(page, harvest)
  expect((await givenToHarvest(page)).userinfo.status).toBe(200)

  await page.goto(`${id.url}/account/sharing`)
  const listed = page.getByRole('main').getByRole('listitem').filter({ hasText: harvest.name })
  await listed.getByRole('button', { name: 'Remove Access' }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Remove Access' }).click()
  await expect(listed).toHaveCount(0)

  expect((await givenToHarvest(page)).userinfo.status).toBe(401)
  await page.goto(`${harvest.url}${harvest.signIn}`)
  await expect(consentFor(page, harvest)).toBeVisible()
})

test('a token that leaks is of no use without the key it was given to', async ({ page, request }) => {
  await newPerson(page, 'leaks')
  await enter(page, harvest)
  const { accessToken, userinfo } = await givenToHarvest(page)
  // Harvest can use it, and only Harvest.
  expect(userinfo.status).toBe(200)
  const { userinfo_endpoint: endpoint } = await (
    await request.get(`${id.url}/.well-known/openid-configuration`)
  ).json()
  for (const scheme of ['Bearer', 'DPoP']) {
    const answer = await request.get(endpoint, { headers: { authorization: `${scheme} ${accessToken}` } })
    expect(answer.status(), scheme).toBeGreaterThanOrEqual(400)
    expect(await answer.text(), scheme).not.toContain('"sub"')
  }
})

test('a token from the id service is only good for what it was made for', async ({ page, request }) => {
  await newPerson(page, 'tokens')
  await enter(page, harvest)
  const { idToken } = await givenToHarvest(page)

  // Signed with the very key members trusts to ask about its members, for something else.
  const answer = await request.post(`${members.url}/api/v1alpha1/claimsreviews`, {
    headers: { authorization: `Bearer ${idToken}` },
    data: { apiVersion: 'id.fairgarden.org/v1alpha1', kind: 'ClaimsReview', request: {} },
  })
  expect(answer.status()).toBe(401)
})
