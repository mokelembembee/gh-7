// Backfills the host's `channel_moderator` role on groups created before
// pinning became host-only (docs/chat.md → "Pinning: the host only").
// createGroup does this for every new group; this is the one-off pass for the
// ones that predate it, whose hosts would otherwise be unable to pin.
//
//   bun run promote-hosts
//
// Idempotent — re-assigning a role the host already holds is a no-op, so this
// is safe to run twice. Bun loads .env.local automatically; STREAM_API_KEY /
// STREAM_API_SECRET must be set.
import { promoteHost } from "../src/server/groups";
import { ensureGroupChannelType, GROUP_CHANNEL_TYPE, streamServer } from "../src/server/stream";

try {
  await ensureGroupChannelType();
  const channels = await streamServer().queryChannels(
    { type: GROUP_CHANNEL_TYPE },
    {},
    { member_limit: 100, state: true, watch: false, limit: 100 },
  );

  let promoted = 0;
  for (const channel of channels) {
    const hostId = channel.data?.created_by?.id;
    const name = channel.data?.name ?? channel.id;
    if (!hostId) {
      console.warn(`skipped “${name}” — no created_by`);
      continue;
    }
    // A host who left their own group is no longer a member, and Stream cannot
    // assign a role to a non-member.
    if (!channel.state.members[hostId]) {
      console.warn(`skipped “${name}” — host is no longer a member`);
      continue;
    }
    await promoteHost(channel, hostId);
    promoted += 1;
    console.log(`promoted host of “${name}”`);
  }

  console.log(`\nDone — ${promoted} of ${channels.length} group(s) now have a moderator host.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
