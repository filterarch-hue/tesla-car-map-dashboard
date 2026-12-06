import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8')) as { version: string };

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Baked-in app version for the OTA checker's web fallback (native uses the
  // Android versionName via @capacitor/app).
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    host: true, // expose on LAN so you can open it on the car head-unit
    port: 5173,
  },
});
