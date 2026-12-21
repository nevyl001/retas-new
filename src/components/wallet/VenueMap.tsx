import React, { useRef, useEffect } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const WORLD = L.latLngBounds([-85, -180], [85, 180]);
export default function VenueMap({
  lat,
  lng,
  radius,
  select,
}: {
  lat: number | null;
  lng: number | null;
  radius: number;
  select: (a: number, b: number) => void;
}) {
  const node = useRef<HTMLDivElement>(null),
    map = useRef<L.Map>(),
    callback = useRef(select);
  callback.current = select;
  useEffect(() => {
    const el = node.current!;
    // Vista inicial regional (solo encuadre, sin marcador) y límites del mundo
    // para que los tiles no se repitan horizontalmente.
    const m = L.map(el, {
      scrollWheelZoom: false,
      attributionControl: false,
      maxBounds: WORLD,
      maxBoundsViscosity: 1,
      worldCopyJump: false,
    }).setView([23.6345, -102.5528], 5);
    m.setMinZoom(Math.max(2, Math.ceil(m.getBoundsZoom(WORLD, true))));
    map.current = m;
    L.control.attribution({ prefix: false }).addTo(m);
    L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      noWrap: true,
      bounds: WORLD,
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>',
    }).addTo(m);
    m.on("click", ({ latlng }) => {
      if (m.getZoom() >= 15) callback.current(latlng.lat, latlng.wrap().lng);
    });
    const observer = new ResizeObserver(() => m.invalidateSize());
    observer.observe(el);
    return () => {
      observer.disconnect();
      m.remove();
    };
  }, []);
  useEffect(() => {
    if (lat === null || lng === null) return;
    const m = map.current!,
      center = L.latLng(lat, lng);
    const pin = L.marker(center, {
      draggable: true,
      icon: L.divIcon({ className: "rn-pin", iconSize: [20, 20] }),
      title: "Mover centro del club",
    }).addTo(m);
    const ring = L.circle(center, {
      radius: radius >= 10 && radius <= 1000 ? radius : 100,
      weight: 2,
      color:
        getComputedStyle(node.current!)
          .getPropertyValue("--acc-text-primary")
          .trim() || "currentColor",
      className: "rn-ring",
    }).addTo(m);
    pin.on("drag", () => ring.setLatLng(pin.getLatLng()));
    pin.on("dragend", () => {
      const pos = pin.getLatLng().wrap();
      callback.current(pos.lat, pos.lng);
    });
    m.invalidateSize();
    m.fitBounds(ring.getBounds(), {
      padding: [22, 22],
      maxZoom: 19,
      animate: false,
    });
    return () => {
      pin.remove();
      ring.remove();
    };
  }, [lat, lng, radius]);
  return (
    <div className="rn-map">
      <div ref={node} aria-label="Mapa del perímetro" />
      <small>
        Acerca el mapa hasta la calle y toca el punto exacto o arrastra el
        marcador. Comprueba el perímetro antes de guardar.
      </small>
    </div>
  );
}
