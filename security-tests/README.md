# Security tests

Automated checks for `Security_Testing_and_Fix_Plan.pdf` (test IDs match Section 5 of the plan).
Run them before every release. They use an **isolated copy**:

- database `carparts_sectest` (created next to your DB from `backend/.env`; your data is never touched)
- backend on port 3101, emails captured locally by `smtp-sink.js`, SMS disabled
- frontend on port 5174 (browser tests only)

## Run

```bash
cd security-tests
node setup-db.js                       # once, or to start clean
node smtp-sink.js &                    # captures emails into ./mail
bash start-server.sh > server.log 2>&1 &   # wait for "Server running on port 3101"
node run-tests.js                      # ~85 API checks, exits non-zero on any failure

# Browser checks (needs: pip install playwright, and Microsoft Edge)
(cd ../frontend && VITE_API_URL=http://localhost:3101 npx vite --port 5174 --strictPort) &
python e2e.py                          # run after run-tests.js (it uses the admin MFA secret it creates)
```

Restart `start-server.sh` before re-running `run-tests.js`: the rate-limit tests expect fresh counters.

## Optional: SQL injection scan

```bash
pip install sqlmap
sqlmap -u "http://localhost:3101/api/auth/login" --method=POST \
  --data='{"email":"nobody@test.local","password":"abc","role":"customer"}' \
  --headers="Content-Type: application/json\nX-Requested-With: XMLHttpRequest" \
  --technique=BEU --level=3 --risk=2 --dbms=PostgreSQL --tamper=xforwardedfor --batch --ignore-code=400,401,404,429
```

Never point these tools at production.
