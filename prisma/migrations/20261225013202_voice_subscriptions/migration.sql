-- CreateTable
CREATE TABLE "VoiceSubscription" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "guildId" INTEGER NOT NULL,
    "subscriberId" INTEGER NOT NULL,
    "targetId" INTEGER NOT NULL,
    CONSTRAINT "VoiceSubscription_guildId_fkey" FOREIGN KEY ("guildId") REFERENCES "Guild" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "VoiceSubscription_subscriberId_fkey" FOREIGN KEY ("subscriberId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "VoiceSubscription_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "VoiceSubscription_guildId_subscriberId_targetId_key" ON "VoiceSubscription"("guildId", "subscriberId", "targetId");
