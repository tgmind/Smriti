plugins {
  alias(libs.plugins.android.application)
  alias(libs.plugins.kotlin.android)
  alias(libs.plugins.compose.compiler)
  alias(libs.plugins.kotlin.kapt)
}

android {
  namespace = "com.smriti.app"
  compileSdk = 36

  defaultConfig {
    applicationId = "com.smriti.app"
    minSdk = 24
    targetSdk = 36
    versionCode = 4
    versionName = "2.0.0"

    val admobAppId = (project.findProperty("SMRITI_ADMOB_APP_ID") as? String) ?: ""
    val admobBannerUnitId = (project.findProperty("SMRITI_ADMOB_BANNER_UNIT_ID") as? String) ?: ""
    val admobPlayerUnitId = (project.findProperty("SMRITI_ADMOB_PLAYER_UNIT_ID") as? String) ?: ""
    val admobRewardedUnitId = (project.findProperty("SMRITI_ADMOB_REWARDED_UNIT_ID") as? String) ?: ""

    manifestPlaceholders["admobAppId"] = admobAppId.ifEmpty { "unconfigured" }
    buildConfigField("String", "ADMOB_APP_ID", "\"$admobAppId\"")
    buildConfigField("String", "ADMOB_BANNER_UNIT_ID", "\"$admobBannerUnitId\"")
    buildConfigField("String", "ADMOB_PLAYER_UNIT_ID", "\"$admobPlayerUnitId\"")
    buildConfigField("String", "ADMOB_REWARDED_UNIT_ID", "\"$admobRewardedUnitId\"")

    testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
  }

  buildTypes {
    release {
      isMinifyEnabled = false
      proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
    }
  }

  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }

  kotlinOptions {
    jvmTarget = "17"
  }

  buildFeatures {
    compose = true
    buildConfig = true
  }

  packaging {
    resources {
      excludes += "/META-INF/{AL2.0,LGPL2.1}"
    }
  }
}

dependencies {
  val composeBom = platform(libs.androidx.compose.bom)
  implementation(composeBom)

  // Core & Lifecycle
  implementation(libs.androidx.core.ktx)
  implementation(libs.androidx.lifecycle.runtime.ktx)
  implementation(libs.androidx.activity.compose)
  implementation(libs.androidx.lifecycle.runtime.compose)
  implementation(libs.androidx.lifecycle.viewmodel.compose)

  // Compose UI
  implementation(libs.androidx.compose.ui)
  implementation(libs.androidx.compose.ui.tooling.preview)
  implementation(libs.androidx.compose.material3)
  debugImplementation(libs.androidx.compose.ui.tooling)

  // Android WebView Integration
  implementation(libs.androidx.webkit)

  // Media3 & Background Audio Playback
  implementation(libs.androidx.media3.exoplayer)
  implementation(libs.androidx.media3.session)
  implementation(libs.androidx.media3.common)
  implementation(libs.androidx.media3.datasource)
  implementation(libs.androidx.media3.database)

  // Local Room Database (Layer A Offline Storage)
  implementation(libs.androidx.room.runtime)
  implementation(libs.androidx.room.ktx)
  kapt(libs.androidx.room.compiler)

  // Background WorkManager for sync
  implementation(libs.androidx.work.runtime)

  // Secure Keystore & Encrypted Preferences
  implementation(libs.androidx.security.crypto)

  // Testing
  testImplementation(libs.junit)
}

// Automatically sync fresh web production bundle into Android assets when built
val syncFrontendDist by tasks.registering(Sync::class) {
  val distDir = rootProject.layout.projectDirectory.dir("../frontend/dist").asFile
  val indexFile = distDir.resolve("index.html")
  val targetDir = layout.projectDirectory.dir("src/main/assets/dist")
  onlyIf { distDir.exists() && indexFile.exists() }
  from(distDir)
  into(targetDir)
}

tasks.named("preBuild") {
  dependsOn(syncFrontendDist)
}
