"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as MapLibreMap, Marker, StyleSpecification } from "maplibre-gl";
import { DISPLAY_LABELS, displayState, type FleetDriver, type MapBooking } from "@/lib/fleet";

const OSM_STYLE: StyleSpecification = {
  version: 8,
  sources: {
    osm: {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      maxzoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    },
  },
  layers: [{ id: "osm", type: "raster", source: "osm" }],
};

const DEFAULT_CENTER: [number, number] = [-0.1276, 51.5072];

type Props = {
  drivers: FleetDriver[];
  bookings: MapBooking[];
  now: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  styleUrl: string | null;
};

function driverEl(): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "driver-marker";
  el.innerHTML = '<span class="driver-arrow"></span>';
  return el;
}

function pickupEl(): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.className = "pickup-marker";
  return el;
}

/**
 * MapLibre map with one marker per driver and one pin per booking pickup.
 * Markers are created once and then moved/restyled in place as data changes.
 */
export function LiveMap({ drivers, bookings, now, selectedId, onSelect, styleUrl }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapLibreMap | null>(null);
  const lib = useRef<typeof import("maplibre-gl") | null>(null);
  const driverMarkers = useRef(new Map<string, Marker>());
  const pickupMarkers = useRef(new Map<string, Marker>());
  const fitted = useRef(false);
  // Bumped once the map exists, so the sync effects below run against it.
  const [ready, setReady] = useState(0);
  const onSelectRef = useRef(onSelect);
  useEffect(() => { onSelectRef.current = onSelect; }, [onSelect]);

  // Create the map once (browser only: MapLibre needs WebGL and window).
  useEffect(() => {
    let cancelled = false;
    void import("maplibre-gl").then((maplibre) => {
      if (cancelled || !container.current) return;
      maplibre.setWorkerUrl("/maplibre-gl-worker.mjs");
      lib.current = maplibre;
      const m = new maplibre.Map({
        container: container.current,
        style: styleUrl ?? OSM_STYLE,
        center: DEFAULT_CENTER,
        zoom: 11,
      });
      m.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-left");
      m.on("click", () => onSelectRef.current(null));
      map.current = m;
      m.once("load", () => m.resize());
      setReady((r) => r + 1);
    });
    const markers = driverMarkers.current;
    const pins = pickupMarkers.current;
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
      markers.clear();
      pins.clear();
    };
  }, [styleUrl]);

  // Sync driver markers.
  useEffect(() => {
    const m = map.current, maplibre = lib.current;
    if (!m || !maplibre) return;
    const seen = new Set<string>();
    for (const d of drivers) {
      if (d.lat == null || d.lng == null) continue;
      seen.add(d.id);
      let marker = driverMarkers.current.get(d.id);
      if (!marker) {
        const el = driverEl();
        el.addEventListener("click", (e) => { e.stopPropagation(); onSelectRef.current(d.id); });
        marker = new maplibre.Marker({ element: el }).setLngLat([d.lng, d.lat]).addTo(m);
        driverMarkers.current.set(d.id, marker);
      } else {
        marker.setLngLat([d.lng, d.lat]);
      }
      const state = displayState(d, now);
      const el = marker.getElement();
      el.dataset.state = state;
      el.dataset.selected = String(d.id === selectedId);
      el.title = `${d.name ?? "Driver"} · ${d.plate ?? "no vehicle"} · ${DISPLAY_LABELS[state]}`;
      el.setAttribute("aria-label", el.title);
      const arrow = el.firstElementChild as HTMLElement;
      arrow.style.display = d.heading == null || state === "offline" ? "none" : "";
      arrow.style.transform = `rotate(${d.heading ?? 0}deg)`;
    }
    for (const [id, marker] of driverMarkers.current) {
      if (!seen.has(id)) { marker.remove(); driverMarkers.current.delete(id); }
    }
  }, [drivers, now, selectedId, ready]);

  // Sync pickup pins.
  useEffect(() => {
    const m = map.current, maplibre = lib.current;
    if (!m || !maplibre) return;
    const seen = new Set<string>();
    for (const b of bookings) {
      seen.add(b.id);
      let marker = pickupMarkers.current.get(b.id);
      if (!marker) {
        const el = pickupEl();
        el.addEventListener("click", (e) => { e.stopPropagation(); onSelectRef.current(b.id); });
        // MapLibre 6 needs a position before addTo().
        marker = new maplibre.Marker({ element: el, anchor: "bottom" })
          .setLngLat([b.pickup_lng, b.pickup_lat]).addTo(m);
        pickupMarkers.current.set(b.id, marker);
      } else {
        marker.setLngLat([b.pickup_lng, b.pickup_lat]);
      }
      const el = marker.getElement();
      el.textContent = String(b.number);
      el.dataset.status = b.status;
      el.dataset.selected = String(b.id === selectedId);
      el.title = `#${b.number} · ${b.pickup_address}`;
      el.setAttribute("aria-label", `Booking ${el.title}`);
    }
    for (const [id, marker] of pickupMarkers.current) {
      if (!seen.has(id)) { marker.remove(); pickupMarkers.current.delete(id); }
    }
  }, [bookings, selectedId, ready]);

  // Fit everything in view on first load.
  useEffect(() => {
    const m = map.current, maplibre = lib.current;
    if (!m || !maplibre || fitted.current) return;
    const points: [number, number][] = [
      ...drivers.filter((d) => d.lat != null && d.lng != null && d.status !== "offline")
        .map((d) => [d.lng!, d.lat!] as [number, number]),
      ...bookings.map((b) => [b.pickup_lng, b.pickup_lat] as [number, number]),
    ];
    if (points.length === 0) return;
    const bounds = new maplibre.LngLatBounds(points[0], points[0]);
    points.forEach((p) => bounds.extend(p));
    m.fitBounds(bounds, { padding: 60, maxZoom: 14, duration: 0 });
    fitted.current = true;
  }, [drivers, bookings, ready]);

  // Fly to the selected item.
  useEffect(() => {
    const m = map.current;
    if (!m || !selectedId) return;
    const d = drivers.find((x) => x.id === selectedId);
    const b = bookings.find((x) => x.id === selectedId);
    const target = d?.lng != null && d.lat != null ? [d.lng, d.lat] : b ? [b.pickup_lng, b.pickup_lat] : null;
    if (target) m.easeTo({ center: target as [number, number], zoom: Math.max(m.getZoom(), 14) });
    // Only when the selection changes, not on every location update.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  return <div ref={container} className="h-full w-full" role="region" aria-label="Live map of drivers and pickups" />;
}
