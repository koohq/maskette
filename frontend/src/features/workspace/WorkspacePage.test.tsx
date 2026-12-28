import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { forwardRef } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import i18n from "../../i18n";
import { AgentApiError } from "../agent/agentApi";
import { writeAutoEyeSymmetry } from "./autoFixPreferences";
import { WorkspacePage } from "./WorkspacePage";

type Version = ReturnType<typeof version>;

const conversation = {
  id: "p1",
  title: "作品名A",
  created_at: "2026-11-16T00:00:00Z",
  locale: "ja",
  status: "idle",
  running: false,
  last_seq: 1,
  events: [],
  state: {
    references: [] as { file_name: string; id: string; key: string; kind: string; note: string; url: string }[],
    images: [] as Version[],
    current_design_id: null as string | null,
    approved_design_id: null as string | null,
    current_front_id: null as string | null,
    approved_front_id: null as string | null,
  },
};

function version(id: string, role: string, source: string) {
  return {
    id,
    job_id: "job-1",
    instructions: "",
    parent_id: null as string | null,
    role,
    source,
    url: `/api/generated/${id}.png`,
    width: 800,
    height: 1100,
  };
}

const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const refresh = vi.fn(async () => undefined);
const saveManualVersion = vi.fn();
const correctEyeSymmetry = vi.fn();
const matchHairColour = vi.fn();
const readPictureFile = vi.fn();
const deleteReference = vi.fn(async (..._args: unknown[]) => undefined);
const sendMessage = vi.fn(async (..._args: unknown[]) => undefined);
const painted = new Blob(["painted"], { type: "image/png" });
type SavePicture = (image: Blob) => Promise<void>;
const discardDraft = vi.fn();

vi.mock("../agent/useConversation", () => ({
  // A fresh conversation object per render, the way the real hook hands over a new fetch result.
  useConversation: () => ({
    conversation: { ...conversation, state: { ...conversation.state, images: [...conversation.state.images] } },
    events: [],
    loadError: null,
    refresh,
    running: false,
    setRunning: vi.fn(),
  }),
}));

vi.mock("../agent/agentApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../agent/agentApi")>()),
  deleteReference: (...args: unknown[]) => deleteReference(...args),
  saveManualVersion: (...args: unknown[]) => saveManualVersion(...args),
  sendMessage: (...args: unknown[]) => sendMessage(...args),
}));

vi.mock("./eyeSymmetryCorrection", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./eyeSymmetryCorrection")>()),
  correctEyeSymmetry: (...args: unknown[]) => correctEyeSymmetry(...args),
}));

vi.mock("./hairColourMatch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hairColourMatch")>()),
  matchHairColour: (...args: unknown[]) => matchHairColour(...args),
}));

vi.mock("./pictureFile", () => ({ readPictureFile: (...args: unknown[]) => readPictureFile(...args) }));

vi.mock("./useEditorDrafts", () => ({
  useEditorDrafts: () => ({ draftIds: new Set<string>(), discard: discardDraft, loaded: null, schedule: vi.fn() }),
}));

vi.mock("../editor/EditorWorkspace", () => ({
  EditorWorkspace: forwardRef(() => null),
  ViewportToolbarPlaceholder: () => null,
}));

vi.mock("./AgentPanel", () => ({ AgentPanel: () => null }));

vi.mock("./ExplorerPanel", () => ({
  ExplorerPanel: ({
    onApprove,
    onDeleteReference,
    onImportVersion,
  }: {
    onApprove: (imageId: string) => void;
    onDeleteReference: (referenceId: string) => void;
    onImportVersion: (file: File) => void;
  }) => (
    <>
      <button onClick={() => onApprove("design-1")} type="button">
        approve design-1
      </button>
      <button onClick={() => onImportVersion(new File(["x"], "edited.png", { type: "image/png" }))} type="button">
        import edited.png
      </button>
      <button onClick={() => onDeleteReference("ref-1")} type="button">
        delete ref-1
      </button>
    </>
  ),
}));

