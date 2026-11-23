#!/usr/bin/env bash
# Starts the backend against the isolated security-test database (never the dev DB).
# Emails go to the local SMTP sink on :2525, SMS is disabled.
SECDIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SECDIR/../backend" || exit 1
export DATABASE_URL=$(node -e "require('dotenv').config();const u=new URL(process.env.DATABASE_URL);u.pathname='/carparts_sectest';console.log(u.toString())")
export PORT=3101 NODE_ENV=development EMAIL_PROVIDER=smtp SMTP_HOST=127.0.0.1 SMTP_PORT=2525 \
  SMTP_USER=noreply@test.local SMTP_PASS=x FITSMS_API_KEY= RESEND_API_KEY= DEV_EMAIL_OVERRIDE= \
  ADMIN_EMAIL=ops-admin@test.local FRONTEND_URL=http://localhost:5174 BACKEND_URL=http://localhost:3101 \
  UPLOAD_DIR="$SECDIR/uploads" TRUST_PROXY=1
exec npx tsx src/server.ts
