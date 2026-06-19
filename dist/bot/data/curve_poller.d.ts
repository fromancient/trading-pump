import { type TokenState } from "../strategy/types.js";
export declare function startCurvePoller(state: TokenState, durationMs?: number): void;
export declare function stopCurvePoller(mint: string): void;
export declare function stopAllPollers(): void;
