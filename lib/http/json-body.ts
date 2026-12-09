export class RequestBodyError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** Enforce a byte budget even when a client streams JSON without Content-Length. */
export async function readJsonBody(request: Request, maxBytes: number): Promise<unknown> {
  const length = request.headers.get("content-length");
  const tooLarge = () => new RequestBodyError("Request body exceeds the allowed size.", 413);
  if (length !== null && Number(length) > maxBytes) throw tooLarge();

  const reader = request.body?.getReader();
  if (!reader) throw new RequestBodyError("A JSON body is required.", 400);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const chunks: string[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        void reader.cancel().catch(() => {});
        throw tooLarge();
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join(""));
  } catch (error) {
    if (error instanceof RequestBodyError) throw error;
    throw new RequestBodyError("A valid UTF-8 JSON body is required.", 400);
  } finally {
    reader.releaseLock();
  }
}
