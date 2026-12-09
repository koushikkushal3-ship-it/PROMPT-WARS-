# ReliefGrid — Guided 3-Minute Demo Script

**Important:** All facilities, stock quantities, vehicles, and road conditions in the seeded Vijayawada flood-response exercise are **synthetic training data**.

1. **0:00–0:30 — Operation Overview & Context**
   - Open the app (`Operation Overview` tab). Point out the `SYNTHETIC TRAINING DATA` badge, `Private Browser Demo (IndexedDB)` label, `Rev 1` indicator, and the separated `Live Weather Context (Open-Meteo)` card.
   - Inspect the schematic network map (2 confirmed warehouses, 1 unconfirmed supplier at Mangalagiri, 3 vehicles, 5 shelter requests, and Prakasam Barrage Bridge).

2. **0:30–1:00 — Generate & Approve Baseline Plan**
   - Click **Generate Plan**.
   - Switch to **5. Plans & Missions** to inspect proposed allocations, routes, handling time, and any remaining unmet demand.
   - Click **Approve Plan (Rev 1)** to atomically reserve stock and assign vehicles.

3. **1:00–1:45 — Disruption: Bridge Closure & Impact Detection**
   - Return to **1. Operation Overview** (or open **Add Field Report** to test the Intake Agent).
   - Click **1. Close Prakasam Bridge**. Notice the operation increments to `Rev 2`, the bridge turns dashed red (`CLOSED`) on the map, and approved missions using that bridge are immediately flagged `requires_review`.

4. **1:45–2:20 — Replan, Side-by-Side Comparison & Reapproval**
   - Click **Generate Plan** at `Rev 2` and open **5. Plans & Missions**.
   - Show the **Side-by-Side Comparison** table explaining which routes detoured via the NH-16 Northern Bypass, ETA changes, and why any stale `Rev 1` approval is blocked.
   - Click **Approve Plan (Rev 2)** to atomically supersede old reservations without double-counting stock.

5. **2:20–3:00 — Stock Correction, Duplicate Linking & Partial Delivery Receipt**
   - Trigger **2. Stock Correction (Water -> 60)** to show honest conflict detection (or **3. Link Duplicate Report (ev-8)** to show demand is not doubled).
   - In **5. Plans & Missions**, advance a mission through `Mark Ready -> Dispatch -> Mark Arrived`, enter a partial received quantity, and click **Confirm Receipt**.
   - Open **6. Evidence & Audit** to show the complete timestamped audit trail with local integrity hashes.
