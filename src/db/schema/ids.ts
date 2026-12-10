import { uuid } from "drizzle-orm/pg-core";
import { v7 as uuidv7 } from "uuid";

/**
 * Application-generated UUIDv7 primary key. Time-sortable and portable across
 * Neon and vanilla PostgreSQL (no DB extension/version dependency).
 */
export const uuidV7PrimaryKey = () =>
  uuid("id")
    .primaryKey()
    .$defaultFn(() => uuidv7());
