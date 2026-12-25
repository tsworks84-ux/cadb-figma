import type { Config } from "tailwindcss";

// The accent comes from the partner's brand colour at runtime (a CSS variable
// set by the shell), so one build serves every partner.
const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: "#17232b", soft: "#3b4a54", muted: "#64737d" },
        line: "#dbe3e7",
        canvas: "#f4f7f8",
        // De-emphasis grey for context marks (Benchmark schools); 3:1 on white.
        context: "#8A969E",
        brand: {
          DEFAULT: "rgb(var(--brand) / <alpha-value>)",
          dark: "rgb(var(--brand-dark) / <alpha-value>)",
          soft: "rgb(var(--brand) / 0.1)",
        },
      },
      fontFamily: {
        sans: ["ui-sans-serif", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Helvetica Neue", "Arial", "sans-serif"],
      },
    },
  },
  plugins: [],
};

export default config;
