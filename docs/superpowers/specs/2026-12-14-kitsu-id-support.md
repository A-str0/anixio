# Kitsu ID support

## Goal

Resolve Kitsu Stremio IDs to matching Anixart releases so Nuvio can request streams for Kitsu catalog items.

## Accepted IDs

- Series: `kitsu:<positive numeric anime ID>` (for example, `kitsu:419`).
- Episode: `kitsu:<positive numeric anime ID>:<positive episode number>` (for example, `kitsu:419:7`).
- MetaIO and other ID namespaces are out of scope.

## Behavior

For a Kitsu ID, fetch `/api/edge/anime/<id>` from Kitsu, derive a searchable title and optional year from the anime attributes, then reuse the existing Anilist title refinement, Anixart candidate search, and release scoring. Kitsu API errors, timeouts, malformed data, and missing titles must resolve to no match. The Kitsu request must use the existing `STEP_TIMEOUT_MS` bound.

For an episode ID, resolve the anime to Anixart as usual and filter streams to the requested episode number. Kitsu episode suffixes contain only an episode number, not a season; treat them as season 1 for stream bookkeeping. Advertise `kitsu` only on the stream resource: the addon's metadata handler canonicalizes IDs to Anixart, so it must not claim external Kitsu metadata requests.

## Constraints

No new dependencies. Preserve existing IMDb and Anixart ID behavior. Use Kitsu `canonicalTitle`, falling back to available English/Japanese title fields, and derive year from a valid `startDate`; a missing or null date means no year, while a malformed non-null date means no match. Preserve Unicode letters/numbers when matching titles, and never treat two empty normalized titles as an exact match. Keep the checked-in `dist/` build artifacts synchronized because runtime entrypoints load from `dist/`.
