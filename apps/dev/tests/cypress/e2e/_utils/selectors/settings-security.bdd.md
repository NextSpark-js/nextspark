---
feature: Settings Security
priority: high
tags: [selectors, settings, security, sessions]
grepTags: [ui-selectors, settings, security, SEL_SECU_001, SEC_SESS_001]
coverage: 4
---

# Settings Security

> The Security page lists the account's own sessions and signs them out. Selector checks plus one end-to-end scenario with two logins of the same user.

## @test SEL_SECU_001: Security Page Selectors

### Metadata
- **Priority:** High
- **Type:** Selector Validation
- **Tags:** settings, security, sessions
- **Grep:** `@ui-selectors` `@SEL_SECU_001`
- **Status:** Active (2 passing)

```gherkin:en
Scenario: The security page has the login alerts switch and the sessions card

Given I am logged in as developer
And I navigate to the security settings page
Then I should find the login alerts switch
And I should find the sessions card
And exactly one session is marked as this device
```

```gherkin:es
Scenario: La pagina de seguridad tiene el switch de alertas y la tarjeta de sesiones

Given estoy logueado como developer
And navego a la pagina de settings de seguridad
Then deberia encontrar el switch de alertas de inicio de sesion
And deberia encontrar la tarjeta de sesiones
And exactamente una sesion esta marcada como este dispositivo
```

## @test SEC_SESS_001: Signing out another device

### Metadata
- **Priority:** High
- **Type:** End to End
- **Tags:** settings, security, sessions
- **Grep:** `@settings` `@security` `@SEC_SESS_001`
- **Status:** Active (2 passing)

```gherkin:en
Scenario: The second login signs the first one out

Given the developer signed in on device A
And the developer signed in on device B
When device B opens the security settings page and signs out device A
Then device A is no longer in the list
And device A's session cookie no longer opens a session
And the sessions list carries no session token
And Better Auth's own session list answers 404
```

```gherkin:es
Scenario: El segundo login cierra la sesion del primero

Given el developer inicio sesion en el dispositivo A
And el developer inicio sesion en el dispositivo B
When el dispositivo B abre la pagina de seguridad y cierra la sesion del dispositivo A
Then el dispositivo A ya no esta en la lista
And la cookie de sesion del dispositivo A ya no abre una sesion
And la lista de sesiones no trae ningun token de sesion
And la lista propia de Better Auth responde 404
```

### Expected Results
- `security-session-revoke-{id}` and `security-sessions-confirm` exist
- `GET /api/v1/users/me/sessions` answers 401 for the signed-out device
