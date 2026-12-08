import {
  completePendingTrashOperation,
  getPendingTrashOperations
} from "./photoDatabase";
import { verifyTrashedAssets } from "../modules/photo-features/src";

let recoveryPromise: Promise<void> | null = null;

/**
 * Reconcile a durable trash intent before loading either media index.
 * A missing volume, inaccessible row, or unavailable native module leaves
 * the operation pending and never removes its SQLite records.
 */
export function recoverPendingTrashOperations(): Promise<void> {
  if (recoveryPromise) return recoveryPromise;
  recoveryPromise = (async () => {
    const operations = await getPendingTrashOperations();
    for (const operation of operations) {
      try {
        const result = await verifyTrashedAssets(
          operation.assetIds,
          operation.mediaUris,
          operation.kind
        );
        if (result.resolved) {
          await completePendingTrashOperation(operation.operationId, result.assetIds);
        }
      } catch {
        // Fail closed: preserve both the marker and all index rows.
      }
    }
  })().finally(() => {
    recoveryPromise = null;
  });
  return recoveryPromise;
}
