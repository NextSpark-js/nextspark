---
feature: Post Editor Interface
priority: high
tags: [posts, editor, form, blocks, categories]
grepTags: [uat, feat-posts, editor]
coverage: 5
---

# Post Editor - Admin UI

> Test suite for the post editor interface. Covers loading create/edit editors, filling form fields, using block picker with scope filtering, adding/removing blocks, selecting categories, and saving drafts.

## Background

```gherkin:en
Given I am logged in as Owner (owner@nextspark.dev)
And I have navigated to the Post Editor
And the editor has loaded successfully
```

```gherkin:es
Given estoy logueado como Owner (owner@nextspark.dev)
And he navegado al Editor de Posts
And el editor ha cargado exitosamente
```

---

## @test POST-EDITOR-004: Fill title and slug

### Metadata
- **Priority:** High
- **Type:** Regression
- **Tags:** form, title, slug

```gherkin:en
Scenario: Fill title and slug fields

Given I am on the create post editor
When I set the title to "Test Post"
And I set the slug to "test-post"
Then the title should have value "Test Post"
And the slug should have value "test-post"
```

```gherkin:es
Scenario: Completar campos titulo y slug

Given estoy en el editor de crear post
When establezco el titulo como "Test Post"
And establezco el slug como "test-post"
Then el titulo deberia tener valor "Test Post"
And el slug deberia tener valor "test-post"
```

### Expected Results
- Title field accepts input
- Slug field accepts input
- Values are correctly set

---

## @test POST-EDITOR-005: Fill excerpt field

### Metadata
- **Priority:** Medium
- **Type:** Regression
- **Tags:** form, excerpt, textarea

```gherkin:en
Scenario: Fill excerpt field

Given I am on the create post editor
When I set the excerpt to "This is a test excerpt for the post."
Then the excerpt should have the entered value
```

```gherkin:es
Scenario: Completar campo de extracto

Given estoy en el editor de crear post
When establezco el extracto como "This is a test excerpt for the post."
Then el extracto deberia tener el valor ingresado
```

### Expected Results
- Excerpt textarea accepts input
- Value is correctly set
- Multi-line text is supported

---

## @test POST-EDITOR-008: Block scope filtering for posts

### Metadata
- **Priority:** Critical
- **Type:** Regression
- **Tags:** blocks, scope, filtering
- **Grep:** `@critical`

```gherkin:en
Scenario: Block scope filtering for posts

Given I am on the create post editor
And the block picker has loaded
Then the "hero" block should be in the picker
And the block count should be 2 or less

Note: Posts have limited block scope - only blocks with
scope: ['pages', 'posts'] are available.
```

```gherkin:es
Scenario: Filtrado de scope de bloques para posts

Given estoy en el editor de crear post
And el selector de bloques ha cargado
Then el bloque "hero" deberia estar en el selector
And la cantidad de bloques deberia ser 2 o menos

Nota: Los posts tienen scope limitado de bloques - solo
bloques con scope: ['pages', 'posts'] estan disponibles.
```

### Expected Results
- Hero block is available for posts
- Block scope filtering works correctly
- Only post-scoped blocks are shown

---

## @test POST-EDITOR-009: Add a hero block

### Metadata
- **Priority:** High
- **Type:** Regression
- **Tags:** blocks, add, hero

```gherkin:en
Scenario: Add hero block to post

Given I am on the create post editor
And the block picker has loaded
When I add a "hero" block
Then the block count should be 1
```

```gherkin:es
Scenario: Agregar bloque hero al post

Given estoy en el editor de crear post
And el selector de bloques ha cargado
When agrego un bloque "hero"
Then la cantidad de bloques deberia ser 1
```

### Expected Results
- Block can be added from picker
- Block appears in editor
- Block count increments correctly

---

## @test POST-EDITOR-012: Save a draft post

### Metadata
- **Priority:** High
- **Type:** Regression
- **Tags:** save, draft, form

```gherkin:en
Scenario: Save draft post

Given I am on the create post editor
When I set the title to "Draft Test Post"
And I set the slug to "draft-test-post"
And I save the post
And I wait for the API create response
Then the URL should include /dashboard/posts
```

```gherkin:es
Scenario: Guardar borrador de post

Given estoy en el editor de crear post
When establezco el titulo como "Draft Test Post"
And establezco el slug como "draft-test-post"
And guardo el post
And espero la respuesta de API create
Then la URL deberia incluir /dashboard/posts
```

### Expected Results
- Post can be saved as draft
- API create request completes
- Redirect to posts list after save
