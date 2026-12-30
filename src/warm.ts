import { deployment } from './running.ts'

/** How long an app may take, once it is listening, before it has anything to say. */
const ENOUGH = 60_000
/** And how long for one answer: a request it took too early may never have one. */
const AT_ONCE = 10_000

/**
 * Wait until the app being certified answers for itself: it may listen before it
 * is ready to. Wherever it sends the browser is not followed, as that may be to
 * sign in, which is for a check to find fault with. Some answer 404 until their
 * pages are there. One that never answers well is left to the checks too: they
 * say what is wrong with it.
 */
export default async (): Promise<void> => {
  const { app } = deployment
  if (!app) return
  const until = Date.now() + ENOUGH
  for (let left = ENOUGH; left > 0; left = until - Date.now()) {
    const signal = AbortSignal.timeout(Math.min(AT_ONCE, left))
    const status = await fetch(`${app.url}${app.pages[0]}`, { redirect: 'manual', signal }).then(
      (answer) => answer.status,
      () => undefined
    )
    if (status !== undefined && status < 500 && status !== 404) return
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}
