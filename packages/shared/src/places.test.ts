import { describe, expect, it, vi } from "vitest";
import { googlePlaces, parseGoogleAutocomplete, parseGooglePlace, parsePhoton, parsePhotonId, photonPlaces, type PhotonFeature } from "./places";

// Response shapes as documented by each API.
const googleAutocomplete = {
  suggestions: [
    { placePrediction: { placeId: "ChIJ1", text: { text: "King's Cross, London, UK" },
      structuredFormat: { mainText: { text: "King's Cross" }, secondaryText: { text: "London, UK" } } } },
    { queryPrediction: { text: { text: "kings cross hotels" } } },
  ],
};
const photon: { features: PhotonFeature[] } = {
  features: [
    { geometry: { coordinates: [-0.124, 51.532] },
      properties: { name: "King's Cross", street: "Euston Road", postcode: "N1C 4AX", city: "London" } },
    { geometry: { coordinates: [-0.134, 51.5165] },
      properties: { housenumber: "10", street: "Oxford Street", city: "London" } },
  ],
};

describe("Google Places", () => {
  it("keeps place predictions only", () => {
    expect(parseGoogleAutocomplete(googleAutocomplete)).toEqual([
      { id: "google:ChIJ1", primary: "King's Cross", secondary: "London, UK" },
    ]);
  });
  it("resolves details to an address and point", () => {
    expect(parseGooglePlace({ formattedAddress: "Euston Rd, London N1C 4AX, UK", location: { latitude: 51.53, longitude: -0.12 } }))
      .toEqual({ address: "Euston Rd, London N1C 4AX, UK", lat: 51.53, lng: -0.12 });
    expect(parseGooglePlace({})).toBeNull();
  });
  it("sends the key in a header, never the URL, and biases to the service area", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(googleAutocomplete)));
    await googlePlaces("secret", fetchMock as never).autocomplete("kings", {
      sessionToken: "s1", bias: { lat: 51.5, lng: -0.1, radiusM: 30000 }, region: "gb",
    });
    const [url, init] = fetchMock.mock.calls[0]! as unknown as [string, RequestInit];
    expect(String(url)).not.toContain("secret");
    expect((init.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("secret");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ input: "kings", sessionToken: "s1", includedRegionCodes: ["gb"] });
    expect(body.locationBias.circle).toEqual({ center: { latitude: 51.5, longitude: -0.1 }, radius: 30000 });
  });
});

describe("Photon", () => {
  it("builds readable lines and carries coordinates in the id", () => {
    const [a, b] = parsePhoton(photon);
    expect(a).toMatchObject({ primary: "King's Cross", secondary: "Euston Road, London, N1C 4AX" });
    expect(b).toMatchObject({ primary: "10 Oxford Street", secondary: "London" });
    expect(parsePhotonId(a!.id)).toEqual({ lat: 51.532, lng: -0.124, address: "King's Cross, Euston Road, London, N1C 4AX" });
  });
  it("rejects ids it didn't make", async () => {
    expect(await photonPlaces(vi.fn() as never).resolve("google:abc", {})).toBeNull();
  });
});
