import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  InteractionContextType,
  italic,
  MessageContextMenuCommandInteraction,
  MessageFlags,
} from "discord.js";

import type { Command } from "../types.js";
import type { Prisma } from "../generated/prisma/client.js";
import { RESPONSE_COLOR } from "../constants.js";
import { formatError } from "../utils/helpers.js";
import {
  deleteDraft,
  formatQuoteContent,
  getDraft,
  MAX_QUOTE_DESCRIPTION_LENGTH,
  toggleDraftMessage,
  type QuoteDraft,
  type QuoteMessage,
} from "../utils/quotes.js";

import prisma from "../prisma.js";
import log from "../logger.js";

// Build the ephemeral draft preview embed with Submit and Cancel buttons
function buildDraftPayload(draft: QuoteDraft) {
  let count = draft.messages.length;
  let description = formatQuoteContent(
    draft.messages.map((m) => ({
      authorSnowflakeId: m.author.id,
      content: m.content,
    })),
  );

  let submitButton = new ButtonBuilder()
    .setCustomId(`highlight:submit:${draft.channelId}`)
    .setLabel(count > 1 ? `Submit Quote (${count})` : "Submit Quote")
    .setStyle(ButtonStyle.Success);

  let cancelButton = new ButtonBuilder()
    .setCustomId(`highlight:cancel:${draft.channelId}`)
    .setLabel("Cancel")
    .setStyle(ButtonStyle.Secondary);

  let row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    submitButton,
    cancelButton,
  );

  return {
    embeds: [
      {
        title: `Quote Draft (${count} ${count === 1 ? "message" : "messages"})`,
        description,
        footer: {
          text: "Highlight more messages to add them, or highlight a staged message to remove it.",
        },
        color: RESPONSE_COLOR,
      },
    ],
    components: [row],
  };
}

// Strip buttons from the prior ephemeral draft message so only the latest preview is active
async function supersedePreviousReply(
  previousInteraction?: MessageContextMenuCommandInteraction,
) {
  if (!previousInteraction) {
    return;
  }

  try {
    await previousInteraction.editReply({
      content: italic("Draft updated below."),
      embeds: [],
      components: [],
    });
  } catch (error) {
    log.debug(
      { error: formatError(error) },
      "Unable to supersede previous highlight draft reply",
    );
  }
}

