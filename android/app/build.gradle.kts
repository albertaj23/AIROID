import java.net.URI
import java.time.Duration
import java.util.Properties

plugins {
    alias(libs.plugins.android.application)
}

// Both files stay on the builder's computer: the repository is public.
fun privateProperties(name: String) = Properties().apply {
    val file = rootProject.file(name)
    if (file.isFile) file.inputStream().use { load(it) }
}

// The online hub the app opens to: -Pnexus.hubUrl=https://… or the same line in local.properties.
// Empty: the app asks for a hub first.
val hubUrl = (providers.gradleProperty("nexus.hubUrl").orNull
    ?: privateProperties("local.properties").getProperty("nexus.hubUrl") ?: "").trim()
require(hubUrl.isEmpty() || (hubUrl.startsWith("https://") && URI(hubUrl).host != null)) {
    "nexus.hubUrl must be an https:// address"
}
// The host whose links open the app. ".invalid" never resolves, so without a hub nothing matches.
val hubHost: String = if (hubUrl.isEmpty()) "hub.invalid" else URI(hubUrl).host

val keystore = privateProperties("keystore.properties")

android {
    namespace = "com.nexus.android"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.nexus.android"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        buildConfigField("String", "HUB_URL", "\"$hubUrl\"")
        manifestPlaceholders["hubHost"] = hubHost
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // Signed only with the owner's own key (docs/HANDBOOK.md); without it the release APK is unsigned.
    signingConfigs {
        if (!keystore.isEmpty) {
            create("release") {
                storeFile = rootProject.file(keystore.getProperty("storeFile"))
                storePassword = keystore.getProperty("storePassword")
                keyAlias = keystore.getProperty("keyAlias")
                keyPassword = keystore.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("release")
        }
    }

    testOptions {
        unitTests.isIncludeAndroidResources = true
    }

    // Contract fixtures (incl. forward/) as test resources, so screens are tested with real payloads.
    sourceSets.getByName("test").resources.srcDir(rootProject.file("../contracts/fixtures"))

    lint {
        abortOnError = true
        warningsAsErrors = false
        checkDependencies = true
        baseline = file("lint-baseline.xml")
    }
}

// The Android image (about 200 MB) that Robolectric runs the tests on. Left alone, Robolectric
// downloads it inside the test process without any timeout, so a stalled download hangs the tests for
// ever. Gradle downloads it instead: with timeouts, retries and its cache (which CI keeps).
val robolectricSdk: Configuration = configurations.create("robolectricSdk") {
    isCanBeConsumed = false
    isTransitive = false
}
val robolectricSdkDir = layout.buildDirectory.dir("robolectric-sdk")
val prepareRobolectricSdk = tasks.register<Sync>("prepareRobolectricSdk") {
    from(robolectricSdk)
    into(robolectricSdkDir)
}
val onCi = providers.environmentVariable("CI").isPresent

tasks.withType<Test>().configureEach {
    dependsOn(prepareRobolectricSdk)
    systemProperty("robolectric.offline", "true")
    systemProperty("robolectric.dependency.dir", robolectricSdkDir.get().asFile.path)
    timeout = Duration.ofMinutes(10) // they take under a minute
    testLogging {
        events("failed")
        if (onCi) events("started", "failed") // so the log names the test that hangs
    }
}

dependencies {
    robolectricSdk(libs.robolectric.sdk35)
    implementation(project(":core"))
    implementation(libs.androidx.core)
    implementation(libs.androidx.appcompat)
    implementation(libs.material)
    implementation(libs.androidx.recyclerview)
    implementation(libs.androidx.lifecycle.viewmodel)
    implementation(libs.androidx.lifecycle.livedata)
    implementation(libs.androidx.constraintlayout)
    implementation(libs.androidx.swiperefreshlayout)
    // Google sign-in (ADR-0014, AND-007).
    implementation(libs.androidx.credentials)
    implementation(libs.androidx.credentials.play)
    implementation(libs.googleid)

    testImplementation(libs.junit4)
    testImplementation(libs.robolectric)
    testImplementation(libs.androidx.test.core)
    testImplementation(libs.androidx.test.ext.junit)
    testImplementation(libs.okhttp.mockwebserver)

    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.test.runner)
    androidTestImplementation(libs.espresso.core)
}
