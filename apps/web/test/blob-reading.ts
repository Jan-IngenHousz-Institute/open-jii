function readAsArrayBuffer(blob: Blob) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const { result } = reader;
      if (result === null || typeof result === "string") {
        reject(new Error("FileReader returned no bytes"));
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Gives jsdom's `Blob` the `arrayBuffer()` and `text()` every browser has, read through its
 * `FileReader`. Returns the undo for `afterAll`.
 */
export function stubBlobReading() {
  Object.defineProperty(Blob.prototype, "arrayBuffer", {
    configurable: true,
    value(this: Blob) {
      return readAsArrayBuffer(this);
    },
  });
  Object.defineProperty(Blob.prototype, "text", {
    configurable: true,
    async value(this: Blob) {
      return new TextDecoder().decode(await readAsArrayBuffer(this));
    },
  });

  return () => {
    Reflect.deleteProperty(Blob.prototype, "arrayBuffer");
    Reflect.deleteProperty(Blob.prototype, "text");
  };
}
