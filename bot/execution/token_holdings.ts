import { PublicKey } from "@solana/web3.js";
import { initWallet, getWallet } from "../wallet.js";
import { getConnection } from "./send_tx.js";

export const TOKEN_PROGRAM_ID = new PublicKey(
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA"
);
export const TOKEN_2022_PROGRAM_ID = new PublicKey(
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"
);

export interface TokenHolding {
  mint: string;
  amount: string;
  uiAmount: number;
  decimals: number;
}

export async function getWalletTokenHoldings(): Promise<TokenHolding[]> {
  const wallet = getWallet() ?? initWallet();
  if (!wallet) return [];

  const conn = getConnection();
  const byMint = new Map<string, TokenHolding>();

  for (const programId of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    const res = await conn.getParsedTokenAccountsByOwner(wallet.publicKey, {
      programId,
    });

    for (const { account } of res.value) {
      const parsed = account.data as {
        parsed?: {
          info?: {
            mint?: string;
            tokenAmount?: { amount?: string; decimals?: number; uiAmount?: number };
          };
        };
      };
      const info = parsed.parsed?.info;
      const mint = info?.mint || "";
      const amount = info?.tokenAmount?.amount || "0";
      const uiAmount = info?.tokenAmount?.uiAmount ?? 0;
      if (!mint || amount === "0" || uiAmount <= 0) continue;

      const existing = byMint.get(mint);
      if (!existing || uiAmount > existing.uiAmount) {
        byMint.set(mint, {
          mint,
          amount,
          uiAmount,
          decimals: info?.tokenAmount?.decimals ?? 0,
        });
      }
    }
  }

  return [...byMint.values()];
}

export async function walletHoldsMint(mint: string): Promise<boolean> {
  const holdings = await getWalletTokenHoldings();
  return holdings.some((h) => h.mint === mint && h.uiAmount > 0);
}
