const { db } = require('../db/database');
const { splitSentencesHindi } = require('./validator');

/**
 * Official AI Provider Adapters (Server-side only — API keys NEVER sent to frontend!)
 * - Gemini API (primary official REST API)
 * - Claude API (optional adapter)
 * - Google Video/Imagen API status checker (official APIs only, manual upload fallback)
 * - Free-First Local Generator (works immediately at $0 with zero hallucinations!)
 */

function getSetting(key, fallback = '') {
  if (process.env[key]) return process.env[key];
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function logUsage({ provider, model, action, inputTokens = 0, outputTokens = 0, costUsd = 0, isFree = 1, projectId = null }) {
  db.prepare(`
    INSERT INTO api_usage (provider, model, action, input_tokens, output_tokens, estimated_cost_usd, is_free, project_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(provider, model || '', action, inputTokens, outputTokens, costUsd, isFree ? 1 : 0, projectId);
}

function getProvidersStatus() {
  const geminiKey = getSetting('GEMINI_API_KEY');
  const claudeKey = getSetting('ANTHROPIC_API_KEY');
  const ytClientId = getSetting('YOUTUBE_CLIENT_ID');
  const ytClientSecret = getSetting('YOUTUBE_CLIENT_SECRET');
  const vertexProject = getSetting('GOOGLE_CLOUD_PROJECT');

  return {
    gemini: {
      configured: Boolean(geminiKey),
      model: getSetting('GEMINI_MODEL', 'gemini-2.5-flash'),
      role: 'Primary AI (optional upgrade over free local engine)',
      note: geminiKey
        ? 'Gemini API key configured server-side.'
        : 'Optional: Enter GEMINI_API_KEY in .env or Settings. Consumer Gemini subscriptions do NOT include API credits.',
    },
    claude: {
      configured: Boolean(claudeKey),
      model: getSetting('CLAUDE_MODEL', 'claude-sonnet-4-20250514'),
      role: 'Optional secondary AI adapter',
      note: claudeKey
        ? 'Claude API key configured server-side.'
        : 'Optional and NOT required. Studio runs seamlessly without Claude.',
    },
    googleVideo: {
      configured: Boolean(vertexProject && geminiKey),
      role: 'Official Google Veo / Imagen (when enabled on paid GCP project)',
      note: 'Requires billed Google Cloud Vertex AI / Gemini API access. Default free workflow uses our built-in 3D Multilayer Paper Craft Engine + manual asset upload.',
    },
    youtube: {
      configured: Boolean(ytClientId && ytClientSecret),
      role: 'Official YouTube Data API v3 (OAuth 2.0)',
      note: ytClientId && ytClientSecret
        ? 'YouTube OAuth client credentials configured.'
        : 'Enter YOUTUBE_CLIENT_ID & YOUTUBE_CLIENT_SECRET in .env to authorize channel uploads.',
    },
    localStudio: {
      configured: true,
      role: 'Free-First Built-in Engine (Edge-TTS Hindi + NumPy Devotional Music + Multilayer 3D Paper Craft + FFmpeg)',
      cost: '$0.00',
    },
  };
}

function estimateCost({ provider = 'local', scriptWords = 450 }) {
  if (provider === 'gemini') {
    const estIn = Math.round(scriptWords * 2.2);
    const estOut = Math.round(scriptWords * 3.0);
    // Rough Gemini Flash API estimate
    const usd = (estIn / 1_000_000) * 0.15 + (estOut / 1_000_000) * 0.60;
    return { provider: 'gemini', isFreeTierEligible: true, estimatedCostUsd: Number(usd.toFixed(5)), note: 'Estimated token cost if beyond Gemini API free tier.' };
  }
  if (provider === 'claude') {
    const estIn = Math.round(scriptWords * 2.2);
    const estOut = Math.round(scriptWords * 3.0);
    const usd = (estIn / 1_000_000) * 3.0 + (estOut / 1_000_000) * 15.0;
    return { provider: 'claude', isFreeTierEligible: false, estimatedCostUsd: Number(usd.toFixed(5)), note: 'Paid Anthropic API credits required.' };
  }
  return { provider: 'local', isFreeTierEligible: true, estimatedCostUsd: 0.0, note: '100% free local generation using built-in engine + Edge-TTS + FFmpeg.' };
}

async function callGemini(prompt, projectId = null, action = 'generate') {
  const apiKey = getSetting('GEMINI_API_KEY');
  if (!apiKey) throw new Error('GEMINI_API_KEY not configured');
  const model = getSetting('GEMINI_MODEL', 'gemini-2.5-flash');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.65, maxOutputTokens: 4096 },
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`Gemini API HTTP ${resp.status}: ${errTxt.slice(0, 260)}`);
  }
  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const usage = data?.usageMetadata || {};
  const inTok = usage.promptTokenCount || 0;
  const outTok = usage.candidatesTokenCount || 0;
  const cost = (inTok / 1e6) * 0.15 + (outTok / 1e6) * 0.60;
  logUsage({ provider: 'gemini', model, action, inputTokens: inTok, outputTokens: outTok, costUsd: cost, isFree: cost < 0.0001, projectId });
  return text;
}

async function callClaude(prompt, projectId = null, action = 'generate') {
  const apiKey = getSetting('ANTHROPIC_API_KEY');
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not configured (optional provider)');
  const model = getSetting('CLAUDE_MODEL', 'claude-sonnet-4-20250514');
  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      messages: [{ role: 'user', content: prompt }],
    }),
    signal: AbortSignal.timeout(45000),
  });
  if (!resp.ok) {
    const errTxt = await resp.text();
    throw new Error(`Claude API HTTP ${resp.status}: ${errTxt.slice(0, 260)}`);
  }
  const data = await resp.json();
  const text = (data?.content || []).map((c) => c.text || '').join('');
  const inTok = data?.usage?.input_tokens || 0;
  const outTok = data?.usage?.output_tokens || 0;
  const cost = (inTok / 1e6) * 3.0 + (outTok / 1e6) * 15.0;
  logUsage({ provider: 'claude', model, action, inputTokens: inTok, outputTokens: outTok, costUsd: cost, isFree: false, projectId });
  return text;
}

/**
 * Generates a complete natural 3–4 minute Hindi script strictly following
 * the 7-part structure, presenter name, and zero fabricated verses/claims.
 */
function buildLocalHindiScript(topic, channel, research = null) {
  const presenterHindi = channel.presenter === 'Anurag' ? 'अनुराग' : (channel.presenter === 'Neeraj' ? 'नीरज' : channel.presenter);
  const intro = channel.intro_text || `नमस्कार दोस्तों, मैं हूँ ${presenterHindi} और आपका स्वागत है ${channel.name} में।`;
  const outro = channel.outro_text || `अगर यह जानकारी आपको पसंद आई हो, तो वीडियो को Like और Share करें और ${channel.name} को Subscribe करना न भूलें।`;
  const cleanTopic = topic.trim().replace(/[।]+$/, '');
  const histNote = research?.historicalOrScientificContext
    ? research.historicalOrScientificContext.slice(0, 180)
    : 'ऐतिहासिक और सांस्कृतिक दृष्टि से भारत की मंदिर व आध्यात्मिक परंपराएँ सदियों के अनुभव, कला, सामुदायिक एकता और आत्म-अनुशासन का परिणाम मानी जाती हैं।';

  return [
    `क्या आपने कभी सोचा है — ${cleanTopic}? आज हम जिस परंपरा को रोज़ देखते और निभाते हैं, उसके पीछे एक ऐसा गहरा आध्यात्मिक भाव छिपा है जिसे अधिकतर लोग नहीं जानते।`,
    `${intro} आज के इस विशेष वीडियो में हम पूरी ईमानदारी, श्रद्धा और स्पष्ट तथ्यों के साथ समझेंगे — ${cleanTopic}।`,
    `जब हम किसी प्राचीन मंदिर या पवित्र स्थान में प्रवेश करते हैं, तो वहाँ का हर पत्थर, हर दीपक, हर घंटी और हर परंपरा एक विशेष मानसिक अवस्था तैयार करती है। प्राचीन भारतीय संस्कृति में बाहरी क्रियाओं का उद्देश्य केवल रस्म पूरा करना नहीं था, बल्कि मन को शांत, केंद्रित और विनम्र बनाना था।`,
    `अब सबसे महत्वपूर्ण सवाल उठता है — क्या इसके पीछे केवल पुरानी मान्यता है, या कोई गहरा आध्यात्मिक दर्शन और ऐतिहासिक परंपरा भी जुड़ी हुई है? आइए इसे अलग-अलग दृष्टिकोण से और बिना किसी अंधविश्वास या बढ़ा-चढ़ाकर कहे हुए दावे के समझते हैं।`,
    `सबसे पहले बात करते हैं धार्मिक मान्यता और आध्यात्मिक भाव की। सनातन परंपरा के अनुसार, "${cleanTopic}" हमें यह स्मरण कराता है कि मनुष्य का अहंकार सीमित है और ईश्वर की सत्ता अनंत है। जब भक्त पूरी श्रद्धा के साथ इस परंपरा का पालन करता है, तो वह अपने भीतर के अशांत विचारों को पीछे छोड़कर प्रेम, आभार और समर्पण की भावना से जुड़ जाता है।`,
    `दूसरी ओर, यदि हम ऐतिहासिक और सांस्कृतिक संदर्भ को देखें: ${histNote} इससे यह स्पष्ट होता है कि हमारे पूर्वजों ने आध्यात्मिक संदेशों को ऐसे सरल प्रतीकों और दैनिक अभ्यासों में पिरोया ताकि आम व्यक्ति भी उसे सहजता से अपने जीवन में उतार सके।`,
    `ध्यान देने योग्य एक ज़रूरी बात यह भी है कि आस्था की अपनी जगह है और आधुनिक विज्ञान की अपनी। इसलिए धार्मिक मान्यताओं को अनावश्यक या अपुष्ट वैज्ञानिक दावों से जोड़ने के बजाय, उनकी वास्तविक आध्यात्मिक सुंदरता और सांस्कृतिक महत्व को सम्मान के साथ समझना ही सबसे सही मार्ग है।`,
    `तो अगली बार जब आप मंदिर जाएँ या पूजा में बैठें, तो इस परंपरा को केवल एक आदत की तरह नहीं, बल्कि गहरे भाव और जागरूकता के साथ महसूस करें। आप देखेंगे कि भीतर एक अलग ही शांति और सकारात्मक ऊर्जा का अनुभव होता है।`,
    `इस पूरे विषय का सबसे बड़ा आध्यात्मिक संदेश यही है — सच्ची भक्ति दिखावे में नहीं, बल्कि नम्रता, कृतज्ञता, अनुशासन और दूसरों के प्रति करुणा में बसती है। यही सनातन धर्म की वास्तविक शक्ति और सौंदर्य है।`,
    `आपको यह विषय कैसा लगा और अगला वीडियो आप किस आध्यात्मिक प्रश्न पर देखना चाहते हैं, कमेंट में अवश्य लिखें। ${outro}`,
  ].join('\n\n');
}

async function generateScript({ topic, channel, research = null, provider = 'auto', projectId = null }) {
  const presenterHindi = channel.presenter === 'Anurag' ? 'अनुराग' : (channel.presenter === 'Neeraj' ? 'नीरज' : channel.presenter);
  const prompt = `You are a respectful Hindi devotional YouTube scriptwriter for the channel "${channel.name}" (Presenter: ${presenterHindi} / ${channel.presenter}).
Topic: ${topic}
Write a COMPLETE natural, grammatically correct Hindi script for a 3 to 4 minute YouTube video (~420-500 Hindi words).
Strict rules:
- Structure: 1) Powerful 10-second curiosity hook, 2) Short channel intro mentioning ${presenterHindi} and ${channel.name}, 3) Main storytelling, 4) Suspense & curiosity progression, 5) Verified explanation (clearly distinguish religious beliefs, scriptural traditions, and historical/scientific facts), 6) Spiritual takeaway, 7) Like, share and subscribe outro.
- NEVER invent Sanskrit verses, shloka citations, or false scientific claims.
- Return ONLY the spoken Hindi narration paragraphs (no stage directions, no markdown bullets).`;

  if ((provider === 'gemini' || provider === 'auto') && getSetting('GEMINI_API_KEY')) {
    try {
      const txt = await callGemini(prompt, projectId, 'script');
      if (txt && txt.trim().length > 150) return { script: txt.trim(), usedProvider: 'gemini' };
    } catch (e) {
      if (provider === 'gemini') throw e;
    }
  }
  if (provider === 'claude' && getSetting('ANTHROPIC_API_KEY')) {
    const txt = await callClaude(prompt, projectId, 'script');
    if (txt && txt.trim().length > 150) return { script: txt.trim(), usedProvider: 'claude' };
  }

  const localScript = buildLocalHindiScript(topic, channel, research);
  logUsage({ provider: 'local', model: 'built-in-hindi-v1', action: 'script', inputTokens: 0, outputTokens: localScript.split(/\s+/).length, costUsd: 0, isFree: true, projectId });
  return { script: localScript, usedProvider: 'local' };
}

/**
 * Breaks the ENTIRE script into timed scenes with 100% narration coverage.
 * Zero words skipped!
 */
function analyzeSentenceElements(text, idx, visualPlatform = 'antigravity-3d') {
  const t = String(text || '').toLowerCase();
  const characters = [];
  const objects = [];
  if (/भक्त|devotee|व्यक्ति|इंसान|आदमी|आप|हम/.test(t) || idx === 0) characters.push('3D Indian Devotee / RJ Presenter Cutout');
  if (/भगवान|शिव|देव|ईश्वर|deity|god/.test(t)) characters.push('3D Sacred Deity Aura Silhouette');
  if (/मंदिर|sanctum|गर्भगृह|temple/.test(t) || idx % 2 === 0) objects.push('3D Carved Stone Temple Layer');
  if (/परिक्रमा|दाईं|दिशा|चक्कर|clockwise|orbit/.test(t)) objects.push('3D Glowing Golden Directional Arrow');
  if (/पृथ्वी|सूर्य|earth|sun|ब्रह्मांड/.test(t)) objects.push('3D Earth & Sun Orbital Cutout');
  if (/दिया|दीपक|आरती|घंटी|lamp|bell/.test(t) || objects.length === 0) objects.push('3D Brass Diya & Floating Particle Cutout');

  return {
    platform: visualPlatform,
    characters: characters.length ? characters : ['3D Presenter / Devotee Cutout'],
    objects,
    cutoutStyle: visualPlatform === 'gemini-neon'
      ? '3D Realistic Multilayer Paper Craft with Transparent PNG Cutouts + Motion Parallax + Punchy Typography'
      : 'Antigravity 3D Spiritual Cutout & Particle Layer',
  };
}

function buildGeminiMasterHtmlPrompt({ topic, channelName, scriptText, scenes = [], quality = '2k' }) {
  const sceneSummary = (scenes || []).slice(0, 12).map((s) =>
    `Scene ${s.scene_number} [${s.start_time}s-${s.end_time}s]: ${s.narration_text} | Elements: ${s.background_desc}`
  ).join('\n');

  return `Create a complete, self-contained HTML5 + Canvas/WebGL + WebAudio video production studio page for "${topic}" (Channel: ${channelName || 'Sanatan Shivoham'}).

