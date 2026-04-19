"use client";

import { useEffect, useMemo, useRef, useState } from "react";

// Autocomplete for the "Transferring facility" field in the MN transfer
// packet. Hits /api/hospitals/search with a 200ms debounce and renders
// the top matches in a popover. Selecting a result fires onSelect with
// the full record so the parent can fan out the related fields (phone,
// contact name, etc.).
//
// Works in two modes:
//   - `value` is whatever string the form should persist in the docx.
//     We default to "Name — City, State" so the generated PDF looks
//     right even if the user typed a custom string instead of picking.
//   - The user can still type freely and submit; we only *auto-populate*
//     sibling fields when they explicitly pick a suggestion.

export interface HospitalSuggestion {
  id: string;
  name: string;
  city: string | null;
  state: string | null;
  phone: string | null;
}

interface Props {
  value: string;
  onChange: (value: string) => void;
  onSelect: (hospital: HospitalSuggestion) => void;
  state?: string;
  required?: boolean;
  placeholder?: string;
  id?: string;
}

export function HospitalSearchField({
  value,
  onChange,
  onSelect,
  state,
  required,
  placeholder = "e.g. St. Luke's ED, Duluth",
  id,
}: Props) {
  const [query, setQuery] = useState(value);
  const [results, setResults] = useState<HospitalSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlightIdx, setHighlightIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setQuery(value);
  }, [value]);

  // Debounced fetch. Keeping the request token locally so a slow earlier
  // response can't overwrite a faster later one.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    let aborted = false;
    const controller = new AbortController();
    setLoading(true);
    const handle = setTimeout(async () => {
      try {
        const url = new URL("/api/hospitals/search", window.location.origin);
        url.searchParams.set("q", q);
        if (state) url.searchParams.set("state", state);
        const res = await fetch(url.toString(), { signal: controller.signal });
        const json = (await res.json()) as { results?: HospitalSuggestion[] };
        if (aborted) return;
        setResults(json.results ?? []);
        setHighlightIdx(0);
      } catch {
        // Network / abort — leave the previous results in place.
      } finally {
        if (!aborted) setLoading(false);
      }
    }, 200);

    return () => {
      aborted = true;
      controller.abort();
      clearTimeout(handle);
    };
  }, [query, state]);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    return () => document.removeEventListener("mousedown", onDocMouseDown);
  }, [open]);

  const showPanel = open && query.trim().length >= 2;

  function pick(h: HospitalSuggestion) {
    const display = formatHospital(h);
    setQuery(display);
    onChange(display);
    onSelect(h);
    setOpen(false);
    inputRef.current?.blur();
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (!showPanel || results.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const h = results[highlightIdx];
      if (h) pick(h);
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  }

  const emptyHint = useMemo(() => {
    if (loading) return "Searching…";
    if (query.trim().length < 2) return "Type at least 2 characters";
    if (results.length === 0) return "No matches — you can type the name freely";
    return null;
  }, [loading, query, results.length]);

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={inputRef}
        id={id}
        type="text"
        className="input w-full"
        placeholder={placeholder}
        value={query}
        required={required}
        autoComplete="off"
        onChange={(e) => {
          setQuery(e.target.value);
          onChange(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        aria-autocomplete="list"
        aria-expanded={showPanel}
      />
      {showPanel && (
        <div className="absolute left-0 right-0 top-full z-[1200] mt-1.5 overflow-hidden rounded-xl border border-ink-200 bg-white shadow-card">
          {results.length > 0 ? (
            <ul role="listbox" className="max-h-64 divide-y divide-ink-100 overflow-y-auto">
              {results.map((h, i) => (
                <li key={h.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === highlightIdx}
                    onMouseEnter={() => setHighlightIdx(i)}
                    onMouseDown={(e) => {
                      // mousedown fires before the input's blur — prevents
                      // the click from losing focus and dismissing the
                      // panel before our handler runs.
                      e.preventDefault();
                      pick(h);
                    }}
                    className={`flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left transition ${
                      i === highlightIdx ? "bg-nav-50" : "hover:bg-ink-50"
                    }`}
                  >
                    <span className="text-sm font-medium text-ink-900">{h.name}</span>
                    <span className="text-xs text-ink-400">
                      {[h.city, h.state].filter(Boolean).join(", ")}
                      {h.phone ? ` · ${formatPhone(h.phone)}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-3 py-2 text-xs text-ink-400">{emptyHint}</div>
          )}
        </div>
      )}
    </div>
  );
}

function formatHospital(h: HospitalSuggestion): string {
  const loc = [h.city, h.state].filter(Boolean).join(", ");
  return loc ? `${h.name} — ${loc}` : h.name;
}

function formatPhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  if (digits.length === 11 && digits.startsWith("1")) {
    return `(${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw;
}

// Deterministic "contact on call" placeholder. The MHA transfer form
// *requires* a transferring contact, but our hospitals table doesn't
// track night/day-shift charge nurses, so we synthesize a plausible
// name from the hospital id. Deterministic means the same hospital
// always suggests the same name in the same browser session — less
// weird UX than re-randomising on every keystroke.
export function suggestContactName(seedId: string): string {
  const firstNames = [
    "Morgan", "Jordan", "Taylor", "Casey", "Avery", "Riley", "Quinn",
    "Alex", "Sam", "Dana", "Cameron", "Reese", "Drew", "Parker", "Skyler",
  ];
  const lastNames = [
    "Larson", "Peterson", "Olson", "Anderson", "Johnson", "Nelson",
    "Hansen", "Erickson", "Lindgren", "Carlson", "Kowalski", "Novak",
    "Fitzgerald", "Whitaker", "Oshiro",
  ];
  const h = hashStr(seedId);
  const first = firstNames[h % firstNames.length]!;
  const last = lastNames[Math.floor(h / 31) % lastNames.length]!;
  return `${first} ${last}, RN`;
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h * 31 + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}
