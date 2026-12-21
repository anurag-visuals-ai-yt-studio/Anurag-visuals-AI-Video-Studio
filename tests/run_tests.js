const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const { db, ROOT, backupDatabase } = require('../backend/db/database');
const { CURATED_TOPICS, researchTopic } = require('../backend/services/research');
const { validateScriptAndScenes } = require('../backend/services/validator');
const { getProvidersStatus, generateScript, buildScenePlanFromScript, buildShortsFromProject, buildSeoPackage } = require('../backend/services/ai_providers');
const { generateVoiceoverAndMix, renderMp4Video, renderThumbnails } = require('../backend/services/renderer');
const { istToUtcIso, createUploadDraft, getChannelAnalytics } = require('../backend/services/youtube');
const { encryptSecret, decryptSecret } = require('../backend/services/security');
const { VISUAL_STYLES, applyGlobalSettings, undoProject, redoProject } = require('../backend/services/global_style');
const { probeClip, detectScenes, processClip } = require('../backend/services/clip_editor');
const { generateRecommendations } = require('../backend/services/recommendations');
const queue = require('../backend/services/job_queue');

let passed = 0;
async function test(name, fn) {
  await fn();
  passed++;
  console.log(`  PASS: ${name}`);
}

(async () => {
  console.log('=== ANURAG VISUALS - Universal AI Studio Full Test Suite ===');

  await test('SQLite DB seeded both channels & clean transparent logos', () => {
    const chs = db.prepare('SELECT * FROM channels').all();
    assert.ok(chs.length >= 2);
    assert.ok(fs.existsSync(path.join(ROOT, 'data/logos/treenetra_facts.png')));
    assert.ok(fs.existsSync(path.join(ROOT, 'data/logos/sanatan_shivoham.png')));
  });

  await test('AES-256-GCM token encryption & decryption', () => {
    const enc = encryptSecret('ya29.secret_oauth_token', ROOT);
    assert.ok(enc.startsWith('enc:'));
    assert.strictEqual(decryptSecret(enc, ROOT), 'ya29.secret_oauth_token');
  });

  await test('Database backup creates snapshot file', () => {
    const bak = backupDatabase();
    assert.ok(fs.existsSync(bak));
    fs.unlinkSync(bak);
  });

  await test('20 unique trending topics + belief/fact separation', async () => {
    assert.strictEqual(CURATED_TOPICS.length, 20);
    const r = await researchTopic('मंदिर की परिक्रमा दाईं ओर ही क्यों की जाती है?');
    assert.ok(r.factSeparationNote.includes('धार्मिक मान्यता'));
  });

  await test('16 Visual Styles, Global Settings Overwrite Guard, Undo & Redo', () => {
    assert.strictEqual(VISUAL_STYLES.length, 16);
    const pid = 'proj_test_global';
    db.prepare('DELETE FROM projects WHERE id = ?').run(pid);
    db.prepare(`INSERT INTO projects (id, channel_id, topic, visual_style) VALUES (?, 'treenetra-facts', 'Test', 'papercraft')`).run(pid);
    db.prepare(`INSERT INTO scenes (id, project_id, scene_number, narration_text, start_time, end_time, manually_customized) VALUES ('s_t1', ?, 1, 'Line 1', 0, 5, 1)`).run(pid);
    db.prepare(`INSERT INTO scenes (id, project_id, scene_number, narration_text, start_time, end_time, manually_customized) VALUES ('s_t2', ?, 2, 'Line 2', 5, 10, 0)`).run(pid);

    // Must ask confirmation before overwriting manually_customized scene when applyMode='all'
    const blocked = applyGlobalSettings(pid, { visualStyle: '3d-xray' }, { applyMode: 'all', confirmOverwrite: false });
    assert.strictEqual(blocked.requiresConfirmation, true);

    // Safe apply to unmodified scenes only
    const safeRes = applyGlobalSettings(pid, { visualStyle: '3d-xray' }, { applyMode: 'unmodified' });
    assert.strictEqual(safeRes.ok, true);
    assert.strictEqual(safeRes.updatedScenes, 1);

    // Undo & Redo
    const u = undoProject(pid);
    assert.strictEqual(u.ok, true);
    assert.strictEqual(db.prepare('SELECT visual_style FROM projects WHERE id=?').get(pid).visual_style, 'papercraft');
    const r = redoProject(pid);
    assert.strictEqual(r.ok, true);
    assert.strictEqual(db.prepare('SELECT visual_style FROM projects WHERE id=?').get(pid).visual_style, '3d-xray');
    db.prepare('DELETE FROM projects WHERE id = ?').run(pid);
  });

  await test('Real FFmpeg User Uploaded Clip Editor (probe, scene detect, 9:16 + 3d-xray + text)', async () => {
    const tmpDir = path.join(ROOT, 'data/projects/_test_e2e');
    fs.mkdirSync(tmpDir, { recursive: true });
    const srcClip = path.join(tmpDir, 'sample_src.mp4');
    const outClip = path.join(tmpDir, 'sample_out.mp4');
    execSync(`ffmpeg -y -f lavfi -i testsrc=duration=2:size=640x360:rate=24 -f lavfi -i sine=frequency=440:duration=2 -c:v libx264 -pix_fmt yuv420p -c:a aac "${srcClip}" 2>nul`);
    const meta = await probeClip(srcClip);
    assert.strictEqual(meta.width, 640);
    const cuts = await detectScenes(srcClip);
    assert.ok(Array.isArray(cuts) && cuts.length >= 1);
    const res = await processClip(srcClip, outClip, {
      style: '3d-xray', aspect: '9:16', speed: 1.0, noiseReduction: true, overlayText: 'Sanatan Test',
    });
    assert.strictEqual(res.width, 1080);
    assert.strictEqual(res.height, 1920);
  });

  await test('YouTube Analytics returns honest disconnected state & Recommendations work', async () => {
    const an = await getChannelAnalytics('treenetra-facts');
    assert.strictEqual(an.connected, false);
    const recs = generateRecommendations({ channelId: 'treenetra-facts', analytics: an });
    assert.ok(recs.recommendations.length >= 5);
    assert.ok(recs.recommendations[0].whyThisTopic.length > 10);
  });

  await test('YouTube IST scheduling & explicit approval gate', () => {
    assert.strictEqual(istToUtcIso('2026-12-25T18:30'), '2026-12-25T13:00:00.000Z');
    let blocked = false;
    try { createUploadDraft({ channelId: 'treenetra-facts', title: 'Test', visibility: 'public', approvedByUser: false }); } catch { blocked = true; }
    assert.strictEqual(blocked, true);
  });

  await test('End-to-end 3 Thumbnail variations + Hindi TTS + Paper Craft MP4 render', async () => {
    const tmpDir = path.join(ROOT, 'data/projects/_test_e2e');
    const thumbs = await renderThumbnails({
      projectDir: tmpDir, channelName: 'Treenetra Facts', logoUrl: '/media/logos/treenetra_facts.png',
      visualStyle: 'papercraft', logoPosition: 'top-right',
      variations: [
        { variant_number: 1, headline_text: 'परिक्रमा का रहस्य!', sub_text: 'जानिए गहरा भाव', logo_position: 'top-right' },
        { variant_number: 2, headline_text: 'गहरा आध्यात्मिक सत्य!', sub_text: 'सनातन परंपरा', logo_position: 'top-left' },
        { variant_number: 3, headline_text: 'क्या आप जानते हैं?', sub_text: 'Treenetra Facts', logo_position: 'top-right' },
      ],
    });
    assert.strictEqual(thumbs.length, 3);
    const vo = await generateVoiceoverAndMix({
      projectDir: tmpDir, segments: [{ id: 1, text: 'नमस्कार दोस्तों, मैं हूँ अनुराग।' }],
      voiceId: 'hi-IN-MadhurNeural', voiceRate: '+8%', musicStyle: 'devotional',
    });
    const outMp4 = path.join(tmpDir, 'test_papercraft.mp4');
    const r = await renderMp4Video({
      width: 1280, height: 720, fps: 30, channelName: 'Treenetra Facts', logoUrl: '/media/logos/treenetra_facts.png',
      visualStyle: 'papercraft', logoPosition: 'top-right',
      scenes: [{ scene_number: 1, narration_text: 'नमस्कार दोस्तों, मैं हूँ अनुराग।', start_time: 0, end_time: vo.timing.total_duration }],
      timing: vo.timing, audioWavPath: vo.mixWav, outMp4Path: outMp4,
    });
    assert.ok(fs.existsSync(outMp4) && r.sizeMB > 0.05);
  });

  console.log(`\nALL ${passed} TESTS PASSED!`);
  process.exit(0);
})().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
