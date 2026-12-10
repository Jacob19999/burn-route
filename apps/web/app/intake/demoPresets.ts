import type {
  BurnDepth,
  BurnRegion,
  ElectricalVoltage,
  InhalationSign,
  Mechanism,
  TransferOriginType,
} from "@triaggent/shared";

export interface DemoPreset {
  id: string;
  label: string;
  badge: string;
  description: string;
  zip: string;
  age: string;
  weightKg: string;
  tbsa: string;
  mechanism: Mechanism;
  additionalMechanisms: Mechanism[];
  inhalation: boolean;
  comorbidities: string[];
  burnDepth: BurnDepth;
  burnRegions: BurnRegion[];
  electricalVoltage: ElectricalVoltage;
  inhalationSigns: InhalationSign[];
  poorlyControlledPain: boolean;
  concomitantTrauma: boolean;
  traumaDominant: boolean;
  transferOriginType: TransferOriginType;
  chemicalAgent: string;
  notes: string;
}

export const DEMO_PRESETS: readonly DemoPreset[] = [
  {
    id: "rural-flame-inhalation",
    label: "Rural Flame + Inhalation",
    badge: "32% TBSA · Airway Alert",
    description: "Garage fire near Brainerd, MN: adult male trapped in closed space with facial soot & hoarseness.",
    zip: "56401",
    age: "42",
    weightKg: "82",
    tbsa: "32",
    mechanism: "flame",
    additionalMechanisms: ["inhalation"],
    inhalation: true,
    comorbidities: [],
    burnDepth: "partial_deep",
    burnRegions: ["face", "hands"],
    electricalVoltage: "none",
    inhalationSigns: ["facial_flash", "singed_hairs", "hoarseness"],
    poorlyControlledPain: true,
    concomitantTrauma: false,
    traumaDominant: false,
    transferOriginType: "scene",
    chemicalAgent: "",
    notes: "Pulled from enclosed garage fire near Brainerd. Soot around nares, hoarse voice, deep partial-thickness burns to face, chest, bilateral hands.",
  },
  {
    id: "chemical-hf-duluth",
    label: "Industrial HF Chemical",
    badge: "Hydrofluoric Acid · Duluth",
    description: "Plant splash exposure in Duluth, MN: severe pain out of proportion on right forearm & hand.",
    zip: "55802",
    age: "34",
    weightKg: "78",
    tbsa: "8",
    mechanism: "chemical",
    additionalMechanisms: [],
    inhalation: false,
    comorbidities: [],
    burnDepth: "partial_deep",
    burnRegions: ["hands"],
    electricalVoltage: "none",
    inhalationSigns: [],
    poorlyControlledPain: true,
    concomitantTrauma: false,
    traumaDominant: false,
    transferOriginType: "local_facility",
    chemicalAgent: "Hydrofluoric acid (HF)",
    notes: "Industrial etching tank splash with hydrofluoric acid onto gloved right hand/forearm. Severe throbbing pain; clothes removed.",
  },
  {
    id: "trauma-dominant-mankato",
    label: "Trauma-Dominant Staged",
    badge: "Two-Leg Trauma -> Burn",
    description: "Farm equipment explosion near Mankato, MN: unstable femur fracture + hypotension + 25% flame burn.",
    zip: "56001",
    age: "29",
    weightKg: "85",
    tbsa: "25",
    mechanism: "flame",
    additionalMechanisms: [],
    inhalation: false,
    comorbidities: [],
    burnDepth: "mixed",
    burnRegions: ["major_joints"],
    electricalVoltage: "none",
    inhalationSigns: [],
    poorlyControlledPain: false,
    concomitantTrauma: true,
    traumaDominant: true,
    transferOriginType: "scene",
    chemicalAgent: "",
    notes: "Fuel tank blast with open femur fracture, pelvis tenderness, SBP 86 mmHg, plus 25% TBSA flame burn. Trauma poses immediate life threat.",
  },
  {
    id: "pediatric-missing-weight",
    label: "Pediatric Scald (Weight Gap)",
    badge: "Fail-Closed Safety Test",
    description: "4yo child near St. Cloud, MN with 18% hot-liquid scald; weight missing on scene to demonstrate safe math abstention.",
    zip: "56301",
    age: "4",
    weightKg: "",
    tbsa: "18",
    mechanism: "scald",
    additionalMechanisms: [],
    inhalation: false,
    comorbidities: [],
    burnDepth: "partial_superficial",
    burnRegions: ["face"],
    electricalVoltage: "none",
    inhalationSigns: [],
    poorlyControlledPain: true,
    concomitantTrauma: false,
    traumaDominant: false,
    transferOriginType: "local_facility",
    chemicalAgent: "",
    notes: "Pull-down boiling water scald over chest and right cheek. Scene crew did not capture weight (kg) yet.",
  },
  {
    id: "low-voltage-consult",
    label: "Sub-Threshold Low-Voltage",
    badge: "Consult Only (B10)",
    description: "120V household outlet contact in Rochester, MN: 2% small contact mark, normal vitals & ECG.",
    zip: "55901",
    age: "31",
    weightKg: "74",
    tbsa: "2",
    mechanism: "electrical",
    additionalMechanisms: ["contact"],
    inhalation: false,
    comorbidities: [],
    burnDepth: "partial_superficial",
    burnRegions: ["other"],
    electricalVoltage: "low",
    inhalationSigns: [],
    poorlyControlledPain: false,
    concomitantTrauma: false,
    traumaDominant: false,
    transferOriginType: "local_facility",
    chemicalAgent: "",
    notes: "Brief 120V AC household contact on thumb tip (no loss of consciousness, normal 12-lead ECG).",
  },
];
