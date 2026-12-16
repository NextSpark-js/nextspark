# Rate Limiting in NextSpark

## Introduction

Rate limiting is a security technique that controls how many requests a user/IP can make in a period of time. It protects your application against:

- **Brute-force attacks** (mass login attempts)
- **API abuse** (scraping, spam)
- **Denial of service (DoS)** (server overload)

## Rate Limiting Modes

NextSpark supports two rate limiting modes:

### 1. In-Memory (Default)

Stores the counters in the server's memory.

**Advantages:**
- No additional configuration
- No cost
- Works immediately

**Limitations:**
- The counters reset when the server restarts
- It does not work correctly with several instances (each server has its own counters)

**Ideal for:**
- Local development
- Applications with a single server
- Small/medium projects

### 2. Distributed Redis (Upstash)

Stores the counters in Redis, shared across all instances.

**Advantages:**
- Works with several servers
- The counters persist across restarts
- Real protection against distributed attacks

**Limitations:**
- Requires setting up Upstash (or your own Redis)
- Extra latency per request (one Redis call; not measured in the repository)

**Ideal for:**
- Production with several instances
- Applications that scale horizontally
- Strict security requirements

---

## Why Do You Need Distributed Redis?

### The Problem

Imagine you have 3 servers behind a load balancer:

```
Malicious User
       │
       ▼
 Load Balancer
   /   │   \
  ▼    ▼    ▼
 S1   S2   S3
(5)  (5)  (5)  ← Each server has its own counter
```

With in-memory rate limiting:
- Configured limit: 5 login attempts per 15 minutes
- The attacker can make 5 × 3 = **15 attempts** (5 per server)
- The rate limiting is **3 times less effective**

### The Solution

With distributed Redis, all the servers share the same counter:

```
Malicious User
       │
       ▼
 Load Balancer
   /   │   \
  ▼    ▼    ▼
 S1   S2   S3
  \    │    /
   \   │   /
    ▼  ▼  ▼
    Redis (5) ← A single shared counter
```

Now the attacker can only make **5 attempts in total**, no matter which server their requests reach.

---

## What Is Upstash?

