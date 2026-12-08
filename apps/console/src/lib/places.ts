import "server-only";
import { placesProvider } from "@cabdesk/shared";

/** GOOGLE_MAPS_API_KEY is server-only (no NEXT_PUBLIC_ prefix), so it never reaches the browser. */
export const places = () => placesProvider(process.env.GOOGLE_MAPS_API_KEY);

/** ISO 3166 region for Google's results filter, e.g. "gb". Optional. */
export const PLACES_REGION = process.env.PLACES_REGION || undefined;
