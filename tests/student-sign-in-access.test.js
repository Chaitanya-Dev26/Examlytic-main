import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deniedFromUrl, notRegisteredMessage, readDenied } from '../src/student/pages/signInAccess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sql = fs.readFileSync(path.resolve(__dirname, '../supabase/migrations/20261215000100_sign_in_roster_only.sql'), 'utf8');

describe('Sign-in is roster only: messages', () => {
  it('no error in the URL -> nothing shown', () => {
    assert.equal(deniedFromUrl('', ''), null);
    assert.equal(deniedFromUrl('?code=abc', ''), null);
  });

  it('the server refusal (query or hash) -> the not-registered message', () => {
    const q = deniedFromUrl('?error=server_error&error_description=This+account+is+not+registered+for+Examlytic.', '');
    const h = deniedFromUrl('', '#error=access_denied&error_description=This%20account%20is%20not%20registered%20for%20Examlytic.');
    assert.equal(q.title, "You can't sign in with this account.");
    assert.deepEqual(h, q);
  });

  it("Supabase's generic hook error also gets the not-registered message", () => {
    const d = deniedFromUrl('?error=server_error&error_description=Error+running+hook+URI%3A+pg-functions%3A%2F%2Fpostgres', '');
    assert.equal(d.title, "You can't sign in with this account.");
  });

  it('any other sign-in error is shown as Google sent it', () => {
    const d = deniedFromUrl('?error=access_denied&error_description=User+cancelled', '');
    assert.equal(d.title, "Sign-in didn't finish.");
    assert.equal(d.body, 'User cancelled');
  });

  it('names the email when known', () => {
    assert.match(notRegisteredMessage('x@uni.edu').body, /^x@uni\.edu isn't on/);
    assert.match(notRegisteredMessage('').body, /^This Google account isn't on/);
  });

  it('stored message round-trips; broken values are ignored', () => {
    const m = notRegisteredMessage('a@b.co');
    assert.deepEqual(readDenied(JSON.stringify(m)), m);
    assert.equal(readDenied('{bad json'), null);
    assert.equal(readDenied(JSON.stringify({ title: 1 })), null);
    assert.equal(readDenied(null), null);
  });
});

describe('Sign-in is roster only: migration 20261215000100', () => {
  it('allows only admins, testers, roster emails and admin invites', () => {
    assert.match(sql, /u\.role = 'admin' OR u\.is_tester IS TRUE/);
    assert.match(sql, /FROM public\.student_roster r WHERE r\.email = v_email/);
    assert.match(sql, /FROM public\.admin_invites i WHERE i\.email = v_email/);
  });

  it('the any-email check is not callable from the browser', () => {
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.examlytic_sign_in_allowed\(TEXT\) FROM authenticated;/);
    assert.doesNotMatch(sql, /GRANT EXECUTE ON FUNCTION public\.examlytic_sign_in_allowed\(TEXT\) TO [^;]*authenticated/);
  });

  it('both auth hooks run only for Supabase Auth and refuse with a 403', () => {
    for (const fn of ['examlytic_before_user_created_hook', 'examlytic_custom_access_token_hook']) {
      assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\(JSONB\\) TO supabase_auth_admin;`));
      assert.match(sql, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(JSONB\\) FROM authenticated;`));
    }
    assert.equal((sql.match(/'http_code', 403/g) || []).length, 2);
  });

  it('the browser cannot create a profile for an unlisted email', () => {
    assert.match(sql, /BEFORE INSERT ON public\.users\s+FOR EACH ROW EXECUTE FUNCTION public\.protect_users_sign_in\(\)/);
  });

  it('exam access refuses an unlisted signed-in caller', () => {
    assert.match(sql, /IF auth\.uid\(\) IS NOT NULL AND NOT public\.examlytic_my_sign_in_allowed\(\) THEN\s+RETURN 'not_assigned';/);
  });
});
