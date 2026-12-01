import { useEffect, useRef, useState } from "react";
import { Command, ExternalLink, Search, X } from "lucide-react";

export interface PaletteAction {
  id: string;
  group: "Navigate" | "Explorers" | "Mode";
  label: string;
  hint: string;
  href?: string;
  onSelect?: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  actions: PaletteAction[];
}

export function CommandPalette({ open, onClose, actions }: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const filtered = actions.filter((a) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q) || a.hint.toLowerCase().includes(q);
  });

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  if (!open) return null;

  const activeItem = filtered[activeIndex] ?? filtered[0];

  function execute(item: PaletteAction | undefined) {
    if (!item) return;
    if (item.href) {
      window.open(item.href, "_blank", "noopener,noreferrer");
    }
    item.onSelect?.();
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 pt-24 px-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="ob-panel w-full max-w-xl overflow-hidden"
      >
        <div className="flex items-center gap-3 border-b border-[var(--ob-border-subtle)] px-4 py-3">
          <Search className="h-4 w-4 text-[var(--ob-text-muted)]" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                setActiveIndex((prev) => (filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0));
              } else if (e.key === "Enter") {
                e.preventDefault();
                execute(activeItem);
              }
            }}
            placeholder="Jump to pipeline section, switch mode, or open explorer…"
            aria-label="Search commands"
            aria-activedescendant={activeItem ? `cmd-opt-${activeItem.id}` : undefined}
            className="w-full rounded bg-transparent px-1 py-0.5 text-sm text-[var(--ob-text-primary)] placeholder:text-[var(--ob-text-muted)]"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close command palette"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--ob-text-secondary)] hover:bg-[var(--ob-surface-recessed)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <ul role="listbox" aria-label="Command results" className="max-h-80 overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <li className="px-3 py-6 text-center text-sm text-[var(--ob-text-muted)]">
              No matching commands.
            </li>
          ) : (
            filtered.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <li key={item.id} id={`cmd-opt-${item.id}`} role="option" aria-selected={isActive}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => execute(item)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-start text-sm ${
                      isActive
                        ? "bg-[var(--ob-accent-tint)] text-[var(--ob-text-primary)]"
                        : "text-[var(--ob-text-secondary)] hover:bg-[var(--ob-surface-recessed)]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Command className="h-3.5 w-3.5 text-[var(--ob-accent)]" aria-hidden="true" />
                      <span className="font-medium">{item.label}</span>
                    </span>
                    <span className="flex items-center gap-2 text-xs text-[var(--ob-text-muted)]">
                      <span>{item.hint}</span>
                      {item.href ? <ExternalLink className="h-3 w-3" aria-hidden="true" /> : null}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>
  );
}
