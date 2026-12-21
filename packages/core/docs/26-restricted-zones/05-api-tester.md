# DevTools API Tester

> A Postman-like tool built in for testing APIs directly in the browser.

## Overview

The API Tester lets developers try API endpoints without leaving the browser. Reachable from DevTools > API Explorer, it supports:

- All HTTP methods (GET, POST, PATCH, PUT, DELETE)
- Path parameters with dedicated inputs
- Dynamic query parameters
- JSON request body with validation
- Dual authentication (session/API key)
- **Cross-team bypass** for superadmin/developer
- Response display with status, timing and headers

**Route:** `/devtools/api`, and `/devtools/api/{METHOD}/{path}` to open an endpoint directly (`routes/devtools/api/[[...endpoint]]`)
**Access:** `developer` and `superadmin`
**Location:** `packages/core/src/components/devtools/api-tester/`

> **Which component the page renders.** The `/devtools/api` page itself renders the API Explorer (`components/devtools/api-explorer/`), which sends the same `x-admin-bypass` header described below. The `ApiTester` component documented here is exported from `@nextsparkjs/core/components/devtools` for a project that wants a single-endpoint tester of its own; the core page does not use it.

## Basic Use

### 1. Navigate to the Endpoint

1. Go to `/devtools/api` (API Explorer)
2. Click any endpoint in the list
3. The tester opens with the path pre-filled

### 2. Configure the Request

```text
┌─────────────────────────────────────────────────┐
│ ← Back to Endpoints                             │
├─────────────────────────────────────────────────┤
│ /api/v1/customers/[id]                          │
│ Source: customers | Category: entities          │
├─────────────────────────────────────────────────┤
│ Method: [GET] [POST] [PATCH] [DELETE]           │
├─────────────────────────────────────────────────┤
│ URL Preview: localhost:3010/api/v1/customers/c1 │
├─────────────────────────────────────────────────┤
│ ▼ Path Parameters                               │
│   id: [c1_____________] (required)              │
├─────────────────────────────────────────────────┤
│ ▶ Query Parameters                              │
├─────────────────────────────────────────────────┤
│ ▶ Headers                                       │
├─────────────────────────────────────────────────┤
│ ▼ Authentication                                │
│   (•) Use session  ( ) Use API key              │
│   ☑ Cross-team access                           │
├─────────────────────────────────────────────────┤
│              [ Send Request ]                   │
└─────────────────────────────────────────────────┘
```

### 3. Send and View the Response

```text
┌─────────────────────────────────────────────────┐
│ Response              [200 OK]     [45ms]       │
├─────────────────────────────────────────────────┤
│ [Body] [Headers]                                │
│ ┌─────────────────────────────────────────────┐ │
│ │ {                                           │ │
│ │   "data": {                                 │ │
│ │     "id": "c1",                             │ │
│ │     "name": "Customer One"                  │ │
│ │   }                                         │ │
│ │ }                                           │ │
│ └─────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────┘
```

## Components

### ApiTester

Main component that orchestrates the whole interface.

**Props:**

```typescript
interface ApiTesterProps {
  route: ApiRouteEntry  // Endpoint metadata (methods, source, subcategory)
  basePath: string      // Original path (e.g. /api/v1/customers/[id])
}
```

**File:** `packages/core/src/components/devtools/api-tester/ApiTester.tsx`

**Internal state:**
- `method`: the selected HttpMethod
- `pathParams`: PathParam[] with values
- `queryParams`: KeyValuePair[]
- `headers`: KeyValuePair[]
- `authType`: 'session' | 'apiKey'
- `apiKey`: string
- `body`: string (JSON)
- `bypassMode`: boolean
- `selectedTeamId`: string | null (starts from the `activeTeamId` of `localStorage`; sent as `x-team-id`)

### MethodSelector

HTTP method selector with colored badges.

