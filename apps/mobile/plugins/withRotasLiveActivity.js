const { withInfoPlist } = require('@expo/config-plugins');

/**
 * Expo Config Plugin enabling iOS Live Activities (ActivityKit) & background
 * location/audio capabilities during `expo prebuild` / EAS Build.
 */
module.exports = function withRotasLiveActivity(config) {
  return withInfoPlist(config, (mod) => {
    mod.modResults.NSSupportsLiveActivities = true;
    const bgModes = new Set(mod.modResults.UIBackgroundModes || []);
    bgModes.add('location');
    bgModes.add('audio');
    mod.modResults.UIBackgroundModes = Array.from(bgModes);
    return mod;
  });
};
