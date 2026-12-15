import React from 'react';
import { act, type ReactTestInstance } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { renderScreen, standardCleanup } from '@/dev/testkit';
import { importMessageViewWithPaneProvider, installMessageViewCommonModuleMocks } from './messageViewTestHelpers';
import type { AgentTextMessage, Message } from '@/sync/domains/messages/messageTypes';
import type { NormalizedMessage } from '@/sync/typesRaw';
import { encodeReplyOptionsSequenceExempt, replyOptionsKey } from '@/sync/domains/session/input/replyOptionsDismissal';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const platformState = vi.hoisted(() => ({
    os: 'ios' as 'ios' | 'android' | 'web',
}));

installMessageViewCommonModuleMocks({
    reactNative: async () => {
        const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
        return createReactNativeWebMock({
            Platform: {
                get OS() {
                    return platformState.os;
                },
                select: (values: Record<string, unknown>) =>
                    values?.[platformState.os] ?? values?.default,
            },
        });
    },
    storage: async (importOriginal) => importOriginal(),
    text: async () => {
        const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
        return createTextModuleMock({ translate: (key: string) => key });
    },
});

vi.mock('expo-clipboard', () => ({
    setStringAsync: vi.fn(async () => true),
}));

vi.mock('@/sync/sync', () => ({
    sync: { submitMessage: vi.fn(), patchSessionMetadataWithRetry: vi.fn() },
}));

vi.mock('@expo/vector-icons', () => ({
    Ionicons: 'Ionicons',
    Octicons: 'Octicons',
}));

function flattenStyle(style: unknown): Record<string, unknown> {
    if (Array.isArray(style)) {
        return Object.assign({}, ...style.filter(Boolean).map(flattenStyle));
    }
    return style && typeof style === 'object' ? style as Record<string, unknown> : {};
}

function findNearestAncestorStyle(node: { parent?: unknown }): Record<string, unknown> {
    let cursor = node.parent as ({ parent?: unknown; props?: { style?: unknown } } | null | undefined);
    while (cursor) {
        const style = flattenStyle(cursor.props?.style);
        if (Object.keys(style).length > 0) return style;
        cursor = cursor.parent as ({ parent?: unknown; props?: { style?: unknown } } | null | undefined);
    }
    return {};
}