```typescript
interface MethodSelectorProps {
  methods: string[]              // The endpoint's available methods
  selected: HttpMethod           // The currently selected method
  onSelect: (method: HttpMethod) => void
}
```

**Colors:** GET=green, POST=blue, PATCH=yellow, PUT=orange, DELETE=red

### PathParamsEditor

Editor for the path parameters extracted from the URL pattern.

```typescript
interface PathParamsEditorProps {
  params: PathParam[]                    // Extracted params
  onChange: (params: PathParam[]) => void
}

interface PathParam {
  name: string      // "id"
  pattern: string   // "[id]" or ":id"
  value: string     // Entered value
  required: boolean // Whether it is required
}
```

### KeyValueEditor

Reusable editor for query params and headers.

```typescript
interface KeyValueEditorProps {
  items: KeyValuePair[]
  onChange: (items: KeyValuePair[]) => void
  keyPlaceholder?: string    // Default: translation key
  valuePlaceholder?: string  // Default: translation value
  dataCyPrefix: string       // "api-tester-query" or "api-tester-headers"
}

interface KeyValuePair {
  id: string
  key: string
  value: string
  enabled: boolean  // Checkbox to include/exclude
}
```

### AuthSelector

Authentication toggle with a bypass option.

```typescript
interface AuthSelectorProps {
  authType: AuthType                    // 'session' | 'apiKey'
  apiKey: string
  bypassMode: boolean
  onAuthTypeChange: (type: AuthType) => void
  onApiKeyChange: (key: string) => void
  onBypassModeChange: (enabled: boolean) => void
}
```

### PayloadEditor

JSON editor for the request body.

```typescript
interface PayloadEditorProps {
  value: string                   // JSON string
  onChange: (value: string) => void
}
```

- Only visible for POST, PATCH, PUT
- Real-time JSON validation
- Shows an error if the JSON is invalid

### ResponseViewer

Response viewer with tabs.

```typescript
interface ResponseViewerProps {
  status: RequestStatus              // 'idle' | 'loading' | 'success' | 'error' | 'cancelled'
  response: ApiResponse | null
  error: string | null
}

interface ApiResponse {
  status: number        // HTTP status code
  statusText: string    // "OK", "Not Found", etc.
  headers: Record<string, string>
  body: unknown         // Parsed JSON or text
  timing: number        // Time in ms
}
```

**Status colors:** 2xx=green, 3xx=blue, 4xx=yellow, 5xx=red

## Hook: useApiRequest

Hook that runs HTTP requests with an AbortController.

**File:** `packages/core/src/components/devtools/api-tester/hooks/useApiRequest.ts`

```typescript
interface UseApiRequestResult {
  status: RequestStatus           // Current state
  response: ApiResponse | null    // Successful response
  error: string | null            // Error message
  execute: (config: RequestConfig) => Promise<void>
  cancel: () => void              // Abort the request
  reset: () => void               // Back to idle
}

interface RequestConfig {
  url: string
  method: HttpMethod
  headers: Record<string, string>
  body?: string
  authType: AuthType
  apiKey?: string
}
```

**Usage:**

```typescript
const { status, response, error, execute, cancel, reset } = useApiRequest()

// Run the request
await execute({
  url: 'http://localhost:3010/api/v1/customers',
  method: 'GET',
  headers: { 'x-team-id': 'team-123' },
  authType: 'session',
})

// Cancel if needed
cancel()

// The response is available in
if (status === 'success') {
  console.log(response?.body)
  console.log(response?.timing, 'ms')
}
```

## Utilities: url-builder

**File:** `packages/core/src/components/devtools/api-tester/utils/url-builder.ts`

### extractPathParams

Extracts the path parameters from a URL pattern.

