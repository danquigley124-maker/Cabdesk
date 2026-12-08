// GENERATED from packages/shared/src/places.ts by scripts/sync-edge-shared.mjs. Do not edit here.
type LatLng = { lat: number; lng: number };

/**
 * Address search, provider-agnostic so the console (route handlers) and the
 * passenger app (via an Edge Function) share it. Runs server-side only: the
 * Google key must never reach a browser or app bundle.
 */

export type PlaceSuggestion = { id: string; primary: string; secondary: string };
export type ResolvedPlace = { address: string } & LatLng;
export type Bias = LatLng & { radiusM: number };

export interface PlacesProvider {
  readonly name: string;
  autocomplete(q: string, opts: { sessionToken?: string; bias?: Bias; region?: string }): Promise<PlaceSuggestion[]>;
  resolve(id: string, opts: { sessionToken?: string }): Promise<ResolvedPlace | null>;
}

type Fetch = typeof fetch;

// ---------------------------------------------------------------- Google Places API (New)
type GoogleAutocompleteResponse = {
  suggestions?: {
    placePrediction?: {
      placeId: string;
      text?: { text: string };
      structuredFormat?: { mainText?: { text: string }; secondaryText?: { text: string } };
    };
  }[];
};
type GooglePlaceResponse = { formattedAddress?: string; location?: { latitude: number; longitude: number } };

export function parseGoogleAutocomplete(body: GoogleAutocompleteResponse): PlaceSuggestion[] {
  return (body.suggestions ?? []).flatMap((s) => {
    const p = s.placePrediction;
    if (!p) return [];
    return [{
      id: `google:${p.placeId}`,
      primary: p.structuredFormat?.mainText?.text ?? p.text?.text ?? "",
      secondary: p.structuredFormat?.secondaryText?.text ?? "",
    }];
  });
}

export function parseGooglePlace(body: GooglePlaceResponse): ResolvedPlace | null {
  if (!body.location || !body.formattedAddress) return null;
  return { address: body.formattedAddress, lat: body.location.latitude, lng: body.location.longitude };
}

export function googlePlaces(apiKey: string, fetchImpl: Fetch = fetch): PlacesProvider {
  return {
    name: "google",
    async autocomplete(q, { sessionToken, bias, region }) {
      const res = await fetchImpl("https://places.googleapis.com/v1/places:autocomplete", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Goog-Api-Key": apiKey },
        body: JSON.stringify({
          input: q,
          sessionToken,
          ...(region ? { includedRegionCodes: [region] } : {}),
          ...(bias ? { locationBias: { circle: { center: { latitude: bias.lat, longitude: bias.lng }, radius: bias.radiusM } } } : {}),
        }),
      });
      if (!res.ok) throw new Error(`Google autocomplete failed: ${res.status}`);
      return parseGoogleAutocomplete(await res.json());
    },
    async resolve(id, { sessionToken }) {
      const placeId = id.replace(/^google:/, "");
      const url = new URL(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`);
      if (sessionToken) url.searchParams.set("sessionToken", sessionToken);
      const res = await fetchImpl(url, {
        headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": "formattedAddress,location" },
      });
      if (!res.ok) throw new Error(`Google place details failed: ${res.status}`);
      return parseGooglePlace(await res.json());
    },
  };
}

// ---------------------------------------------------------------- Photon (OpenStreetMap), development fallback
export type PhotonFeature = {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string; housenumber?: string; street?: string; postcode?: string;
    city?: string; district?: string; county?: string; country?: string;
  };
};

/** Photon returns coordinates with each result, so the id carries the whole place. */
export function parsePhoton(body: { features?: PhotonFeature[] }): PlaceSuggestion[] {
  return (body.features ?? []).map((f) => {
    const p = f.properties;
    const streetLine = [p.housenumber, p.street].filter(Boolean).join(" ");
    const primary = p.name ?? (streetLine || p.city || "Unnamed place");
    const secondary = [p.name ? streetLine : null, p.district, p.city, p.postcode].filter(Boolean).join(", ");
    const [lng, lat] = f.geometry.coordinates;
    const address = [primary, secondary].filter(Boolean).join(", ");
    return { id: `photon:${lat},${lng}|${address}`, primary, secondary };
  });
}

export function parsePhotonId(id: string): ResolvedPlace | null {
  const m = /^photon:(-?[\d.]+),(-?[\d.]+)\|([\s\S]+)$/.exec(id);
  if (!m) return null;
  return { lat: Number(m[1]), lng: Number(m[2]), address: m[3]! };
}

export function photonPlaces(fetchImpl: Fetch = fetch, baseUrl = "https://photon.komoot.io"): PlacesProvider {
  return {
    name: "photon",
    async autocomplete(q, { bias }) {
      const url = new URL("/api/", baseUrl);
      url.searchParams.set("q", q);
      url.searchParams.set("limit", "6");
      if (bias) {
        url.searchParams.set("lat", String(bias.lat));
        url.searchParams.set("lon", String(bias.lng));
      }
      const res = await fetchImpl(url);
      if (!res.ok) throw new Error(`Photon search failed: ${res.status}`);
      return parsePhoton(await res.json());
    },
    async resolve(id) {
      return parsePhotonId(id);
    },
  };
}

/** Google when a key is configured, otherwise Photon (fine for development, not production volumes). */
export const placesProvider = (googleKey: string | undefined, fetchImpl: Fetch = fetch): PlacesProvider =>
  googleKey ? googlePlaces(googleKey, fetchImpl) : photonPlaces(fetchImpl);
