import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { createTag, type Tag } from "../lib/api";
import { normalizeText } from "../lib/normalize";

interface TagAutocompleteProps {
  tags: Tag[];
  selectedTag: Tag | null;
  onSelect: (tag: Tag | null) => void;
  onTagConfirmed?: () => void;
}

export function TagAutocomplete({
  tags,
  selectedTag,
  onSelect,
  onTagConfirmed,
}: TagAutocompleteProps) {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [isOpen, setIsOpen] = useState(false);
  const [highlightedIdx, setHighlightedIdx] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const normalizedQuery = normalizeText(query);

  const filteredTags = useMemo(() => {
    if (!normalizedQuery) return tags;
    return tags.filter((tag) =>
      normalizeText(tag.name).includes(normalizedQuery)
    );
  }, [tags, normalizedQuery]);

  const exactMatch = useMemo(
    () =>
      normalizedQuery
        ? (tags.find((t) => normalizeText(t.name) === normalizedQuery) ?? null)
        : null,
    [tags, normalizedQuery]
  );

  const canCreate = Boolean(normalizedQuery) && exactMatch === null;

  const createTagMutation = useMutation({
    mutationFn: (name: string) => createTag(name),
    onSuccess: (created) => {
      queryClient.setQueryData<Tag[]>(["tags"], (prev = []) => {
        if (prev.some((t) => t.id === created.id)) return prev;
        return [...prev, created].sort((a, b) =>
          a.name.localeCompare(b.name, "fa")
        );
      });
      queryClient.invalidateQueries({ queryKey: ["tags"] });
      setQuery("");
      setIsOpen(false);
      setError(null);
      onSelect(created);
      onTagConfirmed?.();
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "خطا در ساخت برچسب");
    },
  });

  function chooseTag(tag: Tag) {
    setQuery("");
    setIsOpen(false);
    setError(null);
    onSelect(tag);
    onTagConfirmed?.();
  }

  function handleKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    const totalOptions = filteredTags.length + (canCreate ? 1 : 0);

    if (e.key === "ArrowDown") {
      if (totalOptions > 0) {
        e.preventDefault();
        setIsOpen(true);
        setHighlightedIdx((prev) => (prev + 1) % totalOptions);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      if (totalOptions > 0) {
        e.preventDefault();
        setIsOpen(true);
        setHighlightedIdx((prev) => (prev - 1 + totalOptions) % totalOptions);
      }
      return;
    }

    if (e.key === "Escape") {
      setIsOpen(false);
      return;
    }

    if (e.key === "Enter") {
      if (!normalizedQuery) {
        return;
      }
      e.preventDefault();

      if (exactMatch) {
        chooseTag(exactMatch);
        return;
      }

      if (isOpen && highlightedIdx < filteredTags.length) {
        chooseTag(filteredTags[highlightedIdx]);
        return;
      }

      if (canCreate && !createTagMutation.isPending) {
        createTagMutation.mutate(normalizedQuery);
      }
    }
  }

  if (selectedTag) {
    return (
      <div className="flex items-center justify-between rounded-xl border border-slate-300 bg-slate-50 px-3 py-2.5">
        <span className="inline-flex items-center gap-2 text-sm font-medium text-slate-900">
          <span
            className="h-3 w-3 shrink-0 rounded-full"
            style={{ backgroundColor: selectedTag.color }}
          />
          {selectedTag.name}
        </span>
        <button
          type="button"
          onClick={() => {
            onSelect(null);
            setTimeout(() => inputRef.current?.focus(), 0);
          }}
          aria-label="تغییر برچسب اصلی"
          className="rounded-lg px-2 py-0.5 text-xs font-medium text-slate-500 hover:bg-slate-200 hover:text-slate-800"
        >
          تغییر
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <input
        ref={inputRef}
        id="primary-tag-input"
        type="text"
        value={query}
        placeholder="برچسب اصلی (مثلاً قهوه) — Enter برای ساخت"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        onFocus={() => {
          setIsOpen(true);
          setHighlightedIdx(0);
        }}
        onBlur={() => {
          setTimeout(() => setIsOpen(false), 150);
        }}
        onChange={(e) => {
          setQuery(e.target.value);
          setIsOpen(true);
          setHighlightedIdx(0);
          setError(null);
        }}
        onKeyDown={handleKeyDown}
        className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:ring-2 focus:ring-blue-600/20 focus:outline-none"
      />

      {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}

      {isOpen && (filteredTags.length > 0 || canCreate) && (
        <ul
          role="listbox"
          className="absolute z-20 mt-1 max-h-52 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
        >
          {filteredTags.map((tag, index) => {
            const active = index === highlightedIdx;
            return (
              <li key={tag.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    chooseTag(tag);
                  }}
                  className={`flex w-full items-center gap-2 px-3 py-2 text-start text-sm ${
                    active
                      ? "bg-blue-50 text-blue-900"
                      : "text-slate-800 hover:bg-slate-50"
                  }`}
                >
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: tag.color }}
                  />
                  <span>{tag.name}</span>
                </button>
              </li>
            );
          })}

          {canCreate && (
            <li>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (!createTagMutation.isPending) {
                    createTagMutation.mutate(normalizedQuery);
                  }
                }}
                className={`flex w-full items-center gap-2 px-3 py-2 text-start text-sm font-medium ${
                  highlightedIdx === filteredTags.length
                    ? "bg-blue-50 text-blue-800"
                    : "text-blue-700 hover:bg-blue-50"
                }`}
              >
                <span>+ ساخت برچسب «{normalizedQuery}»</span>
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
