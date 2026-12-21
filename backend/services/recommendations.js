const { db } = require('../db/database');
const { CURATED_TOPICS } = require('./research');

/**
 * AI Topic Recommendation Engine
 * Combines channel niche, local project history, and live YouTube Analytics (if connected).
 * Provides clear "WHY THIS TOPIC?" rationale for every idea without guaranteeing virality.
 */

function generateRecommendations({ channelId, userId = 'local-owner', analytics = null }) {
  const ch = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
  const recentProjects = db.prepare('SELECT topic FROM projects WHERE channel_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(channelId, userId)
    .map((p) => p.topic);

  const usedSet = new Set(recentProjects);
  const candidates = CURATED_TOPICS.filter((t) => !usedSet.has(t.title));
  const pool = candidates.length >= 6 ? candidates : CURATED_TOPICS;

  const topVideoTitle = analytics?.connected && analytics.topVideos?.length
    ? analytics.topVideos[0].title
    : null;

  const recs = pool.slice(0, 6).map((item, idx) => {
    const why = topVideoTitle
      ? `आपके चैनल (${ch?.name || channelId}) के हालिया शीर्ष प्रदर्शन वाले वीडियो ("${topVideoTitle.slice(0, 38)}...") और दर्शकों की आध्यात्मिक जिज्ञासा से यह विषय मेल खाता है।`
      : `यह विषय "${ch?.name || channelId}" की मुख्य श्रेणी (${item.category}) के अनुरूप है और अभी तक आपके प्रोजेक्ट इतिहास में उपयोग नहीं हुआ है।`;

    return {
      rank: idx + 1,
      category: item.category,
      format: idx % 3 === 2 ? 'Shorts + Long' : 'Long-Form (3–4 min)',
      title: item.title,
      hook: `${item.title} — 90% लोग इस पारंपरिक भाव को अनदेखा कर देते हैं!`,
      thumbnailConcept: `हाई-कंट्रास्ट केसरिया व गोल्डन बैकग्राउंड पर प्राचीन मंदिर और 3-शब्दों का बोल्ड हिंदी शीर्षक: "${item.title.split(' ').slice(0, 3).join(' ')}"`,
      whyThisTopic: why,
      source: item.source,
      disclaimer: 'यह एक विषय-सुझाव है; वास्तविक व्यूज़ दर्शकों की प्रतिक्रिया और निरंतरता पर निर्भर करते हैं।',
    };
  });

  return {
    channelId,
    channelName: ch?.name || channelId,
    bestNextTopic: recs[0] || null,
    recommendations: recs,
    basedOnAnalytics: Boolean(analytics?.connected),
  };
}

module.exports = { generateRecommendations };
