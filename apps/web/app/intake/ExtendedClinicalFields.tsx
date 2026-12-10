"use client";

import type {
  BurnDepth,
  BurnRegion,
  ElectricalVoltage,
  InhalationSign,
  TransferOriginType,
} from "@triaggent/shared";
import { Badge, SectionLabel } from "../components/ui";
import { DEMO_PRESETS, type DemoPreset } from "./demoPresets";

const DEPTH_OPTIONS: Array<{ value: BurnDepth; label: string }> = [
  { value: "unknown", label: "Depth unspecified" },
  { value: "superficial", label: "Superficial (1st°)" },
  { value: "partial_superficial", label: "Superficial partial (2nd°)" },
  { value: "partial_deep", label: "Deep partial (2nd°)" },
  { value: "full_thickness", label: "Full-thickness (3rd°)" },
  { value: "mixed", label: "Mixed depth" },
];

const REGION_OPTIONS: Array<{ value: BurnRegion; label: string }> = [
  { value: "face", label: "Face" },
  { value: "hands", label: "Hands" },
  { value: "feet", label: "Feet" },
  { value: "genitalia", label: "Genitalia" },
  { value: "perineum", label: "Perineum" },
  { value: "major_joints", label: "Major joints" },
  { value: "circumferential", label: "Circumferential" },
];

const VOLTAGE_OPTIONS: Array<{ value: ElectricalVoltage; label: string }> = [
  { value: "none", label: "Not electrical" },
  { value: "low", label: "Low (<1000V)" },
  { value: "high", label: "High (>=1000V)" },
  { value: "lightning", label: "Lightning" },
  { value: "unknown", label: "Voltage unknown" },
];

const INHALATION_SIGN_OPTIONS: Array<{ value: InhalationSign; label: string }> = [
  { value: "facial_flash", label: "Facial flash" },
  { value: "singed_hairs", label: "Singed nasal hairs" },
  { value: "smoke_exposure", label: "Closed-space smoke" },
  { value: "carbonaceous_sputum", label: "Carbonaceous sputum" },
  { value: "hoarseness", label: "Hoarseness" },
  { value: "stridor", label: "Stridor" },
];

