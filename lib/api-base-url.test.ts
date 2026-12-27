import { describe, expect, it } from "vitest";

import { RELEASE_API_BASE_URL, resolveApiBaseUrl } from "../constants/api-base-url";

describe("native API endpoint selection", () => {
  it("uses the stable published backend for standalone builds that captured a Session Preview URL", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "standalone",
      configuredApiBaseUrl: "https://3000-session.region.manus.computer",
    })).toBe(RELEASE_API_BASE_URL);
  });

  it("uses the stable published backend when a standalone build has no configured URL", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "standalone",
      configuredApiBaseUrl: "",
    })).toBe(RELEASE_API_BASE_URL);
  });

  it("uses the stable published backend for bare prebuilt Android apps without build-time URL config", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "bare",
      configuredApiBaseUrl: "",
    })).toBe(RELEASE_API_BASE_URL);
  });

  it("replaces a stale Session Preview host in a bare native app", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "bare",
      configuredApiBaseUrl: "https://3000-old-session.region.manus.computer",
    })).toBe(RELEASE_API_BASE_URL);
  });

  it("preserves an explicitly configured non-preview backend in standalone builds", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "standalone",
      configuredApiBaseUrl: "https://radio.example.org/",
    })).toBe("https://radio.example.org");
  });

  it("keeps Expo Go and development clients on the active preview endpoint", () => {
    expect(resolveApiBaseUrl({
      platform: "android",
      executionEnvironment: "storeClient",
      configuredApiBaseUrl: "https://3000-session.region.manus.computer/",
    })).toBe("https://3000-session.region.manus.computer");
  });

  it("continues deriving the API host for Web Preview", () => {
    expect(resolveApiBaseUrl({
      platform: "web",
      executionEnvironment: "storeClient",
      configuredApiBaseUrl: "",
      webProtocol: "https:",
      webHostname: "8081-session.region.manus.computer",
    })).toBe("https://3000-session.region.manus.computer");
  });
});
