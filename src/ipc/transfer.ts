import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export async function runTransfer<T>(
  operationId: string,
  onProgress: (percent: number) => void,
  task: () => Promise<T>,
): Promise<T> {
  if (!isTauri()) return task();
  const dispose = await listen<{ id: string; percent: number }>(
    "transfer-progress",
    ({ payload }) => {
      if (payload.id === operationId) onProgress(payload.percent);
    },
  );
  try {
    return await task();
  } finally {
    dispose();
  }
}
export const cancelTransfer = (operationId: string) =>
  invoke<void>("cancel_transfer", { operationId });
