# ReliefGrid

> **What changed since this delivery plan was approved, which deliveries are affected, and what feasible changes should the coordinator approve?**

## 1. Chosen Vertical & Challenge

- **Challenge:** Autonomous Emergency Response & Supply Chain Logistics Swarm (PromptWars x NIAT-Aurora)
- **Vertical:** Humanitarian & disaster-response supply chain coordination.

## 2. Persona & Problem

- **Primary user:** A logistics coordinator at an NGO, district operations room, or emergency-logistics provider, supported by simulated roles for Warehouse Operator, Field Reporter, and Driver.
- **Operational gap:** Field conditions (bridge closures, damaged stock, vehicle breakdowns, duplicate requests) change after a delivery plan is approved. Coordinators need an explicit link between **changed evidence**, **affected approved commitments**, **revised feasible plans**, and **auditable human reapproval**.

## 3. Approach & Logic

- **Multi-agent pipeline (`lib/agents/orchestrator.ts`):**
  1. **Intake Agent (`lib/integrations/gemini.ts`):** Converts raw field messages into an editable structured proposal (server-side Gemini when `GEMINI_API_KEY` is set, or deterministic local rules when disconnected).
  2. **Risk Agent (`lib/domain/planning.ts`, `lib/domain/impact.ts`):** Flags closed/restricted/conflicting roads and aging observations (>180 min).
  3. **Supply Agent (`lib/domain/reservations.ts`):** Enforces `available = usableQuantity - activeReservations`, excludes unconfirmed/expired lots, and detects stock corrections below reserved levels.
  4. **Route Agent (`lib/domain/routing.ts`):** Bounded Dijkstra shortest-path search over an adjacency list respecting vehicle weight/type limits, including repositioning + 25 min handling + delivery.
  5. **Allocation Agent (`lib/domain/planning.ts`):** Deterministic heuristic ordering open requests by `priority -> deadline -> requestId`, tracking sequential vehicle availability to prevent overlapping trips, and reporting unmet demand honestly (`no_confirmed_stock`, `unreachable`, `missed_deadline`, `capacity`).
  6. **Impact Agent (`lib/domain/impact.ts`):** Marks affected non-dispatched missions `requires_review` without silently altering en-route (`dispatched`/`arrived`) drivers, and generates a side-by-side plan diff.
  7. **Briefing Agent (`lib/domain/planning.ts`):** Produces an operator-readable summary grounded in validated structured results.

## 4. Local Setup

Prerequisites are Node.js 24 LTS, npm, and Git. Verified runtime is Node 24.13.1. The stack is Next.js 15 App Router, React 19, strict TypeScript, Zod 4, IndexedDB and Vitest 5.

1. Clone the public repository and enter its folder.
2. Run the commands below. The lockfile fixes the resolved dependency tree.
3. Optionally copy .env.example to .env.local and set GEMINI_API_KEY for server-side extraction. GEMINI_MODEL selects its model. Default is gemini-2.5-flash. Briefing and planning run deterministically.
4. Open the local URL. Server credentials belong in ignored local files or Vercel environment settings.


```bash
npm ci
npm run dev
```

- Open `http://localhost:3000`. The seeded **Vijayawada Flood Exercise (Synthetic Training Data)** loads automatically into private browser IndexedDB. Click **Reset Demo** at any time to restore Revision 1.
- See [docs/demo-script.md](docs/demo-script.md) for the complete 3-minute walkthrough.
- **Checks:**
  - `npm run typecheck` — TypeScript strict check
  - `npm test` — Vitest unit & API integration suite (56 tests)
  - `npm run benchmark` — Deterministic planner timing & heap benchmark
  - `npm run build` — Next.js production build
  - `npm run check:submission` — Single-branch, size, and secret hygiene check

## 5. Assumptions

- Item weights (`ITEM_WEIGHT_KG`) and handling time (`25 min`) are centralized in `lib/domain/constants.ts`.
- Route graph uses synthetic regional distances/travel times (not live GPS navigation).
- Evidence older than `180 min` and vehicle positions older than `120 min` relative to `scenarioTime` are flagged stale.
- Sequential multi-trip vehicle scheduling is enabled; overlapping missions on the same vehicle are prevented.
- Credential-free demo mode uses private per-browser IndexedDB (`lib/storage/browser-demo.ts`), not shared multiuser server storage.

## 6. Practical Usability & Honest Labels

