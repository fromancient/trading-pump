import { Keypair, PublicKey } from "@solana/web3.js";
export declare function initWallet(): Keypair | null;
export declare function getWallet(): Keypair | null;
export declare function getPublicKey(): PublicKey | null;
export declare function getPublicKeyString(): string;
