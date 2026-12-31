import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serializerCompiler, validatorCompiler, type ZodTypeProvider } from "fastify-type-provider-zod";

import { enableAuthentication } from "@/app/api/utils/enableAuthentication";
import { auth } from "@/app/auth/auth";
import { db } from "@/storage/db";
import { createLightSqliteHarness, type LightSqliteHarness } from "@/testkit/lightSqliteHarness";
import { registerSessionPatchRoute } from "./registerSessionPatchRoute";

describe("atomic direct history import", () => {
    let harness: LightSqliteHarness;
    const app = Fastify({ logger: false }).withTypeProvider<ZodTypeProvider>();

    beforeAll(async () => {
        harness = await createLightSqliteHarness({ tempDirPrefix: "happier-history-", initAuth: true });
        app.setValidatorCompiler(validatorCompiler);
        app.setSerializerCompiler(serializerCompiler);
        enableAuthentication(app);
        registerSessionPatchRoute(app);
    }, 180_000);

    afterAll(async () => {
        await app.close();
        await harness?.close();
    });

    it("never mixes two conversions racing on the same binding", async () => {
        const account = await db.account.create({ data: { publicKey: randomUUID() } });
        const session = await db.session.create({
            data: { accountId: account.id, tag: randomUUID(), metadata: "original", active: false },
        });
        const token = await auth.createToken(account.id);
        const replies = await Promise.all(["one", "two"].map(ciphertext => app.inject({
            method: "PATCH", url: `/v2/sessions/${session.id}`, headers: { authorization: `Bearer ${token}` },
            payload: { historyImport: {
                ciphertext, expectedVersion: 0,
                messages: [1, 2].map(n => ({
                    localId: `direct-import:v1:${ciphertext}:${n}`, content: { t: "encrypted", c: ciphertext },
                })),
            } },
        })));
        expect(replies.filter(reply => reply.json().success)).toHaveLength(1);
        const stored = await db.session.findUniqueOrThrow({ where: { id: session.id } });
        const rows = await db.sessionMessage.findMany({ where: { sessionId: session.id }, orderBy: { seq: "asc" } });
        expect(rows.map(row => row.localId)).toEqual([1, 2].map(n => `direct-import:v1:${stored.metadata}:${n}`));
        expect(stored).toMatchObject({ seq: 2, metadataVersion: 1, lastViewedSessionSeq: 2 });
    });

    it.each(["idle", "archived", "active", "relinked", "invalid"] as const)("commits all messages and metadata or neither: %s", async state => {
        const account = await db.account.create({ data: { publicKey: randomUUID() } });
        const session = await db.session.create({ data: {
            accountId: account.id, tag: randomUUID(), metadata: "original", active: state === "active",
            archivedAt: state === "archived" ? new Date() : null, metadataVersion: state === "relinked" ? 1 : 0,
        } });
        const response = await app.inject({
            method: "PATCH", url: `/v2/sessions/${session.id}`,
            headers: { authorization: `Bearer ${await auth.createToken(account.id)}` },
            payload: { historyImport: {
                expectedVersion: 0, ciphertext: "converted",
                messages: [
                    { localId: "direct-import:v1:first", content: { t: "encrypted", c: "first" }, createdAt: 1_700_000_000_000 },
                    { localId: "direct-import:v1:second", content: state === "invalid" ? { t: "plain", v: {} } : { t: "encrypted", c: "second" } },
                ],
            } },
        });
        const stored = await db.session.findUniqueOrThrow({ where: { id: session.id } });
        const rows = await db.sessionMessage.findMany({ where: { sessionId: session.id }, orderBy: { seq: "asc" } });
        if (state === "idle") {
            expect(response.json()).toMatchObject({ success: true, metadata: { version: 1 } });
            expect(stored).toMatchObject({ seq: 2, metadata: "converted" });
            expect(rows.map(row => row.localId)).toEqual(["direct-import:v1:first", "direct-import:v1:second"]);
            expect(rows[0]!.createdAt.getTime()).toBe(1_700_000_000_000);
        } else {
            expect(response.json().success).not.toBe(true);
            expect(stored).toMatchObject({ seq: 0, metadata: "original" });
            expect(rows).toHaveLength(0);
        }
    });
});
