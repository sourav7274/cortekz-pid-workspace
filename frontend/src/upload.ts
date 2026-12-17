export type Page = { number: number; has_embedded_text: boolean; regions: import("./review").Box[] };
export type Drawing = { id: string; name: string; pages: Page[]; demo_available: boolean };
export type UploadProgress = { name: string; percent: number | null; preparing: boolean };

export function validateDrawing(file: File): string | undefined {
  if (!/\.(pdf|png|jpe?g)$/i.test(file.name)) return "Choose a PDF, PNG, or JPEG file.";
  if (file.size === 0) return "This file is empty. Choose another drawing.";
  if (file.size > 20 * 1024 * 1024) return "Choose a drawing that is 20 MB or smaller.";
}

export function uploadDrawing(file: File, onProgress: (progress: UploadProgress) => void): Promise<Drawing> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("POST", "/api/drawings");
    request.responseType = "json";
    request.timeout = 120_000;
    request.upload.onprogress = (event) => onProgress({
      name: file.name, percent: event.lengthComputable ? Math.round(event.loaded / event.total * 100) : null,
      preparing: false,
    });
    request.upload.onload = () => onProgress({ name: file.name, percent: null, preparing: true });
    request.onload = () => {
      const body = request.response;
      if (request.status === 201 && body?.id && Array.isArray(body.pages) && body.pages.length) {
        resolve(body);
      } else {
        reject(new Error(typeof body?.detail === "string" ? body.detail : "The server could not prepare this drawing. Try again."));
      }
    };
    request.onerror = () => reject(new Error("Could not reach the workspace server. Check that FastAPI is running and try again."));
    request.ontimeout = () => reject(new Error("The upload took too long. Try again or choose a smaller drawing."));
    const form = new FormData();
    form.append("file", file);
    request.send(form);
  });
}
