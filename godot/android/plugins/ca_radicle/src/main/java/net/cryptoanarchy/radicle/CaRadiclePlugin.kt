package net.cryptoanarchy.radicle

// Godot 4 Android plugin: the phone's own Radicle node (user 2026-12-10: "me and my phone should be an active radicle
// node"), cryptoAnarchy's copy of chaosD6's RadicleNode plugin. radicle-node runs in-process from
// libca_radicle_node_ffi.so (godot/android/radicle-node/build.sh), System.loadLibrary'd, never exec()'d; the one
// program it runs is the bundled git (libgit.so, for `git upload-pack`; see installGit).
//
//   CaRadicle.start(alias, rids, identityPem: String) -> String    # NID (= the person's id), or "error: …"
//     rids: comma-separated RIDs, each seeded with scope `followed` (only the followed people's namespaces)
//   CaRadicle.stop()      -> Boolean
//   CaRadicle.isRunning() -> Boolean
//   CaRadicle.home()      -> String   # RAD_HOME; <home>/bridge.json is the cryptoAnarchy node's way in
//   CaRadicle.gitBin()    -> String   # <home>/bin: put first on the cryptoAnarchy node's PATH (git for local reads)
//
// start(): first-run key + config + seeding policy (RadicleNative.init, in this process), then CaRadicleService runs
// the node in the ":radicle" process so a Rust abort can't take Godot down. The node key is derived from identityPem
// (<CA_HOME>/identity.pem), so the NID is the id every event of this person is signed with.
//
// NOT TESTED on-device.

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.Process
import android.system.ErrnoException
import android.system.Os
import android.util.Log
import androidx.core.app.NotificationCompat
import org.godotengine.godot.Godot
import org.godotengine.godot.plugin.GodotPlugin
import org.godotengine.godot.plugin.UsedByGodot
import java.io.File

// The OCI seed (patient zero): followed so `followed`-scope fetches pull its refs, and the peer the first append
// fetches a repo from.
private const val OCI_SEED_NID = "z6MknLjCKCXpzUoAEJArdxnjz2EbFoR3usfMornTh1FHK2zT"

/** JNI surface of libca_radicle_node_ffi.so; every call returns "error: …" on failure. */
object RadicleNative {
    init { System.loadLibrary("ca_radicle_node_ffi") }
    /** [rid]: comma-separated RIDs, every one seeded; [follow]: comma-separated NIDs to follow. */
    @JvmStatic external fun init(home: String, alias: String, config: String, rid: String, follow: String, identity: String): String
    @JvmStatic external fun run(home: String): String
    @JvmStatic external fun stop(): String
}

internal fun radHome(ctx: Context): File = File(ctx.filesDir, ".radicle").apply { mkdirs() }

class CaRadiclePlugin(godot: Godot) : GodotPlugin(godot) {
    override fun getPluginName() = "CaRadicle"

    @UsedByGodot
    fun start(alias: String, rids: String, identityPem: String): String {
        val ctx = activity ?: return "error: no activity"
        val home = radHome(ctx)
        val tpl = ctx.assets.open("radicle/config.template.json").bufferedReader().use { it.readText() }
        val nid = RadicleNative.init(home.absolutePath, alias, tpl.replace("{{ALIAS}}", alias), rids, OCI_SEED_NID, identityPem)
        if (nid.startsWith("error:")) return nid
        installGit(ctx, home)
        val intent = Intent(ctx, CaRadicleService::class.java).putExtra("radHome", home.absolutePath)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(intent) else ctx.startService(intent)
        return nid
    }

    @UsedByGodot
    fun home(): String = activity?.let { radHome(it).absolutePath } ?: ""

    @UsedByGodot
    fun gitBin(): String = activity?.let { File(radHome(it), "bin").absolutePath } ?: ""

    @UsedByGodot
    fun stop(): Boolean {
        val ctx = activity ?: return false
        return ctx.stopService(Intent(ctx, CaRadicleService::class.java))
    }

    // The node lives in another process, so ask the filesystem: the runtime binds the control socket while running
    // and removes it on clean exit.
    @UsedByGodot
    fun isRunning(): Boolean {
        val ctx = activity ?: return false
        return File(radHome(ctx), "node/control.sock").exists()
    }
}

/**
 * radicle-node serves peers' fetches by spawning `git upload-pack`, resolved on PATH; the cryptoAnarchy node reads
 * the replicated piece with the same git. git ships as libgit.so (godot/android/radicle-node/build_git.sh) in
 * nativeLibraryDir, the one place an app may exec from; <RAD_HOME>/bin/git -> it (re-made each start:
 * nativeLibraryDir changes on update), and that dir goes first on this process's PATH (libc environ, which Rust
 * reads; the cryptoAnarchy node gets it from gitBin()).
 */
internal fun installGit(ctx: Context, home: File) {
    val target = File(ctx.applicationInfo.nativeLibraryDir, "libgit.so")
    if (!target.exists()) {
        Log.w("CaRadicle", "no $target (native libs not extracted?): peers cannot fetch from this node")
        return
    }
    val bin = File(home, "bin").apply { mkdirs() }
    val link = File(bin, "git")
    try {
        link.delete()
        Os.symlink(target.absolutePath, link.absolutePath)
        val path = Os.getenv("PATH") ?: "/system/bin"
        if (!path.split(':').contains(bin.absolutePath)) Os.setenv("PATH", "${bin.absolutePath}:$path", true)
    } catch (e: ErrnoException) {
        Log.e("CaRadicle", "git setup failed: $e")
    }
}

/** Runs in android:process=":radicle" (see AndroidManifest.xml). */
class CaRadicleService : Service() {
    companion object {
        const val CHANNEL_ID = "ca_radicle_node"
        const val NOTIFICATION_ID = 7461
    }

    private var node: Thread? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val home = intent?.getStringExtra("radHome") ?: return START_NOT_STICKY

        createChannel()
        val notif = NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("cryptoAnarchy — Radicle node")
            .setContentText("Keeping your piece of the HashGraph in sync")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notif)
        }

        // The runtime is single-shot per process; a second start intent while it runs is a no-op.
        if (node?.isAlive == true) return START_NOT_STICKY
        installGit(this, File(home))
        node = Thread({
            val result = RadicleNative.run(home)
            if (result.isNotEmpty()) Log.e("CaRadicle", "node exited: $result")
            stopSelf()
        }, "ca-radicle-node").apply { start() }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        RadicleNative.stop()
        node?.join(10_000)
        super.onDestroy()
        // Fresh process for the next start(): never re-enter the runtime.
        Process.killProcess(Process.myPid())
    }

    private fun createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val mgr = getSystemService(NOTIFICATION_SERVICE) as NotificationManager
        if (mgr.getNotificationChannel(CHANNEL_ID) != null) return
        mgr.createNotificationChannel(NotificationChannel(
            CHANNEL_ID, "Radicle node", NotificationManager.IMPORTANCE_LOW
        ).apply { description = "Runs while your piece of the HashGraph syncs over Radicle." })
    }
}
