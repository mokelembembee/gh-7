// Backfills Si Mas's membership on groups created before he had one
// (docs/si-mas.md → "Being pingable"). createGroup adds him to every new group;
// this is the one-off pass for the ones that predate it, where `@Si Mas` would
// otherwise be missing from the composer's autocomplete — Stream sources it
// from a channel's members, so a non-member cannot be offered.
//
//   bun run add-si-mas
//
// Idempotent — adding a member who is already one is a no-op, so this is safe
// to run twice. Bun loads .env.local automatically; STREAM_API_KEY /
// STREAM_API_SECRET must be set.
import { SI_MAS_ID } from "../src/lib/si-mas";
import {
  ensureGroupChannelType,
  ensureSystemUser,
  GROUP_CHANNEL_TYPE,
  streamServer,
} from "../src/server/stream";

try {
  await ensureGroupChannelType();
  await ensureSystemUser();

  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE },
    {},
    { member_limit: 100, state: true, watch: false, limit: 100 },
  );

  let added = 0;
  for (const channel of channels) {
    if (!channel.id || SI_MAS_ID in channel.state.members) continue;
    await channel.addMembers([SI_MAS_ID]);
    added += 1;
    console.log(`  + ${channel.data?.name ?? channel.id}`);
  }
  console.log(`Si Mas is in ${channels.length} group(s); joined ${added} just now.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
