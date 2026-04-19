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
  patient: { lat: number; lng: number };
  zoom?: number;
}

// Recenters the map whenever the pin moves. Without this the MapContainer
// keeps its initial center and new coords would only show after a reload.
function RecenterOnChange({
  patient,
  zoom,
}: {
  patient: { lat: number; lng: number };
  zoom: number;
}) {
  const map = useMap();
  useEffect(() => {
    map.setView([patient.lat, patient.lng], zoom, { animate: true });
  }, [map, patient, zoom]);
  return null;
}

// Presentational map that fills its parent. Empty-state / overlays /
// confirmation chrome are composed in the parent (IntakeForm) so the
// component stays reusable and the empty-state "awkward space" problem
// is solved by not rendering it at all until a pin exists.
export default function LocationMinimap({ patient, zoom = 11 }: Props) {
  return (
    <MapContainer
      center={[patient.lat, patient.lng]}
      zoom={zoom}
      scrollWheelZoom
      touchZoom
      dragging
      doubleClickZoom
      zoomControl={false}
      attributionControl={false}
      style={{ height: "100%", width: "100%" }}
    >
      <TileLayer
        attribution="&copy; OpenStreetMap"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <RecenterOnChange patient={patient} zoom={zoom} />
      <ZoomButtons />
      <Marker position={[patient.lat, patient.lng]} icon={patientIcon} />
    </MapContainer>
  );
}

// Custom +/- buttons. We hide Leaflet's default zoomControl because its
// chunky gray tiles clash with the clinical surface; these match the
// design system (rounded, white, ink border, large touch target for
// pinch-equivalent tap on mobile). Positioned bottom-right so the
// top-right stays free for the parent's "Change" action chip.
function ZoomButtons() {
  const map = useMap();
  return (
    <div className="leaflet-bottom leaflet-right">
      <div
        className="leaflet-control mb-2 mr-2 flex flex-col overflow-hidden rounded-xl border border-ink-200 bg-white/95 shadow-sm backdrop-blur"
        onMouseDown={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          aria-label="Zoom in"
          className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-ink-700 transition hover:bg-ink-50 active:bg-ink-100"
          onClick={() => map.zoomIn()}
        >
          +
        </button>
        <div className="h-px w-full bg-ink-100" />
        <button
          type="button"
          aria-label="Zoom out"
          className="flex h-8 w-8 items-center justify-center text-lg font-semibold text-ink-700 transition hover:bg-ink-50 active:bg-ink-100"
          onClick={() => map.zoomOut()}
        >
          −
        </button>
      </div>
    </div>
  );
}
