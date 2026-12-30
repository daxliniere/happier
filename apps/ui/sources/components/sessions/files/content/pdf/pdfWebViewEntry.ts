/// <reference lib="dom" />
// Runs inside the Android WebView only; bundled by tools/pdfjs/buildPdfWebViewBundle.mjs.
// Importing the worker registers it on the main thread: an inline HTML document has no worker file to load.
import 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import { getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import jbig2Wasm from 'pdfjs-dist/wasm/jbig2.wasm';
import openjpegWasm from 'pdfjs-dist/wasm/openjpeg.wasm';

declare global {
    interface Window {
        ReactNativeWebView?: { postMessage(message: string): void };
        HAPPIER_PDF?: { append(base64: string): void; open(): void; zoom(direction: 1 | -1): void };
    }
}

const ZOOM_STEPS = [1, 1.5, 2, 3];
/** Android WebView drops or blanks very large canvases. */
const MAX_CANVAS_PIXELS = 4_000_000;

// Scanned pages often use JBIG2 or JPEG 2000; serve those decoders from the bundle, not the network.
const DECODERS: Record<string, Uint8Array> = { 'jbig2.wasm': jbig2Wasm, 'openjpeg.wasm': openjpegWasm };
class EmbeddedBinaryDataFactory {
    async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
        const bytes = DECODERS[filename];
        if (!bytes) throw new Error(`Unavailable PDF asset: ${filename}`);
        return bytes.slice();
    }
}

const post = (message: object) => window.ReactNativeWebView?.postMessage(JSON.stringify(message));
const container = document.getElementById('pages') as HTMLDivElement;
const received: Uint8Array[] = [];
const slots: HTMLDivElement[] = [];
const visible = new Set<number>();
let pdf: PDFDocumentProxy | null = null;
let zoomIndex = 0;
let generation = 0;
let painting = false;
let reportedPage = 0;

function release(slot: HTMLDivElement): void {
    const canvas = slot.firstElementChild as HTMLCanvasElement | null;
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
    canvas.remove();
}

// One page at a time, so fast scrolling cannot queue a document's worth of bitmaps.
async function paint(): Promise<void> {
    if (painting || !pdf) return;
    painting = true;
    try {
        for (;;) {
            const index = [...visible].find((candidate) => !slots[candidate]!.firstElementChild);
            if (index === undefined) break;
            const startedAt = generation;
            const slot = slots[index]!;
            const page = await pdf.getPage(index + 1);
            const base = page.getViewport({ scale: 1 });
            const width = slot.clientWidth;
            slot.style.height = `${width * base.height / base.width}px`;
            const wanted = width / base.width * (window.devicePixelRatio || 1);
            const scale = Math.min(wanted, Math.sqrt(MAX_CANVAS_PIXELS / (base.width * base.height)));
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.floor(viewport.width);
            canvas.height = Math.floor(viewport.height);
            await page.render({ canvas, viewport }).promise;
            page.cleanup();
            if (startedAt === generation && visible.has(index)) slot.replaceChildren(canvas);
        }
    } catch {
        post({ type: 'error' });
    } finally {
        painting = false;
    }
}

function reportPage(): void {
    if (!pdf) return;
    const middle = window.scrollY + window.innerHeight / 2;
    let page = 1;
    for (let index = 0; index < slots.length && slots[index]!.offsetTop <= middle; index += 1) page = index + 1;
    if (page === reportedPage) return;
    reportedPage = page;
    post({ type: 'page', page, pages: pdf.numPages });
}

const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
        const index = slots.indexOf(entry.target as HTMLDivElement);
        if (entry.isIntersecting) {
            visible.add(index);
        } else {
            visible.delete(index);
            release(slots[index]!);
        }
    }
    void paint();
}, { rootMargin: '100% 0px' });

async function open(): Promise<void> {
    try {
        const data = new Uint8Array(received.reduce((total, chunk) => total + chunk.byteLength, 0));
        let offset = 0;
        for (const chunk of received) {
            data.set(chunk, offset);
            offset += chunk.byteLength;
        }
        received.length = 0;
        pdf = await getDocument({
            data,
            wasmUrl: 'embedded/',
            useWorkerFetch: false,
            BinaryDataFactory: EmbeddedBinaryDataFactory,
        }).promise;
        const first = (await pdf.getPage(1)).getViewport({ scale: 1 });
        for (let index = 0; index < pdf.numPages; index += 1) {
            const slot = document.createElement('div');
            slot.className = 'page';
            slots.push(slot);
            container.appendChild(slot);
        }
        layout(first.height / first.width);
        for (const slot of slots) observer.observe(slot);
        reportPage();
    } catch {
        post({ type: 'error' });
    }
}

/** Sizes every page to the screen width times the zoom; `ratio` is only the pre-render estimate. */
function layout(ratio?: number): void {
    const width = (document.documentElement.clientWidth - 16) * ZOOM_STEPS[zoomIndex]!;
    for (const slot of slots) {
        const previous = ratio ?? slot.offsetHeight / slot.offsetWidth;
        slot.style.width = `${width}px`;
        slot.style.height = `${width * previous}px`;
    }
}

window.HAPPIER_PDF = {
    append(base64) {
        received.push(Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)));
    },
    open() {
        void open();
    },
    zoom(direction) {
        const next = Math.min(ZOOM_STEPS.length - 1, Math.max(0, zoomIndex + direction));
        if (next === zoomIndex) return;
        const position = window.scrollY / Math.max(1, document.body.scrollHeight);
        zoomIndex = next;
        generation += 1;
        layout();
        for (const slot of slots) release(slot);
        window.scrollTo(window.scrollX, position * document.body.scrollHeight);
        void paint();
    },
};

window.addEventListener('scroll', reportPage, { passive: true });
post({ type: 'ready' });
