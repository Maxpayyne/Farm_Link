# Android artwork

`logo.svg` and `logo-dark.svg` are the sources for the Android launcher and splash resources in `android/app/src/main/res/`.

After editing either source, regenerate the resources with:

```sh
npm run android:assets
```

This optional command downloads the pinned `@capacitor/assets` generator on demand; it is not an application dependency and is not part of normal web or APK builds. Review the generated resources before committing them. The normal APK build uses the already-generated files.
