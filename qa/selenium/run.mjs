// Selenium WebDriver smoke suite. Runs on each requested browser (default: chrome,safari); a browser
// that cannot start here is reported as SKIPPED with the reason, never as passed.
import { Builder, By, until } from 'selenium-webdriver';
import chrome from 'selenium-webdriver/chrome.js';
import { withDevServer } from '../scripts/with-dev-server.mjs';

const browsers = (process.env.QA_BROWSERS || 'chrome,safari,firefox').split(',');

const checks = [
  ['login page loads with title and Google button', async (d, base) => {
    await d.get(`${base}/login`);
    const h1 = await d.wait(until.elementLocated(By.css('h1')), 15000);
    const text = await h1.getAttribute('textContent');
    if (!text.includes('Sign in to start your exam')) throw new Error(`heading missing: ${text}`);
    const btn = await d.wait(until.elementLocated(By.css('button.st-login__google')), 15000);
    await d.wait(until.elementIsVisible(btn), 10000);
    await d.wait(until.elementIsEnabled(btn), 10000);
  }],
  ['login page lists the 3 sign-in steps', async (d, base) => {
    await d.get(`${base}/login`);
    await d.wait(until.elementLocated(By.css('.st-login__steps')), 15000);
    const n = (await d.findElements(By.css('.st-login__steps li'))).length;
    if (n < 3) throw new Error(`expected >=3 steps, got ${n}`);
  }],
  ['landing page renders', async (d, base) => {
    await d.get(`${base}/landing`);
    await d.wait(until.elementLocated(By.css('#root *')), 15000);
    if (!(await d.getCurrentUrl()).endsWith('/landing')) throw new Error('unexpected redirect');
  }],
  ['signed-out /examcode redirects to /login', async (d, base) => {
    await d.get(`${base}/examcode`);
    await d.wait(until.urlContains('/login'), 15000);
  }],
  ['signed-out /admin redirects to /login', async (d, base) => {
    await d.get(`${base}/admin`);
    await d.wait(until.urlContains('/login'), 15000);
  }],
  ['responsive: narrow window shows "make this window larger"', async (d, base) => {
    await d.manage().window().setRect({ width: 600, height: 800 });
    await d.get(`${base}/login`);
    await d.wait(until.elementLocated(By.xpath("//h1[contains(.,'Make this window a bit larger')]")), 15000);
    await d.manage().window().setRect({ width: 1280, height: 800 });
  }],
];

const results = [];
await withDevServer(async (base) => {
  for (const name of browsers) {
    let driver;
    try {
      const b = new Builder().forBrowser(name);
      if (name === 'chrome') b.setChromeOptions(new chrome.Options().addArguments('--headless=new', '--window-size=1280,800'));
      driver = await b.build();
      await driver.manage().window().setRect({ width: 1280, height: 800 });
    } catch (e) {
      results.push({ name, skipped: String(e.message).split('\n')[0] });
      continue;
    }
    const r = { name, passed: 0, failed: [] };
    for (const [title, fn] of checks) {
      try { await fn(driver, base); r.passed += 1; console.log(`  ✓ [${name}] ${title}`); }
      catch (e) { r.failed.push(title); console.log(`  ✗ [${name}] ${title}: ${e.message}`); }
    }
    await driver.quit().catch(() => {});
    results.push(r);
  }
});
console.log('\nSummary');
for (const r of results) console.log(r.skipped ? `  ${r.name}: SKIPPED (${r.skipped})` : `  ${r.name}: ${r.passed}/${checks.length} passed`);
process.exit(results.some((r) => r.failed?.length) || !results.some((r) => !r.skipped) ? 1 : 0);
