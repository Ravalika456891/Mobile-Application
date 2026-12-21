/**
 * QuickMart — Foreground Current Location & Reverse Geocoding Service (Phase 5)
 *
 * - Requests ONLY foreground location permission (When In Use).
 * - NEVER requests background location access.
 * - Uses native OS reverse geocoding (Android Geocoder / iOS CLGeocoder via expo-location)
 *   without enabling any paid map/geocoding services.
 * - Gracefully handles denied permissions, disabled GPS, timeouts, or unlinked binary state,
 *   allowing manual address entry or user correction at all times.
 */

import { PermissionsAndroid, Platform } from 'react-native';

export type LocationDetectionStatus =
  | 'success'
  | 'permission_denied'
  | 'gps_unavailable'
  | 'unavailable'
  | 'error';

export interface DetectedAddressFields {
  houseNumber?: string;
  buildingName?: string;
  street?: string;
  locality?: string;
  landmark?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

export interface CurrentLocationResult {
  status: LocationDetectionStatus;
  latitude: number | null;
  longitude: number | null;
  detectedFields: DetectedAddressFields;
  reverseGeocoded: boolean;
  message: string;
}

const loadExpoLocationModule = (): typeof import('expo-location') | null => {
  try {
    // Dynamic require prevents crashes if running against an older native binary prior to rebuild
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    return require('expo-location');
  } catch (err) {
    console.warn('[LocationService] expo-location native module not available:', err);
    return null;
  }
};

/**
 * Web Browser Geolocation fallback (`navigator.geolocation`) without third-party keys.
 */
export const detectWebBrowserLocation = async (): Promise<CurrentLocationResult> => {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      status: 'unavailable',
      latitude: null,
      longitude: null,
      detectedFields: {},
      reverseGeocoded: false,
      message:
        'Browser location services are unavailable here. Please enter your delivery address manually below.',
    };
  }

  return new Promise<CurrentLocationResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const latitude = Number(pos.coords.latitude.toFixed(6));
        const longitude = Number(pos.coords.longitude.toFixed(6));
        resolve({
          status: 'success',
          latitude,
          longitude,
          detectedFields: { country: 'India' },
          reverseGeocoded: false,
          message: `GPS coordinates (${latitude}, ${longitude}) captured from browser. Please complete your street and PIN code below.`,
        });
      },
      (err) => {
        if (err.code === 1) {
          resolve({
            status: 'permission_denied',
            latitude: null,
            longitude: null,
            detectedFields: {},
            reverseGeocoded: false,
            message:
              'Browser location permission was denied. Please allow location access or enter your address manually below.',
          });
          return;
        }
        resolve({
          status: 'gps_unavailable',
          latitude: null,
          longitude: null,
          detectedFields: {},
          reverseGeocoded: false,
          message:
            'Unable to detect browser location right now. Please enter your delivery address manually below.',
        });
      },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }
    );
  });
};

/**
 * Requests foreground-only location permission, retrieves GPS coordinates,
 * and performs native OS reverse geocoding where available.
 */
export const detectCurrentForegroundLocation = async (): Promise<CurrentLocationResult> => {
  if (Platform.OS === 'web') {
    return detectWebBrowserLocation();
  }

  const Location = loadExpoLocationModule();

  if (!Location) {
    // Fallback check via built-in Android PermissionsAndroid if expo-location native module is not in current APK
    if (Platform.OS === 'android') {
      try {
        const perm = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
          {
            title: 'Delivery Location Permission',
            message:
              'QuickMart needs foreground location access while using the app to detect your delivery address.',
            buttonPositive: 'Allow',
            buttonNegative: 'Deny',
          }
        );
        if (perm !== PermissionsAndroid.RESULTS.GRANTED) {
          return {
            status: 'permission_denied',
            latitude: null,
            longitude: null,
            detectedFields: {},
            reverseGeocoded: false,
            message:
              'Location permission was denied. Please enter your delivery address manually below.',
          };
        }
      } catch {
        // Ignore and return unavailable notice
      }
    }

    return {
      status: 'unavailable',
      latitude: null,
      longitude: null,
      detectedFields: {},
      reverseGeocoded: false,
      message:
        'Native GPS module requires an updated native build. Please enter your address manually below.',
    };
  }

  try {
    // 1. Request foreground-only location permission (NEVER background location)
    const permResponse = await Location.requestForegroundPermissionsAsync();
    if (permResponse.status !== 'granted') {
      return {
        status: 'permission_denied',
        latitude: null,
        longitude: null,
        detectedFields: {},
        reverseGeocoded: false,
        message:
          'Foreground location permission was denied. You can grant location access in Settings or enter your address manually below.',
      };
    }

    // 2. Verify GPS / Device Location Services are turned ON
    const servicesEnabled = await Location.hasServicesEnabledAsync();
    if (!servicesEnabled) {
      return {
        status: 'gps_unavailable',
        latitude: null,
        longitude: null,
        detectedFields: {},
        reverseGeocoded: false,
        message:
          'Device GPS / Location services are turned off. Please enable Location on your phone or enter your address manually.',
      };
    }

    // 3. Retrieve foreground GPS coordinates with timeout protection
    const position = await Promise.race([
      Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
      }),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('GPS_TIMEOUT')), 12000)
      ),
    ]);

    const latitude = Number(position.coords.latitude.toFixed(6));
    const longitude = Number(position.coords.longitude.toFixed(6));

    // 4. Attempt free native OS reverse geocoding (Android Geocoder / iOS CLGeocoder)
    let detectedFields: DetectedAddressFields = {
      country: 'India',
    };
    let reverseGeocoded = false;

    try {
      const places = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (Array.isArray(places) && places.length > 0) {
        const place = places[0];
        reverseGeocoded = true;
        const cleanPin = (place.postalCode || '').replace(/\D/g, '').slice(0, 6);
        detectedFields = {
          houseNumber: place.streetNumber || '',
          buildingName: place.name && place.name !== place.street ? place.name : '',
          street: place.street || '',
          locality: place.district || place.subregion || '',
          city: place.city || place.subregion || '',
          state: place.region || '',
          postalCode: cleanPin,
          country: place.country || 'India',
        };
      }
    } catch (geoErr) {
      console.warn('[LocationService] Reverse geocoding unavailable, coordinates captured:', geoErr);
    }

    console.log(
      `[LocationVerify] Foreground GPS captured (${latitude}, ${longitude}), reverseGeocoded=${reverseGeocoded}`
    );

    return {
      status: 'success',
      latitude,
      longitude,
      detectedFields,
      reverseGeocoded,
      message: reverseGeocoded
        ? 'Current location detected! Please review and complete or edit any address fields before saving.'
        : `GPS coordinates (${latitude}, ${longitude}) captured. Reverse geocoding was unavailable — please fill in your street and PIN code below.`,
    };
  } catch (error: any) {
    const msg = String(error?.message || '');
    if (msg.includes('GPS_TIMEOUT') || msg.toLowerCase().includes('unavailable')) {
      return {
        status: 'gps_unavailable',
        latitude: null,
        longitude: null,
        detectedFields: {},
        reverseGeocoded: false,
        message:
          'Unable to acquire a GPS signal indoors or within timeout. Please enter your delivery address manually.',
      };
    }

    console.warn('[LocationService] Location detection error:', error);
    return {
      status: 'error',
      latitude: null,
      longitude: null,
      detectedFields: {},
      reverseGeocoded: false,
      message:
        'Could not detect current location automatically. Please enter your address manually below.',
    };
  }
};
