// Generates the MN Patient Transfer Form .docx template with docxtemplater
// {placeholders}. Source text extracted from MN_Patient_transfer.doc
// (Minnesota Hospital Association, (c) 2011). We preserve every field so the
// receiving facility gets the full MHA form layout — unfilled fields are left
// blank ("____") per the original paper form's convention.
//
// Run: node services/documents/scripts/build-mn-template.mjs
// Output: services/documents/templates/MN_Patient_transfer_template.docx

import {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType,
} from "docx";
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(__dirname, "../templates/MN_Patient_transfer_template.docx");

// Helper: plain paragraph with optional bold lead-in.
const P = (text, opts = {}) =>
  new Paragraph({
    children: [new TextRun({ text, ...opts })],
    spacing: { after: 80 },
  });

// Helper: label + {placeholder} inline. Docxtemplater scans for {name}.
const F = (label, ph, { trailing = "" } = {}) =>
  new Paragraph({
    children: [
      new TextRun({ text: label, bold: true }),
      new TextRun({ text: " " }),
      new TextRun({ text: `{${ph}}` }),
      ...(trailing ? [new TextRun({ text: trailing })] : []),
    ],
    spacing: { after: 80 },
  });

// Section header.
const H = (text) =>
  new Paragraph({
    text,
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 200, after: 100 },
  });

const children = [
  new Paragraph({
    children: [new TextRun({ text: "Patient Transfer Form", bold: true, size: 28 })],
    alignment: AlignmentType.CENTER,
  }),
  new Paragraph({
    children: [new TextRun({ text: "Minnesota Hospital Association standard form", italics: true, size: 20 })],
    alignment: AlignmentType.CENTER,
    spacing: { after: 200 },
  }),

  H("Core Elements"),
  F("Last name:", "patientLastName"),
  F("First name:", "patientFirstName"),
  F("DOB:", "patientDob"),
  F("Age:", "patientAge"),
  F("Sex:", "patientSex"),
  F("Date of transfer:", "dateOfTransfer"),

  F("Transferring facility:", "transferringFacility"),
  F("Receiving facility:", "receivingFacility"),
  F("Transferring contact name:", "transferringContactName"),
  F("Receiving contact name:", "receivingContactName"),
  F("Transferring phone:", "transferringPhone"),
  F("Receiving phone:", "receivingPhone"),
  F("Transferring fax:", "transferringFax"),
  F("Receiving fax:", "receivingFax"),

  F("Nurse giving report:", "nurseGivingReport"),
  F("Responsible provider first 24 hrs after transfer:", "responsibleProvider24h"),
  F("Time report called:", "timeReportCalled"),
  F("Report given to:", "reportGivenTo"),
  F("Patient emergency contact name/relationship:", "emergencyContactName"),
  F("Patient emergency contact number:", "emergencyContactPhone"),

  P("Reason for transfer / continued care:", { bold: true }),
  P("{reasonForTransfer}"),

  F("Primary Diagnosis:", "primaryDiagnosis"),
  F("Secondary Diagnoses:", "secondaryDiagnoses"),
  F("Problem list:", "problemList"),
  F("Overall Goal for Patient / Prognosis:", "prognosis"),
  F("Allergies:", "allergies", { trailing: "   (No Known Allergies if blank)" }),
  F("Code Status:", "codeStatus", { trailing: "   (Full Code / DNR / DNI)" }),
  F("Health Care Directive:", "healthCareDirective"),

  F("High Risk for Falls:", "fallRisk"),
  F("Morse Fall Scale score:", "morseFallScore"),
  F("Fall safety devices:", "fallSafetyDevices"),

  F("Infection:", "infection"),
  F("Multi-drug resistant organism (MRSA/VRE/C-diff etc.):", "mdro"),
  F("Isolation:", "isolation"),
  F("Other infection control:", "otherInfectionControl"),

  H("Pain"),
  F("Pain Assessment:", "painAssessment"),
  F("Location:", "painLocation"),
  F("Intensity (1-10):", "painIntensity"),
  F("Time of last pain assessment:", "painLastAssessmentTime"),
  F("Time of last pain med:", "painLastMedTime"),
  F("Pain medication administered / dose / route:", "painMedDetails"),

  H("Mental & Behavioral"),
  F("Mental Status:", "mentalStatus"),
  F("Behavioral Status:", "behavioralStatus"),
  F("Communication / sensory deficits:", "communicationNeeds"),

  H("Skin & Body"),
  F("Skin assessment:", "skinAssessment"),
  F("Braden Scale score:", "bradenScore"),
  F("Sites of concern:", "skinSites"),
  F("Interventions / wound care:", "woundCare"),

  H("Diet & Feeding"),
  F("Special Diet:", "specialDiet"),
  F("Dentures:", "dentures"),
  F("Tube feedings (rate / formula):", "tubeFeedings"),

  H("Medications & Labs"),
  F("Discharge Medications:", "dischargeMeds"),
  F("Recent medications / MAR note:", "recentMedsMar"),
  F("Recent labs:", "recentLabs"),
  F("Pending lab/radiology results:", "pendingResults"),

  H("Additional Elements"),
  F("Additional safety concerns:", "additionalSafety"),
  F("Key family / support system:", "familySupport"),
  F("Suspected vulnerable adult:", "vulnerableAdult"),
  F("Chemical dependency history:", "chemicalDependency"),
  F("Financial needs:", "financialNeeds"),
  F("Impairments / Disabilities:", "impairments"),

  H("Activities of Daily Living"),
  F("Ambulating:", "adlAmbulating"),
  F("Transferring:", "adlTransferring"),
  F("Toileting:", "adlToileting"),
  F("Bathing:", "adlBathing"),
  F("Dressing:", "adlDressing"),
  F("Eating:", "adlEating"),
  F("Bed mobility:", "adlBedMobility"),
  F("Assistive devices:", "assistiveDevices"),

  H("Bowel / Bladder / Respiratory"),
  F("Bowel / Bladder:", "bowelBladder"),
  F("Foley catheter:", "foleyCatheter"),
  F("Date of last BM:", "lastBmDate"),
  F("Respiratory care (O2 / CPAP):", "respiratoryCare"),
  F("Packing / Drains:", "packingDrains"),
  F("Central Line:", "centralLine"),

  H("Rehab & Immunizations"),
  F("Rehab Potential:", "rehabPotential"),
  F("Expected LOS:", "expectedLos"),
  F("Influenza date:", "influenzaDate"),
  F("Pneumococcal date:", "pneumococcalDate"),
  F("Td date:", "tdDate"),
  F("TDAP date:", "tdapDate"),
  F("TB skin test date / result:", "tbSkinTest"),

  H("Transfer Summary"),
  F("Valuables sent with patient:", "valuables"),
  F("Vital signs at time of transfer (BP / HR / T / RR / SpO2):", "vitalsAtTransfer"),
  F("Height:", "height"),
  F("Weight:", "weight"),
  F("Form completed by:", "formCompletedBy"),
  F("Form completion date / time:", "formCompletionDateTime"),
  F("Time patient transferred:", "timePatientTransferred"),

  new Paragraph({
    children: [new TextRun({ text: "Copyright © 2011 Minnesota Hospital Association. All rights reserved.", italics: true, size: 16 })],
    alignment: AlignmentType.CENTER,
    spacing: { before: 400 },
  }),
];

const doc = new Document({ sections: [{ children }] });

const buf = await Packer.toBuffer(doc);
mkdirSync(dirname(OUT), { recursive: true });
writeFileSync(OUT, buf);
console.log(`wrote ${OUT} (${buf.length} bytes)`);
