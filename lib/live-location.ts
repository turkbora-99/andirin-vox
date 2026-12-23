export type LivePeerLocation = {
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  altitudeM: number | null;
  timestampMs: number;
  senderId: string;
  receivedAtMs: number;
};

export const LIVE_LOCATION_STALE_AFTER_MS = 15_000;

export function isFreshLiveLocation(location: Pick<LivePeerLocation, "receivedAtMs">, nowMs: number) {
  const ageMs = nowMs - location.receivedAtMs;
  return Number.isFinite(ageMs) && ageMs >= 0 && ageMs < LIVE_LOCATION_STALE_AFTER_MS;
}

/** Live location state is ephemeral and must never outlive authenticated station presence. */
export function retainActiveLiveLocations<T extends { senderId: string }>(
  locations: Record<string, T>,
  activeSenderIds: readonly string[],
): Record<string, T> {
  const active = new Set(activeSenderIds);
  const retained = Object.fromEntries(Object.entries(locations).filter(([senderId]) => active.has(senderId))) as Record<string, T>;
  return Object.keys(retained).length === Object.keys(locations).length ? locations : retained;
}

export function retainFreshActiveLiveLocations<T extends LivePeerLocation>(
  locations: Record<string, T>,
  activeSenderIds: readonly string[],
  nowMs: number,
): Record<string, T> {
  const active = new Set(activeSenderIds);
  const retained = Object.fromEntries(
    Object.entries(locations).filter(([senderId, location]) => active.has(senderId) && isFreshLiveLocation(location, nowMs)),
  ) as Record<string, T>;
  return Object.keys(retained).length === Object.keys(locations).length ? locations : retained;
}
