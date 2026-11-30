# Collaborative 3D Room Planner: Project Documentation

Revised Oct 21, 2026 · @Mario

The original draft (Oct 12, 2026) is kept in `docs/ProjectDescription.original.md`. The changes are itemised in `docs/design-changes.md`, and the fit-checking rules are specified in `docs/constraint-engine-spec.md`.

## Overview

This is a web app where roommates plan a dorm or room together. They build a scale model of the space, bring in furniture from product links with real dimensions and a recognisable 3D appearance, and arrange it with automatic fit and clearance checks. *(Working title; rename as needed.)*

It is a **personal, non-commercial project** that real roommates will use. v1 must be functional first, measurable, and easy to use. Optional features come after v1.

The app's value comes from a deterministic engine (geometry, constraints, real-time sync). AI only helps: it reads product pages and produces a visual model of an item. **AI may decide what an item looks like, never how big it is.** Every placement and fit result therefore comes from confirmed dimensions and can be trusted and verified.

## Problem and goals

Designing a shared room is hard because roommates disagree, measurements are guesswork, and it is easy to buy furniture that does not fit. Most planning tools are single-user, work only in 2D, or draw from fixed catalogs that do not include the items people actually find.

**Goals**

- Let several roommates edit one room at the same time and agree on a layout.
- Let users bring in furniture they find online, with trustworthy dimensions and an appearance that resembles the real product.
- Catch physical problems before purchase: items that do not fit, block a door swing, cannot open their drawers, or leave too little walkway.
- Stay easy to use: importing an item should feel close to pasting a link, and setting up a room should take minutes.
- Cost nothing to run: a **$0 recurring budget**, with no credit card on file anywhere.

**Non-goals (for now)**

- Photorealistic rendering or AI-generated interior design. Models need to be visually useful (silhouette, major components, proportions, color), not perfect.
- A native mobile app, or full mobile editing. Small screens can view a room.
- Commercial use. Licenses are tracked so this can be revisited later.
- A layout optimizer, ranked voting, a browser extension, automatic wall extraction, furniture recognition, sketch-to-model input and outlet-reach validation. All are deferred (see Roadmap).

## Users and key scenarios

The primary users are students sharing a dorm or apartment, starting with UCI housing. The secondary audience is anyone furnishing a small space with others.

1. **Set up the room.** One roommate picks a UCI room template, or draws the room by hand or over an uploaded floor plan, then checks it. They invite the others with a link.
2. **Find furniture.** Each roommate pastes product links. The app extracts what it can, asks them to confirm dimensions and variant, and adds the item to the room's shared catalog.
3. **Arrange it in 3D.** The room is drawn once in 2D. Furniture is then placed and arranged in the 3D planner, which they can also walk through, with fit and clearance warnings throughout.
4. **Agree on a layout.** Everyone edits the same live room. Anyone can save a snapshot as an option, and roommates 👍 the ones they like.
5. **Buy with confidence.** The final layout doubles as a shopping list with sizes and costs, leaving out furniture the room already provides.

## Features

| Feature | What it does |
| --- | --- |
| Room setup | A manual editor (rectangle with push and pull walls, doors, windows, obstacles), a floor plan underlay with scale calibration and wall tracing, and a template library seeded from UCI layouts and their provided furniture. |
| 2D room builder | Draws the room: right-angled walls, doors, windows and fixed obstacles. Outlets are not tracked. |
| 3D planner | The main editor: add, drag, rotate and snap furniture to walls in 3D, with errors and warnings drawn on the floor. A drop that creates a new error is rejected. |
| Walkthrough | First-person preview (WASD and mouse on desktop). Preview only, no editing. |
| Furniture catalog | A shared panel of imported items and provided furniture, filterable by size, price and whether the item fits the room. |
| Constraint checks | Advisory warnings in real time: collisions, door swing, drawer and door clearance, chair space, walkway width and low clearance. Includes lofted beds, stacking and wall-mounted shelves. Warnings never block placement. |
| Real-time collaboration | Roommates edit one live room with presence cursors and undo. |
| Snapshots and 👍 | "Save as option" freezes the room. Roommates can switch between snapshots, restore one (the current state is saved first) and react with 👍. |
| Furniture import | Paste a product URL, then confirm. A screenshot fallback applies when extraction fails. |
| Model generation | A local worker produces a product-specific 3D model in the background. The user accepts it, regenerates it, or keeps the placeholder. |
| Shopping list | Exports the chosen layout as a list of items, sizes and total cost. |

