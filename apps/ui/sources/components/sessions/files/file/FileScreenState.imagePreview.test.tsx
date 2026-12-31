import * as React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderScreen, standardCleanup } from '@/dev/testkit';
import { FileBinaryState } from './FileScreenState';

vi.mock('react-native', async () => {
    const { createReactNativeWebMock } = await import('@/dev/testkit/mocks/reactNative');
    return createReactNativeWebMock();
});
vi.mock('@/text', async () => {
    const { createTextModuleMock } = await import('@/dev/testkit/mocks/text');
    return createTextModuleMock({ translate: (key) => key });
});

const theme = { colors: { surface: { base: 'base', inset: 'inset' }, border: { default: 'border' }, text: { secondary: 'secondary' } } };

describe('session image file preview', () => {
    afterEach(() => { standardCleanup(); });

    it('shows loading, not the binary warning, while the image is being fetched', async () => {
        const screen = await renderScreen(<FileBinaryState theme={theme} filePath="a.png" sessionId="s1" imagePreviewLoading />);
        expect(screen.findByTestId('file-image-preview-loading')).toBeTruthy();
        expect(screen.getTextContent()).toContain('common.loading');
        expect(screen.getTextContent()).not.toContain('files.cannotDisplayBinary');
        expect(screen.getTextContent()).not.toContain('files.binaryFile');
    });

    it('shows no binary warning once the image is displayed', async () => {
        const screen = await renderScreen(<FileBinaryState theme={theme} filePath="a.png" sessionId="s1" imagePreviewUri="blob:a" />);
        expect(screen.findByTestId('file-image-preview')).toBeTruthy();
        expect(screen.getTextContent()).not.toContain('files.cannotDisplayBinary');
        expect(screen.getTextContent()).not.toContain('files.binaryFile');
    });

    it('falls back to the binary warning when the image cannot be decoded', async () => {
        const screen = await renderScreen(<FileBinaryState theme={theme} filePath="a.png" sessionId="s1" imagePreviewUri="blob:broken" />);
        const image = screen.tree.findAll((node) => typeof node.props.onError === 'function')[0];
        const { act } = await import('react-test-renderer');
        await act(async () => { image!.props.onError(); });
        expect(screen.getTextContent()).toContain('files.cannotDisplayBinary');
        expect(screen.findByTestId('file-image-preview')).toBeFalsy();
    });
});
