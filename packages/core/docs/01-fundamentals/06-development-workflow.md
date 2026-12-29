# Development Workflow

> **Registry commands in this guide** run in the NextSpark monorepo, from the repository root. In a generated project, build the registries with `pnpm build:registries` and watch them with `pnpm exec nextspark prepare --watch`.

## Introduction

This document describes the development workflow of the monorepo, from the first command to deployment. For AI agents, see [Working with AI agents](../16-ai-agents/01-working-with-ai-agents.md).

**Core Principles:**
- **Zero Tolerance** - No errors, warnings, or failing tests
- **Testing First** - Write tests before/during implementation
- **Type Safety** - TypeScript strict mode always

---

## 1. Zero Tolerance Policy

### No Errors Allowed

**TypeScript Errors:**
```bash
# ❌ PROHIBITED - Any TypeScript errors
pnpm --dir apps/dev exec tsc --noEmit
# Must show: "Found 0 errors"
```

**Linting Errors:**
```bash
# ❌ PROHIBITED - Any ESLint errors
pnpm lint
# Must show: "✓ No ESLint warnings or errors"
```

**Test Failures:**
```bash
# ❌ PROHIBITED - Any test failures
pnpm test:core
# Must show: "All tests passed"

pnpm cy:run
# Must show: "All specs passed!"
```

### Enforcement

**Pre-Commit Hooks:**
```json
// package.json
{
  "husky": {
    "hooks": {
      "pre-commit": "pnpm --dir apps/dev exec tsc --noEmit && pnpm lint && pnpm test:core"
    }
  }
}
```

**CI/CD Pipeline:**
```yaml
# .github/workflows/ci.yml
- name: Type Check
  run: pnpm --dir apps/dev exec tsc --noEmit

- name: Lint
  run: pnpm lint

- name: Unit Tests
  run: pnpm test:core

- name: E2E Tests
  run: pnpm cy:run
```

---

## 2. Development Commands

### Setup & Installation

```bash
# Install dependencies
pnpm install

# Setup environment
cp .env.example .env.local
# Edit .env.local with your values

# Run database migrations
pnpm db:migrate

# Build registries (REQUIRED before dev)
cd apps/dev && node ../../packages/cli/dist/cli.js prepare
```

### Development

```bash
# Start the Next.js dev server on PORT from apps/dev/.env
pnpm dev

# Build registries (manually)
cd apps/dev && node ../../packages/cli/dist/cli.js prepare

# Build registries (watch mode)
cd apps/dev && node ../../packages/cli/dist/cli.js prepare --watch
```

`pnpm dev` runs `nextspark dev`: it generates the registries, starts Next.js and regenerates on change, so no separate watcher is needed. Next.js watches the imported theme CSS itself.

### Testing

```bash
# Core unit tests (Jest)
pnpm test:core

# Project unit tests (Jest)
pnpm --dir apps/dev exec jest --watchman=false

# E2E tests (Cypress)
pnpm cy:run

# E2E with UI
pnpm cy:open

# Specific core test file
pnpm test:core -- path/to/test.test.ts
```

### Linting & Type Checking

```bash
# Lint code
pnpm lint

# Lint and fix
pnpm lint --fix

# Type check
pnpm --dir apps/dev exec tsc --noEmit

```

The monorepo currently has no root script that fully enforces the documented zero-import policy; review those boundaries alongside linting.

### Build & Deploy

```bash
# Build for production
pnpm build

# Start production server
pnpm --dir apps/dev exec next start -p 3010

# Build and start
pnpm build && pnpm --dir apps/dev exec next start -p 3010
```

---

## 3. Testing Workflow

### Test-Driven Development

**Recommended Flow:**
```bash
# 1. Write failing core test
pnpm test:core -- path/to/feature.test.ts
# Test fails (expected)

# 2. Implement feature
# ... code ...

# 3. Run test again
pnpm test:core -- path/to/feature.test.ts
# Test passes

# 4. Write E2E test
pnpm cy:open
# Write spec, watch it fail

# 5. Fix implementation
# ... code ...

# 6. Run E2E test
pnpm cy:run
# Test passes
```

### Test Coverage Requirements

**Critical Paths (90%+):**
- Authentication flows
- Payment processing
- Data mutations (CRUD)
- API endpoints

**Important Features (80%+):**
- Dashboard components
- Form validation
- Data fetching
- Navigation

**Optional (60%+):**
- UI components
- Utilities
- Formatters

### Running Tests

```bash
# Core unit tests
pnpm test:core

# Core unit tests with coverage
pnpm --filter @nextsparkjs/core test:coverage

# Core unit-test watch mode
pnpm --filter @nextsparkjs/core test:watch

# Specific core test file
pnpm test:core -- docs/docs-registry.test.ts

# E2E (headless)
pnpm cy:run

# E2E (with browser)
pnpm cy:open
```

---

## 4. Git Workflow

### Branch Strategy

```text
main                    # Production-ready code
├── feature/            # New features
├── fix/                # Bug fixes
├── refactor/           # Code improvements
└── docs/               # Documentation updates
```

### Branch Naming

```bash
# Features
git checkout -b feature/add-user-management
git checkout -b feature/implement-oauth

# Bug fixes
git checkout -b fix/auth-redirect-loop
git checkout -b fix/api-error-handling

# Refactoring
git checkout -b refactor/extract-service-layer
git checkout -b refactor/optimize-queries

# Documentation
git checkout -b docs/update-api-docs
git checkout -b docs/add-setup-guide
```

### Commit Messages

