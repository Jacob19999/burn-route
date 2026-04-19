"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";

// Modern popover-based date picker that wraps react-day-picker with the
// Triaggent design tokens. Replaces the native <input type="date"> control
// which renders a browser-default calendar that clashes visually with our
// clinical surface and, more importantly, is painful for DOB entry on very
// young / very old patients because there's no quick year jump.
//
// Two variants:
//   mode="dob"    — year + month dropdowns, disables future dates, 120y back
//   mode="today"  — simple calendar centred on the current month
//
// The input emits/consumes ISO YYYY-MM-DD strings so callers can keep
// whatever state shape they already use for the previous native input.

interface Props {
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
  id?: string;
  placeholder?: string;
  mode?: "dob" | "today";
  ariaLabel?: string;
}

export function DatePicker({
  value,
  onChange,
  required,
  id,
  placeholder = "Select date",
  mode = "today",
  ariaLabel,
}: Props) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => (value ? parseLocalDate(value) : undefined), [value]);

  const today = useMemo(() => startOfDay(new Date()), []);
  const oldest = useMemo(
    () => new Date(today.getFullYear() - 120, 0, 1),
    [today],
  );

  // Default the calendar month to a reasonable starting view when nothing
  // is selected yet. For DOB we land 30y back (common adult) so the user
  // isn't staring at today's month when they need to go way back.
  const defaultMonth = parsed ?? (mode === "dob" ? new Date(today.getFullYear() - 30, 0, 1) : today);

  useEffect(() => {
    if (!open) return;
    function onDocMouseDown(e: MouseEvent) {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-required={required || undefined}
        onClick={() => setOpen((o) => !o)}
        className="input flex w-full items-center justify-between gap-2 text-left"
      >
        <span className={parsed ? "text-ink-800" : "text-ink-400"}>
          {parsed ? formatDisplay(parsed) : placeholder}
        </span>
        <CalendarIcon />
      </button>

      {open && (
        <div
          role="dialog"
          className="absolute left-0 top-full z-[1200] mt-1.5 rounded-xl border border-ink-200 bg-white p-2 shadow-card"
        >
          <DayPicker
            mode="single"
            selected={parsed}
            onSelect={(d) => {
              if (d) {
                onChange(toLocalISO(d));
                setOpen(false);
              } else {
                onChange("");
              }
            }}
            defaultMonth={defaultMonth}
            captionLayout={mode === "dob" ? "dropdown" : "label"}
            startMonth={mode === "dob" ? oldest : undefined}
            endMonth={mode === "dob" ? today : undefined}
            disabled={mode === "dob" ? { after: today } : undefined}
            showOutsideDays
            classNames={{
              // RDP applies user classNames via object-spread *over* the
              // defaults, so we must re-include `rdp-root` ourselves to
              // keep the library's baseline styles + CSS variable scope.
              root: "rdp-root triaggent-rdp",
            }}
          />
          <div className="flex items-center justify-between border-t border-ink-100 px-1 pt-2 text-xs">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className="rounded px-2 py-1 text-ink-500 hover:bg-ink-50"
            >
              Clear
            </button>
            <button
              type="button"
              onClick={() => {
                onChange(toLocalISO(today));
                setOpen(false);
              }}
              className="rounded px-2 py-1 font-medium text-nav-600 hover:bg-nav-50"
            >
              Today
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CalendarIcon() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-4 w-4 text-ink-400"
      aria-hidden
    >
      <rect x="3" y="4.5" width="18" height="16" rx="2.5" />
      <path d="M3 9h18" />
      <path d="M8 2.5v3.5" />
      <path d="M16 2.5v3.5" />
    </svg>
  );
}

function parseLocalDate(yyyyMmDd: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd);
  if (!m) return undefined;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(y, mo - 1, d);
  if (Number.isNaN(dt.getTime())) return undefined;
  return dt;
}

function toLocalISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDisplay(d: Date): string {
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}
