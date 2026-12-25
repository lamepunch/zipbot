import {
  bold,
  channelMention,
  hyperlink,
  userMention,
  VoiceState,
} from "discord.js";

import { formatError } from "../utils/helpers.js";
import prisma from "../prisma.js";
import log from "../logger.js";

export default async function voiceStateUpdate(
  oldState: VoiceState,
  newState: VoiceState,
) {
  // Only notify when joining a voice channel from disconnected (ignore switches and leaves)
  if (oldState.channelId || !newState.channelId) {
    return;
  }

  let guild = newState.guild;
  let targetSnowflakeId = newState.id;

  let subscriptions = await prisma.voiceSubscription.findMany({
    where: {
      guild: { snowflakeId: guild.id },
      target: { snowflakeId: targetSnowflakeId },
    },
    include: {
      subscriber: true,
    },
  });

  if (subscriptions.length === 0) {
    return;
  }

  let channel = channelMention(newState.channelId);
  let server = hyperlink(
    bold(guild.name),
    `https://discord.com/channels/${guild.id}`,
  );
  let message = `${userMention(targetSnowflakeId)} joined ${channel} in ${server}.`;

  for (let sub of subscriptions) {
    try {
      let user = await newState.client.users.fetch(sub.subscriber.snowflakeId);
      await user.send(message);
    } catch (error) {
      log.warn(
        {
          error: formatError(error),
          subscriberId: sub.subscriber.snowflakeId,
          targetId: targetSnowflakeId,
          guildId: guild.id,
        },
        "Unable to send voice join notification DM",
      );
    }
  }
}
