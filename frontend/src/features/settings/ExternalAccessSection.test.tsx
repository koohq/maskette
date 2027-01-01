import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { ExternalAccessSection } from "./ExternalAccessSection";
import type { ExternalAccess } from "./externalAccessApi";

const OFF: ExternalAccess = {
  enabled: false,
  running: false,
  address: "http://127.0.0.1:26275",
  key_hint: null,
  error: null,
};
const ON: ExternalAccess = { ...OFF, enabled: true, running: true, key_hint: "7f3c" };
const FIRST_KEY = "mk_00000000000000007f3c";
const SECOND_KEY = "mk_1111111111111111a0b1";
const AGENT_COPY = "AI エージェントに渡す説明をコピー";

/** Answers with `first`, then with each of `next` as the section asks for changes. */
function backend(first: ExternalAccess, ...next: ExternalAccess[]) {
  const answers = [first, ...next];
  const fetched = vi.fn(
    async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(answers.shift() ?? first)),
  );
  vi.stubGlobal("fetch", fetched);
  return fetched;
}

function renderSection() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ExternalAccessSection />
    </QueryClientProvider>,
  );
}

const toggle = () => screen.getByRole("checkbox", { name: "外部アプリからの操作を許可する" });

describe("ExternalAccessSection", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("is off at first and shows the key only once, when it is made", async () => {
    const fetched = backend(OFF, { ...ON, key: FIRST_KEY });
    const { unmount } = renderSection();
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).not.toBeChecked();
    expect(screen.queryByText("アクセスキー")).toBeNull();

    fireEvent.click(toggle());
    expect(await screen.findByText(FIRST_KEY)).toBeVisible();
    expect(screen.getByText(/このキーは今だけ表示されます/)).toBeVisible();
    expect(screen.getByText("http://127.0.0.1:26275")).toBeVisible();
    expect(fetched.mock.calls[1]?.[0]).toBe("/api/external-access");
    expect(fetched.mock.calls[1]?.[1]).toMatchObject({ method: "PUT", body: '{"enabled":true}' });

    unmount();
    backend(ON);
    renderSection();
    expect(await screen.findByText("設定済み …7f3c")).toBeVisible();
    expect(screen.queryByText(FIRST_KEY)).toBeNull();
  });

  it("copies the new key", async () => {
    const writeText = vi.fn(async () => undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    backend(OFF, { ...ON, key: FIRST_KEY });
    renderSection();
    await waitFor(() => expect(toggle()).toBeEnabled());
    fireEvent.click(toggle());
    fireEvent.click(await screen.findByRole("button", { name: "コピー" }));
    expect(await screen.findByText("コピーしました")).toBeVisible();
    expect(writeText).toHaveBeenCalledWith(FIRST_KEY);
  });

  it("copies instructions for an AI agent that say where Maskette is, without the key", async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    backend(OFF, { ...ON, address: "http://127.0.0.1:26276", key: FIRST_KEY });
    renderSection();
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(screen.queryByRole("button", { name: AGENT_COPY })).toBeNull();
    fireEvent.click(toggle());
    fireEvent.click(await screen.findByRole("button", { name: AGENT_COPY }));
    expect(await screen.findByText("コピーしました")).toBeVisible();
    const copied = writeText.mock.calls[0]?.[0] ?? "";
    expect(copied).toContain("http://127.0.0.1:26276/ ");
    expect(copied).not.toContain("{{");
    expect(copied).not.toContain(FIRST_KEY);
  });

  it("replaces the key, and hides everything about it once turned off", async () => {
    const fetched = backend(ON, { ...ON, key_hint: "a0b1", key: SECOND_KEY }, { ...OFF, key_hint: "a0b1" });
    renderSection();
    fireEvent.click(await screen.findByRole("button", { name: "作り直す" }));
    expect(await screen.findByText(SECOND_KEY)).toBeVisible();
    expect(fetched.mock.calls[1]?.[0]).toBe("/api/external-access/key");

    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).not.toBeChecked());
    expect(screen.queryByText(SECOND_KEY)).toBeNull();
    expect(screen.queryByText("アドレス")).toBeNull();
  });

  it("says why other apps cannot reach Maskette", async () => {
    backend({ ...ON, running: false, error: "port_in_use" });
    renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent("ポート 26275 を別のアプリが使用しているため");
    // Nothing answers at the address the instructions would name.
    expect(screen.queryByRole("button", { name: AGENT_COPY })).toBeNull();
  });

  it("keeps the state it had when a change is not saved", async () => {
    const fetched = backend(OFF);
    renderSection();
    await waitFor(() => expect(toggle()).toBeEnabled());
    fetched.mockImplementation(
      async () => new Response(JSON.stringify({ detail: "settings_not_saved: disk full" }), { status: 500 }),
    );
    fireEvent.click(toggle());
    expect(await screen.findByRole("alert")).toHaveTextContent("disk full");
    expect(toggle()).not.toBeChecked();
  });
});
