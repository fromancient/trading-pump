import fs from "node:fs";
import path from "node:path";

const BLACKLIST_PATH = path.resolve(process.cwd(), "data", "blacklist.json");

let blacklist = new Set<string>();

function load() {
  try {
    if (fs.existsSync(BLACKLIST_PATH)) {
      const arr = JSON.parse(fs.readFileSync(BLACKLIST_PATH, "utf8"));
      blacklist = new Set(Array.isArray(arr) ? arr : []);
    }
  } catch {
    blacklist = new Set();
  }
}

load();

export function isBlacklisted(wallet: string): boolean {
  return blacklist.has(wallet);
}

export function getBlacklist(): string[] {
  return [...blacklist];
}

export function addToBlacklist(wallet: string): void {
  blacklist.add(wallet);
  save();
}

export function removeFromBlacklist(wallet: string): void {
  blacklist.delete(wallet);
  save();
}

function save() {
  const dir = path.dirname(BLACKLIST_PATH);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(BLACKLIST_PATH, JSON.stringify([...blacklist], null, 2));
}

export function addCreatorOnLoss(creator: string, pnlSol: number) {
  if (pnlSol < -0.005) {
    addToBlacklist(creator);
  }
}
