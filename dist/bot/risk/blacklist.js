import fs from "node:fs";
import path from "node:path";
const BLACKLIST_PATH = path.resolve(process.cwd(), "data", "blacklist.json");
let blacklist = new Set();
function load() {
    try {
        if (fs.existsSync(BLACKLIST_PATH)) {
            const arr = JSON.parse(fs.readFileSync(BLACKLIST_PATH, "utf8"));
            blacklist = new Set(Array.isArray(arr) ? arr : []);
        }
    }
    catch {
        blacklist = new Set();
    }
}
load();
export function isBlacklisted(wallet) {
    return blacklist.has(wallet);
}
export function getBlacklist() {
    return [...blacklist];
}
export function addToBlacklist(wallet) {
    blacklist.add(wallet);
    save();
}
export function removeFromBlacklist(wallet) {
    blacklist.delete(wallet);
    save();
}
function save() {
    const dir = path.dirname(BLACKLIST_PATH);
    if (!fs.existsSync(dir))
        fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(BLACKLIST_PATH, JSON.stringify([...blacklist], null, 2));
}
export function addCreatorOnLoss(creator, pnlSol) {
    if (pnlSol < -0.005) {
        addToBlacklist(creator);
    }
}
