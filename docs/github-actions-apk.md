# GitHub Actions Android test APK

`.github/workflows/android-debug-apk.yml` runs on pushes to `main` and can also be started manually from the repository's **Actions** tab. It runs the TypeScript check, tests, and lint before generating the Android project and assembling a debug APK. The APK is uploaded as a GitHub Actions artifact for 30 days; it is not committed to the repository.

The artifact is a test build signed with Android's debug key, not a production/release-signed APK. No signing secrets are needed for this workflow. Use Manus Dashboard **Builds** for an official signed release that uses the project's managed signing configuration. The workflow uses GitHub-hosted Actions runners and Android SDK 36.
