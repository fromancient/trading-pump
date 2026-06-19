const lastAnalysis = new Map();
export function shouldAnalyzeMint(mint, strategy, windowMs = 60_000) {
    const key = `${mint}:${strategy}`;
    const now = Date.now();
    const last = lastAnalysis.get(key) || 0;
    if (now - last < windowMs)
        return false;
    lastAnalysis.set(key, now);
    return true;
}
export function clearAnalysisDedupe() {
    lastAnalysis.clear();
}
