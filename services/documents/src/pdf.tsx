import React from "react";
import { Document, Page, Text, View, StyleSheet, renderToStream } from "@react-pdf/renderer";
import type { RoutingRecommendation, CaseInput } from "@triaggent/shared";
import type { TransferDocFields } from "./prompt.js";

// React-PDF layout for the transfer packet. One letter-sized page, clinical
// sans-serif, three bands: case header → AI-composed narrative → top-3 ranked
// centers with transport + reasoning.

const styles = StyleSheet.create({
  page: { padding: 36, fontSize: 10, fontFamily: "Helvetica", lineHeight: 1.4, color: "#0f172a" },
  header: { borderBottomWidth: 1, borderBottomColor: "#e2e8f0", paddingBottom: 10, marginBottom: 14 },
  title: { fontSize: 18, fontWeight: 700, color: "#c2410c" },
  subtitle: { fontSize: 10, color: "#64748b", marginTop: 2 },
  watermarkBanner: { backgroundColor: "#fef3c7", borderWidth: 1, borderColor: "#f59e0b", padding: 8, marginBottom: 12 },
  watermarkText: { fontSize: 11, fontWeight: 700, color: "#92400e", textAlign: "center", letterSpacing: 1 },
  // Red-outlined banner for sub-threshold courtesy transfers. Sits at the top
  // of the page so the receiving team sees the "optional" framing before
  // reading the clinical narrative.
  optionalBanner: { backgroundColor: "#fee2e2", borderWidth: 1, borderColor: "#b91c1c", padding: 8, marginBottom: 12 },
  optionalBannerTitle: { fontSize: 11, fontWeight: 700, color: "#991b1b", textAlign: "center", letterSpacing: 1 },
  optionalBannerBody: { fontSize: 9, color: "#7f1d1d", textAlign: "center", marginTop: 2 },
  section: { marginBottom: 14 },
  sectionHead: { fontSize: 11, fontWeight: 700, color: "#1e293b", marginBottom: 6, textTransform: "uppercase", letterSpacing: 1 },
  kvRow: { flexDirection: "row", marginBottom: 2 },
  kvKey: { width: 100, color: "#64748b" },
  kvVal: { flex: 1 },
  bullet: { marginLeft: 10, marginBottom: 3 },
  candidate: { borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 4, padding: 10, marginBottom: 8 },
  candName: { fontSize: 11, fontWeight: 700, color: "#0f172a" },
  candMeta: { fontSize: 9, color: "#64748b", marginTop: 2, marginBottom: 4 },
  footer: { position: "absolute", bottom: 24, left: 36, right: 36, fontSize: 8, color: "#94a3b8", borderTopWidth: 1, borderTopColor: "#e2e8f0", paddingTop: 6 },
});

interface TransferPdfProps {
  caseId: string;
  caseInput: Pick<
    CaseInput,
    | "ageYears"
    | "tbsaPercent"
    | "mechanism"
    | "additionalMechanisms"
    | "inhalationInjury"
    | "comorbidities"
    | "weightKg"
    | "notes"
  >;
  recommendation: RoutingRecommendation;
  fields: TransferDocFields;
}

function renderMechanismLine(
  input: Pick<CaseInput, "mechanism" | "additionalMechanisms" | "inhalationInjury">,
): string {
  const extras = input.additionalMechanisms ?? [];
  const mechanismText =
    extras.length > 0
      ? `${input.mechanism} (primary); also: ${extras.join(", ")}`
      : input.mechanism;
  return `${mechanismText}${input.inhalationInjury ? " · inhalation injury" : ""}`;
}

