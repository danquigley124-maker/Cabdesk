// Adds the Android Google Maps key at build time, so it is not committed.
// Set GOOGLE_MAPS_ANDROID_API_KEY (an Android-restricted key) for EAS builds.
// iOS uses Apple Maps and needs no key.
module.exports = ({ config }) => ({
  ...config,
  plugins: [
    ...(config.plugins ?? []),
    ["react-native-maps", { androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY }],
  ],
});
