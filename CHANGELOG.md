# Changelog

## 0.1.0-alpha.0

- Services sign in to the id service as it now has them do, to the FAPI 2.0 Security Profile: each with keys of its own, published at `/auth/jwks` or where `jwks` says, and no shared secret, so `{clientSecret}` is gone. An app is also checked to publish only the public half of its keys, and to refuse an answer whose `iss` is missing or is not the id service. Needs the `@fairgarden/id` and `@fairgarden/members` that sign in this way ([#1](https://github.com/fairgarden/certification/pull/1))
