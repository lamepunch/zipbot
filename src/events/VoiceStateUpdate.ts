import { channelMention, userMention, VoiceState } from "discord.js";

import { formatError } from "../utils/helpers.js";
import prisma from "../prisma.js";
import log from "../logger.js";

const COOLDOWN_MS = 15 * 60 * 1000;
const lastNotified = new Map<number, number>();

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

  let now = Date.now();
  let message = `🔊 ${userMention(targetSnowflakeId)} joined ${channelMention(newState.channelId)}.`;

  for (let sub of subscriptions) {
    let subscriberId = sub.subscriber.snowflakeId;
    let context = {
      guildId: guild.id,
      subscriberId,
      targetId: targetSnowflakeId,
    };

    if (guild.voiceStates.cache.get(subscriberId)?.channelId) {
      log.info(context, "Skipping voice join notification: subscriber is in VC");
      continue;
    }

    let last = lastNotified.get(sub.id);
    if (last !== undefined && now - last < COOLDOWN_MS) {
      log.info(context, "Skipping voice join notification: cooldown active");
      continue;
    }

    lastNotified.set(sub.id, now);

    try {
      let user = await newState.client.users.fetch(subscriberId);
      await user.send(message);
      log.info(context, "Sent voice join notification DM");
    } catch (error) {
      log.warn(
        {
          error: formatError(error),
          ...context,
        },
        "Unable to send voice join notification DM",
      );
    }
  }
}
