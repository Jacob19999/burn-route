import type { CapabilityQuery, CapabilityRegistry } from "@triaggent/routing-engine";
import type { CapabilityTag } from "@triaggent/shared";
import { supabaseService } from "@triaggent/shared";
import { findOfflineWithinRadius, getOfflineHospitalMetadata, OFFLINE_MN_HOSPITALS } from "./mn-fallback.js";

const MILES_TO_METERS = 1609.344;

interface RpcRow {
  hospital_id: string;
  name: string;
  city: string | null;
  state: string | null;
  lat: number;
  lng: number;
  distance_meters: number;
  capabilities: string[] | null;
}

export function hasSupabaseServiceConfig(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  );
}

export function supabaseCapabilityRegistry(): CapabilityRegistry {
  return {
    async findWithinRadius(q: CapabilityQuery) {
      const client = supabaseService();
      const { data, error } = await client.rpc("find_hospitals_within_radius", {
        origin_lat: q.center.lat,
        origin_lng: q.center.lng,
        radius_meters: q.radiusMiles * MILES_TO_METERS,
      });

      if (error) {
        throw new Error(`capability-registry: RPC failed — ${error.message}`);
      }

      const rows = (data ?? []) as RpcRow[];
      const required = new Set(q.requiredTags);

      return rows
        .filter((r) => {
          if (required.size === 0) return true;
          const have = new Set((r.capabilities ?? []) as CapabilityTag[]);
          for (const tag of required) if (!have.has(tag)) return false;
          return true;
        })
        .map((r) => ({
          hospitalId: r.hospital_id,
          name: r.name,
          location: { lat: r.lat, lng: r.lng },
          city: r.city ?? undefined,
          state: r.state ?? undefined,
          capabilities: (r.capabilities ?? []) as CapabilityTag[],
          distanceMiles: r.distance_meters / MILES_TO_METERS,
        }));
    },
  };
}

/**
 * Resilient capability registry: uses live Supabase PostGIS RPC when configured,
 * otherwise falls back transparently to the offline Minnesota burn & trauma registry
 * (never throwing missing-env errors in standalone challenge demos).
 */
export function resilientCapabilityRegistry(): CapabilityRegistry {
  return {
    async findWithinRadius(q: CapabilityQuery) {
      if (hasSupabaseServiceConfig()) {
        try {
          const rows = await supabaseCapabilityRegistry().findWithinRadius(q);
          if (rows.length > 0) return rows;
        } catch {
          // Fall through cleanly to offline MN registry if Supabase is unreachable.
        }
      }
      return findOfflineWithinRadius(q);
    },
  };
}

export { edgeCacheProvider } from "./edge-cache.js";
export { findOfflineWithinRadius, getOfflineHospitalMetadata, OFFLINE_MN_HOSPITALS };
export type { CapabilityQuery, CapabilityRegistry };
