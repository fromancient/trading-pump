import type { TokenState } from "./types.js";
import type { PumpFunCoin } from "../data/pump_fun_api.js";
import { type MatureDecision } from "./reward_momentum_shared.js";
export declare function isPumpswapStrategy(cfg?: import("../config.js").StrategyConfig): boolean;
export declare function evaluatePumpswapCandidate(coin: PumpFunCoin): MatureDecision | null;
export declare function evaluatePumpswapEntry(state: TokenState, prevMarketCap?: number): MatureDecision;
