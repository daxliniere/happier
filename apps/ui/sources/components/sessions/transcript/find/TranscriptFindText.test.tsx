import * as React from 'react';
import { act } from 'react-test-renderer';
import { afterEach, describe, expect, it } from 'vitest';

import { Text } from '@/components/ui/text/Text';
import { renderScreen, standardCleanup } from '@/dev/testkit';
import type { Message } from '@/sync/domains/messages/messageTypes';

import { PublishFindText, TranscriptFindText, TranscriptFindTextProvider } from './TranscriptFindText';
import { findTranscriptMessageMatches } from './transcriptFindMatches';

afterEach(standardCleanup);

describe('transcript Find without DOM ranges', () => {
    it('marks repeated hits in the displayed text, moves the active mark and restores rich content on close', async () => {
        const message: Message = {
            kind: 'user-text', id: 'a', realID: 'a', seq: 1, createdAt: 1, localId: null,
            text: 'raw', displayText: '**One** and ONE',
        };
        const matches = findTranscriptMessageMatches({
            messagesById: { a: message }, messageIdsOldestFirst: ['a'], query: 'one',
        });
        let publish: React.ContextType<typeof PublishFindText> = null;
        function Bar() {
            publish = React.useContext(PublishFindText);
            return null;
        }
        const screen = await renderScreen(
            <TranscriptFindTextProvider>
                <Bar />
                <TranscriptFindText message={message} markdown={message.displayText ?? null} style={null}>
                    <Text>rich content</Text>
                </TranscriptFindText>
            </TranscriptFindTextProvider>,
        );
        const counts = new Map([['server:a', 2]]);
        const marks = () => screen.tree.root.findAllByType(Text)
            .filter(node => typeof node.props.children === 'string')
            .map(node => node.props.style.backgroundColor);
        await act(async () => publish?.({ active: matches[0], query: 'one', counts }));
        expect(screen.getTextContent()).toContain('One and ONE');
        const [active, normal] = marks();
        expect(active).not.toBe(normal);
        await act(async () => publish?.({ active: matches[1], query: 'one', counts }));
        expect(marks()).toEqual([normal, active]);
        await act(async () => publish?.(null));
        expect(screen.getTextContent()).toContain('rich content');
    });
});
