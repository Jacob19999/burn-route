import type { Config } from "tailwindcss";

// Triaggent clinical command-interface design tokens.
// Named palettes map to *semantic* roles (ink, canvas, surface, emergency,
// go/warn/stop) so pages don't hardcode raw hex values. Legacy `burn`
// alias is preserved for components still in transition — it points at
// the same emergency ramp and can be removed once all usages migrate.
const config: Config = {
  content: [
    "./app/**/*.{ts,tsx}",
    "./components/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Background surfaces
        canvas: {
          DEFAULT: "#F4F6FA", // page background (soft light gray)
          50: "#F8FAFC",
          100: "#F1F4F9",
          200: "#E6EAF1",
        },
        surface: {
          DEFAULT: "#FFFFFF",
          muted: "#F8FAFC",
          raised: "#FFFFFF",
        },
        // Ink / text ramp — dark navy for clinical seriousness
        ink: {
          50: "#F1F5F9",
          100: "#E2E8F0",
          200: "#CBD5E1",
          300: "#94A3B8",
          400: "#64748B",
          500: "#475569",
          600: "#334155",
          700: "#1E293B",
          800: "#0F2031",
          900: "#0B1B2D",
        },
        // Emergency / primary action — reserved for urgent actions only
        emergency: {
          50: "#FFF4EC",
          100: "#FFE3CF",
          200: "#FDBB8A",
          500: "#F97316",
          600: "#EA580C",
          700: "#C2410C",
          800: "#9A3412",
        },
        // "Available / accepting" — green
        go: {
          50: "#ECFDF5",
          100: "#D1FAE5",
          500: "#10B981",
          600: "#059669",
          700: "#047857",
          800: "#065F46",
        },
        // "Uncertain / call to confirm" — amber
        warn: {
          50: "#FFFBEB",
          100: "#FEF3C7",
          500: "#F59E0B",
          600: "#D97706",
          700: "#B45309",
          800: "#92400E",
        },
        // "Unavailable / degraded / critical" — red
        stop: {
          50: "#FEF2F2",
          100: "#FEE2E2",
          500: "#EF4444",
          600: "#DC2626",
          700: "#B91C1C",
          800: "#991B1B",
        },
        // Blue/navy — navigation, map, system elements
        nav: {
          50: "#EFF6FF",
          100: "#DBEAFE",
          500: "#3B82F6",
          600: "#2563EB",
          700: "#1D4ED8",
          800: "#1E40AF",
          900: "#1E3A8A",
        },
        // Legacy alias — burn == emergency so existing pages keep working.
        burn: {
          50: "#FFF4EC",
          500: "#F97316",
          700: "#C2410C",
          900: "#7C2D12",
        },
      },
      fontFamily: {
        sans: ["var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"],
        display: ["var(--font-plex)", "var(--font-inter)", "ui-sans-serif", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
      borderRadius: {
        clinical: "18px",
        card: "20px",
        hero: "24px",
      },
      boxShadow: {
        card: "0 1px 2px rgba(15, 32, 49, 0.04), 0 8px 24px -12px rgba(15, 32, 49, 0.12)",
        "card-hover": "0 2px 4px rgba(15, 32, 49, 0.06), 0 16px 40px -16px rgba(15, 32, 49, 0.18)",
        inset: "inset 0 1px 0 rgba(255, 255, 255, 0.6)",
        emergency: "0 10px 30px -10px rgba(234, 88, 12, 0.55)",
      },
      letterSpacing: {
        eyebrow: "0.12em",
      },
      fontSize: {
        eyebrow: ["12px", { lineHeight: "1.2", letterSpacing: "0.12em" }],
      },
      keyframes: {
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.45" },
        },
      },
      animation: {
        "pulse-soft": "pulse-soft 2.4s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;
