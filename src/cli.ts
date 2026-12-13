#!/usr/bin/env node
import { spawn } from 'node:child_process'
import { lookup } from 'node:dns/promises'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { hasPlans, readCandidate, type Candidate } from './candidate.ts'
import {
  buildOf,
  cleanEnvironment,
  composeDeployment,
  hostsOf,
  MODES,
  readDistribution,
  type Distribution,
  type Mode,
  type Plan,
} from './deployment.ts'
import { CHECKS_ENV, DEPLOYMENT_ENV, OUT_ENV, SUITE_ENV } from './handover.ts'
import { summarize, toMarkdown, toText, type Check } from './report.ts'
import type { Found } from './reporter.ts'
import { tagOf } from './requirements.ts'

const USAGE = `Usage:
  fg-certify distribution            test the distribution's modules with one another
  fg-certify app PATH                certify an app: its folder, or a JSON file describing it

Options:
  --mode monolith|modular            every app in one, or each on its own; both without it
  --no-build                         test what was built last, rather than building first
  --out DIR                          where the report and traces go (certification-report)
  -- ...                             the rest is for Playwright, such as -- --grep "signs out"
`

class UsageError extends Error {}

/** Run a program with its output here, and answer with its exit code. */
const run = (command: string, args: string[], options: { cwd: string; env: Record<string, string> }): Promise<number> =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: 'inherit' })
    // It is sent the same Ctrl-C, and stops what it started; wait for that.
    const wait = () => {}
    process.on('SIGINT', wait)
    child.on('error', reject)
    child.on('exit', (code, signal) => {
      process.off('SIGINT', wait)
      resolve(code ?? (signal ? 130 : 1))
    })
  })

const playwright = path.join(path.dirname(createRequire(import.meta.url).resolve('@playwright/test/package.json')), 'cli.js')

interface Running {
  distribution: Distribution
  suite: 'app' | 'distribution'
  candidate?: Candidate
  out: string
  rest: string[]
}

const build = async ({ distribution, candidate }: Running, mode: Mode): Promise<void> => {
  const { packages, env } = buildOf({ distribution, mode, candidate })
  console.log(`\nBuilding ${packages.join(', ')}`)
  const turbo = path.join(distribution.root, 'node_modules', '.bin', 'turbo')
  if (!existsSync(turbo)) throw new Error(`Run \`pnpm install\` in ${distribution.root} first.`)
  const code = await run(
    turbo,
    ['run', 'build', ...packages.map((name) => `--filter=${name}`), '--output-logs=errors-only'],
    { cwd: distribution.root, env: { ...cleanEnvironment(), ...env } }
  )
  if (code !== 0) throw new Error(`The ${mode} deployment did not build.`)
}

/** Every host has to be this machine, to the services themselves as well as to the browser. */
const checkHosts = async (hosts: string[]): Promise<void> => {
  for (const host of hosts) {
    const found = await lookup(host).catch(() => undefined)
    if (!found || !/^(127\.|::1$)/.test(found.address)) {
      throw new Error(`${host} is not this machine here. Add “127.0.0.1 ${hosts.join(' ')}” to /etc/hosts.`)
    }
  }
}

const check = async (running: Running, mode: Mode, plan: Plan): Promise<{ code: number; checks: Check[] }> => {
  const { distribution, candidate, suite, out, rest } = running
  const data = mkdtempSync(path.join(tmpdir(), 'fg-certify-'))
  try {
    const deployment = composeDeployment({ distribution, mode, candidate }, { data, plan })
    await checkHosts(hostsOf(deployment))
    const [deploymentFile, checksFile] = ['deployment.json', 'checks.json'].map((name) => path.join(data, name))
    writeFileSync(deploymentFile, JSON.stringify(deployment))
    console.log(`\nTesting ${candidate ? `${candidate.name}, ` : ''}${mode}${plan === 'basic' ? ', on the Basic plan' : ''}`)
    const code = await run(
      process.execPath,
      [
        playwright,
        'test',
        '--config',
        path.join(import.meta.dirname, 'playwright.config.js'),
        // The plan changes who its pages name, and nothing else that is checked.
        ...(plan === 'basic' ? ['--grep', tagOf('white-label')] : []),
        ...rest,
      ],
      {
        cwd: process.cwd(),
        env: {
          ...cleanEnvironment(),
          [DEPLOYMENT_ENV]: deploymentFile,
          [CHECKS_ENV]: checksFile,
          [SUITE_ENV]: suite,
          [OUT_ENV]: path.join(out, `${mode}-${plan}`),
        },
      }
    )
    const found: Found[] = existsSync(checksFile) ? JSON.parse(readFileSync(checksFile, 'utf8')) : []
    return { code, checks: found.map((item) => ({ ...item, mode, plan })) }
  } finally {
    rmSync(data, { recursive: true, force: true })
  }
}

const main = async (): Promise<number> => {
  const separator = process.argv.indexOf('--')
  const own = process.argv.slice(2, separator === -1 ? undefined : separator)
  const rest = separator === -1 ? [] : process.argv.slice(separator + 1)
  const { values, positionals } = parseArgs({
    args: own,
    allowPositionals: true,
    options: {
      mode: { type: 'string' },
      out: { type: 'string' },
      'no-build': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(USAGE)
    return 0
  }
  const [suite, target, ...extra] = positionals
  if ((suite !== 'app' && suite !== 'distribution') || extra.length > 0 || (suite === 'app') !== (target !== undefined)) {
    throw new UsageError(suite === 'app' && !target ? 'Which app? Give its folder, or a JSON file describing it.' : '')
  }
  if (values.mode !== undefined && !MODES.includes(values.mode as Mode)) {
    throw new UsageError(`--mode is monolith or modular, not ${values.mode}.`)
  }

  const candidate = target === undefined ? undefined : readCandidate(target)
  const distribution = await readDistribution(process.cwd())
  const modes = values.mode ? [values.mode as Mode] : MODES.filter((mode) => mode === 'modular' || distribution.monolith)
  const out = path.resolve(values.out ?? 'certification-report')
  // What an earlier run found says nothing about this one.
  rmSync(out, { recursive: true, force: true })
  mkdirSync(out, { recursive: true })
  const running: Running = { distribution, suite, candidate, out, rest }

  let failed = false
  const checks: Check[] = []
  for (const mode of modes) {
    if (!values['no-build']) await build(running, mode)
    for (const plan of candidate && hasPlans(candidate) ? (['full', 'basic'] as const) : (['full'] as const)) {
      const result = await check(running, mode, plan)
      checks.push(...result.checks)
      failed ||= result.code !== 0
      if (result.code === 130) return 130
    }
  }
  if (!candidate) return failed ? 1 : 0

  const report = summarize({ name: candidate.name, clientId: candidate.clientId }, modes, checks)
  writeFileSync(path.join(out, 'report.json'), `${JSON.stringify(report, null, 2)}\n`)
  writeFileSync(path.join(out, 'report.md'), toMarkdown(report))
  console.log(toText(report))
  console.log(`The report is ${path.relative(process.cwd(), path.join(out, 'report.md'))}`)
  return failed || !report.passed ? 1 : 0
}

main().then(
  (code) => {
    process.exitCode = code
  },
  (error: unknown) => {
    if (error instanceof UsageError || (error as { code?: string }).code?.startsWith('ERR_PARSE_ARGS')) {
      console.error([(error as Error).message, USAGE].filter(Boolean).join('\n\n'))
      process.exitCode = 2
      return
    }
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  }
)
