# FairGarden Certification

<!-- fg:version -->

Version **0.1.0-alpha.7**

<!-- /fg:version -->

Test a distribution's modules with one another, and certify the apps that are
added to it.

Each module has tests of its own, with stand-ins for the others. This starts the
real ones together, built for production, and tests what happens between them: one
sign-in for every service, claims that go from one to another, signing out of all
of them. An app somebody else made is held to more before it can join them.

```bash
pnpm certify distribution        # do our modules work together?
pnpm certify app apps/events     # can this app be certified?
```

Both are tested in the two ways a distribution is deployed, each app on its own
and all of them in a monolith, unless `--mode` picks one.

## What an app has to meet

| Requirement | In short |
| --- | --- |
| Works with the other services | Signs people in with the id service, whatever they share, and signs them out again |
| OIDC only | Nobody is asked for a password |
| Custom domain | Works on the organization's own domain |
| Mobile web view | Fits a phone, and works inside another app |
| White-label | Goes by the organization's name, with at most a small line about its maker in the footer on the Basic plan |
| Basic security audit | Passes the checks here, and then a person's review |

Passing is not being certified: the report ends with what a person has to look
at.

## Documentation

The docs are a site in this repository. Run them with:

```bash
pnpm --filter @fairgarden/certification-docs dev   # http://localhost:3037
```

- **What it starts** — a monolith or each app on its own, and nothing real touched
- **Between modules** — what is tested there
- **In CI** — running it on every pull request
- **Certifying an app** — how it goes, and a page for each requirement
- **Describing an app** — what it has to say about itself, module or not
- **fg-certify**, **Configuration**, **The report** and **Functions** — the reference

## Install

A distribution has it as a module, with a `certify` script at its root. To use
the published one instead:

```bash
pnpm add -D @fairgarden/certification
pnpm exec playwright install chromium   # once
```

## Testing

```bash
pnpm test       # what needs nothing else
pnpm test:e2e   # the tests between modules, then the checks' own
```

The second needs a distribution: the one around this folder, or for a clone of
it alone, the one `FG_DISTRIBUTION` names. It certifies the service in
`src/reference/service.ts` as it is, which has to pass every check, and with
something wrong for each check to find: once with a page to sign in from, and once
sending everybody straight to the id service.

<!-- fg:releasing -->

## Releasing

This module releases on its own. `0.1.0-alpha.7` is what main is working towards,
not what is published — the version here is always the next one. Its release
notes are the top section of `CHANGELOG.md`, where every pull request adds a
line linking itself.

1. **Publish it.** Run the *Publish* workflow from the Actions tab, picking the
   dist tag. It refuses if that version is already on npm. Once it is out, open
   pull requests are held — their changelog check fails — so nothing is noted
   under a version that has already shipped.
2. **Start the next version.** `pnpm next-version` opens a pull request moving
   main to `0.1.0-alpha.8` and starting its section of the
   changelog, or `pnpm next-version --id rc` to change identifier. Merging it
   lifts the hold. A prerelease gets no maintenance branch; there is no
   released line behind it yet.

A held pull request goes on once it is brought up to date with main and its
line is moved into the new version's section.

Every push to main publishes `@fairgarden/certification@canary`. A canary is not a release and
carries no promise; it is there so main can be tried without a checkout.

<!-- /fg:releasing -->
