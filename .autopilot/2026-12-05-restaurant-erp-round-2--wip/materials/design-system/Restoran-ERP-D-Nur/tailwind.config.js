/** Restoran ERP — D · Nur dizayn sistemasi uchun Tailwind sozlamasi.
 *  Ishlatish: bu faylni loyiha ildiziga qo‘ying (yoki theme.extend qismini o‘zingiznikiga ko‘chiring). */

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{html,js,jsx,ts,tsx,vue}"],
  theme: {
    extend: {
      colors: {
        night: "#0A120D",
        panel: { DEFAULT: "#0F1A13", pill: "#1B2820", "bar-off": "#24392B" },
        "on-dark": { DEFAULT: "#FFFFFF", soft: "#C9D6CD", muted: "#A9BBAF", label: "#8FA597" },
        surface: "#F3F5F2",
        ink: { DEFAULT: "#0E1511", muted: "#5D6B63" },
        line: { DEFAULT: "#D6DDD8", divider: "#E3E8E4", grid: "#EEF1EE" },
        green: { DEFAULT: "#3FAE55", "on-dark": "#7EDC8E", text: "#23803A" },
        mint: { DEFAULT: "#DCEBD9", text: "#1F6B33" },
        peach: { DEFAULT: "#F7EBDC", text: "#8A5A22" },
        "grey-tag": { DEFAULT: "#E9EDEA", text: "#46534C" },
        red: { DEFAULT: "#D9473F", text: "#C2362F" },
        bar: { forecast: "#D6DCD7", off: "#E6E9E6" }
      },
      fontFamily: {
        sans: ["Plus Jakarta Sans", "-apple-system", "Segoe UI", "Roboto", "sans-serif"]
      },
      fontSize: {
        display: ["56px", { lineHeight: "1.05", letterSpacing: "-0.03em", fontWeight: "300" }],
        kpi: ["32px", { lineHeight: "1.1", letterSpacing: "-0.02em", fontWeight: "500" }],
        h1: ["32px", { lineHeight: "1.1", letterSpacing: "-0.02em", fontWeight: "600" }],
        h2: ["20px", { lineHeight: "1.25", letterSpacing: "-0.01em", fontWeight: "500" }],
        body: ["15px", { lineHeight: "1.45", fontWeight: "500" }],
        small: ["13px", { lineHeight: "1.4" }],
        label: ["12px", { lineHeight: "1.2", letterSpacing: "0.08em", fontWeight: "600" }]
      },
      borderRadius: {
        panel: "28px",
        card: "24px",
        control: "14px",
        pill: "10px",
        tag: "8px",
        bar: "4px"
      },
      spacing: {
        control: "46px",
        "nav-item": "50px",
        "icon-chip": "34px",
        sidebar: "248px"
      },
      boxShadow: {
        soft: "0 1px 3px rgba(14, 21, 17, 0.08)",
        progress: "0 0 14px rgba(84, 210, 112, 0.55)"
      }
    }
  },
  plugins: []
};
