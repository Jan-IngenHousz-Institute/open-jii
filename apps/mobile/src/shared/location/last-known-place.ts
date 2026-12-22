import * as Location from "expo-location";

// A flight that changes the picture takes longer than this from the last position before it.
const MAX_AGE_MS = 2 * 60 * 60 * 1000;

/**
 * Where this phone was last seen, for things that are only drawn on the phone.
 * Never asks for permission and never starts the GPS. The result must not be
 * stored, logged or sent. Never throws; null means "not known".
 */
export async function getLastKnownPlace(): Promise<{
  latitude: number;
  longitude: number;
} | null> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== "granted") return null;
    const known = await Location.getLastKnownPositionAsync({ maxAge: MAX_AGE_MS });
    return known && { latitude: known.coords.latitude, longitude: known.coords.longitude };
  } catch {
    return null;
  }
}
