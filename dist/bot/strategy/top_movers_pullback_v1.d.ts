import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { type MatureDecision } from "./reward_momentum_shared.js";
export declare function isTopMoversStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function evaluateTopMoverCandidate(coin: PumpFunCoin, marketCapRank: number): MatureDecision | null;
export declare function evaluateTopMoverEntry(state: TokenState): MatureDecision;
