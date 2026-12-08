const { withAndroidManifest } = require('@expo/config-plugins')

module.exports = function withGoogleMapsKey(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults
    const app = manifest.manifest.application[0]

    if (!app['meta-data']) app['meta-data'] = []

    // Remove existing key if present
    app['meta-data'] = app['meta-data'].filter(
      (m) => m.$['android:name'] !== 'com.google.android.geo.API_KEY'
    )

    // Add Google Maps API key
    app['meta-data'].push({
      $: {
        'android:name': 'com.google.android.geo.API_KEY',
        'android:value': 'AIzaSyA6Gm_6407ncfVIk7Z_rB_LIvEIkLhTN1g',
      },
    })

    return config
  })
}
