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
  // Per-hospital transfer protocol, scraped from the receiving facility's
  // public burn-center page (see scripts/scrape-regions-burn.ts). Only
  // populated for hospitals we've scraped; absent for all others so the
  // baseline script is unchanged.
  transferProtocol?: PrenotifTransferProtocol;
}

export interface PrenotifTransferProtocol {
  acceptsCriteria?: string;
  requiredFields?: string[];
  sourceUrl?: string;
}

function renderTransferProtocol(h: PrenotifHospital): string | null {
  const p = h.transferProtocol;
  if (!p) return null;
  const parts: string[] = [];
  if (p.acceptsCriteria && p.acceptsCriteria.trim().length > 0) {
    parts.push(`${h.name} transfer criteria: ${p.acceptsCriteria.trim()}`);
  }
  if (p.requiredFields && p.requiredFields.length > 0) {
    parts.push(`Please be ready to receive the following handoff details: ${p.requiredFields.join(", ")}.`);
  }
  return parts.length > 0 ? parts.join(" ") : null;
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
  const protocol = renderTransferProtocol(h);
  return [
    `This is an automated pre-notification from ${referring} via Triaggent.`,
    `Incoming burn patient: ${c.ageYears} year old, ${c.tbsaPercent} percent total body surface area, ${mechanismPhrase}.`,
    airway,
    `Estimated time of arrival approximately ${eta}.`,
    ...(protocol ? [protocol] : []),
    `Please prepare to receive. A physician will follow up directly with full clinical handoff. End of pre-notification.`,
  ].join(" ");
}

// Mass-casualty variant: a single pre-notification read aloud to one
// receiving hospital listing every patient being routed to that hospital
// from the same incident, with the scene total so the nurse understands
// whether this is an isolated inflow or an MCI response (impacts surge
// decisions — call in extra staff, open a second bay). Patients going to
// *other* hospitals from the same incident are only referenced in
// aggregate via sceneTotalPatients.
export function buildCohortPrenotifScript(
  patients: PrenotifCaseFields[],
  h: PrenotifHospital,
  referring: string,
  sceneTotalPatients: number,
): string {
  if (patients.length === 0) {
    throw new Error("buildCohortPrenotifScript requires at least one patient");
  }
  if (patients.length === 1 && sceneTotalPatients <= 1) {
    return buildPrenotifScript(patients[0]!, h, referring);
  }
  const hereCount = patients.length;
  const patientSentences = patients.map((p, i) => {
    const extras = (p.additionalMechanisms ?? []).filter((m) => m !== p.mechanism);
    const mechanismPhrase =
      extras.length > 0
        ? `${p.mechanism} mechanism with concurrent ${extras.join(" and ")}`
        : `${p.mechanism} mechanism`;
    const airway = p.inhalationInjury
      ? "airway involvement suspected"
      : "airway patent";
    return `Patient ${i + 1}: ${p.ageYears} year old, ${p.tbsaPercent} percent total body surface area, ${mechanismPhrase}, ${airway}.`;
  });
  const eta = `${h.transportMinutes} minutes by ${h.transportMode}`;
  const hereNoun = hereCount === 1 ? "1 patient" : `${hereCount} patients`;
  const sceneLine =
    sceneTotalPatients > hereCount
      ? `Mass-casualty incident — ${sceneTotalPatients} total patients, ${hereCount} routed to your facility.`
      : `Mass-casualty incident — ${sceneTotalPatients} total patients, all routed to your facility.`;
  const protocol = renderTransferProtocol(h);
  return [
    `This is an automated pre-notification from ${referring} via Triaggent.`,
    sceneLine,
    ...patientSentences,
    `Estimated time of arrival approximately ${eta} for all ${hereNoun}.`,
    ...(protocol ? [protocol] : []),
    `Please prepare to receive ${hereNoun}. A physician will follow up directly with full clinical handoff. End of pre-notification.`,
  ].join(" ");
}