1. VISUAL STYLE & DEEP SCRIPT ANALYSIS:
- Analyze the full Hindi script below to identify every character, object, prop, and scenery.
- Render in Realistic 3D Multilayer Paper Craft Animation style with fibrous paper grain, deep dimensional drop shadows, and vibrant engaging colors.
- Design EVERY character, background layer, and prop separately as 3D realistic transparent-background PNG cutouts, then compose each scene with real parallax motion, floating particles, camera pan/zoom, and stylish punchy Hindi typography.
- Reserve top/corner space for the uploaded channel logo.

2. VOICEOVER, BGM & SFX:
- Voiceover: Energetic, authentic, explanatory RJ-style Hindi male voiceover covering 100% of the script without skipping a word.
- BGM: Modern sci-fi engaging & progressive background music bed below narration.
- SFX: Catchy risers, swooshes, mystery impacts, and chimes synchronized to visual transitions.

3. OUTPUT QUALITY:
- Export resolution: ${quality === '2k' ? '2K QHD (2560x1440 16:9 or 1440x2560 9:16)' : '1080p Full HD'} at 30 FPS with attractive Hindi-font thumbnail generator.

4. COMPLETE VIDEO SCRIPT (EMBEDDED — DO NOT SKIP ANY LINE):
"""
${scriptText || topic}
"""