## Room setup

A room is an **axis-aligned polygon** of walls: start from a rectangle, then push or pull wall segments to make an L-shape or a nook. It also holds:

- **Doors** with hinge side, swing direction and whether they are an entrance
- **Windows** with sill height
- **Obstacles** (radiators, columns) as boxes
- **A single ceiling height**

Furniture the school provides is a normal, **movable** catalog item flagged `provided`, which the shopping list leaves out.

Rooms can be created in three ways, in build order. Each ends in a confirm step, because the manual editor is the correction tool for all of them.

1. **Manual editor.**
2. **Plan underlay:** upload an image, draw one line of known length to set the scale, then trace walls with snapping clicks. This is deterministic and works with any plan.
3. **Templates:** a library of UCI dorm layouts and provided furniture. Templates store derived geometry and link to UCI's published pages instead of rehosting their images. Any finished room can be saved as a template.

Room geometry carries a confidence level: `verified` (taken from an authoritative source), `user-confirmed`, or `estimated`. Fit results that depend on unconfirmed geometry are shown as unconfirmed.

## Furniture import pipeline

```
paste URL ──▶ best-effort extraction ──▶ complete? ──yes──▶ confirm dimensions + variant ──┐
                                            │ no                                           │
                                            ▼                                              ▼
                              upload screenshots/images ──▶ confirm dimensions + variant ──▶ ProductImport record
                                                                                            │
                                                  ┌─────────────────────────────────────────┤
                                                  ▼                                         ▼
                                     placed immediately as collision solids      GenerationJob queued (async)
                                     + product image + "model generating"                    │
                                                                                             ▼
                                                    local worker generates ──▶ optimise ──▶ user: Accept / Regenerate / Keep placeholder
                                                                                             │ Accept
                                                                                             ▼
                                                                      cached by product variant, reused by everyone
```

- **Extraction** reads the title, images, variant, price and dimensions from the page where it can. Many retailers block server-side fetching, so failure is expected and the screenshot path is a normal flow, not an error.
- **Dimensions come from the listing or the user, never from a model.** Missing measurements are requested, not guessed. Each value records its source: `listing`, `user-confirmed` or `template-default`.
- **A common `ProductImport` interface** means any source (URL fetch, upload, and later a browser extension) produces the same normalised record. The 3D pipeline only consumes that record.
- **The item is placeable at once.** Its collision solids come from the confirmed dimensions and a category template, never from the generated mesh. Until a model is accepted, the item shows the product image and a clear placeholder state.
- **Caching.** The product and its accepted model are stored once per product variant and reused across rooms and roommates. Regeneration is capped.

## Role of AI

AI assists the user but never decides geometry, because the fit checker is only useful if sizes are correct.

**Built by the engine (deterministic)**

- Scaled 2D and 3D editor, snapping and collision detection
- Door-swing, clearance, walkway and low-clearance rules
- Real-time sync and conflict handling
- Snapshots

**Where AI helps (user-reviewed)**

- Reading dimensions, variant and item type from a product page or screenshots (best effort)
- Generating a product-specific visual model from the listing images
- Later: describing a room in plain language, auto-extracting walls from a plan, and explaining why one layout is better

**Rules**

- The generated mesh is fitted into the confirmed bounding box. It never determines dimensions or collision geometry.
- Any AI output is shown to the user before it counts. A generated model is only treated as "the item" once the user accepts it.
- Every item carries an **appearance badge**: *Manufacturer model* (an official model whose license permits use), *AI-reconstructed* (an approximation) or *Placeholder*. A poor generation is never passed off as faithful.

## Constraint engine

Fit checking is a pure TypeScript package with no UI code, so a future mobile app can reuse it. It is fully specified in `docs/constraint-engine-spec.md`. In summary:

