"use client";

import React from "react";
import type { Mission, NetworkNode, RoadEdge } from "@/lib/domain/models";

interface NetworkMapProps {
  nodes: NetworkNode[];
  edges: RoadEdge[];
  missions: Mission[];
  selectedMissionId: string | null;
  onSelectMission: (missionId: string) => void;
}

export function NetworkMap({
  nodes,
  edges,
  missions,
  selectedMissionId,
  onSelectMission,
}: NetworkMapProps) {
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const selectedMission = missions.find((m) => m.id === selectedMissionId) ?? null;
  const activeRouteEdges = new Set(
    selectedMission
      ? [...selectedMission.repositionEdgeIds, ...selectedMission.routeEdgeIds]
      : []
  );

  return (
    <div>
      <div
        style={{
          border: "1px solid var(--border)",
          borderRadius: "var(--radius)",
          background: "#f8fafc",
          overflow: "hidden",
        }}
      >
        <svg
          viewBox="0 0 760 440"
          role="img"
          aria-label="Schematic emergency logistics network map for Vijayawada flood exercise (synthetic training data)"
          style={{ width: "100%", height: "auto", display: "block" }}
        >
          {/* Decorative schematic Krishna River band */}
          <path
            d="M 0 285 Q 240 245 430 230 T 760 195 L 760 245 Q 430 275 240 295 T 0 330 Z"
            fill="#dbeafe"
            opacity="0.7"
          />
          <text x="16" y="316" fontSize="11" fill="#1e40af" fontWeight="600">
            Krishna River Corridor (Schematic)
          </text>

          {/* Road Edges */}
          {edges.map((edge) => {
            const from = nodeMap.get(edge.fromNodeId);
            const to = nodeMap.get(edge.toNodeId);
            if (!from || !to) return null;

            const isSelectedRoute = activeRouteEdges.has(edge.id);
            let stroke = "#64748b";
            let strokeDasharray: string | undefined;
            let strokeWidth = 2.5;

            if (edge.status === "closed") {
              stroke = "#b91c1c";
              strokeDasharray = "6 5";
              strokeWidth = 3.5;
            } else if (edge.status === "restricted") {
              stroke = "#b45309";
              strokeDasharray = "4 3";
              strokeWidth = 3;
            } else if (edge.status === "conflicting" || edge.status === "unknown") {
              stroke = "#7c3aed";
              strokeDasharray = "2 4";
            }

            if (isSelectedRoute && edge.status !== "closed") {
              stroke = "#0f766e";
              strokeWidth = 5;
              strokeDasharray = undefined;
            }

            const midX = (from.x + to.x) / 2;
            const midY = (from.y + to.y) / 2;

            return (
              <g key={edge.id}>
                <line
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  stroke={stroke}
                  strokeWidth={strokeWidth}
                  strokeDasharray={strokeDasharray}
                />
                {edge.status === "closed" && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x="-26"
                      y="-10"
                      width="52"
                      height="20"
                      rx="4"
                      fill="#fee2e2"
                      stroke="#b91c1c"
                    />
                    <text
                      x="0"
                      y="4"
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="700"
                      fill="#991b1b"
                    >
                      CLOSED
                    </text>
                  </g>
                )}
                {edge.status === "restricted" && (
                  <g transform={`translate(${midX}, ${midY})`}>
                    <rect
                      x="-28"
                      y="-10"
                      width="56"
                      height="18"
                      rx="4"
                      fill="#fef3c7"
                      stroke="#b45309"
                    />
                    <text
                      x="0"
                      y="3"
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="700"
                      fill="#92400e"
                    >
                      &lt;={edge.maxVehicleKg}kg
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Network Nodes */}
          {nodes.map((node) => {
            let fill = "#334155";
            let stroke = "#0f172a";
            let radius = 10;

            if (node.kind === "warehouse") {
              fill = "#0f766e";
              stroke = "#115e59";
              radius = 13;
            } else if (node.kind === "supplier") {
              fill = "#b45309";
              stroke = "#78350f";
              radius = 11;
            } else if (node.kind === "shelter") {
              fill = "#1d4ed8";
              stroke = "#1e3a8a";
              radius = 11;
            } else if (node.kind === "bridge") {
              fill = "#475569";
              radius = 9;
            }

            return (
              <g key={node.id} transform={`translate(${node.x}, ${node.y})`}>
                <circle cx="0" cy="0" r={radius} fill={fill} stroke={stroke} strokeWidth="2.5" />
                <text
                  x="0"
                  y={radius + 13}
                  textAnchor="middle"
                  fontSize="11"
                  fontWeight="700"
                  fill="#0f172a"
                >
                  {node.label.replace(" High School Shelter", "").replace(" Community Clinic", "").replace(" Relief Camp", "").replace(" Panchayat Hall", "").replace(" Riverbank Post", "")}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Text/Table Alternative for Screen Readers & Non-Visual Route Inspection */}
      <details style={{ marginTop: "10px" }}>
        <summary style={{ cursor: "pointer", fontWeight: 600, fontSize: "0.875rem" }}>
          Accessible Road &amp; Corridor Table ({edges.length} edges)
        </summary>
        <div className="table-wrap" style={{ marginTop: "8px" }}>
          <table>
            <thead>
              <tr>
                <th>Corridor</th>
                <th>From → To</th>
                <th>Status</th>
                <th>Travel</th>
                <th>Max Weight</th>
              </tr>
            </thead>
            <tbody>
              {edges.map((edge) => (
                <tr key={edge.id}>
                  <td>{edge.label}</td>
                  <td className="mono">
                    {nodeMap.get(edge.fromNodeId)?.label ?? edge.fromNodeId} →{" "}
                    {nodeMap.get(edge.toNodeId)?.label ?? edge.toNodeId}
                  </td>
                  <td>
                    <span
                      className={`pill ${
                        edge.status === "open"
                          ? "pill-ok"
                          : edge.status === "closed"
                            ? "pill-danger"
                            : "pill-warn"
                      }`}
                    >
                      {edge.status.toUpperCase()}
                    </span>
                  </td>
                  <td>{edge.travelMinutes} min ({edge.distanceKm} km)</td>
                  <td>{edge.maxVehicleKg} kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      {missions.length > 0 && (
        <div style={{ marginTop: "10px", display: "flex", flexWrap: "wrap", gap: "6px" }}>
          <span style={{ fontSize: "0.82rem", fontWeight: 600, color: "var(--text-muted)" }}>
            Highlight route on map:
          </span>
          {missions.map((m) => (
            <button
              key={m.id}
              type="button"
              className={`btn btn-sm ${selectedMissionId === m.id ? "btn-primary" : ""}`}
              onClick={() => onSelectMission(m.id)}
            >
              {m.id} ({m.status})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