export function TransferPdf({ caseId, caseInput, recommendation, fields }: TransferPdfProps) {
  const top3 = recommendation.candidates.slice(0, 3);
  const isTierB = recommendation.tier.charAt(0) === "B";
  const abaOptional = recommendation.abaCriteria?.met === false;
  return (
    <Document>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>Triaggent Transfer Packet</Text>
          <Text style={styles.subtitle}>
            Case {caseId.slice(0, 8)} · tier {recommendation.tier} · generated {recommendation.generatedAt}
          </Text>
        </View>

        {abaOptional && recommendation.abaCriteria && (
          <View style={styles.optionalBanner}>
            <Text style={styles.optionalBannerTitle}>OPTIONAL TRANSFER — ABA CRITERIA NOT MET</Text>
            <Text style={styles.optionalBannerBody}>{recommendation.abaCriteria.reason}</Text>
          </View>
        )}

        {isTierB && (
          <View style={styles.watermarkBanner}>
            <Text style={styles.watermarkText}>UNVERIFIED CAPACITY — CALL AHEAD</Text>
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionHead}>Case</Text>
          <View style={styles.kvRow}><Text style={styles.kvKey}>Age</Text><Text style={styles.kvVal}>{caseInput.ageYears} yr{caseInput.weightKg ? ` · ${caseInput.weightKg} kg` : ""}</Text></View>
          <View style={styles.kvRow}><Text style={styles.kvKey}>TBSA</Text><Text style={styles.kvVal}>{caseInput.tbsaPercent}%</Text></View>
          <View style={styles.kvRow}><Text style={styles.kvKey}>Mechanism</Text><Text style={styles.kvVal}>{renderMechanismLine(caseInput)}</Text></View>
          {caseInput.comorbidities && caseInput.comorbidities.length > 0 && (
            <View style={styles.kvRow}><Text style={styles.kvKey}>Comorbidities</Text><Text style={styles.kvVal}>{caseInput.comorbidities.join(", ")}</Text></View>
          )}
          {caseInput.notes && (
            <View style={styles.kvRow}><Text style={styles.kvKey}>Notes</Text><Text style={styles.kvVal}>{caseInput.notes}</Text></View>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionHead}>Clinical impression</Text>
          <Text>{fields.impression}</Text>
        </View>

        {fields.concerns.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionHead}>Active concerns</Text>
            {fields.concerns.map((c, i) => (
              <Text key={i} style={styles.bullet}>• {c}</Text>
            ))}
          </View>
        )}

        {fields.handoff_instructions.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionHead}>Handoff instructions</Text>
            {fields.handoff_instructions.map((c, i) => (
              <Text key={i} style={styles.bullet}>• {c}</Text>
            ))}
          </View>
        )}

        <View style={styles.section}>
          <Text style={styles.sectionHead}>Recommended receiving centers</Text>
          {top3.map((c, i) => (
            <View key={c.hospitalId} style={styles.candidate}>
              <Text style={styles.candName}>#{i + 1} {c.name}</Text>
              <Text style={styles.candMeta}>
                score {c.capabilityScore} · ~{c.transportMinutes} min {c.transportMode}
              </Text>
              <Text>{c.reasoning}</Text>
            </View>
          ))}
        </View>

        {fields.aba_rationale && (
          <View style={styles.section}>
            <Text style={styles.sectionHead}>ABA rationale</Text>
            <Text>{fields.aba_rationale}</Text>
          </View>
        )}

        <Text style={styles.footer}>
          Triaggent · autonomous burn referral agent · this document is AI-generated to assist clinical handoff, not replace clinical judgment.
        </Text>
      </Page>
    </Document>
  );
}

export async function renderPdfBuffer(props: TransferPdfProps): Promise<Buffer> {
  const stream = await renderToStream(<TransferPdf {...props} />);
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Buffer>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// Tier C minimal handoff template per Triaggent.md L646. No clinical
// parameters, no AI narrative — just patient location + nearest centers
// with contact info so the physician has something to hand over.
export interface MinimalTemplateProps {
  caseId: string;
  patientLocation: { lat: number; lng: number };
  candidates: RoutingRecommendation["candidates"];
  generatedAt: string;
}

function TierCTemplate({ caseId, patientLocation, candidates, generatedAt }: MinimalTemplateProps) {
  return (
    <Document>
      <Page size="LETTER" style={styles.page}>
        <View style={styles.header}>
          <Text style={styles.title}>Triaggent Handoff Template</Text>
          <Text style={styles.subtitle}>
            Case {caseId.slice(0, 8)} · tier C (location-only) · generated {generatedAt}
          </Text>
        </View>

        <View style={styles.watermarkBanner}>
          <Text style={styles.watermarkText}>NO CLINICAL PARAMETERS — PROXIMITY RANKING ONLY</Text>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionHead}>Patient location</Text>
          <View style={styles.kvRow}><Text style={styles.kvKey}>Coordinates</Text><Text style={styles.kvVal}>{patientLocation.lat.toFixed(4)}, {patientLocation.lng.toFixed(4)}</Text></View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionHead}>Nearest capable centers</Text>
          {candidates.slice(0, 5).map((c, i) => (
            <View key={c.hospitalId} style={styles.candidate}>
              <Text style={styles.candName}>#{i + 1} {c.name}</Text>
              <Text style={styles.candMeta}>~{c.transportMinutes} min {c.transportMode}</Text>
              <Text>{c.reasoning}</Text>
            </View>
          ))}
        </View>

        <Text style={styles.footer}>
          Triaggent · handoff template · no clinical parameters provided. Physician completes clinical fields before transfer.
        </Text>
      </Page>
    </Document>
  );
}

export async function renderTierCPdfBuffer(props: MinimalTemplateProps): Promise<Buffer> {
  const stream = await renderToStream(<TierCTemplate {...props} />);
  const chunks: Buffer[] = [];
  for await (const chunk of stream as unknown as AsyncIterable<Buffer>) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}
