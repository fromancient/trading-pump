import fs from "node:fs";
import path from "node:path";

const WHITELIST_PATH = path.resolve(process.cwd(), "data", "whitelist.json");

let whitelist = new Set<string>();

function load() {
  try {
    if (fs.existsSync(WHITELIST_PATH)) {
      const arr = JSON.parse(fs.readFileSync(WHITELIST_PATH, "utf8"));
      whitelist = new Set(Array.isArray(arr) ? arr : []);
    }
  } catch {
    whitelist = new Set();
  }
}

load();

export function isWhitelisted(wallet: string): boolean {
  return whitelist.has(wallet);
}

export function getWhitelist(): string[] {
  return [...whitelist];
}

export function addToWhitelist(wallet: string): void {
  whitelist.add(wallet);
  save();
}

export function removeFromWhitelist(wallet: string): void {
  whitelist.delete(wallet);
  save();
}

export function addCreatorOnWin(creator: string, pnlSol: number) {
  if (pnlSol > 0.01) {
    addToWhitelist(creator);
  }
}

function save() {
  const dir = path.dirname(WHITELIST_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(WHITELIST_PATH, JSON.stringify([...whitelist], null, 2));
}
