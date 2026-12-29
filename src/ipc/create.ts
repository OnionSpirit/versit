import { invoke } from "@tauri-apps/api/core";
import type { Choice } from "./repository";
export type Destination = { id: string; path: string };
export const creation = {
  choose: () => invoke<Destination | null>("choose_destination"),
  create: (destinationId: string, url: string | null, operationId: string) =>
    invoke<Choice>("create_repository", {
      destinationId,
      url,
      confirmed: true,
      operationId,
    }),
};
