import { randomUUID } from "node:crypto";
import { AccountBindingConflictError, type AccountBinding, type AccountPrincipalStorage as AccountPrincipalStoragePort, type ServiceIdentity } from "@minu/channels-core";
import { and, eq } from "drizzle-orm";
import type { ResultSet } from "@libsql/client";
import type { SQLiteTransaction } from "drizzle-orm/sqlite-core";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import * as schema from "./schema.ts";

function identifier(value: string): void {
  if (typeof value !== "string" || !value.trim() || value.length > 512 || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("Invalid account binding identifier");
  }
}

/** Trusted private persistence; this does not authenticate a credential or grant workspace access. */
export class AccountPrincipalStorage implements AccountPrincipalStoragePort {
  constructor(private readonly database: LibSQLDatabase<typeof schema> | SQLiteTransaction<"async", ResultSet, typeof schema, ExtractTablesWithRelations<typeof schema>>) {}

  async existingServiceIdentity(): Promise<ServiceIdentity | undefined> {
    const [row] = await this.database.select().from(schema.serviceIdentity).where(eq(schema.serviceIdentity.singleton, "authority")).limit(1);
    return row ? { serviceId: row.serviceId, createdAt: row.createdAt } : undefined;
  }

  async getServiceIdentity(): Promise<ServiceIdentity> {
    const table = schema.serviceIdentity;
    const [existing] = await this.database.select().from(table).where(eq(table.singleton, "authority")).limit(1);
    if (existing) return { serviceId: existing.serviceId, createdAt: existing.createdAt };
    await this.database.insert(table).values({ singleton: "authority", serviceId: randomUUID(), createdAt: new Date().toISOString() })
      .onConflictDoNothing();
    const [row] = await this.database.select().from(table).where(eq(table.singleton, "authority")).limit(1);
    if (!row) throw new Error("Service authority is unavailable");
    return { serviceId: row.serviceId, createdAt: row.createdAt };
  }

  async getAccount(providerId: string, subject: string): Promise<AccountBinding | undefined> {
    identifier(providerId); identifier(subject);
    const table = schema.accountPrincipals;
    const [row] = await this.database.select().from(table)
      .where(and(eq(table.providerId, providerId), eq(table.subject, subject))).limit(1);
    return row;
  }

  async existingAccountForIdentity(identityId: string): Promise<AccountBinding | undefined> {
    identifier(identityId);
    return (await this.database.select().from(schema.accountPrincipals).where(eq(schema.accountPrincipals.identityId, identityId)).limit(1))[0];
  }

  async bindAccount(input: { providerId: string; subject: string; identityId: string }): Promise<AccountBinding> {
    identifier(input.providerId); identifier(input.subject); identifier(input.identityId);
    const timestamp = new Date().toISOString();
    await this.database.insert(schema.accountPrincipals).values({ ...input, accountId: randomUUID(), status: "active", createdAt: timestamp, updatedAt: timestamp })
      .onConflictDoNothing();
    const row = await this.getAccount(input.providerId, input.subject);
    if (!row || row.identityId !== input.identityId) throw new AccountBindingConflictError();
    // Returning an existing disabled account must never silently re-enable it.
    return row;
  }

  async setAccountStatus(accountId: string, status: AccountBinding["status"]): Promise<boolean> {
    identifier(accountId);
    if (status !== "active" && status !== "disabled") throw new Error("Invalid account status");
    const table = schema.accountPrincipals;
    return (await this.database.update(table).set({ status, updatedAt: new Date().toISOString() })
      .where(eq(table.accountId, accountId)).returning({ id: table.accountId })).length === 1;
  }
}