[Upstash](https://upstash.com) is a serverless Redis service optimized for edge and serverless applications such as those deployed on Vercel.

**Features:**
- **Serverless**: you do not manage servers
- **HTTP API**: works in edge functions (Vercel, Cloudflare)
- **Pay-per-use**: you only pay for what you use
- **Global**: low latency from any region

**Alternatives:**
- Your own Redis (AWS ElastiCache, DigitalOcean, etc.)
- Upstash is the simplest option for Next.js/Vercel

---

## Configuration

### Step 1: Create an Upstash account

1. Go to [upstash.com](https://upstash.com) and create an account (free)
2. Create a new Redis database
3. Select the region closest to your server

### Step 2: Get the credentials

In the Upstash dashboard you will find:

```
REST URL: https://xxxx.upstash.io
REST Token: AxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxQ==
```

### Step 3: Set the environment variables

Add to your `.env`:

```bash
UPSTASH_REDIS_REST_URL=https://xxxx.upstash.io
UPSTASH_REDIS_REST_TOKEN=AxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxQ==
```

### Step 4: Verify

Restart your application. In the logs you should see that rate limiting uses Redis.

---

## Rate Limiting Tiers

NextSpark includes these predefined levels:

| Tier | Limit | Window | Recommended use |
|------|--------|---------|-----------------|
| `auth` | 60 requests | 15 minutes | Login, sign-up, password reset (per client address) |
| `authIdentifier` | 5 requests | 15 minutes | Asking for and verifying codes, password login (per email and client address) |
| `authAccount` | 20 requests | 15 minutes | The same sign-in requests, per email whatever the address: the ceiling for clients spread over many addresses |
| `api` | 100 requests | 1 minute | General API endpoints |
| `strict` | 10 requests | 1 hour | Sensitive operations (email/password change) |
| `read` | 200 requests | 1 minute | Reads (GET) |
| `write` | 50 requests | 1 minute | Writes (POST/PUT/DELETE) |
| `webhook` | 500 requests | 1 hour | Webhooks (the signature is the main defense) |
| `ingest` | 1000 requests | 1 minute | High-volume ingestion endpoints |

The `auth` tier charges per client address only the `POST`s of `/api/auth/*` from an explicit list (asking for/verifying a code, password login, sign-up, password reset); `sign-out`, the session and the OAuth callbacks are not charged. `authIdentifier` also counts per email when asking for and verifying a code and on password login. See [Sign-in routes](./05-api/07-rate-limiting.md#sign-in-routes-the-auth-and-authidentifier-tiers).

### Adjusting or adding tiers

In `app.config.ts` you can change the numbers of an existing tier or declare your own tiers with `rateLimit.tiers`. Without this entry, all the tiers keep the values in the table.

```typescript
// app.config.ts
export const APP_CONFIG_OVERRIDES = {
  rateLimit: {
    tiers: {
      write: { limit: 120 },                       // only changes the limit; the window stays at 1 minute
      exports: { limit: 5, windowMs: 10 * 60_000 }, // new tier: 5 requests every 10 minutes
    },
  },
}
```

```typescript
export const POST = withRateLimitTier(async (req) => { /* ... */ }, 'exports')
```

- `limit` is the number of requests per window and `windowMs` the window in milliseconds; both must be positive integers.
- An existing tier accepts either field; a new tier needs both.
- The names of the declared tiers are accepted as a type (`RateLimitTier`) and work the same with Redis and in memory.
- An invalid or missing value never leaves an endpoint without a limit: an existing tier keeps its default value and a badly declared new tier is limited like `api`. The same happens with a tier name that does not exist and is not declared (for example, because of a typo). In all three cases an error is logged once.

---

## Use in Your Code

### Checking the rate limit

```typescript
import {
  checkDistributedRateLimit,
  createRateLimitErrorResponse
} from '@nextsparkjs/core/lib/api';

export async function POST(request: Request) {
  // Get the identifier (IP or userId)
  // The client address follows NEXTSPARK_CLIENT_IP_SOURCE (@nextsparkjs/core/lib/api/client-ip)
  const ip = getClientIp(request.headers);

  // Check the rate limit
  const rateLimit = await checkDistributedRateLimit(ip, 'auth');

  if (!rateLimit.allowed) {
    return createRateLimitErrorResponse(rateLimit);
  }

  // Continue with the logic...
}
```

### Checking whether Redis is available

```typescript
import { isDistributedRateLimitAvailable } from '@nextsparkjs/core/lib/api';

if (isDistributedRateLimitAvailable()) {
  console.log('Using distributed Redis');
} else {
  console.log('Using in-memory rate limiting');
}
```

---

## Upstash Costs

### Free Tier
- 10,000 commands/day
- Enough for ~3,000-5,000 requests with rate limiting
- Ideal for development and small projects

### Pay-as-you-go Tier
- $0.20 per 100,000 commands
- No monthly limits
- Ideal for production

### Cost example

| Requests/month | Redis commands* | Estimated cost |
|--------------|-----------------|----------------|
| 100,000 | ~300,000 | $0.60 |
| 500,000 | ~1,500,000 | $3.00 |
| 1,000,000 | ~3,000,000 | $6.00 |

*Each request can generate 2-3 Redis commands (check + increment)

---

## Frequently Asked Questions

### Can I use my own Redis?

Yes, but you will need to change the configuration. Upstash uses an HTTP REST API, while traditional Redis uses the TCP protocol. The current implementation is optimized for Upstash.

### What happens if Upstash is down?

The system "fails open": if there is a connection error with Redis, the request is allowed. This avoids blocking legitimate users because of infrastructure problems.

### Do the counters reset on deploy?

- **In-memory**: yes, every deploy resets the counters
- **Redis**: no, the counters persist

### Can I change the limits?

Yes: see [Adjusting or adding tiers](#adjusting-or-adding-tiers).

---

## Summary

| Question | Answer |
|----------|-----------|
| Do I need Upstash for development? | No |
| Do I need Upstash for 1 server in production? | No (but recommended) |
| Do I need Upstash for several servers? | Yes |
| Does Upstash have a free tier? | Yes (10k commands/day) |
| Does it work without configuring anything? | Yes (it uses in-memory) |