- **Works now:** Full request -> plan -> atomic approval -> bridge closure / stock correction -> impact review -> replan -> dispatch -> partial receipt workflow, JSON export/import validation, Open-Meteo modelled weather, and local-rules field intake.
- **Synthetic vs. live:** All shelters, warehouses, stock, vehicles, and road statuses are labelled **SYNTHETIC TRAINING DATA**. Open-Meteo weather is labelled **Modelled Weather** and never used alone to infer road passability.
- **Gemini:** Shows **Local rules active; Gemini not connected** unless `GEMINI_API_KEY` is configured server-side.

## 7. Vercel Setup

See [docs/vercel-deployment.md](docs/vercel-deployment.md). The PDF and latest dashboard label specify Cloud Run. The participant chose Vercel, and organiser acceptance of this host remains unconfirmed.

## 8. Evaluation Evidence

See [docs/evaluation-evidence.md](docs/evaluation-evidence.md) for the full mapping of all six criteria to code, tests, and measured results.

## Reliability improvements

Supply, fleet and mission views live in focused components. Operational mutations validate inputs in the domain layer, covering browser actions as well as HTTP requests. Dispatched stock has an active reservation, confirmed unexpired inventory and an available vehicle. A vehicle can serve one dispatched/arrived trip at a time. Missions awaiting disruption review require a revised approval. Mission progress increments the operation revision to invalidate older proposals.

Field intake preserves each newly confirmed duplicate report with its own source and timestamp. Local extraction keeps unnamed bridges unresolved, recognizes impassable roads, and extracts explicit quantities with units. Gemini requests use a connected abort signal for the configured timeout. Private browser saves compare the previous workspace and write within one IndexedDB transaction, rejecting stale writes from overlapping actions or tabs.

Keyboard support includes ArrowLeft/ArrowRight/Home/End navigation across tabs, labelled tab panels, dialog focus containment, Escape and focus restoration. The demo remains an isolated synthetic exercise. Operational deployment with shared users requires authenticated durable storage and field validation.

## Architecture and failure recovery

Browser UI -> schema-validated API -> deterministic orchestration -> updated workspace -> IndexedDB compare-and-save transaction -> UI. Domain mutations transform snapshots. Failed imports and approvals leave the original snapshot intact. A concurrent browser save fails before committing.

Planning and approval read at most 1,000,000 request bytes, extraction 16,384 bytes, and import 512,000 bytes, including streamed bodies. Invalid JSON returns 400, import contract errors 422, oversize bodies 413, stale approvals 409, and planning budget exhaustion 422. The workspace schema caps 500 nodes, 2,000 edges, 200 requests, 200 lots and 50 vehicles. The planner stops at 50,000 candidate evaluations, 500 proposed missions or 250,000 cumulative graph elements searched. Identical routes are cached within each plan. These bounds suit a regional operation.

On the Evidence tab, paste request/road-update JSON, validate it, review it, then confirm application. Every record passes domain validation before the completed batch is saved. Unknown references reject the batch. Export saves a full snapshot for manual backup. The import form accepts report batches defined by importPayloadSchema.

## Company deployment considerations

| Consequence | Implemented protection | Required before shared commercial use |
| --- | --- | --- |
| Incorrect or outdated instructions | Human confirmation, revision conflicts, assignment recalculation, affected-mission review and delivery receipts | Verified field sources, operating procedures and live routing validation |
| Loss or concurrent edits | Transactional IndexedDB saves and snapshot export | Authenticated shared database, tested backups and recovery |
| Excessive computation or API spending | Byte, schema and planner budgets, provider timeout and deterministic fallback | Shared rate limits, access control and provider quotas before connecting a public Gemini key |
| Untrusted field text or extracted quantities | Schema validation, bounded integers, editable preview and explicit commit | Authoritative server records, tenant roles and audit retention |

The shipped experience is a synthetic training exercise with user-entered reports, real browser persistence and modelled weather integration. It demonstrates decision support with a simulated scenario clock. Role selection represents a training persona. It does not authenticate a user. Live Gemini extraction requires a configured key and has not been verified without one.

The official public Vision guide describes evaluators assigning scores and optional feedback. Event-specific RAG screening, hidden-test percentages, exact scoring weights and a guaranteed score cannot be established from that guide. [Hack2Skill evaluator guide](https://docs.hack2skill.com/vision-by-h2s/vision-for-evaluators/initiative-evaluator-scoring)
