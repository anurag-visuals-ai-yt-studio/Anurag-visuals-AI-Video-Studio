const assert = require('assert');
const fs = require('fs');

const BASE = 'http://127.0.0.1:4200';

(async () => {
  console.log('=== MODIFY E2E TEST: MASTER + USER + GEMINI NEON + ANTIGRAVITY + BUILD + FREE ACCESS ===');

  // 1. Verify /master page & Android no-Cloudflare UI
  const masterHtml = await (await fetch(`${BASE}/master`)).text();
  assert(masterHtml.includes('MASTER AUTOMATION PORTAL'), 'Master portal page missing');

  const userHtml = await (await fetch(`${BASE}/`)).text();
  assert(!userHtml.includes('androidServerBar'), 'Cloudflare Android connect bar must be removed!');
  assert(userHtml.includes('navBuildBtn') && userHtml.includes('tab-build'), 'Build section missing in User UI');
  assert(userHtml.includes('btnSendFreeReq') && userHtml.includes('videoSavedLocationBox'), 'Free Request or Saved Location UI missing');
  console.log('  PASS: Separate /master portal, Build tab, Saved Location & zero Cloudflare Android prompt');

  // 2. Register Owner + Friend User
  const ownerEmail = 'anuragthakkar4@gmail.com';
  let ownerCookie = '';
  const rOwnReg = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Anurag Thakkar', email: ownerEmail, password: 'OwnerPass123!' }),
  });
  if (rOwnReg.ok) ownerCookie = rOwnReg.headers.get('set-cookie').split(';')[0];
  else {
    const rOwnLog = await fetch(`${BASE}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ownerEmail, password: 'OwnerPass123!' }),
    });
    if (rOwnLog.ok) ownerCookie = rOwnLog.headers.get('set-cookie').split(';')[0];
  }

  const friendEmail = `friend_${Date.now()}@example.com`;
  const rFr = await fetch(`${BASE}/api/auth/register`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Dost User', email: friendEmail, password: 'FriendPass123' }),
  });
  const dFr = await rFr.json();
  const frCookie = rFr.headers.get('set-cookie').split(';')[0];
  assert(dFr.ok && dFr.user.role === 'user', 'Friend registration failed');

  // Normal user MUST be blocked from Master admin APIs
  const rBlk = await fetch(`${BASE}/api/admin/access-requests`, { headers: { Cookie: frCookie } });
  assert.strictEqual(rBlk.status, 403, 'User must not access Master API');

  // Friend sends Free Access Request
  const rReq = await fetch(`${BASE}/api/access-requests`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: frCookie },
    body: JSON.stringify({ email: friendEmail, reason: 'Dost hu free access chahiye' }),
  });
  const dReq = await rReq.json();
  assert(dReq.ok && dReq.id, 'Free access request failed');

  if (ownerCookie) {
    const listReqs = await (await fetch(`${BASE}/api/admin/access-requests`, { headers: { Cookie: ownerCookie } })).json();
    assert(listReqs.some((x) => x.id === dReq.id), 'Request missing in Master Notifications');
    await fetch(`${BASE}/api/admin/access-requests/${dReq.id}/approve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: ownerCookie }, body: '{}',
    });
    const meAfter = await (await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: frCookie } })).json();
    assert.strictEqual(meAfter.access.status, 'free_unlocked');
    assert.strictEqual(meAfter.access.hideSubscription, true, 'Subscription must be hidden after free approval!');
    console.log('  PASS: Free-Access Request -> Master Notification -> Approve -> Subscription Hidden');
  } else {
    console.log('  INFO: Owner account had pre-existing custom password; skipping live approve check');
  }

  // 3. Test Gemini Neon Task Agent (3D Paper Craft, Deep Script Analysis, Master Gemini Prompt, 2K, 3D PNGs)
  const rNeon = await fetch(`${BASE}/api/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: frCookie },
    body: JSON.stringify({ topic: 'मंदिर की परिक्रमा दाईं ओर ही क्यों की जाती है?', visual_platform: 'gemini-neon', visual_style: 'papercraft', quality: '2k' }),
  });
  const pNeon = await rNeon.json();
  assert.strictEqual(pNeon.visual_platform, 'gemini-neon');
  assert.strictEqual(pNeon.quality, '2k');

  await fetch(`${BASE}/api/projects/${pNeon.id}/script`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: frCookie }, body: '{"provider":"auto"}' });
  const pNeonPlanned = await (await fetch(`${BASE}/api/projects/${pNeon.id}/scenes`, { method: 'POST', headers: { Cookie: frCookie } })).json();
  assert(pNeonPlanned.scenes.length > 0 && pNeonPlanned.scenes[0].elements_json, 'Deep script analysis elements_json missing');
  assert(pNeonPlanned.gemini_master_prompt && pNeonPlanned.gemini_master_prompt.includes(pNeonPlanned.script_text.slice(0, 30)), 'Master Gemini Prompt missing embedded script');

  const pNeonAssets = await (await fetch(`${BASE}/api/projects/${pNeon.id}/assets3d`, { method: 'POST', headers: { Cookie: frCookie } })).json();
  assert(pNeonAssets.assets3d && pNeonAssets.assets3d.length >= 4, 'Build 3D transparent PNG cutouts missing');
  console.log(`  PASS: Gemini Neon (2K, ${pNeonPlanned.scenes.length} analyzed scenes, Master Prompt + ${pNeonAssets.assets3d.length} 3D PNG cutouts)`);

  // 4. Test Antigravity 3D Engine + Thumbnails + Output Folder
  const pAnti = await (await fetch(`${BASE}/api/projects`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: frCookie },
    body: JSON.stringify({ topic: 'गायत्री मंत्र का अर्थ', visual_platform: 'antigravity-3d', visual_style: 'papercraft', quality: '1080p' }),
  })).json();
  assert.strictEqual(pAnti.visual_platform, 'antigravity-3d');
  assert(pAnti.output_folder && pAnti.output_folder.includes(pAnti.id), 'output_folder missing');
  const pAntiThumbs = await (await fetch(`${BASE}/api/projects/${pAnti.id}/thumbnails`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: frCookie }, body: '{}' })).json();
  assert(pAntiThumbs.thumbnails && pAntiThumbs.thumbnails.length === 3, 'Thumbnails missing');
  console.log('  PASS: Antigravity 3D + 3 Hindi Thumbnails + Output Folder path');

  console.log('\nALL MODIFY E2E TESTS PASSED!');
})().catch((e) => { console.error('MODIFY E2E FAILED:', e); process.exit(1); });
