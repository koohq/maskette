import { fileURLToPath } from "node:url";
import { expect, type Page, test } from "@playwright/test";
import type { EditorTool } from "../src/features/editor/components/EditorToolRail";
import en from "../src/i18n/resources/en";
import ja from "../src/i18n/resources/ja";
import zhCN from "../src/i18n/resources/zh-CN";
import { EMPTY_PROJECT_ID, mockBackend, PROJECT_ID } from "./backend";
import { compareWithKnown } from "./known-overflow";
import { layoutShifts, recordLayoutShifts } from "./layoutShifts";
import { findOverflow } from "./overflow";
import { movedWhilePressed } from "./press";

const TEXTS = { ja, en, "zh-CN": zhCN } as const;

/** A real picture file, 256×256. */
const LOGO = fileURLToPath(new URL("../public/logo.png", import.meta.url));

// Keys the app keeps in localStorage (i18n/locales.ts, app/theme.ts, features/workspace/autoFixPreferences.ts).
const LOCALE_KEY = "maskette.locale.v1";
const THEME_KEY = "maskette.theme.v1";
const AUTO_EYE_SYMMETRY_KEY = "maskette.autoEyeSymmetry.v1";

const LOCALES = ["ja", "en", "zh-CN"] as const;
type Locale = (typeof LOCALES)[number];
type Texts = (typeof TEXTS)[Locale];
type Theme = "dark" | "light";

// The editor tools in the order of the activity bar (EditorToolRail.tsx).
const TOOLS = Object.keys(ja.workspace.tools) as EditorTool[];

// The Maskette window opens at 1280×720 and cannot be made smaller than 1024×640 (src-tauri/src/lib.rs).
const DEFAULT_SIZE = { name: "default", width: 1280, height: 720 } as const;
const MIN_SIZE = { name: "min", width: 1024, height: 640 } as const;
type Viewport = typeof DEFAULT_SIZE | typeof MIN_SIZE;

type Screen = {
  name: string;
  path: string;
  /** Shown once the screen has its data. */
  ready: (page: Page, text: Texts) => Promise<void>;
};

const PROJECTS: Screen = {
  name: "projects",
  path: "/",
  ready: (page) => expect(page.getByRole("img").first()).toBeVisible(),
};

const WORKSPACE: Screen = {
  name: "workspace",
  path: `/p/${PROJECT_ID}`,
  // The editor finds the face landmarks when a version opens; that keeps the page busy for a while.
  ready: async (page, text) => {
    await expect(page.locator(".ide-canvas-info")).toContainText(text.workspace.status.landmarksReady, {
      timeout: 90_000,
    });
    // A tip about dragging landmarks shows for a few seconds after they are found.
    await expect(page.getByTestId("landmark-correction-hint")).toBeHidden({ timeout: 15_000 });
  },
};

const WORKSPACE_EMPTY: Screen = {
  name: "workspace-empty",
  path: `/p/${EMPTY_PROJECT_ID}`,
  ready: (page) => expect(page.locator("textarea").first()).toBeVisible(),
};

const SETTINGS: Screen = {
  name: "settings",
  path: "/settings",
  ready: (page) => expect(page.locator("input").first()).toBeVisible(),
};

const LICENSES: Screen = {
  name: "licenses",
  path: "/licenses",
  // With one component open, so its note, link and license text are measured too.
  ready: async (page) => {
    await page.getByText("@mediapipe/tasks-vision", { exact: true }).click();
    await expect(page.locator("pre").first()).toBeVisible();
  },
};

const SCREENS = [PROJECTS, WORKSPACE, WORKSPACE_EMPTY, SETTINGS, LICENSES];

/** Opens a screen with the fixtures; returns the requests the fixtures do not answer, filled in as the test goes. */
async function open(page: Page, screen: Screen, locale: Locale, viewport: Viewport, theme: Theme = "dark") {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  const unanswered = await mockBackend(page);
  await page.clock.setFixedTime(new Date("2026-11-16T12:00:00+09:00"));
  await page.addInitScript(
    ([localeKey, themeKey, symmetryKey, localeValue, themeValue]) => {
      localStorage.setItem(localeKey, localeValue);
      localStorage.setItem(themeKey, themeValue);
      // A generated version would otherwise be corrected and saved as a new version as soon as it opens.
      localStorage.setItem(symmetryKey, "0");
    },
    [LOCALE_KEY, THEME_KEY, AUTO_EYE_SYMMETRY_KEY, locale, theme] as const,
  );
  await page.goto(screen.path);
  await screen.ready(page, TEXTS[locale]);
  return unanswered;
}

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await expect.poll(() => page.evaluate(() => [...document.images].every((image) => image.complete))).toBe(true);
}

