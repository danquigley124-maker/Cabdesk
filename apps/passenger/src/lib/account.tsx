import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { parseSavedPlaces, upsertSavedPlace, type SavedPlace } from "./trip";
import { supabase } from "./supabase";

type Account = {
  userId: string;
  name: string | null;
  phone: string | null;
  currency: string;
  savedPlaces: SavedPlace[];
  loaded: boolean;
  setName(name: string): Promise<void>;
  savePlace(place: SavedPlace): Promise<void>;
  removePlace(label: string): Promise<void>;
};

const Ctx = createContext<Account | null>(null);

/** The signed-in passenger's profile, operator currency and saved places. */
export function AccountProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [state, setState] = useState({ name: null as string | null, phone: null as string | null, currency: "GBP", savedPlaces: [] as SavedPlace[], loaded: false });

  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.from("profiles").select("name, phone").eq("id", userId).single(),
      supabase.from("passengers").select("saved_places").eq("id", userId).single(),
      supabase.from("operators").select("currency").limit(1).maybeSingle(),
    ]).then(([p, s, o]) => {
      if (!live) return;
      setState({
        name: p.data?.name ?? null, phone: p.data?.phone ?? null,
        currency: o.data?.currency ?? "GBP",
        savedPlaces: parseSavedPlaces(s.data?.saved_places), loaded: true,
      });
    });
    return () => { live = false; };
  }, [userId]);

  const setName = useCallback(async (name: string) => {
    const { error } = await supabase.from("profiles").update({ name: name.trim() }).eq("id", userId);
    if (error) throw new Error(error.message);
    setState((s) => ({ ...s, name: name.trim() }));
  }, [userId]);

  const writePlaces = useCallback(async (next: SavedPlace[]) => {
    const { error } = await supabase.from("passengers").update({ saved_places: next }).eq("id", userId);
    if (error) throw new Error(error.message);
    setState((s) => ({ ...s, savedPlaces: next }));
  }, [userId]);

  const value: Account = {
    userId, ...state, setName,
    savePlace: (p) => writePlaces(upsertSavedPlace(state.savedPlaces, p)),
    removePlace: (label) => writePlaces(state.savedPlaces.filter((p) => p.label !== label)),
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAccount(): Account {
  const a = useContext(Ctx);
  if (!a) throw new Error("useAccount outside AccountProvider");
  return a;
}
