import type { LibraryItem } from "../../types";

/** What the selected visuals hold, for the hints of the Actions menu and the notes of its dialogs. */
export function summarize(items: LibraryItem[]) {
  return {
    count: items.length,
    withDate: items.filter((item) => item.expiry_date).length,
    withCredit: items.filter((item) => item.credit).length,
    unlimited: items.filter((item) => item.unlimited_rights).length,
    tags: new Set(items.flatMap((item) => item.tags)).size,
    unclassified: items.filter((item) => !item.collection_id).length,
    collections: new Set(items.flatMap((item) => (item.collection_id ? [item.collection_id] : []))).size,
  };
}

/** What the selection already has as a photo credit, for the credit row. */
export function creditHint(count: number, withCredit: number): string {
  if (withCredit === 0) return "Aucun n'a de crédit";
  if (withCredit === count) return count > 1 ? "Tous ont déjà un crédit" : "Il a déjà un crédit";
  return `${withCredit} sur ${count} ont déjà un crédit`;
}
