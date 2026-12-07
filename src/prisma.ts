import { PrismaClient } from "./generated/prisma/client.js";
import { PrismaLibSql } from "@prisma/adapter-libsql";

import randomExtension from "./extensions/random.js";

const { DATABASE_URL, NODE_ENV } = process.env;

if (!DATABASE_URL) {
  throw new Error("DATABASE_URL is not set");
}

const adapter = new PrismaLibSql({ url: DATABASE_URL });

const prisma = new PrismaClient({
  adapter,
  log:
    NODE_ENV === "production" ? ["warn", "error"] : ["query", "info", "warn"],
}).$extends(randomExtension());

export default prisma;