// Handle Submit and Cancel button clicks for highlight:<action>:<channelId>
export async function handleHighlightButton(interaction: ButtonInteraction) {
  let [, action, channelId] = interaction.customId.split(":");
  if (!action || !channelId) {
    return;
  }

  let { user } = interaction;
  let draft = getDraft(user.id, channelId);

  if (!draft) {
    await interaction.update({
      content:
        "This quote draft has expired. Highlight a message to start a new one.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "cancel") {
    deleteDraft(user.id, channelId);
    await interaction.update({
      content: "Quote draft cancelled.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "submit") {
    if (draft.submitting) {
      await interaction.deferUpdate();
      return;
    }

    draft.submitting = true;
    await interaction.deferUpdate();

    let channel = interaction.channel;

    try {
      let newQuote = await prisma.$transaction(async (tx) => {
        let uniqueUsers = new Map<
          string,
          { snowflakeId: string; username: string; displayName: string }
        >();

        uniqueUsers.set(user.id, {
          snowflakeId: user.id,
          username: user.username,
          displayName: user.displayName,
        });

        for (let msg of draft.messages) {
          uniqueUsers.set(msg.author.id, {
            snowflakeId: msg.author.id,
            username: msg.author.username,
            displayName: msg.author.displayName,
          });
        }

        let userIdBySnowflake = new Map<string, number>();
        for (let [snowflakeId, data] of uniqueUsers) {
          let dbUser = await tx.user.upsert({
            where: { snowflakeId },
            update: {
              username: data.username,
              displayName: data.displayName,
            },
            create: data,
          });
          userIdBySnowflake.set(snowflakeId, dbUser.id);
        }

        let storedMessages: QuoteMessage[] = draft.messages.map((msg) => ({
          messageId: msg.messageId,
          userId: userIdBySnowflake.get(msg.author.id)!,
          content: msg.content,
          createdAt: msg.createdAt.toISOString(),
        }));

        return await tx.quote.create({
          data: {
            messageId: draft.messages[0].messageId,
            createdAt: draft.messages[0].createdAt,
            guild: {
              connect: { snowflakeId: draft.guildId },
            },
            channel: {
              connectOrCreate: {
                create: {
                  snowflakeId: draft.channelId,
                  name: draft.channelName,
                  guild: { connect: { snowflakeId: draft.guildId } },
                },
                where: {
                  snowflakeId: draft.channelId,
                },
              },
            },
            submitter: {
              connect: { id: userIdBySnowflake.get(user.id)! },
            },
            messages: storedMessages as unknown as Prisma.InputJsonValue,
          },
        });
      });

      deleteDraft(user.id, channelId);

      // Add a reaction to the earliest message to notify that it has been highlighted
      if (channel && channel.isTextBased()) {
        try {
          await channel.messages.react(draft.messages[0].messageId, "⭐");
        } catch (error) {
          log.warn(
            {
              error: formatError(error),
              messageId: draft.messages[0].messageId,
            },
            "Unable to add star reaction to highlighted message",
          );
        }
      }

      await interaction.editReply({
        content: `Quote #${newQuote.id} was successfully added!`,
        embeds: [],
        components: [],
      });
    } catch (error) {
      draft.submitting = false;
      log.error(
        { error: formatError(error) },
        "Error encountered while adding quote",
      );

      await interaction.followUp({
        content:
          "The quote was unable to be submitted due to an unknown error. Please try again later.",
        flags: MessageFlags.Ephemeral,
      });
    }
  }
}

const HighlightCommand: Command<MessageContextMenuCommandInteraction> = {
  data: {
    name: "Highlight",
    type: 3,
    default_permission: false,
    contexts: [InteractionContextType.Guild],
  },

  async execute(interaction) {
    let { guildId, targetId, user, channel } = interaction;

    // Helper function to reply to the user with an ephemeral message
    let reply = async (content: string) =>
      await interaction.reply({ content, flags: MessageFlags.Ephemeral });

    // TODO: Add multiple error exceptions for each failure
    if (!guildId || !targetId || !channel || !channel.isTextBased()) {
      throw new Error("Message cannot be retrieved");
    }

    if (channel.isDMBased()) {
      await reply("This quote is not eligible to be submitted.");
      return;
    }

    // Retreive the message that was highlighted
    let { author, createdAt, content } = await channel.messages.fetch(targetId);

    // Only allow submissions from non-bot users with non-empty text
    let isSubmittable: boolean =
      author.bot === false && content.trim().length > 0;

    if (!isSubmittable) {
      await reply("This quote is not eligible to be submitted.");
      return;
    }

    let result = toggleDraftMessage({
      guildId,
      channelId: channel.id,
      channelName: channel.name,
      submitterId: user.id,
      message: {
        messageId: targetId,
        author: {
          id: author.id,
          username: author.username,
          displayName: author.displayName,
        },
        content,
        createdAt,
      },
    });

    if (result.status === "too_long") {
      await reply(
        `Adding this message would exceed Discord's ${MAX_QUOTE_DESCRIPTION_LENGTH}-character embed limit.`,
      );
      return;
    }

    if (result.status === "cleared") {
      await reply("Removed message — quote draft cleared.");
      await supersedePreviousReply(result.previousInteraction);
      return;
    }

    result.draft.lastInteraction = interaction;

    await interaction.reply({
      ...buildDraftPayload(result.draft),
      flags: MessageFlags.Ephemeral,
    });

    await supersedePreviousReply(result.previousInteraction);
  },
};

export default HighlightCommand;
