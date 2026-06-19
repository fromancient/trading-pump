const lastAnalysis = new Map<string, number>();

export function shouldAnalyzeMint(
  mint: string,
  strategy: string,
  windowMs = 60_000
): boolean {
  const key = `${mint}:${strategy}`;
  const now = Date.now();
  const last = lastAnalysis.get(key) || 0;
  if (now - last < windowMs) return false;
  lastAnalysis.set(key, now);
  return true;
}

export function clearAnalysisDedupe(): void {
  lastAnalysis.clear();
}
