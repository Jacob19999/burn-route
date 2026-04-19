import type { Mechanism } from "./types.js";

// Pure template used to generate the pre-notification brief read aloud to a
// receiving hospital. Lives in @triaggent/shared (not voice-agents) so the
// client-side preview can import it without dragging in AWS SDK / Supabase /
// Anthropic deps that voice-agents ships. The server's /prenotify handler
// imports the same function so what the physician previews is byte-identical
// to what ElevenLabs synthesizes.

export interface PrenotifCaseFields {
  ageYears: number;
  tbsaPercent: number;
  mechanism: Mechanism;
  additionalMechanisms?: Mechanism[] | null;
  inhalationInjury: boolean;
}

export interface PrenotifHospital {
  name: string;
  transportMinutes: number;
  transportMode: "ground" | "air";
}

export const PRENOTIF_SCRIPT_VERSION = "prenotification-v1";

export function buildPrenotifScript(
  c: PrenotifCaseFields,
  h: PrenotifHospital,
  referring: string,
): string {
  const extras = (c.additionalMechanisms ?? []).filter((m) => m !== c.mechanism);
  const mechanismPhrase =
    extras.length > 0
      ? `${c.mechanism} mechanism with concurrent ${extras.join(" and ")}`
      : `${c.mechanism} mechanism`;
  const airway = c.inhalationInjury
    ? "Airway involvement suspected."
    : "Airway currently patent.";
  const eta = `${h.transportMinutes} minutes by ${h.transportMode}`;
  return [
    `This is an automated pre-notification from ${referring} via Triaggent.`,
    `Incoming burn patient: ${c.ageYears} year old, ${c.tbsaPercent} percent total body surface area, ${mechanismPhrase}.`,
    airway,
    `Estimated time of arrival approximately ${eta}.`,
    `Please prepare to receive. A physician will follow up directly with full clinical handoff. End of pre-notification.`,
  ].join(" ");
}
