# Recipe demand vs. purchase quantities — design

Date: 2026-08-09
Issue: https://github.com/ErikHellman/dinner-planner-assistant/issues/5

## Problem

The shopping list mixes recipe requirements with purchasable quantities and
renders values nobody can act on: `kycklingbuljong · 2.5 förp`,
`vitvinsvinäger · 1.67 påse`. Two distinct causes:

1. Linas recipes measure many ingredients in meal-kit sachet units (`förp`,
   `påse`, `burk` — 587 ingredient lines across the database). Scaling to a
   serving count multiplies them into fractions. These units describe Linas'
   pre-portioned bags, not anything sold at Willys.
2. The Inköpslista renders the aggregated demand as if it were the thing to
   buy, and nothing in the UI relates demand to what was actually bought
   (integer packages of a known size) or shows the surplus.

## Goals (mirroring the issue's acceptance criteria)

1. The plan stores and displays the exact aggregated recipe requirement.
2. Product matching displays the selected product's package size.
3. The quantity to purchase is always a whole number of packages or sellable
   units; weight-priced products are handled separately.
4. The UI shows required amount, bought amount and surplus/shortfall where
   they differ and are comparable.
5. Unit conversions are explicit; no fractional packages anywhere.
6. Pantry staples stay out of the purchase view.
7. Tests cover weight, volume, count, packages and sachet units.

## Non-goals

- No plan-document schema change. Required/bought/surplus is fully derivable
  from data the plan already stores (`shoppingList.items[].amounts` +
  `willysCart.lines` + `willysCart.coverage`), so old plans get the feature
  retroactively and there is no migration or backfill.
- No fuzzy ingredient→product matching. Coverage stays the only link.
- No attempt to invent package contents the data does not state (e.g. how
  many cubes a bouillon pack holds when neither displaySize nor the product
  name says).

## Design

### 1. Aggregation: convert embedded sachet sizes (`aggregate.ts`)

96 of the 587 sachet lines embed their real size in the ingredient name
("vitvinsvinäger 15ml", "räkor (300g)", "svarta bönor, 380g"). When the unit
is `förp`/`påse`/`burk` and the name matches
`/(\d+(?:[.,]\d+)?)\s*(ml|cl|dl|l|g|kg)(?![%\p{L}])/iu`, the amount is
converted: volume sizes into the existing merged ml bucket, mass sizes into
the gram bucket. Verified against the whole database: every digit-bearing
sachet name converts correctly, zero false positives, and names without an
embedded size (kycklingbuljong…) are untouched — their exact fractional
demand (`2.5 förp`) is retained, because that IS the exact aggregated
requirement; the fix for those is presentation (below), not rounding.

This turns the issue's literal example `vitvinsvinäger · 1.67 påse` into
`25 ml` (0.33 påse × 15 ml × scaling) — an explicit, testable conversion.

### 2. Pure purchase module (`src/lib/plans/purchase.ts`)

Client-shared like `coverage.ts` (type-only imports from `$lib/server`).

- `parsePackageSize(displaySize, productName)` →
  `{ mass?: grams, volume?: ml, count?: number, approximate: boolean }`.
  Parses every number+unit pair (g/kg/ml/cl/dl/l/p/pack/st) so `6p/3l` yields
  both count 6 and volume 3000; `380/230g` yields mass 230 (the number
  directly attached to the unit); a `ca`/`ca:` prefix marks the size
  approximate; comma decimals accepted. Falls back to `N-pack` in the product
  name for count (covers "Tortilla … 8-pack" whose displaySize only says
  `320g`). Unparsable → empty result, never a guess.
- `summarizePurchase(item, coveringLines)` → per covering cart line a bought
  quantity: weight-priced `_KG` lines contribute `quantity` grams
  (approximate, never "N × size"); piece lines contribute
  `quantity × parsed package dimensions` plus `quantity` to count. Demand
  comes from `item.amounts`: unit `ml` → volume, `g`/`kg` → mass, `st` →
  count, everything else (förp, klyfta, …) is incomparable and carried as
  display text only. For each dimension present in BOTH demand and bought,
  emit `{ dimension, required, bought, diff }`. Count is compared only when
  every covering piece-line has an explicit pack count (displaySize `p`/`st`
  pair or `N-pack` name); otherwise a package is not claimed to be 1 piece —
  a multi-pack without declared count must not produce a lying shortfall.

### 3. Coverage diff carries purchases (`coverage.ts`)

`CoverageMatch` gains `purchase: ItemPurchase` computed in
`buildCoverageDiff`. Consumers:

- `plan_cart_diff` (agent): shortfalls become visible deterministically —
  "required 600 g, bought 400 g" — so the agent can top up quantities before
  telling the user the cart is ready.
- The Veckans recept tab (below).

### 4. UI (`ShoppingListSection`, `CartSnapshotSection`, `PlanView`)

- `PlanView` passes the coverage diff's matches into the Inköpslista
  section only. Each matched item renders, under today's name+requirement
  row, a purchase row: `Köpt 2 × 400 g` (piece lines), `Köpt ca 650 g`
  (weight lines), and `Över 200 g` / warning `Saknas 200 g` when a comparable
  dimension differs (¡with icon + text, never color alone — the user is
  color blind). Equal amounts show no surplus row ("where they differ").
- `CartSnapshotSection` line quantities gain the package size:
  `2 × 400 g` instead of `2 st` when displaySize parses; weight lines keep
  `≈ N g`.
- Basvaror keeps its "assumed at home" note and never gets purchase rows;
  coverage already excludes pantry staples.

### 5. Agent prompt (`prompt.ts`)

- State that `förp`/`påse`/`burk` amounts are Linas meal-kit sachet portions,
  not store packages; the agent translates the requirement into whole store
  packages that cover it.
- Step 3 of the workflow: pick quantities as whole packages covering the
  requirement. Step 5: plan_cart_diff now also reports bought-vs-required
  shortfalls; fix them or tell the user.

### 6. Tests

- `aggregate.test.ts`: sachet-volume conversion ("vitvinsvinäger 15ml",
  ⅓ påse × scaling → ml), sachet-mass conversion ("räkor (300g)"),
  no-size sachets stay exact förp, `%` and letter-adjacent digits do not
  convert, non-sachet units never convert.
- `purchase.test.ts`: displaySize parsing (g/kg/ml/cl/dl/l, comma decimals,
  `ca` prefixes, `6p/3l`, `380/230g`, empty, `N-pack` names); weight-product
  grams; package surplus (600 g demand vs 2 × 400 g → +200 g); shortfall;
  volume across units (25 ml vs 250 ml bottle); count via explicit pack
  counts; multi-pack without declared count does NOT compare; förp demand
  incomparable; multi-dimension demand (st + g).
- `coverage.test.ts`: matches carry purchase summaries; existing behavior
  unchanged.
