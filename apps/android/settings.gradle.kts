pluginManagement { repositories { gradlePluginPortal(); mavenCentral(); google() } }
dependencyResolutionManagement { repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS); repositories { mavenCentral(); google() } }
rootProject.name = "VirexoAndroid"
include(":transport")

// The SDK-free transport lane stays runnable without an Android installation.
if (providers.gradleProperty("virexoNative").orNull == "true") include(":app")