/** Checks the page for overflow, then compares it with the baseline `<name>.png`. Soft, so one test can check several. */
async function inspect(page: Page, name: string, unanswered: string[], coversEditor = false) {
  await settle(page);
  expect.soft(unanswered, `${name}: requests the fixtures do not answer`).toEqual([]);

  const overflow = await findOverflow(page);
  await test.info().attach(`${name}-overflow.json`, {
    body: JSON.stringify(overflow, null, 2),
    contentType: "application/json",
  });
  // "…" is a deliberate cut (a long project name on a card); everything else is a layout bug.
  const broken = overflow.filter((finding) => finding.kind !== "truncated");
  const { unexpected, gone } = compareWithKnown(name, broken);
  expect.soft(unexpected, `${name}: text or controls that do not fit in their boxes`).toEqual([]);
  expect.soft(gone, `${name}: known overflow this screen no longer shows (update vrt/known-overflow.ts)`).toEqual([]);

  // The editor canvas is drawn by WebGL, which differs between GPUs; the screens are compared for layout.
  await expect.soft(page).toHaveScreenshot(`${name}.png`, { mask: coversEditor ? [] : [page.locator("canvas")] });
}

// Every screen in the dark theme, at both sizes.
for (const screen of SCREENS) {
  for (const locale of LOCALES) {
    for (const viewport of [DEFAULT_SIZE, MIN_SIZE]) {
      const name = `${screen.name}-${locale}-${viewport.name}`;
      test(name, async ({ page }) => {
        const unanswered = await open(page, screen, locale, viewport);
        await inspect(page, name, unanswered);
      });
    }
  }
}

// The light theme, at the smaller size, where things are tightest.
for (const screen of SCREENS) {
  for (const locale of LOCALES) {
    const name = `${screen.name}-light-${locale}-${MIN_SIZE.name}`;
    test(name, async ({ page }) => {
      const unanswered = await open(page, screen, locale, MIN_SIZE, "light");
      await inspect(page, name, unanswered);
    });
  }
}

// Each editor tool's panel in the left side bar, with its buttons above the canvas. One test per language, so the
// landmarks are found once for all the tools.
for (const locale of LOCALES) {
  test(`workspace-tools-${locale}-${MIN_SIZE.name}`, async ({ page }) => {
    const text = TEXTS[locale];
    const unanswered = await open(page, WORKSPACE, locale, MIN_SIZE);
    for (const tool of TOOLS) {
      const label = text.workspace.tools[tool];
      await page.locator("nav.ide-activity").getByRole("button", { name: label, exact: true }).click();
      await expect(page.locator(".ide-sidebar-header")).toHaveText(label);
      await expect(page.locator(".ide-sidebar-scroll > div").last()).not.toBeEmpty();
      await inspect(page, `workspace-tool-${tool}-${locale}-${MIN_SIZE.name}`, unanswered);
      // A long panel is captured again at its end, which the first picture leaves below the fold.
      const panel = page.locator(".ide-sidebar-scroll");
      if (await panel.evaluate((element) => element.scrollHeight > element.clientHeight + 1)) {
        await panel.evaluate((element) => element.scrollTo(0, element.scrollHeight));
        await inspect(page, `workspace-tool-${tool}-end-${locale}-${MIN_SIZE.name}`, unanswered);
        await panel.evaluate((element) => element.scrollTo(0, 0));
      }
    }
  });
}

// The buttons above the canvas, pressed one by one: nothing else may move. The toolbar used to show a scrollbar while
// a button was down, shifting the slider and the other buttons sideways.
for (const viewport of [DEFAULT_SIZE, MIN_SIZE]) {
  test(`workspace-toolbar-press-${viewport.name}`, async ({ page }) => {
    await open(page, WORKSPACE, "ja", viewport);
    const buttons = page.getByTestId("editor-canvas-toolbar").getByRole("button");
    await expect(buttons).not.toHaveCount(0);
    for (const button of await buttons.all()) {
      const name = await button.getAttribute("aria-label");
      expect.soft(await movedWhilePressed(page, button), `pressing ${name}`).toEqual([]);
    }
  });
}

