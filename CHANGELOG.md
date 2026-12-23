# Changelog

## 0.1.0-alpha.4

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
