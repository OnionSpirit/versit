import { invoke, isTauri } from "@tauri-apps/api/core";
export async function gitInfo(): Promise<string> {
  if (!isTauri()) return "Web preview";
  try {
    const version = await invoke<string>("get_git_version");
    return version.replace(/^git version /, "Git ");
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "gitNotFound") return "Git was not found on PATH";
    if (code === "gitTimeout") return "Git did not respond within 5 seconds";
    return "Could not determine the Git version";
  }
}
