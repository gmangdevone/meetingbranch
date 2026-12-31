import { index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { registrationsTable } from "./registrations";

// Private annotations, deliberately independent of receipts and allocations.
export const registrationPaymentNotesTable = pgTable("registration_payment_notes", {
  id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
  registrationId: integer("registration_id").notNull().references(() => registrationsTable.id, { onDelete: "cascade" }),
  authorId: text("author_id").notNull(),
  text: text("text").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [index("registration_payment_notes_reg_idx").on(t.registrationId)]);
