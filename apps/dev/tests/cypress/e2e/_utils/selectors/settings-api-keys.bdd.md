---
feature: Settings API Keys UI Selectors Validation
priority: high
tags: [selectors, settings, api-keys, ui-validation]
coverage: 2
---

# Settings API Keys UI Selectors Validation

> Validates that settings API keys selectors exist in the DOM. This is a lightweight test that ONLY checks selector presence, not functionality. Runs as Phase 12 sub-gate before functional tests.

## @test SEL_API_001: API Keys Page Structure

### Metadata
- **Priority:** High
- **Type:** Selector Validation
- **Tags:** settings, api-keys, container
- **Grep:** `@ui-selectors` `@SEL_API_001`
- **Status:** Active

```gherkin:en
Scenario: API Keys page has required structure selectors

Given I am logged in as developer
And I navigate to the API keys settings page
Then I should find the API keys main container
And I should find the create key button
```

```gherkin:es
Scenario: La pagina de API Keys tiene los selectores de estructura requeridos

Given estoy logueado como developer
And navego a la pagina de settings de API keys
Then deberia encontrar el contenedor principal de API keys
And deberia encontrar el boton de crear key
```

### Expected Results
- `settings.apiKeys.main` selector exists (settings-api-keys-main)
- `settings.apiKeys.createButton` selector exists (api-keys-create-button)

---

## @test SEL_API_002: Empty State / Skeleton Selectors

### Metadata
- **Priority:** Medium
- **Type:** Selector Validation
- **Tags:** settings, api-keys, empty-state
- **Grep:** `@ui-selectors` `@SEL_API_002`
- **Status:** Active

```gherkin:en
Scenario: API Keys page has empty state or loading selectors

Given I am logged in as developer
And I navigate to the API keys settings page
When there are no API keys
Then I should find the empty state container
Or when loading
Then I should find the skeleton loader
```

```gherkin:es
Scenario: La pagina de API Keys tiene selectores de estado vacio o cargando

Given estoy logueado como developer
And navego a la pagina de settings de API keys
When no hay API keys
Then deberia encontrar el contenedor de estado vacio
Or cuando esta cargando
Then deberia encontrar el skeleton loader
```

### Expected Results
- `settings.apiKeys.emptyState` selector exists when no keys (api-keys-empty)
- `settings.apiKeys.skeleton` selector exists during loading (api-keys-skeleton)

