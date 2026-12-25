import {
  ChatInputCommandInteraction,
  hyperlink,
  messageLink,
  MessageFlags,
  Snowflake,
  userMention,
} from "discord.js";

import type { Command } from "../types.js";
import { QUOTE_EMBED_TITLES, RESPONSE_COLOR } from "../constants.js";
import {
  formatQuoteContent,
  getUniqueIds,
  parseQuoteMessages,
} from "../utils/quotes.js";

import prisma from "../prisma.js";
import log from "../logger.js";

const constructMention = (emoji: string, id: Snowflake) =>
  `${emoji} ${userMention(id)}`;

const QuoteCommand: Command<ChatInputCommandInteraction> = {
  data: {
    name: "quote",
    description: "Get a random quote",
  },

  async execute(interaction) {
    let randomQuote = await prisma.quote.findRandom({
      include: {
        submitter: true,
        guild: true,
        channel: true,
      },
    });

    let messages = randomQuote ? parseQuoteMessages(randomQuote.messages) : [];

    if (randomQuote && messages.length > 0) {
      log.debug(randomQuote, "Random quote found");

      let { id, messageId, createdAt, submitter, guild, channel } = randomQuote;

      let uniqueAuthorUserIds = getUniqueIds(messages.map((m) => m.userId));
      let authors = await prisma.user.findMany({
        where: { id: { in: uniqueAuthorUserIds } },
      });
      let snowflakeByUserId = new Map(
        authors.map((author) => [author.id, author.snowflakeId]),
      );

      let authorSnowflakeIds = uniqueAuthorUserIds
        .map((userId) => snowflakeByUserId.get(userId))
        .filter((snowflakeId): snowflakeId is string => Boolean(snowflakeId));

      let description = formatQuoteContent(
        messages.map((m) => ({
          authorSnowflakeId: snowflakeByUserId.get(m.userId) ?? "unknown",
          content: m.content,
        })),
        { truncate: true },
      );

      let randomTitle =
        QUOTE_EMBED_TITLES[
          Math.floor(Math.random() * QUOTE_EMBED_TITLES.length)
        ];

      await interaction.reply({
        embeds: [
          {
            author: {
              name: randomTitle,
              icon_url: "https://images.lamepunch.com/thinking.webp",
            },
            description,
            timestamp: createdAt.toISOString(),
            fields: [
              ...(authorSnowflakeIds.length === 1
                ? [
                    {
                      name: "Wisdom Dispenser",
                      value: constructMention("🧙", authorSnowflakeIds[0]),
                      inline: true,
                    },
                  ]
                : []),
              {
                name: "Inscriptor of History",
                value: constructMention("🤠", submitter.snowflakeId),
                inline: true,
              },
              {
                name: "Permalink",
                value: hyperlink(
                  "➡️ View",
                  messageLink(channel.snowflakeId, messageId, guild.snowflakeId),
                ),
              },
            ],
            footer: { text: `Quote #${id}` },
            color: RESPONSE_COLOR,
          },
        ],
      });
    } else {
      let quoteCount = await prisma.quote.count();

      let errorMessage =
        "Unable to retrieve a random quote. Please try again later.";

      if (quoteCount === 0) {
        errorMessage =
          "There are no quotes in the database. Please submit a quote first.";
      }

      log.error({ errorMessage }, "Error retrieving random quote");

      await interaction.reply({
        content: errorMessage,
        flags: MessageFlags.Ephemeral,
      });
    }
  },
};

export default QuoteCommand;
