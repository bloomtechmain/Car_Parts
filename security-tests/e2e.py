"""Browser (Edge) end-to-end checks of the security changes, against the isolated test stack.
Frontend :5174 -> backend :3101 -> carparts_sectest DB. Prints PASS/FAIL lines."""
import json, re, sys, time, os, glob, subprocess
from playwright.sync_api import sync_playwright

FE = os.environ.get('E2E_FRONTEND', 'http://localhost:5174')
SHOTS = os.path.join(os.path.dirname(__file__), 'shots')
os.makedirs(SHOTS, exist_ok=True)
results = []

def rec(i, name, ok, detail=''):
    results.append((i, name, ok))
    print(f"{'PASS' if ok else 'FAIL'}  {i:<6} {name}{'  -- ' + detail if detail else ''}", flush=True)

OTPLIB = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', 'backend', 'node_modules', 'otplib')).replace(os.sep, '/')

def totp(secret):
    out = subprocess.run(['node', '-e', f"console.log(require('{OTPLIB}').authenticator.generate('{secret}'))"], capture_output=True, text=True)
    return out.stdout.strip()

with sync_playwright() as p:
    b = p.chromium.launch(channel='msedge', headless=True)

    # ---- Customer login via the account-type selector ----
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    pg = ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto(FE + '/dashboard/login', wait_until='networkidle')
    pg.wait_for_timeout(1500)
    pg.screenshot(path=os.path.join(SHOTS, '01-login.png'))
    has_selector = pg.get_by_role('radio', name='Customer').count() == 1 and pg.get_by_role('radio', name='Admin').count() == 1
    rec('UI-01', 'Login page shows the account-type selector', has_selector)
    pg.fill('input[type=email]', 'customer.b@test.local')
    pg.fill('input[type=password]', 'CustomerB-Pass-5ty3!')
    pg.get_by_role('button', name=re.compile('Sign in')).click()
    pg.wait_for_url(re.compile(r'/dashboard/customer'), timeout=15000)
    pg.wait_for_timeout(1500)
    pg.screenshot(path=os.path.join(SHOTS, '02-customer.png'))
    ls = pg.evaluate('JSON.stringify(Object.assign({}, localStorage))')
    cookies = ctx.cookies('http://localhost:3101')
    sess = [c for c in cookies if c['name'] == 'cpf_session']
    js_cookie = pg.evaluate('document.cookie')
    rec('UI-02', 'Customer signs in; session is an httpOnly cookie, no token in localStorage or document.cookie',
        bool(sess) and sess[0]['httpOnly'] and 'eyJ' not in ls and 'cpf_session' not in js_cookie,
        f"httpOnly={sess[0]['httpOnly'] if sess else None} localStorage={ls[:120]}")
    rec('UI-03', 'Customer dashboard loads requests through the cookie session', pg.get_by_text('My Requests').count() > 0)

    # Logout revokes the session on the server
    saved = sess[0]['value'] if sess else ''
    pg.evaluate("() => { const s = JSON.parse(localStorage.getItem('auth-user')||'{}'); return s }")
    pg.get_by_role('button', name=re.compile('Log ?out|Sign out', re.I)).first.click()
    pg.wait_for_timeout(1500)
    r = pg.request.get('http://localhost:3101/api/customer/profile', headers={'Cookie': f'cpf_session={saved}'})
    rec('UI-04', 'Logout button revokes the session server-side (old cookie → 401)', r.status == 401, str(r.status))

    # Wrong account type: supplier creds with "Customer" selected must not open the supplier portal
    pg.goto(FE + '/dashboard/login', wait_until='networkidle')
    pg.fill('input[type=email]', 'supplier.y@test.local')
    pg.fill('input[type=password]', 'SupplierY-Pass-8ue2!')
    pg.get_by_role('button', name=re.compile('Sign in')).click()
    pg.wait_for_timeout(2500)
    rec('UI-05', 'Supplier credentials with "Customer" selected do not open any account', '/dashboard/login' in pg.url, pg.url)
    pg.get_by_role('radio', name='Supplier').click()
    pg.get_by_role('button', name=re.compile('Sign in')).click()
    try:
        pg.wait_for_url(re.compile(r'/dashboard/supplier'), timeout=15000)
        ok = True
    except Exception:
        ok = False
    rec('UI-06', 'Same credentials with "Supplier" selected open the supplier portal', ok, pg.url)
    pg.screenshot(path=os.path.join(SHOTS, '03-supplier.png'))
    rec('UI-07', 'No uncaught page errors during customer/supplier flows', not errors, '; '.join(errors)[:200])
    ctx.close()

    # ---- Open redirect guard ----
    ctx = b.new_context()
    pg = ctx.new_page()
    pg.goto(FE + '/dashboard/login?next=/%5Cevil.example/x', wait_until='networkidle')
    pg.fill('input[type=email]', 'customer.b@test.local')
    pg.fill('input[type=password]', 'CustomerB-Pass-5ty3!')
    pg.get_by_role('button', name=re.compile('Sign in')).click()
    pg.wait_for_timeout(3000)
    rec('F-11', 'Login ?next=/\\evil.example does not leave the site', pg.url.startswith(FE), pg.url)
    ctx.close()

    # ---- Admin: password + TOTP in the browser ----
    secret = open(os.path.join(os.path.dirname(__file__), 'main_secret.txt')).read().strip()
    ctx = b.new_context(viewport={'width': 1280, 'height': 900})
    pg = ctx.new_page()
    pg.goto(FE + '/dashboard/login', wait_until='networkidle')
    pg.get_by_role('radio', name='Admin').click()
    pg.fill('input[type=email]', 'main.admin@test.local')
    pg.fill('input[type=password]', 'Main-Admin-Pass-9f3K!x')
    pg.get_by_role('button', name=re.compile('Sign in')).click()
    pg.wait_for_timeout(2000)
    otp_box = pg.locator('input[autocomplete=one-time-code]')
    rec('UI-08', 'Admin password step asks for the authenticator code', otp_box.count() == 1)
    pg.screenshot(path=os.path.join(SHOTS, '04-admin-otp.png'))
    # wait for a fresh 30s window so the code was never used before
    time.sleep(30 - (time.time() % 30) + 0.5)
    otp_box.fill(totp(secret))
    pg.get_by_role('button', name=re.compile('Verify')).click()
    try:
        pg.wait_for_url(re.compile(r'/dashboard/admin$'), timeout=15000)
        ok = True
    except Exception:
        ok = False
    pg.wait_for_timeout(2000)
    pg.screenshot(path=os.path.join(SHOTS, '05-admin.png'))
    nav = pg.locator('header nav').inner_text()
    rec('UI-09', 'Main admin signs in with code; user-management links visible', ok and 'Customers' in nav and 'Security' in nav, nav.replace('\n', ' | '))
    pg.goto(FE + '/dashboard/admin/security', wait_until='networkidle')
    pg.wait_for_timeout(2500)
    pg.screenshot(path=os.path.join(SHOTS, '06-security.png'), full_page=True)
    rec('UI-10', 'Security page shows MFA on + audit log for main admin', pg.get_by_text('Two-step verification is on').count() == 1 and pg.get_by_text('Audit log').count() >= 1)
    ctx.close()

    # ---- Verify-email page with a bad token ----
    ctx = b.new_context()
    pg = ctx.new_page()
    pg.goto(FE + '/verify-email?token=' + 'b' * 64, wait_until='networkidle')
    pg.wait_for_timeout(2000)
    rec('UI-11', 'Verify-email page handles an invalid link', pg.get_by_text('Link not valid.').count() == 1)
    ctx.close()
    b.close()

passed = sum(1 for r in results if r[2])
print(f"\n{passed}/{len(results)} passed")