vi.mock("./CompareView", () => ({
  CompareView: ({ initialVersionId, onClose }: { initialVersionId: string; onClose: () => void }) => (
    <button onClick={onClose} type="button">{`comparing ${initialVersionId}`}</button>
  ),
}));

vi.mock("./PartColourView", () => ({
  PartColourView: ({
    design,
    front,
    onSave,
  }: {
    design: { id: string };
    front: { id: string };
    onSave: SavePicture;
  }) => <button onClick={() => void onSave(painted)} type="button">{`painting ${front.id} from ${design.id}`}</button>,
}));

/** The workspace tree, re-created on purpose: each rerender must see the conversation's current images. */
function page() {
  return (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={["/p/p1"]}>
        <Routes>
          <Route element={<WorkspacePage />} path="/p/:projectId" />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

/** Lets pending effects and promises run before asserting that nothing happened. */
function settle() {
  return new Promise((resolve) => setTimeout(resolve, 20));
}

describe("WorkspacePage automatic eye symmetry", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    conversation.state.images = [];
    conversation.state.current_design_id = null;
    conversation.state.current_front_id = null;
  });

  it("corrects a freshly generated uneven front view and saves it as its own version", async () => {
    conversation.state.images = [version("design-1", "design", "agent")];
    conversation.state.current_design_id = "design-1";
    const corrected = new Blob(["corrected"], { type: "image/png" });
    // The right eye sat 0.03 of the image height (33 px) lower; the left one was mirrored.
    const plan = { centreOffset: null, heightDelta: 0.03, lowerEye: "right", master: "left" };
    correctEyeSymmetry.mockResolvedValue({ blob: corrected, height: 1100, plan, width: 800 });
    saveManualVersion.mockImplementation(async () => {
      conversation.state.images = [...conversation.state.images, version("front-2", "front", "auto_symmetry")];
      return conversation;
    });

    const { rerender } = render(page());
    // A version that already existed when the project opened is never corrected.
    await settle();
    expect(correctEyeSymmetry).not.toHaveBeenCalled();

    conversation.state.images = [...conversation.state.images, version("front-1", "front", "agent")];
    rerender(page());

    await waitFor(() => expect(saveManualVersion).toHaveBeenCalledTimes(1));
    expect(correctEyeSymmetry).toHaveBeenCalledWith({
      imageUrl: "/api/agent/conversations/p1/versions/front-1/source",
      role: "front",
    });
    expect(saveManualVersion).toHaveBeenCalledWith("p1", {
      baseImageId: "front-1",
      image: corrected,
      note: "自動補正：向かって右の目が左の目より 33 px 低い位置にありました。左の目を左右反転して右の目の位置に重ね、両目の高さをそろえました。",
      recipe: {},
      source: "auto_symmetry",
    });
    await waitFor(() => expect(refresh).toHaveBeenCalled());

    // The corrected version itself is never corrected again.
    rerender(page());
    await settle();
    expect(correctEyeSymmetry).toHaveBeenCalledTimes(1);
  });

  it("leaves a version whose eyes are already symmetric alone", async () => {
    conversation.state.images = [version("design-1", "design", "agent")];
    correctEyeSymmetry.mockResolvedValue(null);

    const { rerender } = render(page());
    conversation.state.images = [...conversation.state.images, version("front-1", "front", "agent")];
    rerender(page());

    await waitFor(() => expect(correctEyeSymmetry).toHaveBeenCalledTimes(1));
    await settle();
    expect(saveManualVersion).not.toHaveBeenCalled();
  });

  it("skips the user's own manual save but still corrects the next generation", async () => {
    conversation.state.images = [version("front-1", "front", "agent")];
    correctEyeSymmetry.mockResolvedValue(null);

    const { rerender } = render(page());
    conversation.state.images = [...conversation.state.images, version("front-2", "front", "manual")];
    rerender(page());
    await settle();
    expect(correctEyeSymmetry).not.toHaveBeenCalled();

    conversation.state.images = [...conversation.state.images, version("front-3", "front", "agent")];
    rerender(page());

    await waitFor(() => expect(correctEyeSymmetry).toHaveBeenCalledTimes(1));
    expect(correctEyeSymmetry).toHaveBeenCalledWith({
      imageUrl: "/api/agent/conversations/p1/versions/front-3/source",
      role: "front",
    });
  });

  it("does nothing when the user turned the correction off", async () => {
    writeAutoEyeSymmetry(false);
    conversation.state.images = [version("design-1", "design", "agent")];

    const { rerender } = render(page());
    conversation.state.images = [...conversation.state.images, version("front-1", "front", "agent")];
    rerender(page());
    await settle();

    expect(correctEyeSymmetry).not.toHaveBeenCalled();
  });
});

