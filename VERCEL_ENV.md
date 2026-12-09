# Vercel Environment Variables — QR-Ashram

> **For AI agents and developers**: This document maps self-hosted Supabase secrets
> to Vercel environment variable names. Use this as the single source of truth
> when configuring Vercel deployments.

## Required Environment Variables

| Vercel Env Var Name | Value | Scope | Exposed to Browser? |
|---------------------|-------|-------|---------------------|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://ashram-api.quantum-rishi.com` | Preview, Production | Yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | See [Secret Source](#secret-source) | Preview, Production | Yes (safe — RLS enforced) |
| `SUPABASE_SERVICE_ROLE_KEY` | See [Secret Source](#secret-source) | Production only | **No** (server-side only) |
| `SUPABASE_STORAGE_URL` | `http://172.20.4.8:5000` | Production, Development | **No** (server-side only) |
| `NEXT_PUBLIC_APP_URL` | `https://ashram.quantum-rishi.com` | Production | Yes |
| `NEXT_PUBLIC_SITE_URL` | `https://quantum-rishi.com` | Production | Yes |

### Edge Function Variables (Billing Governance)

These are deployed as **Vercel production environment variables** (edge functions run on Vercel, not Supabase edge runtime).

> **Configured: 2026-03-23** — All 4 variables set in Vercel production. Resend domain verified. End-to-end email delivery tested.

| Variable | Value | Scope | Notes |
|----------|-------|-------|-------|
| `ALERT_EMAIL_FROM` | `alerts@quantum-rishi.com` | Production | Resend-verified sender |
| `ALERT_EMAIL_TO` | `devops@quantum-rishi.com` | Production | DevOps alert inbox |
| `RESEND_API_KEY` | See [Secret Source](#secret-source) | Production | Send-only, quantum-rishi.com domain. Also at `/data/secrets/resend-api-key` (0600 root:root) |
| `BILLING_CRON_SECRET` | See [Secret Source](#secret-source) | Production | Cron auth header (`Authorization: Bearer ...`; `x-cron-secret` accepted for legacy callers). Also at `/data/secrets/billing-cron-secret` (0600 root:root). Rotated 2026-03-23. |
| `TELEGRAM_BOT_TOKEN` | See [Secret Source](#secret-source) | Production | Token from @BotFather for the QR-Ashram alerts bot. Omit to disable Telegram notifications (fail-safe). |
| `TELEGRAM_CHAT_ID` | See [Secret Source](#secret-source) | Production | Numeric chat/channel ID that the bot posts to (e.g. `-100xxxxxxxxxx` for a channel). Omit to disable. |

Delivery policy note (v1.1.1): Telegram/email dispatch uses severity cooldowns and dedupe persistence from the database migration `20260327150000_alert_delivery_policy.sql`; apply migrations before app deploy.

## Naming Rules

- **`NEXT_PUBLIC_` prefix** = exposed to the browser bundle. Only use for values safe to be public.
- **`SUPABASE_SERVICE_ROLE_KEY`** has **no** `NEXT_PUBLIC_` prefix — it bypasses RLS and must **never** reach the client.
- **`NEXT_PUBLIC_SUPABASE_ANON_KEY`** is safe to expose — it only works within Row Level Security policies.

## Secret Source

Secrets originate from the self-hosted Supabase school stack on QR-Ecosystem server.

**Server location**: `/data/docker/supabase-school/.env` (permissions: `0600 root:root`)

**Mapping from server `.env` to Vercel**:

| Server `.env` Key | Vercel Env Var Name |
|--------------------|---------------------|
| `API_EXTERNAL_URL` | `NEXT_PUBLIC_SUPABASE_URL` |
| `ANON_KEY` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` |
| `SERVICE_ROLE_KEY` | `SUPABASE_SERVICE_ROLE_KEY` |
| `SUPABASE_STORAGE_URL` | `SUPABASE_STORAGE_URL` |

**Retrieve values**:
```bash
sudo cat /data/docker/supabase-school/.env
```

## Actual Values (Production)

> **WARNING**: Never commit production secrets to version control.
> Retrieve values from the server using the command above.

```env
NEXT_PUBLIC_SUPABASE_URL=https://ashram-api.quantum-rishi.com
NEXT_PUBLIC_SUPABASE_ANON_KEY=<retrieve from server — see Secret Source above>
SUPABASE_SERVICE_ROLE_KEY=<retrieve from server — see Secret Source above>
SUPABASE_STORAGE_URL=http://172.20.4.8:5000
NEXT_PUBLIC_APP_URL=https://ashram.quantum-rishi.com
NEXT_PUBLIC_SITE_URL=https://quantum-rishi.com
```

## Vercel Dashboard Setup

1. Go to [vercel.com](https://vercel.com) → QR-Ashram project → **Settings** → **Environment Variables**
2. Add each variable from the table above
3. Set `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_STORAGE_URL` to server-side environments only
4. Set `NEXT_PUBLIC_*` variables to **all environments** (Production + Preview + Development)
5. Redeploy to pick up new variables

## Preview Environments

For Vercel preview deployments (PR branches), use the **same** Supabase backend — the school stack handles multi-tenancy via RLS, not separate databases per environment.

| Env Var | Preview Value |
|---------|---------------|
| `NEXT_PUBLIC_SUPABASE_URL` | Same as production |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Same as production |
| `SUPABASE_SERVICE_ROLE_KEY` | **Do not set** in preview (prevents accidental RLS bypass) |
| `SUPABASE_STORAGE_URL` | Set only when the preview runtime can reach the storage container directly |

## Security Checklist

- [ ] `SUPABASE_SERVICE_ROLE_KEY` is **not** prefixed with `NEXT_PUBLIC_`
- [ ] `SUPABASE_STORAGE_URL` points directly to the storage container, not the public API URL
- [ ] `SUPABASE_SERVICE_ROLE_KEY` is set to Production scope only
- [ ] No secrets are committed to the repo (check `.gitignore` includes `.env`)
- [ ] `NEXT_PUBLIC_SUPABASE_URL` points to `ashram-api.quantum-rishi.com` (not `localhost`)

## Related Files

| File | Purpose |
|------|---------|
| `.env.example` | Template with empty values for local dev |
| `INFRASTRUCTURE.md` | Full server infrastructure contract |
| `supabase/` | Migrations, Edge Functions, seed data |

---

## Razorpay Integration Variables

| Variable | Scope | Description |
|----------|-------|-------------|
| `RAZORPAY_WEBHOOK_SECRET` | Production | HMAC-SHA256 signing secret for incoming Razorpay webhooks. Retrieved from Razorpay Dashboard → Webhooks → *Secret*. **Never expose to the browser.** |
| `RAZORPAY_KEY_ID` | Production | Razorpay API key ID (public identifier, used for order creation). |
| `RAZORPAY_KEY_SECRET` | Production | Razorpay API key secret (server-side only). |

**Server location**: Razorpay credentials are stored at `/data/secrets/razorpay.env` (permissions `0600 root:root`) on the production server.

### Staging GitHub Actions Secrets

The following secrets must be configured in the **GitHub repository → Settings → Secrets and variables → Actions** and in the **GitHub "staging" environment** for the `staging-webhook-replay.yml` workflow:

| GitHub Secret | Value | Notes |
|---------------|-------|-------|
| `RAZORPAY_WEBHOOK_SECRET_STAGING` | Separate staging webhook secret from Razorpay Dashboard | Create a dedicated staging webhook endpoint in Razorpay and use its secret. |
| `STAGING_APP_URL` | `https://staging.ashram.quantum-rishi.com` (or your staging URL) | Base URL for the staging app. Do not include trailing slash. |

**GitHub environment setup** (required for `staging-webhook-replay.yml`):
1. Go to GitHub repo → **Settings** → **Environments** → **New environment** → name: `staging`
2. Add required reviewers (recommend: `devops@quantum-rishi.com` GitHub user or team)
3. Add the two secrets above under the `staging` environment
4. Enable **"Prevent self-review"** — the staging window should never be self-approved
