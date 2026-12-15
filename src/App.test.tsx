import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  cleanup,
  render,
  fireEvent,
  screen,
  act,
} from "@testing-library/react";
import { App } from "./App";
import { ThemeSwitch } from "./theme/ThemeSwitch";
import { key } from "./theme/theme";

let media: EventTarget & { matches: boolean };
beforeEach(() => {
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
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.theme;
});
function systemChange(dark: boolean) {
  media.matches = dark;
  act(() => {
    media.dispatchEvent(new Event("change"));
  });
}
const current = () => document.documentElement.dataset.theme;
it("starts in system mode and follows OS changes", () => {
  render(<ThemeSwitch />);
  expect(
    screen.getByRole("radio", { name: "Системная", checked: true }),
  ).toBeTruthy();
  expect(current()).toBe("light");
  systemChange(true);
  expect(current()).toBe("dark");
  systemChange(false);
  expect(current()).toBe("light");
});
it("manual theme survives remount and stops tracking until system is selected", () => {
  const view = render(<ThemeSwitch />);
  fireEvent.click(screen.getByLabelText("Тёмная"));
  expect(current()).toBe("dark");
  view.unmount();
  render(<ThemeSwitch />);
  expect(current()).toBe("dark");
  fireEvent.click(screen.getByLabelText("Светлая"));
  systemChange(true);
  expect(current()).toBe("light");
  fireEvent.click(screen.getByLabelText("Системная"));
  expect(current()).toBe("dark");
  expect(localStorage.getItem(key)).toBe("system");
});
it("falls back to system on corrupt settings", () => {
  localStorage.setItem(key, "invalid");
  media.matches = true;
  render(<ThemeSwitch />);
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
  render(<ThemeSwitch />);
  fireEvent.click(screen.getByLabelText("Тёмная"));
  expect(current()).toBe("dark");
});
it("keeps new files separate and restores draft after demo amend", async () => {
  render(<App />);
  await screen.findByText("Веб-просмотр");
  fireEvent.click(await screen.findByText("Посмотреть демо"));
  expect(screen.queryByText("expiry.rs")).toBeNull();
  fireEvent.click(screen.getByLabelText("Все изменения"));
  fireEvent.click(screen.getByText("Untracked Files"));
  expect(
    (screen.getByLabelText("tests/expiry.rs") as HTMLInputElement).checked,
  ).toBe(false);
  const message = screen.getByLabelText(
    "Сообщение коммита",
  ) as HTMLTextAreaElement;
  fireEvent.change(message, { target: { value: "Draft" } });
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(message.value).not.toBe("Draft");
  fireEvent.click(screen.getByLabelText("Amend"));
  expect(message.value).toBe("Draft");
});
