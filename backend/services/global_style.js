const { db } = require('../db/database');
const { safeJsonParse } = require('./util');

const VISUAL_STYLES = [
  { id: 'papercraft', name: 'Realistic Multilayer Paper Craft', group: 'Paper & Tactile', defaultPalette: 'Saffron & Sandstone' },
  { id: 'paper-cutout', name: 'Multilayer Paper Cutout Animation', group: 'Paper & Tactile', defaultPalette: 'Terracotta & Cream' },
  { id: 'realistic-3d', name: 'Realistic 3D Animation', group: '3D & Cinematic', defaultPalette: 'Golden Morning' },
  { id: '3d-xray', name: '3D X-Ray Explainer', group: '3D & Technical', defaultPalette: 'Cyan X-Ray' },
  { id: '3d-cutaway', name: '3D Cutaway Explainer', group: '3D & Technical', defaultPalette: 'Amber Architectural' },
  { id: 'anatomical', name: 'Anatomical Visualization', group: '3D & Technical', defaultPalette: 'Bio-Luminescent' },
  { id: 'cinematic-3d', name: 'Cinematic 3D', group: '3D & Cinematic', defaultPalette: 'Teal & Gold' },
  { id: '2d-motion', name: '2D Motion Graphics', group: 'Motion & Infotainment', defaultPalette: 'Modern Saffron' },
  { id: '3d-motion', name: '3D Motion Graphics', group: 'Motion & Infotainment', defaultPalette: 'Neon Lime & Dark' },
  { id: 'documentary', name: 'Documentary Style', group: 'Storytelling', defaultPalette: 'Warm Archival' },
  { id: 'historical', name: 'Historical Visualization', group: 'Storytelling', defaultPalette: 'Ancient Parchment' },
  { id: 'mythological', name: 'Mythological Cinematic Style', group: 'Storytelling', defaultPalette: 'Divine Gold & Indigo' },
  { id: 'cartoon', name: 'Cartoon Animation', group: 'Stylized', defaultPalette: 'Vibrant Cel-Shaded' },
  { id: 'minimalist', name: 'Minimalist Explainer', group: 'Motion & Infotainment', defaultPalette: 'Clean Cream & Charcoal' },
  { id: 'infographic', name: 'Infographic Animation', group: 'Motion & Infotainment', defaultPalette: 'Neon Lime HUD' },
  { id: 'hyperrealistic', name: 'Hyperrealistic Cinematic Visualization', group: '3D & Cinematic', defaultPalette: 'Dramatic Volumetric' },
];

function snapshotProjectState(projectId) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId);
  const scenes = db.prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY scene_number ASC').all(projectId);
  return {
    visual_style: project.visual_style,
    music_style: project.music_style,
    voice_id: project.voice_id,
    voice_rate: project.voice_rate,
    voice_pitch: project.voice_pitch,
    voice_emotion: project.voice_emotion,
    logo_position: project.logo_position,
    global_settings_json: project.global_settings_json,
    script_text: project.script_text,
    scenes: scenes.map((s) => ({
      id: s.id, scene_number: s.scene_number, narration_text: s.narration_text,
      visual_prompt: s.visual_prompt, camera_move: s.camera_move, transition_type: s.transition_type,
      visual_style_override: s.visual_style_override, overlay_text: s.overlay_text,
      speed: s.speed, zoom: s.zoom, manually_customized: s.manually_customized,
    })),
  };
}

function pushUndoSnapshot(projectId) {
  const proj = db.prepare('SELECT undo_stack_json FROM projects WHERE id = ?').get(projectId);
  const stack = safeJsonParse(proj?.undo_stack_json, []);
  stack.push(snapshotProjectState(projectId));
  if (stack.length > 25) stack.shift();
  db.prepare(`UPDATE projects SET undo_stack_json = ?, redo_stack_json = '[]' WHERE id = ?`)
    .run(JSON.stringify(stack), projectId);
}

function restoreSnapshot(projectId, snap) {
  db.prepare(`
    UPDATE projects SET visual_style=?, music_style=?, voice_id=?, voice_rate=?, voice_pitch=?,
      voice_emotion=?, logo_position=?, global_settings_json=?, script_text=?, updated_at=datetime('now')
    WHERE id=?
  `).run(
    snap.visual_style, snap.music_style, snap.voice_id, snap.voice_rate, snap.voice_pitch,
    snap.voice_emotion, snap.logo_position, snap.global_settings_json, snap.script_text, projectId
  );
  const upd = db.prepare(`
    UPDATE scenes SET narration_text=?, visual_prompt=?, camera_move=?, transition_type=?,
      visual_style_override=?, overlay_text=?, speed=?, zoom=?, manually_customized=?
    WHERE id=?
  `);
  for (const s of snap.scenes || []) {
    upd.run(s.narration_text, s.visual_prompt, s.camera_move, s.transition_type,
      s.visual_style_override, s.overlay_text, s.speed, s.zoom, s.manually_customized, s.id);
  }
}

