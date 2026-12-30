/** Self-contained document: no network, no file access, no navigation. */
export function buildPdfWebViewHtml(input: Readonly<{ bundle: string; background: string }>): string {
    const script = input.bundle.replace(/<\/script/gi, '<\\/script');
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=4">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data: blob:; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
<style>
body { margin: 0; background: ${input.background}; }
#pages { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 8px 0; width: max-content; min-width: 100%; }
.page { background: white; }
.page canvas { display: block; width: 100%; height: 100%; }
</style>
</head>
<body>
<div id="pages"></div>
<script>${script}</script>
</body>
</html>`;
}
