const rawApiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
const apiBaseUrl = rawApiBaseUrl ? rawApiBaseUrl.replace(/\/+$/, "") : "";

export function buildApiUrl(path: string) {
  if (!path.startsWith("/")) {
    return path;
  }

  return apiBaseUrl ? `${apiBaseUrl}${path}` : path;
}

/**
 * The absolute address the SERVER uses to call this app's own API routes.
 * It comes only from configuration, never from request headers (Host or
 * X-Forwarded-Host can be chosen by the caller). First valid http(s) value of
 * INTERNAL_API_BASE_URL, NEXT_PUBLIC_API_BASE_URL, NEXT_PUBLIC_APP_URL; null
 * when none is set, and callers then fail closed.
 */
export function getServerApiBaseUrl(): string | null {
  for (const value of [
    process.env.INTERNAL_API_BASE_URL,
    process.env.NEXT_PUBLIC_API_BASE_URL,
    process.env.NEXT_PUBLIC_APP_URL,
  ]) {
    const candidate = value?.trim();
    if (!candidate) continue;
    try {
      const url = new URL(candidate);
      if (url.protocol === "http:" || url.protocol === "https:") {
        return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
      }
    } catch {
      // relative or invalid: not usable by the server
    }
  }
  return null;
}
