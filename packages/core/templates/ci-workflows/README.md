# CI Workflows Templates

This directory contains CI/CD workflow templates that can be installed into your project's `.github/workflows/` directory.

## Overview

The workflow system follows the **core-as-provider** pattern:
- **Core** provides workflow templates in `core/templates/ci-workflows/github/`
- **User** copies the workflows into `.github/workflows/`

## Available Workflows

| Workflow | Description | Trigger |
|----------|-------------|---------|
| `cypress-smoke.yml` | Runs smoke tests on PRs | Pull requests |
| `cypress-regression.yml` | Full regression suite | Nightly schedule |

> **Note:** Tag validation happens automatically during the registry build (`pnpm build:registries`). No separate workflow needed.

## Installation

Copy the workflows to your project:

```bash
mkdir -p .github/workflows
cp node_modules/@nextsparkjs/core/templates/ci-workflows/github/*.yml .github/workflows/
```

This copies all workflow templates from `core/templates/ci-workflows/github/` to `.github/workflows/`.

## Workflow Details

### cypress-smoke.yml

Runs critical path tests on every PR to catch breaking changes quickly.

**Configuration:**
- Uses `@smoke` tag to filter tests
- Runs on Ubuntu with Node.js 22.14.0 or later
- Uploads artifacts on failure

### cypress-regression.yml

Full test suite run nightly for comprehensive coverage.

**Configuration:**
- Uses `@regression` tag (all tests)
- Scheduled for 2 AM UTC daily
- Can also be triggered manually
- Generates Allure reports

## Customization

After installation, you can customize workflows in `.github/workflows/`:

1. **Change project template**: regenerate or extract a separate root-first project; CI never switches a running project by environment variable
2. **Modify tags**: Adjust `grepTags` in test commands
3. **Add notifications**: Add Slack/Discord notifications on failure
4. **Parallel execution**: Configure matrix strategy for faster runs

## Environment Variables

| Variable | Description | Default |
|----------|-------------|---------|
| `CYPRESS_BASE_URL` | Application URL | `http://localhost:5173` |

## Related Files

- `packages/core/scripts/build/registry.mjs` - Registry build with tag validation
- `.nextspark/registries/testing-registry.ts` - Auto-generated tag registry
- `scripts/setup-ci.mjs` - Workflow installation script
