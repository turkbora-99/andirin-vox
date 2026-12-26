# GitHub Actions Android test APK

`.github/workflows/android-debug-apk.yml` runs on pushes to `main` and can also be started manually from the repository's **Actions** tab. It runs the TypeScript check, tests, and lint before generating the Android project and assembling a version 1.0.7 debug APK. The Gradle config embeds the JavaScript bundle, and CI checks the bundle, package ID, version name, and Android version code before uploading the artifact for 30 days. The APK is not committed to the repository.

The artifact is a standalone test build signed with Android's debug key, not a production/release-signed APK. It launches without a Metro server, but a device test is still required to validate actual startup and radio behavior. No signing secrets are needed for this workflow. Use Manus Dashboard **Builds** for an official signed release that uses the project's managed signing configuration. The workflow uses GitHub-hosted Actions runners and Android SDK 36.
