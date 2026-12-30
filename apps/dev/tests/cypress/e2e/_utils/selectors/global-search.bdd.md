---
feature: Global Search UI Selectors Validation
priority: medium
tags: [selectors, search, modal, ui-validation]
coverage: 1
---

# Global Search UI Selectors Validation

> Validates that global search component selectors exist in the DOM. This is a lightweight test that ONLY checks selector presence, not functionality. Most selectors require the search modal to be open.

## @test SEL_GSRCH_002: Search Modal (when open)

### Metadata
- **Priority:** High
- **Type:** Selector Validation
- **Tags:** search, modal, input
- **Grep:** `@ui-selectors` `@SEL_GSRCH_002`
- **Status:** Partial - 1 passing, 3 skipped

```gherkin:en
Scenario: Search modal has required components when opened

Given I am logged in as a valid user
And I navigate to the dashboard
When I press Cmd+K to open the search modal
Then I should find the search modal container
And I should find the search input
And I should find the search results container (when query entered)
And I should find search result items (when results available)
```

```gherkin:es
Scenario: Modal de busqueda tiene componentes requeridos cuando esta abierto

Given estoy logueado como usuario valido
And navego al dashboard
When presiono Cmd+K para abrir el modal de busqueda
Then deberia encontrar el contenedor del modal de busqueda
And deberia encontrar el input de busqueda
And deberia encontrar el contenedor de resultados (cuando hay query)
And deberia encontrar items de resultados (cuando hay resultados)
```

### Expected Results
- `global-search-modal` skipped - selector not implemented
- `global-search-input` selector exists (WORKING)
- `global-search-results` skipped - requires search query
- `global-search-result` skipped - requires results