export function DemoPresetStrip({
  activePresetId,
  onSelect,
}: {
  activePresetId: string | null;
  onSelect: (preset: DemoPreset) => void;
}) {
  return (
    <div className="mb-5 rounded-card border border-ink-100 bg-white p-4 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <SectionLabel tone="accent">Quick clinical scenarios (Minnesota network)</SectionLabel>
          <p className="mt-0.5 text-[12px] text-ink-500">
            Load a pre-built case to test ABA staging, hydrofluoric decontamination, trauma-first routing, or fail-closed weight abstention.
          </p>
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {DEMO_PRESETS.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelect(preset)}
              title={preset.description}
              className={`group flex flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
                active
                  ? "border-emergency-400 bg-emergency-50 text-ink-900 shadow-sm"
                  : "border-ink-100 bg-canvas-50 text-ink-700 hover:border-emergency-200 hover:bg-white"
              }`}
            >
              <span className="text-[12px] font-semibold leading-tight">{preset.label}</span>
              <span className="mt-0.5 text-[10px] font-medium text-ink-400 group-hover:text-ink-600">
                {preset.badge}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ExtendedClinicalFields(props: {
  weightKg: string;
  onWeightKgChange: (v: string) => void;
  burnDepth: BurnDepth;
  onBurnDepthChange: (v: BurnDepth) => void;
  burnRegions: BurnRegion[];
  onToggleRegion: (v: BurnRegion) => void;
  electricalVoltage: ElectricalVoltage;
  onElectricalVoltageChange: (v: ElectricalVoltage) => void;
  inhalationSigns: InhalationSign[];
  onToggleInhalationSign: (v: InhalationSign) => void;
  poorlyControlledPain: boolean;
  onPoorlyControlledPainChange: (v: boolean) => void;
  concomitantTrauma: boolean;
  onConcomitantTraumaChange: (v: boolean) => void;
  traumaDominant: boolean;
  onTraumaDominantChange: (v: boolean) => void;
  transferOriginType: TransferOriginType;
  onTransferOriginTypeChange: (v: TransferOriginType) => void;
  chemicalAgent: string;
  onChemicalAgentChange: (v: string) => void;
  notes: string;
  onNotesChange: (v: string) => void;
  showElectrical: boolean;
  showChemical: boolean;
}) {
  return (
    <section className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <SectionLabel>Stabilization, depth &amp; staging details</SectionLabel>
          <Badge tone="neutral" size="sm">ABA &amp; AST Math</Badge>
        </div>
        <span className="text-[11px] text-ink-400">
          Weight is never assumed — leave blank to inspect fail-closed math abstention
        </span>
      </div>

      {/* Row 1: Weight kg, Depth, Origin */}
      <div className="grid gap-3 md:grid-cols-3">
        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <label className="text-[13px] font-semibold text-ink-700">Weight</label>
            <span className="text-[11px] text-ink-400">kg (for fluids)</span>
          </div>
          <input
            type="number"
            min={1}
            max={350}
            step="any"
            inputMode="decimal"
            value={props.weightKg}
            onChange={(e) => props.onWeightKgChange(e.target.value)}
            placeholder="e.g. 82 (blank if unknown)"
            className="input"
          />
        </div>

        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <label className="text-[13px] font-semibold text-ink-700">Burn depth</label>
            <span className="text-[11px] text-ink-400">B01–B04</span>
          </div>
          <select
            value={props.burnDepth}
            onChange={(e) => props.onBurnDepthChange(e.target.value as BurnDepth)}
            className="input"
          >
            {DEPTH_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <div className="mb-1 flex items-baseline justify-between">
            <label className="text-[13px] font-semibold text-ink-700">Origin</label>
            <span className="text-[11px] text-ink-400">transfer context</span>
          </div>
          <select
            value={props.transferOriginType}
            onChange={(e) => props.onTransferOriginTypeChange(e.target.value as TransferOriginType)}
            className="input"
          >
            <option value="scene">Prehospital scene / EMS</option>
            <option value="local_facility">Local ED / stabilization hospital</option>
            <option value="trauma_center">Trauma center</option>
          </select>
        </div>
      </div>

      {/* High-risk anatomic regions */}
      <div>
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[13px] font-semibold text-ink-700">
            Special anatomic sites (ABA B05)
          </span>
          <span className="text-[11px] text-ink-400">any checked triggers referral evaluation</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {REGION_OPTIONS.map((reg) => {
            const active = props.burnRegions.includes(reg.value);
            return (
              <button
                key={reg.value}
                type="button"
                onClick={() => props.onToggleRegion(reg.value)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                  active
                    ? "border-emergency-400 bg-emergency-50 text-emergency-800"
                    : "border-ink-100 bg-white text-ink-600 hover:border-ink-200 hover:bg-canvas-50"
                }`}
              >
                {reg.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Airway / Inhalation exam signs */}
      <div>
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[13px] font-semibold text-ink-700">
            Airway / inhalation observations
          </span>
          <span className="text-[11px] text-ink-400">B06 severe vs B07 exposure</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {INHALATION_SIGN_OPTIONS.map((sign) => {
            const active = props.inhalationSigns.includes(sign.value);
            return (
              <button
                key={sign.value}
                type="button"
                onClick={() => props.onToggleInhalationSign(sign.value)}
                className={`rounded-full border px-3 py-1.5 text-[12px] font-medium transition ${
                  active
                    ? "border-warn-400 bg-warn-50 text-warn-800"
                    : "border-ink-100 bg-white text-ink-600 hover:border-ink-200 hover:bg-canvas-50"
                }`}
              >
                {sign.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Conditional electrical voltage & chemical agent */}
      {(props.showElectrical || props.showChemical) && (
        <div className="grid gap-3 md:grid-cols-2">
          {props.showElectrical && (
            <div>
              <div className="mb-1 flex items-baseline justify-between">
                <label className="text-[13px] font-semibold text-ink-700">Electrical voltage (B09/B10)</label>
                <span className="text-[11px] text-ink-400">&lt;1000V vs &gt;=1000V</span>
              </div>
              <select
                value={props.electricalVoltage}
                onChange={(e) => props.onElectricalVoltageChange(e.target.value as ElectricalVoltage)}
                className="input"
              >
                {VOLTAGE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {props.showChemical && (
            <div>
              <div className="mb-1 flex items-baseline justify-between">
                <label className="text-[13px] font-semibold text-ink-700">Chemical agent (if known)</label>
                <span className="text-[11px] text-ink-400">CHEMM decon RAG</span>
              </div>
              <input
                type="text"
                value={props.chemicalAgent}
                onChange={(e) => props.onChemicalAgentChange(e.target.value)}
                placeholder="e.g. Hydrofluoric acid, dry lime, alkali"
                className="input"
              />
            </div>
          )}
        </div>
      )}

      {/* Trauma & Pain flags */}
      <div className="grid gap-2 md:grid-cols-3">
        <label
          className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-clinical border px-3 py-2 text-[13px] transition ${
            props.concomitantTrauma
              ? "border-emergency-300 bg-emergency-50 text-ink-900"
              : "border-ink-100 bg-white text-ink-700 hover:bg-canvas-50"
          }`}
        >
          <input
            type="checkbox"
            checked={props.concomitantTrauma}
            onChange={(e) => {
              props.onConcomitantTraumaChange(e.target.checked);
              if (!e.target.checked) props.onTraumaDominantChange(false);
            }}
            className="h-4 w-4 accent-emergency-600"
          />
          <span className="font-medium">Concomitant trauma</span>
        </label>

        <label
          className={`flex min-h-[44px] items-center gap-2.5 rounded-clinical border px-3 py-2 text-[13px] transition ${
            !props.concomitantTrauma
              ? "cursor-not-allowed border-ink-100 bg-canvas-100 text-ink-400 opacity-60"
              : props.traumaDominant
                ? "cursor-pointer border-stop-300 bg-stop-50 text-stop-800"
                : "cursor-pointer border-ink-100 bg-white text-ink-700 hover:bg-canvas-50"
          }`}
        >
          <input
            type="checkbox"
            disabled={!props.concomitantTrauma}
            checked={props.traumaDominant}
            onChange={(e) => props.onTraumaDominantChange(e.target.checked)}
            className="h-4 w-4 accent-stop-600"
          />
          <span className="font-medium">Trauma is greater immediate threat (B15)</span>
        </label>

        <label
          className={`flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-clinical border px-3 py-2 text-[13px] transition ${
            props.poorlyControlledPain
              ? "border-warn-300 bg-warn-50 text-ink-900"
              : "border-ink-100 bg-white text-ink-700 hover:bg-canvas-50"
          }`}
        >
          <input
            type="checkbox"
            checked={props.poorlyControlledPain}
            onChange={(e) => props.onPoorlyControlledPainChange(e.target.checked)}
            className="h-4 w-4 accent-warn-600"
          />
          <span className="font-medium">Poorly controlled pain (B12)</span>
        </label>
      </div>

      {/* Scene / ED Clinical Notes */}
      <div>
        <div className="mb-1 flex items-baseline justify-between">
          <label className="text-[13px] font-semibold text-ink-700">Scene / ED clinical notes</label>
          <span className="text-[11px] text-ink-400">feeds Agentic RAG planner</span>
        </div>
        <textarea
          rows={2}
          value={props.notes}
          onChange={(e) => props.onNotesChange(e.target.value)}
          placeholder="e.g. Closed-space smoke, ring on swollen fingers, dry chemical brushed off..."
          className="input min-h-[64px] py-2"
        />
      </div>
    </section>
  );
}
