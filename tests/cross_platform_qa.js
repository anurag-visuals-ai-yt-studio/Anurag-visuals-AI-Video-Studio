const assert = require('assert');
const puppeteer = require('puppeteer-core');
const { db } = require('../backend/db/database');
const { findChrome } = require('../backend/services/renderer');

const BASE = 'http://127.0.0.1:4200';

(async () => {
  console.log('=== PHASE 14: CROSS-PLATFORM QA (ANDROID / WINDOWS / iOS) ===');
  const browser = await puppeteer.launch({
    executablePath: findChrome(),
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const createdEmails = [];

  try {
    // ---------------------------------------------------------
    // 0. PUBLIC VISITOR & SECURITY ISOLATION AUDIT
    // ---------------------------------------------------------
    const pubRes = await fetch(`${BASE}/api/public/info`).then((r) => r.json());
    assert.strictEqual(pubRes.appName, 'ANURAG VISUALS AI YT STUDIO');
    assert.strictEqual(pubRes.plans.length, 2);

    const unauthProj = await fetch(`${BASE}/api/projects`);
    assert.strictEqual(unauthProj.status, 401);
    const unauthAdmin = await fetch(`${BASE}/api/admin/overview`);
    assert.strictEqual(unauthAdmin.status, 403);

    for (const ep of ['/sitemap.xml', '/robots.txt', '/privacy', '/terms', '/api/health', '/api/features/status', '/api/branding', '/assets/brand_logo.png', '/favicon.ico', '/downloads-bin/ANURAG_VISUALS_AI_YT_STUDIO.exe', '/downloads-bin/AnuragVisualsAIStudio-release.apk']) {
      const r = await fetch(`${BASE}${ep}`);
      assert.strictEqual(r.status, 200, `Expected 200 on ${ep}, got ${r.status}`);
    }
    console.log('  PASS: Public SEO, legal pages, health, EXE download & 401/403 isolation');

    // ---------------------------------------------------------
    // TEST 1: ANDROID USER (390x844 Mobile Chrome)
    // ---------------------------------------------------------
    const pAnd = await browser.newPage();
    await pAnd.setUserAgent('Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Mobile Safari/537.36');
    await pAnd.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await pAnd.goto(BASE, { waitUntil: 'networkidle0' });

    const landingVis = await pAnd.evaluate(() => ({
      pub: getComputedStyle(document.getElementById('publicLanding')).display,
      app: getComputedStyle(document.getElementById('appShell')).display,
      bodyText: document.body.innerText,
    }));
    assert.strictEqual(landingVis.pub, 'block');
    assert.strictEqual(landingVis.app, 'none');
    assert.strictEqual(landingVis.bodyText.includes('Treenetra Facts'), false, 'Public page leaked private channel!');
    assert.strictEqual(landingVis.bodyText.includes('Sanatan Shivoham'), false, 'Public page leaked private channel!');

    // Sign up Android user
    const andEmail = `android_${Date.now()}@test.local`;
    createdEmails.push(andEmail);
    await pAnd.click('button[onclick="openAuthModal(\'signup\')"]');
    await pAnd.type('#authName', 'Android Tester');
    await pAnd.type('#authEmail', andEmail);
    await pAnd.type('#authPass', 'Pass1234!');
    await pAnd.click('#btnAuthSubmit');
    await pAnd.waitForFunction(() => getComputedStyle(document.getElementById('appShell')).display !== 'none', { timeout: 10000 });

    const andState = await pAnd.evaluate(() => ({
      trial: document.getElementById('trialPill').textContent,
      mobNav: getComputedStyle(document.getElementById('mobileNav')).display,
      channelsText: document.getElementById('channelSelect').innerText,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    assert.strictEqual(andState.trial, '3-Day Free Trial');
    assert.strictEqual(andState.mobNav, 'flex');
    assert.strictEqual(andState.channelsText.includes('Treenetra Facts'), false, 'New user saw owner channel!');
    assert.strictEqual(andState.overflow, false, 'Android layout has horizontal overflow');

    // Create script & plan scenes using Mobile Bottom Nav
    await pAnd.click('#mobileNav button[data-tab="dashboard"]');
    await pAnd.type('#topicInput', 'Android Mobile Test Topic');
    await pAnd.evaluate(() => {
      const el = document.getElementById('btnGenScriptOnly');
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (hit && hit !== el && !el.contains(hit)) {
        console.log('DIAG hit:', hit.tagName, hit.id, hit.textContent, 'rect:', r);
      }
      el.click();
    });
    await pAnd.waitForFunction(() => document.getElementById('scriptEditor').value.length > 50, { timeout: 10000 });
    await pAnd.evaluate(() => document.getElementById('btnPlanScenes').click());
    await pAnd.waitForFunction(() => document.querySelectorAll('#scenesContainer .scene-row').length >= 3, { timeout: 10000 });

    // Verify 3-Day Trial Expiry Enforcement (server-side!)
    db.prepare("UPDATE users SET trial_expires_at = '2020-01-01T00:00:00.000Z' WHERE email = ?").run(andEmail);
    const expiredStatus = await pAnd.evaluate(async () => {
      const r = await fetch('/api/projects', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: 'Should Be Blocked' }),
      });
      return r.status;
    });
    assert.strictEqual(expiredStatus, 402, 'Expired trial was NOT blocked with 402!');
    await pAnd.close();
    console.log('  PASS: TEST 1 (Android 390x844 mobile UI, registration, 3-day trial & expiry lock)');

    // ---------------------------------------------------------
    // TEST 2: WINDOWS DESKTOP USER (1366x768) — Isolated Browser Context
    // ---------------------------------------------------------
    const ctxWin = await browser.createBrowserContext();
    const pWin = await ctxWin.newPage();
    await pWin.setViewport({ width: 1366, height: 768 });
    await pWin.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pWin.waitForFunction(() => document.querySelectorAll('#publicPricingGrid .plan-card').length > 0);
    const winEmail = `win_${Date.now()}@test.local`;
    createdEmails.push(winEmail);
    await pWin.click('button[onclick="openAuthModal(\'signup\')"]');
    await pWin.type('#authName', 'Windows Tester');
    await pWin.type('#authEmail', winEmail);
    await pWin.type('#authPass', 'Pass1234!');
    await pWin.click('#btnAuthSubmit');
    await pWin.waitForFunction(() => getComputedStyle(document.getElementById('appShell')).display !== 'none', { timeout: 10000 });

    const winLayout = await pWin.evaluate(() => ({
      sidebar: getComputedStyle(document.querySelector('.sidebar')).display,
      adminBtn: getComputedStyle(document.getElementById('btnAdminNav')).display,
    }));
    assert.strictEqual(winLayout.sidebar, 'flex');
    assert.strictEqual(winLayout.adminBtn, 'none', 'Admin button visible to non-owner!');

    // Test theme toggle & logout
    await pWin.click('#btnThemeToggleApp');
    const hasLight = await pWin.evaluate(() => document.body.classList.contains('light-theme'));
    assert.strictEqual(hasLight, true);
    await pWin.click('.sidebar button[data-tab="account"]');
    await pWin.click('#btnLogout');
    await pWin.waitForNavigation({ waitUntil: 'domcontentloaded' });
    await pWin.close();
    await ctxWin.close();
    console.log('  PASS: TEST 2 (Windows Desktop 1366x768 sidebar, theme, admin isolation & logout)');

    // ---------------------------------------------------------
    // TEST 3: iOS SAFARI USER (iPhone 390x844 & iPad 768x1024) — Isolated Context
    // ---------------------------------------------------------
    const ctxIos = await browser.createBrowserContext();
    const pIos = await ctxIos.newPage();
    await pIos.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1');
    await pIos.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
    await pIos.goto(BASE, { waitUntil: 'domcontentloaded' });
    await pIos.waitForFunction(() => document.querySelectorAll('#publicPricingGrid .plan-card').length > 0);
    const iosMeta = await pIos.evaluate(() => ({
      pwaCapable: document.querySelector('meta[name="apple-mobile-web-app-capable"]')?.content,
      manifest: document.querySelector('link[rel="manifest"]')?.getAttribute('href'),
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }));
    assert.strictEqual(iosMeta.pwaCapable, 'yes');
    assert.strictEqual(iosMeta.manifest, '/manifest.json');
    assert.strictEqual(iosMeta.overflow, false);
    await pIos.setViewport({ width: 768, height: 1024, isMobile: true, hasTouch: true });
    const ipadOverflow = await pIos.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.strictEqual(ipadOverflow, false);
    await pIos.close();
    await ctxIos.close();
    console.log('  PASS: TEST 3 (iOS Safari iPhone 390x844 & iPad 768x1024 PWA meta & responsive layout)');

    console.log('\nALL CROSS-PLATFORM QA CHECKS PASSED!');
  } finally {
    // Cleanup temporary test users
    for (const em of createdEmails) {
      db.prepare('DELETE FROM users WHERE email = ?').run(em);
    }
    await browser.close();
  }
})().catch((err) => {
  console.error('CROSS-PLATFORM QA FAILED:', err);
  process.exit(1);
});
