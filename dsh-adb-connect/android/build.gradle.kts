plugins {
    id("com.android.application") version "9.4.1"
}

android {
    namespace = "dev.dsh.adb"
    compileSdk = 37

    defaultConfig {
        applicationId = "dev.dsh.adb"
        minSdk = 30
        targetSdk = 37
        versionCode = 4
        versionName = "1.3"
    }

    val signing = System.getenv("ADB_CONNECT_KEYSTORE")?.let { path ->
        signingConfigs.create("distribution") {
            storeFile = file(path)
            storePassword = requireNotNull(System.getenv("ADB_CONNECT_STORE_PASSWORD"))
            keyAlias = requireNotNull(System.getenv("ADB_CONNECT_KEY_ALIAS"))
            keyPassword = requireNotNull(System.getenv("ADB_CONNECT_KEY_PASSWORD"))
        }
    } ?: signingConfigs.getByName("debug")
    buildTypes {
        release {
            signingConfig = signing
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
}

tasks.register<Copy>("packageHelper") {
    dependsOn("assembleRelease")
    from(layout.buildDirectory.dir("outputs/apk/release")) { include("*.apk") }
    into("../dist")
    rename { "adb-connect.apk" }
}

// Keep Android and DSH translations in the plugin's locale dictionaries.
val stringsDir = layout.buildDirectory.dir("generated/helper-res")
val helperStrings = tasks.register("helperStrings") {
    val locales = fileTree("../locale") { include("zh.json", "en.json") }
    inputs.files(locales)
    outputs.dir(stringsDir)
    doLast {
        for (file in locales) {
            val suffix = if (file.name == "en.json") "" else "-zh"
            val output = stringsDir.get().file("values$suffix/strings.xml").asFile
            output.parentFile.mkdirs()
            val root = groovy.json.JsonSlurper().parse(file) as Map<*, *>
            val entries = root["ui"] as Map<*, *>
            output.printWriter().use { writer ->
                writer.println("<resources>")
                for ((key, value) in entries) {
                    if (!key.toString().startsWith("app_")) continue
                    val escaped = value.toString().replace("&", "&amp;").replace("<", "&lt;").replace("'", "\\'")
                    writer.println("""<string name="$key">$escaped</string>""")
                }
                writer.println("</resources>")
            }
        }
    }
}
android.sourceSets["main"].res.directories.add(stringsDir.get().asFile.path)
tasks.named("preBuild") { dependsOn(helperStrings) }