```typescript
function extractPathParams(path: string): PathParam[]

// Supports:
// - :id (legacy)
// - [id] (Next.js App Router)
// - [...path] (catch-all)
// - [[...path]] (optional catch-all)

extractPathParams('/api/v1/customers/[id]')
// → [{ name: 'id', pattern: '[id]', value: '', required: true }]

extractPathParams('/api/v1/customers/:customerId/orders/:orderId')
// → [
//   { name: 'customerId', pattern: ':customerId', value: '', required: true },
//   { name: 'orderId', pattern: ':orderId', value: '', required: true }
// ]
```

### buildUrl

Builds the final URL with its parameters.

```typescript
function buildUrl(
  basePath: string,
  pathParams: PathParam[],
  queryParams: KeyValuePair[]
): string

buildUrl(
  '/api/v1/customers/[id]',
  [{ name: 'id', pattern: '[id]', value: 'c123', required: true }],
  [{ id: '1', key: 'include', value: 'orders', enabled: true }]
)
// → '/api/v1/customers/c123?include=orders'
```

### validatePathParams

Checks that the required params have a value.

```typescript
function validatePathParams(params: PathParam[]): string[]

validatePathParams([
  { name: 'id', pattern: '[id]', value: '', required: true }
])
// → ['Path parameter "id" is required']
```

### validateJsonBody

Checks that the body is valid JSON.

```typescript
function validateJsonBody(body: string): string | null

validateJsonBody('{"name": "test"}')  // → null (valid)
validateJsonBody('{invalid}')          // → 'Invalid JSON format'
validateJsonBody('')                   // → null (empty is valid)
```

## Authentication

### Session (default)

Uses the browser's session cookies.

```typescript
// In useApiRequest.ts
credentials: config.authType === 'session' ? 'include' : 'omit'
```

- Automatic if the user is signed in
- No additional configuration

### API Key

Uses the `x-api-key` header.

```typescript
// In useApiRequest.ts
if (config.authType === 'apiKey' && config.apiKey) {
  headers['x-api-key'] = config.apiKey
}
```

- Enter the API key in the input
- Useful for testing without an active session

### Cross-Team Bypass

Lets superadmin/developer access the data of any team.

**3-layer security:**

```typescript
// packages/core/src/lib/api/auth/dual-auth.ts

// Layer 1: elevated role
const hasElevatedRole = ['superadmin', 'developer'].includes(user.role)

// Layer 2: confirmation header
const bypassHeader = request.headers.get('x-admin-bypass')
const confirmed = bypassHeader === 'confirm-cross-team-access'

// Layer 3: membership of the System Admin Team
const isMember = await checkSystemAdminMembership(user.id)
// → the user must be a member of a team with metadata.systemAdmin = true
//   (the seeded team-nextspark-001 is one; the same rule can_bypass_rls() uses in the database)
```

**Behavior:**

| Bypass | x-team-id Header | Result |
|--------|------------------|-----------|
| OFF    | Required         | Access only to the header's team |
| ON     | No header        | Access to ALL teams |
| ON     | With header      | Access to that team without checking membership |

**In ApiTester.tsx:**

```typescript
// Auto-inject the x-admin-bypass header if bypass mode is enabled
if (bypassMode) {
  customHeaders['x-admin-bypass'] = 'confirm-cross-team-access'
}
```

## Translations

Namespace: `devtools.apiTester`

**File:** `packages/core/src/messages/{locale}/devtools.json`

```json
{
  "apiTester": {
    "backToList": "Back to Endpoints",
    "method": "HTTP Method",
    "urlPreview": "URL Preview",
    "pathParams": "Path Parameters",
    "queryParams": "Query Parameters",
    "headers": "Custom Headers",
    "headersInfo": "Content-Type is set automatically. Add custom headers below.",
    "authentication": "Authentication",
    "requestBody": "Request Body (JSON)",
    "sendRequest": "Send Request",
    "sending": "Sending...",
    "cancel": "Cancel",
    "response": "Response",
    "responseBody": "Body",
    "responseHeaders": "Headers",
    "noResponse": "Send a request to see the response",
    "auth": {
      "useSession": "Use current session",
      "useApiKey": "Use API key",
      "apiKeyPlaceholder": "Enter your API key...",
      "adminBypass": "Cross-team access",
      "adminBypassTooltip": "Enable to access data from any team. Requires membership in NextSpark Team."
    },
    "editor": {
      "keyPlaceholder": "Key",
      "valuePlaceholder": "Value",
      "addButton": "Add"
    },
    "pathParam": {
      "required": "required",
      "enterPlaceholder": "Enter {name}..."
    },
    "responseStates": {
      "idle": "Send a request to see the response",
      "loading": "Sending request...",
      "error": "An error occurred"
    }
  }
}
```

