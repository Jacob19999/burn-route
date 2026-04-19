// Shared types for the Minnesota admin tab. Kept in a standalone file so the
// map/sidebar/api-route files agree on shape without a circular import.

export interface LivePhysician {
  id: string;
  name: string;
  lat: number;
  lng: number;
  homeHospitalId: string | null;
  activeCount: number;
}

export interface LivePatient {
  caseId: string;
  lat: number;
  lng: number;
  status: "intake" | "routed";
  recommendedHospitalId: string | null;
  selectedHospitalId: string | null;
  confirmedTransportMode: "ground" | "air" | null;
  physicianId: string | null;
  tbsaPercent: number | null;
  mechanism: string | null;
  additionalMechanisms: string[];
  ageYears: number | null;
  createdAt: string;
}

export interface LiveFacility {
  hospitalId: string;
  name: string;
  city: string | null;
  lat: number;
  lng: number;
  state: string | null;
  verifiedSource: string | null;
  bedsTotal: number | null;
  bedsBurn: number | null;
  bedsAvailable: number | null;
  occupancyPct: number | null;
  capacitySource: string | null;
  signalAt: string | null;
  abaVerified: boolean;
}

export interface LiveResponse {
  physicians: LivePhysician[];
  activePatients: LivePatient[];
  facilities: LiveFacility[];
}

export interface PastCase {
  caseId: string;
  status: "transferred" | "closed";
  createdAt: string;
  transferredAt: string | null;
  confirmedAt: string | null;
  tbsaPercent: number | null;
  mechanism: string | null;
  additionalMechanisms: string[];
  ageYears: number | null;
  tier: string | null;
  physicianName: string | null;
  selectedHospitalName: string | null;
  selectedHospitalId: string | null;
  confirmedTransportMode: "ground" | "air" | null;
}

export interface PastCaseDetail extends PastCase {
  patient: { lat: number; lng: number } | null;
  selectedHospital: { lat: number; lng: number; name: string } | null;
  recommendedHospitalName: string | null;
}
