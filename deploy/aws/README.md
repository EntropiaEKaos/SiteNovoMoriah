# AWS migration — container candidate

This is a non-production migration foundation. Vercel configuration remains unchanged. No AWS resource is created and no deployment or DNS change is triggered.

## Local/staging

Use Node 22, Docker and an isolated PostgreSQL instance. Build:
```sh
docker build -t moriah:candidate --build-arg NEXT_PUBLIC_SITE_URL=https://staging.example.invalid .
```

Provide required variables through a private environment file outside the Git checkout; use staging credentials and staging DB. The NEXT_PUBLIC_* build args are public only (not secrets). Supply relevant public values at build time.

```sh
APP_IMAGE=moriah:candidate APP_ENV_FILE=/secure/staging.env docker compose -f deploy/aws/compose.yaml up -d
curl -fsS 'http://127.0.0.1:3002/api/health'
```

Use the loopback-only port behind a TLS reverse proxy. Check database readiness separately at /api/health.
This repository has no committed npm lockfile; the candidate uses the existing CI install strategy. Generate and review the lockfile before production and switch to npm ci.

## AWS rollout gates

- Provision only after budget approval; use tags, budget alerts, encrypted storage, SSM and least-privilege roles.
- Create ECR and an OIDC GitHub role restricted to this repository and protected release environment; use immutable SHA tags/digests, not access keys.
- Deploy an approved digest after CI and readiness checks; preserve the previous digest.
- Keep Vercel production and DNS unchanged until the staging rollout and functional tests pass.
- Backup data and test restoration; use backwards-compatible migrations and separate approval. Image rollback does not reverse DB migrations.
- This workflow verifies candidate image build/startup only; existing project CI is still required.

Preserve PostgreSQL, AWS S3, CloudFront, Firebase and PMS integrations. Review migrations and backup before running npm run db:deploy with the verified direct database URL; never run migrations on each boot. Replace the Vercel cron (06:00 UTC) with ONE scheduler only after cutover. Invoke `docker compose -f deploy/aws/compose.yaml exec -T app node deploy/aws/sync-channels.mjs` on the running app, with the same Compose variables. Disable the previous trigger before enabling the replacement. Validate bookings, finance, Smoobu/iCal and occupancy.