5. PLANNED SCENE BREAKDOWN:
${sceneSummary || 'Auto-segment script into 10-14 animated 3D paper-craft scenes.'}`;
}

function buildScenePlanFromScript(scriptText, totalDurationSec = null, visualStyle = 'papercraft', visualPlatform = 'antigravity-3d') {
  const sentences = splitSentencesHindi(scriptText);
  if (sentences.length === 0) return [];

  // Group every 1–2 sentences cleanly so each scene ~ 10–18s long with dynamic camera every 2–3s
  const totalWords = sentences.reduce((a, s) => a + s.split(/\s+/).length, 0) || 1;
  const targetDur = totalDurationSec || Math.max(45, Math.round((totalWords / 132) * 60));

  const scenes = [];
  const bgThemes = [
    'Layered ancient carved sandstone temple silhouette with morning saffron sky paper cutouts',
    'Stacked Himalayan mountain paper silhouettes, golden sun halo & floating cream clouds',
    'Deep arched temple sanctum doorway cutout with warm brass hanging lamps & marigold garland',
    'Overhead concentric mandala courtyard layer with soft volumetric paper depth shadows',
    'Sacred banyan tree courtyard with flickering oil diyas and soft floating dust particles',
    'Celestial midnight-blue paper layers with golden crescent, soft lotus rings & glowing orb',
    'Minimalist dark-indigo sacred geometry archways with glowing golden saffron rim lighting',
  ];
  const cameraMoves = [
    'Slow dramatic push-in (zoom 1.0 -> 1.14)',
    'Smooth parallax pan left-to-right',
    'Gentle crane rise revealing temple shikhara',
    'Subtle orbital drift around central focal layer',
    'Parallax pull-back unveiling layered horizon',
    'Dynamic focus rack zoom with gentle sway',
  ];
  const sfxCues = [
    'Cinematic mystery sub-impact',
    'Soft bronze temple bell chime',
    'Subtle golden sparkle swoosh',
    'Gentle bansuri transition swell',
    'Warm wind & distant shrine chime',
    'Deep resonant tanpura bloom',
  ];
  const transitions = ['Cross-dissolve gold', 'Parallax slide', 'Soft light wipe', 'Paper-fold fade'];

  let cursor = 0.0;
  for (let i = 0; i < sentences.length; i++) {
    const text = sentences[i];
    const wc = text.split(/\s+/).length;
    const dur = i === sentences.length - 1
      ? Math.max(2.5, targetDur - cursor)
      : Math.max(2.8, Number(((wc / totalWords) * targetDur).toFixed(2)));
    const start = Number(cursor.toFixed(2));
    const end = Number((cursor + dur).toFixed(2));
    cursor = end;

    const isGeminiNeon = visualPlatform === 'gemini-neon';
    const styleDesc = isGeminiNeon
      ? 'Gemini Neon Task — Realistic 3D Multilayer Paper Craft animation, separate 3D transparent PNG cutouts per element, vibrant neon-gold depth layers, punchy kinetic typography, modern sci-fi progressive BGM & RJ narration'
      : (visualStyle === 'infotainment'
        ? 'Dark-mode 3D+2D hybrid infotainment motion graphics, glowing neon lime-green (#A3FF12) & crisp white HUD overlays, kinetic Hindi typography, geometric depth layers'
        : 'Realistic 3D multilayer paper craft animation, crisp fibrous paper cutout layers, dimensional drop shadows, warm saffron/gold devotional atmosphere, floating golden particles');

    const elements = analyzeSentenceElements(text, i, visualPlatform);
    scenes.push({
      scene_number: i + 1,
      narration_text: text,
      start_time: start,
      end_time: end,
      visual_prompt: `${styleDesc}. Scene depicting: "${text.slice(0, 90)}"`,
      character_desc: elements.characters.join(', '),
      background_desc: bgThemes[i % bgThemes.length],
      elements_json: JSON.stringify(elements),
      animation_notes: isGeminiNeon
        ? 'Separate 3D PNG cutouts animated independently (float, parallax, zoom), punchy Hindi typography, catchy SFX'
        : 'Multi-plane parallax shift every 2–3s, floating golden/marigold particles, flickering diya glow, subtle swaying hanging bell, animated Hindi captions',
      camera_move: cameraMoves[i % cameraMoves.length],
      sfx_cue: isGeminiNeon ? `Catchy Sci-Fi / Paper Cutout SFX: ${sfxCues[i % sfxCues.length]}` : sfxCues[i % sfxCues.length],
      transition_type: transitions[i % transitions.length],
      variant_seed: 0,
    });
  }
  return scenes;
}

/**
 * Generates 3 promotional YouTube Shorts (40–50s each) directly from the long script!
 */
function buildShortsFromProject(topic, channel, scriptText) {
  const sentences = splitSentencesHindi(scriptText);
  const cleanTopic = topic.trim().replace(/[।]+$/, '');
  const cta = channel.id === 'treenetra-facts'
    ? 'ऐसे ही प्रामाणिक सनातन तथ्यों के लिए Treenetra Facts को Follow और Subscribe करें! हर हर महादेव!'
    : 'ऐसी ही भक्ति और आध्यात्मिक कथाओं के लिए Sanatan Shivoham को Follow और Subscribe करें! ॐ नमः शिवाय!';

  const pick = (startIdx, count) => sentences.slice(startIdx, startIdx + count).join(' ') || sentences.slice(0, 2).join(' ');

  return [
    {
      short_number: 1,
      hook_text: `${cleanTopic}? 90% लोग यह गहरा अर्थ नहीं जानते!`,
      narration_text: `${cleanTopic}? सुनकर आप भी चौंक जाएँगे! ${pick(0, 3)} ${cta}`,
      cta_text: cta,
      seo: {
        title: `${cleanTopic} | पार्ट 1 #shorts #${channel.name.replace(/\s+/g, '')}`,
        description: `${cleanTopic} का गहरा आध्यात्मिक और सांस्कृतिक अर्थ। पूरा वीडियो देखने के लिए ${channel.name} चैनल पर जाएँ!\n\n#${channel.name.replace(/\s+/g, '')} #SanatanDharma #Shorts #Bhakti`,
        tags: [cleanTopic, channel.name, 'Sanatan Dharma', 'Hinduism Shorts', 'Bhakti Facts', 'Hindi Shorts'],
        hashtags: [`#${channel.name.replace(/\s+/g, '')}`, '#SanatanDharma', '#Shorts', '#Bhakti', '#HinduTradition'],
      },
    },
    {
      short_number: 2,
      hook_text: `आखिर इसके पीछे असली आध्यात्मिक दर्शन क्या है?`,
      narration_text: `आखिर इसके पीछे असली आध्यात्मिक भाव क्या है? ${pick(Math.min(3, Math.max(0, sentences.length - 3)), 3)} ${cta}`,
      cta_text: cta,
      seo: {
        title: `क्या है असली आध्यात्मिक भाव? 🙏 ${cleanTopic.slice(0, 42)} #shorts`,
        description: `धार्मिक मान्यता और ऐतिहासिक संदर्भ को सरल भाषा में समझें। ${channel.name} के साथ जुड़े रहें।`,
        tags: ['Spiritual Meaning', 'Temple Tradition', channel.name, 'Sanatan Facts', 'Shorts India'],
        hashtags: [`#${channel.name.replace(/\s+/g, '')}`, '#SpiritualIndia', '#TempleFacts', '#Shorts', '#Dharma'],
      },
    },
    {
      short_number: 3,
      hook_text: `सच्ची भक्ति और इस परंपरा का सबसे बड़ा संदेश!`,
      narration_text: `सच्ची भक्ति का सबसे बड़ा संदेश यही है! ${pick(Math.max(0, sentences.length - 3), 2)} ${cta}`,
      cta_text: cta,
      seo: {
        title: `सच्ची भक्ति का संदेश ✨ ${channel.name} #shorts`,
        description: `पूरा 3–4 मिनट का विस्तृत वीडियो हमारे चैनल ${channel.name} पर उपलब्ध है।`,
        tags: ['Bhakti Message', 'Devotional Shorts', channel.name, 'Har Har Mahadev', 'Sanatan Dharma'],
        hashtags: [`#${channel.name.replace(/\s+/g, '')}`, '#HarHarMahadev', '#Devotion', '#ReelsIndia', '#Shorts'],
      },
    },
  ];
}

