import java.time.Duration

plugins {
    alias(libs.plugins.android.application)
}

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
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildTypes {
        release {
            isMinifyEnabled = false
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
