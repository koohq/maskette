import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import type { Conversation } from "../agent/agentApi";
import { ExplorerPanel } from "./ExplorerPanel";

afterEach(cleanup);

beforeAll(async () => {
  await i18n.changeLanguage("zh-CN");
});

function image(
  id: string,
  role: "design" | "front" | "turnaround",
  parent: string | null,
  source: "agent" | "manual" | "local_revision",
) {
  return {
    id,
    role,
    job_id: "",
    url: `/api/generated/${id}.webp`,
    width: 800,
    height: 1100,
    instructions: "",
    parent_id: parent,
    source,
  };
}

const conversation: Conversation = {
  id: "p",
  title: "demo",
  created_at: "",
  locale: "zh-CN",
  status: "idle",
  running: false,
  last_seq: 0,
  events: [],
  state: {
    references: [{ id: "ref-1", key: "k", kind: "front", url: "/r.png", file_name: "r.png", note: "" }],
    missing_views: [],
    images: [
      image("front-1", "front", null, "agent"),
      image("front-2", "front", "front-1", "manual"),
      image("front-3", "front", "front-2", "local_revision"),
      image("turnaround-1", "turnaround", "front-2", "agent"),
    ],
    current_design_id: null,
    approved_design_id: null,
    current_front_id: "front-3",
    approved_front_id: "front-2",
    retry_image_id: null,
  },
};

