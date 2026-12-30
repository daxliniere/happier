export type FilePdfPreviewProps = Readonly<{
    sessionId: string;
    filePath: string;
    isActive: boolean;
    revision?: string | null;
}>;