function undoProject(projectId) {
  const proj = db.prepare('SELECT undo_stack_json, redo_stack_json FROM projects WHERE id = ?').get(projectId);
  const undo = safeJsonParse(proj?.undo_stack_json, []);
  if (!undo.length) return { ok: false, error: 'Nothing to undo' };
  const redo = safeJsonParse(proj?.redo_stack_json, []);
  redo.push(snapshotProjectState(projectId));
  const target = undo.pop();
  restoreSnapshot(projectId, target);
  db.prepare('UPDATE projects SET undo_stack_json=?, redo_stack_json=? WHERE id=?')
    .run(JSON.stringify(undo), JSON.stringify(redo), projectId);
  return { ok: true, undoRemaining: undo.length, redoRemaining: redo.length };
}

function redoProject(projectId) {
  const proj = db.prepare('SELECT undo_stack_json, redo_stack_json FROM projects WHERE id = ?').get(projectId);
  const redo = safeJsonParse(proj?.redo_stack_json, []);
  if (!redo.length) return { ok: false, error: 'Nothing to redo' };
  const undo = safeJsonParse(proj?.undo_stack_json, []);
  undo.push(snapshotProjectState(projectId));
  const target = redo.pop();
  restoreSnapshot(projectId, target);
  db.prepare('UPDATE projects SET undo_stack_json=?, redo_stack_json=? WHERE id=?')
    .run(JSON.stringify(undo), JSON.stringify(redo), projectId);
  return { ok: true, undoRemaining: undo.length, redoRemaining: redo.length };
}

/**
 * Global Style Control System:
 * applyMode: 'all' | 'selected' | 'future' | 'unmodified'
 * Never silently overwrites manually customized scenes unless confirmOverwrite=true!
 */
function applyGlobalSettings(projectId, globalSettings, { applyMode = 'unmodified', selectedSceneNumbers = [], confirmOverwrite = false } = {}) {
  const scenes = db.prepare('SELECT * FROM scenes WHERE project_id = ? ORDER BY scene_number ASC').all(projectId);
  const customScenes = scenes.filter((s) => s.manually_customized === 1);
  if (applyMode === 'all' && customScenes.length > 0 && !confirmOverwrite) {
    return {
      ok: false,
      requiresConfirmation: true,
      customizedCount: customScenes.length,
      message: `${customScenes.length} scene(s) have manual customizations. Confirm overwrite or choose "Keep customized scenes unchanged".`,
    };
  }

  pushUndoSnapshot(projectId);

  const prevProj = db.prepare('SELECT global_settings_json FROM projects WHERE id = ?').get(projectId);
  const merged = { ...safeJsonParse(prevProj?.global_settings_json, {}), ...globalSettings };

  db.prepare(`
    UPDATE projects SET
      visual_style = COALESCE(?, visual_style),
      music_style = COALESCE(?, music_style),
      voice_id = COALESCE(?, voice_id),
      voice_rate = COALESCE(?, voice_rate),
      voice_pitch = COALESCE(?, voice_pitch),
      voice_emotion = COALESCE(?, voice_emotion),
      logo_position = COALESCE(?, logo_position),
      global_settings_json = ?,
      updated_at = datetime('now')
    WHERE id = ?
  `).run(
    merged.visualStyle || null,
    merged.musicStyle || null,
    merged.voiceId || null,
    merged.voiceRate || null,
    merged.voicePitch || null,
    merged.voiceEmotion || null,
    merged.logoPosition || null,
    JSON.stringify(merged),
    projectId
  );

  let updatedCount = 0;
  if (applyMode !== 'future') {
    const upd = db.prepare(`
      UPDATE scenes SET
        visual_style_override = ?,
        camera_move = COALESCE(?, camera_move),
        transition_type = COALESCE(?, transition_type),
        manually_customized = CASE WHEN ? = 1 THEN 0 ELSE manually_customized END
      WHERE id = ?
    `);
    for (const s of scenes) {
      const inSelected = selectedSceneNumbers.includes(s.scene_number);
      const shouldUpdate =
        applyMode === 'all' ||
        (applyMode === 'unmodified' && !s.manually_customized) ||
        (applyMode === 'selected' && inSelected);
      if (shouldUpdate) {
        upd.run(
          merged.visualStyle || null,
          merged.cameraMove || null,
          merged.transitionStyle || null,
          confirmOverwrite ? 1 : 0,
          s.id
        );
        updatedCount++;
      }
    }
  }

  return { ok: true, updatedScenes: updatedCount, globalSettings: merged };
}

module.exports = {
  VISUAL_STYLES,
  pushUndoSnapshot,
  undoProject,
  redoProject,
  applyGlobalSettings,
};
