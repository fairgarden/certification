import { writeFileSync } from 'node:fs'
import type { FullConfig, Reporter, Suite, TestCase } from '@playwright/test/reporter'
import { REQUIREMENTS, tagOf } from './requirements.ts'
import { CHECKS_ENV, PARTIAL } from './handover.ts'
import type { Check } from './report.ts'

/** Without the colors a terminal shows. */
const plain = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '').trim()

/** What is worth saying of an error: what the check says, rather than how it compared, when it says anything. */
const messageOf = (text: string) => {
  const [said] = plain(text)
    .replace(/^Error: /, '')
    .split(/\n\s*\n?Call log:/)
  const [own] = said.split(/\n\s*\nexpect\(/)
  return (own || said).trim()
}

export type Found = Omit<Check, 'mode' | 'plan'>

/** Notes what each check found, as the CLI adds it up over several runs. */
export default class CertificationReporter implements Reporter {
  private suite: Suite | undefined

  onBegin(_config: FullConfig, suite: Suite): void {
    this.suite = suite
  }

  onEnd(): void {
    const file = process.env[CHECKS_ENV]
    if (file) writeFileSync(file, JSON.stringify((this.suite?.allTests() ?? []).map(this.found)))
  }

  private found = (test: TestCase): Found => {
    const last = test.results.at(-1)
    const skipped = test.annotations.find(({ type }) => type === 'skip')
    const errors = last?.errors.map(({ message }) => messageOf(message ?? '')).filter(Boolean) ?? []
    const outcome =
      last === undefined || last.status === 'interrupted'
        ? 'not-run'
        : last.status === 'skipped'
          ? // Skipped for a reason it gave, or never reached.
            skipped?.description
            ? 'not-applicable'
            : 'not-run'
          : test.ok()
            ? 'passed'
            : 'failed'
    const said = skipped ?? (outcome === 'passed' ? test.annotations.find(({ type }) => type === PARTIAL) : undefined)
    const note = outcome === 'failed' ? errors.join('\n') : said?.description
    return {
      requirement: REQUIREMENTS.find(({ id }) => test.tags.includes(tagOf(id)))?.id,
      title: test.title,
      outcome,
      ...(note ? { note } : {}),
    }
  }

  printsToStdio(): boolean {
    return false
  }
}