describe('MessageView (copy button hitSlop)', () => {
    afterEach(() => {
        standardCleanup();
    });

    it.each(['ios', 'android'] as const)(
        'renders inline message actions on %s instead of relying on long-press dropdowns',
        async (platformOS) => {
            platformState.os = platformOS;
            vi.resetModules();
            const { storage } = await import('@/sync/domains/state/storage');
            storage.setState((state) => ({ settings: { ...state.settings, transcriptMessageSelectionEnabled: true } }));
            const { MessageView } = await importMessageViewWithPaneProvider();
            const { TranscriptMessageSelectionProvider } = await import('./messageSelection/TranscriptMessageSelectionContext');

            const message: any = {
                kind: 'user-text',
                localId: 'local-1',
                id: 'm1',
                text: 'hello',
            };

            const screen = await renderScreen(
                <TranscriptMessageSelectionProvider sessionId="s1" eligibleMessageIdsInOrder={['m1']}>
                    <MessageView message={message} metadata={null} sessionId="s1" />
                </TranscriptMessageSelectionProvider>,
            );

            const copyButtons = screen.findAll(
                (node: any) => node.type === 'Pressable' && node.props?.testID === 'transcript-message-copy:m1',
            );
            expect(copyButtons).toHaveLength(1);

            const selectButtons = screen.findAll(
                (node: any) => node.type === 'Pressable' && node.props?.testID === 'transcript-message-select:m1',
            );
            expect(selectButtons).toHaveLength(1);
            expect(selectButtons[0].props.hitSlop).toBe(15);

            await act(async () => {
                selectButtons[0].props.onPress?.({} as never);
            });
            const selectionCheckbox = screen.findByTestId('transcript-message-select-checkbox:m1');
            if (!selectionCheckbox) throw new Error('expected transcript selection checkbox to render');
            const selectionAnchorStyle = findNearestAncestorStyle(selectionCheckbox);
            expect(selectionAnchorStyle).toMatchObject({ position: 'absolute', right: 0 });
            expect(selectionAnchorStyle).not.toHaveProperty('left');
            expect(selectionAnchorStyle).not.toHaveProperty('marginBottom');

            const longPressables = screen.findAll(
                (node: any) => node.type === 'Pressable' && typeof node.props?.onLongPress === 'function',
            );
            expect(longPressables).toHaveLength(0);

            const dropdowns = screen.findAllByType('DropdownMenu');
            expect(dropdowns).toHaveLength(0);
        },
    );

    it.each([
        ['ios', true],
        ['android', true],
        ['web', true],
    ] as const)(
        'sets transcript markdown selectability on %s to %s',
        async (platformOS, expectedSelectable) => {
            platformState.os = platformOS;
            vi.resetModules();
            const { storage } = await import('@/sync/domains/state/storage');
            storage.setState((state) => ({ settings: { ...state.settings, transcriptMessageSelectionEnabled: true } }));
            const { MessageView } = await importMessageViewWithPaneProvider();
            const { TranscriptMessageSelectionProvider } = await import('./messageSelection/TranscriptMessageSelectionContext');

            const message: any = {
                kind: 'user-text',
                localId: 'local-1',
                id: 'm1',
                text: 'hello',
            };

            const screen = await renderScreen(
                <TranscriptMessageSelectionProvider sessionId="s1" eligibleMessageIdsInOrder={['m1']}>
                    <MessageView message={message} metadata={null} sessionId="s1" />
                </TranscriptMessageSelectionProvider>,
            );

            const text = screen.findByType('EnrichedMarkdownText');
            expect(text.children.join('')).toBe('hello');
            expect(text.props.selectable).toBe(expectedSelectable);
        },
    );

    it('copies a markdown option through its rendered long-press action', async () => {
        platformState.os = 'ios';
        vi.resetModules();
        const Clipboard = await import('expo-clipboard');
        const { MessageView } = await importMessageViewWithPaneProvider();
        const { TranscriptMessageSelectionProvider } = await import('./messageSelection/TranscriptMessageSelectionContext');

        const message: any = {
            kind: 'user-text',
            localId: 'local-1',
            id: 'm1',
            text: [
                '<options>',
                '<option>Run command</option>',
                '</options>',
            ].join('\n'),
        };

        const screen = await renderScreen(
            <TranscriptMessageSelectionProvider sessionId="s1" eligibleMessageIdsInOrder={['m1']}>
                <MessageView message={message} metadata={null} sessionId="s1" />
            </TranscriptMessageSelectionProvider>,
        );

        const [option] = screen.findAll((node) => typeof node.type === 'string'
            && String(node.type) === 'Pressable' && typeof node.props.onLongPress === 'function');
        expect(option).toBeDefined();
        await act(async () => { option.props.onLongPress(); });
        expect(Clipboard.setStringAsync).toHaveBeenCalledWith('Run command');
    });

    it('dismisses all suggested replies without sending the held reply', async () => {
        platformState.os = 'android';
        vi.resetModules();
        const { MessageView } = await importMessageViewWithPaneProvider();
        const { TranscriptReplyOptionsProvider } = await import('./TranscriptReplyOptionsContext');
        const { storage } = await import('@/sync/domains/state/storage');
        const { sync } = await import('@/sync/sync');
        const Clipboard = await import('expo-clipboard');
        vi.mocked(sync.submitMessage).mockClear();
        vi.mocked(Clipboard.setStringAsync).mockClear();
        storage.setState((state) => ({ settings: { ...state.settings, transcriptStreamingSmoothingEnabled: false } }));
        const sessionId = 'reply-options-session';
        storage.setState((state) => ({ sessions: { ...state.sessions, [sessionId]: { id: sessionId, metadata: {} } as any } }));
        // The server boundary: the saved metadata comes back to the app through the session store.
        vi.mocked(sync.patchSessionMetadataWithRetry).mockImplementation(async (id, updater) => {
            storage.setState((state) => ({ sessions: { ...state.sessions,
                [id]: { ...state.sessions[id]!, metadata: updater(state.sessions[id]!.metadata!) } } }));
        });
        const message = {
            kind: 'agent-text', id: 'reply-options', localId: null, createdAt: 1, seq: 1,
            text: 'Which direction?\n\n<options>\n<option>Run command</option>\n<option>Review first</option>\n</options>',
        } satisfies Message;
        const second = {
            ...message, id: 'other-reply-options', createdAt: 2, seq: 2,
            text: 'Another question\n\n<options>\n<option>Continue</option>\n</options>',
        };
        const next = {
            ...message, id: 'next-reply-options', createdAt: 3, seq: 3,
            text: 'Next question\n\n<options>\n<option>Proceed</option>\n</options>',
        };
        const incomplete = { ...next, text: next.text.replace('\n</options>', '') };
        storage.getState().applyMessages(sessionId, [message, second, incomplete].map((row) => ({
            id: row.id,
            seq: row.seq,
            localId: row.localId,
            createdAt: row.createdAt,
            isSidechain: false,
            role: 'agent',
            content: [{ type: 'text', text: row.text, uuid: row.id, parentUUID: null }],
        })));
        const transcript = storage.getState().sessionMessages[sessionId];
        const [firstRow, secondRow, incompleteRow] = transcript.messageIdsOldestFirst.map((id) => transcript.messagesById[id]);
        const renderRows = (messages: readonly Message[]) => (
            <TranscriptReplyOptionsProvider sessionId={sessionId}>
                {messages.map((row) => <MessageView key={row.id} message={row} metadata={null} sessionId={sessionId}
                    interaction={{ canSendMessages: true, canApprovePermissions: false }} />)}
            </TranscriptReplyOptionsProvider>
        );
        const screen = await renderScreen(renderRows([firstRow, secondRow, incompleteRow]));
        const options = () => screen.findAll((node) => String(node.type) === 'Pressable'
            && typeof node.props.onLongPress === 'function');
        expect(options()).toHaveLength(3);
        expect(options()[0].props.delayLongPress).toBe(850);

        const { onLongPress, onPress } = options()[0].props;
        await act(async () => { onLongPress(); onPress(); });

        expect(options()).toHaveLength(0);
        expect(screen.findAllByType('EnrichedMarkdownText').map((node) => node.props.markdown))
            .toEqual(expect.arrayContaining(['Which direction?', 'Another question']));
        const dismissedNotes = screen.findAll((node) => String(node.type) === 'Text'
            && node.props.children === 'tools.askUserQuestion.replyOptionsDismissed');
        expect(dismissedNotes).toHaveLength(1);
        // The note is a subdued status line, not message text: it must use the theme's secondary ink.
        const { createThemeFixture } = await import('@/dev/testkit/fixtures/themeFixtures');
        const noteColor = [dismissedNotes[0]!.props.style].flat(Infinity)
            .map((entry) => (entry as { color?: unknown } | null)?.color).filter(Boolean).at(-1);
        const fixtureTheme = createThemeFixture() as { colors: { text: { secondary: string } } };
        expect(noteColor).toBe(fixtureTheme.colors.text.secondary);
        expect(sync.submitMessage).not.toHaveBeenCalled();
        expect(Clipboard.setStringAsync).not.toHaveBeenCalled();

        if (firstRow.kind !== 'agent-text') throw new Error('Expected agent reply options');
        const updatedFirstRow = {
            ...firstRow,
            text: firstRow.text.replace('</options>', '<option>New direction</option>\n</options>'),
        };
        await screen.update(renderRows([updatedFirstRow, secondRow, incompleteRow]));
        expect(options()).toHaveLength(1);
        await act(async () => { options()[0].props.onPress(); });
        expect(sync.submitMessage).toHaveBeenCalledWith(sessionId, 'New direction', undefined, undefined, {
            callerSurface: 'message_option',
        });
        vi.mocked(sync.submitMessage).mockClear();

        const completedRow = { ...next, id: incompleteRow.id };
        await screen.update(renderRows([firstRow, completedRow]));
        expect(options()).toHaveLength(1);
        await act(async () => { options()[0].props.onPress(); });
        expect(sync.submitMessage).toHaveBeenCalledWith(sessionId, 'Proceed', undefined, undefined, {
            callerSurface: 'message_option',
        });

        expect(storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1)
            .toMatchObject({ v: 1, throughSeq: 2 });

        // Another device, or a reopened session: only the synced metadata remains, with new local ids.
        standardCleanup();
        const reopened = await renderScreen(renderRows([firstRow, secondRow].map((row) => ({ ...row, id: `reloaded-${row.id}` }))));
        expect(reopened.findAll((node) => String(node.type) === 'Pressable'
            && typeof node.props.onLongPress === 'function')).toHaveLength(0);
        expect(reopened.findAll((node) => String(node.type) === 'Text'
            && node.props.children === 'tools.askUserQuestion.replyOptionsDismissed')).toHaveLength(1);
    });

    it('stores a fork-origin row dismissal with the open transcript session', async () => {
        platformState.os = 'android';
        vi.resetModules();
        const { MessageView } = await importMessageViewWithPaneProvider();
        const { TranscriptReplyOptionsProvider } = await import('./TranscriptReplyOptionsContext');
        const { storage } = await import('@/sync/domains/state/storage');
        const { sync } = await import('@/sync/sync');
        const childSessionId = 'fork-child-session';
        const originSessionId = 'fork-origin-session';
        storage.setState((state) => ({
            sessions: {
                ...state.sessions,
                [childSessionId]: { id: childSessionId, metadata: {} } as any,
                [originSessionId]: { id: originSessionId, metadata: {} } as any,
            },
        }));
        vi.mocked(sync.patchSessionMetadataWithRetry).mockImplementation(async (id, updater) => {
            storage.setState((state) => ({
                sessions: {
                    ...state.sessions,
                    [id]: { ...state.sessions[id]!, metadata: updater(state.sessions[id]!.metadata!) },
                },
            }));
        });
        const message = {
            id: 'origin-reply',
            realID: 'origin-reply',
            localId: null,
            seq: 12,
            createdAt: 120,
            kind: 'agent-text',
            text: 'Question from the parent\n<options>\n<option>Continue</option>\n</options>',
        } satisfies Message;
        const secondMessage: Message = {
            ...message,
            id: 'origin-reply-two',
            realID: 'origin-reply-two',
            seq: 13,
            createdAt: 130,
            text: 'Another parent question\n<options>\n<option>Review</option>\n</options>',
        };
        storage.getState().applyMessages(childSessionId, [message, secondMessage].map((row) => ({
            id: row.id,
            seq: row.seq,
            localId: row.localId,
            createdAt: row.createdAt,
            isSidechain: false,
            role: 'agent',
            content: [{ type: 'text', text: row.text, uuid: row.id, parentUUID: null }],
        })));
        const render = () => (
            <TranscriptReplyOptionsProvider sessionId={childSessionId}>
                {[message, secondMessage].map((row) => (
                    <MessageView
                        key={row.id}
                        message={row}
                        metadata={null}
                        sessionId={originSessionId}
                        interaction={{ canSendMessages: false, canApprovePermissions: false }}
                    />
                ))}
            </TranscriptReplyOptionsProvider>
        );
        const screen = await renderScreen(render());
        const options = () => screen.findAll((node) => String(node.type) === 'Pressable'
            && typeof node.props.onLongPress === 'function');
        expect(options()).toHaveLength(2);

        await act(async () => { options()[0].props.onLongPress(); });

        expect(sync.patchSessionMetadataWithRetry).toHaveBeenCalledWith(childSessionId, expect.any(Function));
        expect(storage.getState().sessions[childSessionId]?.metadata?.dismissedReplyOptionsV1)
            .toMatchObject({ v: 1, throughSeq: 0, notedKeys: ['origin-reply:0'] });
        expect(storage.getState().sessions[childSessionId]?.metadata?.dismissedReplyOptionsV1?.hiddenKeys)
            .toHaveLength(2);
        expect(storage.getState().sessions[originSessionId]?.metadata?.dismissedReplyOptionsV1).toBeUndefined();
        await screen.update(render());
        expect(options()).toHaveLength(0);
    });

    it('does not sweep reply options that have arrived but are not yet presented', async () => {
        platformState.os = 'android';
        vi.resetModules();
        const { MessageView } = await importMessageViewWithPaneProvider();
        const { TranscriptReplyOptionsProvider } = await import('./TranscriptReplyOptionsContext');
        const { storage } = await import('@/sync/domains/state/storage');
        const { sync } = await import('@/sync/sync');
        const sessionId = 'streaming-reply-options';
        storage.setState((state) => ({
            settings: {
                ...state.settings,
                transcriptStreamingSmoothingEnabled: true,
                transcriptStreamingMarkdownRenderingEnabled: true,
                transcriptStreamingPartialOutputEnabled: true,
            },
            sessions: {
                ...state.sessions,
                [sessionId]: {
                    id: sessionId,
                    metadata: { dismissedReplyOptionsV1: { v: 1, throughSeq: 7, notedKeys: [] } },
                } as any,
            },
        }));
        let finishSave: (() => void) | null = null;
        vi.mocked(sync.patchSessionMetadataWithRetry).mockImplementation((id, updater) => (
            new Promise<void>((resolve) => {
                finishSave = () => {
                    storage.setState((state) => ({
                        sessions: {
                            ...state.sessions,
                            [id]: { ...state.sessions[id]!, metadata: updater(state.sessions[id]!.metadata!) },
                        },
                    }));
                    resolve();
                };
            })
        ));
        const first: AgentTextMessage = {
            id: 'presented-reply',
            realID: 'presented-reply',
            localId: null,
            createdAt: 1,
            kind: 'agent-text',
            text: 'First question\n<options>\n<option>Option A</option>\n</options>',
        };
        const later: AgentTextMessage = {
            id: 'streamed-reply',
            realID: 'streamed-reply',
            localId: null,
            seq: 5,
            createdAt: 2,
            kind: 'agent-text',
            text: 'Later question',
            meta: {
                happierStreamSegmentV1: {
                    v: 1,
                    segmentKind: 'assistant',
                    segmentLocalId: 'streamed-segment',
                    segmentState: 'streaming',
                    updatedAtMs: 2,
                },
            },
        };
        const toRaw = (message: AgentTextMessage): NormalizedMessage => ({
            id: message.id,
            seq: message.seq,
            localId: message.localId,
            createdAt: message.createdAt,
            isSidechain: false,
            meta: message.meta,
            role: 'agent',
            content: [{ type: 'text', text: message.text, uuid: message.id, parentUUID: null }],
        });
        storage.getState().applyMessages(sessionId, [first, later].map(toRaw));
        const render = (laterMessage: AgentTextMessage, laterIsHistorical = false) => (
            <TranscriptReplyOptionsProvider sessionId={sessionId}>
                <MessageView message={first} metadata={null} sessionId={sessionId} historical={true}
                    interaction={{ canSendMessages: true, canApprovePermissions: false }} />
                <MessageView message={laterMessage} metadata={null} sessionId={sessionId} historical={laterIsHistorical}
                    interaction={{ canSendMessages: true, canApprovePermissions: false }} />
            </TranscriptReplyOptionsProvider>
        );
        const screen = await renderScreen(render(later));
        const options = () => screen.findAll((node) => String(node.type) === 'Pressable'
            && typeof node.props.onLongPress === 'function');
        expect(options()).toHaveLength(1);

        const streamed: AgentTextMessage = {
            ...later,
            text: 'Later question\n<options>\n<option>Option B</option>\n</options>',
        };
        await act(async () => { storage.getState().applyMessages(sessionId, [toRaw(first), toRaw(streamed)]); });
        await screen.update(render(streamed));
        expect(options()).toHaveLength(1);

        await act(async () => { options()[0].props.onLongPress(); });
        expect(storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1)
            .toEqual({ v: 1, throughSeq: 7, notedKeys: [] });
        await screen.update(render(streamed, true));
        expect(options()).toHaveLength(1);

        if (!finishSave) throw new Error('Expected a pending session metadata save');
        await act(async () => { finishSave!(); });
        const dismissal = storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1;
        expect(dismissal?.throughSeq).toBe(7);
        expect(dismissal?.hiddenKeys).toContain(encodeReplyOptionsSequenceExempt(replyOptionsKey(later)));

        await screen.update(render(streamed, true));
        expect(options()).toHaveLength(1);
    });

    it.each(['streaming', null] as const)(
        'keeps an unmounted %s stream row eligible when its options arrive after a sweep',
        async (segmentState) => {
            platformState.os = 'android';
            vi.resetModules();
            const { MessageView } = await importMessageViewWithPaneProvider();
            const { TranscriptReplyOptionsProvider } = await import('./TranscriptReplyOptionsContext');
            const { storage } = await import('@/sync/domains/state/storage');
            const { sync } = await import('@/sync/sync');
            const sessionId = `unmounted-streaming-reply-options-${segmentState ?? 'missing'}`;
            storage.setState((state) => ({
                sessions: { ...state.sessions, [sessionId]: { id: sessionId, metadata: {} } as any },
            }));
            vi.mocked(sync.patchSessionMetadataWithRetry).mockImplementation(async (id, updater) => {
                storage.setState((state) => ({
                    sessions: {
                        ...state.sessions,
                        [id]: { ...state.sessions[id]!, metadata: updater(state.sessions[id]!.metadata!) },
                    },
                }));
            });

            const pressed: AgentTextMessage = {
                id: 'pressed-reply',
                localId: null,
                createdAt: 2,
                seq: 7,
                kind: 'agent-text',
                text: 'Current question\n<options>\n<option>Continue</option>\n</options>',
            };
            const unmountedStream: AgentTextMessage = {
                id: 'unmounted-stream',
                localId: null,
                createdAt: 1,
                seq: 5,
                kind: 'agent-text',
                text: 'Earlier question',
                meta: {
                    happierStreamSegmentV1: {
                        v: 1,
                        segmentKind: 'assistant',
                        segmentLocalId: 'unmounted-segment',
                        segmentState,
                        updatedAtMs: 1,
                    },
                },
            };
            const toRaw = (message: AgentTextMessage): NormalizedMessage => ({
                id: message.id,
                seq: message.seq,
                localId: message.localId,
                createdAt: message.createdAt,
                isSidechain: false,
                meta: message.meta,
                role: 'agent',
                content: [{ type: 'text', text: message.text, uuid: message.id, parentUUID: null }],
            });
            storage.getState().applyMessages(sessionId, [unmountedStream, pressed].map(toRaw));
            const transcript = storage.getState().sessionMessages[sessionId]!;
            const pressedRow = transcript.messageIdsOldestFirst
                .map((id) => transcript.messagesById[id])
                .find((message) => message.seq === pressed.seq)!;
            const unmountedRow = transcript.messageIdsOldestFirst
                .map((id) => transcript.messagesById[id])
                .find((message) => message.seq === unmountedStream.seq)!;
            const renderRows = (rows: readonly Message[]) => (
                <TranscriptReplyOptionsProvider sessionId={sessionId}>
                    {rows.map((row) => (
                        <MessageView
                            key={row.id}
                            message={row}
                            metadata={null}
                            sessionId={sessionId}
                            interaction={{ canSendMessages: true, canApprovePermissions: false }}
                        />
                    ))}
                </TranscriptReplyOptionsProvider>
            );
            const screen = await renderScreen(renderRows([pressedRow]));
            const options = () => screen.findAll((node) => String(node.type) === 'Pressable'
                && typeof node.props.onLongPress === 'function');
            expect(options()).toHaveLength(1);
            await act(async () => { options()[0].props.onLongPress(); });

            const completedStream: AgentTextMessage = {
                ...(unmountedRow as AgentTextMessage),
                text: 'Earlier question\n<options>\n<option>Earlier option</option>\n</options>',
                meta: {
                    happierStreamSegmentV1: {
                        v: 1,
                        segmentKind: 'assistant',
                        segmentLocalId: 'unmounted-segment',
                        segmentState: 'complete',
                        updatedAtMs: 3,
                    },
                },
            };
            expect(storage.getState().sessions[sessionId]?.metadata?.dismissedReplyOptionsV1?.hiddenKeys)
                .toContain(encodeReplyOptionsSequenceExempt(replyOptionsKey(unmountedRow)));
            await act(async () => { storage.getState().applyMessages(sessionId, [toRaw(completedStream)]); });
            const completedRow = storage.getState().sessionMessages[sessionId]!.messagesById[unmountedRow.id]!;
            await screen.update(renderRows([completedRow]));

            expect(options()).toHaveLength(1);
        },
    );

    it('collapses every dismissed row, covers rows without seq and rolls back only the failed save', async () => {
        platformState.os = 'android';
        vi.resetModules();
        const { MessageView } = await importMessageViewWithPaneProvider();
        const { TranscriptReplyOptionsProvider } = await import('./TranscriptReplyOptionsContext');
        const { TranscriptRowLayoutMutationProvider } = await import('./measurement/TranscriptRowLayoutMutationContext');
        const { storage } = await import('@/sync/domains/state/storage');
        const { sync } = await import('@/sync/sync');
        const sessionId = 'reply-options-failures';
        const ask = (id: string, createdAt: number): Message => ({
            kind: 'agent-text', id, localId: id, createdAt,
            text: `Question ${id}\n\n<options>\n<option>Pick ${id}</option>\n</options>`,
        });
        const first = ask('first', 1);
        const second = ask('second', 2);
        const later = { ...ask('later', 3), seq: 9 };
        const load = (rows: Message[]) => storage.setState((state) => ({
            sessions: { ...state.sessions, [sessionId]: { id: sessionId, metadata: {} } as any },
            sessionMessages: { ...state.sessionMessages, [sessionId]: {
                messageIdsOldestFirst: rows.map((row) => row.id),
                messagesById: Object.fromEntries(rows.map((row) => [row.id, row])),
            } as any },
        }));
        load([first, second]);
        let rejectFirstSave: (error: Error) => void = () => {};
        vi.mocked(sync.patchSessionMetadataWithRetry)
            .mockImplementationOnce(() => new Promise<void>((_resolve, reject) => { rejectFirstSave = reject; }))
            .mockImplementation(() => new Promise<void>(() => {}));
        const collapsed = vi.fn();
        const render = (rows: Message[]) => (
            <TranscriptRowLayoutMutationProvider value={collapsed}>
                <TranscriptReplyOptionsProvider sessionId={sessionId}>
                    {rows.map((row) => <MessageView key={row.id} message={row} metadata={null} sessionId={sessionId}
                        interaction={{ canSendMessages: true, canApprovePermissions: false }} />)}
                </TranscriptReplyOptionsProvider>
            </TranscriptRowLayoutMutationProvider>
        );
        const screen = await renderScreen(render([first, second]));
        const options = () => screen.findAll((node) => String(node.type) === 'Pressable'
            && typeof node.props.onLongPress === 'function');

        await act(async () => { options()[1].props.onLongPress(); });
        expect(options()).toHaveLength(0);
        expect(collapsed.mock.calls.map(([mutation]) => mutation.sourceId).sort()).toEqual(['first', 'second']);

        await act(async () => { load([first, second, later]); });
        await screen.update(render([first, second, later]));
        await act(async () => { options()[0].props.onLongPress(); });
        expect(options()).toHaveLength(0);

        vi.spyOn(console, 'error').mockImplementation(() => {});
        await act(async () => { rejectFirstSave(new Error('offline')); });
        // The second press is still saving and swept every loaded row, so a failed first save restores nothing.
        expect(options()).toHaveLength(0);
    });

    it.each(['user', 'structured-user', 'agent', 'web'] as const)(
        'keeps the %s hover wrapper from capturing native gestures while child copy remains usable',
        async (branch) => {
            platformState.os = branch === 'web' ? 'web' : 'android';
            vi.resetModules();
            const { MessageView } = await importMessageViewWithPaneProvider();
            const Clipboard = await import('expo-clipboard');
            const message = {
                kind: branch === 'agent' ? 'agent-text' : 'user-text',
                id: 'gesture-message', localId: 'gesture-local', createdAt: 1,
                text: '```ts\nconst value = 1;\n```',
                ...(branch === 'structured-user' ? {
                    meta: { happier: { kind: 'review_comments.v1', payload: {
                        sessionId: 's1', comments: [{
                            id: 'comment', filePath: 'src/file.ts', source: 'file',
                            body: 'Review this line', createdAt: 1,
                            anchor: { kind: 'fileLine', startLine: 1 },
                            snapshot: { selectedLines: ['const value = 1;'], beforeContext: [], afterContext: [] },
                        }],
                    } } },
                } : {}),
            } satisfies Message;
            const screen = await renderScreen(<MessageView message={message} metadata={null} sessionId="s1" />);
            const copyButton = screen.findByTestId('transcript-message-copy:gesture-message');
            if (!copyButton) throw new Error('Missing child copy action');
            const ancestors: ReactTestInstance[] = [];
            for (let node = copyButton.parent; node; node = node.parent) {
                if (typeof node.type === 'string') ancestors.push(node);
            }
            // A hover-only message host must neither acquire the RN JS responder nor
            // publish the available message and its actions as a disabled accessibility node.
            expect(ancestors.some((node) => String(node.type) === 'Pressable')).toBe(false);
            expect(ancestors.some((node) => node.props.disabled === true
                || node.props.accessibilityState?.disabled === true)).toBe(false);
            if (branch === 'web') {
                const wrapper = ancestors.find((node) => typeof node.props.onPointerEnter === 'function');
                if (!wrapper) throw new Error('Missing passive hover host');
                const actions = () => screen.findAllHostsByTestId('transcript-message-actions:gesture-message')[0];
                expect(flattenStyle(actions().props.style).pointerEvents).toBe('none');
                await act(async () => { wrapper.props.onPointerEnter(); });
                expect(flattenStyle(actions().props.style).pointerEvents).toBe('auto');
                await act(async () => { wrapper.props.onPointerLeave(); });
                expect(flattenStyle(actions().props.style).pointerEvents).toBe('none');
            }
            expect(copyButton.props.disabled).not.toBe(true);
            const writes = vi.mocked(Clipboard.setStringAsync);
            writes.mockClear();
            await act(async () => { await copyButton.props.onPress(); });
            expect(writes).toHaveBeenCalledWith(message.text);
        },
    );

    it('clears the copied glyph and reports a refused retry after a successful message copy', async () => {
        platformState.os = 'android';
        vi.resetModules();
        const { MessageView } = await importMessageViewWithPaneProvider();
        const Clipboard = await import('expo-clipboard');
        const { Modal } = await import('@/modal');
        const writes = vi.mocked(Clipboard.setStringAsync);
        writes.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
        const alert = vi.mocked(Modal.alert);
        alert.mockClear();
        const message = {
            kind: 'agent-text', id: 'copy-retry-message', localId: null, createdAt: 1, text: 'Copy this message',
        } satisfies Message;
        const screen = await renderScreen(<MessageView message={message} metadata={null} sessionId="s1" />);
        const button = screen.findByTestId('transcript-message-copy:copy-retry-message');
        if (!button) throw new Error('Missing message copy action');
        const glyph = () => button.findAll((node) => typeof node.type === 'string'
            && String(node.type) === 'Icon')[0]?.props.name;
        await act(async () => { await button.props.onPress(); });
        expect(glyph()).toBe('check');
        expect(alert).not.toHaveBeenCalled();
        await act(async () => { await button.props.onPress(); });
        expect(glyph()).toBe('copy');
        expect(alert).toHaveBeenCalledWith('common.error', 'items.failedToCopyToClipboard');
    });

});
