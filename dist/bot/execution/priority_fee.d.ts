export type PriorityFeeMode = "buy" | "sell" | "emergency";
export declare function getDynamicPriorityFee(hotLaunch?: boolean, mode?: PriorityFeeMode): Promise<number>;