describe("WorkspacePage hair colour", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
    conversation.state.images = [
      version("design-1", "design", "agent"),
      { ...version("front-1", "front", "agent"), parent_id: "design-1" },
    ];
    conversation.state.approved_design_id = "design-1";
    conversation.state.current_front_id = "front-1";
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    conversation.state.images = [];
    conversation.state.approved_design_id = null;
    conversation.state.current_front_id = null;
  });

  const button = () => screen.findByRole("button", { name: "髪の色を合わせる" });

  it("saves the front view with the design's hair colour as a new version", async () => {
    const blob = new Blob(["matched"], { type: "image/png" });
    matchHairColour.mockResolvedValue({ blob, status: "matched" });
    saveManualVersion.mockImplementation(async () => {
      conversation.state.images = [...conversation.state.images, version("front-2", "front", "manual")];
      return conversation;
    });
    render(page());
    fireEvent.click(await button());

    await waitFor(() => expect(saveManualVersion).toHaveBeenCalledTimes(1));
    expect(matchHairColour).toHaveBeenCalledWith({
      designUrl: "/api/agent/conversations/p1/versions/design-1/source",
      frontUrl: "/api/agent/conversations/p1/versions/front-1/source",
    });
    expect(saveManualVersion).toHaveBeenCalledWith("p1", {
      baseImageId: "front-1",
      image: blob,
      note: "髪の色を設定画（design-1）に合わせました。",
      recipe: {},
    });
    await screen.findByText("髪の色を設定画に合わせ、新しいバージョンとして保存しました。");
    // An edit begun on the front view meanwhile is not in the new version.
    expect(discardDraft).not.toHaveBeenCalled();
  });

  it("saves nothing when the colour is already right", async () => {
    matchHairColour.mockResolvedValue({ status: "same" });
    render(page());
    fireEvent.click(await button());

    await screen.findByText("髪の色は既に設定画とほぼ同じです。");
    expect(saveManualVersion).not.toHaveBeenCalled();
  });

  it("cannot be used on a design", async () => {
    conversation.state.images = [version("design-1", "design", "agent")];
    conversation.state.current_front_id = null;
    render(page());
    expect((await button()).hasAttribute("disabled")).toBe(true);
  });
});

