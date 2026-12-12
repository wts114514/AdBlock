/** @type {import('tailwindcss').Config} */
export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: {
          950: "#07090d",
          900: "#0b0e14",
          850: "#0f131b",
          800: "#141922",
          750: "#181f2a",
          700: "#1d2531",
          600: "#2a3442",
          500: "#3a4556"
        },
        accent: {
          DEFAULT: "#2ee6a8",
          soft: "#12b981",
          dim: "#0c8f65"
        },
        danger: "#f97066",
        warn: "#fdb022"
      },
      fontFamily: {
        sans: [
          "Inter",
          "ui-sans-serif",
          "system-ui",
          "-apple-system",
          "Segoe UI",
          "Roboto",
          "sans-serif"
        ],
        mono: ["JetBrains Mono", "ui-monospace", "SFMono-Regular", "Menlo", "monospace"]
      },
      boxShadow: {
        panel: "0 24px 60px -32px rgba(0,0,0,0.9), 0 1px 0 0 rgba(255,255,255,0.03) inset",
        glow: "0 0 0 1px rgba(46,230,168,0.25), 0 8px 40px -12px rgba(46,230,168,0.35)"
      },
      keyframes: {
        "fade-in": {
          from: { opacity: "0", transform: "translateY(6px)" },
          to: { opacity: "1", transform: "translateY(0)" }
        },
        "slide-in": {
          from: { opacity: "0", transform: "translateX(-8px)" },
          to: { opacity: "1", transform: "translateX(0)" }
        },
        "slide-in-right": {
          from: { opacity: "0", transform: "translateX(28px)" },
          to: { opacity: "1", transform: "translateX(0)" }
        },
        "pulse-soft": {
          "0%, 100%": { opacity: "1" },
          "50%": { opacity: "0.35" }
        },
        shimmer: {
          "100%": { transform: "translateX(100%)" }
        }
      },
      animation: {
        "fade-in": "fade-in 0.25s ease-out both",
        "slide-in": "slide-in 0.22s ease-out both",
        "slide-in-right": "slide-in-right 0.22s ease-out both",
        "pulse-soft": "pulse-soft 1.8s ease-in-out infinite"
      }
    }
  },
  plugins: []
};
