/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/renderer/**/*.{js,ts,jsx,tsx}",
  ],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        cosmo: {
          950: 'rgb(var(--cosmo-950) / <alpha-value>)',
          900: 'rgb(var(--cosmo-900) / <alpha-value>)',
          850: 'rgb(var(--cosmo-850) / <alpha-value>)',
          800: 'rgb(var(--cosmo-800) / <alpha-value>)',
          750: 'rgb(var(--cosmo-750) / <alpha-value>)',
          700: 'rgb(var(--cosmo-700) / <alpha-value>)',
          600: 'rgb(var(--cosmo-600) / <alpha-value>)',
          500: 'rgb(var(--cosmo-500) / <alpha-value>)',
          400: 'rgb(var(--cosmo-400) / <alpha-value>)',
          cyan: 'rgb(var(--cosmo-cyan) / <alpha-value>)',
          purple: 'rgb(var(--cosmo-purple) / <alpha-value>)',
          accent: 'rgb(var(--cosmo-accent) / <alpha-value>)',
          emerald: '#10b981',
          rose: '#f43f5e',
          amber: '#f59e0b',
        }
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Fira Code', 'Cascadia Code', 'Consolas', 'monospace'],
        sans: ['Inter', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      boxShadow: {
        'glow-cyan': '0 0 20px -5px rgb(var(--cosmo-cyan) / 0.3)',
        'glow-purple': '0 0 20px -5px rgb(var(--cosmo-purple) / 0.3)',
        'glow-blue': '0 0 20px -5px rgb(var(--cosmo-accent) / 0.3)',
      }
    },
  },
  plugins: [],
}
