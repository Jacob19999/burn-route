"use client";

import { useEffect, useMemo } from "react";
import { MapContainer, TileLayer, Marker, Popup, Polyline, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Leaflet's default marker icons rely on file paths that Next can't resolve out of the box.
// Override with the CDN URLs that ship with leaflet 1.9 so markers actually render.
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const patientIcon = L.divIcon({
  className: "triaggent-pt-marker",
  html: `<div style="background:#c2410c;color:white;border-radius:9999px;padding:4px 8px;font-size:10px;font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,0.3);white-space:nowrap;">Patient</div>`,
  iconSize: [60, 22],
  iconAnchor: [30, 11],
});

// Numbered pin that matches the card rank on the right side so clinicians can
// correlate map markers to list items at a glance. The primary (#1) is
// emphasized; backups fade slightly so the recommended route reads first.
function rankedIcon(rank: number, isPrimary: boolean) {
  const bg = isPrimary ? "#c2410c" : "#1f2937";
  const ring = isPrimary ? "#fed7aa" : "#e5e7eb";
  return L.divIcon({
    className: "triaggent-hosp-marker",
    html: `
      <div style="position:relative;width:28px;height:36px;">
        <div style="
          position:absolute;left:50%;top:0;transform:translateX(-50%);
          width:26px;height:26px;border-radius:9999px;
          background:${bg};color:white;
          display:flex;align-items:center;justify-content:center;
          font-size:12px;font-weight:700;
          border:2px solid ${ring};
          box-shadow:0 2px 6px rgba(0,0,0,0.35);
        ">${rank}</div>
        <div style="
          position:absolute;left:50%;top:22px;transform:translateX(-50%);
          width:0;height:0;
          border-left:5px solid transparent;border-right:5px solid transparent;
          border-top:8px solid ${bg};
          filter:drop-shadow(0 1px 1px rgba(0,0,0,0.25));
        "></div>
      </div>`,
    iconSize: [28, 36],
    iconAnchor: [14, 32],
  });
}

interface Candidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  transportMinutes: number;
  transportMode: "ground" | "air";
  capabilityScore: number;
}

interface StagedLeg {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  role: string;
  transportMinutes: number;
  transportMode: "ground" | "air";
}

interface StagedTransferPlan {
  active: boolean;
  routePolicy: string;
  rationale: string;
  leg1?: StagedLeg;
  leg2?: StagedLeg;
}

interface Props {
  patient: { lat: number; lng: number };
  candidates: Candidate[];
  stagedTransfer?: StagedTransferPlan;
}

function FitBounds({ points }: { points: Array<[number, number]> }) {
  const map = useMap();
  useEffect(() => {
    if (points.length === 0) return;
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [40, 40], maxZoom: 10 });
  }, [map, points]);
  return null;
}

// Spread markers that share identical (or near-identical) coordinates around
// a tiny circle so stacked hospitals don't collapse into a single pin. We
// only offset the *display* position — the connecting polyline still draws
// to the true location so the route stays honest.
function dedupePositions(
  candidates: Candidate[],
): Array<{ display: [number, number]; actual: [number, number] }> {
  const buckets = new Map<string, number[]>();
  candidates.forEach((c, i) => {
    if (!c.location.lat || !c.location.lng) return;
    const key = `${c.location.lat.toFixed(4)},${c.location.lng.toFixed(4)}`;
    const list = buckets.get(key) ?? [];
    list.push(i);
    buckets.set(key, list);
  });

  const result: Array<{ display: [number, number]; actual: [number, number] } | null> =
    candidates.map(() => null);

  buckets.forEach((indices) => {
    if (indices.length === 1) {
      const i = indices[0]!;
      const { lat, lng } = candidates[i]!.location;
      result[i] = { display: [lat, lng], actual: [lat, lng] };
      return;
    }
    // Ring the co-located hospitals around a ~60m circle. At city zoom this
    // separates them visibly while staying on the same block.
    const radiusDeg = 0.0006;
    indices.forEach((ci, k) => {
      const { lat, lng } = candidates[ci]!.location;
      const angle = (2 * Math.PI * k) / indices.length;
      const dLat = radiusDeg * Math.sin(angle);
      const dLng = (radiusDeg * Math.cos(angle)) / Math.cos((lat * Math.PI) / 180);
      result[ci] = { display: [lat + dLat, lng + dLng], actual: [lat, lng] };
    });
  });

  return result.filter((r): r is { display: [number, number]; actual: [number, number] } =>
    r !== null,
  );
}

