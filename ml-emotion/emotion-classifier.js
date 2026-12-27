/* Mana Persian emotion classifier
 * Browser-side Multinomial Naive Bayes trained from the 130-row CSV.
 * This is an equivalent JS training pipeline, not a loader for Python .pkl files.
 */
(function () {
  "use strict";

  const DATA_URL = "https://raw.githubusercontent.com/ravansaraoffice-alt/Siteravanshenasi/mana-emotion-ml-test/ml-emotion/messages.csv";
  const LABELS = ["خوشحال", "ناراحت", "عصبانی"];
  let modelPromise;

  function normalize(text) {
    return String(text || "")
      .normalize("NFC")
      .replace(/[يى]/g, "ی")
      .replace(/ك/g, "ک")
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/[\u200c\u200e\u200f]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // Time references are usually context, not emotion. In this small dataset,
  // "امروز" was spuriously associated with happiness and overpowered anger cues.
  const NEUTRAL_TIME_WORDS = new Set(["امروز", "دیروز", "فردا"]);

  function tokenize(text) {
    const words = normalize(text).match(/[\p{L}\p{N}_]{2,}/gu) || [];
    const features = [];
    for (let i = 0; i < words.length; i++) {
      if (!NEUTRAL_TIME_WORDS.has(words[i])) features.push(words[i]);
      if (
        i > 0 &&
        !NEUTRAL_TIME_WORDS.has(words[i - 1]) &&
        !NEUTRAL_TIME_WORDS.has(words[i])
      ) {
        features.push(words[i - 1] + " " + words[i]);
      }
    }
    return features;
  }

  function parseCsv(text) {
    return text.replace(/^\uFEFF/, "").split(/\r?\n/).slice(1)
      .filter(Boolean).map(line => {
        const comma = line.lastIndexOf(",");
        if (comma < 0) return null;
        return { text: line.slice(0, comma).trim(), label: line.slice(comma + 1).trim() };
      }).filter(row => row && LABELS.includes(row.label) && row.text);
  }

  async function train() {
    const response = await fetch(DATA_URL, { cache: "no-store" });
    if (!response.ok) throw new Error("دریافت داده‌های آموزشی ناموفق بود.");
    const rows = parseCsv(await response.text());
    if (rows.length !== 130) throw new Error("تعداد داده‌های آموزشی با انتظار برابر نیست.");

    const vocabulary = new Set();
    const featureCounts = Object.fromEntries(LABELS.map(label => [label, new Map()]));
    const totals = Object.fromEntries(LABELS.map(label => [label, 0]));
    const classCounts = Object.fromEntries(LABELS.map(label => [label, 0]));

    for (const row of rows) {
      classCounts[row.label]++;
      for (const feature of tokenize(row.text)) {
        vocabulary.add(feature);
        const counts = featureCounts[row.label];
        counts.set(feature, (counts.get(feature) || 0) + 1);
        totals[row.label]++;
      }
    }

    return { vocabularySize: vocabulary.size, featureCounts, totals, classCounts, rowCount: rows.length };
  }

  // Explicit emotion words supplement the statistical classifier.
  const EXPLICIT_CUES = {
    "خوشحال": ["خوشحال", "شاد", "شادی", "ذوق", "سرحال", "لذت می برم", "خوشبخت", "حالم خوبه", "روز خوبی دارم", "لبخند روی لبم", "از ته دل می خندم", "انرژی دارم", "دلم می خواد برقصم", "از خودم راضی ام", "بالاخره نتیجه زحمتم رو دیدم", "دلم می خواد این خبر خوب رو به همه بگم"],
    "ناراحت": ["ناراحت", "غمگین", "غم", "دلم گرفته", "تنهایی", "دلتنگ", "ناامید", "گریه", "حوصله هیچ کاری ندارم", "دلم می خواد گریه کنم", "اشکم دراومده", "احساس پوچی", "سنگینی روی دلم", "دلم شکسته", "هیچ چیز خوشحالم نمی کنه", "هیچ چیزی خوشحالم نمی کنه", "اشتیاقی برای شروع روز ندارم", "صبح ها بیدار شدن برام سخته", "دلم نمی خواد از جام بلند شم", "همه چیز برام بی رنگ شده", "انگار هیچ کس منو نمی بینه"],
    "عصبانی": ["عصبانی", "خشمگین", "خشم", "حرصم", "کلافه", "از کوره در", "اعصابم خرد", "دیگه بسه", "کاسه صبرم لبریز", "تحملم تموم شده", "از دستش خسته ام", "چند بار باید تکرار کنم", "اصلا کسی به حرفم گوش نمی ده", "این وضعیت دیوونه ام کرده"]
  };

  function explicitEmotionLabels(text) {
    const source = normalize(text);
    const found = [];
    for (const label of LABELS) {
      const matched = EXPLICIT_CUES[label].some(cue => {
        let at = source.indexOf(cue);
        while (at !== -1) {
          const before = source.slice(Math.max(0, at - 18), at);
          const after = source.slice(at + cue.length, at + cue.length + 18);
          const negatedBefore = /(نیست|نیستم|نبود|نباش|نمی|نه)\s*$/.test(before);
          const negatedAfter = /^(?:م|ی|ه|یم|ید|ند)?\s*(?:(?:اصلاً|واقعاً|دیگر)\s*)?(?:نیستم|نیست|نیستند|نیستیم|نبودم|نبود|نبوده|نخواهم|نمی\s*(?:شم|شوم|کنم|کنه|کند|کنند))(?=$|[\s،؛.!؟])/.test(after);
          if (!negatedBefore && !negatedAfter) return true;
          at = source.indexOf(cue, at + cue.length);
        }
        return false;
      });
      if (matched) found.push(label);
    }
    return found;
  }

  // When the speaker explicitly says they cannot identify their feeling,
  // do not force one of the three trained labels.
  const UNCERTAIN_CUES = [
    "نمی دونم چه حسی دارم",
    "نمی فهمم چه حسی دارم",
    "خودمم نمی دونم چه حسی دارم",
    "نمی توانم احساسمو توضیح بدم",
    "نمی تونم بفهمم چه حسی دارم",
    "خودمم نمی فهمم چه حسی دارم",
    "حس عجیبی دارم",
    "نمی تونم توضیحش بدم",
    "نمی توانم توضیحش بدم",
    "نمی تونم توصیفش کنم",
    "نمی دونم چرا این حس رو دارم"
  ];

  function expressesEmotionalUncertainty(text) {
    const source = normalize(text);
    return UNCERTAIN_CUES.some(cue => source.includes(cue));
  }

  function getModel() {
    if (!modelPromise) modelPromise = train();
    return modelPromise;
  }

  async function predict(text) {
    const model = await getModel();
    const features = tokenize(text);
    if (!features.length) return { label: "نامشخص", labels: [], confidence: 0, reliable: false };

    if (expressesEmotionalUncertainty(text)) {
      return {
        label: "نامشخص",
        labels: [],
        confidence: 0,
        reliable: false,
        multi: false,
        reason: "emotional_uncertainty",
        trainingCount: model.rowCount
      };
    }

    const explicitLabels = explicitEmotionLabels(text);
    if (explicitLabels.length > 1) {
      return {
        label: explicitLabels.join(" و "),
        labels: explicitLabels,
        confidence: null,
        reliable: true,
        multi: true,
        source: "explicit",
        trainingCount: model.rowCount
      };
    }

    // A single clear text cue should not be overruled by weak statistics
    // from the small training set.
    if (explicitLabels.length === 1) {
      return {
        label: explicitLabels[0],
        labels: explicitLabels,
        confidence: null,
        reliable: true,
        multi: false,
        source: "explicit",
        trainingCount: model.rowCount
      };
    }

    const scores = LABELS.map(label => {
      const prior = Math.log(model.classCounts[label] / model.rowCount);
      const denominator = model.totals[label] + model.vocabularySize;
      let score = prior;
      for (const feature of features) {
        const count = model.featureCounts[label].get(feature) || 0;
        score += Math.log((count + 1) / denominator);
      }
      return { label, score };
    }).sort((a, b) => b.score - a.score);

    const max = scores[0].score;
    const expScores = scores.map(item => Math.exp(item.score - max));
    const sum = expScores.reduce((a, b) => a + b, 0);
    const confidence = expScores[0] / sum;
    return {
      label: scores[0].label,
      labels: [scores[0].label],
      confidence: Math.round(confidence * 100),
      reliable: confidence >= 0.65,
      multi: false,
      trainingCount: model.rowCount
    };
  }

  window.ManaEmotionModel = {
    ready: () => getModel().then(model => ({ trainingCount: model.rowCount })),
    predict
  };
})();
