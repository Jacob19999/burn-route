"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CircleMarker,
  GeoJSON,
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { beiColor, pillarColor, scoreColor } from "./bei-colors";
import type {
  LiveFacility,
  LivePatient,
  LivePhysician,
  PastCaseDetail,
} from "./types";

// Default icon fix — matches apps/web/app/intake/RouteMap.tsx so the admin
// map uses the same marker assets as the physician map.
L.Icon.Default.mergeOptions({
  iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
  iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
  shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
});

export type MapLayerKey =
  | "bei"
  | "t_score"
  | "s_score"
  | "p_score"
  | "c_score"
  | "svi_overall"
  | "is_rural"
  | "off";

interface Props {
  layer: MapLayerKey;
  facilities: LiveFacility[];
  physicians: LivePhysician[];
  activePatients: LivePatient[];
  focusedCase: PastCaseDetail | null;
}

const patientIcon = L.divIcon({
  className: "triaggent-pt-marker",
  html: `<div style="background:#c2410c;color:white;border-radius:9999px;padding:4px 8px;font-size:10px;font-weight:600;box-shadow:0 1px 3px rgba(0,0,0,0.45);white-space:nowrap;">Patient</div>`,
  iconSize: [60, 22],
  iconAnchor: [30, 11],
});

const physicianIcon = L.divIcon({
  className: "triaggent-doc-marker",
  html: `<div style="background:#0f172a;color:#fbbf24;border:2px solid #fbbf24;border-radius:9999px;width:26px;height:26px;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:700;box-shadow:0 1px 3px rgba(0,0,0,0.45);">Dr</div>`,
  iconSize: [26, 26],
  iconAnchor: [13, 13],
});

function FitInitialBounds({ center }: { center: [number, number] }) {
  const map = useMap();
  useEffect(() => {
    map.setView(center, 7);
  }, [map, center]);
  return null;
}

function FitFocus({ focused }: { focused: PastCaseDetail | null }) {
  const map = useMap();
  useEffect(() => {
    if (!focused || !focused.patient) return;
    const pts: L.LatLngTuple[] = [[focused.patient.lat, focused.patient.lng]];
    if (focused.selectedHospital) pts.push([focused.selectedHospital.lat, focused.selectedHospital.lng]);
    const bounds = L.latLngBounds(pts);
    map.fitBounds(bounds, { padding: [60, 60], maxZoom: 10 });
  }, [map, focused]);
  return null;
}

type TractFeature = GeoJSON.Feature<GeoJSON.Geometry, Record<string, unknown>>;

function styleTract(layer: MapLayerKey, props: Record<string, unknown>): L.PathOptions {
  if (layer === "off") {
    // Explicit transparent fillColor so Leaflet's setStyle merge doesn't
    // leave a previous overlay's fillColor visible on hover.
    return { fillColor: "transparent", fillOpacity: 0, weight: 0.5, color: "#1A2634" };
  }
  let fillColor = "#333";
  if (layer === "bei") {
    fillColor = beiColor(props.bei as number | null);
  } else if (layer === "is_rural") {
    fillColor = props.is_rural ? "#D62828" : "#457B9D";
  } else if (layer === "svi_overall") {
    const v = props.svi_overall as number | null;
    fillColor = v != null ? beiColor(v * 100) : "#333";
  } else {
    fillColor = scoreColor(props[layer] as number | null);
  }
  return { fillColor, weight: 0.5, color: "#1A2634", fillOpacity: 0.7 };
}

