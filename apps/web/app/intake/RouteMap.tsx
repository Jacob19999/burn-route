"use client";

import { useEffect } from "react";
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

interface Candidate {
  hospitalId: string;
  name: string;
  location: { lat: number; lng: number };
  transportMinutes: number;
  transportMode: "ground" | "air";
  capabilityScore: number;
}

interface Props {
  patient: { lat: number; lng: number };
  candidates: Candidate[];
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

export function RouteMap({ patient, candidates }: Props) {
  const top3 = candidates.slice(0, 3).filter((c) => c.location.lat && c.location.lng);
  const points: Array<[number, number]> = [
    [patient.lat, patient.lng],
    ...top3.map((c) => [c.location.lat, c.location.lng] as [number, number]),
  ];

  return (
    <div className="h-80 w-full overflow-hidden rounded-md border border-slate-200 shadow-sm">
      <MapContainer
        center={[patient.lat, patient.lng]}
        zoom={6}
        scrollWheelZoom={false}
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
        {top3.map((c, i) => {
          const line: Array<[number, number]> = [
            [patient.lat, patient.lng],
            [c.location.lat, c.location.lng],
          ];
          const color = i === 0 ? "#c2410c" : i === 1 ? "#ea580c" : "#f97316";
          const dashArray = c.transportMode === "air" ? "8,6" : undefined;
          return (
            <div key={c.hospitalId}>
              <Polyline
                positions={line}
                pathOptions={{ color, weight: 3, dashArray, opacity: 0.85 }}
              />
              <Marker position={[c.location.lat, c.location.lng]}>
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
      </MapContainer>
    </div>
  );
}
