# Security Policy

## Supported versions

NextSpark is in beta. Security fixes are made for the latest published `0.1.0-beta.N` release of the `@nextsparkjs/*` packages and `create-nextspark-app`; older betas do not get fixes, so update to the latest first (`pnpm update-core`, see the [update guide](packages/core/docs/17-updates/01-update-core.md)).

## Reporting a vulnerability

Please report it privately, not in a public issue, discussion or pull request.

Use GitHub private vulnerability reporting: open the repository's **Security** tab and choose **Report a vulnerability**. If that option is not available, open an issue that only asks for a private contact, with no detail of the problem.

Include, as far as you can:

- the package and version (`pnpm why @nextsparkjs/core`, or the `version` of its `package.json`);
- what you found and the impact you expect;
- the steps or a minimal project that reproduce it;
- anything you already know about a fix.

## What to expect

We read every report, confirm it or tell you why not, keep you informed of the progress, and credit you in the release notes if you wish. We ask that you give us time to publish a fix before you share the details.
