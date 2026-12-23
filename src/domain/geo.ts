import { CITY_COORDINATES, type City } from '../shared/constants.js';

const EARTH_RADIUS_KM = 6371;

export function getCityCenter(city: string): { lat: number; lng: number } {
  const match = Object.keys(CITY_COORDINATES).find(
    (c) => c.toLowerCase() === city.trim().toLowerCase(),
  ) as City | undefined;
  if (!match) {
    return CITY_COORDINATES.Bengaluru;
  }
  return CITY_COORDINATES[match];
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

/**
 * Deterministic delivery travel time estimate from restaurant coordinates to user coordinates.
 * Assumes ~15 km/h urban food-delivery speed (4 min/km), with a 5-minute dispatch/pickup floor.
 */
export function estimateTravelMinutes(
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number,
): { distance_km: number; travel_minutes: number } {
  const distanceKm = haversineKm(restLat, restLng, userLat, userLng);
  const travelMinutes = Math.max(5, Math.ceil(distanceKm * 4));
  return {
    distance_km: Math.round(distanceKm * 100) / 100,
    travel_minutes: travelMinutes,
  };
}

export function estimateEtaMinutes(
  prepMinutes: number,
  restLat: number,
  restLng: number,
  userLat: number,
  userLng: number,
): { distance_km: number; travel_minutes: number; eta_minutes: number } {
  const { distance_km, travel_minutes } = estimateTravelMinutes(
    restLat,
    restLng,
    userLat,
    userLng,
  );
  return {
    distance_km,
    travel_minutes,
    eta_minutes: Math.max(1, prepMinutes) + travel_minutes,
  };
}
