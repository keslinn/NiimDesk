// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { createRawSnippet, flushSync, mount, unmount } from "svelte";
import NumberField from "./NumberField.svelte";

let mounted: ReturnType<typeof mount> | undefined;

function mountField(type: "number" | "text", value: string) {
  const child = createRawSnippet(() => ({
    render: () => `<input type="${type}" value="${value}" />`,
  }));
  mounted = mount(NumberField, {
    target: document.body,
    props: { locale: "en", children: child },
  });
  flushSync();
  return document.body.querySelector<HTMLInputElement>("input")!;
}

const primaryDoubleClick = () =>
  new MouseEvent("dblclick", { bubbles: true, cancelable: true, button: 0 });

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it("selects the full draft in a shared number field and cleans up on unmount", async () => {
  const input = mountField("number", "-12.5");
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const edited = vi.fn();
  input.addEventListener("input", edited);
  input.addEventListener("change", edited);

  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);
  expect(input.value).toBe("-12.5");
  expect(edited).not.toHaveBeenCalled();

  input.type = "text";
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);

  input.type = "number";
  await unmount(mounted!);
  mounted = undefined;
  input.dispatchEvent(primaryDoubleClick());
  expect(select).toHaveBeenCalledTimes(1);
});

it("does not change double-click selection in a text field inside NumberField", () => {
  const input = mountField("text", "42");
  const select = vi.spyOn(input, "select").mockImplementation(() => {});
  const event = primaryDoubleClick();
  input.dispatchEvent(event);
  expect(select).not.toHaveBeenCalled();
  expect(event.defaultPrevented).toBe(false);
});
