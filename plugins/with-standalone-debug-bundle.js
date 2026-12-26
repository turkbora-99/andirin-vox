const { withAppBuildGradle } = require("@expo/config-plugins");

const PLUGIN_NAME = "with-standalone-debug-bundle";
const ACTIVE_EMPTY_VARIANTS = /^[ \t]*debuggableVariants[ \t]*=[ \t]*\[[ \t]*\][ \t]*(?:\/\/.*)?$/m;
const REACT_BLOCK_START = /^react[ \t]*\{[ \t]*$/m;

module.exports = function withStandaloneDebugBundle(config) {
  return withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== "groovy") {
      throw new Error(`${PLUGIN_NAME}: expected the generated app Gradle file to use Groovy.`);
    }

    const source = mod.modResults.contents;
    if (ACTIVE_EMPTY_VARIANTS.test(source)) return mod;

    if (!REACT_BLOCK_START.test(source)) {
      throw new Error(`${PLUGIN_NAME}: could not find the React Native Gradle react { } block.`);
    }

    mod.modResults.contents = source.replace(
      REACT_BLOCK_START,
      (opening) =>
        `${opening}\n    // Ship the JS bundle in test APKs; the installed app must not require Metro.\n    debuggableVariants = []`,
    );
    return mod;
  });
};
