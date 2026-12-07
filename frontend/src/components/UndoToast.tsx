interface UndoToastProps {
  message: string;
  onUndo: () => void;
  onDismiss: () => void;
  isRestoring?: boolean;
}

export function UndoToast({
  message,
  onUndo,
  onDismiss,
  isRestoring = false,
}: UndoToastProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-4 bottom-4 z-50 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl"
    >
      <span>{message}</span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={isRestoring}
          onClick={onUndo}
          className="rounded-lg bg-amber-400 px-3 py-1 text-xs font-bold text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
        >
          {isRestoring ? "در حال بازگردانی..." : "بازگردانی"}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="بستن اعلان"
          className="rounded-lg px-2 py-1 text-xs text-slate-300 hover:text-white"
        >
          بستن
        </button>
      </div>
    </div>
  );
}
