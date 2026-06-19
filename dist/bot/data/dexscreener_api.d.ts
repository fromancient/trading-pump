export interface DexPair {
    chainId: string;
    dexId: string;
    pairAddress: string;
    baseToken: {
        address: string;
        symbol: string;
        name?: string;
    };
    quoteToken: {
        address: string;
        symbol: string;
    };
    priceUsd?: string;
    priceNative?: string;
    liquidity?: {
        usd?: number;
    };
    volume?: {
        m5?: number;
        h1?: number;
        h6?: number;
        h24?: number;
    };
    txns?: {
        m5?: {
            buys: number;
            sells: number;
        };
        h1?: {
            buys: number;
            sells: number;
        };
    };
    priceChange?: {
        m5?: number;
        h1?: number;
        h6?: number;
        h24?: number;
    };
    marketCap?: number;
    fdv?: number;
    pairCreatedAt?: number;
}
export interface EnrichedPair {
    mint: string;
    symbol: string;
    pairAddress: string;
    dexId: string;
    priceUsd: number;
    liquidityUsd: number;
    volume5mUsd: number;
    volume30mUsd: number;
    volume1hUsd: number;
    marketCapUsd: number;
    ageMinutes: number;
    buys5m: number;
    sells5m: number;
    trades5m: number;
    uniqueTraders5m: number;
    priceChange5m: number;
    priceChange1h: number;
    priceChange6h: number;
    spreadPct: number;
    graduated: boolean;
}
export declare function enrichDexPair(pair: DexPair): EnrichedPair;
export declare function fetchDexPairForMint(mint: string): Promise<EnrichedPair | null>;
/** Fetch trending Solana pairs with meaningful liquidity */
export declare function fetchLiquidSolanaPairs(limit?: number): Promise<EnrichedPair[]>;
export declare function estimatePullbackPct(pair: EnrichedPair): number;
export declare function trend15mUp(pair: EnrichedPair): boolean;
export declare function volume5mRising(pair: EnrichedPair, cfgRatio?: number): boolean;
export declare function vwapReclaimProxy(pair: EnrichedPair, cfgRatio?: number): boolean;
