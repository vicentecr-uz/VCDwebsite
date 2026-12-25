import { findCropBounds } from "../lib/cropBounds";
self.onmessage = (
  event: MessageEvent<{
    data: Uint8ClampedArray;
    width: number;
    height: number;
  }>,
) => {
  try {
    const { data, width, height } = event.data;
    const result = findCropBounds(data, width, height, (value) =>
      postMessage({ type: "progress", value }),
    );
    postMessage({ type: "progress", value: 1, result });
  } catch (error) {
    postMessage({
      type: "error",
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
