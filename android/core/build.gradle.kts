// Pure-Java client core (ADR-0001): no Android dependency, testable on the JVM.
plugins {
    `java-library`
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    api(libs.retrofit)
    api(libs.okhttp)
    implementation(libs.retrofit.gson)
    implementation(libs.gson)

    testImplementation(libs.junit.jupiter)
    testRuntimeOnly(libs.junit.platform.launcher)
    testImplementation(libs.assertj)
    testImplementation(libs.okhttp.mockwebserver)
}

// Golden contract fixtures (ADR-0002) are visible to tests as classpath resources.
sourceSets["test"].resources.srcDir(rootProject.file("../contracts/fixtures"))

tasks.test {
    useJUnitPlatform()
    testLogging { events("failed"); exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL }
}

// ---------------------------------------------------------------------------------------------
// Integration tests against a real hub (AND-003, G9). Not part of `test` or `check`:
//   ./gradlew :core:integrationTest -PnexusUrl=http://127.0.0.1:3000 -PnexusUser=<u> -PnexusPassword=<p>
// Add -PnexusCrossDevice=<deviceId> to also run CrossClientIT (driven from the web side by HAR-002).
// AccountsIT (AND-004) needs a FRESH hub (empty data dir, no NEXUS_BOOTSTRAP_*) and the setup code it
// printed after "First run":  -PnexusUrl=http://127.0.0.1:<port> -PnexusSetupCode=<code>
// InvitationsIT (AND-007) also needs -PnexusDataDir=<the hub's data dir> -PnexusOidcPort=<port> and a
// hub started for it (see its Javadoc).
// Without -PnexusUrl every test is skipped with a message.
val integrationTest: SourceSet = sourceSets.create("integrationTest") {
    compileClasspath += sourceSets["main"].output + sourceSets["test"].output
    runtimeClasspath += sourceSets["main"].output + sourceSets["test"].output
}
configurations[integrationTest.implementationConfigurationName].extendsFrom(configurations.testImplementation.get())
configurations[integrationTest.runtimeOnlyConfigurationName].extendsFrom(configurations.testRuntimeOnly.get())

val nexusUrl = providers.gradleProperty("nexusUrl").orElse("")
val nexusUser = providers.gradleProperty("nexusUser").orElse("")
val nexusPassword = providers.gradleProperty("nexusPassword").orElse("")
val nexusCrossDevice = providers.gradleProperty("nexusCrossDevice").orElse("")
val nexusSetupCode = providers.gradleProperty("nexusSetupCode").orElse("")
val nexusDataDir = providers.gradleProperty("nexusDataDir").orElse("")
val nexusOidcPort = providers.gradleProperty("nexusOidcPort").orElse("")

tasks.register<Test>("integrationTest") {
    description = "Runs :core against a real Nexus hub (-PnexusUrl, -PnexusUser, -PnexusPassword)."
    group = "verification"
    testClassesDirs = integrationTest.output.classesDirs
    classpath = integrationTest.runtimeClasspath
    useJUnitPlatform()
    shouldRunAfter(tasks.test)
    outputs.upToDateWhen { false } // the hub is external state: never up to date, never cached
    outputs.cacheIf { false }
    systemProperty("nexus.url", nexusUrl.get())
    systemProperty("nexus.user", nexusUser.get())
    systemProperty("nexus.crossDevice", nexusCrossDevice.get())
    systemProperty("nexus.dataDir", nexusDataDir.get())
    systemProperty("nexus.oidcPort", nexusOidcPort.get())
    environment("NEXUS_IT_PASSWORD", nexusPassword.get()) // not a -D flag on the test JVM's command line
    environment("NEXUS_IT_SETUP_CODE", nexusSetupCode.get()) // the one-time code: environment only, never logged
    testLogging {
        events("passed", "skipped", "failed")
        exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
    }
    val url = nexusUrl.get()
    doFirst {
        if (url.isBlank()) {
            logger.warn("nexusUrl is not set: :core:integrationTest skips every test. " +
                "Run with -PnexusUrl=http://127.0.0.1:<port> -PnexusUser=<user> -PnexusPassword=<password>.")
        }
    }
}
