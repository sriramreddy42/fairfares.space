// Expo reads this at native build time. Keep the Android Maps key out of the
// committed app.json and inject it through EAS/local environment variables.
const appJson = require("./app.json");

const mapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY
  || process.env.EXPO_PUBLIC_GOOGLE_MAPS_ANDROID_API_KEY
  || "";

module.exports = {
  ...appJson.expo,
  android: {
    ...appJson.expo.android,
    config: {
      ...(appJson.expo.android?.config || {}),
      googleMaps: {
        ...(appJson.expo.android?.config?.googleMaps || {}),
        apiKey: mapsApiKey,
      },
    },
  },
};
