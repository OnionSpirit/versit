import { PatchDocument } from "../../generated/diff/diff.js";

export function diffEngine():
  typeof PatchDocument | Promise<typeof PatchDocument | null> | null {
  return PatchDocument;
}
