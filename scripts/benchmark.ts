import { performance } from "node:perf_hooks";
import { generateDeterministicPlan } from "../lib/domain/planning";
import { createSeededWorkspace } from "../lib/fixtures/flood-exercise";

function runCase(label: string, scaleFactor: number) {
  const ws = createSeededWorkspace();
  if (scaleFactor > 1) {
    const baseNodes = [...ws.nodes];
    const baseEdges = [...ws.edges];
    const baseReqs = [...ws.requests];
    for (let i = 1; i < scaleFactor; i++) {
      for (const n of baseNodes) {
        ws.nodes.push({ ...n, id: `${n.id}-s${i}` });
      }
      for (const e of baseEdges) {
        ws.edges.push({
          ...e,
          id: `${e.id}-s${i}`,
          fromNodeId: `${e.fromNodeId}-s${i}`,
          toNodeId: `${e.toNodeId}-s${i}`,
        });
      }
      for (const r of baseReqs) {
        ws.requests.push({
          ...r,
          id: `${r.id}-s${i}`,
          destinationNodeId: `${r.destinationNodeId}-s${i}`,
        });
      }
    }
  }

  const start = performance.now();
  const plan = generateDeterministicPlan(ws, { planId: `bench-${scaleFactor}` });
  const elapsedMs = Math.round((performance.now() - start) * 100) / 100;
  const memMb = Math.round((process.memoryUsage().heapUsed / (1024 * 1024)) * 10) / 10;

  console.log(
    `${label}: nodes=${ws.nodes.length}, edges=${ws.edges.length}, requests=${ws.requests.length}, missions=${plan.missions.length}, elapsed=${elapsedMs}ms, heapUsed=${memMb}MB`
  );
}

console.log(`ReliefGrid Deterministic Planner Benchmark (Node ${process.version}, ${process.platform} ${process.arch})`);
runCase("Small seeded case", 1);
runCase("Larger scaled case (10x)", 10);