describe("WorkspacePage importing a picture", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
    conversation.state.images = [version("design-1", "design", "agent")];
    conversation.state.current_design_id = "design-1";
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    conversation.state.images = [];
    conversation.state.current_design_id = null;
  });

  const image = new Blob(["edited"], { type: "image/png" });
  const choose = async () => fireEvent.click(await screen.findByRole("button", { name: "import edited.png" }));

  it("saves the file as a new version of the open one, after a question, and leaves its eyes alone", async () => {
    readPictureFile.mockResolvedValue({ height: 1100, image, width: 800 });
    saveManualVersion.mockImplementation(async () => {
      conversation.state.images = [...conversation.state.images, version("design-2", "design", "imported")];
      return conversation;
    });
    const { rerender } = render(page());
    await choose();

    const dialog = await screen.findByRole("dialog", { name: "画像をインポート" });
    expect(dialog).toHaveTextContent(
      "design-1（設定画）を基にした新しいバージョンとして、「edited.png」をインポートします。",
    );
    expect(within(dialog).queryByRole("note")).toBeNull();
    expect(saveManualVersion).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "インポート" }));

    await screen.findByText("新しいバージョンとして保存しました");
    expect(saveManualVersion).toHaveBeenCalledWith("p1", {
      baseImageId: "design-1",
      image,
      note: "",
      recipe: {},
      source: "imported",
    });
    expect(screen.queryByRole("dialog")).toBeNull();
    rerender(page());
    await settle();
    expect(correctEyeSymmetry).not.toHaveBeenCalled();
  });

  it("points out another size, and shows in the dialog why a file was not saved", async () => {
    readPictureFile.mockResolvedValue({ height: 1536, image, width: 1024 });
    saveManualVersion.mockRejectedValue(new AgentApiError("image_too_large", 400));
    render(page());
    await choose();

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("note")).toHaveTextContent(
      "画像の大きさが design-1 と異なります（design-1 は 800×1100、選んだ画像は 1024×1536）。",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "インポート" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("画像が大きすぎます（上限 20 MB）。");
  });

  it("says so when the file is no picture", async () => {
    readPictureFile.mockRejectedValue(new AgentApiError("image_invalid", 400));
    render(page());
    await choose();
    await screen.findByText(/^画像として読み取れませんでした。/);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("WorkspacePage part colours", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
    conversation.state.images = [
      version("design-1", "design", "agent"),
      { ...version("front-1", "front", "agent"), parent_id: "design-1" },
    ];
    conversation.state.current_front_id = "front-1";
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    conversation.state.images = [];
    conversation.state.current_front_id = null;
  });

  const button = () => screen.findByRole("button", { name: "塗って色を合わせる" });
  const view = () => screen.queryByRole("button", { name: "painting front-1 from design-1" });

  it("saves the painted front view as a new version and closes the view", async () => {
    saveManualVersion.mockImplementation(async () => {
      conversation.state.images = [...conversation.state.images, version("front-2", "front", "manual")];
      return conversation;
    });
    render(page());
    fireEvent.click(await button());
    fireEvent.click(view() as HTMLElement);

    await screen.findByText("新しいバージョンとして保存しました");
    expect(saveManualVersion).toHaveBeenCalledWith("p1", {
      baseImageId: "front-1",
      image: painted,
      note: "塗った部分の色を設定画（design-1）に合わせました。",
      recipe: {},
    });
    expect(view()).toBeNull();
  });

  it("keeps the painting when saving fails", async () => {
    saveManualVersion.mockRejectedValue(new Error("offline"));
    render(page());
    fireEvent.click(await button());
    fireEvent.click(view() as HTMLElement);

    await screen.findByRole("status");
    expect(view()).not.toBeNull();
  });

  it("cannot be used on a design", async () => {
    conversation.state.images = [version("design-1", "design", "agent")];
    conversation.state.current_front_id = null;
    render(page());
    expect(await button()).toBeDisabled();
  });
});

