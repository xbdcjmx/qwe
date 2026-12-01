import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: "class",
  content: [
    "./src/app/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/components/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/features/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/lib/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/providers/**/*.{js,ts,jsx,tsx,mdx}",
    "./src/queries/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        canvas: "rgb(var(--sp-canvas) / <alpha-value>)",
        paper: "rgb(var(--sp-canvas) / <alpha-value>)",
        surface: {
          DEFAULT: "rgb(var(--sp-surface) / <alpha-value>)",
          muted: "rgb(var(--sp-surface-muted) / <alpha-value>)",
          raised: "rgb(var(--sp-surface-raised) / <alpha-value>)",
        },
        fg: {
          DEFAULT: "rgb(var(--sp-text) / <alpha-value>)",
          muted: "rgb(var(--sp-text-muted) / <alpha-value>)",
          subtle: "rgb(var(--sp-text-subtle) / <alpha-value>)",
        },
        stroke: {
          DEFAULT: "rgb(var(--sp-border) / <alpha-value>)",
          strong: "rgb(var(--sp-border-strong) / <alpha-value>)",
        },
        focus: "rgb(var(--sp-focus-ring) / <alpha-value>)",
        primary: {
          DEFAULT: "rgb(var(--sp-primary) / <alpha-value>)",
          hover: "rgb(var(--sp-primary-hover) / <alpha-value>)",
          on: "rgb(var(--sp-on-primary) / <alpha-value>)",
        },
        danger: {
          DEFAULT: "rgb(var(--sp-danger-fg) / <alpha-value>)",
          soft: "rgb(var(--sp-danger-bg) / <alpha-value>)",
          border: "rgb(var(--sp-danger-border) / <alpha-value>)",
        },
        warning: {
          DEFAULT: "rgb(var(--sp-warning-fg) / <alpha-value>)",
          soft: "rgb(var(--sp-warning-bg) / <alpha-value>)",
          border: "rgb(var(--sp-warning-border) / <alpha-value>)",
        },
        success: {
          DEFAULT: "rgb(var(--sp-success-fg) / <alpha-value>)",
          soft: "rgb(var(--sp-success-bg) / <alpha-value>)",
          border: "rgb(var(--sp-success-border) / <alpha-value>)",
        },
        info: {
          DEFAULT: "rgb(var(--sp-info-fg) / <alpha-value>)",
          soft: "rgb(var(--sp-info-bg) / <alpha-value>)",
          border: "rgb(var(--sp-info-border) / <alpha-value>)",
        },
        solid: {
          danger: "rgb(var(--sp-solid-danger) / <alpha-value>)",
          success: "rgb(var(--sp-solid-success) / <alpha-value>)",
          info: "rgb(var(--sp-solid-info) / <alpha-value>)",
          neutral: "rgb(var(--sp-solid-neutral) / <alpha-value>)",
          on: "rgb(var(--sp-on-solid) / <alpha-value>)",
        },
        ink: {
          50: "rgb(var(--ink-50) / <alpha-value>)",
          100: "rgb(var(--ink-100) / <alpha-value>)",
          200: "rgb(var(--ink-200) / <alpha-value>)",
          300: "rgb(var(--ink-300) / <alpha-value>)",
          400: "rgb(var(--ink-400) / <alpha-value>)",
          500: "rgb(var(--ink-500) / <alpha-value>)",
          600: "rgb(var(--ink-600) / <alpha-value>)",
          700: "rgb(var(--ink-700) / <alpha-value>)",
          800: "rgb(var(--ink-800) / <alpha-value>)",
          900: "rgb(var(--ink-900) / <alpha-value>)",
        },
        indigo: {
          DEFAULT: "rgb(var(--indigo) / <alpha-value>)",
          dark: "rgb(var(--indigo-dark) / <alpha-value>)",
          soft: "rgb(var(--indigo-soft) / <alpha-value>)",
        },
        ember: {
          DEFAULT: "rgb(var(--ember) / <alpha-value>)",
          soft: "rgb(var(--ember-soft) / <alpha-value>)",
        },
        sage: {
          DEFAULT: "rgb(var(--sage) / <alpha-value>)",
          soft: "rgb(var(--sage-soft) / <alpha-value>)",
        },
      },
      fontFamily: {
        sans: ["var(--sp-font-system)", "system-ui", "-apple-system", "BlinkMacSystemFont", "Roboto", "sans-serif"],
        serif: ["var(--sp-font-system)", "system-ui", "-apple-system", "sans-serif"],
        mono: ["var(--sp-font-mono)", "ui-monospace", "monospace"],
      },
      opacity: {
        6: "0.06",
        8: "0.08",
        12: "0.12",
        14: "0.14",
        18: "0.18",
      },
      boxShadow: {
        xs: "0 1px 2px 0 rgba(15, 23, 42, 0.05)",
        card: "0 1px 3px 0 rgba(0, 0, 0, 0.04), 0 1px 2px -1px rgba(0, 0, 0, 0.03)",
        lift: "0 4px 12px -2px rgba(0, 0, 0, 0.06), 0 2px 6px -1px rgba(0, 0, 0, 0.04)",
      },
      borderRadius: {
        xl2: "1.25rem",
      },
      keyframes: {
        "pulse-soft": {
          "0%, 100%": { opacity: "0.35" },
          "50%": { opacity: "1" },
        },
        "rise-in": {
          from: { opacity: "0", transform: "translateY(10px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "pulse-soft": "pulse-soft 2.4s ease-in-out infinite",
        "rise-in": "rise-in 0.5s ease-out both",
      },
    },
  },
  plugins: [],
};

export default config;