export function MinnesotaMap({ layer, facilities, physicians, activePatients, focusedCase }: Props) {
  const [tracts, setTracts] = useState<GeoJSON.FeatureCollection | null>(null);
  const geoJsonRef = useRef<L.GeoJSON | null>(null);
  // Keep the latest layer in a ref so mouseover/mouseout handlers registered
  // once in onEachFeature always reset to the CURRENT overlay, not the
  // captured initial one (otherwise hovering after switching overlays paints
  // the old overlay's colors on the tract).
  const layerRef = useRef<MapLayerKey>(layer);
  useEffect(() => {
    layerRef.current = layer;
  }, [layer]);

  useEffect(() => {
    let cancelled = false;
    fetch("/minnesota/mn_tracts_bei.geojson", { cache: "force-cache" })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled) setTracts(json as GeoJSON.FeatureCollection);
      })
      .catch(() => {
        /* static asset fetch failure — map still renders without choropleth */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Re-style tract layer when the selected overlay layer changes.
  useEffect(() => {
    const lyr = geoJsonRef.current;
    if (!lyr) return;
    lyr.setStyle((feature) => {
      if (!feature) return { fillOpacity: 0 };
      return styleTract(layer, (feature as TractFeature).properties ?? {});
    });
  }, [layer, tracts]);

  // Map of hospitalId → lat/lng for route-line lookups on active patients.
  const facByHospital = useMemo(() => {
    const m = new Map<string, LiveFacility>();
    for (const f of facilities) m.set(f.hospitalId, f);
    return m;
  }, [facilities]);

  const facilityMarkers = useMemo(() => {
    return facilities.map((f) => {
      const color = f.abaVerified
        ? "#E85D04"
        : (f.verifiedSource ?? "").toLowerCase().includes("definitive")
          ? "#F48C06"
          : "#457B9D";
      const radius = f.abaVerified ? 9 : 6;
      return { facility: f, color, radius };
    });
  }, [facilities]);

  return (
    <MapContainer
      center={[46.2, -94.5]}
      zoom={7}
      scrollWheelZoom
      style={{ height: "100%", width: "100%", background: "#0F1923" }}
    >
      <TileLayer
        attribution="&copy; OpenStreetMap &middot; &copy; CARTO"
        url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
      />
      <FitInitialBounds center={[46.2, -94.5]} />
      <FitFocus focused={focusedCase} />

      {tracts && (
        <GeoJSON
          data={tracts}
          style={(feature) => styleTract(layer, (feature as TractFeature).properties ?? {})}
          onEachFeature={(feature, l) => {
            l.on({
              mouseover: (e) => {
                const t = e.target as L.Path;
                if (layerRef.current === "off") return;
                t.setStyle({ weight: 2, fillOpacity: 0.85 });
              },
              mouseout: (e) => {
                const t = e.target as L.Path;
                const props = (feature as TractFeature).properties ?? {};
                t.setStyle(styleTract(layerRef.current, props));
              },
            });
            const props = (feature as TractFeature).properties ?? {};
            const name = (props.NAMELSAD as string) ?? "Tract";
            const bei = props.bei as number | null;
            const t_sys = props.t_sys as number | null;
            const ruca = props.ruca_code as number | null;
            const isRural = props.is_rural as boolean | null;
            l.bindPopup(
              `<div style="font-family:system-ui;font-size:12px;color:#E8ECF1;background:#1A2634;padding:8px;margin:-8px -12px;min-width:160px">
                <div style="font-weight:700">${name}</div>
                <div style="margin-top:4px">BEI: <b>${bei != null ? bei.toFixed(1) : "—"}</b></div>
                <div>T<sub>sys</sub>: ${t_sys != null ? `${t_sys.toFixed(0)} min` : "—"}</div>
                <div>${isRural ? "Rural" : "Urban"}${ruca != null ? ` · RUCA ${ruca}` : ""}</div>
              </div>`,
            );
          }}
          ref={(ref) => {
            geoJsonRef.current = ref;
          }}
        />
      )}

      {facilityMarkers.map(({ facility, color, radius }) => (
        <CircleMarker
          key={facility.hospitalId}
          center={[facility.lat, facility.lng]}
          radius={radius}
          pathOptions={{ fillColor: color, color: "#fff", weight: 1.5, fillOpacity: 0.95 }}
        >
          <Popup>
            <FacilityPopup f={facility} />
          </Popup>
        </CircleMarker>
      ))}

      {physicians.map((p) => (
        <Marker key={p.id} position={[p.lat, p.lng]} icon={physicianIcon}>
          <Popup>
            <div style={{ fontSize: 12, minWidth: 140 }}>
              <div style={{ fontWeight: 700 }}>{p.name}</div>
              <div style={{ color: "#64748b", marginTop: 4 }}>
                {p.activeCount} active case{p.activeCount === 1 ? "" : "s"}
              </div>
            </div>
          </Popup>
        </Marker>
      ))}

      {activePatients.map((pt) => {
        const dest = pt.selectedHospitalId ? facByHospital.get(pt.selectedHospitalId) : null;
        const line: L.LatLngTuple[] | null =
          dest ? [[pt.lat, pt.lng], [dest.lat, dest.lng]] : null;
        return (
          <div key={pt.caseId}>
            <Marker position={[pt.lat, pt.lng]} icon={patientIcon}>
              <Popup>
                <PatientPopup pt={pt} dest={dest ?? null} />
              </Popup>
            </Marker>
            {line && (
              <Polyline
                positions={line}
                pathOptions={{
                  color: "#c2410c",
                  weight: 3,
                  dashArray: pt.confirmedTransportMode === "air" ? "8,6" : "2,6",
                  opacity: 0.85,
                }}
              />
            )}
          </div>
        );
      })}

      {focusedCase && focusedCase.patient && (
        <Marker position={[focusedCase.patient.lat, focusedCase.patient.lng]} icon={patientIcon}>
          <Popup>
            <div style={{ fontSize: 12, minWidth: 160 }}>
              <div style={{ fontWeight: 700 }}>Past patient</div>
              <div>
                Tier {focusedCase.tier ?? "—"} ·{" "}
                {formatMechanismSummary(focusedCase.mechanism, focusedCase.additionalMechanisms)}
              </div>
              <div>TBSA {focusedCase.tbsaPercent ?? "—"}% · {focusedCase.ageYears ?? "—"}yo</div>
            </div>
          </Popup>
        </Marker>
      )}
      {focusedCase && focusedCase.patient && focusedCase.selectedHospital && (
        <Polyline
          positions={[
            [focusedCase.patient.lat, focusedCase.patient.lng],
            [focusedCase.selectedHospital.lat, focusedCase.selectedHospital.lng],
          ]}
          pathOptions={{
            color: "#c2410c",
            weight: 3,
            dashArray: focusedCase.confirmedTransportMode === "air" ? "8,6" : "2,6",
            opacity: 0.95,
          }}
        />
      )}
    </MapContainer>
  );
}

function FacilityPopup({ f }: { f: LiveFacility }) {
  const occupancy = f.occupancyPct != null ? `${(f.occupancyPct * 100).toFixed(0)}%` : "—";
  const beds = f.bedsAvailable != null ? `${f.bedsAvailable}` : "—";
  return (
    <div style={{ fontSize: 12, minWidth: 180 }}>
      <div style={{ fontWeight: 700 }}>{f.name}</div>
      <div style={{ color: "#64748b", marginTop: 2 }}>
        {f.city ?? "—"}, {f.state ?? "—"}
      </div>
      <div style={{ marginTop: 6 }}>
        <div>
          Beds available: <b>{beds}</b>
          {f.bedsBurn != null ? ` / ${f.bedsBurn} burn beds` : ""}
        </div>
        <div>Occupancy: <b>{occupancy}</b></div>
        <div style={{ marginTop: 4, color: "#64748b" }}>
          {f.abaVerified ? "ABA Verified · " : ""}
          {f.verifiedSource ?? "—"}
          {f.capacitySource ? ` · signal: ${f.capacitySource}` : ""}
        </div>
      </div>
    </div>
  );
}

function PatientPopup({ pt, dest }: { pt: LivePatient; dest: LiveFacility | null }) {
  const extras = pt.additionalMechanisms ?? [];
  return (
    <div style={{ fontSize: 12, minWidth: 180 }}>
      <div style={{ fontWeight: 700 }}>
        Patient · {pt.status === "routed" ? "Plan confirmed" : "Awaiting plan"}
      </div>
      <div
        style={{ color: "#64748b", marginTop: 2 }}
        title={
          extras.length
            ? `Primary: ${pt.mechanism ?? "—"}; also: ${extras.join(", ")}`
            : undefined
        }
      >
        TBSA {pt.tbsaPercent ?? "—"}% ·{" "}
        {formatMechanismSummary(pt.mechanism, extras)} · {pt.ageYears ?? "—"}yo
      </div>
      {dest && (
        <div style={{ marginTop: 6 }}>
          → <b>{dest.name}</b>
          {pt.confirmedTransportMode ? ` (${pt.confirmedTransportMode})` : ""}
        </div>
      )}
    </div>
  );
}

// Compact mechanism string for map popups. Shows the primary with a "+N"
// suffix when additional mechanisms are present, so the popup stays one-line
// while making the extra-mechanism state visible at a glance. Hover/title
// text (set by the caller) exposes the full list.
function formatMechanismSummary(primary: string | null, extras: string[] | undefined | null): string {
  const head = primary ?? "—";
  const count = (extras ?? []).length;
  return count > 0 ? `${head} +${count}` : head;
}

// Keep the pillarColor import used to avoid tree-shake breakage if sidebar
// switches over to consuming these colors directly. (sidebar does.)
export const __layerColorHelpers = { pillarColor };