describe("WorkspacePage deleting a reference", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  const reference = (id: string, kind: string) => ({
    file_name: `${id}.png`,
    id,
    key: id,
    kind,
    note: "",
    url: `/refs/${id}.png`,
  });

  beforeEach(() => {
    window.localStorage.clear();
    deleteReference.mockReset();
    refresh.mockClear();
  });

  afterEach(() => {
    cleanup();
    conversation.state.references = [];
  });

  const open = async () => fireEvent.click(await screen.findByRole("button", { name: "delete ref-1" }));
  const dialog = () => screen.queryByRole("dialog", { name: "参考画像を削除" });

  it("shows which image it is, asks, and deletes it", async () => {
    conversation.state.references = [reference("ref-0", "front"), reference("ref-1", "expression")];
    deleteReference.mockImplementation(async () => {
      conversation.state.references = [reference("ref-0", "front")];
    });
    render(page());
    await open();
    expect(dialog()?.textContent).toContain("「ref-1.png」をこのプロジェクトから削除しますか？");
    expect(dialog()?.querySelector("img")).toHaveAttribute("src", "/refs/ref-1.png");
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await settle();
    expect(dialog()).toBeNull();
    expect(deleteReference).not.toHaveBeenCalled();

    await open();
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    await waitFor(() => expect(refresh).toHaveBeenCalled());
    expect(deleteReference.mock.calls).toEqual([["p1", "ref-1"]]);
    expect(dialog()).toBeNull();
  });

  it("asks for another front image first while other references are left", async () => {
    conversation.state.references = [reference("ref-1", "front"), reference("ref-2", "expression")];
    const view = render(page());
    await open();
    expect(dialog()?.textContent).toContain("先に別の画像の用途を「正面」にしてください。");
    expect(screen.queryByRole("button", { name: "削除" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "閉じる" }));
    expect(dialog()).toBeNull();

    // The last one can go as it is.
    conversation.state.references = [reference("ref-1", "front")];
    view.rerender(page());
    await open();
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    await waitFor(() => expect(deleteReference.mock.calls).toEqual([["p1", "ref-1"]]));
  });

  it("stays open with the reason when it fails", async () => {
    conversation.state.references = [reference("ref-1", "front")];
    deleteReference.mockRejectedValue(new AgentApiError("reference_not_deleted: in use", 500));
    render(page());
    await open();
    fireEvent.click(screen.getByRole("button", { name: "削除" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("参考画像を削除できませんでした。");
    expect(alert.textContent).toContain("in use");
    expect(dialog()).not.toBeNull();
  });
});

describe("WorkspacePage approval from the list of versions", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
    sendMessage.mockClear();
    conversation.state.images = [
      version("design-1", "design", "agent"),
      version("design-2", "design", "local_revision"),
    ];
    conversation.state.current_design_id = "design-2";
  });

  afterEach(() => {
    cleanup();
    conversation.state.images = [];
    conversation.state.current_design_id = null;
    conversation.state.approved_design_id = null;
  });

  const approval = ["p1", { action: "approve_design", files: [], imageId: "design-1", text: "" }];

  it("approves an older version at once while none is approved", async () => {
    render(page());
    fireEvent.click(await screen.findByRole("button", { name: "approve design-1" }));
    await waitFor(() => expect(sendMessage.mock.calls).toEqual([approval]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("asks before it replaces an approved version", async () => {
    conversation.state.approved_design_id = "design-2";
    render(page());
    const approve = await screen.findByRole("button", { name: "approve design-1" });
    fireEvent.click(approve);
    expect(screen.getByRole("dialog").textContent).toContain("design-2 から design-1 に変更");
    fireEvent.click(screen.getByRole("button", { name: "キャンセル" }));
    await settle();
    expect(sendMessage).not.toHaveBeenCalled();

    fireEvent.click(approve);
    fireEvent.click(screen.getByRole("button", { name: "設定画を確定" }));
    await waitFor(() => expect(sendMessage.mock.calls).toEqual([approval]));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("WorkspacePage comparison", () => {
  beforeAll(async () => {
    await i18n.changeLanguage("ja");
  });

  beforeEach(() => {
    window.localStorage.clear();
    conversation.state.images = [version("design-1", "design", "agent"), version("front-1", "front", "agent")];
    conversation.state.current_front_id = "front-1";
  });

  afterEach(() => {
    cleanup();
    conversation.state.references = [];
    conversation.state.images = [];
    conversation.state.current_front_id = null;
  });

  const button = () => screen.findByRole("button", { name: "比較" });

  it("compares the open version with the references and closes again", async () => {
    conversation.state.references = [
      { file_name: "front.png", id: "ref-1", key: "ref-1", kind: "front", note: "", url: "/refs/front.png" },
    ];
    render(page());
    fireEvent.click(await button());
    fireEvent.click(screen.getByRole("button", { name: "comparing front-1" }));
    expect(screen.queryByRole("button", { name: "comparing front-1" })).toBeNull();
  });

  it("cannot be used without a reference, and says what is missing", async () => {
    render(page());
    expect(await button()).toBeDisabled();
    expect(await button()).toHaveAttribute("title", "参考画像を追加すると使用できます");
  });
});
