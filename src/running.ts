import { readFileSync } from 'node:fs'
import type { App, Deployment } from './deployment.ts'
import { DEPLOYMENT_ENV } from './handover.ts'

const file = process.env[DEPLOYMENT_ENV]
if (!file) throw new Error('Run these tests with `fg-certify`, which builds and starts what they need.')

/** What the tests are running against. */
export const deployment = JSON.parse(readFileSync(file, 'utf8')) as Deployment

/** The app being certified. */
export const certified = (): App => {
  if (!deployment.app) throw new Error('There is no app to certify: use `fg-certify app`.')
  return deployment.app
}