/**
 * Generates full non-misleading SEO package for long video.
 */
function buildSeoPackage(topic, channel) {
  const cleanTopic = topic.trim().replace(/[।]+$/, '');
  const chTag = channel.name.replace(/\s+/g, '');
  const titles = [
    `${cleanTopic} | गहरा आध्यात्मिक अर्थ | ${channel.name}`,
    `जानिए वास्तविक परंपरा: ${cleanTopic}`,
    `${cleanTopic} — श्रद्धा, परंपरा और इतिहास`,
    `क्यों निभाते हैं हम यह परंपरा? ${cleanTopic}`,
    `${cleanTopic} का सरल और प्रामाणिक विश्लेषण | ${channel.name}`,
  ];
  const recommendedTitle = titles[0];
  const hashtags = [
    `#${chTag}`, '#SanatanDharma', '#HinduCulture', '#SpiritualKnowledge', '#Bhakti',
    '#HinduTemple', '#IndianTradition', '#HarHarMahadev', '#Dharma', '#TempleFacts',
    '#SpiritualIndia', '#SanatanFacts', '#Mantra', '#Devotion', '#Hinduism',
  ];
  const tags = [
    cleanTopic, channel.name, 'Sanatan Dharma Hindi', 'Hindu temple traditions',
    'spiritual facts in hindi', 'bhakti video', 'mythology facts', 'temple significance',
    'Sanatan Shivoham', 'Treenetra Facts', 'Indian culture', 'Hindu philosophy',
  ];
  const description = `${cleanTopic}\n\nइस वीडियो में प्रस्तुतकर्ता ${channel.presenter === 'Anurag' ? 'अनुराग (Anurag)' : 'नीरज (Neeraj)'} के साथ हम सनातन धर्म की इस सुंदर परंपरा के आध्यात्मिक भाव और सांस्कृतिक पृष्ठभूमि को पूरी श्रद्धा व स्पष्टता से समझते हैं।\n\n📌 स्पष्टीकरण नोट: इस वीडियो में धार्मिक मान्यताओं, पारंपरिक आस्था और ऐतिहासिक/वैज्ञानिक तथ्यों को अलग-अलग व सम्मानपूर्वक प्रस्तुत किया गया है।\n\nलाइक, शेयर और सब्सक्राइब करें: ${channel.name} 🚩\n\n${hashtags.slice(0, 5).join(' ')}`;

  return {
    titles,
    recommendedTitle,
    description,
    keywords: [cleanTopic, 'सनातन धर्म', 'धार्मिक परंपरा', 'मंदिर रहस्य', 'भक्ति ज्ञान', 'Hindu tradition meaning'],
    tags,
    hashtags,
    pinnedComment: `हर हर महादेव 🙏 आपको "${cleanTopic}" के बारे में यह जानकारी कैसी लगी? अगला वीडियो आप किस विषय पर देखना चाहते हैं, कमेंट में बताएँ! — ${channel.name}`,
    communityPost: `🚩 नया वीडियो लाइव!\n\nविषय: ${cleanTopic}\nआज जानें इस सनातन परंपरा के पीछे का गहरा आध्यात्मिक भाव — बिना किसी भ्रम या झूठे दावे के!\nअभी देखें हमारे चैनल ${channel.name} पर।`,
    instagramCaption: `${cleanTopic} ✨🚩\n\nहमारी सनातन परंपराओं के पीछे छिपा आध्यात्मिक भाव समझना मन को शांत करता है।\nफॉलो करें 👉 @${chTag}\n\n${hashtags.slice(0, 12).join(' ')}`,
  };
}

