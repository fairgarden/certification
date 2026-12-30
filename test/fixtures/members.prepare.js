/** Signing in to members is not joining it, and only a member has the pages past that. */
export default async ({ page, url }) => {
  await page.goto(url)
  await page.getByRole('button', { name: 'Join' }).click()
  await page.getByRole('link', { name: 'See Your Status' }).waitFor()
}
