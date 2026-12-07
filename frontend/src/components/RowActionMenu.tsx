import { useEffect, useRef, useState } from "react";

interface RowActionMenuProps {
  label: string;
  onEdit: () => void;
  onDelete: () => void;
}

export function RowActionMenu({ label, onEdit, onDelete }: RowActionMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function handleOutsideClick(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-block">
      <button
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="rounded-lg px-2 py-1 text-sm font-bold text-slate-500 hover:bg-slate-100 hover:text-slate-900"
      >
        ⋮
      </button>

      {open && (
        <div
          role="menu"
          className="absolute end-0 z-30 mt-1 w-28 rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onEdit();
            }}
            className="block w-full px-3 py-1.5 text-start text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            ویرایش
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onDelete();
            }}
            className="block w-full px-3 py-1.5 text-start text-xs font-medium text-rose-700 hover:bg-rose-50"
          >
            حذف
          </button>
        </div>
      )}
    </div>
  );
}
