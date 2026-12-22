import { useEffect, useState } from "react";
import { fetchArchived, restoreCard, type Archived } from "./api";

type ArchiveState = {
  rows?: Archived[];
  loadingError?: string;
  restoreError?: string;
  restoring: number[];
  dirty: boolean;
};

export default function Archive() {
  const [state, update] = useState<ArchiveState>({ restoring: [], dirty: false });
  const { rows, restoring, loadingError, restoreError, dirty } = state;
  const loading = !rows && loadingError === undefined;
  const refresh = dirty && !restoring.length;

  useEffect(() => {
    if (!loading && !refresh) return;
    let active = true;
    queueMicrotask(async () => {
      if (!active) return;
      try {
        const rows = await fetchArchived();
        if (active) update(prev => ({ ...prev, rows, dirty: false }));
      } catch (error) {
        if (active) update(prev => ({
          ...prev, loadingError: loading ? (error as Error).message : undefined, dirty: false
        }));
      }
    });
    return () => { active = false; };
  }, [loading, refresh]);

  async function restore(id: number) {
    update(prev => ({ ...prev, restoring: [...prev.restoring, id], restoreError: undefined }));
    try {
      await restoreCard(id);
      update(prev => ({
        ...prev, rows: prev.rows?.filter(row => row.id !== id),
        restoring: prev.restoring.filter(card => card !== id), dirty: true
      }));
    } catch (error) {
      update(prev => ({
        ...prev, restoring: prev.restoring.filter(card => card !== id),
        restoreError: (error as Error).message
      }));
    }
  }

  return <section data-testid="archived" className="panel archive">
    <h2>Archive</h2>
    {loading && <p role="status">loading archive</p>}
    {loadingError !== undefined && <p role="alert">archive error: {loadingError}</p>}
    {restoreError !== undefined && <p role="alert">restore error: {restoreError}</p>}
    {rows?.filter(row => !restoring.includes(row.id)).map(row =>
      <div className="list-row" key={row.id}>
        <span data-testid="archived-card">#{row.id} {row.title}</span>
        <button data-testid="restore" onClick={() => restore(row.id)}>Restore</button>
      </div>
    )}
    {rows?.length === 0 && <p>No archived cards</p>}
  </section>;
}