## Data-cy Selectors

| Selector | Element |
|----------|----------|
| `api-tester` | Main container |
| `api-tester-back-btn` | Back button |
| `api-tester-endpoint-info` | Endpoint info card |
| `api-tester-method-card` | Methods card |
| `api-tester-method-selector` | Method buttons; each is `api-tester-method-{method}` in lower case |
| `api-tester-url-preview` | URL preview |
| `api-tester-path-param-{name}` | A path parameter; its input is `api-tester-path-param-{name}-input` |
| `api-tester-payload` | Request body editor |
| `api-tester-send-btn` | Send button |
| `api-tester-cancel-btn` | Cancel button |
| `devtools-api-auth` | Auth container |
| `devtools-api-auth-type-group` | Auth RadioGroup |
| `devtools-api-auth-session` | Session radio |
| `devtools-api-auth-apikey` | API key radio |
| `devtools-api-auth-apikey-input` | API key input |
| `devtools-api-auth-bypass-toggle` | Bypass switch |
| `api-tester-query-*` | Query params editor (`-editor`, `-row-{n}`, `-row-{n}-key`, `-add-btn`, ...) |
| `api-tester-headers-*` | Headers editor, same suffixes |
| `api-tester-response`, `api-tester-response-status`, `api-tester-response-time`, `api-tester-response-body` | Response viewer |

The auth selectors come from the shared `devtools.apiExplorer.auth` group of `sel()` (`src/lib/selectors/domains/devtools.selectors.ts`), the same ones the API Explorer uses; the team selector uses `devtools.apiExplorer.team.*`.

## Testing

### Unit Tests

**Location:** `packages/core/tests/jest/components/devtools/api-tester/`

- `url-builder.test.ts` - 71 tests
- `useApiRequest.test.ts` - 33 tests

**Run:**

```bash
pnpm test:core -- --testPathPatterns="api-tester"
```

### E2E Tests

**Location:** `apps/dev/tests/cypress/e2e/uat/_core/devtools/api-tester.cy.ts` (in the monorepo)

**Run:**

```bash
pnpm cy:run --spec "**/api-tester.cy.ts"
```

## Related Files

```text
packages/core/src/components/devtools/api-tester/
├── index.ts                    # Barrel export
├── types.ts                    # TypeScript types
├── ApiTester.tsx               # Main component
├── MethodSelector.tsx          # Method selector
├── PathParamsEditor.tsx        # Path params editor
├── KeyValueEditor.tsx          # Key-value editor
├── AuthSelector.tsx            # Auth selector + bypass
├── TeamSelector.tsx            # Team selector (the x-team-id header)
├── PayloadEditor.tsx           # JSON editor
├── ResponseViewer.tsx          # Response viewer
├── hooks/
│   └── useApiRequest.ts        # Fetch hook
└── utils/
    └── url-builder.ts          # URL utilities

packages/core/src/routes/devtools/api/
└── [[...endpoint]]/
    └── page.tsx                # API Explorer page (list and endpoint)
```

## See Also

- [DevTools Overview](./03-devtools.md) - General DevTools documentation
- [API Authentication](../05-api/02-authentication.md) - The dual auth system
- [Generic Entity Handler](../05-api/03-dynamic-endpoints.md) - The entities handler
