// BEI color helpers ported from the reference Heatmap_Hackathon dashboard
// (outputs/dashboard/index.html). Kept in sync with those stops so this tab
// looks identical to the standalone dashboard that the data scientists ship.

type Stop = [number, string];

const STOPS: Stop[] = [
  [0, "#1a9850"],
  [15, "#66bd63"],
  [30, "#a6d96a"],
  [45, "#d9ef8b"],
  [55, "#fee08b"],
  [70, "#fdae61"],
  [85, "#f46d43"],
  [100, "#a50026"],
];

function parseHex(h: string): [number, number, number] {
  return [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
}

function lerp(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return "#" + [r, g, bl].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function beiColor(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "#333";
  const first = STOPS[0]!;
  if (v <= first[0]) return first[1];
  for (let i = 1; i < STOPS.length; i++) {
    const prev = STOPS[i - 1]!;
    const cur = STOPS[i]!;
    if (v <= cur[0]) {
      const t = (v - prev[0]) / (cur[0] - prev[0]);
      return lerp(prev[1], cur[1], t);
    }
  }
  return STOPS[STOPS.length - 1]![1];
}

export function scoreColor(v: number | null | undefined): string {
  if (v == null) return "#333";
  return beiColor(v * 100);
}

export function pillarColor(key: string): string {
  const m: Record<string, string> = {
    s_score: "#E9C46A",
    t_score: "#E76F51",
    p_score: "#2a9d8f",
    c_score: "#264653",
  };
  return m[key] ?? "#888";
}

export const BEI_GRADIENT =
  "linear-gradient(to right,#1a9850,#66bd63,#a6d96a,#d9ef8b,#fee08b,#fdae61,#f46d43,#d73027,#a50026)";