describe("ExplorerPanel", () => {
  it("nests versions under the version they were derived from and labels their source", () => {
    const onOpenVersion = vi.fn();
    render(
      <ExplorerPanel
        activeVersionId="front-2"
        conversation={conversation}
        disabled={false}
        onAddReferences={vi.fn()}
        onApprove={vi.fn()}
        onDeleteReference={vi.fn()}
        onImportVersion={vi.fn()}
        onOpenImage={vi.fn()}
        onOpenVersion={onOpenVersion}
        onTagReference={vi.fn()}
      />,
    );
    const front2 = screen.getByText("front-2").closest("li") as HTMLElement;
    expect(within(front2).getByText("front-3")).toBeTruthy();
    expect(within(front2).getByText("turnaround-1")).toBeTruthy();
    expect(within(front2).getByText("手动")).toBeTruthy();
    expect(within(front2).getAllByText("已确认")).toHaveLength(1);
    expect(screen.getByText("front-2").closest("button")).toHaveAttribute("data-active", "true");

    fireEvent.click(screen.getByText("turnaround-1"));
    expect(onOpenVersion).toHaveBeenCalledWith("turnaround-1");
  });

  it("offers to approve the open version, older ones too, unless it is approved or has nothing to approve", () => {
    const onApprove = vi.fn();
    const props = {
      conversation: {
        ...conversation,
        state: {
          ...conversation.state,
          images: [
            image("design-1", "design", null, "agent"),
            image("design-2", "design", "design-1", "local_revision"),
            ...conversation.state.images,
          ],
        },
      },
      disabled: false,
      onAddReferences: vi.fn(),
      onImportVersion: vi.fn(),
      onApprove,
      onDeleteReference: vi.fn(),
      onOpenImage: vi.fn(),
      onOpenVersion: vi.fn(),
      onTagReference: vi.fn(),
    };
    const { rerender } = render(<ExplorerPanel {...props} activeVersionId="design-1" />);
    // Only under the open version, so the press cannot be meant for another one.
    const design = screen.getByRole("button", { name: "确认设定图" });
    expect(design.closest("li")).toBe(screen.getByText("design-1").closest("li"));
    fireEvent.click(design);
    expect(onApprove.mock.calls).toEqual([["design-1"]]);

    rerender(<ExplorerPanel {...props} activeVersionId="front-1" />);
    expect(screen.queryByRole("button", { name: "确认设定图" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "确认正视图" }));
    expect(onApprove).toHaveBeenLastCalledWith("front-1");

    rerender(<ExplorerPanel {...props} activeVersionId="front-1" disabled />);
    expect(screen.getByRole("button", { name: "确认正视图" })).toBeDisabled();

    for (const id of ["front-2", "turnaround-1"]) {
      rerender(<ExplorerPanel {...props} activeVersionId={id} />);
      expect(screen.queryByRole("button", { name: /^确认/ })).toBeNull();
    }
  });

  it("uploads references from the explorer", () => {
    const onAddReferences = vi.fn();
    const { container } = render(
      <ExplorerPanel
        activeVersionId={null}
        conversation={conversation}
        disabled={false}
        onAddReferences={onAddReferences}
        onApprove={vi.fn()}
        onDeleteReference={vi.fn()}
        onImportVersion={vi.fn()}
        onOpenImage={vi.fn()}
        onOpenVersion={vi.fn()}
        onTagReference={vi.fn()}
      />,
    );
    const input = container.querySelector('input[type="file"]') as HTMLInputElement;
    const file = new File(["x"], "a.png", { type: "image/png" });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onAddReferences).toHaveBeenCalledWith([file]);
  });

  it("imports a picture file as a new version of the open one", () => {
    const onImportVersion = vi.fn();
    const props = {
      conversation,
      disabled: false,
      onAddReferences: vi.fn(),
      onApprove: vi.fn(),
      onDeleteReference: vi.fn(),
      onImportVersion,
      onOpenImage: vi.fn(),
      onOpenVersion: vi.fn(),
      onTagReference: vi.fn(),
    };
    const { rerender } = render(<ExplorerPanel {...props} activeVersionId="front-1" />);
    expect(screen.getByRole("button", { name: "基于 front-1 将图片文件导入为新版本" })).toBeEnabled();
    const file = new File(["x"], "edited.png", { type: "image/png" });
    fireEvent.change(screen.getByTestId("import-version-file"), { target: { files: [file] } });
    expect(onImportVersion.mock.calls).toEqual([[file]]);

    rerender(<ExplorerPanel {...props} activeVersionId="front-1" disabled />);
    expect(screen.getByRole("button", { name: "基于 front-1 将图片文件导入为新版本" })).toBeDisabled();
    // Without an open version there is nothing the picture could be a version of.
    rerender(<ExplorerPanel {...props} activeVersionId={null} />);
    expect(screen.getByRole("button", { name: "导入图片文件（请先打开一个版本）" })).toBeDisabled();
  });

  it("tags references with what they show and notes the views the AI will guess", () => {
    const onTagReference = vi.fn();
    const tagged: Conversation = {
      ...conversation,
      state: {
        ...conversation.state,
        references: [
          { id: "ref-1", key: "k1", kind: "front", url: "/a.png", file_name: "a.png", note: "" },
          { id: "ref-2", key: "k2", kind: "supplemental", url: "/b.png", file_name: "b.png", note: "" },
        ],
        missing_views: ["side", "back"],
      },
    };
    render(
      <ExplorerPanel
        activeVersionId={null}
        conversation={tagged}
        disabled={false}
        onAddReferences={vi.fn()}
        onApprove={vi.fn()}
        onDeleteReference={vi.fn()}
        onImportVersion={vi.fn()}
        onOpenImage={vi.fn()}
        onOpenVersion={vi.fn()}
        onTagReference={onTagReference}
      />,
    );
    const front = screen.getByRole("combobox", { name: "a.png 的用途" }) as HTMLSelectElement;
    expect(front.value).toBe("front");
    // The front can only lose its tag by another image taking it.
    expect(within(front).getByRole("option", { name: "背面" })).toBeDisabled();

    const other = screen.getByRole("combobox", { name: "b.png 的用途" });
    fireEvent.change(other, { target: { value: "back" } });
    expect(onTagReference).toHaveBeenCalledWith("ref-2", "back");
    expect(screen.getByRole("note").textContent).toContain("没有侧面和背面的参考图");
  });

  it("offers to delete each reference, and keeps the focus in the list when one is gone", () => {
    const onDeleteReference = vi.fn();
    const props = {
      activeVersionId: null,
      disabled: false,
      onAddReferences: vi.fn(),
      onApprove: vi.fn(),
      onDeleteReference,
      onImportVersion: vi.fn(),
      onOpenImage: vi.fn(),
      onOpenVersion: vi.fn(),
      onTagReference: vi.fn(),
    };
    const withReferences = (...ids: string[]): Conversation => ({
      ...conversation,
      state: {
        ...conversation.state,
        references: ids.map((id, index) => ({
          id,
          key: id,
          kind: index ? "supplemental" : "front",
          url: `/${id}.png`,
          file_name: `${id}.png`,
          note: "",
        })),
      },
    });
    const { rerender } = render(<ExplorerPanel {...props} conversation={withReferences("a", "b")} />);
    // The front has the button too: the page says what to do first.
    expect(screen.getByRole("button", { name: "删除 a.png" })).toBeEnabled();
    const second = screen.getByRole("button", { name: "删除 b.png" });
    second.focus();
    fireEvent.click(second);
    expect(onDeleteReference.mock.calls).toEqual([["b"]]);

    rerender(<ExplorerPanel {...props} conversation={withReferences("a")} />);
    expect(screen.getByRole("button", { name: "添加参考图" })).toHaveFocus();

    rerender(<ExplorerPanel {...props} conversation={withReferences("a")} disabled />);
    expect(screen.getByRole("button", { name: "删除 a.png" })).toBeDisabled();
  });

  it("shows no sections while the project is still being read", () => {
    const props = {
      activeVersionId: null,
      disabled: false,
      onAddReferences: vi.fn(),
      onImportVersion: vi.fn(),
      onApprove: vi.fn(),
      onDeleteReference: vi.fn(),
      onOpenImage: vi.fn(),
      onOpenVersion: vi.fn(),
      onTagReference: vi.fn(),
    };
    const { rerender } = render(<ExplorerPanel {...props} conversation={null} />);
    // Shown now, they would say there is nothing, then be pushed down as the sections above them fill.
    expect(screen.queryByText("参考图")).toBeNull();
    expect(screen.queryByText("版本")).toBeNull();
    expect(screen.queryByText("还没有参考图")).toBeNull();

    rerender(<ExplorerPanel {...props} conversation={conversation} />);
    expect(screen.getByText("参考图")).toBeTruthy();
    expect(screen.getByText("版本")).toBeTruthy();
  });
});
