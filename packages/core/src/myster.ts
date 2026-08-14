// Myster's identity, and the one rule that follows from it.
//
// Here rather than in src/server/stream.ts (where it used to live) because both
// halves of the app need it and that module drags in the Stream *server*
// client. Nothing in this file may reach for a client or a database.

/**
 * His Stream user id. Stable history: every message he has ever sent is
 * authored by this, so it must not change even if the persona is renamed —
 * only `MYSTER_NAME` is the persona.
 */
export const MYSTER_ID = "system-bot";
export const MYSTER_NAME = "Myster";

/**
 * He is a member of every group, so that people can `@` him — Stream sources
 * mention autocomplete from a channel's members, and a non-member can't be
 * offered.
 *
 * But a room full of people is not the same list as a room full of *cooks*, and
 * everything the cooking session waits on is the second one: `everyoneSubmitted`
 * (src/lib/cook.ts) holds `waiting_inputs` until every member has said what's in
 * their fridge, and the 8-person cap counts who's sharing the kitchen. Myster
 * has no fridge and eats nothing. Left in those counts he would hold every room
 * in `waiting_inputs` forever, waiting on a bot to open a refrigerator it does
 * not have — and quietly cost every group one of its eight seats.
 *
 * So: he is in the room, and the room never waits on him. Both sides filter
 * through here — `joinedMemberIds` on the server (src/server/group-channel.ts)
 * and the cook panel's own copy in the browser.
 */
export const isMyster = (uid: string): boolean => uid === MYSTER_ID;
