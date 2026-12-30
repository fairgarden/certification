import path from 'node:path'
import { defineConfig, devices } from '@playwright/test'
import { OUT_ENV, SUITE_ENV } from './handover.ts'
import { deployment } from './running.ts'

/** For `fg-certify`, which says which suite and against what. */

const suite = process.env[SUITE_ENV] ?? 'distribution'
const out = process.env[OUT_ENV] ?? 'certification-report'
const ci = Boolean(process.env.CI)

export default defineConfig({
  testDir: path.join(import.meta.dirname, 'suites', suite),
  testMatch: '*.spec.js',
  outputDir: path.join(out, 'traces'),
  // Everyone in a test is new, so the tests can share the servers.
  fullyParallel: true,
  workers: ci ? 2 : 3,
  // Never in certifying: something that works every other time does not work.
  retries: ci && suite === 'distribution' ? 1 : 0,
  forbidOnly: ci,
  reporter: [['list'], [path.join(import.meta.dirname, 'reporter.js')]],
  timeout: 90_000,
  expect: { timeout: 10_000 },
  // Without a limit of its own, a button that never comes is waited for until
  // the test runs out, and said to be slow rather than missing.
  use: { trace: 'retain-on-failure', actionTimeout: 15_000, navigationTimeout: 30_000 },
  projects: [{ name: deployment.mode, use: { ...devices['Desktop Chrome'] } }],
  // One after another, so each finds the ones before it up.
  globalSetup: path.join(import.meta.dirname, 'warm.js'),
  webServer: deployment.servers.map(({ name, command, cwd, env, ready }) => ({
    name,
    command,
    cwd,
    env,
    ...(typeof ready === 'number' ? { port: ready } : { url: ready }),
    timeout: 120_000,
    // One left running may be another build, or have another's people in it.
    reuseExistingServer: false,
  })),
})
