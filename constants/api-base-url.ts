export const RELEASE_API_BASE_URL = "https://andirinvox-ks4yeykd.manus.space";

export type ApiRuntimeTarget = {
  platform: string;
  executionEnvironment: string;
  configuredApiBaseUrl: string;
  webProtocol?: string;
  webHostname?: string;
};

/**
 * Mobile release builds must not bake in a short-lived Session Preview host.
 * Expo Go/development and Web Preview continue to use their current session URL.
 */
export function resolveApiBaseUrl(target: ApiRuntimeTarget): string {
  const configured = target.configuredApiBaseUrl.trim().replace(/\/$/, "");

  if (target.platform !== "web" && target.executionEnvironment === "standalone") {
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
