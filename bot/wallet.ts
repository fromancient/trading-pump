import { Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { getEnvConfig } from "./config.js";
import { logger } from "./storage/logger.js";

let keypair: Keypair | null = null;

export function initWallet(): Keypair | null {
  const { walletPrivateKey, walletPublicKey } = getEnvConfig();
  if (!walletPrivateKey) {
    logger.warn("No WALLET_PRIVATE_KEY set — trading disabled");
    return null;
  }
  try {
    const secret = bs58.decode(walletPrivateKey);
    keypair = Keypair.fromSecretKey(secret);
    const pub = keypair.publicKey.toBase58();
    if (walletPublicKey && walletPublicKey !== pub) {
      logger.warn(
        { expected: walletPublicKey, actual: pub },
        "WALLET_PUBLIC_KEY mismatch with private key"
      );
    }
    logger.info({ publicKey: pub }, "Wallet loaded");
    return keypair;
  } catch (err) {
    logger.error({ err }, "Failed to load wallet");
    return null;
  }
}

export function getWallet(): Keypair | null {
  return keypair;
}

export function getPublicKey(): PublicKey | null {
  return keypair?.publicKey ?? null;
}

export function getPublicKeyString(): string {
  const env = getEnvConfig();
  if (keypair) return keypair.publicKey.toBase58();
  return env.walletPublicKey;
}
