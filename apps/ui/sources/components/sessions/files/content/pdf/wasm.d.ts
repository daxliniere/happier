/** esbuild's binary loader turns a .wasm import into its bytes (WebView bundle only). */
declare module '*.wasm' {
    const bytes: Uint8Array;
    export default bytes;
}
