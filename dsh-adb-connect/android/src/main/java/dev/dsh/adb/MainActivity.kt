package dev.dsh.adb

import android.Manifest
import android.app.Activity
import android.app.PendingIntent
import android.app.StatusBarManager
import android.content.ActivityNotFoundException
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.drawable.Icon
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.TextView
import android.widget.Toast

internal object DiscoveryState {
    var running = false
    var message = R.string.app_ready
    var updateScreen: (() -> Unit)? = null
    var updateTile: (() -> Unit)? = null

    fun show(context: Context, text: Int, active: Boolean) {
        running = active
        message = text
        updateScreen?.invoke()
        // SystemUI can keep the tile bound after a click and skip a new listening callback.
        updateTile?.invoke() ?: TileService.requestListeningState(
            context, ComponentName(context, QuickTile::class.java)
        )
    }
}

private fun Activity.needsNetworkPermission() = Build.VERSION.SDK_INT >= 37 &&
    checkSelfPermission(Manifest.permission.ACCESS_LOCAL_NETWORK) != PackageManager.PERMISSION_GRANTED

private fun Activity.toggleDiscovery(openSettingsOnStart: Boolean) {
    val service = Intent(this, DiscoveryService::class.java)
    if (DiscoveryState.running) {
        stopService(service)
        return
    }
    startForegroundService(service)
    if (openSettingsOnStart) openWirelessDebugging()
}

// Settings routes the system tile's preferences intent to WirelessDebuggingFragment.
// Some OEM builds only handle the general developer options intent.
private fun Activity.openWirelessDebugging() {
    val settingsPackage = "com.android.settings"
    val wirelessTile = ComponentName(
        settingsPackage, "$settingsPackage.development.qstile.DevelopmentTiles\$WirelessDebugging"
    )
    val preferences = Intent(TileService.ACTION_QS_TILE_PREFERENCES)
        .setPackage(settingsPackage)
        .putExtra(Intent.EXTRA_COMPONENT_NAME, wirelessTile)
    for (intent in listOf(preferences, Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS))) {
        try {
            startActivity(intent)
            return
        } catch (_: ActivityNotFoundException) {
            continue
        } catch (_: SecurityException) {
            continue
        }
    }
    Toast.makeText(this, R.string.app_settings, Toast.LENGTH_LONG).show()
}

// Long-press opens Settings only. Keep it separate from the private start/stop activity.
class TilePreferencesActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        openWirelessDebugging()
        finish()
    }
}

class MainActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.main)
        findViewById<View>(android.R.id.content).setOnApplyWindowInsetsListener { view, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        findViewById<Button>(R.id.start).setOnClickListener {
            val permissions = mutableListOf<String>()
            if (Build.VERSION.SDK_INT >= 37 && needsNetworkPermission())
                permissions.add(Manifest.permission.ACCESS_LOCAL_NETWORK)
            if (Build.VERSION.SDK_INT >= 33 &&
                checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED &&
                !getPreferences(MODE_PRIVATE).getBoolean("asked", false)) {
                getPreferences(MODE_PRIVATE).edit().putBoolean("asked", true).apply()
                permissions.add(Manifest.permission.POST_NOTIFICATIONS)
            }
            if (DiscoveryState.running || permissions.isEmpty()) toggleDiscovery(openSettingsOnStart = true)
            else requestPermissions(permissions.toTypedArray(), 1)
        }
        val tile = findViewById<Button>(R.id.tile)
        if (Build.VERSION.SDK_INT >= 33) {
            tile.setOnClickListener {
                getSystemService(StatusBarManager::class.java).requestAddTileService(
                    ComponentName(this, QuickTile::class.java), getString(R.string.app_name),
                    Icon.createWithResource(this, R.drawable.ic_adb_idle), mainExecutor
                ) { result ->
                    if (result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ADDED ||
                        result == StatusBarManager.TILE_ADD_REQUEST_RESULT_TILE_ALREADY_ADDED) tile.visibility = View.GONE
                    else Toast.makeText(this, R.string.app_tile_help, Toast.LENGTH_LONG).show()
                }
            }
        } else tile.visibility = View.GONE
    }

    override fun onRequestPermissionsResult(code: Int, permissions: Array<out String>, results: IntArray) {
        super.onRequestPermissionsResult(code, permissions, results)
        if (code == 1 && !DiscoveryState.running) {
            if (needsNetworkPermission()) DiscoveryState.show(this, R.string.app_nsd, false)
            else toggleDiscovery(openSettingsOnStart = true)
        }
    }

    override fun onStart() {
        super.onStart()
        DiscoveryState.updateScreen = {
            findViewById<TextView>(R.id.status).setText(DiscoveryState.message)
            findViewById<Button>(R.id.start).setText(
                if (DiscoveryState.running) R.string.app_stop else R.string.app_start
            )
        }
        DiscoveryState.updateScreen?.invoke()
    }

    override fun onStop() {
        DiscoveryState.updateScreen = null
        super.onStop()
    }
}

class TileActivity : Activity() {
    override fun onResume() {
        super.onResume()
        if (!DiscoveryState.running && needsNetworkPermission()) startActivity(Intent(this, MainActivity::class.java))
        else toggleDiscovery(openSettingsOnStart = false)
        finish()
    }
}

class QuickTile : TileService() {
    override fun onStartListening() {
        super.onStartListening()
        DiscoveryState.updateTile = ::renderTile
        renderTile()
    }

    override fun onStopListening() {
        DiscoveryState.updateTile = null
        super.onStopListening()
    }

    private fun renderTile() {
        val running = DiscoveryState.running
        val status = getString(if (running) R.string.app_tile_running else R.string.app_tile_idle)
        qsTile?.apply {
            label = getString(R.string.app_name)
            state = if (running) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
            icon = Icon.createWithResource(this@QuickTile,
                if (running) R.drawable.ic_adb_running else R.drawable.ic_adb_idle)
            subtitle = status
            stateDescription = status
            contentDescription = label
            updateTile()
        }
    }

    // Android 11–13 have only the Intent overload.
    @android.annotation.SuppressLint("StartActivityAndCollapseDeprecated")
    @Suppress("DEPRECATION")
    override fun onClick() {
        unlockAndRun {
            val intent = Intent(this, TileActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (Build.VERSION.SDK_INT >= 34)
                startActivityAndCollapse(PendingIntent.getActivity(this, 0, intent, PendingIntent.FLAG_IMMUTABLE))
            else startActivityAndCollapse(intent)
        }
    }
}
