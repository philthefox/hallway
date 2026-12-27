# 07 · Ambience

[Back to index](README.md)

Ambience makes the office feel like a place: the light follows the local time of day, the weather
outside shows in the windows, and one office pet walks about. It is purely decorative and can be
switched off with the office switches `ambience` and `officePet` ([05](05-microsoft.md#office-switches)).

Main files:

- `apps/server/src/ambience.ts`, `weather.ts`, `pet.ts`
- `packages/shared/src/ambient.ts` (pure helpers shared by server and page)
- `apps/client/src/render/ambient/` (`model.ts` holds the plain-data model, and `layer.ts` draws it)

## Place and time

- Owners set the office's **time zone, latitude/longitude, city name and the pet** in the admin UI
  (`/api/admin/ambience`). These are stored as `ambience.*` and `pet.*` settings.
- Without settings, a default place configured in code is used.
- The server computes **sunrise and sunset** for today at the office (`sunTimes` in
  `packages/shared/src/ambient.ts`). It puts them on the `space` record as hours of the office
  clock, together with the time zone and city name. **Coordinates are never sent to pages**, only
  the sun times.
- The page works out the **phase of day** from the office clock and the sun times: `morning`,
  `midday`, `evening` or `night`. Each phase has its own light layers (`lightFor`). The light
  changes in three steps over 750 ms, or in one step under reduced motion.
- Only the **Day** world theme gets light. The Evening theme already is evening, and the Plan
  theme shows none.

## Weather

`weather.ts` reads **MET Norway Locationforecast 2.0 (compact)**. The data is under CC BY 4.0, and
the page credits it.

| Aspect | Behaviour |
|--------|-----------|
| What is sent | Only the office coordinates, rounded to 2 decimals, and a `User-Agent` of the form `Hallway/<version> +<PUBLIC_URL>`, as MET Norway's terms ask. The time zone is never sent. |
| How often | At most every 30 min. Not before the previous answer's `Expires`, and with `If-Modified-Since`. |
| Failures | 8 s timeout. Backoff grows up to 1 h. After 90 min without a good answer the weather is dropped. The office shows no weather rather than an error. |
| Mapping | MET symbol codes map to `clear`, `cloudy`, `rain`, `snow`, `fog` or `storm`, plus day/night. An unknown symbol shows no weather rather than the wrong one. |
| Output | `space.weather` with the kind, whether the sun is up, and whole degrees Celsius |
| Off | `WEATHER=0` disables requests entirely. `WEATHER_URL` points at another endpoint (used by tests). |

On the map, the weather shows in windows on outer north walls (`windowTiles`). Rain and snow fall
outdoors, meaning on the ground outside every walled area. Where these go is derived from the plan
by area role and wall position, never from hard-coded coordinates.

## The office pet

`pet.ts` runs one pet, a dog or a cat with a name of at most 24 characters, for the whole office. The
server walks it, so everyone sees the same animal in the same place.

- **State machine (`PetBrain`):** it chooses between `wander`, `visit` (keep someone company for a
  while), `nap` (in the sun under a window by day), `bed` and `bowl`. The randomness is injected,
  so tests can steer it.
- **Pace:** one tile per second, on the same paths people use. The server ticks it every
  `PET_TICK_MS` (100 ms).
- **It is not a member:**
  - it blocks nobody and is never part of a conversation;
  - so it can never put anyone "in a call" in Teams;
  - it keeps out of rooms whose Teams meeting is running, and leaves a room when a meeting starts
    there;
  - it does not visit people who are busy or in a meeting.
- **Petting:** `pet.pat` shows hearts. It is limited to once every 4 s per member and once every
  700 ms for the whole office (`PAT_LIMITS`).
- **Placement:** the bed and the bowl are placed next to suitable furniture (`petSpots`).
- **Who sees it:** guests still waiting at the door do not see the pet.

Next: [08 · Presence and end of day](08-presence-end-of-day.md)
