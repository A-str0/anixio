# Nuvio Anime ID Resolution

**Status:** Draft for user review  
**Date:** 2026-11-01

## Problem

When a user opens anime from Nuvio's native search, Nuvio identifies the item with its metadata provider's ID (for example, `mal:4224`, `anilist:<id>`, or `kitsu:<id>`). Stremio-compatible clients may filter addons by the manifest's `idPrefixes` before requesting streams. Anixio currently advertises only `anixart` and `tt`, and its resolver only handles IMDb IDs, so Nuvio can omit Anixio before its stream handler runs.

The Anixart releases themselves are available: Toradora is release `631`, and Love Through a Prism (Prism Rondo) is release `20587`. Direct Anixart stream requests return playable sources for both.

## Goal

Make Anixio eligible to provide streams for anime opened from Nuvio's native search, then resolve those Nuvio anime IDs to the corresponding Anixart release. Preserve existing IMDb and direct Anixart behavior.

## Proposed design

1. **Advertise the supported ID namespaces.** Add `mal`, `anilist`, and `kitsu` to the addon's `idPrefixes`, so Nuvio can consider Anixio for those IDs.
2. **Resolve provider metadata.** Parse a numeric provider ID, with an optional `:season:episode` suffix. Use AniList GraphQL for AniList IDs and MAL-to-AniList lookup; use Kitsu's public anime endpoint for Kitsu IDs. Normalize the response into the title, alternate titles where available, and start year used by the existing Anixart candidate search and release scoring.
3. **Reuse current resolution and streaming.** Feed normalized metadata into the existing Anixart search/scoring flow. Keep direct Anixart IDs unchanged and preserve season/episode selection for provider IDs.
4. **Fail safely.** Invalid IDs, provider errors, missing metadata, and unmatched releases return an empty stream list. Do not add a new dependency. Avoid retaining transient provider failures as negative cache results for the full positive-cache TTL.

## Scope and non-goals

- In scope: `src/addon.ts` manifest prefixes and `src/resolve.ts` metadata resolution; any focused helper needed for parsing provider IDs and episode suffixes.
- Preserve current direct `anixart:` IDs and IMDb `tt...` resolution.
- No UI changes, title-specific hardcoded mappings, scraping, or support for unrelated ID providers.
- Follow the repository rule to build after source changes and include generated `dist/` output.

## Data flow

`Nuvio search item → manifest prefix match → streamHandler → parse provider ID/episode → fetch provider metadata → search and score Anixart releases → retrieve selected episode streams`.

## Verification and acceptance criteria

- The built manifest advertises `mal`, `anilist`, and `kitsu` in addition to existing prefixes.
- Nuvio-style IDs for all three namespaces pass the addon's stream-prefix eligibility check.
- MAL IDs for Toradora (`mal:4224`) and Prism Rondo (`mal:63019`) resolve to Anixart releases `631` and `20587`, respectively.
- AniList and Kitsu IDs for the same titles resolve through their corresponding metadata lookups; episode suffixes continue to select the requested episode.
- Direct Anixart IDs still return streams; IMDb resolution remains supported.
- `npm run build` succeeds and generated `dist/` matches `src/`.

## Known deployment observation

The live addon currently returns streams for direct Anixart IDs, while the live IMDb-form Toradora request recently returned an empty list even though the local resolver maps it to release `631`. Verify IMDb behavior separately during implementation; this discrepancy does not change the Nuvio-native-ID scope. The live addon will require a deployment containing the rebuilt `dist/` for any code changes to take effect.
