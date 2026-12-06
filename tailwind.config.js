/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        // Thai + English clean sans stack. Noto Sans Thai is loaded in index.html.
        sans: [
          'Inter',
          '"Noto Sans Thai"',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
      },
      colors: {
        // Tesla-ish accent
        accent: {
          DEFAULT: '#3b82f6',
          soft: '#60a5fa',
        },
      },
      minHeight: {
        touch: '48px',
      },
      minWidth: {
        touch: '48px',
      },
      backdropBlur: {
        xs: '2px',
      },
      boxShadow: {
        panel: '0 8px 32px rgba(0, 0, 0, 0.45)',
      },
      keyframes: {
        'pulse-ring': {
          '0%, 100%': { opacity: '0.6' },
          '50%': { opacity: '1' },
        },
      },
      animation: {
        'pulse-ring': 'pulse-ring 2s ease-in-out infinite',
      },
    },
  },
  plugins: [],
};
