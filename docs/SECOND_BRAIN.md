# Second Brain 3.1

The first graph layer is a user-curated map of confirmed memories, not an AI-generated psychological profile.

## Privacy and eligibility
- Graph reads and writes require both current `memory_storage` and `personalization` consent.
- Only active, user-confirmed, normal-sensitivity memory items can be graph nodes or linked endpoints.
- Elevated, blocked, pending, rejected, or deleted memories are excluded.
- Each link is owner-scoped and protected by forced PostgreSQL RLS. Deleting either memory cascades to its links.
- No automatic edge inference, sentiment score, personality label, diagnosis, or LLM call is performed.

## Relations
`related_to`, `supports`, `contrasts_with`, `evolves_from`, and `about_goal` are directional, user-curated relations.

## API
- `GET /api/brain`: bounded graph snapshot.
- `POST /api/brain`: create a link with `sourceMemoryId`, `targetMemoryId`, and `relationType`.
- `DELETE /api/brain?id=<uuid>`: delete a link.

## Integration boundary
This is backend capability only. The web/app graph visualization, memory review UX, consent UI and authenticated server adapter must be connected in the separate web application. No Liara database or Production environment is changed.
