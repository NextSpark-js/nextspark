#!/usr/bin/env node

/**
 * `nextspark auth:otp <email>`: prints the current email code (sign-in, email verification or password reset) of an
 * address, so the project owner can test the code flows without a mailbox. Codes are stored encrypted with the server
 * secret (lib/auth/otp-storage), so it decrypts with the project's own: BETTER_AUTH_SECRETS, BETTER_AUTH_SECRET or
 * AUTH_SECRET, as Better Auth resolves it. Without one it refuses.
 *
 * Reads the `verification` table over DATABASE_SERVICE_URL (the table is service-only under RLS), or DATABASE_URL.
 * Prints the code and nothing else on stdout; anything that stops it goes to stderr with exit code 1.
 */

import { scriptClient } from './ssl-config.mjs';
import { rememberSecrets, scrub } from './destination.mjs';

const OTP_TYPES = ['sign-in', 'email-verification', 'forget-password'];
const env = process.env;

function fail(message) {
  console.error(`❌ ${message}`);
  process.exit(1);
}

/** The key Better Auth encrypts with: the versioned secrets (with the single one as the legacy key), or the single secret. */
function secretKey(environment) {
  const legacy = environment.BETTER_AUTH_SECRET || environment.AUTH_SECRET || '';
  const versioned = environment.BETTER_AUTH_SECRETS?.trim();
  if (!versioned) return legacy || null;
  const entries = versioned.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
    const at = entry.indexOf(':');
    return [Number.parseInt(entry.slice(0, at), 10), entry.slice(at + 1).trim()];
  });
  if (entries.length === 0 || entries.some(([version, value]) => !Number.isInteger(version) || !value)) return null;
  return { keys: new Map(entries), currentVersion: entries[0][0], legacySecret: legacy || undefined };
}

const args = process.argv.slice(2);
if (args.length !== 1 || !args[0].includes('@')) fail('Usage: nextspark auth:otp <email>');
const email = args[0].trim().toLowerCase();

const key = secretKey(env);
if (!key) fail("No secret: set BETTER_AUTH_SECRET (or BETTER_AUTH_SECRETS) as the app has it. The codes are encrypted with it.");
const url = env.DATABASE_SERVICE_URL || env.DATABASE_URL;
if (!url) fail('DATABASE_URL is not set.');
rememberSecrets(env.DATABASE_SERVICE_URL, env.DATABASE_URL);

const { symmetricDecrypt } = await import('better-auth/crypto');
const client = scriptClient(url);
let row;
try {
  await client.connect();
  ({ rows: [row] } = await client.query(
    `SELECT value FROM "verification" WHERE identifier = ANY($1) AND "expiresAt" > now() ORDER BY "createdAt" DESC LIMIT 1`,
    [OTP_TYPES.map((type) => `${type}-otp-${email}`)],
  ));
} catch (error) {
  fail(`The verification table could not be read: ${scrub(error.message)}`);
} finally {
  await client.end().catch(() => {});
}
if (!row) fail(`No current code for ${email}.`);

// The stored value is "<code>:<attempts>"; the encrypted code has no colon
const colon = row.value.lastIndexOf(':');
const stored = colon === -1 ? row.value : row.value.slice(0, colon);
let code;
try {
  code = await symmetricDecrypt({ key, data: stored });
} catch {
  fail("The current code could not be decrypted with this project's secret (it is not the app's secret, or the code was stored before codes were encrypted: ask for a new one).");
}
console.log(code);
