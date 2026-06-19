import { type PumpFunCoin } from "../data/pump_fun_api.js";
import type { TokenState } from "./types.js";
export interface MatureScannerDeps {
    tokenStates: Map<string, TokenState>;
    marketCapSnapshots: Map<string, number>;
    subscribedMints: Set<string>;
    onCandidate: (coin: PumpFunCoin, reason: string, score: number) => void;
    subscribe: (mint: string) => void;
}
export declare function getMatureScannerStats(): {
    scans: number;
    candidates: number;
    subscribed: number;
    lastScanAt: number;
};
export declare function startMatureScanner(deps: MatureScannerDeps): void;
export declare function stopMatureScanner(): void;
