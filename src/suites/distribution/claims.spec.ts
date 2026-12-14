import { expect, test, type Page } from '@playwright/test'
import { arriveAt, asking, consentFor, enter, givenToHarvest, newPerson, scope } from '../../people.ts'
import { deployment } from '../../running.ts'

/**
 * Three services, and one person between them: members keeps the membership,
 * Harvest wants to know of it, and the id service asks the person, and then
 * members, each time.
 */

const { id, members, harvest } = deployment
const asked = asking('openid membership')

const join = async (page: Page, nickname?: string) => {
  await enter(page, members)
  await page.getByRole('button', { name: 'Join' }).click()
  await expect(page.getByRole('heading', { name: 'Membership' })).toBeVisible()
  if (nickname) await rename(page, nickname)
}

const rename = async (page: Page, nickname: string) => {
  await page.goto(`${members.url}/profile`)
  await page.getByLabel('Nickname').fill(nickname)
  await page.getByRole('button', { name: 'Save Profile' }).click()
  await expect(page.getByRole('region', { name: 'Notifications' }).getByText('Saved.')).toBeVisible()
}

test('what members keeps reaches another service, once its owner has seen it and said so', async ({ page }) => {
  await newPerson(page, 'shares')
  await join(page, 'Sprout')

  await page.goto(`${harvest.url}${harvest.signIn}${asked}`)
  await expect(consentFor(page, harvest)).toBeVisible()
  await expect(page.getByText('From Members')).toBeVisible()
  await expect(page.getByText('Sprout', { exact: false })).toBeVisible()
  // Never agreed to for them.
  await expect(scope(page, 'Membership')).not.toBeChecked()
  await scope(page, 'Membership').check()
  await page.getByRole('button', { name: 'Allow' }).click()
  await arriveAt(page, harvest)

  const membership = { status: 'active', since: expect.any(String), roles: [], nickname: 'Sprout' }
  const given = await givenToHarvest(page)
  expect(given.claims.membership).toEqual(membership)
  expect(given.userinfo).toMatchObject({ status: 200, claims: { membership } })
})

test('what someone did not choose to share is not shared, with the claim or without it', async ({ page }) => {
  await newPerson(page, 'declines')
  await join(page)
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
  await join(page, 'Bramble')
  await enter(page, harvest, { query: asked, share: 'everything' })
  expect((await givenToHarvest(page)).claims).toMatchObject({ membership: { nickname: 'Bramble' } })

  await rename(page, 'Thistle')
  expect((await givenToHarvest(page)).userinfo.claims).toMatchObject({ membership: { nickname: 'Thistle' } })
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
