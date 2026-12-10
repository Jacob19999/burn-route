"use client";

import type { EvidenceSnapshot, SnapshotPassage, VerifiedSpan } from "@triaggent/clinical-rag/types";
import { Badge, Button, SectionLabel } from "../components/ui";

export interface SourceReaderSelection {
  passage: SnapshotPassage;
  highlightSpan?: {
    quote: string;
    start?: number;
    end?: number;
  };
  verifiedSpan?: VerifiedSpan;
}

export function SourceReaderDrawer({
  selection,
  snapshot,
  onClose,
}: {
  selection: SourceReaderSelection | null;
  snapshot: EvidenceSnapshot;
  onClose: () => void;
}) {
  if (!selection) return null;
  const { passage, highlightSpan } = selection;

  // Highlight exact char offsets when valid, else perform case-insensitive substring fallback
  let renderedText: React.ReactNode = passage.text;
  if (
    highlightSpan &&
    typeof highlightSpan.start === "number" &&
    typeof highlightSpan.end === "number" &&
    highlightSpan.start >= 0 &&
    highlightSpan.end > highlightSpan.start &&
    highlightSpan.end <= passage.text.length
  ) {
    const before = passage.text.slice(0, highlightSpan.start);
    const hit = passage.text.slice(highlightSpan.start, highlightSpan.end);
    const after = passage.text.slice(highlightSpan.end);
    renderedText = (
      <>
        {before}
        <mark className="rounded bg-warn-100 px-1 py-0.5 font-medium text-ink-900 ring-1 ring-warn-300">
          {hit}
        </mark>
        {after}
      </>
    );
  } else if (highlightSpan?.quote) {
    const idx = passage.text.toLowerCase().indexOf(highlightSpan.quote.toLowerCase());
    if (idx >= 0) {
      const before = passage.text.slice(0, idx);
      const hit = passage.text.slice(idx, idx + highlightSpan.quote.length);
      const after = passage.text.slice(idx + highlightSpan.quote.length);
      renderedText = (
        <>
          {before}
          <mark className="rounded bg-warn-100 px-1 py-0.5 font-medium text-ink-900 ring-1 ring-warn-300">
            {hit}
          </mark>
          {after}
        </>
      );
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-ink-900/40 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-xl flex-col overflow-hidden border-l border-ink-100 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-ink-100 bg-canvas-50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="emergency" size="sm">Source [{passage.sourceNum}]</Badge>
              <Badge tone="info" size="sm">Parser: {passage.parser_used}</Badge>
              <Badge tone="neutral" size="sm">{passage.authority_tier}</Badge>
            </div>
            <h3 className="mt-2 font-display text-[17px] font-semibold leading-snug text-ink-900">
              {passage.doc_title}
            </h3>
            <div className="mt-1 text-[12px] text-ink-500">
              {passage.section_path} · Page {passage.page_start} · {passage.word_count} words
            </div>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {highlightSpan && (
            <div className="rounded-clinical border border-warn-200 bg-warn-50 p-3.5">
              <SectionLabel>Flightline Verified Verbatim Span</SectionLabel>
              <blockquote className="mt-1.5 text-[13px] font-medium leading-relaxed text-ink-900">
                &ldquo;{highlightSpan.quote}&rdquo;
              </blockquote>
              {typeof highlightSpan.start === "number" && typeof highlightSpan.end === "number" && (
                <div className="mt-1.5 font-mono text-[11px] text-warn-800">
                  Offsets: passage[{highlightSpan.start}..{highlightSpan.end}] · document[{passage.char_start + highlightSpan.start}..{passage.char_start + highlightSpan.end}]
                </div>
              )}
            </div>
          )}

          <div>
            <SectionLabel>Frozen Snapshot Passage Text</SectionLabel>
            <div className="mt-2 whitespace-pre-wrap rounded-clinical border border-ink-100 bg-white p-4 text-[13px] leading-relaxed text-ink-800">
              {renderedText}
            </div>
          </div>

          <div className="rounded-clinical border border-ink-100 bg-canvas-50 p-3.5 text-[11px] text-ink-500">
            <div>
              <strong className="text-ink-700">Passage ID:</strong>{" "}
              <span className="font-mono">{passage.passage_id}</span>
            </div>
            <div className="mt-1">
              <strong className="text-ink-700">Retrieval channels:</strong>{" "}
              {passage.retrievalChannels.join(", ")} (score {passage.retrievalScore})
            </div>
            <div className="mt-1 break-all">
              <strong className="text-ink-700">Snapshot / Corpus SHA-256:</strong>{" "}
              <span className="font-mono">{snapshot.snapshotId} / {snapshot.corpusSha256.slice(0, 16)}…</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
