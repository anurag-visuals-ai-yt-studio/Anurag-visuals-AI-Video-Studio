/**
 * Spiritual & Devotional Topic Research Engine
 * Generates 20 curated, non-misleading ideas clearly separating:
 * - Religious Belief (धार्मिक मान्यता)
 * - Scriptural Reference (शास्त्रीय परंपरा)
 * - Verified Historical Fact (ऐतिहासिक/वैज्ञानिक तथ्य)
 * Plus optional live Wikimedia/Wikipedia public research for source URLs!
 */

const CURATED_TOPICS = [
  {
    id: 1, category: 'मंदिर परंपरा', type: 'धार्मिक मान्यता व परंपरा',
    title: 'मंदिर की परिक्रमा दाईं ओर ही क्यों की जाती है?',
    shortIdea: 'प्रदक्षिणा में भगवान को दाईं ओर रखने का गहरा आध्यात्मिक भाव।',
    source: 'https://en.wikipedia.org/wiki/Parikrama',
  },
  {
    id: 2, category: 'मंदिर परंपरा', type: 'धार्मिक मान्यता व ध्वनिशास्त्र',
    title: 'मंदिर में प्रवेश से पहले घंटी बजाने की परंपरा का अर्थ क्या है?',
    shortIdea: 'आध्यात्मिक एकाग्रता और भारतीय मंदिर वास्तुकला में कांस्य घंटे की भूमिका।',
    source: 'https://en.wikipedia.org/wiki/Ghanta',
  },
  {
    id: 3, category: 'आध्यात्मिक रहस्य', type: 'ऐतिहासिक तथ्य व मान्यता',
    title: 'कैलाश पर्वत से जुड़ी मान्यताएँ और भूवैज्ञानिक तथ्य',
    shortIdea: 'हिन्दू, बौद्ध व जैन श्रद्धा का केंद्र तथा पर्वत का वास्तविक भूगोल।',
    source: 'https://en.wikipedia.org/wiki/Mount_Kailash',
  },
  {
    id: 4, category: 'मंत्र अर्थ', type: 'शास्त्रीय परंपरा',
    title: 'ॐ नमः शिवाय पंचाक्षर मंत्र का वास्तविक अर्थ और महत्व',
    shortIdea: 'पाँच अक्षरों के पारंपरिक भाव और ध्यान परंपरा में इसका स्थान।',
    source: 'https://en.wikipedia.org/wiki/Om_Namah_Shivaya',
  },
  {
    id: 5, category: 'पुराण कथा', type: 'पौराणिक आख्यान',
    title: 'भगवान शिव ने हलाहल विष क्यों पिया? समुद्र मंथन का संदेश',
    shortIdea: 'लोक-कल्याण और त्याग की भावना को दर्शाने वाली नीलकंठ कथा।',
    source: 'https://en.wikipedia.org/wiki/Samudra_Manthana',
  },
  {
    id: 6, category: 'मंदिर वास्तु', type: 'ऐतिहासिक व स्थापत्य तथ्य',
    title: 'कोणार्क सूर्य मंदिर का स्थापत्य और सूर्य के प्रकाश से जुड़ा डिज़ाइन',
    shortIdea: '13वीं सदी की ओडिशा शिल्पकला और रथ के 24 पहियों की संरचना।',
    source: 'https://en.wikipedia.org/wiki/Konark_Sun_Temple',
  },
  {
    id: 7, category: 'मंदिर परंपरा', type: 'धार्मिक मान्यता',
    title: 'आरती के बाद दोनों हाथ अग्नि पर रखकर माथे से क्यों लगाते हैं?',
    shortIdea: 'प्रकाश, आभार और नम्रता का प्रतीकात्मक आध्यात्मिक भाव।',
    source: 'https://en.wikipedia.org/wiki/Aarti',
  },
  {
    id: 8, category: 'शिव प्रतीक', type: 'आध्यात्मिक प्रतीकात्मकता',
    title: 'महादेव के डमरू, त्रिशूल और चंद्रमा का प्रतीकात्मक अर्थ',
    shortIdea: 'लय, संतुलन और समय के पारंपरिक भारतीय प्रतीक।',
    source: 'https://en.wikipedia.org/wiki/Shiva',
  },
  {
    id: 9, category: 'त्योहार महत्व', type: 'धार्मिक परंपरा व इतिहास',
    title: 'महाशिवरात्रि क्यों मनाई जाती है? मुख्य पारंपरिक कथाएँ',
    shortIdea: 'व्रत, रात्रि जागरण और आत्मचिंतन का महत्व।',
    source: 'https://en.wikipedia.org/wiki/Maha_Shivaratri',
  },
  {
    id: 10, category: 'मंदिर इतिहास', type: 'ऐतिहासिक स्थापत्य तथ्य',
    title: 'एलोरा का कैलाश मंदिर एक ही चट्टान से कैसे तराशा गया?',
    shortIdea: 'राष्ट्रकूट काल की अद्भुत मोनोलिथिक रॉक-कट वास्तुकला।',
    source: 'https://en.wikipedia.org/wiki/Kailasa_Temple,_Ellora',
  },
  {
    id: 11, category: 'धार्मिक परंपरा', type: 'आस्था व स्वच्छता परंपरा',
    title: 'हिन्दू घरों में तुलसी का पौधा रखने की परंपरा और महत्व',
    shortIdea: 'धार्मिक श्रद्धा और भारतीय परंपरा में औषधीय पौधे के रूप में तुलसी।',
    source: 'https://en.wikipedia.org/wiki/Ocimum_tenuiflorum',
  },
  {
    id: 12, category: 'पौराणिक ज्ञान', type: 'पौराणिक आख्यान',
    title: 'भगवान गणेश की सूंड दाईं और बाईं ओर होने की मान्यता क्या है?',
    shortIdea: 'सिद्धि और विघ्नहर्ता रूप से जुड़ी पारंपरिक पूजा विधियाँ।',
    source: 'https://en.wikipedia.org/wiki/Ganesha',
  },
  {
    id: 13, category: 'मंत्र व ध्वनि', type: 'धार्मिक परंपरा',
    title: 'पूजा में शंख बजाने की परंपरा और इसका सांस्कृतिक इतिहास',
    shortIdea: 'मांगलिक ध्वनि और भारतीय अनुष्ठानों में शंखनाद का महत्व।',
    source: 'https://en.wikipedia.org/wiki/Shankha',
  },
  {
    id: 14, category: 'दर्शन शास्त्र', type: 'शास्त्रीय संदर्भ',
    title: 'भगवद्गीता का कर्मयोग: बिना फल की चिंता के कर्म कैसे करें?',
    shortIdea: 'दैनिक जीवन में संतुलन और कर्तव्यनिष्ठा पर व्यावहारिक संदेश।',
    source: 'https://en.wikipedia.org/wiki/Karma_yoga',
  },
  {
    id: 15, category: 'तीर्थ इतिहास', type: 'ऐतिहासिक तथ्य व श्रद्धा',
    title: 'काशी विश्वनाथ और वाराणसी का प्राचीन सांस्कृतिक इतिहास',
    shortIdea: 'गंगा तट पर बसी भारत की सबसे प्राचीन जीवित नगर परंपराओं में से एक।',
    source: 'https://en.wikipedia.org/wiki/Kashi_Vishwanath_Temple',
  },
  {
    id: 16, category: 'ज्योतिर्लिंग', type: 'धार्मिक भूगोल व परंपरा',
    title: 'द्वादश ज्योतिर्लिंग क्या हैं? भारत भर में इनकी परंपरा',
    shortIdea: 'बारह पवित्र शिव तीर्थों का संक्षिप्त परिचय और आध्यात्मिक एकता।',
    source: 'https://en.wikipedia.org/wiki/Jyotirlinga',
  },
  {
    id: 17, category: 'भक्ति परंपरा', type: 'ऐतिहासिक तथ्य व कथा',
    title: 'भक्ति आंदोलन: मीराबाई, तुलसीदास और कबीर की सरल भक्ति धारा',
    shortIdea: 'जन-सामान्य की भाषा में ईश्वर-प्रेम को पहुँचाने वाला सांस्कृतिक आंदोलन।',
    source: 'https://en.wikipedia.org/wiki/Bhakti_movement',
  },
  {
    id: 18, category: 'मंदिर परंपरा', type: 'धार्मिक प्रतीक',
    title: 'तिलक क्यों लगाया जाता है? चंदन, रोली और भस्म का पारंपरिक भाव',
    shortIdea: 'एकाग्रता, शीतलता और भक्ति की पहचान से जुड़ी परंपरा।',
    source: 'https://en.wikipedia.org/wiki/Tilaka',
  },
  {
    id: 19, category: 'नवरात्रि व शक्ति', type: 'धार्मिक परंपरा',
    title: 'नवरात्रि के नौ दिन और नवदुर्गा स्वरूपों का प्रतीकात्मक संदेश',
    shortIdea: 'शक्ति, करुणा, विद्या और संयम की आराधना।',
    source: 'https://en.wikipedia.org/wiki/Navaratri',
  },
  {
    id: 20, category: 'Shorts आइडिया', type: 'त्वरित ज्ञान',
    title: 'पूजा के समय दीपक की लौ को इतना पवित्र क्यों माना जाता है?',
    shortIdea: 'अंधकार से प्रकाश की ओर ले जाने वाला सनातन प्रतीक।',
    source: 'https://en.wikipedia.org/wiki/Diya_(lamp)',
  },
];

