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

  function getModel() {
    if (!modelPromise) modelPromise = train();
    return modelPromise;
  }

  async function predict(text) {
    const model = await getModel();
    const features = tokenize(text);
    if (!features.length) return { label: "نامشخص", confidence: 0, reliable: false };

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
      confidence: Math.round(confidence * 100),
      reliable: confidence >= 0.55,
      trainingCount: model.rowCount
    };
  }

  window.ManaEmotionModel = {
    ready: () => getModel().then(model => ({ trainingCount: model.rowCount })),
    predict
  };
})();
