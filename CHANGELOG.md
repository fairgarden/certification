# Changelog

## 0.1.0-alpha.7

## 0.1.0-alpha.6

- An app may send everybody who isn't signed in straight to the id service, and signing out may end at the id service's own page: `fg-certify app` and `fg-certify distribution` take both ways ([#14](https://github.com/fairgarden/certification/pull/14))
- `fg-certify app` is stricter. An app that never signs anybody in, or politely turns away somebody who shares no name, no longer passes where the page that says so works. The page for a sign-in that went wrong is looked at as every other, and must leave people there until they go on themselves ([#14](https://github.com/fairgarden/certification/pull/14))
- `fg-certify app` also looks for scripts run from an address as somebody signed out. An app that refuses an answer and then asks again from the start no longer fails, and a `prepare` file needs no `package.json` beside it ([#14](https://github.com/fairgarden/certification/pull/14))
- `fg-certify app` finds a forged answer, or a sign-in that another browser began, also where an app finishes signing in by a script or shows people around once ([#15](https://github.com/fairgarden/certification/pull/15))

## 0.1.0-alpha.5

- Where a monolith mounts the delivery service, codes to sign in with go through it, as they do once it is deployed, and are read from its mock mailbox. So whoever signs in there also checks that the two services take each other at their word ([#12](https://github.com/fairgarden/certification/pull/12))

## 0.1.0-alpha.4

- **Breaking:** `fg-certify distribution` signs people up with a legal name and, where they have one, a preferred name, and checks that a service is told the preferred one, and the legal one only where somebody chose to share it. It looks for no nickname in the `membership` claim. Needs `@fairgarden/id` and `@fairgarden/members` 0.1.0-alpha.6 ([#10](https://github.com/fairgarden/certification/pull/10))
- `fg-certify distribution` checks that members is told what changes at the id service: a new name and a verified address are there with no other sign-in, and signing out everywhere ends what somebody has open at members on each device ([#10](https://github.com/fairgarden/certification/pull/10))
- It goes by members' new first page ([#10](https://github.com/fairgarden/certification/pull/10))
- Every other app of a monolith that goes by our names for it (`FG_<NAME>_URL`, `…_DATA_DIR`) is told where it is, and has data of its own that goes with the run: procedure took itself to be at `localhost`, so it took nothing that members told it, and kept its data in the monolith's folder ([#10](https://github.com/fairgarden/certification/pull/10))
- A mail server, a mailbox or a GitHub App in an `.env.local` is not used either, and an `FG_SETUP_KEY` there no longer keeps everybody in the tests from signing up ([#10](https://github.com/fairgarden/certification/pull/10))

## 0.1.0-alpha.3

- `fg-certify distribution` checks that neither id nor members shows the other's rules by the headings on their pages, whatever an organization's documents say. Needs the `@fairgarden/id` and `@fairgarden/members` that decide by them ([#8](https://github.com/fairgarden/certification/pull/8))

## 0.1.0-alpha.2

- `fg-certify distribution` looks for members' rules on members' own policy page, and no longer on the id service's. Needs the `@fairgarden/id` and `@fairgarden/members` that show only their own ([#6](https://github.com/fairgarden/certification/pull/6))

## 0.1.0-alpha.1

- `fg-certify distribution` goes by the account menu that has the language and theme in it, where id and members had a page for them, and answers id when it asks before taking a service's access away. Needs the `@fairgarden/id` and `@fairgarden/members` that do ([#4](https://github.com/fairgarden/certification/pull/4))

## 0.1.0-alpha.0

- Services sign in to the id service as it now has them do, to the FAPI 2.0 Security Profile: each with keys of its own, published at `/auth/jwks` or where `jwks` says, and no shared secret, so `{clientSecret}` is gone. An app is also checked to publish only the public half of its keys, and to refuse an answer whose `iss` is missing or is not the id service. Needs the `@fairgarden/id` and `@fairgarden/members` that sign in this way ([#1](https://github.com/fairgarden/certification/pull/1))
- `fg-certify distribution` holds the id service to what it asks of apps: no password, a phone's screen, the organization's name, headers, and the rest of the security checks, on every page and at every step of signing in ([#2](https://github.com/fairgarden/certification/pull/2))
- A check gives up on a button that never comes after 15 seconds, and says which, and no longer waits for pages fetched ahead, so a run takes about half as long ([#2](https://github.com/fairgarden/certification/pull/2))