// The workspace as it opens and as other versions are opened from the list: nothing may move by itself. It used to:
// the explorer filled in under empty sections, and the canvas went up and back down while each version's editor was
// being set up.
for (const viewport of [DEFAULT_SIZE, MIN_SIZE]) {
  test(`workspace-steady-${viewport.name}`, async ({ page }) => {
    await recordLayoutShifts(page);
    await open(page, WORKSPACE, "ja", viewport);
    for (const version of ["design-2", "front-1"]) {
      await page.locator(".ide-sidebar-scroll").getByText(version, { exact: true }).click();
      await expect(page.locator(".ide-canvas-info")).toContainText(version);
      await expect(page.locator(".ide-editor-stage")).toBeVisible();
    }
    expect(await layoutShifts(page)).toEqual([]);
  });
}

type Scene = {
  name: string;
  screen: Screen;
  /** Opens the dialog or menu. */
  act: (page: Page, text: Texts) => Promise<void>;
  /** It lies over the whole editor, so the mask over the editor's canvas would only hide the scene itself. */
  coversEditor?: boolean;
};

/** The menu of the second project card, the one with the long name. */
async function openProjectMenu(page: Page, text: Texts) {
  await page.getByRole("button", { name: text.workspace.projectActions }).nth(1).click();
}

