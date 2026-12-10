#!/usr/bin/env python3
"""Install the stock Godot Android build template into godot/android/build and add cryptoAnarchy's plugins (CaNode, CaWebView, CaRadicle)
(the same steps as chaosD6's _tools/port_android_template.py, without its deep link and Firebase parts):
  - AndroidManifest.xml: the v2 plugin <meta-data> (the headless export skips .gdap injection)
  - build.gradle: force-include the plugin AARs + a resources/ srcDir
  - gradle.properties: plugins_local_binaries
  - resources/META-INF/services/org.godotengine.godot.plugin.GodotPlugin

Usage: python3 tools/android/port-template.py 4.5.2.stable
"""
import os
import shutil
import sys
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
BUILD = os.path.join(ROOT, "godot/android/build")

# (singleton name, plugin class, plugin dir / AAR name)
PLUGINS = [
    ("CaNode", "net.cryptoanarchy.node.CaNodePlugin", "ca_node"),
    ("CaWebView", "net.cryptoanarchy.webview.CaWebViewPlugin", "ca_webview"),
    ("CaRadicle", "net.cryptoanarchy.radicle.CaRadiclePlugin", "ca_radicle"),
]


def sub_once(text, anchor, replacement, what):
    if anchor not in text:
        sys.exit(f"[port] anchor for {what} not found — template layout changed, port by hand")
    return text.replace(anchor, replacement, 1)


def edit(path, fn):
    with open(path) as f:
        text = f.read()
    with open(path, "w") as f:
        f.write(fn(text))


def manifest(text):
    meta = "".join(
        f'        <meta-data\n'
        f'            android:name="org.godotengine.plugin.v2.{name}"\n'
        f'            android:value="{cls}" />\n'
        for name, cls, _ in PLUGINS
    )
    return sub_once(text, "        <activity\n            android:name=\".GodotApp\"",
        "        <!-- cryptoAnarchy: Godot v2 plugin registration (the headless CLI export skips the .gdap injection,\n"
        "             so without these Engine.has_singleton() stays false). -->\n"
        + meta + "\n"
        "        <activity\n            android:name=\".GodotApp\"", "plugin meta-data")


def build_gradle(text):
    includes = "".join(
        f'\n    File ca_{d}_aar = file("$rootDir/../plugins/{d}/{d}.aar")\n'
        f'    if (ca_{d}_aar.exists()) {{\n'
        f'        implementation files(ca_{d}_aar.absolutePath)\n'
        f'    }} else {{\n'
        f'        logger.warn("[cryptoAnarchy] {d}.aar not found — building without the {name} plugin (tools/android/build-apk.sh builds it)")\n'
        f'    }}\n'
        for name, _, d in PLUGINS
    )
    anchor = ("    if (pluginsBinaries != null && pluginsBinaries.size() > 0) {\n"
              "        implementation files(pluginsBinaries)\n"
              "    }\n")
    text = sub_once(text, anchor, anchor +
        "\n    // cryptoAnarchy: the headless CLI export does not discover the .gdap files, so the plugin AARs\n"
        "    // are plain file dependencies.\n" + includes, "AAR force-include")
    return sub_once(text, "            assets.srcDirs = ['assets']\n",
        "            assets.srcDirs = ['assets']\n"
        "            // cryptoAnarchy: v2 plugin discovery uses ServiceLoader on META-INF/services.\n"
        "            resources.srcDirs = ['resources']\n", "resources srcDir")


def gradle_properties(text):
    aars = ",".join(f"../plugins/{d}/{d}.aar" for _, _, d in PLUGINS)
    return sub_once(text, "android.useAndroidX=true\n",
        "android.useAndroidX=true\n\n"
        "# cryptoAnarchy: local plugin AARs (relative to godot/android/build/).\n"
        f"plugins_local_binaries={aars}\n", "plugins_local_binaries")


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    version = sys.argv[1]
    src_zip = os.path.expanduser(f"~/.local/share/godot/export_templates/{version}/android_source.zip")
    if not os.path.isfile(src_zip):
        sys.exit(f"[port] {src_zip} missing — install the {version} export templates first")
    shutil.rmtree(BUILD, ignore_errors=True)
    os.makedirs(BUILD)
    with zipfile.ZipFile(src_zip) as z:
        z.extractall(BUILD)
    os.chmod(os.path.join(BUILD, "gradlew"), 0o755)
    # The export reads res://android/.build_version (beside build/, not in it).
    for d in (BUILD, os.path.dirname(BUILD)):
        with open(os.path.join(d, ".build_version"), "w") as f:
            f.write(version + "\n")
    open(os.path.join(BUILD, ".gdignore"), "w").close()
    # build-apk.sh re-ports when the plugin list changes, not only the Godot version
    with open(os.path.join(os.path.dirname(BUILD), ".build_plugins"), "w") as f:
        f.write(",".join(d for _, _, d in PLUGINS) + "\n")
    services = os.path.join(BUILD, "resources/META-INF/services")
    os.makedirs(services, exist_ok=True)
    with open(os.path.join(services, "org.godotengine.godot.plugin.GodotPlugin"), "w") as f:
        f.write("".join(cls + "\n" for _, cls, _ in PLUGINS))
    edit(os.path.join(BUILD, "AndroidManifest.xml"), manifest)
    edit(os.path.join(BUILD, "build.gradle"), build_gradle)
    edit(os.path.join(BUILD, "gradle.properties"), gradle_properties)
    print(f"[port] godot/android/build = stock {version} + the cryptoAnarchy plugins")


if __name__ == "__main__":
    main()
