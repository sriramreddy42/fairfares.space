const appJson = require('./app.json');

/**
 * Keep native-target generation enabled for EAS and prebuilds, but avoid
 * re-running it every time Metro starts. The target already exists in ios/;
 * this prevents the apple-targets plugin from blocking the local dev server.
 */
module.exports = () => {
  const config = appJson.expo;
  const isLocalMetro = process.env.EXPO_NO_APPLE_TARGETS === '1';

  return {
    ...config,
    plugins: isLocalMetro
      ? config.plugins.filter((plugin) => plugin !== '@bacons/apple-targets')
      : config.plugins,
  };
};
