import { PublicKey } from "@solana/web3.js";
export declare const TOKEN_PROGRAM_ID: PublicKey;
export declare const TOKEN_2022_PROGRAM_ID: PublicKey;
export interface TokenHolding {
    mint: string;
    amount: string;
    uiAmount: number;
    decimals: number;
}
export declare function getWalletTokenHoldings(): Promise<TokenHolding[]>;
export declare function walletHoldsMint(mint: string): Promise<boolean>;