const VISUAL_PLATFORMS = [
  { id: 'gemini-neon', name: 'Gemini Neon Task Agent (3D Multilayer Paper Craft + RJ Voice + Sci-Fi BGM + 2K)', free: true, badge: '3D Paper Craft • 2K' },
  { id: 'antigravity-3d', name: 'Antigravity 3D Engine (Animated Characters & Script Objects)', free: true, badge: 'Free Local' },
  { id: 'local-papercraft', name: 'Built-in 3D Paper Craft & Motion Engine', free: true, badge: 'Free Local' },
  { id: 'manual-upload', name: 'Manual Asset Upload (Your Own Images / Video Clips)', free: true, badge: 'User Assets' },
];

const VOICE_PRESETS = [
  { id: 'madhur-storyteller', voiceId: 'hi-IN-MadhurNeural', rate: '+6%', pitch: '+0Hz', label: 'हिंदी पुरुष — मधुर कथावाचक (Natural Storyteller Male)' },
  { id: 'madhur-deep', voiceId: 'hi-IN-MadhurNeural', rate: '-4%', pitch: '-3Hz', label: 'हिंदी पुरुष — गंभीर आध्यात्मिक (Deep Calm Kathavachak)' },
  { id: 'madhur-energetic', voiceId: 'hi-IN-MadhurNeural', rate: '+11%', pitch: '+2Hz', label: 'हिंदी पुरुष — ऊर्जावान तथ्य वाचक (Energetic Facts Male)' },
  { id: 'madhur-shorts', voiceId: 'hi-IN-MadhurNeural', rate: '+15%', pitch: '+2Hz', label: 'हिंदी पुरुष — वायरल शॉर्ट्स (Fast Viral Hook Male)' },
  { id: 'swara-devotional', voiceId: 'hi-IN-SwaraNeural', rate: '+4%', pitch: '+0Hz', label: 'हिंदी महिला — स्वरा भक्ति (Clear Devotional Female)' },
  { id: 'swara-calm', voiceId: 'hi-IN-SwaraNeural', rate: '-4%', pitch: '-2Hz', label: 'हिंदी महिला — शांत कथा/भजन (Warm Calm Female)' },
  { id: 'swara-energetic', voiceId: 'hi-IN-SwaraNeural', rate: '+12%', pitch: '+2Hz', label: 'हिंदी महिला — ऊर्जावान शॉर्ट्स (Energetic Female)' },
  { id: 'prabhat-en', voiceId: 'en-IN-PrabhatNeural', rate: '+4%', pitch: '+0Hz', label: 'Indian English Male — PrabhatNeural' },
  { id: 'neerja-en', voiceId: 'en-IN-NeerjaExpressiveNeural', rate: '+4%', pitch: '+0Hz', label: 'Indian English Female — NeerjaExpressive' },
];

module.exports = {
  VISUAL_PLATFORMS,
  VOICE_PRESETS,
  getSetting,
  logUsage,
  getProvidersStatus,
  estimateCost,
  callGemini,
  callClaude,
  generateScript,
  buildScenePlanFromScript,
  buildGeminiMasterHtmlPrompt,
  buildShortsFromProject,
  buildSeoPackage,
};