const SCENES: Scene[] = [
  {
    name: "projects-new",
    screen: PROJECTS,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.workspace.newProject }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "projects-menu",
    screen: PROJECTS,
    act: async (page, text) => {
      await openProjectMenu(page, text);
      await expect(page.getByRole("button", { name: text.workspace.rename })).toBeVisible();
    },
  },
  {
    name: "projects-rename",
    screen: PROJECTS,
    act: async (page, text) => {
      await openProjectMenu(page, text);
      await page.getByRole("button", { name: text.workspace.rename }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "projects-delete",
    screen: PROJECTS,
    act: async (page, text) => {
      await openProjectMenu(page, text);
      await page.getByRole("button", { name: text.workspace.deleteProject }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    name: "settings-reset",
    screen: SETTINGS,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.settings.reset, exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    // Below the chat assistant: analysis folded onto the chat's settings, and the image backends.
    name: "settings-analysis",
    screen: SETTINGS,
    act: async (page, text) => {
      const heading = page.getByRole("heading", { name: text.settings.analysisSection, exact: true });
      await heading.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await expect(page.getByRole("checkbox", { name: text.settings.analysisSameAsAgent })).toBeChecked();
    },
  },
  {
    // The chat assistant on Ark's international site: the region row and that site's note.
    name: "settings-region",
    screen: SETTINGS,
    act: async (page, text) => {
      const presets = page.getByRole("group", { name: text.settings.urlPresets.label }).first();
      await presets.getByRole("button", { name: text.settings.urlPresets.ark, exact: true }).click();
      const regions = page.getByRole("group", { name: text.settings.urlRegions.label }).first();
      await regions.getByRole("button", { name: text.settings.urlRegions.international, exact: true }).click();
      const note = page.getByText(text.settings.urlNotes.ark.international, { exact: true });
      await note.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(note).toBeVisible();
    },
  },
  {
    // An image backend's URL: only that service's two sites, no presets of other services.
    name: "settings-region-image",
    screen: SETTINGS,
    act: async (page, text) => {
      await page.getByRole("radio", { name: text.settings.providers.siliconflow }).click();
      const regions = page.getByRole("group", { name: text.settings.urlRegions.label }).last();
      await regions.getByRole("button", { name: text.settings.urlRegions.international, exact: true }).click();
      const note = page.getByText(text.settings.urlNotes.siliconflow.international, { exact: true });
      await note.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(note).toBeVisible();
    },
  },
  {
    // Other apps' access, turned on earlier: the address and the key's last characters.
    name: "settings-external",
    screen: SETTINGS,
    act: async (page, text) => {
      const heading = page.getByRole("heading", { name: text.settings.externalAccess.section, exact: true });
      await heading.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(page.getByRole("checkbox", { name: text.settings.externalAccess.allow })).toBeChecked();
    },
  },
  {
    // The one time the whole key is shown.
    name: "settings-external-key",
    screen: SETTINGS,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.settings.externalAccess.renew, exact: true }).click();
      const note = page.getByText(text.settings.externalAccess.keyOnce, { exact: true });
      await note.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(note).toBeVisible();
    },
  },
  {
    // The last part of the page: the license, the source and the way to the third-party licenses.
    name: "settings-about",
    screen: SETTINGS,
    act: async (page, text) => {
      const heading = page.getByRole("heading", { name: text.about.section, exact: true });
      await heading.evaluate((element) => element.scrollIntoView({ block: "start" }));
      await expect(page.getByRole("link", { name: text.about.thirdParty })).toBeVisible();
    },
  },
  {
    // The chat assistant's model list: OpenRouter's models with their prices.
    name: "settings-models",
    screen: SETTINGS,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.settings.modelListShow }).first().click();
      await expect(page.getByRole("listbox")).toBeVisible();
    },
  },
  {
    name: "workspace-delete-message",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.agent.deleteMessage }).first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    // An older design, picked from the list after a newer one was approved: its approve button, then the question.
    name: "workspace-replace-approval",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.locator(".ide-tree-item").first().click();
      await page.locator(".ide-tree-action").getByRole("button", { name: text.agent.approveDesign }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
    coversEditor: true,
  },
  {
    // A picture file of another size, about to become a new version of the open one.
    name: "workspace-import-version",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.getByTestId("import-version-file").setInputFiles(LOGO);
      const dialog = page.getByRole("dialog", { name: text.workspace.importVersion.title });
      await expect(dialog.getByRole("note")).toContainText("256×256");
    },
    coversEditor: true,
  },
  {
    // A reference about to be deleted: which one it is, and what stays.
    name: "workspace-delete-reference",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.locator(".ide-ref-delete").last().click();
      const dialog = page.getByRole("dialog", { name: text.workspace.deleteReference.title });
      await expect(dialog.getByRole("button", { name: text.common.delete, exact: true })).toBeEnabled();
    },
    coversEditor: true,
  },
  {
    // The design notes card, in the notes' language (Japanese) whatever the screen's.
    name: "workspace-design-notes",
    screen: WORKSPACE,
    act: async (page) => {
      const card = page.locator(".agent-notes-card");
      await card.evaluate((element) => element.scrollIntoView({ block: "end" }));
      await expect(card).toBeVisible();
    },
  },
  {
    name: "workspace-image",
    screen: WORKSPACE,
    act: async (page) => {
      await page.locator(".ide-ref-thumb").first().click();
      await expect(page.getByRole("dialog")).toBeVisible();
    },
  },
  {
    // A reference next to the front view, opened from the button by the approve button.
    name: "workspace-compare",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.locator(".ide-agent").getByRole("button", { name: text.workspace.compare.open, exact: true }).click();
      await expect(page.locator(".ide-compare-pane img")).toHaveCount(2, { timeout: 30_000 });
    },
    coversEditor: true,
  },
  {
    // The design next to the front view, with a color picked and a stroke painted.
    name: "workspace-part-colour",
    screen: WORKSPACE,
    act: async (page, text) => {
      await page.getByRole("button", { name: text.workspace.partColour.open, exact: true }).click();
      const panes = page.locator(".ide-compare-pane");
      const picture = panes.last().locator("canvas");
      await expect(picture).toBeVisible({ timeout: 30_000 });
      await panes.first().click();
      const box = await picture.boundingBox();
      if (!box) throw new Error("the front view is not on the screen");
      await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.5, { steps: 4 });
      await page.mouse.up();
      await expect(page.locator(".ide-compare .ide-button-primary")).toBeEnabled();
    },
    coversEditor: true,
  },
];

// Dialogs and menus, at the smaller size.
for (const scene of SCENES) {
  for (const locale of LOCALES) {
    const name = `${scene.name}-${locale}-${MIN_SIZE.name}`;
    test(name, async ({ page }) => {
      const unanswered = await open(page, scene.screen, locale, MIN_SIZE);
      await scene.act(page, TEXTS[locale]);
      await inspect(page, name, unanswered, scene.coversEditor);
    });
  }
}
