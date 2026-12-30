import { expect, it, vi } from "vitest";
import { fireEvent } from "@testing-library/dom";
import { mount, state, afterLayout, portal, ref } from "../src/ui/bindings";

it("keeps local state, focus and side effects attached to keyed rows", () => {
  const box = document.createElement("section");
  document.body.append(box);
  const close = vi.fn();
  function Row({ id }: { id: string }) {
    const [value, set] = state(0);
    const button = ref<HTMLButtonElement>(null);
    afterLayout(() => {
      expect(button.current?.isConnected).toBe(true);
      return () => close(id);
    }, []);
    return (
      <button ref={button} onClick={() => set((n) => n + 1)}>
        {id}
        {value}
      </button>
    );
  }
  const rows = (items: string[]) => (
    <div>
      {items.map((id) => (
        <Row key={id} id={id} />
      ))}
    </div>
  );
  const page = mount(box, rows(["a", "b", "c"]));
  const b = box.querySelectorAll("button")[1];
  b.focus();
  fireEvent.click(b);
  page.update(rows(["c", "a", "b"]));
  expect(box.textContent).toBe("c0a0b1");
  expect(box.querySelectorAll("button")[2]).toBe(b);
  expect(document.activeElement).toBe(b);
  expect(close).not.toHaveBeenCalled();
  page.update(rows(["c", "a"]));
  expect(close.mock.calls).toEqual([["b"]]);
  page.unmount();
  expect(close).toHaveBeenCalledTimes(3);
  expect(box.childNodes.length).toBe(0);
  box.remove();
});

it("disposes portals with their owner, even after a queued update", async () => {
  const host = document.createElement("div");
  function Message() {
    const [value, set] = state("one");
    return portal(
      <span onClick={() => set("two")}>{value}</span>,
      document.body,
    );
  }
  const page = mount(host, <Message />);
  const message = document.body.querySelector("span")!;
  expect(message.textContent).toBe("one");
  fireEvent.click(message);
  page.unmount();
  await Promise.resolve();
  expect(message.isConnected).toBe(false);
});

it("moves other keyed rows around the focused editor without a blur", () => {
  const box = document.createElement("section");
  document.body.append(box);
  const blur = vi.fn();
  const Editor = ({ name }: { name: string }) => (
    <label>
      {name}
      <input defaultValue={name} onBlur={blur} />
    </label>
  );
  const rows = (names: string[]) => (
    <div>
      {names.map((name) => (
        <Editor key={name} name={name} />
      ))}
    </div>
  );
  const page = mount(box, rows(["one", "two", "three"]));
  try {
    const current = box.querySelectorAll("input")[2];
    current.focus();
    current.setSelectionRange(1, 3);
    for (const order of [
      ["three", "one", "two"],
      ["one", "three", "two"],
      ["two", "one", "three"],
    ]) {
      page.update(rows(order));
      expect([...box.querySelectorAll("input")].map((e) => e.value)).toEqual(
        order,
      );
      expect(document.activeElement).toBe(current);
      expect([current.selectionStart, current.selectionEnd]).toEqual([1, 3]);
      expect(blur).not.toHaveBeenCalled();
    }
  } finally {
    page.unmount();
    box.remove();
  }
});

it("restores controlled values rejected by a field, including no-op writes", async () => {
  const box=document.createElement("section");
  function Form() {
    const [digits,set]=state("12");
    return <>
      <input value={digits} onChange={(event)=>set(event.target.value.replace(/\D/g,""))}/>
      <input type="checkbox" checked={false} onChange={()=>{}}/>
    </>
  }
  const page=mount(box,<Form/>);
  try {
    const [text,check]=box.querySelectorAll("input");
    fireEvent.input(text,{target:{value:"12x"}});
    await Promise.resolve();
    expect(text.value).toBe("12");
    fireEvent.change(check,{target:{checked:true}});
    await Promise.resolve();
    expect(check.checked).toBe(false);
    fireEvent.input(text,{target:{value:"12あ"},isComposing:true});
    await Promise.resolve();
    expect(text.value).toBe("12あ");
    fireEvent.input(text,{target:{value:"12あ"},isComposing:false});
    await Promise.resolve();
    expect(text.value).toBe("12");
  }finally{page.unmount()}
});
