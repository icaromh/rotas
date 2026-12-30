const { withPodfileProperties } = require('expo/config-plugins');

/**
 * Enables ccache in Podfile.properties.json so C/C++/ObjC++ pods
 * (Skia, Reanimated, Screens, etc.) reuse compiled objects across git worktrees.
 */
module.exports = function withCcache(config) {
  return withPodfileProperties(config, (cfg) => {
    cfg.modResults['apple.ccacheEnabled'] = 'true';
    return cfg;
  });
};
