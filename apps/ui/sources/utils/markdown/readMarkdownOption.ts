/** Only a complete, dedicated option line is an interactive choice. */
export function readMarkdownOption(line: string): string | null {
    return line.trim().match(/^<option>(.*?)<\/option>$/)?.[1] ?? null;
}
