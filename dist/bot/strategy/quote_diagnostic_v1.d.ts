import { type EnrichedPair } from "../data/dexscreener_api.js";
export declare function isQuoteDiagnosticStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function diagnoseLiquidCandidate(pair: EnrichedPair): Promise<void>;
export declare function diagnoseMigrationCandidate(mint: string, symbol: string, pool?: string): Promise<void>;
export declare function clearQuoteDiagnosticCache(): void;
