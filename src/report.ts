import type { Mode, Plan } from './deployment.ts'
import { REQUIREMENTS, REVIEW, type RequirementId } from './requirements.ts'

/** One check, run once. */
export interface Check {
  requirement: RequirementId | undefined
  title: string
  mode: Mode
  plan: Plan
  outcome: 'passed' | 'failed' | 'not-applicable' | 'not-run'
  /** What was wrong, why there was nothing to check, or what was not looked at. */
  note?: string
}

export interface RequirementResult {
  id: RequirementId
  title: string
  summary: string
  outcome: 'passed' | 'failed' | 'incomplete'
  checks: Check[]
}

export interface Report {
  app: { name: string; clientId: string }
  date: string
  modes: Mode[]
  /** Every requirement was checked, in every mode asked for, and met. */
  passed: boolean
  requirements: RequirementResult[]
  /** For a person to look at, before the app is certified. */
  review: string[]
}

/**
 * What the checks come to. A requirement nothing checked, or with a check
 * that did not run, is not met: no news is not good news.
 */
export const summarize = (app: Report['app'], modes: Mode[], checks: Check[], now = new Date()): Report => {
  const requirements = REQUIREMENTS.map(({ id, title, summary }): RequirementResult => {
    const own = checks.filter(({ requirement }) => requirement === id)
    const checked = modes.every((mode) => own.some((check) => check.mode === mode && check.outcome === 'passed'))
    const outcome = own.some((check) => check.outcome === 'failed')
      ? 'failed'
      : checked && !own.some((check) => check.outcome === 'not-run')
        ? 'passed'
        : 'incomplete'
    return { id, title, summary, outcome, checks: own }
  })
  return {
    app,
    date: now.toISOString(),
    modes,
    passed: requirements.every(({ outcome }) => outcome === 'passed'),
    requirements,
    review: [...REVIEW],
  }
}

const MARK = { passed: '✓', failed: '✗', incomplete: '…', 'not-applicable': '–', 'not-run': '…' } as const

/** Where a check ran, when there is more than one place it might have. */
const where = ({ mode, plan }: Check) => (plan === 'basic' ? `${mode}, Basic plan` : mode)

export const toText = ({ app, requirements, passed, modes }: Report): string =>
  [
    '',
    `${app.name} (${app.clientId}), ${modes.join(' and ')}`,
    '',
    ...requirements.flatMap(({ title, outcome, checks }) => [
      `  ${MARK[outcome]} ${title}${outcome === 'incomplete' ? ', not checked in full' : ''}`,
      ...checks
        .filter((check) => check.outcome === 'failed')
        .flatMap((check) => [
          `      ${check.title} (${where(check)})`,
          // All of a short list; the report has the rest of a long one.
          ...(check.note?.split('\n').slice(0, 6).map((line) => `        ${line}`) ?? []),
        ]),
    ]),
    '',
    passed
      ? 'Passes every check. To be certified, someone still has to review it: the report says what for.'
      : 'Not ready to be certified.',
    '',
  ].join('\n')

export const toMarkdown = ({ app, date, modes, passed, requirements, review }: Report): string =>
  [
    `# Certifying ${app.name}`,
    '',
    `Checked as \`${app.clientId}\` on ${date.slice(0, 10)}, ${modes.map((mode) => (mode === 'monolith' ? 'in a monolith' : 'on its own')).join(' and ')}.`,
    passed ? 'It passes every check, and is ready for the review below.' : '**It is not ready to be certified.**',
    '',
    '| | Requirement | |',
    '| --- | --- | --- |',
    ...requirements.map(({ title, summary, outcome }) => `| ${MARK[outcome]} | **${title}** | ${summary} |`),
    '',
    ...requirements.flatMap(({ title, outcome, checks }) => [
      `## ${title}`,
      '',
      ...(outcome === 'incomplete' ? ['Not checked in full.', ''] : []),
      ...checks.flatMap((check) => [
        `- ${MARK[check.outcome]} ${check.title} (${where(check)})${check.outcome !== 'failed' && check.note ? `: ${check.note}` : ''}`,
        ...(check.outcome === 'failed' && check.note ? ['', '  ```', ...check.note.split('\n').map((line) => `  ${line}`), '  ```', ''] : []),
      ]),
      '',
    ]),
    '## Review',
    '',
    'What no check here can tell. Someone who did not write the app ticks these.',
    '',
    ...review.map((item) => `- [ ] ${item}`),
    '',
  ].join('\n')
