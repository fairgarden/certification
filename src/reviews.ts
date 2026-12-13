import type { Page } from '@playwright/test'
import type { App } from './deployment.ts'
import { deployment } from './running.ts'

/**
 * What the id service asked the app for, and what it answered. The id service
 * leaves out the claims of a service that does not answer, and lets people sign
 * in without them, so no page says whether it did: instead its reviews of this
 * app go by way of Harvest, which passes them on as they are and notes both.
 */
export interface Review {
  authorization: string
  asked: { request: { uid: string; subject: string; claims: string[] } }
  status: number
  answer: unknown
}

/** Every review of someone, oldest first. */
export const reviewsOf = async (page: Page, subject: string): Promise<Review[]> =>
  (await page.request.get(`${deployment.harvest.url}/relayed?${new URLSearchParams({ subject })}`)).json()

/** Where the app answers them. */
export const reviewsAt = (app: App): string => `${app.url}/api/v1alpha1/claimsreviews`

/** The scopes it supplies: `tickets:tickets,seats` is one, `tickets`. */
export const scopesOf = (app: App): string[] =>
  (app.claims ?? '')
    .split(/[\s;]+/)
    .filter(Boolean)
    .map((group) => group.split(':')[0])
