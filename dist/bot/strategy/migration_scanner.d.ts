import { type EnrichedPair } from "../data/dexscreener_api.js";
import type { TokenState } from "./types.js";
import { type MigrationEvent } from "./migration_wallet_momentum_v1.js";
export interface MigrationScannerDeps {
    tokenStates: Map<string, TokenState>;
    subscribedMints: Set<string>;
    migrations: Map<string, MigrationEvent>;
    onCandidate: (pair: EnrichedPair, migrationAgeMin: number, reason: string, score: number) => void;
    subscribe: (mint: string) => void;
}
export declare function getMigrationScannerStats(): {
    scans: number;
    migrations: number;
    candidates: number;
    subscribed: number;
};
export declare function registerMigration(event: MigrationEvent, migrations: Map<string, MigrationEvent>): boolean;
export declare function startMigrationScanner(deps: MigrationScannerDeps): void;
export declare function stopMigrationScanner(): void;