export function RouteMap({ patient, candidates, stagedTransfer }: Props) {
  // Render every ranked candidate, not just a top slice — the list on the
  // right shows all of them, so the map should too. Filter only candidates
  // that actually have usable coords.
  const ranked = candidates.filter((c) => c.location.lat && c.location.lng);

  const positions = useMemo(() => dedupePositions(ranked), [ranked]);

  const points: Array<[number, number]> = [
    [patient.lat, patient.lng],
    ...positions.map((p) => p.actual),
    ...(stagedTransfer?.leg1 ? [[stagedTransfer.leg1.location.lat, stagedTransfer.leg1.location.lng] as [number, number]] : []),
    ...(stagedTransfer?.leg2 ? [[stagedTransfer.leg2.location.lat, stagedTransfer.leg2.location.lng] as [number, number]] : []),
  ];

  // Route-line color fades with rank so the primary recommendation pops and
  // lower-ranked backups recede. Works for any N, not just 3.
  const lineColor = (rank: number) => {
    if (rank === 0) return "#c2410c"; // primary
    if (rank === 1) return "#ea580c";
    if (rank === 2) return "#f97316";
    return "#fdba74"; // 4+
  };

  return (
    <div className="h-80 w-full overflow-hidden">
      <MapContainer
        center={[patient.lat, patient.lng]}
        zoom={6}
        scrollWheelZoom
        touchZoom
        dragging
        doubleClickZoom
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <FitBounds points={points} />
        <Marker position={[patient.lat, patient.lng]} icon={patientIcon}>
          <Popup>Patient location</Popup>
        </Marker>
        {ranked.map((c, i) => {
          const pos = positions[i];
          if (!pos) return null;
          const line: Array<[number, number]> = [
            [patient.lat, patient.lng],
            pos.actual,
          ];
          const color = lineColor(i);
          const dashArray = c.transportMode === "air" ? "8,6" : undefined;
          return (
            <div key={c.hospitalId}>
              <Polyline
                positions={line}
                pathOptions={{
                  color,
                  weight: i === 0 ? 3.5 : 2.5,
                  dashArray,
                  opacity: i === 0 ? 0.9 : 0.7,
                }}
              />
              <Marker position={pos.display} icon={rankedIcon(i + 1, i === 0)}>
                <Popup>
                  <strong>#{i + 1} {c.name}</strong>
                  <br />
                  ~{c.transportMinutes} min {c.transportMode}
                  <br />
                  score {c.capabilityScore}
                </Popup>
              </Marker>
            </div>
          );
        })}
        {stagedTransfer?.active && stagedTransfer.leg1 && stagedTransfer.leg2 && (
          <>
            <Polyline
              positions={[
                [patient.lat, patient.lng],
                [stagedTransfer.leg1.location.lat, stagedTransfer.leg1.location.lng],
              ]}
              pathOptions={{ color: "#dc2626", weight: 4.5, opacity: 0.95 }}
            />
            <Polyline
              positions={[
                [stagedTransfer.leg1.location.lat, stagedTransfer.leg1.location.lng],
                [stagedTransfer.leg2.location.lat, stagedTransfer.leg2.location.lng],
              ]}
              pathOptions={{ color: "#2563eb", weight: 4, dashArray: "10,6", opacity: 0.9 }}
            />
            <Marker
              position={[stagedTransfer.leg2.location.lat, stagedTransfer.leg2.location.lng]}
              icon={rankedIcon(2, false)}
            >
              <Popup>
                <strong>{stagedTransfer.leg2.role}</strong>
                <br />
                {stagedTransfer.leg2.name} (~{stagedTransfer.leg2.transportMinutes} min {stagedTransfer.leg2.transportMode} post-stabilization)
              </Popup>
            </Marker>
          </>
        )}
      </MapContainer>
    </div>
  );
}
