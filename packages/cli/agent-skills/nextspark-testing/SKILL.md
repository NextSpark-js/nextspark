---
name: nextspark-testing
description: "Writes and runs the tests of a NextSpark project, Jest unit tests and Cypress end-to-end and API tests with data-cy selectors and Page Objects. Use when the user asks to add or fix tests, test an entity, block, service or API, run the test suite, check coverage, or when a selector or a test login fails."
license: MIT
metadata:
  source: "@nextsparkjs/cli"
---

# NextSpark testing

A new project already has Jest and Cypress configured in `tests/`, with `@nextsparkjs/testing` (Page Object base classes) installed. Do not add another runner or config.

| What | Where | Run |
|---|---|---|
| Unit and component tests | `tests/jest/`, named `*.test.ts(x)` | `pnpm test` |
| End-to-end (browser) | `tests/cypress/e2e/uat/`, `*.cy.ts` | `pnpm cy:run`, `pnpm cy:open` |
| API tests | `tests/cypress/e2e/api/` | same Cypress run |

## Rules

- Jest only looks in `tests/jest/`. A test beside the source file is never run.
- Cypress needs the app already running (`pnpm dev`) on `PORT` (default 3000) and a seeded development database (`pnpm db:seed`). Never point it at production: the tests create and delete data.
- Select elements by `data-cy` through `sel` and `cySelector`, never by CSS classes or visible text that is translated.
- Core components already carry `data-cy`. Look the path up in `@nextsparkjs/core/selectors` before inventing one.
- Credentials and keys come from the environment, never written into a new test.
- A test removes what it creates.

## Running

```bash
pnpm test                 # all Jest tests
pnpm test tasks           # only files matching "tasks"
pnpm test --coverage      # report in tests/jest/coverage
pnpm cy:run --spec "uat/entities/tasks/tasks-crud.cy.ts"   # path under tests/cypress/e2e
pnpm cy:tags "@smoke"     # by tag
pnpm cy:run:prod          # builds, starts and tests a production build
```

`pnpm cy:run:prod` kills whatever listens on the port first. `pnpm allure:generate` and `pnpm allure:open` show the Cypress report (needs Java).

## Test credentials

`tests/cypress.config.ts` loads `.env`, and every `CYPRESS_<NAME>` variable is read in a test as `Cypress.env('<NAME>')`. The session helpers use `CYPRESS_OWNER_EMAIL`, `CYPRESS_OWNER_PASSWORD`, `CYPRESS_ADMIN_EMAIL`, `CYPRESS_MEMBER_EMAIL`, `CYPRESS_EDITOR_EMAIL`, `CYPRESS_VIEWER_EMAIL`, `CYPRESS_TEST_PASSWORD`, `CYPRESS_DEVELOPER_EMAIL` and `CYPRESS_SUPERADMIN_EMAIL`. Without them `owner` is the seeded superadmin; the other team roles need users you create and name here.

In specs use `cy.loginAsOwner()`, `cy.loginAsAdmin()`, `cy.loginAsMember()` or `cy.loginAsViewer()` (cached sessions). API requests to team data need the `x-team-id` header.

## A Jest test

New file `tests/jest/blocks/hero.test.tsx`:

```tsx
import { render, screen } from '@testing-library/react'
import { HeroBlock } from '@/blocks/hero/component'

describe('HeroBlock', () => {
  it('shows its title', () => {
    render(<HeroBlock title="Hello" backgroundColor="transparent" textColor="light" />)
    expect(screen.getByRole('heading', { name: 'Hello' })).toBeInTheDocument()
  })
})
```

For a service, mock the database module (`jest.mock('@nextsparkjs/core/lib/db', ...)`) as `tests/jest/services/tasks.service.test.ts` does. The Jest config already takes `@nextsparkjs/core/jest-preset`, which makes core's build and `server-only` loadable.

## An end-to-end test

New file `tests/cypress/e2e/uat/entities/products/products.cy.ts`, for a `products` entity with a `name` field:

```ts
import { DashboardEntityPOM } from '../../../../src/core/DashboardEntityPOM'

class ProductsPOM extends DashboardEntityPOM {
  constructor() {
    super('products')
  }
}

describe('Products', { tags: ['@uat', '@products'] }, () => {
  const products = new ProductsPOM()

  beforeEach(() => {
    cy.loginAsOwner()
    products.visitList()
    products.waitForList()
  })

  it('creates a product', () => {
    const name = `Product ${Date.now()}`
    products.clickAdd()
    products.waitForForm()
    products.fillTextField('name', name)
    products.submitForm()
    cy.contains(name).should('be.visible')
    // delete it through the API, as tasks-crud.cy.ts does
  })
})
```

Follow `tests/cypress/e2e/uat/entities/tasks/tasks-crud.cy.ts` for a full create, edit, delete and filter suite, and `tests/cypress/src/entities/TasksPOM.ts` for a Page Object with its own form method. API tests extend `tests/cypress/src/controllers/BaseAPIController.js`, as `TaskAPIController.js` does.

## Selectors for your own components

Add the value to the project's map, then use it in both places.

- Blocks: `lib/block-selectors.ts`, and the component imports `sel` from that file (small bundle).
- Everything else: extend `THEME_SELECTORS` in `lib/selectors.ts`.

```ts
import { createSelectorHelpers, CORE_SELECTORS } from '@nextsparkjs/core/selectors'

export const { sel, cySelector } = createSelectorHelpers({
  ...CORE_SELECTORS,
  reports: { export: 'reports-export', row: 'reports-row-{id}' },
})
```

`<button data-cy={sel('reports.export')}>` in the component, `cy.get(cySelector('reports.row', { id }))` in the test. Page Objects built directly on the base classes import `BasePOMCore` or `DashboardEntityPOMCore` from `@nextsparkjs/testing/pom` and implement `cySelector`.

## Check

Run the test you wrote and see it pass, then break the behavior on purpose once and see it fail. A selector that resolves to `INVALID_SELECTOR_...` means the path does not exist in the map.

Reference: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/12-testing/01-testing-overview.md
