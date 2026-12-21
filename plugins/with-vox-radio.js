const { withMainActivity } = require("@expo/config-plugins");

const PLUGIN_NAME = "with-vox-radio-ptt-key";

module.exports = function withVoxRadioPttKey(config) {
  return withMainActivity(config, (mod) => {
    const source = mod.modResults.contents;
    if (source.includes("ANDIRIN_VOX_KEYCODE_PTT")) return mod;

    const classStart = /class\s+MainActivity[^\{]*\{/m;
    if (!classStart.test(source)) {
      throw new Error(`${PLUGIN_NAME}: MainActivity class declaration was not found; inspect the generated Android project template.`);
    }

    const hooks = `
  // ANDIRIN_VOX_KEYCODE_PTT: route supported external PTT keys to the foreground radio service.
  private fun dispatchAndirinVoxPtt(action: String) {
    try {
      val intent = android.content.Intent()
        .setClassName(packageName, "expo.modules.voxradio.ptt.PttForegroundService")
        .setAction(action)
      startService(intent)
    } catch (_: IllegalStateException) {
      // Android may reject a service start if the app is background-restricted; touch PTT remains available in-app.
    }
  }

  override fun onKeyDown(keyCode: Int, event: android.view.KeyEvent?): Boolean {
    if (keyCode == 290) {
      if ((event?.repeatCount ?: 0) == 0) dispatchAndirinVoxPtt("expo.modules.voxradio.PTT_DOWN")
      return true
    }
    return super.onKeyDown(keyCode, event)
  }

  override fun onKeyUp(keyCode: Int, event: android.view.KeyEvent?): Boolean {
    if (keyCode == 290) {
      dispatchAndirinVoxPtt("expo.modules.voxradio.PTT_UP")
      return true
    }
    return super.onKeyUp(keyCode, event)
  }
`;

    mod.modResults.contents = source.replace(classStart, (match) => `${match}${hooks}`);
    return mod;
  });
};
