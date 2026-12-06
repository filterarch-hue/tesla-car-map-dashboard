import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.filterarch.carmap',
  appName: 'NaviDash',
  webDir: 'dist',
  // The app is landscape-only for an in-car head unit.
  android: {
    allowMixedContent: false,
  },
  plugins: {
    Geolocation: {},
  },
};

export default config;
