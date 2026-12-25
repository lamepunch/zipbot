import {
  userMention,
  type MessageContextMenuCommandInteraction,
} from "discord.js";

export const MAX_QUOTE_DESCRIPTION_LENGTH = 4096;
export const DRAFT_TTL_MS = 15 * 60 * 1000;

// Shape stored inside the Quote.messages JSON column (userId is Zipbot's User.id)
export interface QuoteMessage {
  messageId: string;
  userId: number;
  content: string;
  createdAt: string;
}

export interface DraftMessage {
  messageId: string;
  author: {
    id: string;
    username: string;
    displayName: string;
  };
  content: string;
  createdAt: Date;
}

export interface FormattableQuoteMessage {
  authorSnowflakeId: string;
  content: string;
}

export interface QuoteDraft {
  guildId: string;
  channelId: string;
  channelName: string;
  submitterId: string;
  messages: DraftMessage[];
  lastInteraction?: MessageContextMenuCommandInteraction;
  submitting: boolean;
  timeout: ReturnType<typeof setTimeout>;
}

export type ToggleDraftResult =
  | {
      status: "added" | "removed";
      draft: QuoteDraft;
      previousInteraction?: MessageContextMenuCommandInteraction;
    }
  | {
      status: "cleared";
      previousInteraction?: MessageContextMenuCommandInteraction;
    }
  | {
      status: "too_long";
      draft?: QuoteDraft;
    };

function isQuoteMessage(value: unknown): value is QuoteMessage {
  if (!value || typeof value !== "object") {
    return false;
  }

  let record = value as Record<string, unknown>;
  return (
    typeof record.messageId === "string" &&
    typeof record.userId === "number" &&
    typeof record.content === "string" &&
    typeof record.createdAt === "string"
  );
}

// Safely extract valid QuoteMessage entries from Prisma's JsonValue
export function parseQuoteMessages(value: unknown): QuoteMessage[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.filter(isQuoteMessage);
}

// Deduplicate IDs while preserving the order of first appearance
export function getUniqueIds<T>(ids: T[]): T[] {
  return [...new Set(ids)];
}

// Format quote lines for embed descriptions: plain newlines for a single author,
// or `<@snowflakeId>: content` speaker prefixes when multiple authors are present
export function formatQuoteContent(
  messages: FormattableQuoteMessage[],
  options?: { truncate?: boolean },
): string {
  let uniqueAuthors = getUniqueIds(messages.map((m) => m.authorSnowflakeId));
  let isMultiAuthor = uniqueAuthors.length > 1;

  let formatted = isMultiAuthor
    ? messages
        .map((m) => `${userMention(m.authorSnowflakeId)}: ${m.content}`)
        .join("\n")
    : messages.map((m) => m.content).join("\n");

  if (options?.truncate && formatted.length > MAX_QUOTE_DESCRIPTION_LENGTH) {
    return `${formatted.slice(0, MAX_QUOTE_DESCRIPTION_LENGTH - 3)}...`;
  }

  return formatted;
}

// Compare Discord snowflake IDs numerically (64-bit) to sort messages chronologically
function compareSnowflakes(a: string, b: string): number {
  let diff = BigInt(a) - BigInt(b);
  if (diff < 0n) return -1;
  if (diff > 0n) return 1;
  return 0;
}

// In-memory staging store for active quote drafts, keyed by `${userId}:${channelId}`
let drafts = new Map<string, QuoteDraft>();

function getDraftKey(userId: string, channelId: string): string {
  return `${userId}:${channelId}`;
}

// Automatically evict abandoned drafts after ttlMs without keeping the process alive
function scheduleExpiry(key: string, ttlMs: number) {
  let timeout = setTimeout(() => {
    drafts.delete(key);
  }, ttlMs);
  timeout.unref?.();
  return timeout;
}

export function getDraft(
  userId: string,
  channelId: string,
): QuoteDraft | undefined {
  return drafts.get(getDraftKey(userId, channelId));
}

export function deleteDraft(userId: string, channelId: string): boolean {
  let key = getDraftKey(userId, channelId);
  let draft = drafts.get(key);
  if (!draft) {
    return false;
  }

  clearTimeout(draft.timeout);
  return drafts.delete(key);
}

// Add a message to the user's channel draft (sorted chronologically), or remove it
// if already staged; rejects additions that would exceed Discord's embed length limit
export function toggleDraftMessage(params: {
  guildId: string;
  channelId: string;
  channelName: string;
  submitterId: string;
  message: DraftMessage;
  ttlMs?: number;
}): ToggleDraftResult {
  let {
    guildId,
    channelId,
    channelName,
    submitterId,
    message,
    ttlMs = DRAFT_TTL_MS,
  } = params;
  let key = getDraftKey(submitterId, channelId);
  let existing = drafts.get(key);
  let previousInteraction = existing?.lastInteraction;

  if (existing) {
    let existingIndex = existing.messages.findIndex(
      (m) => m.messageId === message.messageId,
    );

    if (existingIndex !== -1) {
      let remaining = existing.messages.filter(
        (m) => m.messageId !== message.messageId,
      );

      if (remaining.length === 0) {
        deleteDraft(submitterId, channelId);
        return { status: "cleared", previousInteraction };
      }

      clearTimeout(existing.timeout);
      existing.messages = remaining;
      existing.timeout = scheduleExpiry(key, ttlMs);
      return { status: "removed", draft: existing, previousInteraction };
    }
  }

  let candidateMessages = [...(existing?.messages ?? []), message].sort(
    (a, b) => compareSnowflakes(a.messageId, b.messageId),
  );

  let preview = formatQuoteContent(
    candidateMessages.map((m) => ({
      authorSnowflakeId: m.author.id,
      content: m.content,
    })),
  );

  if (preview.length > MAX_QUOTE_DESCRIPTION_LENGTH) {
    return { status: "too_long", draft: existing };
  }

  if (existing) {
    clearTimeout(existing.timeout);
    existing.messages = candidateMessages;
    existing.timeout = scheduleExpiry(key, ttlMs);
    return { status: "added", draft: existing, previousInteraction };
  }

  let draft: QuoteDraft = {
    guildId,
    channelId,
    channelName,
    submitterId,
    messages: candidateMessages,
    submitting: false,
    timeout: scheduleExpiry(key, ttlMs),
  };

  drafts.set(key, draft);
  return { status: "added", draft };
}
