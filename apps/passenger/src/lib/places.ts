import * as Crypto from "expo-crypto";
import type { PlaceSuggestion } from "@cabdesk/shared";
import { supabase } from "./supabase";
import type { Place } from "./trip";

/**
 * Address search through the `places` Edge Function, which holds the Google key
 * (or uses OpenStreetMap). One session token per search, as Google bills
 * autocomplete + the chosen place's details as one session.
 */
export function newSearchSession() {
  return Crypto.randomUUID();
}

async function call<T>(params: Record<string, string>): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const url = `${process.env.EXPO_PUBLIC_SUPABASE_URL}/functions/v1/places?${new URLSearchParams(params)}`;
  const res = await fetch(url, {
    headers: {
      apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!,
      Authorization: `Bearer ${data.session?.access_token ?? ""}`,
    },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? "Address search is unavailable");
  return body;
}

export async function searchPlaces(q: string, session: string): Promise<PlaceSuggestion[]> {
  if (q.trim().length < 3) return [];
  return (await call<{ suggestions: PlaceSuggestion[] }>({ q: q.trim(), session })).suggestions;
}

export async function resolvePlace(id: string, session: string): Promise<Place | null> {
  return (await call<{ place: Place | null }>({ id, session })).place;
}
