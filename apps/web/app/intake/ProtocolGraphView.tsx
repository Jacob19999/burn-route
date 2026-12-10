"use client";

import { useMemo, useState } from "react";
import type {
  FocusGraphEdge,
  FocusGraphNode,
  FocusGraphPayload,
  VerificationReceipt,
} from "@triaggent/clinical-rag/types";
import { Badge, Card, SectionLabel } from "../components/ui";

const COLUMN_TITLES: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: "1. Patient Findings",
  1: "2. ABA / Decision Rules",
  2: "3. GV100 Graph Concepts",
  3: "4. Stabilization & Cautions",
  4: "5. Destination & Transfer",
};

const NODE_STYLE: Record<FocusGraphNode["kind"], string> = {
  finding: "border-ink-300 bg-canvas-50 text-ink-900",
  rule: "border-nav-200 bg-nav-50 text-nav-900",
  concept: "border-emergency-200 bg-emergency-50/70 text-ink-900",
  procedure: "border-go-200 bg-go-50 text-go-900",
  contraindication: "border-stop-200 bg-stop-50 text-stop-900",
  capability: "border-warn-200 bg-warn-50 text-warn-900",
  transfer: "border-ink-200 bg-white text-ink-900",
};

type EdgeFilter = "all" | "trigger" | "procedure" | "do_not_do" | "transfer";

