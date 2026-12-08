"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { Place, PlaceSuggestion } from "@cabdesk/shared";

type Props = {
  label: string;
  value: Place | null;
  onChange: (place: Place | null) => void;
  error?: string;
  placeholder?: string;
  autoFocus?: boolean;
};


/**
 * Address search box (ARIA combobox). Suggestions come from /api/places, which
 * uses Google Places when a key is set. One session token covers a search and
 * the pick that ends it, which is how Google bills autocomplete.
 */
export function AddressInput({ label, value, onChange, error, placeholder, autoFocus }: Props) {
  const id = useId();
  const [text, setText] = useState(value?.address ?? "");
  // Results are kept with the query they answer, so an older list never shows for a newer query.
  const [results, setResults] = useState<{ q: string; items: PlaceSuggestion[] }>({ q: "", items: [] });
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  // Created on first search, not during render.
  const session = useRef<string | null>(null);
  const sessionToken = () => (session.current ??= crypto.randomUUID());
  const requestSeq = useRef(0);

  // Keep the box in step when the parent clears or sets the value (render-time sync, no effect).
  const [syncedAddress, setSyncedAddress] = useState(value?.address);
  if (value?.address !== syncedAddress) {
    setSyncedAddress(value?.address);
    if (value) setText(value.address);
  }

  const q = text.trim();
  const searching = q.length >= 3 && q !== value?.address;
  const shown = searching && results.q === q ? results.items : [];

  useEffect(() => {
    if (!searching) return;
    const seq = ++requestSeq.current;
    const t = setTimeout(async () => {
      setStatus("loading");
      try {
        const res = await fetch(`/api/places/autocomplete?q=${encodeURIComponent(q)}&session=${sessionToken()}`);
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { suggestions: PlaceSuggestion[] };
        if (seq !== requestSeq.current) return; // a newer search has started
        setResults({ q, items: body.suggestions });
        setActive(body.suggestions.length ? 0 : -1);
        setOpen(true);
        setStatus("idle");
      } catch {
        if (seq === requestSeq.current) setStatus("error");
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q, searching]);

  async function choose(s: PlaceSuggestion) {
    setOpen(false);
    setStatus("loading");
    try {
      const res = await fetch(`/api/places/resolve?id=${encodeURIComponent(s.id)}&session=${sessionToken()}`);
      if (!res.ok) throw new Error(String(res.status));
      const { place } = (await res.json()) as { place: Place };
      session.current = null; // the pick ends this billing session
      setText(place.address);
      onChange(place);
      setStatus("idle");
    } catch {
      setStatus("error");
    }
  }

  const listId = `${id}-list`;
  return (
    <div className="relative">
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      <input
        id={id} type="text" role="combobox" autoComplete="off" autoFocus={autoFocus}
        aria-expanded={open && shown.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && active >= 0 ? `${listId}-${active}` : undefined}
        aria-invalid={!!error} aria-describedby={error ? `${id}-err` : undefined}
        placeholder={placeholder ?? "Start typing an address or place"}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          if (value) onChange(null); // typed over a chosen address: it no longer applies
        }}
        onFocus={() => shown.length > 0 && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (!open || shown.length === 0) return;
          if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % shown.length); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + shown.length) % shown.length); }
          else if (e.key === "Enter" && active >= 0 && shown[active]) { e.preventDefault(); void choose(shown[active]); }
          else if (e.key === "Escape") setOpen(false);
        }}
        className={`mt-1 block w-full rounded-md border px-3 py-2 focus:outline-none focus:ring-1 ${
          error ? "border-red-500 focus:ring-red-500" : "border-slate-300 focus:border-slate-900 focus:ring-slate-900"
        } ${value ? "bg-green-50/40" : ""}`}
      />
      {open && shown.length > 0 && (
        <ul id={listId} role="listbox" className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-md border border-slate-200 bg-white shadow-lg">
          {shown.map((s, i) => (
            <li
              key={s.id} id={`${listId}-${i}`} role="option" aria-selected={i === active}
              onMouseDown={(e) => { e.preventDefault(); void choose(s); }}
              onMouseEnter={() => setActive(i)}
              className={`cursor-pointer px-3 py-2 ${i === active ? "bg-slate-100" : ""}`}
            >
              <div className="text-sm font-medium">{s.primary}</div>
              {s.secondary && <div className="text-xs text-slate-500">{s.secondary}</div>}
            </li>
          ))}
        </ul>
      )}
      {status === "loading" && searching && <p className="mt-1 text-xs text-slate-500">Searching…</p>}
      {status === "error" && <p className="mt-1 text-xs text-amber-700">Address search isn&apos;t responding. Try again in a moment.</p>}
      {error && <p id={`${id}-err`} className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  );
}
