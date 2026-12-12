package com.softmato.hostelhub.bankapps

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Opens a banking app on a Fonepay payment link, exactly as the bank wrote it.
 *
 * React Native's `Linking.openURL` runs every link through `normalizeScheme()`,
 * which lowercases it: `EVBLNPKA://payment` becomes `evblnpka://payment`, and
 * Android matches intent-filter schemes case-sensitively, so the bank app never
 * answers. This builds the same `ACTION_VIEW` intent from the untouched link and
 * pins it to the bank's own package — the doc's own
 * `Intent(ACTION_VIEW, Uri.parse(link)).setPackage(packageName)` — so no other
 * app can answer for the bank.
 */
class HostelHubBankAppsModule : Module() {
  private val packagePattern = Regex("^[A-Za-z]\\w*(\\.[A-Za-z]\\w*)+$")
  private val blockedSchemes = setOf("http", "https", "file", "content", "intent", "javascript", "data")

  override fun definition() = ModuleDefinition {
    Name("HostelHubBankApps")

    /** True when the bank's app opened; false when it is not installed or the link is not a bank link. */
    AsyncFunction("open") { link: String, packageName: String ->
      open(link, packageName)
    }
  }

  private fun open(link: String, packageName: String): Boolean {
    val activity = appContext.currentActivity ?: return false
    if (!packagePattern.matches(packageName)) return false
    val uri = Uri.parse(link)
    val scheme = uri.scheme ?: return false
    if (blockedSchemes.contains(scheme.lowercase())) return false

    val intent = Intent(Intent.ACTION_VIEW, uri)
      .setPackage(packageName)
      .addCategory(Intent.CATEGORY_BROWSABLE)

    return try {
      activity.startActivity(intent)
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false
    }
  }
}