export function ProtocolGraphView({
  focusGraph,
  receipt,
  onOpenSource,
}: {
  focusGraph: FocusGraphPayload;
  receipt: VerificationReceipt;
  onOpenSource: (sourceNum: number, quote?: string) => void;
}) {
  const [filter, setFilter] = useState<EdgeFilter>("all");
  const [selectedEdge, setSelectedEdge] = useState<FocusGraphEdge | null>(null);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [withheldOpen, setWithheldOpen] = useState(true);

  const visibleEdges = useMemo(() => {
    if (filter === "all") return focusGraph.edges;
    return focusGraph.edges.filter((e) => e.category === filter);
  }, [focusGraph.edges, filter]);

  const highlightedNodeIds = useMemo(() => {
    const s = new Set<string>();
    if (selectedNodeId) {
      s.add(selectedNodeId);
      for (const e of visibleEdges) {
        if (e.source === selectedNodeId) s.add(e.target);
        if (e.target === selectedNodeId) s.add(e.source);
      }
    } else if (selectedEdge) {
      s.add(selectedEdge.source);
      s.add(selectedEdge.target);
    }
    return s;
  }, [selectedNodeId, selectedEdge, visibleEdges]);

  const nodePositions = useMemo(() => {
    const byCol: Record<number, FocusGraphNode[]> = { 0: [], 1: [], 2: [], 3: [], 4: [] };
    for (const n of focusGraph.nodes) {
      byCol[n.column]?.push(n);
    }
    const colX = [100, 300, 500, 710, 920];
    const coords = new Map<string, { x: number; y: number }>();
    let maxRows = 1;
    ([0, 1, 2, 3, 4] as const).forEach((col) => {
      const list = byCol[col] ?? [];
      maxRows = Math.max(maxRows, list.length);
      const spacing = Math.max(58, Math.min(82, 420 / Math.max(1, list.length)));
      list.forEach((n, idx) => {
        coords.set(n.id, { x: colX[col]!, y: 66 + idx * spacing });
      });
    });
    const svgHeight = Math.max(320, 90 + maxRows * 68);
    return { byCol, coords, svgHeight };
  }, [focusGraph.nodes]);

  const selectedEdgesForNode = useMemo(() => {
    if (!selectedNodeId) return [];
    return visibleEdges.filter((e) => e.source === selectedNodeId || e.target === selectedNodeId);
  }, [selectedNodeId, visibleEdges]);

  return (
    <div className="space-y-4">
      {/* Interactive 5-Column Evidence Trace & Protocol Focus Graph */}
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <SectionLabel tone="accent">Interactive Evidence Trace &amp; Protocol Focus Graph</SectionLabel>
            <div className="mt-0.5 text-[12px] text-ink-500">
              Built from the 3× GV100 Qwen4 Clinical Graph ({receipt.graphStats.node_count.toLocaleString()} nodes ·{" "}
              {receipt.graphStats.edge_count.toLocaleString()} verbatim edges) + frozen snapshot{" "}
              <span className="font-mono text-ink-700">{receipt.snapshotId}</span>. Click any node or edge to trace citations.
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ["all", "All links"],
                ["trigger", "Rule triggers"],
                ["procedure", "Procedures"],
                ["do_not_do", "Do-Not-Do"],
                ["transfer", "Transfer"],
              ] as Array<[EdgeFilter, string]>
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setFilter(k)}
                className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
                  filter === k
                    ? "border-ink-900 bg-ink-900 text-white"
                    : "border-ink-100 bg-canvas-50 text-ink-600 hover:bg-white"
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-clinical border border-ink-100 bg-canvas-50/70 p-2">
          <div className="relative min-w-[960px]" style={{ height: `${nodePositions.svgHeight}px` }}>
            {/* Column Headers */}
            {([0, 1, 2, 3, 4] as const).map((col) => (
              <div
                key={col}
                style={{ left: `${col * 204 + 12}px`, width: "190px" }}
                className="absolute top-1.5 text-[10px] font-bold uppercase tracking-eyebrow text-ink-400"
              >
                {COLUMN_TITLES[col]}
              </div>
            ))}

            {/* SVG Edges */}
            <svg
              className="pointer-events-auto absolute inset-0 h-full w-full"
              viewBox={`0 0 1020 ${nodePositions.svgHeight}`}
              preserveAspectRatio="none"
            >
              {visibleEdges.map((edge) => {
                const a = nodePositions.coords.get(edge.source);
                const b = nodePositions.coords.get(edge.target);
                if (!a || !b) return null;
                const isSelected = selectedEdge?.id === edge.id;
                const isConnected =
                  highlightedNodeIds.size === 0 ||
                  (highlightedNodeIds.has(edge.source) && highlightedNodeIds.has(edge.target));
                const stroke =
                  edge.category === "do_not_do"
                    ? "#dc2626"
                    : edge.category === "procedure"
                      ? "#059669"
                      : edge.category === "transfer"
                        ? "#2563eb"
                        : "#ea580c";
                const c1x = a.x + (b.x - a.x) * 0.45;
                const c2x = a.x + (b.x - a.x) * 0.55;
                return (
                  <path
                    key={edge.id}
                    d={`M ${a.x + 82} ${a.y} C ${c1x} ${a.y}, ${c2x} ${b.y}, ${b.x - 82} ${b.y}`}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isSelected ? 3 : 1.75}
                    strokeDasharray={edge.category === "do_not_do" ? "5 3" : undefined}
                    opacity={isConnected ? (isSelected ? 1 : 0.7) : 0.15}
                    className="cursor-pointer transition-opacity"
                    onClick={() => {
                      setSelectedEdge(edge);
                      setSelectedNodeId(null);
                    }}
                  />
                );
              })}
            </svg>

            {/* Nodes */}
            {focusGraph.nodes.map((node) => {
              const pos = nodePositions.coords.get(node.id);
              if (!pos) return null;
              const isSelected = selectedNodeId === node.id;
              const dimmed =
                highlightedNodeIds.size > 0 && !highlightedNodeIds.has(node.id);
              return (
                <button
                  key={node.id}
                  type="button"
                  onClick={() => {
                    setSelectedNodeId(isSelected ? null : node.id);
                    setSelectedEdge(null);
                    if (node.sourceNum) {
                      onOpenSource(node.sourceNum);
                    }
                  }}
                  style={{
                    left: `${pos.x - 84}px`,
                    top: `${pos.y - 22}px`,
                    width: "168px",
                  }}
                  title={node.label}
                  className={`absolute flex min-h-[42px] flex-col justify-center rounded-xl border px-2.5 py-1.5 text-left text-[11px] font-semibold leading-tight shadow-sm transition ${
                    NODE_STYLE[node.kind]
                  } ${isSelected ? "ring-2 ring-emergency-500" : ""} ${
                    dimmed ? "opacity-35" : "opacity-100 hover:shadow-md"
                  }`}
                >
                  <span className="line-clamp-2">{node.label}</span>
                  {node.sourceNum && (
                    <span className="mt-0.5 font-mono text-[9px] font-bold opacity-75">
                      Ref [{node.sourceNum}]
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Edge / Node Detail Inspector */}
        {(selectedEdge || selectedEdgesForNode.length > 0) && (
          <div className="mt-3 rounded-clinical border border-ink-100 bg-white p-3.5 text-[12px]">
            {selectedEdge ? (
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone={selectedEdge.category === "do_not_do" ? "stop" : "info"} size="sm">
                      {selectedEdge.relation}
                    </Badge>
                    {selectedEdge.condition && (
                      <Badge tone="neutral" size="sm">Cond: {selectedEdge.condition}</Badge>
                    )}
                    {selectedEdge.docTitle && (
                      <span className="text-[11px] text-ink-500">{selectedEdge.docTitle}</span>
                    )}
                  </div>
                  {selectedEdge.quote && (
                    <p className="text-ink-800">&ldquo;{selectedEdge.quote}&rdquo;</p>
                  )}
                </div>
                {selectedEdge.sourceNum && (
                  <button
                    type="button"
                    onClick={() => onOpenSource(selectedEdge.sourceNum!, selectedEdge.quote)}
                    className="shrink-0 rounded-lg border border-emergency-200 bg-emergency-50 px-2.5 py-1 text-[11px] font-semibold text-emergency-800 hover:bg-emergency-100"
                  >
                    Inspect Ref [{selectedEdge.sourceNum}]
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-1.5">
                <div className="font-semibold text-ink-800">
                  Connected GV100 Graph Edges ({selectedEdgesForNode.length})
                </div>
                {selectedEdgesForNode.slice(0, 4).map((e) => (
                  <div key={e.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-canvas-50 px-2.5 py-1.5">
                    <span className="text-ink-700">
                      <span className="font-mono text-[11px] text-ink-500">[{e.relation}]</span>{" "}
                      {e.quote ? `“${e.quote.slice(0, 120)}…”` : `${e.source} -> ${e.target}`}
                    </span>
                    {e.sourceNum && (
                      <button
                        type="button"
                        onClick={() => onOpenSource(e.sourceNum!, e.quote)}
                        className="font-mono text-[11px] font-bold text-emergency-700 underline"
                      >
                        [{e.sourceNum}]
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Flightline Verification Receipt Panel */}
      <Card padding="md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <SectionLabel>Flightline 2-Stage Verification Receipt</SectionLabel>
            <div className="mt-1 text-[13px] text-ink-700">
              <strong>{receipt.admittedCount}</strong> verified claims admitted (
              <strong>{receipt.spanVerifiedCount}</strong> exact verbatim spans) ·{" "}
              <strong>{receipt.withheldCount}</strong> unverified / unsafe proposals withheld ·
              Provider: <span className="font-mono text-[12px]">{receipt.llmProvider}</span> ({receipt.llmModel})
            </div>
          </div>
          <Badge tone={receipt.withheldCount === 0 ? "go" : "warn"}>
            Fail-Closed Gate Active
          </Badge>
        </div>

        <div className="mt-3 grid gap-2 text-[11px] text-ink-500 sm:grid-cols-3">
          <div className="rounded-lg bg-canvas-50 px-3 py-2">
            <div className="font-semibold text-ink-700">Evidence Snapshot</div>
            <div className="font-mono">{receipt.snapshotId}</div>
          </div>
          <div className="rounded-lg bg-canvas-50 px-3 py-2">
            <div className="font-semibold text-ink-700">Corpus SHA-256</div>
            <div className="font-mono">{receipt.corpusSha256.slice(0, 20)}…</div>
          </div>
          <div className="rounded-lg bg-canvas-50 px-3 py-2">
            <div className="font-semibold text-ink-700">Isolated Quote Audits</div>
            <div className="font-mono">{receipt.isolatedQuoteAuditedCount} claims audited</div>
          </div>
        </div>

        {receipt.withheldClaims.length > 0 && (
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setWithheldOpen((v) => !v)}
              className="text-[12px] font-semibold text-stop-700 underline"
            >
              {withheldOpen ? "Hide" : "Show"} withheld safety-gate proposals ({receipt.withheldClaims.length})
            </button>
            {withheldOpen && (
              <div className="mt-2 space-y-2">
                {receipt.withheldClaims.map((w) => (
                  <div
                    key={w.id}
                    className="rounded-lg border border-stop-200 bg-stop-50 px-3 py-2 text-[12px] text-stop-900"
                  >
                    <div className="font-semibold">{w.title} (WITHHELD)</div>
                    <div className="mt-0.5 text-ink-700">{w.text}</div>
                    <div className="mt-1 font-mono text-[11px] text-stop-700">
                      Reason: {w.withholdReason}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
