import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

import { withAuthenticatedTestApp } from "../../testkit/sqliteFastify";
import { versionRoutes } from "./versionRoutes";
import packageJson from "../../../../../package.json";
import forkBuild from "../../../../../../../fork/build-version.json";

describe("versionRoutes GET /v1/version", () => {
    afterEach(() => vi.unstubAllEnvs());

    it("embeds the current fork build number", () => {
        expect(forkBuild.version).toBe(readFileSync(new URL('../../../../../../../fork/VERSION', import.meta.url), 'utf8').trim());
    });

    it("includes the server package version in reachability responses", async () => {
        vi.stubEnv("HAPPIER_RELEASE_SOURCE_SHA", "");
        await withAuthenticatedTestApp(versionRoutes, async (app) => {
            const response = await app.inject({ method: "GET", url: "/v1/version" });
            expect(response.statusCode).toBe(200);
            expect(response.json()).toEqual({ ok: true, version: packageJson.version, fork_version: forkBuild.version, fork_release: forkBuild.release });
        });
    });

    it("includes the deployed source revision when provided", async () => {
        vi.stubEnv("HAPPIER_RELEASE_SOURCE_SHA", "a".repeat(40));
        await withAuthenticatedTestApp(versionRoutes, async (app) => {
            const response = await app.inject({ method: "GET", url: "/v1/version" });
            expect(response.statusCode).toBe(200);
            expect(response.json()).toEqual({ ok: true, version: packageJson.version, fork_version: forkBuild.version, fork_release: forkBuild.release, source_sha: "a".repeat(40) });
        });
    });
});
