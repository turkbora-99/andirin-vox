import { describe, expect, it } from "vitest";

import { LIVE_LOCATION_STALE_AFTER_MS, retainActiveLiveLocations, retainFreshActiveLiveLocations } from "./live-location";

const live = (senderId: string) => ({
  senderId,
  latitude: 37.5,
  longitude: 36.3,
  accuracyM: 6,
  altitudeM: null,
  timestampMs: 1_700_000_000_000,
  receivedAtMs: 1_700_000_000_100,
});

describe("retainActiveLiveLocations", () => {
  it("removes every marker whose authenticated station is no longer active", () => {
    const locations = { "station-a": live("station-a"), "station-b": live("station-b") };

    expect(retainActiveLiveLocations(locations, ["station-b"])).toEqual({ "station-b": locations["station-b"] });
  });

  it("returns an empty ephemeral location map after the peer list is cleared", () => {
    expect(retainActiveLiveLocations({ "station-a": live("station-a") }, [])).toEqual({});
  });

  it("removes a live pin when its last location update is stale even if its heartbeat is active", () => {
    const current = live("station-a");
    const stale = { ...live("station-b"), receivedAtMs: current.receivedAtMs - LIVE_LOCATION_STALE_AFTER_MS };

    expect(retainFreshActiveLiveLocations({ "station-a": current, "station-b": stale }, ["station-a", "station-b"], current.receivedAtMs))
      .toEqual({ "station-a": current });
  });
});
