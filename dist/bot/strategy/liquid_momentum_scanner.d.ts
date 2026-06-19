import { type EnrichedPair } from "../data/dexscreener_api.js";
import type { TokenState } from "./types.js";
export interface LiquidScannerDeps {
    tokenStates: Map<string, TokenState>;
    subscribedMints: Set<string>;
    onCandidate: (pair: EnrichedPair, reason: string, score: number) => void;
    subscribe: (mint: string) => void;
}
export declare function getLiquidScannerStats(): {
    instanceId: string;
    scans: number;
    candidates: number;
    universePass: number;
    subscribed: number;
    lastScanAt: number;
};
export declare function startLiquidMomentumScanner(deps: LiquidScannerDeps): void;
export declare function stopLiquidMomentumScanner(): void;
