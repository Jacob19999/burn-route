"use client";

import { useEffect } from "react";
import { MapContainer, TileLayer, Marker, useMap } from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

// Match RouteMap's icon override so the default marker actually renders under
// Next's bundler (leaflet's built-in paths don't resolve).
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

const patientIcon = L.divIcon({
  className: "triaggent-pt-marker",
  html: `<div style="background:#c2410c;color:white;border-radius:9999px;padding:3px 7px;font-size:10px;font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,0.3);white-space:nowrap;">Patient</div>`,
  iconSize: [56, 20],
  iconAnchor: [28, 10],
});

interface Props {
  patient: { lat: number; lng: number } | null;
  placeholder?: string;
}

// Recenters the map whenever the pin moves. Without this the MapContainer
// keeps its initial center and new coords would only show after a reload.
function RecenterOnChange({ patient }: { patient: { lat: number; lng: number } | null }) {
  const map = useMap();
  useEffect(() => {
    if (!patient) return;
    map.setView([patient.lat, patient.lng], 11, { animate: true });
  }, [map, patient]);
  return null;
}

// Default view centered on the contiguous US so the empty state still looks
// like a map rather than an arbitrary ocean tile.
const DEFAULT_CENTER: [number, number] = [39.5, -98.35];
const DEFAULT_ZOOM = 4;

export default function LocationMinimap({ patient, placeholder }: Props) {
  return (
    <div className="relative h-44 w-full overflow-hidden rounded-md border border-slate-200 shadow-sm md:h-full md:min-h-[180px]">
      <MapContainer
        center={patient ? [patient.lat, patient.lng] : DEFAULT_CENTER}
        zoom={patient ? 11 : DEFAULT_ZOOM}
        scrollWheelZoom={false}
        zoomControl={false}
        attributionControl={false}
        style={{ height: "100%", width: "100%" }}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        <RecenterOnChange patient={patient} />
        {patient && (
          <Marker position={[patient.lat, patient.lng]} icon={patientIcon} />
        )}
      </MapContainer>
      {!patient && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-50/70">
          <span className="rounded bg-white/90 px-2 py-1 text-xs text-slate-500 shadow-sm">
            {placeholder ?? "Enter a location to see it on the map"}
          </span>
        </div>
      )}
    </div>
  );
}
