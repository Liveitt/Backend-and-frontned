# Security policy

Liveit is a small, privacy-focused app. Security reports are welcome and are
read by the operator directly.

## Reporting a vulnerability

Email **crzyfprojects@gmail.com** with:

- what you found and where,
- the steps to reproduce it,
- the impact you believe it has,
- and any logs, screenshots or a proof of concept.

Please do **not** open a public issue for a suspected vulnerability. Do not test
against other people's accounts, run destructive payloads, or attempt to access
data that is not yours. A good-faith test against your own account is fine.

## Scope

In scope:

- the hosted app at <https://liveit.site> (alias <https://liveit.fastapicloud.dev>),
- the API under `/api/`,
- the browser extension in `extension/`,
- authentication, session and device-token handling,
- user-data isolation between accounts.

Out of scope:

- denial-of-service or volumetric attacks,
- social engineering,
- findings that require a rooted device, a compromised browser profile or
  malware already running on the user's machine,
- missing email DNS records (SPF/DKIM/DMARC) unless they enable spoofing of
  Liveit mail,
- third-party services (Google sign-in, Cloudflare, FastAPI Cloud, Mozilla
  Add-ons).

## What to expect

- We aim to acknowledge a report within a few days.
- We will tell you whether we can reproduce it, and keep you updated while a fix
  is prepared.
- Please give us reasonable time to fix the issue before publishing details.
- There is no paid bounty; credit is given if you want it.

## Current security posture

- Google OAuth only; no passwords are stored.
- HttpOnly, SameSite=Lax session cookies; `Secure` whenever the deployment is
  HTTPS.
- 256-bit session and device tokens, stored as SHA-256 hashes.
- Per-user data isolation enforced in the ORM and covered by tests.
- CSRF origin checks, CORS allow-list, CSP, HSTS, `nosniff`, frame denial and a
  no-referrer policy.
- Rate limiting on sensitive endpoints; request bodies capped at 2 MB.
- No third-party analytics, advertising scripts or remote code.
- Feedback is rate-limited per account to protect the operator inbox.
- Device tokens are least-privilege: they read only the focus lock, can only stop a lock, and
  cannot read the profile.
- The Android client is not part of this release; the phone ingest endpoint is
  reserved for the future app.
