import React from "react";
import { MapContainer, TileLayer, CircleMarker, Popup } from "react-leaflet";
import "leaflet/dist/leaflet.css";

export default function IncidentMap({ location, sightings }) {
  const records = sightings || [{ id: "incident", location }];
  const points = records.map((i) => [i.location.lat, i.location.lon]);
  return (
    <div className="map">
      <MapContainer
        key={points[0].join(",")}
        bounds={points}
        boundsOptions={{ padding: [20, 20], maxZoom: 14 }}
        scrollWheelZoom={false}
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />
        {records.map((record, index) => (
          <CircleMarker
            key={record.id}
            center={points[index]}
            radius={8}
            pathOptions={{ color: "#426943", fillOpacity: 0.8 }}
          >
            {record.species && (
              <Popup>
                {record.species} · Zone {record.zone}
              </Popup>
            )}
          </CircleMarker>
        ))}
      </MapContainer>
    </div>
  );
}
