import {
  ApplicationCommandOptionType,
  ChatInputCommandInteraction,
  InteractionContextType,
  MessageFlags,
  unorderedList,
  userMention,
} from "discord.js";

import type { Command } from "../types.js";
import prisma from "../prisma.js";
import log from "../logger.js";

const NotifyCommand: Command<ChatInputCommandInteraction> = {
  data: {
    name: "notify",
    description: "Get a DM when someone joins a voice channel in this server",
    contexts: [InteractionContextType.Guild],
    options: [
      {
        name: "add",
        description: "Get a DM when a user joins a voice channel",
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: "user",
            description: "The user to watch",
            type: ApplicationCommandOptionType.User,
            required: true,
          },
        ],
      },
      {
        name: "remove",
        description: "Stop getting DMs when a user joins a voice channel",
        type: ApplicationCommandOptionType.Subcommand,
        options: [
          {
            name: "user",
            description: "The user to stop watching",
            type: ApplicationCommandOptionType.User,
            required: true,
          },
        ],
      },
      {
        name: "list",
        description:
          "List users you are notified about in this server",
        type: ApplicationCommandOptionType.Subcommand,
      },
    ],
  },

  async execute(interaction) {
    let { guild, user } = interaction;

    let reply = async (content: string) =>
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });

    if (!guild) {
      await reply("This command can only be used in a server.");
      return;
    }

    let subcommand = interaction.options.getSubcommand(true);

    if (subcommand === "add") {
      let target = interaction.options.getUser("user", true);

      if (target.bot) {
        await reply("You can't subscribe to notifications for bots.");
        return;
      }

      if (target.id === user.id) {
        await reply("You can't subscribe to notifications for yourself.");
        return;
      }

      let dbGuild = await prisma.guild.upsert({
        where: { snowflakeId: guild.id },
        update: { name: guild.name },
        create: { snowflakeId: guild.id, name: guild.name },
      });

      let dbSubscriber = await prisma.user.upsert({
        where: { snowflakeId: user.id },
        update: { username: user.username, displayName: user.displayName },
        create: {
          snowflakeId: user.id,
          username: user.username,
          displayName: user.displayName,
        },
      });

      let dbTarget = await prisma.user.upsert({
        where: { snowflakeId: target.id },
        update: { username: target.username, displayName: target.displayName },
        create: {
          snowflakeId: target.id,
          username: target.username,
          displayName: target.displayName,
        },
      });

      let existing = await prisma.voiceSubscription.findUnique({
        where: {
          guildId_subscriberId_targetId: {
            guildId: dbGuild.id,
            subscriberId: dbSubscriber.id,
            targetId: dbTarget.id,
          },
        },
      });

      if (existing) {
        await reply(
          `You're already getting DMs when ${userMention(target.id)} joins a voice channel in this server.`,
        );
        return;
      }

      await prisma.voiceSubscription.create({
        data: {
          guildId: dbGuild.id,
          subscriberId: dbSubscriber.id,
          targetId: dbTarget.id,
        },
      });

      log.info(
        { guildId: guild.id, subscriberId: user.id, targetId: target.id },
        "Added voice join notification subscription",
      );

      await reply(
        `You'll get a DM whenever ${userMention(target.id)} joins a voice channel in this server.`,
      );
      return;
    }

    if (subcommand === "remove") {
      let target = interaction.options.getUser("user", true);

      let result = await prisma.voiceSubscription.deleteMany({
        where: {
          guild: { snowflakeId: guild.id },
          subscriber: { snowflakeId: user.id },
          target: { snowflakeId: target.id },
        },
      });

      if (result.count === 0) {
        await reply(
          `You aren't subscribed to notifications for ${userMention(target.id)} in this server.`,
        );
        return;
      }

      log.info(
        { guildId: guild.id, subscriberId: user.id, targetId: target.id },
        "Removed voice join notification subscription",
      );

      await reply(
        `Stopped notifying you when ${userMention(target.id)} joins a voice channel in this server.`,
      );
      return;
    }

    if (subcommand === "list") {
      let subscriptions = await prisma.voiceSubscription.findMany({
        where: {
          guild: { snowflakeId: guild.id },
          subscriber: { snowflakeId: user.id },
        },
        include: { target: true },
        orderBy: { createdAt: "asc" },
      });

      if (subscriptions.length === 0) {
        await reply(
          "You aren't subscribed to any voice join notifications in this server.",
        );
        return;
      }

      let lines = subscriptions.map(
        (sub) =>
          `${userMention(sub.target.snowflakeId)} (${sub.target.displayName})`,
      );
      await reply(
        `You're notified when these users join a voice channel in this server:\n${unorderedList(lines)}`,
      );
    }
  },
};

export default NotifyCommand;