**Format:**
```text
type(scope): subject

body (optional)

footer (optional)
```

**Types:**
- `feat`: New feature
- `fix`: Bug fix
- `refactor`: Code refactoring
- `test`: Add/update tests
- `docs`: Documentation
- `style`: Code style (formatting)
- `perf`: Performance improvement
- `chore`: Maintenance tasks

**Examples:**
```bash
# Good commits
git commit -m "feat(auth): add Google OAuth integration"
git commit -m "fix(api): resolve CORS error on /api/v1/tasks"
git commit -m "refactor(entities): extract common field definitions"
git commit -m "test(auth): add E2E tests for login flow"

# Bad commits (avoid)
git commit -m "fix bug"
git commit -m "updates"
git commit -m "WIP"
```

### Pull Request Process

**1. Create Branch:**
```bash
git checkout -b feature/my-feature
```

**2. Develop & Test:**
```bash
# Implement feature
# ... code ...

# Run tests
pnpm test:core
pnpm --dir apps/dev exec jest --watchman=false
pnpm cy:run

# Type check
pnpm --dir apps/dev exec tsc --noEmit

# Lint
pnpm lint
```

**3. Commit Changes:**
```bash
git add .
git commit -m "feat(scope): descriptive message"
```

**4. Push & Create PR:**
```bash
git push origin feature/my-feature

# Create PR via GitHub UI or:
gh pr create --title "Feature: My Feature" --body "Description..."
```

**5. Address Review Comments:**
```bash
# Make changes
# ... code ...

git add .
git commit -m "fix: address review comments"
git push
```

**6. Merge:**
```bash
# After approval, merge via GitHub UI
# or use CLI:
gh pr merge --squash
```

---

## 5. Code Review Standards

### Reviewer Checklist

**Functionality:**
- [ ] Feature works as intended
- [ ] No bugs or regressions
- [ ] Edge cases handled

**Code Quality:**
- [ ] Follows TypeScript standards
- [ ] No `any` types
- [ ] Clear variable/function names
- [ ] Appropriate abstractions

**Testing:**
- [ ] Unit tests cover critical logic
- [ ] E2E tests cover user flows
- [ ] Tests are clear and maintainable
- [ ] Coverage meets requirements

**Architecture:**
- [ ] Uses registry-based access
- [ ] No dynamic imports (except UI)
- [ ] Proper service layer usage
- [ ] RLS implemented where needed

**Performance:**
- [ ] No unnecessary re-renders
- [ ] Proper memoization
- [ ] Efficient queries
- [ ] Bundle size acceptable

**Documentation:**
- [ ] Code is self-documenting
- [ ] Complex logic has comments
- [ ] API changes documented
- [ ] README updated if needed

### Common Issues

**❌ Import violations:**
```typescript
// REJECT - Direct import from contents
import { config } from '@/config/theme.config'

// ACCEPT - Registry-based access
import { THEME_REGISTRY } from '@nextsparkjs/registries/theme-registry'
```

**❌ Type safety violations:**
```typescript
// REJECT - Using 'any'
const data: any = await fetchData()

// ACCEPT - Proper typing
const data: ApiResponse<Task> = await fetchData()
```

**❌ Missing tests:**
```typescript
// REJECT - No tests for critical feature
export function processPayment(amount: number) {
  // Complex payment logic
}

// ACCEPT - Comprehensive tests
describe('processPayment', () => {
  it('should process valid payment', async () => { /* ... */ })
  it('should reject invalid amount', async () => { /* ... */ })
  it('should handle network errors', async () => { /* ... */ })
})
```

---

## 6. CI/CD Pipeline

### GitHub Actions Workflow

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main, develop]

jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v3

      - name: Setup Node.js
        uses: actions/setup-node@v3
        with:
          node-version: '22'

      - name: Install pnpm
        uses: pnpm/action-setup@v4
        with:
          version: 9.0.0

      - name: Install dependencies
        run: pnpm install

      - name: Build registries
        run: cd apps/dev && node ../../packages/cli/dist/cli.js prepare

      - name: Type check
        run: pnpm --dir apps/dev exec tsc --noEmit

      - name: Lint
        run: pnpm lint

      - name: Unit tests
        run: pnpm test:core

      - name: E2E tests
        run: pnpm cy:run

      - name: Build
        run: pnpm build
```

### Deployment

**Vercel (experimental):**
```bash
# Install Vercel CLI
npm i -g vercel

# Deploy to preview
vercel

# Deploy to production
vercel --prod
```

**Environment Variables:**
```bash
# Required in Vercel dashboard:
DATABASE_URL=...
BETTER_AUTH_SECRET=...
NEXT_PUBLIC_APP_URL=...
RESEND_API_KEY=...
```

---

## Summary

**Workflow Steps:**
1. Implement with zero tolerance (no errors)
2. Write tests (90%+ critical, 80%+ important)
3. Create pull request
4. Address review comments
5. Merge and deploy

**Zero Tolerance:**
- No TypeScript errors
- No linting errors
- No failing tests
- Fix issues, don't suppress

**Testing:**
- Test-driven development preferred
- Unit tests + E2E tests required
- Coverage requirements enforced
- Global sessions for faster E2E

**Git Workflow:**
- Feature branches
- Descriptive commit messages
- Comprehensive PR descriptions
- Code review checklist

**Deployment:**
- CI/CD via GitHub Actions
- Automated testing before merge
- Vercel for production hosting

---

**Last Updated**: 2025-11-19
**Version**: 1.0.0
**Status**: Complete
