/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      colors: {
        obsidian: {
          950: '#070709',
          900: '#0D0D10',
          850: '#121216',
          800: '#17171C',
          750: '#1D1D23',
          700: '#26262E',
        },
        vermilion: {
          500: '#EE4216',
          600: '#D9350E',
          400: '#FF5A2E',
        },
        signal: {
          mint: '#4ADE80',
          amber: '#FACC15',
          gold: '#F5C518',
          coral: '#FB7185',
          sky: '#38BDF8',
        },
      },
      borderRadius: {
        '2xl': '1.25rem',
        '3xl': '1.5rem',
      },
    },
  },
  plugins: [],
};
