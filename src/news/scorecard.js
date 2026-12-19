const DIRECTIONS = new Set(['bullish', 'bearish']);

export function scoreNewsAssessments(rows) {
  const verdicts = { bullish: 0, bearish: 0, mixed: 0, insufficient: 0 };
  const horizons = Object.fromEntries(['1d', '5d'].map(key => [key, {
    directional: 0, scored: 0, pending: 0, correct: 0, incorrect: 0, accuracyPct: null,
  }]));
  for (const row of rows) {
    const verdict = row.assessment?.verdict;
    if (Object.hasOwn(verdicts, verdict)) verdicts[verdict]++;
    if (!DIRECTIONS.has(verdict)) continue;
    for (const key of ['1d', '5d']) {
      const horizon = horizons[key];
      horizon.directional++;
      const heldUp = row.outcomes?.[key]?.heldUp;
      if (typeof heldUp !== 'boolean') { horizon.pending++; continue; }
      horizon.scored++;
      if (heldUp) horizon.correct++; else horizon.incorrect++;
    }
  }
  for (const horizon of Object.values(horizons)) {
    if (horizon.scored) horizon.accuracyPct = Math.round(horizon.correct / horizon.scored * 1000) / 10;
  }
  return { total: rows.length, verdicts, horizons,
    methodology: 'All saved assessments for the current account mode. Accuracy counts bullish and bearish verdicts only, once a completed future trading-day close is available. Mixed and insufficient verdicts are excluded. This measures direction against the assessment price, not trade P&L.' };
}
