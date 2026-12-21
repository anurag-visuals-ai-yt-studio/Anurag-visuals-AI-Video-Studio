/**
 * Strict Script & Scene Coverage Validator
 * Ensures NO narration word/sentence is silently skipped during scene planning
 * or video rendering.
 */

function normalizeText(s) {
  return String(s || '')
    .replace(/[।,!?.;:"'()[\]{}\-—–•|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitSentencesHindi(scriptText) {
  const raw = String(scriptText || '')
    .split(/(?<=[।!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('[') && !s.startsWith('#'));

  // Never allow emoji-only or punctuation-only fragments (e.g. "🌙") to become standalone TTS segments
  const speakable = [];
  for (const s of raw) {
    const cleaned = s.replace(/[\p{Extended_Pictographic}\uFE0F]/gu, '').trim();
    if (/[\p{L}\p{N}]{2,}/u.test(cleaned)) {
      speakable.push(cleaned);
    } else if (speakable.length > 0 && cleaned.length > 0) {
      speakable[speakable.length - 1] += ` ${cleaned}`;
    }
  }
  return speakable;
}

function validateScriptAndScenes(scriptText, scenes = [], channel = null) {
  const cleanScript = String(scriptText || '').trim();
  const sentences = splitSentencesHindi(cleanScript);
  const words = normalizeText(cleanScript).split(' ').filter(Boolean);
  const wordCount = words.length;
  // Natural Hindi devotional storytelling rate ~ 125–145 words/minute
  const estDurationSec = Math.round((wordCount / 132) * 60);

  const warnings = [];
  const errors = [];

  if (wordCount < 60) {
    errors.push(`स्क्रिप्ट बहुत छोटी है (${wordCount} शब्द)। 3–4 मिनट के वीडियो के लिए लगभग 380–520 शब्द अपेक्षित हैं।`);
  } else if (wordCount < 280) {
    warnings.push(`स्क्रिप्ट की लंबाई ${wordCount} शब्द है (~${Math.round(estDurationSec / 60 * 10) / 10} मिनट)। 3–4 मिनट के लिए 380–520 शब्द बेहतर रहते हैं।`);
  }

  if (channel && channel.presenter) {
    const pName = channel.presenter;
    const pHindi = pName === 'Anurag' ? 'अनुराग' : (pName === 'Neeraj' ? 'नीरज' : pName);
    if (!cleanScript.includes(pName) && !cleanScript.includes(pHindi)) {
      warnings.push(`चैनल प्रज़ेंटर का नाम (${pHindi} / ${pName}) स्क्रिप्ट परिचय में नहीं मिला।`);
    }
  }

  // Validate scenes cover every single word of the script!
  let coveragePct = 0;
  const missingSentences = [];
  if (Array.isArray(scenes) && scenes.length > 0) {
    const combinedSceneText = normalizeText(scenes.map((s) => s.narration_text || '').join(' '));
    const sceneWords = new Set(combinedSceneText.split(' ').filter(Boolean));
    let matched = 0;
    for (const w of words) {
      if (sceneWords.has(w)) matched++;
    }
    coveragePct = words.length ? Math.round((matched / words.length) * 1000) / 10 : 100;

    for (const sent of sentences) {
      const nSent = normalizeText(sent);
      if (nSent.length > 8 && !combinedSceneText.includes(nSent)) {
        missingSentences.push(sent);
      }
    }
    if (missingSentences.length > 0) {
      errors.push(`${missingSentences.length} वाक्य किसी भी सीन में शामिल नहीं हैं (missing narration detected)।`);
    }

    // Check timeline continuity
    for (let i = 1; i < scenes.length; i++) {
      const prevEnd = Number(scenes[i - 1].end_time);
      const curStart = Number(scenes[i].start_time);
      if (Math.abs(curStart - prevEnd) > 0.35) {
        warnings.push(`Scene ${i} और Scene ${i + 1} के बीच समय अंतराल (${prevEnd}s -> ${curStart}s) मिला।`);
      }
    }
  } else {
    warnings.push('अभी Scene Planning नहीं हुई है। Generate Scenes दबाएँ।');
  }

  // Check for fabricated claims caution keywords
  const cautionMatches = [];
  const riskyPatterns = [/100%\s*वैज्ञानिक\s*प्रमाण/i, /नासा\s*ने\s*सिद्ध/i, /guarantees?\s*miracle/i];
  for (const rx of riskyPatterns) {
    if (rx.test(cleanScript)) cautionMatches.push(rx.source);
  }
  if (cautionMatches.length > 0) {
    warnings.push('संदिग्ध वैज्ञानिक/अतिशयोक्तिपूर्ण दावा मिला। कृपया धार्मिक मान्यता और ऐतिहासिक/वैज्ञानिक तथ्य स्पष्ट रूप से अलग रखें।');
  }

  return {
    ok: errors.length === 0,
    wordCount,
    sentenceCount: sentences.length,
    sceneCount: Array.isArray(scenes) ? scenes.length : 0,
    estimatedDurationSec: estDurationSec,
    coveragePct,
    missingSentences: missingSentences.slice(0, 5),
    warnings,
    errors,
  };
}

module.exports = { validateScriptAndScenes, splitSentencesHindi, normalizeText };
