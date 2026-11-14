package dev.gal1ce.display

import android.app.Activity
import android.os.Build
import android.view.Display
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/*
 * The screen's own pace, asked for.
 *
 * Android leaves a window at whatever rate the system picks unless the app
 * says otherwise, and some phones pick low: HyperOS's smart refresh holds an
 * app it does not know to 60 Hz on a 120 Hz panel, and every scroll and
 * every spring in the page then moves at half the rate the phone can show.
 * So the window asks for the fastest mode the panel has at its current
 * resolution, each time it comes to the front.
 */
class DisplayModule : Module() {
  private fun display_of(activity: Activity): Display? =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) activity.display else @Suppress("DEPRECATION") activity.windowManager.defaultDisplay

  private fun fastest() {
    val activity = appContext.currentActivity ?: return
    activity.runOnUiThread {
      val display = display_of(activity) ?: return@runOnUiThread
      val now = display.mode
      val best = display.supportedModes
        .filter { it.physicalWidth == now.physicalWidth && it.physicalHeight == now.physicalHeight }
        .maxByOrNull { it.refreshRate } ?: return@runOnUiThread

      val window = activity.window
      val attributes = window.attributes
      if (attributes.preferredDisplayModeId == best.modeId) return@runOnUiThread
      attributes.preferredDisplayModeId = best.modeId
      attributes.preferredRefreshRate = best.refreshRate
      window.attributes = attributes
    }
  }

  override fun definition() = ModuleDefinition {
    Name("YugenDisplay")

    OnCreate { fastest() }
    OnActivityEntersForeground { fastest() }

    // the page can ask again (on its first frame, when the activity is surely up)
    // and learn the rate the panel is running at now and the fastest it has
    Function("fastest") {
      fastest()
      val activity = appContext.currentActivity ?: return@Function listOf(0f, 0f)
      val display = display_of(activity) ?: return@Function listOf(0f, 0f)
      listOf(display.refreshRate, display.supportedModes.maxOf { it.refreshRate })
    }
  }
}
