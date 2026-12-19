export function fixedRiskProjection(totalR, startingCapital, riskPercent) {
  const capital = Number(startingCapital);
  const percent = Number(riskPercent);
  if (![totalR, capital, percent].every(Number.isFinite) || capital <= 0 || percent <= 0 || percent > 100) return null;
  const riskPerTrade = capital * percent / 100;
  const profit = totalR * riskPerTrade;
  return { riskPerTrade, profit, endingCapital: capital + profit };
}
