import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  fireEvent,
  screen,
  act,
} from "@testing-library/react";
import { App } from "./App";
import { WindowControls } from "./WindowControls";
import { key } from "./theme/theme";

let media: EventTarget & { matches: boolean };
beforeEach(() => {
  for (const [name, open] of [
    ["showModal", true],
    ["close", false],
  ] as const) {
    Object.defineProperty(HTMLDialogElement.prototype, name, {
      configurable: true,
      value(this: HTMLDialogElement) {
        this.toggleAttribute("open", open);
      },
    });
  }
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
  media = Object.assign(new EventTarget(), { matches: false });
  vi.stubGlobal("matchMedia", () => media);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLDialogElement.prototype, "showModal");
  Reflect.deleteProperty(HTMLDialogElement.prototype, "close");
  delete document.documentElement.dataset.theme;
});
function systemChange(dark: boolean) {
  media.matches = dark;
  act(() => {
    media.dispatchEvent(new Event("change"));
  });
}
function openSettings() {
  const button = screen.getByRole("button", { name: "Settings" });
  button.focus();
  fireEvent.click(button);
  return screen.getByRole("dialog", { name: "Settings" });
}
const current = () => document.documentElement.dataset.theme;
it("keeps Settings icon-only with an accessible name and hint", () => {
  render(<WindowControls detached />);
  const button = screen.getByRole("button", { name: "Settings" });
  expect(button.textContent).toBe("");
  expect(button.querySelector("svg.lucide-settings")).toBeTruthy();
  expect(button.dataset.hint).toBe("Settings");
});
it("keeps the active theme in sync with Settings closed or minimized", () => {
  render(<WindowControls detached />);
  expect(screen.queryByRole("radio")).toBeNull();
  systemChange(true);
  expect(current()).toBe("dark");
  const dialog = openSettings();
  expect(screen.getByText("Appearance")).toBeTruthy();
  expect(screen.getAllByRole("radio")).toHaveLength(3);
  fireEvent.click(screen.getByRole("button", { name: "Minimize" }));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Settings" }),
  );
  expect(openSettings()).toBe(dialog);
  fireEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(dialog.isConnected).toBe(false);
  systemChange(false);
  expect(current()).toBe("light");
  localStorage.setItem(key, "dark");
  act(() => {
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  expect(current()).toBe("dark");
  openSettings();
  expect(
    screen.getByRole("radio", { name: "Dark", checked: true }),
  ).toBeTruthy();
});
it("starts in system mode and follows OS changes", () => {
  render(<WindowControls />);
  openSettings();
  expect(
    screen.getByRole("radio", { name: "System", checked: true }),
  ).toBeTruthy();
  expect(current()).toBe("light");
  systemChange(true);
  expect(current()).toBe("dark");
  systemChange(false);
  expect(current()).toBe("light");
});
it("manual theme survives remount and stops tracking until system is selected", () => {
  const view = render(<WindowControls />);
  openSettings();
  fireEvent.click(screen.getByLabelText("Dark"));
  expect(current()).toBe("dark");
  view.unmount();
  render(<WindowControls />);
  openSettings();
  expect(current()).toBe("dark");
  fireEvent.click(screen.getByText("Catppuccin Latte for daylight"));
  expect(current()).toBe("light");
  systemChange(true);
  expect(current()).toBe("light");
  fireEvent.click(screen.getByLabelText("System"));
  expect(current()).toBe("dark");
  expect(localStorage.getItem(key)).toBe("system");
});
it("falls back to system on corrupt settings", () => {
  localStorage.setItem(key, "invalid");
  media.matches = true;
  render(<WindowControls />);
  openSettings();
  expect(current()).toBe("dark");
});
it("works without persistent storage", () => {
  vi.stubGlobal("localStorage", {
    getItem() {
      throw Error();
    },
    setItem() {
      throw Error();
    },
  });
  render(<WindowControls />);
  openSettings();
  fireEvent.click(screen.getByLabelText("Dark"));
  expect(current()).toBe("dark");
});
it("opens the browser demo directly in demo mode and allows returning to navigation", async () => {
  vi.stubEnv("MODE", "demo");
  render(<App />);
  fireEvent.click(await screen.findByRole("button", { name: "Exit demo" }));
  expect(await screen.findByText("View demo")).toBeTruthy();
});
it("keeps new files separate and restores draft after demo amend", async () => {
  render(<App />);
  fireEvent.click(await screen.findByText("View demo"));
  expect(screen.queryByText("expiry.rs")).toBeNull();
  fireEvent.click(screen.getByLabelText("All changes"));
  fireEvent.click(screen.getByText("Untracked Files"));
  expect(
    (screen.getByLabelText("tests/expiry.rs") as HTMLInputElement).checked,
  ).toBe(false);
  const message = screen.getByLabelText(
    "Commit message",
  ) as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: "Draft" } });
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(message.value).not.toBe("Draft");
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(message.value).toBe("Draft");
});
