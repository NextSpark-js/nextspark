import { test } from 'node:test'
import assert from 'node:assert/strict'

import { portMismatchWarning } from '../src/commands/dev.js'

test('a dev server on another port than the local address of the app says what to set', () => {
  const warning = portMismatchWarning('3105', 'http://localhost:3000')
  assert.match(warning ?? '', /3105/)
  assert.match(warning ?? '', /NEXT_PUBLIC_APP_URL/)
  assert.match(warning ?? '', /BETTER_AUTH_URL/)
  assert.ok(portMismatchWarning('3000', 'http://127.0.0.1:3105'))
  assert.ok(portMismatchWarning('3000', 'http://localhost')) // port 80
})

test('no warning when the port matches, or the app is behind a tunnel or a domain, or there is no valid address', () => {
  assert.equal(portMismatchWarning('3000', 'http://localhost:3000'), null)
  assert.equal(portMismatchWarning('3000', 'http://localhost:3000/base'), null)
  assert.equal(portMismatchWarning('3000', 'https://demo.example.com'), null)
  assert.equal(portMismatchWarning('3000', 'https://localhost'), null) // a local https proxy
  assert.equal(portMismatchWarning('3000', undefined), null)
  assert.equal(portMismatchWarning('3000', 'localhost'), null)
})