- **Items are solids:** a few simple boxes per item, generated by a category template (a desk is a top slab plus pedestals, a loft bed is a raised platform, a chair is a seat plus a back). Space under furniture emerges from the gaps between solids, and one collision rule covers tucked chairs, items under lofts and knee space.
- **Usability is separate from collision.** Each item also has clearance zones (drawers, wardrobe doors, seating, bed access). A tucked chair is not a collision, but a bed standing in the desk's seating zone makes the desk unusable.
- **Two layers, never mixed:** *physical* issues (collision, low clearance, out of room, unsupported, shelf across an opening) and *access* issues (blocked clearance, conflicting drawer zones, blocked door, narrow walkway).
- **Advisory only.** Nothing prevents placement.
- **Provenance everywhere.** A result computed from an unconfirmed dimension is labelled unconfirmed, including passes.
- **Deterministic and data-driven,** with no special-case rule per furniture pairing, and a required test suite of 49 cases.

## Architecture and tech stack

```
Browser (Vite + React SPA, static)
  ├─ 2D editor ─┐
  ├─ 3D view ───┼─▶ shared Yjs room document ─▶ SyncProvider ─▶ Supabase Realtime Broadcast
  └─ walkthrough┘             │                                         │
                              ▼                                         ▼
                   constraint-engine package                  room_updates (Postgres)
                   (pure TS, no UI)                            + periodic compaction

Supabase Free:  Auth · Postgres · Storage (optimised models, thumbnails)
Local worker (your Mac):  watches generation_jobs ─▶ image-to-3D ─▶ optimise ─▶ upload ─▶ ModelAsset
```

- **Front end:** TypeScript, React, Three.js through React Three Fiber, glTF models. A static single-page app.
- **Hosting:** Vercel Hobby (personal, non-commercial use), with Cloudflare Pages or GitHub Pages as fallbacks.
- **Auth, database and storage:** Supabase Free. Magic-link or Google sign-in, Postgres for users, rooms, catalog and snapshots, and Storage for models.
- **Real-time sync:** Yjs over Supabase Realtime Broadcast, behind a `SyncProvider` interface so a dedicated WebSocket relay can replace it later. Updates are appended to a `room_updates` table and compacted periodically, so each client persists its own changes.
- **Generation:** a worker on the developer's machine (Apple M3 Pro, 36 GB) takes jobs from a `generation_jobs` queue. TRELLIS.2 through a community MPS port is the lead candidate, with TripoSR as a faster fallback. Both are pending the M0 evaluation. The generation backend is replaceable, so a different local model or a hosted API can be swapped in without changing the app. The M3 Pro is the baseline hardware.
- **Everything works offline from generation:** room editing, fit checking and collaboration never depend on the worker.

**Cost and quota safeguards**

- No credit card on file anywhere, and no paid service or automatic billing without the owner's explicit approval. Each signup will be tried and abandoned if it asks for a card.
- A paid or hosted generation option is raised only if local generation proves unreliable, defined as a job success rate under 90% or a median time to a finished model over 30 minutes while the worker is online, measured on the evaluation set.
- Supabase Free restricts rather than bills: after a grace period, quota overruns can lead to a read-only database, blocked uploads or HTTP 402 responses. The app shows a clear "changes not saved" banner instead of failing silently.
- Supabase pauses a free project after 1 week of inactivity. Someone has to restore it from the dashboard.
- Realtime is limited to 100 messages per second. In-progress drags are sent as throttled ephemeral presence (about 15 Hz), and positions are written to the Yjs document on drop.
- Free egress is 5 GB per month. Optimised models (**about 2 MB or less each**) are served from content-hashed immutable URLs so browsers cache them, and storage and egress usage are tracked.

## Access and roles

- **Accounts are required** to join or edit a room (magic link or Google sign-in, no passwords).
- **Invite links** expire after 7 days and can be revoked.
- **Roles:** *owner* (manage members, rename or delete the room) and *editor* (everything else, including restoring snapshots).
- **An optional read-only share link** lets people outside the room view it, without presence or edit controls.
- Rules are enforced in Postgres row-level security and Realtime channel authorization, not only in the UI.

## Data model

The relational database holds accounts, catalog and metadata. **Live room state, including all placements, lives in the shared Yjs document.**