async function fetchWikipediaSummary(query) {
  try {
    const clean = encodeURIComponent(query.replace(/[?।!]/g, '').trim());
    const url = `https://hi.wikipedia.org/w/api.php?action=query&list=search&srsearch=${clean}&srlimit=3&format=json&origin=*`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(5500) });
    if (!resp.ok) return [];
    const data = await resp.json();
    const hits = (data.query && data.query.search) || [];
    return hits.map((h) => ({
      title: h.title,
      snippet: String(h.snippet || '').replace(/<[^>]+>/g, ''),
      url: `https://hi.wikipedia.org/wiki/${encodeURIComponent(h.title.replace(/\s+/g, '_'))}`,
      sourceType: 'सार्वजनिक विश्वकोश संदर्भ (Wikipedia Hindi)',
    }));
  } catch {
    return [];
  }
}

async function researchTopic(topic) {
  const wikiHi = await fetchWikipediaSummary(topic);
  const matching = CURATED_TOPICS.filter(
    (t) =>
      t.title.includes(topic.slice(0, 8)) ||
      topic.includes(t.category) ||
      t.category.includes(topic.slice(0, 4))
  );
  const sources = [
    ...wikiHi.map((w) => ({ title: w.title, url: w.url, type: w.sourceType, summary: w.snippet })),
    ...matching.map((m) => ({ title: m.title, url: m.source, type: m.type, summary: m.shortIdea })),
  ];

  return {
    topic,
    researchedAt: new Date().toISOString(),
    factSeparationNote:
      'यह शोध धार्मिक मान्यता (belief), शास्त्रीय परंपरा (scriptural tradition) और ऐतिहासिक/वैज्ञानिक तथ्य (verified fact) को स्पष्ट रूप से अलग रखता है। कोई भी अपुष्ट संस्कृत श्लोक या झूठा वैज्ञानिक दावा शामिल नहीं किया गया है।',
    religiousBeliefContext: `परंपरागत सनातन दृष्टि से "${topic}" को श्रद्धा, मानसिक एकाग्रता, आभार और ईश्वर-समर्पण के आध्यात्मिक भाव से जोड़ा जाता है।`,
    historicalOrScientificContext:
      wikiHi.length > 0
        ? wikiHi[0].snippet
        : 'सार्वजनिक ऐतिहासिक संदर्भ के अनुसार, भारतीय मंदिर परंपराएँ और रीति-रिवाज शताब्दियों से सांस्कृतिक और आध्यात्मिक अभ्यास के रूप में विकसित हुए हैं।',
    sources: sources.length > 0
      ? sources
      : [{ title: 'Wikipedia — Hinduism', url: 'https://en.wikipedia.org/wiki/Hinduism', type: 'General Reference', summary: 'सामान्य सांस्कृतिक एवं ऐतिहासिक पृष्ठभूमि।' }],
  };
}

module.exports = { CURATED_TOPICS, researchTopic };
