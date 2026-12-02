# Domain brief: mini-fullstack-react

> snapshot: <placeholder>

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.

Provider `sqlite-ddl`: 1 entities, 0 relations, 2 routes, 8 client calls, 4 components, 0 entity refs, 0 warnings.
Provenance: routes 2 declared; client calls 6 of 8 matched (6 inferred); component attribution 6 declared, 1 inferred; components 4 inferred. Cite `inferred` facts as psq's inference, never as what the repo states.

## Areas (districts by `single`)

- **all** (1): cards

## Entities and relations

- **cards** (server.ts) — 2 fields; no relations

## Routes

Groups: api (2)
- `POST /api/admin/cards` (server.ts:25) → server.<inline> (server.ts:25)
- `GET /api/cards` (server.ts:30) → server.<inline> (server.ts:30)

## Flow (route → handler → entities reached through resolved calls, depth ≤ 4)

- no handler reaches an entity psq can see
- 2 more routes have inline handlers: psq reads no calls inside an inline handler, so what they reach is unknown
- this graph carries no call edges: entities are those mentioned by name in the handler body only

## Client-call wiring

- **Card** (src/components/admin/Card.tsx:11)
  - `POST /api/admin/cards` (src/components/admin/Card.tsx:13) → POST /api/admin/cards
  - `GET /api/cards` (src/lib/save-card.ts:7) → GET /api/cards
- **Panel** (src/components/admin/Panel.tsx:11)
  - `POST /api/admin/cards` (src/components/admin/Panel.tsx:13) → POST /api/admin/cards
  - `GET /api/cards` (src/components/admin/Panel.tsx:14) → GET /api/cards
  - `GET /api/admin/stats` (src/components/admin/Panel.tsx:15) → no matching route
- **Card** (src/components/shop/Card.tsx:11)
  - `GET /api/shop/wishlist` (src/components/shop/Card.tsx:13) → no matching route
  - `GET /api/cards` (src/lib/save-card.ts:7) → GET /api/cards
- **Panel** (src/components/shop/Panel.tsx:6)
  - `GET /api/cards` (src/components/shop/Panel.tsx:8) → GET /api/cards
- 2 client calls match no route
- 1 client calls are attributed to no component

## Feature areas (from route paths) and how they lead into each other

- **admin** (route): 1 route (`POST /api/admin/cards`); entities: none mentioned directly; components: 2
- **cards** (route): 1 route (`GET /api/cards`); entities: none mentioned directly; components: 2
- **admin** → **cards** (calls-route): src/components/admin/Card.tsx#Card -> GET /api/cards (src/components/admin/Card.tsx:11, server.ts:30); src/components/admin/Panel.tsx#Panel -> GET /api/cards (src/components/admin/Panel.tsx:11, server.ts:30)
- an area's entities are those its handlers mention directly by name; the Flow section follows calls

## Hot spots

Most-mentioned entities (mentions by name, not call sites):
- no entity refs

Methods touching the most entities (at least 2; line is the first mention, not the declaration):
- none

Most-connected entities by relations:
- none

Entities with no relations: cards

## Coverage

- entities: complete (readers sqlite-ddl; roots .; 7 files)
- relations: none-found (readers sqlite-ddl; roots .; 7 files) — no relationship inferred among 1 tables
- shapes: none-found (readers ts-shapes; roots .; 7 files) — no interface, type alias, enum or zod schema among 7 TypeScript files
- routes: complete (readers express-routes; roots .; 7 files)
- clientCalls: complete (readers client-calls; roots .; 7 files)
- components: complete (readers components; roots .; 7 files)
- entityRefs: not-read — no TypeScript reader for entity refs
- calls: not-read — no TypeScript reader for method calls
- pairing: not-read — no shapes to pair against the entities
- basis: 0 .cs (0 under test paths), 0 .csproj (0 under test paths), 7 .ts/.tsx (0 under test paths); package.json no; tsconfig.json no

## Warnings and what psq cannot see

- extraction produced no warnings
- cannot see: psq reads declarations and source text only: it has no runtime data, so query counts, latency, row volumes and index usage are invisible.
- cannot see: Relations read from raw DDL are `inferred` from column naming unless the DDL declares a FOREIGN KEY (`source: declared`); an inferred edge is psq's reading, not a constraint.
- cannot see: Client calls through wrapper functions, concatenated URLs, non-literal URLs and baseURL-relative paths are not seen.
- cannot see: A call is attributed only to the NEAREST component; class components and anonymous default exports are never attributed.

> Every claim must cite a graph fact (file:line); say "psq cannot see this" rather than guess.