| Entity | Key fields |
| --- | --- |
| User | id, name, email |
| Room | id, owner, name, template of origin, validation options (walkway minimum and similar) |
| Room member | room, user, role (owner or editor) |
| Invite | room, token, expires at, revoked |
| Room geometry (inside the Yjs doc) | outline polygon, ceiling height, doors, windows, obstacles, geometry basis (`verified`, `user-confirmed`, `estimated`) |
| Room updates | room, Yjs update blob, created at (compacted periodically) |
| Snapshot | id, room, name, author, frozen Yjs state, created at |
| Snapshot reaction | snapshot, user (👍) |
| Product import | id, source URL, retailer, title, variant, price, images/thumbnails, extraction status, normalised dimensions with a source per value |
| Furniture item | id, product import, category, `provided` flag, template parameters (each with a source), appearance status |
| Placement (inside the Yjs doc) | item, position, rotation, base (floor, on an item, or wall mount) |
| Generation job | id, product variant, status, attempts, worker, timings, error |
| Model asset | id, product variant, storage path, triangle count, size, appearance badge, accepted by, **provenance** |
| Room template | id, building, room type, derived geometry, provided furniture, source links, geometry basis |

**Model provenance** (stored for every cached model) separates the licenses for each layer instead of treating them as one:

- `generator`, `generatorVersion`
- `licenses`: `code`, `weights`, `dependencies[]`, `sourceAssets[]`, `output`, each with a name, URL and verification date
- `sourceModel` and source URLs, `attribution`, `restrictions[]`
- `status`: `ok`, `unclear` or `prohibited`, set to the worst of its layers

Every furniture parameter records where it came from (listing, user-confirmed or template default), so the interface can show a confidence indicator and the engine can mark results as unconfirmed.

## Roadmap and milestones

Phases are in build order and not tied to dates. Each milestone is useful on its own.

| # | Milestone | You can… |
| --- | --- | --- |
| **M0** | **Spikes** (time-boxed): no-card signups for each service; a Realtime latency prototype; the 20-product image-to-3D evaluation with license checks; a review of how usable UCI floor plans are | Make go or no-go decisions with data |
| **M1** | **Constraint engine package** built against the spec's required tests | — (library only) |
| **M2** | **2D room builder:** draw and edit the room, save and export | Model your real room |
| **M3** | **3D planner and walkthrough:** typed-dimension items as placeholders, live errors and warnings, performance budgets | Plan your real room alone |
| **M4** | **Collaboration:** auth, invites, Yjs sync, presence, snapshots with 👍 | Plan it with roommates |
| **M5** | **URL import** with the screenshot fallback and a confirm step | Add real products by link |
| **M6** | **Generation worker,** the acceptance step, caching and provenance | See your actual desk, not a placeholder |
| **M7** | **Plan underlay with tracing, plus UCI templates** | Set up a room in minutes |
| **M8** | **Shopping list,** polish and a metrics/admin page | Buy with confidence |

The core value (plan a real room together with trustworthy fit checks) exists at M4.

**v1 is done** when you and your roommates have planned your actual UCI room with the app and every metric below has a measured value.

**After v1 (optional):** browser extension (once import failure data justifies it), automatic wall extraction from plans, furniture recognition, outlet-reach validation, sketch-to-model input, a layout optimizer, mobile editing, and UCI research computing for batch generation (only with confirmed access and permitted use).

## Success metrics

Targets are left blank on purpose; fill each in from real measurements as the project is built.

**Core metrics (hard requirements for v1).** These eight must each have a measured value, with the benchmark or test that produced it committed to the repo so the results can be reproduced and cited (the project is also a portfolio piece for software engineering internships).

