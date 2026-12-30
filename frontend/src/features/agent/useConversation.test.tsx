import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentEvent } from "./agentApi";
import { useConversation } from "./useConversation";

const api = vi.hoisted(() => ({ onEvent: (_event: unknown) => undefined as undefined, getConversation: vi.fn() }));

vi.mock("./agentApi", async (original) => ({
  ...(await original<typeof import("./agentApi")>()),
  getConversation: api.getConversation,
  subscribeToEvents: (_id: string, _after: () => number, onEvent: (event: unknown) => undefined) => {
    api.onEvent = onEvent;
    return () => undefined;
  },
}));

function send(event: AgentEvent) {
  act(() => {
    api.onEvent(event);
  });
}

describe("useConversation", () => {
  afterEach(() => vi.clearAllMocks());

  it("reads the project again when another app adds or retags a reference, but not for every message", async () => {
    api.getConversation.mockResolvedValue({ events: [], last_seq: 0, running: false });
    const { result } = renderHook(() => useConversation("p1"));
    await waitFor(() => expect(result.current.conversation).not.toBeNull());
    expect(api.getConversation).toHaveBeenCalledTimes(1);

    send({ seq: 1, type: "references_added", attachments: [] });
    await waitFor(() => expect(api.getConversation).toHaveBeenCalledTimes(2));
    send({ seq: 2, type: "references_changed" });
    await waitFor(() => expect(api.getConversation).toHaveBeenCalledTimes(3));

    send({ seq: 3, type: "user_message", text: "hi", via: "external" });
    send({ seq: 4, type: "run_state", status: "running" });
    await waitFor(() => expect(result.current.running).toBe(true));
    expect(api.getConversation).toHaveBeenCalledTimes(3);
  });
});
