export const RELEASE_API_BASE_URL = "https://andirinvox-ks4yeykd.manus.space";

export type ApiRuntimeTarget = {
  platform: string;
  executionEnvironment: string;
  configuredApiBaseUrl: string;
  webProtocol?: string;
  webHostname?: string;
};

/**
 * Native app builds must not depend on an optional build-time API URL or bake in a short-lived
 * Session Preview host. Expo Go/dev clients and Web Preview continue to use their session URL.
 */
export function resolveApiBaseUrl(target: ApiRuntimeTarget): string {
  const configured = target.configuredApiBaseUrl.trim().replace(/\/$/, "");

  // Expo Constants reports "bare" for prebuilt/custom native apps (including this APK),
  // not only "standalone". Only the Expo Go/dev-client host should keep its session endpoint.
  if (target.platform !== "web" && target.executionEnvironment !== "storeClient") {
    if (!configured) return RELEASE_API_BASE_URL;
    try {
      const host = new URL(configured).hostname;
      if (host.endsWith(".manus.computer")) return RELEASE_API_BASE_URL;
    } catch {
      return RELEASE_API_BASE_URL;
    }
  }

  if (configured) return configured;

  if (target.platform === "web" && target.webProtocol && target.webHostname) {
    const apiHostname = target.webHostname.replace(/^8081-/, "3000-");
    if (apiHostname !== target.webHostname) return `${target.webProtocol}//${apiHostname}`;
  }

  return "";
}
