/**
 * The rooms of the test office that the tests name, in ONE place: when the office renames a room,
 * this is the only file of the tests that changes. Ids of the areas on the map: 3 Cedar, 4 Maple,
 * 5 North Star, 6 Spruce, 39 Konferenzpavillon, 40 Willow, 41 Zelkova, 42 Magnolia, 50 Konferenzraum Nord.
 * ("Konferenz" alone matches two of them: name the room in full, or exactly.)
 */
export const ROOM = {
  /** 5: linked to Outlook in most tests, taken in the morning of the sample day. */
  blue: 'North Star',
  /** 40 */
  board: 'Willow',
  /** 41 */
  library: 'Zelkova',
  /** 50 */
  hh: 'Konferenzraum Nord',
} as const;

/** Every room of the test office, by the id of its area: the overview names each of them on a plate. */
export const ALL_ROOMS: Readonly<Record<number, string>> = {
  3: 'Cedar', 4: 'Maple', 5: ROOM.blue, 6: 'Spruce', 39: 'Konferenzpavillon', 40: ROOM.board, 41: ROOM.library, 42: 'Magnolia', 50: ROOM.hh,
};
