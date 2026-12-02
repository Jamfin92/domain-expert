# Walkthrough: mini-fullstack-react

> snapshot: <placeholder>

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.

Provider `sqlite-ddl`: 2 routes (2 with a handler), 2 journeys in 2 areas, 8 client calls (6 matched to a route), 4 components, 1 entities, 0 entity refs; calls followed to depth 4.
Provenance: routes 2 declared; client calls 6 of 8 matched (6 inferred); component attribution 6 declared, 1 inferred; components 4 inferred. Cite `inferred` facts as psq's inference, never as what the repo states.
Stack: languages typescript (declared; evidence: 7 .ts/.tsx files); frameworks react (declared; evidence: JSX/React components extracted), sqlite (declared; evidence: 1 SQLite DDL table(s)); kinds api (declared; evidence: 2 extracted HTTP route(s)), web (declared; evidence: 4 extracted UI component(s)); databases sqlite-ddl [sqlite] (declared; evidence: 1 SQLite DDL table(s)).

## How to read this

- A journey is one route followed from the client code psq saw calling it, through its handler and the methods psq resolved from that handler, to the entities those methods mention.
- `(inferred)` marks a link psq inferred (matched by name, path or reference walk); the repo never states it. `(declared)` marks one the code states. `(inferred component)` marks a component whose `source` is inferred.
- "touches" means the code mentions the entity by name, not that it reads or writes it.
- Limit: A walkthrough joins only facts psq extracted: where a journey stops (no caller, an unresolved call, the depth cut, an inline handler), psq stopped seeing, which is not proof the code stops there.

## Journeys by area

### `admin` (1 journey)

- `POST /api/admin/cards` — route at server.ts:25 (declared)
  - called from: Card (inferred component) at src/components/admin/Card.tsx:11, call at src/components/admin/Card.tsx:13 — attributed (declared), matched (inferred)
  - called from: Panel (inferred component) at src/components/admin/Panel.tsx:11, call at src/components/admin/Panel.tsx:13 — attributed (declared), matched (inferred)
  - handler: inline handler at server.ts:25 (psq does not follow calls inside it)
  - touches: none psq can see

### `cards` (1 journey)

- `GET /api/cards` — route at server.ts:30 (declared)
  - called from: Panel (inferred component) at src/components/admin/Panel.tsx:11, call at src/components/admin/Panel.tsx:14 — attributed (declared), matched (inferred)
  - called from: Panel (inferred component) at src/components/shop/Panel.tsx:6, call at src/components/shop/Panel.tsx:8 — attributed (declared), matched (inferred)
  - called from: no owning component, call at src/lib/boot.ts:5 — matched (inferred)
  - called from: Card (inferred component) at src/components/admin/Card.tsx:11, call at src/lib/save-card.ts:7 — attributed (inferred), matched (inferred)
  - called from: Card (inferred component) at src/components/shop/Card.tsx:11, call at src/lib/save-card.ts:7 — attributed (inferred), matched (inferred)
  - handler: inline handler at server.ts:30 (psq does not follow calls inside it)
  - touches: none psq can see

## Where the trail stops

- routes with no handler psq could name: 0
- client calls that match no route psq read (unmatched): 2
  - `GET /api/admin/stats` at src/components/admin/Panel.tsx:15
  - `GET /api/shop/wishlist` at src/components/shop/Card.tsx:13
- matched client calls attributed to no component (unattributed): 1
  - `GET /api/cards` at src/lib/boot.ts:5

## What psq cannot see

- psq reads declarations and source text only: it has no runtime data, so query counts, latency, row volumes and index usage are invisible.
- Relations read from raw DDL are `inferred` from column naming unless the DDL declares a FOREIGN KEY (`source: declared`); an inferred edge is psq's reading, not a constraint.
- Client calls through wrapper functions, concatenated URLs, non-literal URLs and baseURL-relative paths are not seen.
- A call is attributed only to the NEAREST component; class components and anonymous default exports are never attributed.

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.
