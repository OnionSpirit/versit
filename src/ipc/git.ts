import { invoke, isTauri } from "@tauri-apps/api/core";
export async function gitInfo(): Promise<string> {
  if (!isTauri()) return "Веб-просмотр";
  try {
    const version = await invoke<string>("get_git_version");
    return version.replace(/^git version /, "Git ");
  } catch (error) {
    const code = (error as { code?: string })?.code;
    if (code === "gitNotFound") return "Git не найден в PATH";
    if (code === "gitTimeout") return "Git не ответил за 5 с";
    return "Не удалось получить версию Git";
  }
}
