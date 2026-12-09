# ReliefGrid — LinkedIn Post Draft

> **Note:** Review and edit before publishing manually. Do not publish until your GitHub repo and deployed URL are live and verified.

---

For the **PromptWars x NIAT-Aurora** hackathon, I tackled the **Autonomous Emergency Response & Supply Chain Logistics Swarm** challenge by building **ReliefGrid** — an emergency logistics coordination and replanning workspace.

**The problem I focused on:**
During flood and disaster response, field conditions change faster than static delivery sheets. Coordinators don't just need an initial route plan — they need to know: *What changed since this delivery plan was approved, which approved deliveries are affected, and what feasible changes should be reapproved?*

**What ReliefGrid implements:**
- **Multi-stage coordination pipeline:** Intake, Risk, Supply, Route (bounded Dijkstra over road weight/vehicle constraints), Allocation (deterministic priority & deadline heuristic), Impact Comparison, and Operator Briefing.
- **Revision-guarded human approval:** Plans carry an operation revision (`basedOnRevision`), idempotency keys, and atomic stock reservations so stale plans cannot be approved and stock is never double-counted.
- **Disruption & partial-receipt workflows:** Closing a bridge or correcting warehouse stock immediately flags affected non-dispatched missions for review without silently altering en-route drivers, compares old vs. new routes side-by-side, and tracks actual received quantities separately from dispatched quantities.
- **Honest external context:** Integrates Open-Meteo modelled weather (clearly separated from synthetic exercise data) and optional server-side Gemini field-report extraction with a deterministic local-rules fallback.

**Built with:** Next.js (App Router), TypeScript, React, Zod, Vitest, and browser IndexedDB for a credential-free private simulation workspace.

#PromptWars #NIATAurora #EmergencyLogistics #SupplyChain #TypeScript #NextJS