| # | Metric | How to measure | Target |
| --- | --- | --- | --- |
| 1 | Sync latency | p50 and p95 milliseconds between two and three roommates' edits over Realtime Broadcast | |
| 2 | Frame time | p95 frame time and FPS on an integrated-graphics laptop, with N generated models | |
| 3 | Fit-checker accuracy | Precision and recall per rule against 5 to 10 real rooms built from tape-measured furniture | |
| 4 | Convergence correctness | Randomised test with N simulated clients making concurrent edits; all clients must end in an identical state | |
| 5 | Import success | Extraction success rate per retailer, and the share of imports needing the screenshot fallback | |
| 6 | Generation quality | Acceptance rate, plus dimension drift between the raw mesh's bounding box and the confirmed dimensions | |
| 7 | Usability | System Usability Scale (SUS) score with roommates, once per milestone | |
| 8 | Room setup time | Time to a confirmed room by template, underlay trace and manual build | |

**Additional metrics.**

| Metric | How to measure | Target |
| --- | --- | --- |
| Rendering performance | Frames per second with N generated models on an integrated-graphics laptop, before and after optimisation | |
| Sync latency | p50 and p95 milliseconds between two and three roommates' edits over Realtime Broadcast | |
| Concurrent editors | Number of simultaneous users tested without conflicts | |
| Constraint validation speed | Time to validate a full room of N items, and walkway recomputation time | |
| Constraint test coverage | Coverage on the constraint package, and the share of the required test cases passing | |
| Dimension extraction accuracy | Share of a sample of about 100 listings where extracted dimensions match the real spec | |
| URL import success | Extraction success rate per retailer, share needing the fallback, time from paste to confirmed item | |
| Generation quality | Over about 20 products: resemblance, silhouette, major components and proportions (1 to 5), and the share of users who Accept | |
| Generation speed and reliability | Time per model on the M3 Pro, job success rate | |
| Model size | Triangle count and file size per model after optimisation (budget about 2 MB) | |
| Free-tier headroom | Storage, egress and Realtime message usage against quotas | |
| Room setup time | Time to a confirmed room from a template, an underlay trace and a manual build | |
| Real usage | Number of real users or rooms planned | |

## Risks, constraints and open questions

| Risk | Mitigation |
| --- | --- |
| Retailers block server-side fetching or prohibit scraping | Best-effort extraction only. The screenshot and manual-confirm path is a normal flow. Failure rates are measured and decide whether a browser extension is worth building. |
| Dimensions missing or wrong on a listing | Show a confidence indicator, ask for missing values instead of guessing, and let the user correct a value in one click. |
| Generated models look wrong or distort when fitted | The mesh never drives dimensions or collision. The user compares it with the listing and chooses Accept, Regenerate or Keep placeholder. Only accepted models are cached. Non-uniform fitting distortion is measured in the evaluation. |
| Free generation is too slow or the Mac is offline | Generation is asynchronous and optional. Items are fully usable as placeholders. A measured reliability threshold decides whether to bring paid options to the owner for approval. |
| Model and tool licenses (code, weights, dependencies, outputs, input images) are unclear or restrictive | The project is non-commercial. Licenses are recorded per layer for every model and flagged `unclear` or `prohibited`. Hosted services are checked for how they treat uploaded images and generated outputs. |
| Floor plans or room data from UCI are incomplete or imprecise | Templates store derived geometry with a confidence level and require the user to confirm before fit checking relies on them. UCI's images are linked, not rehosted. |
| Realtime Broadcast is too slow or hits its message limit | Throttle drag presence, commit on drop, measure p50 and p95, and keep sync behind `SyncProvider` so a dedicated relay can replace it (only with the owner's approval if it needs a card). |
| Supabase pauses or restricts the free project | Per-client persistence, a visible "changes not saved" banner, a usage page, and a documented restore step. |
| 3D performance on low-end laptops | A triangle and texture budget per model, level-of-detail variants, instancing and lazy loading. |
| Unfamiliar or wrong clearance defaults produce misleading warnings | Category templates expose a few confirmable parameters (knee height, loft clearance, drawer depth). Results that rely on defaults are marked unconfirmed. |

**Open questions**

- [ ] What is the project's final name?
- [ ] How is change history presented: Yjs undo only, or a visible activity log?
- [ ] What does the shopping list need beyond items, sizes and costs, for example a per-roommate split of who buys what?
- [ ] Which UCI rooms and furniture sets should be the first templates, and what do UCI's published plans provide in the way of dimensions?
- [ ] Which candidate generator wins the M0 evaluation, and are its layered licenses acceptable for this project?
