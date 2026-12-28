declare module "*.wasm" {
  const path: string;
  export default path;
}
declare module "*.gz" {
  const path: string;
  export default path;
}
declare module "tesseract-wasm" {
  export type OCREngine = import("../../node_modules/tesseract-wasm/dist/ocr-engine").OCREngine;
  export const createOCREngine: typeof import("../../node_modules/tesseract-wasm/dist/ocr-engine").createOCREngine;
}
