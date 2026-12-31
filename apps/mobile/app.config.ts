import type { ExpoConfig, ConfigContext } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Rotas',
  slug: 'rotas',
  version: '2.28.1',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'rotas',
  userInterfaceStyle: 'light',
  ios: {
    bundleIdentifier: 'com.icaromh.rotas',
    supportsTablet: true,
    infoPlist: {
      NSLocationWhenInUseUsageDescription:
        'Rotas uses your location to show where you are on the map, navigate routes turn-by-turn, and clear Fog of War as you explore.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Rotas uses background location while you record a walk or ride so your route and Fog of War stay accurate even when your iPhone screen is locked.',
      NSPhotoLibraryAddUsageDescription:
        'Rotas saves your 9:16 activity and city progress share cards directly to your Photos library.',
      UIBackgroundModes: ['location', 'audio'],
      NSSupportsLiveActivities: true,
      LSApplicationQueriesSchemes: ['instagram-stories'],
      LSSupportsOpeningDocumentsInPlace: false,
      CFBundleDocumentTypes: [
        {
          CFBundleTypeName: 'GPS Exchange Format (GPX)',
          LSHandlerRank: 'Alternate',
          LSItemContentTypes: ['com.topografix.gpx'],
        },
      ],
      UTImportedTypeDeclarations: [
        {
          UTTypeIdentifier: 'com.topografix.gpx',
          UTTypeDescription: 'GPS Exchange Format (GPX)',
          UTTypeConformsTo: ['public.xml'],
          UTTypeTagSpecification: {
            'public.filename-extension': ['gpx'],
            'public.mime-type': 'application/gpx+xml',
          },
        },
      ],
    },
  },
  android: {
    package: 'com.rotas.app',
    adaptiveIcon: {
      foregroundImage: './assets/icon.png',
      backgroundColor: '#f4f1ea',
    },
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
    ],
  },
  plugins: [
    'expo-router',
    'expo-localization',
    'expo-sqlite',
    'expo-secure-store',
    [
      'expo-location',
      {
        locationAlwaysAndWhenInUsePermission:
          'Rotas records your route in the background while exploring so Fog of War clears continuously.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
      },
    ],
    '@maplibre/maplibre-react-native',
    [
      'expo-widgets',
      {
        frequentUpdates: true,
        bundleIdentifier: 'com.icaromh.rotas.ExpoWidgetsTarget',
        groupIdentifier: 'group.com.icaromh.rotas',
      },
    ],
    './plugins/withRotasLiveActivity',
    './plugins/withCcache',
  ],
  experiments: {
    typedRoutes: true,
  },
});
