// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { createSessionFixture, renderScreen, standardCleanup } from '@/dev/testkit';
import { buildSessionListRenderableFromSession } from '@/sync/domains/session/listing/sessionListRenderable';
import { storage } from '@/sync/domains/state/storageStore';
import { t, type TranslationKeyNoParams } from '@/text';
import { SessionDocumentTitle } from './SessionDocumentTitle';

const route = vi.hoisted(() => ({
    segments: ['(app)', 'index'],
    params: {} as Record<string, string>,
}));

vi.mock('expo-router', async () => {
    const { createExpoRouterMock } = await import('@/dev/testkit/mocks/router');
    return createExpoRouterMock({
        segments: () => route.segments,
        params: () => route.params,
    }).module;
});

const initialState = storage.getState();
afterEach(() => {
    standardCleanup();
    storage.setState(initialState, true);
});

it('tracks the active session name as it loads, changes, and leaves the foreground route', async () => {
    document.title = 'Happier (preview)';
    route.segments = ['(app)', 'session', '[id]'];
    route.params = { id: 'alpha', serverId: 'server-a' };
    storage.setState({ sessions: {}, sessionListRenderables: {}, sessionListViewDataByServerId: {} });
    const screen = await renderScreen(<SessionDocumentTitle enabled />);
    expect(document.title).toBe('Happier (preview)');

    const metadata = { path: '/project', host: 'host', machineId: 'machine', name: 'Alpha' };
    const alpha = { ...createSessionFixture({ id: 'alpha', metadata }), serverId: 'server-a' };
    const beta = createSessionFixture({ id: 'beta', metadata: { ...metadata, name: 'Beta' } });
    const cachedAlpha = buildSessionListRenderableFromSession(alpha);
    await React.act(async () => storage.setState({
        sessionListViewDataByServerId: {
            'server-a': [{ type: 'session', serverId: 'server-a', session: cachedAlpha }],
        },
    }));
    expect(document.title).toBe('Happier - Alpha');

    await React.act(async () => storage.setState({ sessions: { alpha, beta } }));
    expect(document.title).toBe('Happier - Alpha');

    const renamedAlpha = { ...alpha, metadata: { ...metadata, summary: { text: 'Renamed Alpha', updatedAt: 1 } } };
    await React.act(async () => storage.setState({ sessions: { alpha: renamedAlpha, beta } }));
    expect(document.title).toBe('Happier - Renamed Alpha');

    route.params = { id: 'alpha', serverId: 'server-b' };
    await screen.update(<SessionDocumentTitle enabled />);
    expect(document.title).toBe('Happier (preview)');

    route.segments = ['(app)', 'session', '[id]', 'info'];
    route.params = { id: 'beta' };
    await screen.update(<SessionDocumentTitle enabled />);
    expect(document.title).toBe('Happier - Beta');

    route.segments = ['(app)', 'new'];
    await screen.update(<SessionDocumentTitle enabled />);
    expect(document.title).toBe('Happier (preview)');

    route.segments = ['(app)', 'session', '[id]'];
    await screen.update(<SessionDocumentTitle enabled />);
    expect(document.title).toBe('Happier - Beta');
    await screen.update(<SessionDocumentTitle enabled={false} />);
    expect(document.title).toBe('Happier (preview)');
});

it('names Settings pages with their full menu path', async () => {
    document.title = 'Happier (preview)';
    route.params = {};
    route.segments = ['(app)', 'settings'];
    const screen = await renderScreen(<SessionDocumentTitle enabled />);
    const visit = async (...path: string[]) => {
        route.segments = ['(app)', 'settings', ...path];
        await screen.update(<SessionDocumentTitle enabled />);
        return document.title;
    };
    const expected = (...keys: TranslationKeyNoParams[]) => `Happier - ${keys.map((key) => t(key)).join('>')}`;

    expect(document.title).toBe(expected('settings.title'));
    expect(await visit('appearance', 'themes')).toBe(
        expected('settings.title', 'settings.appearance', 'settingsAppearance.themeProfiles.title'),
    );
    expect(await visit('connected-services')).toBe(expected('settings.title', 'settings.connectedServices'));
    expect(await visit('prompts', 'skills')).toBe(
        expected('settings.title', 'settings.prompts', 'promptLibrary.skills'),
    );
    expect(await visit('prompts')).toBe(expected('settings.title', 'settings.prompts'));
    await screen.update(<SessionDocumentTitle enabled={false} />);
    expect(document.title).toBe('Happier (preview)');
});
