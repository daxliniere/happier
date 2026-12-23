import * as React from 'react';

import type { SessionModelChangeV1 } from '@happier-dev/protocol';

import { TranscriptSeparatorRow } from '@/components/sessions/transcript/separators/TranscriptSeparatorRow';
import { t } from '@/text';

import { AgentTransitionDividerTitle, buildAgentTransitionTitleParts } from './AgentTransitionDividerTitle';

const modelChangeSentence = (names: { from: string; to: string }): string =>
    t('session.modelChange.dividerTitle', names);

/**
 * The point where this Session moved to another model of the same Agent.
 *
 * It is the Agent-transition divider's sibling and shares its row and title run,
 * without marks: the Agent did not change, so only the model names carry news.
 * It is not pressable: no context is handed over, so there is nothing to open.
 */
export function ModelChangeDividerRow(props: Readonly<{ change: SessionModelChangeV1 }>): React.ReactElement {
    const { fromLabel, toLabel } = props.change;
    const title = modelChangeSentence({ from: fromLabel, to: toLabel });
    return (
        <TranscriptSeparatorRow
            testID="transcript-model-change-divider"
            chipTestID="transcript-model-change-divider-chip"
            iconName="arrows-left-right"
            title={title}
            titleContent={(
                <AgentTransitionDividerTitle
                    testID="transcript-model-change-divider-title"
                    parts={buildAgentTransitionTitleParts({
                        from: { label: fromLabel, markAgentId: null },
                        to: { label: toLabel, markAgentId: null },
                        sentence: modelChangeSentence,
                    })}
                />
            )}
            accessibilityLabel={title}
        />
    );
}
