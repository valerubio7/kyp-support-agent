/** Puerto neutral de transcripción: audio en disco → texto. Rechaza con un Error de mensaje corto (en español) si falla. */
export interface Transcriber {
  transcribe(filePath: string, mimetype: string): Promise<string>;
}
