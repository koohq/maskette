import {
  IconArrowBackUp,
  IconArrowForwardUp,
  IconArrowUpRight,
  IconCircleDot,
  IconPhoto,
  IconRectangle,
  IconTrash,
  IconTypography,
} from "@tabler/icons-react";
import {
  type ChangeEvent,
  forwardRef,
  type MouseEvent,
  type PointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { translateLiteralString } from "../../i18n/literalTranslations";
import { downloadBlob } from "../../ui/downloadBlob";
import {
  ActionIcon,
  Alert,
  Box,
  Button,
  Divider,
  Group,
  Paper,
  Slider,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
  Tooltip,
  useMediaQuery,
} from "../../ui/mui";
import { shortcutLabel } from "../../ui/shortcuts";
import { AnnotationLayer } from "./components/AnnotationLayer";
import { BrowControls } from "./components/BrowControls";
import { EditorToolbar } from "./components/EditorToolbar";
import { type EditorTool, EditorToolRail } from "./components/EditorToolRail";
import { EyeControls } from "./components/EyeControls";
import { FaceControls } from "./components/FaceControls";
import { LiquifyControls, type LiquifyToolMode } from "./components/LiquifyControls";
import { LocalMaskAreaControls } from "./components/LocalMaskAreaControls";
import { LocalMaskLayer } from "./components/LocalMaskLayer";
import { MouthControls } from "./components/MouthControls";
import { anchorRecipeToImage, type ImageCoordinates, validImageCoordinates } from "./core/imageCoordinates";
import {
  type AnimeLandmarkDebugBox,
  type AnimeLandmarkDebugInfo,
  detectAnimeLandmarks,
  warmupAnimeLandmarkDetector,
} from "./deformation/animeLandmarkDetector";
import { drawAnnotationsToCanvas } from "./deformation/annotationExport";
import {
  arePlaceholderLandmarks,
  createPlaceholderLandmarks,
  type LandmarkPoint,
  type ManualLandmarkKey,
  type ManualLandmarks,
} from "./deformation/landmarks";
import { calculateRecipePreview, mountPixiStage, type PixiStageHandle } from "./deformation/pixiStage";
import {
  type AnnotationMark,
  addAnnotationMark,
  type BrowControlKey,
  buildAnnotationPrompt,
  compactRecipeAnnotations,
  createEmptyRecipe,
  createLiquifyWarpStrokeFromDrag,
  defaultEyeControlValues,
  type EditRecipe,
  type EyeControlKey,
  estimateLiquifySymmetryAxis,
  type LiquifyStroke,
  type MouthControlKey,
  moveAnnotationMark,
  normalizeEditRecipe,
  removeAnnotationMark,
  updateAnnotationMark,
  updateAnnotationNote,
  updateBrowControl,
  updateEyeControl,
  updateFaceControl,
  updateLiquifyBrush,
  updateLiquifyBrushPair,
  updateLiquifyScaleBrush,
  updateManualLandmark,
  updateMouthControl,
} from "./deformation/recipe";
import type { EditorDraftState } from "./drafts/localDrafts";
import {
  type EditorLocalGeneratePayload,
  type EditorLocalReferenceOption,
  exportLocalMaskBlob,
  hasLocalMaskPaint,
  type LocalMaskMode,
  type LocalMaskStroke,
} from "./localGeneration";
import { defaultAreaMargin } from "./localMaskAreas";

export type { EditorDraftState } from "./drafts/localDrafts";
export type { EditorLocalGeneratePayload, EditorLocalReferenceOption } from "./localGeneration";

export type EditorWorkspaceProps = {
  availableTools?: EditorTool[] | undefined;
  /** "ide": render only the canvas inline; tool panel and viewport toolbar go into the given portal targets. */
  layout?: "card" | "ide" | undefined;
  activeTool?: EditorTool | undefined;
  onActiveToolChange?: ((tool: EditorTool) => void) | undefined;
  panelTarget?: HTMLElement | null | undefined;
  toolbarTarget?: HTMLElement | null | undefined;
  /** Download the edited image when saving (off in the IDE, where downloads use the watermarked version). */
  downloadOnSave?: boolean | undefined;
  /** Overrides the image URL used for the editor's own export/download naming. */
  onStatusChange?: ((status: EditorStatus) => void) | undefined;
  candidateIndex: number;
  imageHeight?: number | undefined;
  /**
   * Anchor the recipe to source-image pixels once the image is laid out, so edits look the same at any preview size
   * and a restored draft replays exactly. Off by default: the recipe then stays in preview (CSS pixel) units.
   */
  imageCoordinateEditing?: boolean | undefined;
  initialLandmarks?: ManualLandmarks | null | undefined;
  imageUrl?: string | undefined;
  imageWidth?: number | undefined;
  isRegenerating?: boolean | undefined;
  localReferenceOptions?: EditorLocalReferenceOption[] | undefined;
  recipe?: EditRecipe | undefined;
  regenerateLabel?: string | undefined;
  secondaryRegenerateLabel?: string | undefined;
  showRegenerateActions?: boolean | undefined;
  onRecipeChange?: ((recipe: EditRecipe) => void) | undefined;
  onClearImage?: (() => void) | undefined;
  onLocalGenerate?: ((payload: EditorLocalGeneratePayload) => void | Promise<void>) | undefined;
  onRegenerate?: ((payload: EditorRegeneratePayload) => void | Promise<void>) | undefined;
  onSecondaryRegenerate?: ((payload: EditorRegeneratePayload) => void | Promise<void>) | undefined;
  onSave?: ((payload: EditorImageSavePayload) => void | Promise<void>) | undefined;
  /** Restored draft state for the first image (the recipe and landmarks come in via `recipe`/`initialLandmarks`). */
  initialMaskStrokes?: LocalMaskStroke[] | undefined;
  initialLocalEditNote?: string | undefined;
  /** Called with the unsaved state whenever it changes, so the host can keep a local draft. */
  onDraftChange?: ((state: EditorDraftState) => void) | undefined;
};

export type EditorRegeneratePayload = {
  annotationPrompt: string;
  annotatedImageBlob?: Blob | undefined;
  editedImageBlob: Blob;
  promptNote?: string | undefined;
  extraReference?:
    | {
        description: string;
        file: File;
      }
    | undefined;
  recipe: EditRecipe;
};

export type EditorImageSavePayload = {
  annotationPrompt: string;
  fileName: string;
  imageBlob: Blob;
  recipe: EditRecipe;
};

const toolDetails: Partial<Record<EditorTool, { description: string; title: string }>> = {
  annotation: {
    title: "标注",
    description: "圈选需要保留、修正或重点观察的区域。",
  },
  proportion: {
    title: "比例",
    description: "调整脸长和中庭，会改变五官之间的距离。",
  },
  face: {
    title: "脸型",
    description: "只调整脸部轮廓，五官位置保持不变。",
  },
  brows: {
    title: "眉毛",
    description: "调整眉毛上下、粗细、长短、间距、倾斜和眉峰。",
  },
  eyes: {
    title: "眼睛",
    description: "调整眼睛大小、上下、眼高、长度、眼距、眼睑、眼瞳、眼尾和倾斜。",
  },
  mouth: {
    title: "嘴巴",
    description: "调整嘴巴位置、宽度、大小和微笑弧度。",
  },
  liquify: {
    title: "液化",
    description: "用变形笔刷或局部缩放调整画面局部形状。",
  },
};

const defaultBrushRadius = 72;
const defaultLiquifyScaleAmount = 0;
const defaultLiquifyWarpStrength = 0.2;
const defaultLiquifyToolMode: LiquifyToolMode = "warp";
const defaultEditorTools: EditorTool[] = [
  "annotation",
  "proportion",
  "face",
  "eyes",
  "brows",
  "mouth",
  "liquify",
  "local-generate",
];
const landmarkTools = new Set<EditorTool>(["proportion", "face", "eyes", "brows", "mouth"]);

/** The viewport toolbar has the landmark buttons when one of the tools moves landmarks. */
function offersLandmarkToggle(tools: readonly EditorTool[]) {
  return tools.some((tool) => landmarkTools.has(tool));
}

const minEditorZoom = 0.4;
const maxEditorZoom = 2.2;
const minLiquifySymmetryAxis = 0.35;
const maxLiquifySymmetryAxis = 0.65;
const touchLongPressMs = 560;
const touchMoveTolerance = 10;

type LiquifyHistoryEntry = {
  after: LiquifyStroke[];
  before: LiquifyStroke[];
  key?: string | undefined;
};

type AnnotationHistoryEntry = {
  after: AnnotationMark[];
  before: AnnotationMark[];
  key?: string | undefined;
};

type ViewportRect = {
  height: number;
  left: number;
  top: number;
  width: number;
};

type AnnotationToolMode = "pin" | "arrow" | "rect" | "text";
type AnnotationResizeHandle = "end" | "ne" | "nw" | "se" | "sw";
type StagePointerPoint = {
  clientX: number;
  clientY: number;
  pointerType: string;
};

export type EditorWorkspaceHandle = {
  regenerate: () => Promise<void>;
  secondaryRegenerate: () => Promise<void>;
  save: () => Promise<void>;
  isDirty: () => boolean;
};

export type EditorStatus = {
  detectingLandmarks: boolean;
  landmarksReady: boolean;
  zoomPercent: number;
  dirty: boolean;
};
type PendingTouchAction = {
  clientX: number;
  clientY: number;
  longPressTimer: number;
  menuOpened: boolean;
  moved: boolean;
  point: { x: number; y: number };
  pointerId: number;
  startedEdit: boolean;
};
type ViewportGesture = {
  startCenter: { x: number; y: number };
  startDistance: number;
  startPan: { x: number; y: number };
  startZoom: number;
};

function clampEditorZoom(value: number) {
  return Math.min(maxEditorZoom, Math.max(minEditorZoom, Number(value.toFixed(2))));
}
function clampLiquifySymmetryAxis(value: number) {
  return Math.min(maxLiquifySymmetryAxis, Math.max(minLiquifySymmetryAxis, Number(value.toFixed(4))));
}
function recipesMatch(left: EditRecipe, right: EditRecipe) {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** JSON with sorted object keys, so recipes compare equal regardless of key insertion order. */
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
      : item,
  );
}

const emptyRecipeSignature = stableStringify({ ...normalizeEditRecipe(createEmptyRecipe()), landmarks: undefined });

/**
 * True when the user changed something. Detected/corrected landmarks and the image-coordinate anchor alone do not
 * count as an edit.
 */
export function recipeHasEdits(recipe: EditRecipe) {
  return (
    stableStringify({ ...normalizeEditRecipe(recipe), imageCoordinates: undefined, landmarks: undefined }) !==
    emptyRecipeSignature
  );
}

/**
 * Source pixels per legacy deformation unit when anchoring a recipe. A fresh recipe gets the standard scale (the long
 * side shown at 720 px). A recipe that already has edits was made in preview pixels, so freeze what is on screen now.
 */
export function anchorEffectScale(recipe: EditRecipe, image: { height: number; width: number }, previewWidth: number) {
  return recipeHasEdits(recipe) ? image.width / previewWidth : Math.max(image.width, image.height) / 720;
}

function withoutImageCoordinates(recipe: EditRecipe): EditRecipe {
  const { imageCoordinates: _dropped, ...rest } = recipe;
  return rest;
}

/**
 * Move a recipe anchored to another size of the same image onto this size. Stroke positions are normalized, so only
 * the pixel radii and the effect scale change.
 */
export function rescaleAnchoredRecipe(
  recipe: EditRecipe,
  coordinates: ImageCoordinates,
  width: number,
  height: number,
): EditRecipe {
  const ratio = width / coordinates.width;
  return {
    ...recipe,
    imageCoordinates: { version: 1, width, height, effectScale: coordinates.effectScale * ratio },
    liquify: recipe.liquify.map((stroke) => ({ ...stroke, radius: stroke.radius * ratio })),
  };
}

function calculateContainViewport(
  containerWidth: number,
  containerHeight: number,
  contentWidth: number,
  contentHeight: number,
): ViewportRect {
  if (containerWidth <= 0 || containerHeight <= 0 || contentWidth <= 0 || contentHeight <= 0) {
    return { height: containerHeight, left: 0, top: 0, width: containerWidth };
  }

  const scale = Math.min(containerWidth / contentWidth, containerHeight / contentHeight);
  const width = contentWidth * scale;
  const height = contentHeight * scale;

  return {
    height,
    left: (containerWidth - width) / 2,
    top: (containerHeight - height) / 2,
    width,
  };
}

function normalizeDebugBox(box: AnimeLandmarkDebugBox, imageWidth: number, imageHeight: number) {
  const safeWidth = Math.max(1, imageWidth);
  const safeHeight = Math.max(1, imageHeight);

  return {
    height: Number((box.height / safeHeight).toFixed(4)),
    score: box.score,
    width: Number((box.width / safeWidth).toFixed(4)),
    x: Number((box.x / safeWidth).toFixed(4)),
    y: Number((box.y / safeHeight).toFixed(4)),
  };
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) {
        resolve(blob);
        return;
      }
      reject(new Error("Unable to export editor image"));
    }, "image/png");
  });
}

/** `blob:` and `data:` images never taint a canvas, so they load without CORS. */
function isLocalImageUrl(url: string | undefined): boolean {
  return !url || url.startsWith("blob:") || url.startsWith("data:");
}

function loadBlobImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof URL.createObjectURL !== "function") {
      reject(new Error("Blob image loading is not available"));
      return;
    }

    const objectUrl = URL.createObjectURL(blob);
    const image = new Image();
    image.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Unable to load editor export for annotation overlay"));
    };
    image.src = objectUrl;
  });
}

/**
 * Keeps the room of the viewport toolbar that an editor in the IDE layout puts in `toolbarTarget`, while there is no
 * editor yet (its draft is still being read). Without it, what sits beside the toolbar moves up and then back down.
 * The same toolbar as an editor opens with, never seen.
 */
export function ViewportToolbarPlaceholder({ availableTools }: { availableTools?: EditorTool[] | undefined }) {
  const tools = availableTools?.length ? availableTools : defaultEditorTools;
  return (
    <div aria-hidden="true" className="editor-viewport-toolbar" style={{ visibility: "hidden" }}>
      <EditorToolbar
        showCompareAction={false}
        showLandmarkToggle={offersLandmarkToggle(tools)}
        showPrimaryActions={false}
      />
    </div>
  );
}

export const EditorWorkspace = forwardRef<EditorWorkspaceHandle, EditorWorkspaceProps>(function EditorWorkspace(
  {
    availableTools,
    candidateIndex,
    imageHeight,
    imageCoordinateEditing = false,
    initialLandmarks,
    imageUrl,
    imageWidth,
    isRegenerating = false,
    localReferenceOptions = [],
    recipe: controlledRecipe,
    regenerateLabel,
    secondaryRegenerateLabel,
    showRegenerateActions = true,
    onRecipeChange,
    onClearImage,
    onLocalGenerate,
    onRegenerate,
    onSecondaryRegenerate,
    onSave,
    layout = "card",
    activeTool: controlledActiveTool,
    onActiveToolChange,
    panelTarget,
    toolbarTarget,
    downloadOnSave = true,
    onStatusChange,
    initialMaskStrokes,
    initialLocalEditNote,
    onDraftChange,
  }: EditorWorkspaceProps,
  ref,
) {
  const { i18n } = useTranslation();
  const isIdeLayout = layout === "ide";
  const isMobileEditor = useMediaQuery("(max-width: 768px)", false) && !isIdeLayout;
  const [uncontrolledActiveTool, setUncontrolledActiveTool] = useState<EditorTool>("annotation");
  const activeTool = controlledActiveTool ?? uncontrolledActiveTool;
  const setActiveTool = useCallback(
    (tool: EditorTool) => {
      setUncontrolledActiveTool(tool);
      onActiveToolChange?.(tool);
    },
    [onActiveToolChange],
  );
  const [recipe, setRecipe] = useState(() => normalizeEditRecipe(controlledRecipe ?? createEmptyRecipe()));
  const [liquifyToolMode, setLiquifyToolMode] = useState<LiquifyToolMode>(defaultLiquifyToolMode);
  const [brushRadius, setBrushRadius] = useState(defaultBrushRadius);
  const [liquifyScaleAmount, setLiquifyScaleAmount] = useState(defaultLiquifyScaleAmount);
  const [liquifyWarpStrength, setLiquifyWarpStrength] = useState(defaultLiquifyWarpStrength);
  const [liquifySymmetryEnabled, setLiquifySymmetryEnabled] = useState(true);
  const [manualLiquifySymmetryAxis, setManualLiquifySymmetryAxis] = useState<number | null>(null);
  const [liquifyBrushPreview, setLiquifyBrushPreview] = useState<{
    active: boolean;
    mode: LiquifyToolMode;
    radius: number;
    x: number;
    y: number;
  } | null>(null);
  const [pendingScaleStroke, setPendingScaleStroke] = useState<LiquifyStroke | null>(null);
  const [scaleBrushPoint, setScaleBrushPoint] = useState<{ x: number; y: number } | null>(null);
  const [isScaleBrushDragging, setIsScaleBrushDragging] = useState(false);
  const [compareOriginal, setCompareOriginal] = useState(false);
  const [showLandmarkControls, setShowLandmarkControls] = useState(true);
  const [landmarkDebugMode, setLandmarkDebugMode] = useState(false);
  const [landmarkDebugInfo, setLandmarkDebugInfo] = useState<AnimeLandmarkDebugInfo | null>(null);
  const [temporarilyHideLandmarks, setTemporarilyHideLandmarks] = useState(false);
  const [showLandmarkHint, setShowLandmarkHint] = useState(true);
  const [isDetectingLandmarks, setIsDetectingLandmarks] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [detectedImageSize, setDetectedImageSize] = useState<{ height: number; width: number } | null>(null);
  const [imageLoadVersion, setImageLoadVersion] = useState(0);
  const [secondaryLandmarks, setSecondaryLandmarks] = useState<LandmarkPoint[]>([]);
  const [stageViewportSize, setStageViewportSize] = useState({ height: 0, width: 0 });
  const [selectedAnnotationId, setSelectedAnnotationId] = useState<string | null>(null);
  const [annotationToolMode, setAnnotationToolMode] = useState<AnnotationToolMode>("pin");
  const [annotationColor, setAnnotationColor] = useState("#ef4444");
  const [annotationFontSize, setAnnotationFontSize] = useState(24);
  const [selectedLandmarkKey, setSelectedLandmarkKey] = useState<ManualLandmarkKey | null>(null);
  const [extraReferenceFile, setExtraReferenceFile] = useState<File | null>(null);
  const [extraReferencePreviewUrl, setExtraReferencePreviewUrl] = useState<string | null>(null);
  const [extraReferenceDescription, setExtraReferenceDescription] = useState("");
  const [localMaskMode, setLocalMaskMode] = useState<LocalMaskMode>("brush");
  const [localMaskRadius, setLocalMaskRadius] = useState(36);
  const [localMaskMargin, setLocalMaskMargin] = useState(defaultAreaMargin);
  const [localMaskStrokes, setLocalMaskStrokes] = useState<LocalMaskStroke[]>(() => initialMaskStrokes ?? []);
  const restoredMaskStrokesRef = useRef<LocalMaskStroke[] | null>(initialMaskStrokes ?? null);
  const [localMaskBrushPreview, setLocalMaskBrushPreview] = useState<{ radius: number; x: number; y: number } | null>(
    null,
  );
  const [localEditNote, setLocalEditNote] = useState(initialLocalEditNote ?? "");
  const [localLockOutside, setLocalLockOutside] = useState(false);
  const [selectedLocalReferenceKeys, setSelectedLocalReferenceKeys] = useState<string[]>([]);
  const [localUploadedReferenceFile, setLocalUploadedReferenceFile] = useState<File | null>(null);
  const [, setLocalUploadedReferenceDescription] = useState("");
  const [localGenerateError, setLocalGenerateError] = useState<string | null>(null);
  const [saveMenuPosition, setSaveMenuPosition] = useState<{ x: number; y: number } | null>(null);
  const [pixiHostElement, setPixiHostElement] = useState<HTMLDivElement | null>(null);
  const [pixiStageVersion, setPixiStageVersion] = useState(0);
  const [pixiVisualReady, setPixiVisualReady] = useState(false);
  const [pixiStageFailed, setPixiStageFailed] = useState(false);
  const [liquifyHistoryAvailability, setLiquifyHistoryAvailability] = useState({
    canRedo: false,
    canUndo: false,
  });
  const [annotationHistoryAvailability, setAnnotationHistoryAvailability] = useState({
    canRedo: false,
    canUndo: false,
  });
  const baseImageRef = useRef<HTMLImageElement | null>(null);
  const extraReferenceInputRef = useRef<HTMLInputElement | null>(null);
  const imageViewportRef = useRef<HTMLDivElement | null>(null);
  const localMaskActiveStrokeIdRef = useRef<string | null>(null);
  const localReferenceInputRef = useRef<HTMLInputElement | null>(null);
  const pixiStageRef = useRef<PixiStageHandle | null>(null);
  const pixiRecipeFrameRef = useRef<number | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const latestImageUrlRef = useRef(imageUrl);
  const latestRecipeRef = useRef(recipe);
  const landmarkDetectionRunRef = useRef(0);
  const landmarkFallbackRef = useRef(false);
  const undoStackRef = useRef<LiquifyHistoryEntry[]>([]);
  const redoStackRef = useRef<LiquifyHistoryEntry[]>([]);
  const activeHistoryKeyRef = useRef<string | null>(null);
  const annotationUndoStackRef = useRef<AnnotationHistoryEntry[]>([]);
  const annotationRedoStackRef = useRef<AnnotationHistoryEntry[]>([]);
  const activeAnnotationHistoryKeyRef = useRef<string | null>(null);
  const activeScaleEditIndexRef = useRef<number | null>(null);
  const liquifyOperationIdRef = useRef(0);
  const activeLiquifyHistoryKeyRef = useRef<string | null>(null);
  const liquifyGestureStartRef = useRef<LiquifyStroke[] | null>(null);
  const currentScaleDragAmountRef = useRef(liquifyScaleAmount);
  const lastStagePointRef = useRef({ x: 0.5, y: 0.5 });
  const lastLiquifyStrokePointRef = useRef<{ x: number; y: number } | null>(null);
  const annotationDragRef = useRef<{
    annotationId: string;
    offsetX: number;
    offsetY: number;
    pointerId: number;
  } | null>(null);
  const annotationCreateRef = useRef<{
    annotationId: string;
    kind: "arrow" | "rect";
    pointerId: number;
    start: { x: number; y: number };
  } | null>(null);
  const annotationResizeRef = useRef<{
    annotationId: string;
    handle: AnnotationResizeHandle;
    original: AnnotationMark;
    pointerId: number;
    start: { x: number; y: number };
  } | null>(null);
  const landmarkDragRef = useRef<{
    key: ManualLandmarkKey;
    offsetX: number;
    offsetY: number;
    pointerId: number;
  } | null>(null);
  const liquifyDrawingRef = useRef(false);
  const activeStagePointersRef = useRef<Map<number, StagePointerPoint>>(new Map());
  const pendingTouchActionRef = useRef<PendingTouchAction | null>(null);
  const viewportGestureRef = useRef<ViewportGesture | null>(null);
  const panDragRef = useRef<{
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);
  const suppressNextContextMenuRef = useRef(false);
  const latestZoomRef = useRef(zoom);
  const latestPanRef = useRef(pan);
  const shouldNotifyRecipeRef = useRef(false);
  const enabledTools = useMemo(
    () =>
      (availableTools?.length ? availableTools : defaultEditorTools).filter(
        (tool) => tool !== "local-generate" || Boolean(onLocalGenerate),
      ),
    [availableTools, onLocalGenerate],
  );
  const enabledToolSet = useMemo(() => new Set(enabledTools), [enabledTools]);
  const activeToolDetail = toolDetails[activeTool] ?? {
    title: "局部生成",
    description: "涂抹要修改的区域，提交给 AI 只重做这一块。",
  };
  const canShowLandmarkToggle = offersLandmarkToggle(enabledTools);
  const effectiveShowLandmarks = canShowLandmarkToggle && showLandmarkControls && !temporarilyHideLandmarks;
  const zoomPercent = Math.round(zoom * 100);
  const canUndo = liquifyHistoryAvailability.canUndo;
  const canRedo = liquifyHistoryAvailability.canRedo;
  const canUndoAnnotation = annotationHistoryAvailability.canUndo;
  const canRedoAnnotation = annotationHistoryAvailability.canRedo;
  const stageWidth = detectedImageSize?.width ?? (imageWidth && imageWidth > 0 ? imageWidth : 960);
  const stageHeight = detectedImageSize?.height ?? (imageHeight && imageHeight > 0 ? imageHeight : 720);
  const stageAspectRatio = `${Math.max(1, stageWidth)} / ${Math.max(1, stageHeight)}`;
  const imageViewportRect = calculateContainViewport(
    stageViewportSize.width,
    stageViewportSize.height,
    stageWidth,
    stageHeight,
  );
  const imageViewportReady = Boolean(detectedImageSize) && imageViewportRect.width > 0 && imageViewportRect.height > 0;
  /** Preview CSS pixels per source-image pixel, before the viewport zoom. */
  const imageToPreviewScale = imageViewportRect.width > 0 ? imageViewportRect.width / stageWidth : 1;
  /** Preview CSS pixels per brush-radius unit: anchored recipes keep radii in effect units times `effectScale`. */
  const effectToPreviewScale = recipe.imageCoordinates ? recipe.imageCoordinates.effectScale * imageToPreviewScale : 1;
  const currentLandmarks = recipe.landmarks;
  const normalizedDebugFaceBox = landmarkDebugInfo
    ? normalizeDebugBox(landmarkDebugInfo.faceBox, landmarkDebugInfo.imageWidth, landmarkDebugInfo.imageHeight)
    : null;
  const normalizedDebugHrnetBox = landmarkDebugInfo
    ? normalizeDebugBox(landmarkDebugInfo.hrnetBox, landmarkDebugInfo.imageWidth, landmarkDebugInfo.imageHeight)
    : null;
  const previewRecipe = useMemo(
    () =>
      pendingScaleStroke
        ? {
            ...recipe,
            liquify: [...recipe.liquify, pendingScaleStroke],
          }
        : recipe,
    [pendingScaleStroke, recipe],
  );
  const automaticLiquifySymmetryAxis = useMemo(() => estimateLiquifySymmetryAxis(recipe), [recipe]);
  const liquifySymmetryAxis = clampLiquifySymmetryAxis(manualLiquifySymmetryAxis ?? automaticLiquifySymmetryAxis);
  const visibleLiquifyBrushPreview =
    activeTool === "liquify"
      ? liquifyToolMode === "scale" && scaleBrushPoint
        ? {
            active: isScaleBrushDragging,
            mode: "scale" as const,
            radius: brushRadius,
            x: scaleBrushPoint.x,
            y: scaleBrushPoint.y,
          }
        : (liquifyBrushPreview ??
          (pendingScaleStroke
            ? {
                active: false,
                mode: "scale" as const,
                radius: pendingScaleStroke.radius / (recipe.imageCoordinates?.effectScale ?? 1),
                x: pendingScaleStroke.x,
                y: pendingScaleStroke.y,
              }
            : null))
      : null;
  const displayLiquifyBrushPreview = visibleLiquifyBrushPreview
    ? { ...visibleLiquifyBrushPreview, radius: visibleLiquifyBrushPreview.radius * effectToPreviewScale }
    : null;
  const displayLiquifyStrokes = useMemo(
    () =>
      recipe.imageCoordinates
        ? recipe.liquify.map((stroke) => ({ ...stroke, radius: stroke.radius * imageToPreviewScale }))
        : recipe.liquify,
    [imageToPreviewScale, recipe.imageCoordinates, recipe.liquify],
  );
  const recipePreview = calculateRecipePreview(previewRecipe);
  const fallbackPreviewTransform = [
    `translate(${recipePreview.imageOffset.x + recipePreview.eyeOffset.x}px, ${
      recipePreview.imageOffset.y + recipePreview.eyeOffset.y
    }px)`,
    `scale(${recipePreview.imageScale.x * recipePreview.eyeScale.x}, ${
      recipePreview.imageScale.y * recipePreview.eyeScale.y
    })`,
    `skew(${recipePreview.imageSkew.x + recipePreview.eyeSkew}rad, ${recipePreview.imageSkew.y}rad)`,
  ].join(" ");
  latestImageUrlRef.current = imageUrl;
  currentScaleDragAmountRef.current = liquifyScaleAmount;
  latestZoomRef.current = zoom;
  latestPanRef.current = pan;

  useEffect(() => {
    if (!pixiHostElement) return;

    let cancelled = false;
    let stageHandle: PixiStageHandle | null = null;
    setPixiVisualReady(false);
    setPixiStageFailed(false);

    void mountPixiStage(pixiHostElement)
      .then((stage) => {
        stageHandle = stage;
        if (cancelled) {
          stage.destroy();
          return;
        }

        pixiStageRef.current = stage;
        setPixiStageVersion((current) => current + 1);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.warn("Editor Pixi stage failed to mount", error);
        setPixiStageFailed(true);
        setPixiVisualReady(false);
      });

    return () => {
      cancelled = true;
      if (pixiRecipeFrameRef.current !== null) {
        window.cancelAnimationFrame(pixiRecipeFrameRef.current);
        pixiRecipeFrameRef.current = null;
      }
      if (pixiStageRef.current === stageHandle) {
        pixiStageRef.current = null;
      }
      stageHandle?.destroy();
    };
  }, [pixiHostElement]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new Pixi stage (pixiStageVersion) needs the image again; the recipe is applied with the image, then kept current by the next effect
  useEffect(() => {
    const stage = pixiStageRef.current;
    if (!stage || !imageUrl) {
      setPixiVisualReady(false);
      return;
    }

    let cancelled = false;
    setPixiVisualReady(false);
    setPixiStageFailed(false);

    void stage
      .setImageUrl(imageUrl)
      .then(() => {
        if (cancelled) return;
        stage.applyRecipe(previewRecipe);
        setPixiVisualReady(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        console.warn("Editor Pixi image failed to load", error);
        setPixiStageFailed(true);
        setPixiVisualReady(false);
      });

    return () => {
      cancelled = true;
    };
  }, [imageUrl, pixiStageVersion]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: pixiStageVersion re-applies the recipe to a newly created Pixi stage
  useEffect(() => {
    const stage = pixiStageRef.current;
    if (!stage) return;

    if (pixiRecipeFrameRef.current !== null) {
      window.cancelAnimationFrame(pixiRecipeFrameRef.current);
    }

    pixiRecipeFrameRef.current = window.requestAnimationFrame(() => {
      pixiRecipeFrameRef.current = null;
      pixiStageRef.current?.applyRecipe(previewRecipe);
    });

    return () => {
      if (pixiRecipeFrameRef.current !== null) {
        window.cancelAnimationFrame(pixiRecipeFrameRef.current);
        pixiRecipeFrameRef.current = null;
      }
    };
  }, [previewRecipe, pixiStageVersion]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: follows controlledRecipe only; setRecipeWithoutHistory is recreated each render but only writes refs and state
  useEffect(() => {
    if (controlledRecipe) {
      const nextRecipe = normalizeEditRecipe(controlledRecipe);
      if (recipesMatch(nextRecipe, latestRecipeRef.current)) {
        return;
      }
      setRecipeWithoutHistory(nextRecipe);
    }
  }, [controlledRecipe]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: recipe.imageCoordinates re-checks the anchor after the recipe changes (the effect reads it through latestRecipeRef); setRecipeWithoutHistory only writes refs and state
  useEffect(() => {
    if (!imageCoordinateEditing || !imageViewportReady) return;
    const current = latestRecipeRef.current;
    const coordinates = current.imageCoordinates;
    if (validImageCoordinates(coordinates) && coordinates.width === stageWidth && coordinates.height === stageHeight) {
      return;
    }
    setRecipeWithoutHistory(
      validImageCoordinates(coordinates)
        ? rescaleAnchoredRecipe(current, coordinates, stageWidth, stageHeight)
        : anchorRecipeToImage(
            withoutImageCoordinates(current),
            stageWidth,
            stageHeight,
            anchorEffectScale(current, { height: stageHeight, width: stageWidth }, imageViewportRect.width),
          ),
    );
  }, [
    imageCoordinateEditing,
    imageViewportReady,
    stageWidth,
    stageHeight,
    imageViewportRect.width,
    recipe.imageCoordinates,
  ]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: setActiveTool is recreated each render; the check only depends on the tool and the enabled tools
  useEffect(() => {
    if (enabledToolSet.has(activeTool)) return;
    setActiveTool(enabledTools[0] ?? "annotation");
  }, [activeTool, enabledTools, enabledToolSet]);

  useEffect(() => {
    if (!canShowLandmarkToggle) {
      setShowLandmarkControls(false);
    }
  }, [canShowLandmarkToggle]);

  useEffect(() => {
    const stageElement = stageRef.current;
    if (!stageElement) return;

    const updateStageViewportSize = () => {
      const rect = stageElement.getBoundingClientRect();
      setStageViewportSize({
        height: Math.max(0, rect.height),
        width: Math.max(0, rect.width),
      });
    };

    updateStageViewportSize();

    window.addEventListener("resize", updateStageViewportSize);
    if (typeof ResizeObserver === "undefined") {
      return () => {
        window.removeEventListener("resize", updateStageViewportSize);
      };
    }

    const resizeObserver = new ResizeObserver(updateStageViewportSize);
    resizeObserver.observe(stageElement);

    return () => {
      resizeObserver.disconnect();
      window.removeEventListener("resize", updateStageViewportSize);
    };
  }, []);

  useEffect(() => {
    if (!imageUrl || !showLandmarkHint || !effectiveShowLandmarks || !currentLandmarks) return;
    const timeoutId = window.setTimeout(() => {
      setShowLandmarkHint(false);
    }, 6500);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [currentLandmarks, effectiveShowLandmarks, imageUrl, showLandmarkHint]);

  useEffect(() => {
    setShowLandmarkHint(Boolean(imageUrl));
  }, [imageUrl]);

  useEffect(() => {
    if (!canShowLandmarkToggle) return;

    let cancelled = false;
    const warmup = () => {
      if (cancelled) return;
      void warmupAnimeLandmarkDetector();
    };

    if (typeof window.requestIdleCallback === "function") {
      const idleId = window.requestIdleCallback(warmup, { timeout: 1500 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
      };
    }

    const timeoutId = window.setTimeout(warmup, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [canShowLandmarkToggle]);

  useEffect(() => {
    if (!extraReferencePreviewUrl) return;

    return () => {
      URL.revokeObjectURL(extraReferencePreviewUrl);
    };
  }, [extraReferencePreviewUrl]);

  const onDraftChangeRef = useRef(onDraftChange);
  onDraftChangeRef.current = onDraftChange;
  useEffect(() => {
    onDraftChangeRef.current?.({ recipe, maskStrokes: localMaskStrokes, localEditNote });
  }, [recipe, localMaskStrokes, localEditNote]);

  useEffect(() => {
    latestRecipeRef.current = recipe;
    if (shouldNotifyRecipeRef.current) {
      shouldNotifyRecipeRef.current = false;
      onRecipeChange?.(recipe);
    }
  }, [onRecipeChange, recipe]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: resets the editor when imageUrl changes; initialLandmarks is synced by the next effect, and the helpers only write refs and state
  useEffect(() => {
    landmarkDetectionRunRef.current += 1;
    setDetectedImageSize(null);
    setImageLoadVersion(0);
    setLandmarkDebugInfo(null);
    setSecondaryLandmarks([]);
    setPendingScaleStroke(null);
    setLiquifyBrushPreview(null);
    setScaleBrushPoint(null);
    setLocalMaskBrushPreview(null);
    // A restored draft applies to the first image only.
    setLocalMaskStrokes(restoredMaskStrokesRef.current ?? []);
    restoredMaskStrokesRef.current = null;
    setIsScaleBrushDragging(false);
    setLiquifyScaleAmount(defaultLiquifyScaleAmount);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    latestZoomRef.current = 1;
    latestPanRef.current = { x: 0, y: 0 };
    activeScaleEditIndexRef.current = null;
    currentScaleDragAmountRef.current = defaultLiquifyScaleAmount;
    clearRecipeHistory();
    setRecipeWithoutHistory({
      ...latestRecipeRef.current,
      landmarks: initialLandmarks ?? undefined,
    });
    landmarkFallbackRef.current = false;
  }, [imageUrl]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: setRecipeWithoutHistory is recreated each render but only writes refs and state
  useEffect(() => {
    if (!imageUrl || !initialLandmarks) return;
    if (JSON.stringify(latestRecipeRef.current.landmarks ?? null) === JSON.stringify(initialLandmarks)) return;
    setRecipeWithoutHistory(
      {
        ...latestRecipeRef.current,
        landmarks: initialLandmarks,
      },
      { notify: true },
    );
    landmarkFallbackRef.current = false;
  }, [imageUrl, initialLandmarks]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: detection runs per image and landmark source; the helpers are recreated each render but only write refs and state
  useEffect(() => {
    if (!imageUrl || !canShowLandmarkToggle || initialLandmarks || imageLoadVersion === 0) return;
    if (latestRecipeRef.current.landmarks && !landmarkFallbackRef.current) return;

    const image = baseImageRef.current;
    if (!image?.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return;

    const runId = ++landmarkDetectionRunRef.current;
    let cancelled = false;
    setIsDetectingLandmarks(true);

    void detectAnimeLandmarks(image)
      .then((detection) => {
        if (cancelled || runId !== landmarkDetectionRunRef.current) return;
        if (!detection) {
          ensureFallbackLandmarks({ notify: true });
          return;
        }
        if (latestRecipeRef.current.landmarks && !landmarkFallbackRef.current) return;

        setSecondaryLandmarks(detection.details);
        setLandmarkDebugInfo(detection.debug);
        landmarkFallbackRef.current = false;
        setRecipeWithoutHistory(
          {
            ...latestRecipeRef.current,
            landmarks: detection.controls,
          },
          { notify: true },
        );
      })
      .catch((error: unknown) => {
        if (!cancelled && runId === landmarkDetectionRunRef.current) {
          setLandmarkDebugInfo(null);
          setSecondaryLandmarks([]);
          ensureFallbackLandmarks({ notify: true });
        }
        console.warn("Anime landmark detection failed", error);
      })
      .finally(() => {
        if (!cancelled && runId === landmarkDetectionRunRef.current) {
          setIsDetectingLandmarks(false);
        }
      });

    return () => {
      cancelled = true;
      if (runId === landmarkDetectionRunRef.current) {
        setIsDetectingLandmarks(false);
      }
    };
  }, [canShowLandmarkToggle, imageLoadVersion, imageUrl, initialLandmarks]);

  function syncLiquifyHistoryAvailability() {
    setLiquifyHistoryAvailability({
      canRedo: redoStackRef.current.length > 0,
      canUndo: undoStackRef.current.length > 0,
    });
  }

  function syncAnnotationHistoryAvailability() {
    setAnnotationHistoryAvailability({
      canRedo: annotationRedoStackRef.current.length > 0,
      canUndo: annotationUndoStackRef.current.length > 0,
    });
  }

  function clearRecipeHistory() {
    undoStackRef.current = [];
    redoStackRef.current = [];
    activeHistoryKeyRef.current = null;
    annotationUndoStackRef.current = [];
    annotationRedoStackRef.current = [];
    activeAnnotationHistoryKeyRef.current = null;
    syncLiquifyHistoryAvailability();
    syncAnnotationHistoryAvailability();
  }

  function setRecipeWithoutHistory(nextRecipe: EditRecipe, options: { notify?: boolean | undefined } = {}) {
    latestRecipeRef.current = nextRecipe;
    shouldNotifyRecipeRef.current = Boolean(options.notify);
    setRecipe(nextRecipe);
  }

  function recordLiquifyHistory(previousLiquify: LiquifyStroke[], nextLiquify: LiquifyStroke[], historyKey?: string) {
    if (JSON.stringify(previousLiquify) === JSON.stringify(nextLiquify)) return;

    const previousEntries = undoStackRef.current;
    const lastEntry = previousEntries[previousEntries.length - 1];
    if (historyKey && activeHistoryKeyRef.current === historyKey && lastEntry) {
      undoStackRef.current = [...previousEntries.slice(0, -1), { ...lastEntry, after: nextLiquify }];
      redoStackRef.current = [];
      syncLiquifyHistoryAvailability();
      return;
    }

    undoStackRef.current = [
      ...undoStackRef.current,
      { after: nextLiquify, before: previousLiquify, key: historyKey },
    ].slice(-100);
    redoStackRef.current = [];
    activeHistoryKeyRef.current = historyKey ?? null;
    syncLiquifyHistoryAvailability();
  }

  function recordAnnotationHistory(
    previousAnnotations: AnnotationMark[],
    nextAnnotations: AnnotationMark[],
    historyKey?: string,
  ) {
    if (JSON.stringify(previousAnnotations) === JSON.stringify(nextAnnotations)) return;

    const before = previousAnnotations.map((annotation) => ({ ...annotation }));
    const after = nextAnnotations.map((annotation) => ({ ...annotation }));

    const previousEntries = annotationUndoStackRef.current;
    const lastEntry = previousEntries[previousEntries.length - 1];
    if (historyKey && activeAnnotationHistoryKeyRef.current === historyKey && lastEntry) {
      annotationUndoStackRef.current = [...previousEntries.slice(0, -1), { ...lastEntry, after }];
      annotationRedoStackRef.current = [];
      syncAnnotationHistoryAvailability();
      return;
    }

    annotationUndoStackRef.current = [...annotationUndoStackRef.current, { after, before, key: historyKey }].slice(
      -100,
    );
    annotationRedoStackRef.current = [];
    activeAnnotationHistoryKeyRef.current = historyKey ?? null;
    syncAnnotationHistoryAvailability();
  }

  function updateRecipe(
    updater: (currentRecipe: EditRecipe) => EditRecipe,
    options: { history?: "annotation" | "liquify"; historyKey?: string | undefined } = {},
  ) {
    const currentRecipe = latestRecipeRef.current;
    const nextRecipe = normalizeEditRecipe(updater(currentRecipe));
    if (recipesMatch(nextRecipe, currentRecipe)) return;

    if (options.history === "liquify") {
      recordLiquifyHistory(currentRecipe.liquify, nextRecipe.liquify, options.historyKey);
      activeAnnotationHistoryKeyRef.current = null;
    } else if (options.history === "annotation") {
      recordAnnotationHistory(currentRecipe.annotations, nextRecipe.annotations, options.historyKey);
      activeHistoryKeyRef.current = null;
    } else {
      activeHistoryKeyRef.current = null;
      activeAnnotationHistoryKeyRef.current = null;
    }
    setRecipeWithoutHistory(nextRecipe, { notify: true });
  }

  function ensureFallbackLandmarks(options: { notify?: boolean | undefined } = {}) {
    if (latestRecipeRef.current.landmarks && !landmarkFallbackRef.current) {
      setShowLandmarkControls(true);
      return;
    }

    const image = baseImageRef.current;
    landmarkFallbackRef.current = true;
    setShowLandmarkControls(true);
    setRecipeWithoutHistory(
      {
        ...latestRecipeRef.current,
        landmarks: createPlaceholderLandmarks(image?.naturalWidth ?? 1, image?.naturalHeight ?? 1),
      },
      { notify: options.notify },
    );
  }

  function clearTransientEditState() {
    liquifyDrawingRef.current = false;
    lastLiquifyStrokePointRef.current = null;
    activeScaleEditIndexRef.current = null;
    activeLiquifyHistoryKeyRef.current = null;
    liquifyGestureStartRef.current = null;
    setPendingScaleStroke(null);
    setLiquifyBrushPreview(null);
    setIsScaleBrushDragging(false);
    currentScaleDragAmountRef.current = defaultLiquifyScaleAmount;
  }

  function handleUndo() {
    const historyEntry = undoStackRef.current.at(-1);
    if (!historyEntry) return;

    undoStackRef.current = undoStackRef.current.slice(0, -1);
    redoStackRef.current = [...redoStackRef.current, historyEntry].slice(-100);
    activeHistoryKeyRef.current = null;
    clearTransientEditState();
    setRecipeWithoutHistory({ ...latestRecipeRef.current, liquify: historyEntry.before }, { notify: true });
    syncLiquifyHistoryAvailability();
  }

  function handleRedo() {
    const historyEntry = redoStackRef.current.at(-1);
    if (!historyEntry) return;

    redoStackRef.current = redoStackRef.current.slice(0, -1);
    undoStackRef.current = [...undoStackRef.current, historyEntry].slice(-100);
    activeHistoryKeyRef.current = null;
    clearTransientEditState();
    setRecipeWithoutHistory({ ...latestRecipeRef.current, liquify: historyEntry.after }, { notify: true });
    syncLiquifyHistoryAvailability();
  }

  function handleAnnotationUndo() {
    const historyEntry = annotationUndoStackRef.current.at(-1);
    if (!historyEntry) return;

    annotationUndoStackRef.current = annotationUndoStackRef.current.slice(0, -1);
    annotationRedoStackRef.current = [...annotationRedoStackRef.current, historyEntry].slice(-100);
    activeAnnotationHistoryKeyRef.current = null;
    setSelectedAnnotationId((currentId) =>
      currentId && historyEntry.before.some((annotation) => annotation.id === currentId) ? currentId : null,
    );
    setRecipeWithoutHistory({ ...latestRecipeRef.current, annotations: historyEntry.before }, { notify: true });
    syncAnnotationHistoryAvailability();
  }

  function handleAnnotationRedo() {
    const historyEntry = annotationRedoStackRef.current.at(-1);
    if (!historyEntry) return;

    annotationRedoStackRef.current = annotationRedoStackRef.current.slice(0, -1);
    annotationUndoStackRef.current = [...annotationUndoStackRef.current, historyEntry].slice(-100);
    activeAnnotationHistoryKeyRef.current = null;
    setSelectedAnnotationId((currentId) =>
      currentId && historyEntry.after.some((annotation) => annotation.id === currentId) ? currentId : null,
    );
    setRecipeWithoutHistory({ ...latestRecipeRef.current, annotations: historyEntry.after }, { notify: true });
    syncAnnotationHistoryAvailability();
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the shortcut is registered per tool; the undo and redo handlers read the history through refs
  useEffect(() => {
    if (activeTool !== "annotation") return;

    function handleAnnotationShortcut(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const tagName = target?.tagName.toLowerCase();
      if (target?.isContentEditable || tagName === "input" || tagName === "textarea" || tagName === "select") {
        return;
      }

      const key = event.key.toLowerCase();
      const isUndo = (event.ctrlKey || event.metaKey) && key === "z" && !event.shiftKey;
      const isRedo = (event.ctrlKey || event.metaKey) && (key === "y" || (key === "z" && event.shiftKey));
      if (!isUndo && !isRedo) return;

      event.preventDefault();
      if (isUndo) {
        handleAnnotationUndo();
      } else {
        handleAnnotationRedo();
      }
    }

    window.addEventListener("keydown", handleAnnotationShortcut);
    return () => window.removeEventListener("keydown", handleAnnotationShortcut);
  }, [activeTool]);

  function getStagePoint(event: PointerEvent<HTMLElement>) {
    const viewportRect = imageViewportRef.current?.getBoundingClientRect();
    const rect =
      viewportRect && viewportRect.width > 0 && viewportRect.height > 0
        ? viewportRect
        : stageRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return { x: 0.5, y: 0.5 };
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  function getStageMenuPosition(clientX: number, clientY: number) {
    const rect = stageRef.current?.getBoundingClientRect();
    if (!rect) return { x: 12, y: 12 };

    return {
      x: Math.min(Math.max(clientX - rect.left, 12), Math.max(12, rect.width - 188)),
      y: Math.min(Math.max(clientY - rect.top, 12), Math.max(12, rect.height - 96)),
    };
  }

  function getTrackedTouchPoints() {
    return [...activeStagePointersRef.current.values()].filter((point) => point.pointerType === "touch");
  }

  function getViewportGestureMetrics(points: StagePointerPoint[]) {
    const [first, second] = points;
    if (!first || !second) return null;
    return {
      center: {
        x: (first.clientX + second.clientX) / 2,
        y: (first.clientY + second.clientY) / 2,
      },
      distance: Math.max(1, Math.hypot(second.clientX - first.clientX, second.clientY - first.clientY)),
    };
  }

  function setViewportTransform(nextZoom: number, nextPan: { x: number; y: number }) {
    const clampedZoom = clampEditorZoom(nextZoom);
    latestZoomRef.current = clampedZoom;
    latestPanRef.current = nextPan;
    setZoom(clampedZoom);
    setPan(nextPan);
  }

  function clearPendingTouchAction() {
    const pendingTouchAction = pendingTouchActionRef.current;
    if (!pendingTouchAction) return;
    window.clearTimeout(pendingTouchAction.longPressTimer);
    pendingTouchActionRef.current = null;
  }

  function clearActivePointerEditState() {
    annotationDragRef.current = null;
    annotationCreateRef.current = null;
    annotationResizeRef.current = null;
    activeAnnotationHistoryKeyRef.current = null;
    landmarkDragRef.current = null;
    localMaskActiveStrokeIdRef.current = null;
    panDragRef.current = null;
    clearTransientEditState();
  }

  function openSaveMenuAt(clientX: number, clientY: number) {
    clearActivePointerEditState();
    setSaveMenuPosition(getStageMenuPosition(clientX, clientY));
  }

  function beginViewportGesture() {
    const metrics = getViewportGestureMetrics(getTrackedTouchPoints());
    if (!metrics) return false;
    clearPendingTouchAction();
    clearActivePointerEditState();
    setSaveMenuPosition(null);
    viewportGestureRef.current = {
      startCenter: metrics.center,
      startDistance: metrics.distance,
      startPan: latestPanRef.current,
      startZoom: latestZoomRef.current,
    };
    return true;
  }

  function updateViewportGesture() {
    const gesture = viewportGestureRef.current;
    const metrics = getViewportGestureMetrics(getTrackedTouchPoints());
    const stageRect = stageRef.current?.getBoundingClientRect();
    if (!gesture || !metrics || !stageRect) return false;

    const nextZoom = clampEditorZoom(gesture.startZoom * (metrics.distance / gesture.startDistance));
    const zoomRatio = nextZoom / gesture.startZoom;
    const stageCenter = {
      x: stageRect.left + stageRect.width / 2,
      y: stageRect.top + stageRect.height / 2,
    };
    const nextPan = {
      x: metrics.center.x - stageCenter.x - zoomRatio * (gesture.startCenter.x - stageCenter.x - gesture.startPan.x),
      y: metrics.center.y - stageCenter.y - zoomRatio * (gesture.startCenter.y - stageCenter.y - gesture.startPan.y),
    };
    setViewportTransform(nextZoom, nextPan);
    return true;
  }

  function trackStagePointer(event: PointerEvent<HTMLElement>) {
    activeStagePointersRef.current.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
      pointerType: event.pointerType,
    });
  }

  function updateTrackedStagePointer(event: PointerEvent<HTMLElement>) {
    const currentPointer = activeStagePointersRef.current.get(event.pointerId);
    if (!currentPointer) return;
    activeStagePointersRef.current.set(event.pointerId, {
      ...currentPointer,
      clientX: event.clientX,
      clientY: event.clientY,
    });
  }

  function untrackStagePointer(pointerId: number) {
    activeStagePointersRef.current.delete(pointerId);
    if (getTrackedTouchPoints().length < 2) {
      viewportGestureRef.current = null;
    }
  }

  function hasTouchMoved(pendingTouchAction: PendingTouchAction, event: PointerEvent<HTMLElement>) {
    return (
      Math.hypot(event.clientX - pendingTouchAction.clientX, event.clientY - pendingTouchAction.clientY) >
      touchMoveTolerance
    );
  }

  function clampAnnotationPoint(point: { x: number; y: number }) {
    return {
      x: Math.min(1, Math.max(0, Number(point.x.toFixed(4)))),
      y: Math.min(1, Math.max(0, Number(point.y.toFixed(4)))),
    };
  }

  function beginLocalMaskStroke(point: { x: number; y: number }) {
    const strokeId = `local-mask-${Date.now()}-${localMaskStrokes.length}`;
    localMaskActiveStrokeIdRef.current = strokeId;
    setLocalMaskBrushPreview({ radius: localMaskRadius, x: point.x, y: point.y });
    setLocalMaskStrokes((current) => [
      ...current,
      {
        id: strokeId,
        mode: localMaskMode,
        points: [clampAnnotationPoint(point)],
        radius: localMaskRadius,
      },
    ]);
  }

  function appendLocalMaskPoint(point: { x: number; y: number }) {
    const strokeId = localMaskActiveStrokeIdRef.current;
    setLocalMaskBrushPreview({ radius: localMaskRadius, x: point.x, y: point.y });
    if (!strokeId) return;
    const nextPoint = clampAnnotationPoint(point);
    setLocalMaskStrokes((current) =>
      current.map((stroke) =>
        stroke.id === strokeId
          ? {
              ...stroke,
              points: [...stroke.points, nextPoint],
            }
          : stroke,
      ),
    );
  }

  function buildRectFromDrag(start: { x: number; y: number }, end: { x: number; y: number }) {
    const startPoint = clampAnnotationPoint(start);
    const endPoint = clampAnnotationPoint(end);
    return {
      endX: endPoint.x,
      endY: endPoint.y,
      height: Math.max(0.01, Math.abs(endPoint.y - startPoint.y)),
      width: Math.max(0.01, Math.abs(endPoint.x - startPoint.x)),
      x: Math.min(startPoint.x, endPoint.x),
      y: Math.min(startPoint.y, endPoint.y),
    };
  }

  function resizeAnnotationFromHandle(
    annotation: AnnotationMark,
    handle: AnnotationResizeHandle,
    point: { x: number; y: number },
  ): Partial<AnnotationMark> {
    const nextPoint = clampAnnotationPoint(point);
    if (handle === "end") {
      return { endX: nextPoint.x, endY: nextPoint.y };
    }

    const left = Math.min(annotation.x, annotation.endX);
    const right = Math.max(annotation.x, annotation.endX);
    const top = Math.min(annotation.y, annotation.endY);
    const bottom = Math.max(annotation.y, annotation.endY);
    const fixedX = handle.includes("w") ? right : left;
    const fixedY = handle.includes("n") ? bottom : top;
    return buildRectFromDrag({ x: fixedX, y: fixedY }, nextPoint);
  }

  function startStageToolAction(point: { x: number; y: number }, pointerId?: number) {
    lastStagePointRef.current = point;

    if (activeTool === "local-generate") {
      beginLocalMaskStroke(point);
      return;
    }

    if (activeTool === "annotation") {
      if (annotationToolMode === "arrow" || annotationToolMode === "rect") {
        const annotationId = `annotation-${latestRecipeRef.current.annotations.length + 1}`;
        if (pointerId !== undefined) {
          annotationCreateRef.current = {
            annotationId,
            kind: annotationToolMode,
            pointerId,
            start: point,
          };
        }
        updateRecipe(
          (currentRecipe) =>
            addAnnotationMark(currentRecipe, {
              color: annotationColor,
              endX: point.x,
              endY: point.y,
              height: 0.01,
              kind: annotationToolMode,
              strokeWidth: 4,
              width: 0.01,
              x: point.x,
              y: point.y,
            }),
          { history: "annotation", historyKey: `annotation-create:${annotationId}` },
        );
        setSelectedAnnotationId(annotationId);
        return;
      }
      const kind = annotationToolMode === "pin" ? "callout" : annotationToolMode;
      const annotationId = `annotation-${latestRecipeRef.current.annotations.length + 1}`;
      updateRecipe(
        (currentRecipe) =>
          addAnnotationMark(currentRecipe, {
            color: annotationColor,
            fontSize: annotationFontSize,
            kind,
            text: kind === "text" ? "文字" : "",
            x: point.x,
            y: point.y,
          }),
        { history: "annotation", historyKey: `annotation-add:${annotationId}` },
      );
      setSelectedAnnotationId(annotationId);
      return;
    }

    if (activeTool !== "liquify") return;

    if (liquifyToolMode === "scale") {
      liquifyOperationIdRef.current += 1;
      setScaleBrushPoint(point);
      setIsScaleBrushDragging(true);
      setLiquifyScaleAmount(defaultLiquifyScaleAmount);
      return;
    }

    liquifyDrawingRef.current = true;
    activeLiquifyHistoryKeyRef.current = `warp:${++liquifyOperationIdRef.current}`;
    lastLiquifyStrokePointRef.current = point;
    setLiquifyBrushPreview({ active: true, mode: "warp", radius: brushRadius, x: point.x, y: point.y });
  }

  function handleToolChange(tool: EditorTool) {
    setActiveTool(tool);
    setSelectedAnnotationId(null);
    setSelectedLandmarkKey(null);
    setTemporarilyHideLandmarks(false);
    if (landmarkTools.has(tool)) {
      ensureFallbackLandmarks({ notify: true });
    }
    if (tool !== "liquify") {
      clearTransientEditState();
    }
  }

  function resetAllAdjustments() {
    clearRecipeHistory();
    setRecipeWithoutHistory(
      {
        ...createEmptyRecipe(),
        annotations: latestRecipeRef.current.annotations,
        ...(latestRecipeRef.current.imageCoordinates
          ? { imageCoordinates: latestRecipeRef.current.imageCoordinates }
          : {}),
        landmarks: latestRecipeRef.current.landmarks,
      },
      { notify: true },
    );
  }

  function handleZoomChange(value: number) {
    setViewportTransform(value, latestPanRef.current);
  }

  function handleBaseImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    const image = event.currentTarget;
    const loadedUrl = image.currentSrc || image.src;
    const expectedUrl = latestImageUrlRef.current;

    if (expectedUrl && loadedUrl) {
      try {
        const loadedHref = new URL(loadedUrl, window.location.href).href;
        const expectedHref = new URL(expectedUrl, window.location.href).href;
        if (loadedHref !== expectedHref) return;
      } catch {
        if (loadedUrl !== expectedUrl) return;
      }
    }

    const nextWidth = image.naturalWidth || image.width || stageWidth;
    const nextHeight = image.naturalHeight || image.height || stageHeight;
    setDetectedImageSize({ height: nextHeight, width: nextWidth });
    setImageLoadVersion((current) => current + 1);
  }

  function clearExtraReference() {
    if (extraReferencePreviewUrl) URL.revokeObjectURL(extraReferencePreviewUrl);
    setExtraReferenceFile(null);
    setExtraReferencePreviewUrl(null);
    setExtraReferenceDescription("");
    if (extraReferenceInputRef.current) extraReferenceInputRef.current.value = "";
  }

  function handleExtraReferenceSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    if (extraReferencePreviewUrl) URL.revokeObjectURL(extraReferencePreviewUrl);
    setExtraReferenceFile(file);
    setExtraReferencePreviewUrl(URL.createObjectURL(file));
  }

  function handleLocalReferenceSelected(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    if (!file) return;
    setLocalUploadedReferenceFile(file);
  }

  function toggleLocalReferenceKey(referenceKey: string) {
    setLocalUploadedReferenceFile(null);
    setLocalUploadedReferenceDescription("");
    if (localReferenceInputRef.current) {
      localReferenceInputRef.current.value = "";
    }
    setSelectedLocalReferenceKeys((current) => (current.includes(referenceKey) ? [] : [referenceKey]));
  }

  async function exportEditedBlob(includeAnnotations: boolean, annotations = latestRecipeRef.current.annotations) {
    // Only trust the Pixi canvas once it has actually rendered the image; otherwise export the original pixels.
    const pixiBlob = pixiVisualReady ? await pixiStageRef.current?.exportImage() : undefined;
    if (pixiBlob) {
      if (!includeAnnotations) return pixiBlob;
      const image = await loadBlobImage(pixiBlob);
      const outputCanvas = document.createElement("canvas");
      outputCanvas.width = image.naturalWidth || image.width || stageWidth;
      outputCanvas.height = image.naturalHeight || image.height || stageHeight;
      const context = outputCanvas.getContext("2d");
      if (!context) throw new Error("Unable to export editor image");
      context.drawImage(image, 0, 0, outputCanvas.width, outputCanvas.height);
      drawAnnotationsToCanvas(context, annotations, outputCanvas.width, outputCanvas.height);
      return canvasToPngBlob(outputCanvas);
    }

    const image = baseImageRef.current;
    if (!image) throw new Error("No editor image is loaded");
    const outputCanvas = document.createElement("canvas");
    outputCanvas.width = image.naturalWidth || stageWidth;
    outputCanvas.height = image.naturalHeight || stageHeight;
    const context = outputCanvas.getContext("2d");
    if (!context) throw new Error("Unable to export editor image");
    context.drawImage(image, 0, 0, outputCanvas.width, outputCanvas.height);
    if (includeAnnotations) {
      drawAnnotationsToCanvas(context, annotations, outputCanvas.width, outputCanvas.height);
    }
    return canvasToPngBlob(outputCanvas);
  }

  async function handleSave() {
    const compactRecipe = compactRecipeAnnotations(latestRecipeRef.current);
    const imageBlob = await exportEditedBlob(false);
    const fileName = `maskette-edit-${Date.now()}.png`;
    if (downloadOnSave) downloadBlob(imageBlob, fileName);
    await onSave?.({
      annotationPrompt: buildAnnotationPrompt(compactRecipe.annotations),
      fileName,
      imageBlob,
      recipe: compactRecipe,
    });
  }

  async function handleRegenerate() {
    if (!onRegenerate) return;
    const compactRecipe = compactRecipeAnnotations(latestRecipeRef.current);
    const editedImageBlob = await exportEditedBlob(false);
    const annotatedImageBlob =
      compactRecipe.annotations.length > 0 ? await exportEditedBlob(true, compactRecipe.annotations) : undefined;
    const promptNote = extraReferenceDescription.trim();
    await onRegenerate({
      annotationPrompt: buildAnnotationPrompt(compactRecipe.annotations),
      annotatedImageBlob,
      editedImageBlob,
      promptNote: promptNote || undefined,
      extraReference: extraReferenceFile
        ? { description: extraReferenceDescription.trim(), file: extraReferenceFile }
        : undefined,
      recipe: compactRecipe,
    });
  }

  async function handleSecondaryRegenerate() {
    if (!onSecondaryRegenerate) return;
    const compactRecipe = compactRecipeAnnotations(latestRecipeRef.current);
    const editedImageBlob = await exportEditedBlob(false);
    const annotatedImageBlob =
      compactRecipe.annotations.length > 0 ? await exportEditedBlob(true, compactRecipe.annotations) : undefined;
    const promptNote = extraReferenceDescription.trim();
    await onSecondaryRegenerate({
      annotationPrompt: buildAnnotationPrompt(compactRecipe.annotations),
      annotatedImageBlob,
      editedImageBlob,
      promptNote: promptNote || undefined,
      extraReference: extraReferenceFile
        ? { description: extraReferenceDescription.trim(), file: extraReferenceFile }
        : undefined,
      recipe: compactRecipe,
    });
  }

  async function handleLocalGenerate() {
    if (!onLocalGenerate || !hasLocalMaskPaint(localMaskStrokes, { height: stageHeight, width: stageWidth })) return;
    setLocalGenerateError(null);
    try {
      const compactRecipe = compactRecipeAnnotations(latestRecipeRef.current);
      const baseImageBlob = await exportEditedBlob(false);
      const baseImage = await loadBlobImage(baseImageBlob);
      const maskImageBlob = await exportLocalMaskBlob(
        localMaskStrokes,
        baseImage.naturalWidth || baseImage.width || stageWidth,
        baseImage.naturalHeight || baseImage.height || stageHeight,
      );
      await onLocalGenerate({
        baseImageBlob,
        editNote: localEditNote.trim(),
        lockOutside: localLockOutside,
        maskImageBlob,
        recipe: compactRecipe,
        selectedReferenceKeys: selectedLocalReferenceKeys,
        uploadedReferences: localUploadedReferenceFile
          ? [{ description: localEditNote.trim(), file: localUploadedReferenceFile }]
          : [],
      });
    } catch (error) {
      setLocalGenerateError(error instanceof Error ? error.message : "局部生成提交失败。");
    }
  }

  useImperativeHandle(
    ref,
    () => ({
      regenerate: handleRegenerate,
      secondaryRegenerate: handleSecondaryRegenerate,
      save: handleSave,
      isDirty: () => recipeHasEdits(latestRecipeRef.current),
    }),
    // No dependency list: the handlers are recreated each render, so the handle is too.
  );

  useEffect(() => {
    onStatusChange?.({
      detectingLandmarks: isDetectingLandmarks,
      landmarksReady: Boolean(recipe.landmarks && !arePlaceholderLandmarks(recipe.landmarks)),
      zoomPercent,
      dirty: recipeHasEdits(recipe),
    });
  }, [onStatusChange, isDetectingLandmarks, recipe, zoomPercent]);

  function beginParameterInteraction(key?: EyeControlKey) {
    if (key !== "eyeRegionScale") {
      setTemporarilyHideLandmarks(true);
    }
  }

  function endParameterInteraction() {
    setTemporarilyHideLandmarks(false);
  }

  function handleFaceControlChange(key: keyof EditRecipe["face"], value: number) {
    updateRecipe((currentRecipe) => updateFaceControl(currentRecipe, key, value));
  }

  function handleFaceControlReset(key: keyof EditRecipe["face"]) {
    updateRecipe((currentRecipe) => updateFaceControl(currentRecipe, key, createEmptyRecipe().face[key]));
  }

  function handleEyeControlChange(key: EyeControlKey, value: number) {
    updateRecipe((currentRecipe) => updateEyeControl(currentRecipe, key, value));
  }

  function handleEyeControlReset(key: EyeControlKey) {
    updateRecipe((currentRecipe) => updateEyeControl(currentRecipe, key, defaultEyeControlValues[key]));
  }

  function handleBrowControlChange(key: BrowControlKey, value: number) {
    updateRecipe((currentRecipe) => updateBrowControl(currentRecipe, key, value));
  }

  function handleBrowControlReset(key: BrowControlKey) {
    updateRecipe((currentRecipe) => updateBrowControl(currentRecipe, key, 0));
  }

  function handleMouthControlChange(key: MouthControlKey, value: number) {
    updateRecipe((currentRecipe) => updateMouthControl(currentRecipe, key, value));
  }

  function handleMouthControlReset(key: MouthControlKey) {
    updateRecipe((currentRecipe) => updateMouthControl(currentRecipe, key, createEmptyRecipe().mouth[key]));
  }

  function handleLiquifyBrushRadiusChange(value: number) {
    setBrushRadius(value);
  }

  function handleLiquifyBrushRadiusReset() {
    setBrushRadius(defaultBrushRadius);
  }

  function handleLiquifyWarpStrengthChange(value: number) {
    setLiquifyWarpStrength(value);
  }

  function handleLiquifyWarpStrengthReset() {
    setLiquifyWarpStrength(defaultLiquifyWarpStrength);
  }

  function handleLiquifySymmetryAxisChange(value: number) {
    setManualLiquifySymmetryAxis(clampLiquifySymmetryAxis(value));
  }

  function handleLiquifySymmetryAxisReset() {
    setManualLiquifySymmetryAxis(null);
  }

  function handleLiquifyScaleAmountChange(value: number) {
    setLiquifyScaleAmount(value);
    const point = scaleBrushPoint ?? lastStagePointRef.current;
    if (!point || value === 0) return;
    updateRecipe(
      (currentRecipe) =>
        updateLiquifyScaleBrush(currentRecipe, {
          radius: brushRadius,
          scale: value / 10,
          x: point.x,
          y: point.y,
        }),
      {
        history: "liquify",
        historyKey: `scale:${liquifyOperationIdRef.current}`,
      },
    );
  }

  function handleLiquifyScaleAmountReset() {
    setLiquifyScaleAmount(defaultLiquifyScaleAmount);
    currentScaleDragAmountRef.current = defaultLiquifyScaleAmount;
  }

  function handleStagePointerDown(event: PointerEvent<HTMLElement>) {
    if (!imageUrl) return;
    setShowLandmarkHint(false);
    const point = getStagePoint(event);
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setSaveMenuPosition(null);

    if (event.button === 2 && event.pointerType === "mouse") {
      event.preventDefault();
      clearPendingTouchAction();
      clearActivePointerEditState();
      panDragRef.current = {
        moved: false,
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startPanX: latestPanRef.current.x,
        startPanY: latestPanRef.current.y,
      };
      return;
    }

    trackStagePointer(event);

    if (event.pointerType === "touch") {
      if (getTrackedTouchPoints().length >= 2) {
        beginViewportGesture();
        return;
      }

      clearPendingTouchAction();
      const pendingTouchAction: PendingTouchAction = {
        clientX: event.clientX,
        clientY: event.clientY,
        longPressTimer: 0,
        menuOpened: false,
        moved: false,
        point,
        pointerId: event.pointerId,
        startedEdit: false,
      };
      pendingTouchAction.longPressTimer = window.setTimeout(() => {
        const currentPendingTouchAction = pendingTouchActionRef.current;
        if (!currentPendingTouchAction || currentPendingTouchAction.pointerId !== event.pointerId) return;
        currentPendingTouchAction.menuOpened = true;
        openSaveMenuAt(currentPendingTouchAction.clientX, currentPendingTouchAction.clientY);
      }, touchLongPressMs);
      pendingTouchActionRef.current = pendingTouchAction;
      return;
    }

    startStageToolAction(point, event.pointerId);
  }

  function handleStagePointerMove(event: PointerEvent<HTMLElement>) {
    updateTrackedStagePointer(event);

    const panDrag = panDragRef.current;
    if (panDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      const deltaX = event.clientX - panDrag.startClientX;
      const deltaY = event.clientY - panDrag.startClientY;
      if (Math.hypot(deltaX, deltaY) > 3) {
        panDrag.moved = true;
      }
      setViewportTransform(latestZoomRef.current, {
        x: panDrag.startPanX + deltaX,
        y: panDrag.startPanY + deltaY,
      });
      return;
    }

    if (viewportGestureRef.current) {
      event.preventDefault();
      updateViewportGesture();
      return;
    }

    const point = getStagePoint(event);
    lastStagePointRef.current = point;

    const pendingTouchAction = pendingTouchActionRef.current;
    if (pendingTouchAction?.pointerId === event.pointerId) {
      if (hasTouchMoved(pendingTouchAction, event)) {
        window.clearTimeout(pendingTouchAction.longPressTimer);
        pendingTouchAction.moved = true;
      }
      if (pendingTouchAction.menuOpened) {
        return;
      }
      if (
        pendingTouchAction.moved &&
        (activeTool === "liquify" || activeTool === "local-generate") &&
        !pendingTouchAction.startedEdit
      ) {
        pendingTouchAction.startedEdit = true;
        startStageToolAction(pendingTouchAction.point, pendingTouchAction.pointerId);
      }
      if (!pendingTouchAction.startedEdit) {
        return;
      }
    }

    if (activeTool === "local-generate") {
      appendLocalMaskPoint(point);
      return;
    }

    const landmarkDrag = landmarkDragRef.current;
    if (landmarkDrag) {
      updateRecipe((currentRecipe) => updateManualLandmark(currentRecipe, landmarkDrag.key, point));
      return;
    }

    if (annotationCreateRef.current?.pointerId === event.pointerId) {
      const create = annotationCreateRef.current;
      const patch = create.kind === "arrow" ? { endX: point.x, endY: point.y } : buildRectFromDrag(create.start, point);
      updateRecipe((currentRecipe) => updateAnnotationMark(currentRecipe, create.annotationId, patch), {
        history: "annotation",
        historyKey: `annotation-create:${create.annotationId}`,
      });
      return;
    }

    if (annotationResizeRef.current?.pointerId === event.pointerId) {
      const resize = annotationResizeRef.current;
      const patch = resizeAnnotationFromHandle(resize.original, resize.handle, point);
      updateRecipe((currentRecipe) => updateAnnotationMark(currentRecipe, resize.annotationId, patch), {
        history: "annotation",
        historyKey: `annotation-resize:${resize.annotationId}`,
      });
      return;
    }

    if (annotationDragRef.current) {
      const drag = annotationDragRef.current;
      updateRecipe(
        (currentRecipe) =>
          moveAnnotationMark(currentRecipe, drag.annotationId, {
            x: point.x - drag.offsetX,
            y: point.y - drag.offsetY,
          }),
        { history: "annotation", historyKey: `annotation-move:${drag.annotationId}` },
      );
      return;
    }

    if (activeTool !== "liquify") return;

    if (liquifyToolMode === "scale" && isScaleBrushDragging) {
      setScaleBrushPoint(point);
      return;
    }

    if (liquifyDrawingRef.current && lastLiquifyStrokePointRef.current) {
      const from = lastLiquifyStrokePointRef.current;
      const stroke = createLiquifyWarpStrokeFromDrag({
        from,
        radius: brushRadius,
        strength: liquifyWarpStrength,
        to: point,
      });
      if (stroke.strength > 0) {
        updateRecipe(
          (currentRecipe) =>
            liquifySymmetryEnabled
              ? updateLiquifyBrushPair(currentRecipe, stroke, liquifySymmetryAxis)
              : updateLiquifyBrush(currentRecipe, stroke),
          {
            history: "liquify",
            historyKey: activeLiquifyHistoryKeyRef.current ?? undefined,
          },
        );
      }
      lastLiquifyStrokePointRef.current = point;
      setLiquifyBrushPreview({ active: true, mode: "warp", radius: brushRadius, x: point.x, y: point.y });
      return;
    }

    setLiquifyBrushPreview({ active: false, mode: liquifyToolMode, radius: brushRadius, x: point.x, y: point.y });
  }

  function handleStagePointerUp(event: PointerEvent<HTMLElement>) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    const panDrag = panDragRef.current;
    if (panDrag?.pointerId === event.pointerId) {
      event.preventDefault();
      suppressNextContextMenuRef.current = panDrag.moved;
      panDragRef.current = null;
      return;
    }

    const hadViewportGesture = Boolean(viewportGestureRef.current);
    untrackStagePointer(event.pointerId);

    const pendingTouchAction = pendingTouchActionRef.current;
    if (pendingTouchAction?.pointerId === event.pointerId) {
      window.clearTimeout(pendingTouchAction.longPressTimer);
      if (
        !hadViewportGesture &&
        !pendingTouchAction.menuOpened &&
        !pendingTouchAction.moved &&
        !pendingTouchAction.startedEdit
      ) {
        startStageToolAction(getStagePoint(event), event.pointerId);
      }
      pendingTouchActionRef.current = null;
    }

    liquifyDrawingRef.current = false;
    lastLiquifyStrokePointRef.current = null;
    activeLiquifyHistoryKeyRef.current = null;
    activeAnnotationHistoryKeyRef.current = null;
    annotationCreateRef.current = null;
    annotationResizeRef.current = null;
    annotationDragRef.current = null;
    landmarkDragRef.current = null;
    localMaskActiveStrokeIdRef.current = null;
    setIsScaleBrushDragging(false);
    setLiquifyBrushPreview((current) => (current ? { ...current, active: false } : current));
  }

  function handleStagePointerLeave() {
    if (activeTool === "local-generate") {
      setLocalMaskBrushPreview(null);
      localMaskActiveStrokeIdRef.current = null;
    }
    if (activeTool !== "liquify" || liquifyToolMode !== "scale") {
      setLiquifyBrushPreview(null);
    }
    liquifyDrawingRef.current = false;
    lastLiquifyStrokePointRef.current = null;
    setIsScaleBrushDragging(false);
  }

  function handleStagePointerCancel(event: PointerEvent<HTMLElement>) {
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    untrackStagePointer(event.pointerId);
    clearPendingTouchAction();
    clearActivePointerEditState();
  }

  function handleStageContextMenu(event: MouseEvent<HTMLElement>) {
    if (!imageUrl) return;
    event.preventDefault();
    if (suppressNextContextMenuRef.current) {
      suppressNextContextMenuRef.current = false;
      return;
    }
    openSaveMenuAt(event.clientX, event.clientY);
  }

  function handleAnnotationSelect(annotationId: string) {
    setShowLandmarkHint(false);
    const annotation = latestRecipeRef.current.annotations.find((mark) => mark.id === annotationId);
    if (annotation?.color) setAnnotationColor(annotation.color);
    if (annotation?.fontSize) setAnnotationFontSize(annotation.fontSize);
    setSelectedAnnotationId(annotationId);
  }

  function handleAnnotationPointerDown(annotationId: string, event: PointerEvent<HTMLElement>) {
    event.stopPropagation();
    const point = getStagePoint(event);
    const annotation = latestRecipeRef.current.annotations.find((mark) => mark.id === annotationId);
    annotationDragRef.current = {
      annotationId,
      offsetX: annotation ? point.x - annotation.x : 0,
      offsetY: annotation ? point.y - annotation.y : 0,
      pointerId: event.pointerId,
    };
    handleAnnotationSelect(annotationId);
    lastStagePointRef.current = point;
  }

  /** Arrow keys on a focused mark; the presses in a row are one step to undo, like a drag. */
  function handleAnnotationMove(annotationId: string, point: { x: number; y: number }) {
    updateRecipe((currentRecipe) => moveAnnotationMark(currentRecipe, annotationId, point), {
      history: "annotation",
      historyKey: `annotation-move:${annotationId}`,
    });
  }

  function handleAnnotationHandlePointerDown(annotationId: string, handle: string, event: PointerEvent<HTMLElement>) {
    event.stopPropagation();
    setShowLandmarkHint(false);
    const annotation = latestRecipeRef.current.annotations.find((mark) => mark.id === annotationId);
    if (!annotation) return;

    setSelectedAnnotationId(annotationId);
    annotationResizeRef.current = {
      annotationId,
      handle: handle as AnnotationResizeHandle,
      original: { ...annotation },
      pointerId: event.pointerId,
      start: getStagePoint(event),
    };
  }

  function handleAnnotationDelete(annotationId: string) {
    updateRecipe((currentRecipe) => removeAnnotationMark(currentRecipe, annotationId), {
      history: "annotation",
      historyKey: `annotation-delete:${annotationId}`,
    });
    setSelectedAnnotationId(null);
  }

  function handleLandmarkSelect(key: ManualLandmarkKey) {
    setShowLandmarkHint(false);
    setSelectedLandmarkKey(key);
  }

  function handleLandmarkPointerDown(key: ManualLandmarkKey, event: PointerEvent<HTMLElement>) {
    event.stopPropagation();
    landmarkFallbackRef.current = false;
    landmarkDragRef.current = { key, offsetX: 0, offsetY: 0, pointerId: event.pointerId };
    handleLandmarkSelect(key);
  }

  /** Arrow keys on a focused landmark: the same change as dragging it there. */
  function handleLandmarkMove(key: ManualLandmarkKey, point: { x: number; y: number }) {
    landmarkFallbackRef.current = false;
    updateRecipe((currentRecipe) => updateManualLandmark(currentRecipe, key, point));
  }

  async function recognizeFaceLandmarks() {
    if (!imageUrl || !canShowLandmarkToggle) return;

    const image = baseImageRef.current;
    if (!image?.complete || image.naturalWidth <= 0 || image.naturalHeight <= 0) return;

    const runId = ++landmarkDetectionRunRef.current;
    setIsDetectingLandmarks(true);
    try {
      const detection = await detectAnimeLandmarks(image);
      if (runId !== landmarkDetectionRunRef.current) return;
      if (!detection) {
        setLandmarkDebugInfo(null);
        setSecondaryLandmarks([]);
        ensureFallbackLandmarks({ notify: true });
        return;
      }

      setSecondaryLandmarks(detection.details);
      setLandmarkDebugInfo(detection.debug);
      landmarkFallbackRef.current = false;
      setRecipeWithoutHistory(
        {
          ...latestRecipeRef.current,
          landmarks: detection.controls,
        },
        { notify: true },
      );
      setShowLandmarkControls(true);
    } catch (error: unknown) {
      if (runId === landmarkDetectionRunRef.current) {
        setLandmarkDebugInfo(null);
        setSecondaryLandmarks([]);
        ensureFallbackLandmarks({ notify: true });
      }
      console.warn("Anime landmark detection failed", error);
    } finally {
      if (runId === landmarkDetectionRunRef.current) {
        setIsDetectingLandmarks(false);
      }
    }
  }

  function renderToolControls() {
    if (activeTool === "annotation") {
      const selectedAnnotationIndex = recipe.annotations.findIndex(
        (annotation) => annotation.id === selectedAnnotationId,
      );
      const selectedAnnotation = selectedAnnotationIndex >= 0 ? recipe.annotations[selectedAnnotationIndex] : null;
      const annotationModes: Array<{ icon: typeof IconCircleDot; label: string; value: AnnotationToolMode }> = [
        { icon: IconCircleDot, label: "标记点", value: "pin" },
        { icon: IconArrowUpRight, label: "箭头", value: "arrow" },
        { icon: IconRectangle, label: "矩形", value: "rect" },
        { icon: IconTypography, label: "文字", value: "text" },
      ];
      const annotationColors = ["#ef4444", "#f97316", "#facc15", "#22c55e", "#38bdf8", "#a855f7", "#ffffff"];

      return (
        <Stack gap={1.25} data-testid="annotation-controls">
          <Group gap={0.75} wrap="wrap">
            {annotationModes.map((mode) => {
              const Icon = mode.icon;
              const selected = annotationToolMode === mode.value;
              return (
                <Tooltip key={mode.value} label={mode.label}>
                  <ActionIcon
                    aria-label={mode.label}
                    color={selected ? "cyan" : "gray"}
                    data-active={selected ? "true" : "false"}
                    data-testid={`annotation-mode-${mode.value}`}
                    onClick={() => setAnnotationToolMode(mode.value)}
                    size="lg"
                    style={{
                      background: selected ? "var(--kb-dirty-yellow)" : "var(--kb-panel-soft)",
                      border: "1px solid var(--kb-line)",
                      borderRadius: 0,
                      boxShadow: selected ? "var(--kb-hard-shadow-sm)" : "none",
                      color: selected ? "var(--kb-off-white)" : "var(--kb-ink)",
                    }}
                    variant={selected ? "filled" : "light"}
                  >
                    <Icon color={selected ? "var(--kb-off-white)" : "var(--kb-ink)"} size={18} stroke={2.25} />
                  </ActionIcon>
                </Tooltip>
              );
            })}
          </Group>

          <Group gap={0.75} wrap="wrap">
            <Tooltip label={`撤销 ${shortcutLabel("undo")}`}>
              <ActionIcon
                aria-label="撤销"
                color={canUndoAnnotation ? "cyan" : "gray"}
                data-active={canUndoAnnotation ? "true" : "false"}
                data-testid="annotation-undo"
                disabled={!canUndoAnnotation}
                onClick={handleAnnotationUndo}
                size="lg"
                style={{
                  background: "var(--kb-panel-soft)",
                  border: "1px solid var(--kb-line)",
                  borderRadius: 0,
                  color: canUndoAnnotation ? "var(--kb-dirty-yellow)" : "var(--kb-concrete-grey)",
                }}
                variant="light"
              >
                <IconArrowBackUp size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label={`重做 ${shortcutLabel("redo")}`}>
              <ActionIcon
                aria-label="重做"
                color={canRedoAnnotation ? "cyan" : "gray"}
                data-active={canRedoAnnotation ? "true" : "false"}
                data-testid="annotation-redo"
                disabled={!canRedoAnnotation}
                onClick={handleAnnotationRedo}
                size="lg"
                style={{
                  background: "var(--kb-panel-soft)",
                  border: "1px solid var(--kb-line)",
                  borderRadius: 0,
                  color: canRedoAnnotation ? "var(--kb-dirty-yellow)" : "var(--kb-concrete-grey)",
                }}
                variant="light"
              >
                <IconArrowForwardUp size={18} />
              </ActionIcon>
            </Tooltip>
          </Group>

          <Group gap={0.75} wrap="wrap">
            {annotationColors.map((color) => (
              <Tooltip key={color} label={`颜色 ${color}`}>
                <button
                  aria-label={translateLiteralString(`标注颜色 ${color}`, i18n.language)}
                  data-testid={`annotation-color-${color}`}
                  onClick={() => {
                    setAnnotationColor(color);
                    if (selectedAnnotation) {
                      updateRecipe(
                        (currentRecipe) => updateAnnotationMark(currentRecipe, selectedAnnotation.id, { color }),
                        { history: "annotation", historyKey: `annotation-color:${selectedAnnotation.id}` },
                      );
                    }
                  }}
                  style={{
                    background: color,
                    border: annotationColor === color ? "3px solid var(--kb-ink)" : "1px solid var(--kb-line)",
                    borderRadius: 0,
                    boxShadow: annotationColor === color ? "var(--kb-hard-shadow-sm)" : "none",
                    cursor: "pointer",
                    height: 24,
                    padding: 0,
                    width: 24,
                  }}
                  type="button"
                />
              </Tooltip>
            ))}
          </Group>

          {selectedAnnotation ? (
            <Stack
              gap={1}
              p={1}
              style={{
                background: "var(--kb-panel-soft)",
                border: "1px solid var(--kb-line)",
                borderRadius: 0,
                boxShadow: "var(--kb-hard-shadow-sm)",
              }}
            >
              <Text c="white" fw={800} size="sm">
                标注 {selectedAnnotationIndex + 1}
              </Text>

              {selectedAnnotation.kind === "text" ? (
                <>
                  <TextInput
                    data-testid={`annotation-text-input-${selectedAnnotation.id}`}
                    label="文字"
                    onChange={(event: ChangeEvent<HTMLInputElement>) =>
                      updateRecipe(
                        (currentRecipe) =>
                          updateAnnotationMark(currentRecipe, selectedAnnotation.id, {
                            text: event.currentTarget.value,
                          }),
                        { history: "annotation", historyKey: `annotation-text:${selectedAnnotation.id}` },
                      )
                    }
                    value={selectedAnnotation.text ?? ""}
                  />
                  <Group align="center" gap={1} wrap="nowrap">
                    <Text c="dimmed" miw={42} size="sm">
                      字号
                    </Text>
                    <Slider
                      data-testid={`annotation-font-size-${selectedAnnotation.id}`}
                      max={72}
                      min={12}
                      onChange={(value: number) => {
                        setAnnotationFontSize(value);
                        updateRecipe(
                          (currentRecipe) =>
                            updateAnnotationMark(currentRecipe, selectedAnnotation.id, { fontSize: value }),
                          { history: "annotation", historyKey: `annotation-font:${selectedAnnotation.id}` },
                        );
                      }}
                      step={1}
                      style={{ flex: 1 }}
                      value={selectedAnnotation.fontSize ?? annotationFontSize}
                    />
                    <Text c="dimmed" miw={32} size="sm" ta="right">
                      {selectedAnnotation.fontSize ?? annotationFontSize}
                    </Text>
                  </Group>
                </>
              ) : selectedAnnotation.kind === "pin" || selectedAnnotation.kind === "callout" ? (
                <Textarea
                  data-testid={`annotation-note-input-${selectedAnnotation.id}`}
                  minRows={3}
                  onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
                    updateRecipe(
                      (currentRecipe) =>
                        updateAnnotationNote(currentRecipe, selectedAnnotation.id, event.currentTarget.value),
                      { history: "annotation", historyKey: `annotation-note:${selectedAnnotation.id}` },
                    )
                  }
                  placeholder="输入说明"
                  value={selectedAnnotation.note}
                />
              ) : null}
            </Stack>
          ) : null}
        </Stack>
      );
    }

    if (activeTool === "local-generate") {
      const hasMask = hasLocalMaskPaint(localMaskStrokes, { height: stageHeight, width: stageWidth });
      const canSubmitLocalGenerate = hasMask && !isRegenerating;
      // Its fields already say what is missing.
      const isTypingArea = localMaskStrokes.some((stroke) => stroke.points.length === 0);

      return (
        <Stack gap={1.75} data-testid="local-generate-controls">
          <LocalGenerateStep index={1} title="圈出要改的地方">
            <LocalMaskAreaControls
              canPlaceLandmarks={canShowLandmarkToggle}
              image={{ height: stageHeight, width: stageWidth }}
              isDetectingLandmarks={isDetectingLandmarks}
              landmarks={currentLandmarks}
              margin={localMaskMargin}
              onMarginChange={setLocalMaskMargin}
              onStrokesChange={setLocalMaskStrokes}
              strokes={localMaskStrokes}
            />
            <Group gap={0.75} wrap="wrap">
              <Button
                data-testid="local-mask-mode-brush"
                onClick={() => setLocalMaskMode("brush")}
                size="xs"
                variant={localMaskMode === "brush" ? "filled" : "light"}
              >
                笔刷
              </Button>
              <Button
                data-testid="local-mask-mode-erase"
                onClick={() => setLocalMaskMode("erase")}
                size="xs"
                variant={localMaskMode === "erase" ? "filled" : "light"}
              >
                橡皮
              </Button>
              <Box style={{ flex: 1 }} />
              <Button data-testid="local-mask-clear" onClick={() => setLocalMaskStrokes([])} size="xs" variant="subtle">
                清空
              </Button>
            </Group>
            <Group align="center" gap={1} wrap="nowrap">
              <Text c="dimmed" miw={56} size="sm">
                笔刷大小
              </Text>
              <Slider
                data-testid="local-mask-radius"
                max={120}
                min={8}
                onChange={setLocalMaskRadius}
                step={2}
                style={{ flex: 1 }}
                value={localMaskRadius}
              />
              <Text c="dimmed" miw={28} size="sm" ta="right">
                {localMaskRadius}
              </Text>
            </Group>
            {!hasMask && !isTypingArea ? (
              <Text c="red" size="xs">
                请点击按钮、输入数值或用笔刷涂抹要修改的区域。
              </Text>
            ) : null}
          </LocalGenerateStep>

          <LocalGenerateStep index={2} title="描述怎么改">
            <Textarea
              data-testid="editor-local-generate-note"
              minRows={3}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>) => setLocalEditNote(event.currentTarget.value)}
              placeholder="例如：耳朵边缘不要留这么多毛刺"
              value={localEditNote}
            />
          </LocalGenerateStep>

          <LocalGenerateStep index={3} title="边缘处理">
            <Group gap={0} wrap="nowrap" className="ide-segmented">
              <Button
                data-testid="local-scope-soft"
                onClick={() => setLocalLockOutside(false)}
                size="xs"
                style={{ flex: 1 }}
                variant={localLockOutside ? "light" : "filled"}
              >
                自然融入周围
              </Button>
              <Button
                data-testid="local-scope-lock"
                onClick={() => setLocalLockOutside(true)}
                size="xs"
                style={{ flex: 1 }}
                variant={localLockOutside ? "filled" : "light"}
              >
                保持边缘清晰
              </Button>
            </Group>
            <Text c="dimmed" size="xs">
              {localLockOutside ? "重绘到区域的边缘，边界更清晰。" : "区域的边缘与原图平滑融合。"}
            </Text>
          </LocalGenerateStep>

          <LocalGenerateStep index={4} title="参考图（可选）">
            <Box
              accept="image/png,image/jpeg,image/webp"
              component="input"
              data-testid="editor-local-reference-file-input"
              onChange={handleLocalReferenceSelected}
              ref={localReferenceInputRef}
              style={{ display: "none" }}
              type="file"
            />
            <Group gap={0.75} wrap="wrap">
              <Button
                data-testid="editor-local-reference-upload"
                onClick={() => localReferenceInputRef.current?.click()}
                size="xs"
                variant="light"
              >
                {localUploadedReferenceFile ? "更换参考图" : "上传参考图"}
              </Button>
              {localUploadedReferenceFile ? (
                <Text c="dimmed" size="sm">
                  {localUploadedReferenceFile.name}
                </Text>
              ) : null}
            </Group>
            {localReferenceOptions.length > 0 ? (
              <Stack gap={0.75}>
                <Text c="dimmed" size="xs">
                  选择已有参考
                </Text>
                <Group gap={0.75} wrap="wrap">
                  {localReferenceOptions.map((option) => {
                    const selected = selectedLocalReferenceKeys.includes(option.key);
                    return (
                      <button
                        aria-pressed={selected}
                        className="ide-reference-chip"
                        data-selected={selected}
                        data-testid={`editor-local-reference-${option.key}`}
                        key={option.key}
                        onClick={() => toggleLocalReferenceKey(option.key)}
                        title={option.label}
                        type="button"
                      >
                        {option.imageUrl ? <img alt="" src={option.imageUrl} /> : null}
                        <span>{option.label}</span>
                      </button>
                    );
                  })}
                </Group>
              </Stack>
            ) : null}
          </LocalGenerateStep>

          {localGenerateError ? (
            <Alert color="red" data-testid="editor-local-generate-error" role="alert" variant="light">
              {localGenerateError}
            </Alert>
          ) : null}
          <Button
            data-testid="editor-local-generate-submit"
            disabled={!canSubmitLocalGenerate}
            loading={isRegenerating}
            onClick={() => void handleLocalGenerate()}
            size="sm"
            variant="filled"
          >
            局部生成
          </Button>
        </Stack>
      );
    }

    if (activeTool === "proportion") {
      return (
        <FaceControls
          compact={isMobileEditor}
          debugValues={landmarkDebugMode}
          group="proportion"
          onChange={handleFaceControlChange}
          onReset={handleFaceControlReset}
          onSliderInteractionEnd={endParameterInteraction}
          onSliderInteractionStart={beginParameterInteraction}
          values={recipe.face}
        />
      );
    }

    if (activeTool === "brows") {
      return (
        <BrowControls
          onChange={handleBrowControlChange}
          onReset={handleBrowControlReset}
          onSliderInteractionEnd={endParameterInteraction}
          onSliderInteractionStart={beginParameterInteraction}
          values={recipe.brows}
        />
      );
    }

    if (activeTool === "face") {
      return (
        <FaceControls
          compact={isMobileEditor}
          group="shape"
          debugValues={landmarkDebugMode}
          onChange={handleFaceControlChange}
          onReset={handleFaceControlReset}
          onSliderInteractionEnd={endParameterInteraction}
          onSliderInteractionStart={beginParameterInteraction}
          values={recipe.face}
        />
      );
    }

    if (activeTool === "eyes") {
      return (
        <EyeControls
          compact={isMobileEditor}
          debugValues={landmarkDebugMode}
          onChange={handleEyeControlChange}
          onReset={handleEyeControlReset}
          onSliderInteractionEnd={endParameterInteraction}
          onSliderInteractionStart={beginParameterInteraction}
          values={recipe.eyes}
        />
      );
    }

    if (activeTool === "mouth") {
      return (
        <MouthControls
          compact={isMobileEditor}
          debugValues={landmarkDebugMode}
          onChange={handleMouthControlChange}
          onReset={handleMouthControlReset}
          onSliderInteractionEnd={endParameterInteraction}
          onSliderInteractionStart={beginParameterInteraction}
          values={recipe.mouth}
        />
      );
    }

    if (activeTool === "liquify") {
      return (
        <LiquifyControls
          brushRadius={brushRadius}
          canRedo={canRedo}
          canUndo={canUndo}
          compact={isMobileEditor}
          onBrushRadiusChange={handleLiquifyBrushRadiusChange}
          onBrushRadiusReset={handleLiquifyBrushRadiusReset}
          onRedo={handleRedo}
          onScaleChange={handleLiquifyScaleAmountChange}
          onScaleReset={handleLiquifyScaleAmountReset}
          onSymmetryAxisChange={handleLiquifySymmetryAxisChange}
          onSymmetryAxisReset={handleLiquifySymmetryAxisReset}
          onSymmetryEnabledChange={setLiquifySymmetryEnabled}
          onToolModeChange={setLiquifyToolMode}
          onUndo={handleUndo}
          onWarpStrengthChange={handleLiquifyWarpStrengthChange}
          onWarpStrengthReset={handleLiquifyWarpStrengthReset}
          scaleAmount={liquifyScaleAmount}
          symmetryAxis={liquifySymmetryAxis}
          symmetryEnabled={liquifySymmetryEnabled}
          toolMode={liquifyToolMode}
          warpStrength={liquifyWarpStrength}
        />
      );
    }

    return null;
  }

  function renderLandmarkDebugPanel() {
    if (!landmarkDebugMode) return null;

    const scores = landmarkDebugInfo?.points.map((point) => point.score) ?? [];
    const scoreSummary =
      scores.length > 0
        ? {
            average: scores.reduce((sum, score) => sum + score, 0) / scores.length,
            max: Math.max(...scores),
            min: Math.min(...scores),
          }
        : null;
    const lowScorePoints = [...(landmarkDebugInfo?.points ?? [])]
      .sort((left, right) => left.score - right.score)
      .slice(0, 6);
    const debugControlRows: Array<[string, LandmarkPoint]> = currentLandmarks
      ? [
          ["leftEye", currentLandmarks.leftEye],
          ["rightEye", currentLandmarks.rightEye],
          ["chin", currentLandmarks.chin],
          ["jawLeft", currentLandmarks.jawLeft],
          ["jawRight", currentLandmarks.jawRight],
          ["mouthLeft", currentLandmarks.mouthLeft],
          ["mouthCenter", currentLandmarks.mouthCenter],
          ["mouthRight", currentLandmarks.mouthRight],
        ]
      : [];
    const formatNormalizedPoint = (point: { x: number; y: number }) =>
      `${Math.round(point.x * stageWidth)}, ${Math.round(point.y * stageHeight)}`;
    const formatImagePoint = (point: { x: number; y: number }) => `${Math.round(point.x)}, ${Math.round(point.y)}`;
    const formatBox = (box: AnimeLandmarkDebugBox | null | undefined) =>
      box
        ? `x=${Math.round(box.x)} y=${Math.round(box.y)} w=${Math.round(box.width)} h=${Math.round(box.height)}${
            box.score === undefined ? "" : ` score=${box.score.toFixed(3)}`
          }`
        : "none";

    return (
      <Box
        data-testid="landmark-debug-panel"
        p={1}
        style={{
          backdropFilter: "blur(10px)",
          background: "rgba(2, 6, 23, 0.82)",
          border: "1px solid rgba(96, 165, 250, 0.34)",
          borderRadius: 8,
          bottom: 10,
          boxShadow: "0 14px 34px rgba(0, 0, 0, 0.35)",
          color: "#dbeafe",
          maxHeight: "42%",
          maxWidth: "min(360px, calc(100% - 20px))",
          overflow: "auto",
          pointerEvents: "none",
          position: "absolute",
          right: 10,
          width: 340,
          zIndex: 12,
        }}
      >
        <Stack gap={0.5}>
          <Text c="white" fw={800} size="xs">
            Landmark Debug
          </Text>
          <Text component="div" size="xs" style={{ color: "rgba(191, 219, 254, 0.86)", lineHeight: 1.35 }}>
            图像:{" "}
            {landmarkDebugInfo
              ? `${landmarkDebugInfo.imageWidth} x ${landmarkDebugInfo.imageHeight}`
              : `${stageWidth} x ${stageHeight}`}
            <br />
            Face bbox: {formatBox(landmarkDebugInfo?.faceBox)}
            <br />
            HRNet bbox: {formatBox(landmarkDebugInfo?.hrnetBox)}
            <br />
            HRNet 后端: {landmarkDebugInfo?.hrnetProvider ?? "none"}
            <br />
            识别耗时: {landmarkDebugInfo ? `${landmarkDebugInfo.detectionMs}ms` : "none"}
            <br />
            点数: {landmarkDebugInfo?.points.length ?? 0}
            {scoreSummary ? (
              <>
                <br />
                Score: avg {scoreSummary.average.toFixed(3)} / min {scoreSummary.min.toFixed(3)} / max{" "}
                {scoreSummary.max.toFixed(3)}
              </>
            ) : null}
          </Text>
          <Divider color="var(--kb-line)" />
          <Text component="div" size="xs" style={{ color: "rgba(226, 232, 240, 0.86)", lineHeight: 1.35 }}>
            控制点:
            {debugControlRows.length
              ? debugControlRows.map(([label, point]) => (
                  <span key={label}>
                    <br />
                    {label}: {formatNormalizedPoint(point)}
                  </span>
                ))
              : " none"}
          </Text>
          <Text component="div" size="xs" style={{ color: "rgba(250, 204, 21, 0.9)", lineHeight: 1.35 }}>
            低置信度点:
            {lowScorePoints.length
              ? lowScorePoints.map((point) => (
                  <span key={point.index}>
                    <br />#{point.index}: {formatImagePoint(point)} score={point.score.toFixed(3)}
                  </span>
                ))
              : " none"}
          </Text>
        </Stack>
      </Box>
    );
  }

  function renderExtraReferenceControls() {
    if (!onRegenerate && !onSecondaryRegenerate) return null;

    return (
      <Stack gap={1.25}>
        <Divider color="var(--kb-line)" />
        <Group align="center" gap={1} justify="space-between" wrap="nowrap">
          <Box>
            <Text c="white" fw={700} size="sm">
              补充参考
            </Text>
            <Text c="dimmed" size="xs">
              可只写文字，也可上传图片辅助对齐
            </Text>
          </Box>
          {extraReferenceFile ? (
            <ActionIcon aria-label="清除补充参考" color="red" onClick={clearExtraReference} size="sm" variant="subtle">
              <IconTrash size={16} />
            </ActionIcon>
          ) : null}
        </Group>
        <Box
          accept="image/png,image/jpeg,image/webp"
          component="input"
          onChange={handleExtraReferenceSelected}
          ref={extraReferenceInputRef}
          style={{ display: "none" }}
          type="file"
        />
        <Button
          fullWidth
          leftSection={<IconPhoto size={16} />}
          onClick={() => extraReferenceInputRef.current?.click()}
          size="sm"
          variant="light"
        >
          {extraReferenceFile ? "更换参考图" : "上传参考图"}
        </Button>
        {extraReferenceFile && extraReferencePreviewUrl ? (
          <Group
            align="center"
            gap={1}
            p={0.75}
            style={{
              background: "var(--kb-panel-soft)",
              border: "1px solid var(--kb-line)",
              borderRadius: 0,
              minWidth: 0,
            }}
            wrap="nowrap"
          >
            <Box
              alt="补充参考预览"
              component="img"
              data-testid="extra-reference-preview"
              src={extraReferencePreviewUrl}
              style={{
                aspectRatio: "1 / 1",
                border: "1px solid var(--kb-line)",
                borderRadius: 0,
                flex: "0 0 52px",
                height: 52,
                objectFit: "cover",
                width: 52,
              }}
            />
            <Text
              c="dimmed"
              size="xs"
              style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
            >
              {extraReferenceFile.name}
            </Text>
          </Group>
        ) : null}
        <Textarea
          minRows={2}
          onChange={(event: ChangeEvent<HTMLTextAreaElement>) =>
            setExtraReferenceDescription(event.currentTarget.value)
          }
          placeholder="例如：嘴型更委屈，眼神更柔和；上传图片时也会作为参考图说明"
          value={extraReferenceDescription}
        />
      </Stack>
    );
  }

  const editorPanelStyle = {
    background: "repeating-linear-gradient(0deg, rgba(25,31,35,0.025) 0 1px, transparent 1px 5px), var(--kb-panel)",
    border: "1px solid var(--kb-line)",
    borderRadius: 0,
    boxShadow: "var(--kb-hard-shadow)",
  };

  const viewportToolbar = (
    <EditorToolbar
      isComparingOriginal={compareOriginal}
      landmarkDebugMode={landmarkDebugMode}
      landmarksVisible={showLandmarkControls}
      onCompareEnd={() => setCompareOriginal(false)}
      onCompareStart={() => setCompareOriginal(true)}
      onFit={() => {
        setZoom(1);
        setPan({ x: 0, y: 0 });
      }}
      onToggleLandmarks={
        canShowLandmarkToggle
          ? () => {
              setTemporarilyHideLandmarks(false);
              setShowLandmarkControls((current) => !current);
            }
          : undefined
      }
      onToggleLandmarkDebugMode={
        canShowLandmarkToggle
          ? () => {
              setTemporarilyHideLandmarks(false);
              setLandmarkDebugMode((current) => !current);
            }
          : undefined
      }
      onZoomChange={handleZoomChange}
      showCompareAction={false}
      showLandmarkToggle={canShowLandmarkToggle}
      showPrimaryActions={false}
      zoomPercent={zoomPercent}
    />
  );

  const stageElement = (
    <Box
      aria-label={imageUrl ? `候选 ${candidateIndex} 编辑画布` : "图像编辑画布"}
      className="editor-stage"
      data-testid="editor-stage"
      onContextMenu={handleStageContextMenu}
      onPointerCancel={handleStagePointerCancel}
      onPointerDown={handleStagePointerDown}
      onPointerLeave={handleStagePointerLeave}
      onPointerMove={handleStagePointerMove}
      onPointerUp={handleStagePointerUp}
      ref={stageRef}
      role="img"
      // Focusable from code only, so deleting the last mark from the keyboard leaves the focus on the canvas.
      tabIndex={-1}
      style={{
        alignItems: "center",
        background:
          "repeating-linear-gradient(0deg, rgba(25,31,35,0.018) 0 1px, transparent 1px 5px), var(--kb-panel-soft)",
        border: "1px solid var(--kb-line)",
        borderRadius: 0,
        boxShadow: "var(--kb-hard-shadow)",
        cursor: landmarkTools.has(activeTool) ? "grab" : "crosshair",
        display: "flex",
        flex: 1,
        aspectRatio: isMobileEditor ? stageAspectRatio : undefined,
        height: isMobileEditor ? "auto" : "100%",
        justifyContent: "center",
        maxHeight: isMobileEditor ? "min(58dvh, 560px)" : undefined,
        // In the workspace the stage fills whatever the canvas area leaves, so the floating compare button
        // stays inside it in a short window.
        minHeight: isMobileEditor ? 280 : isIdeLayout ? 0 : 520,
        overflow: "hidden",
        position: "relative",
        touchAction: "none",
        userSelect: "none",
        width: "100%",
      }}
    >
      {imageUrl ? (
        <>
          {showLandmarkHint && effectiveShowLandmarks && currentLandmarks ? (
            <Alert
              color="blue"
              className="landmark-correction-hint"
              data-testid="landmark-correction-hint"
              style={{
                left: isMobileEditor ? 10 : "50%",
                maxWidth: isMobileEditor ? "min(50%, 176px)" : "min(92%, 520px)",
                pointerEvents: "none",
                position: "absolute",
                top: isMobileEditor ? 10 : 12,
                transform: isMobileEditor ? undefined : "translateX(-50%)",
                zIndex: 8,
              }}
              variant="light"
            >
              {isMobileEditor ? "可拖动关键点修正。" : "如果关键点识别不准，可以直接拖动关键点自行修正。"}
            </Alert>
          ) : null}
          {isDetectingLandmarks ? (
            <Paper
              className="landmark-loading-card"
              data-testid="landmark-loading-indicator"
              style={{
                alignItems: "center",
                display: "flex",
                gap: 10,
                left: "50%",
                maxWidth: "min(92%, 360px)",
                pointerEvents: "none",
                position: "absolute",
                top: showLandmarkHint && effectiveShowLandmarks && currentLandmarks ? 68 : 12,
                transform: "translateX(-50%)",
                zIndex: 9,
              }}
            >
              <span aria-hidden="true" className="landmark-loading-spinner" />
              <Text c="var(--kb-ink)" fw={900} size="sm">
                正在识别关键点
              </Text>
            </Paper>
          ) : null}
          <Box
            data-testid="editor-transform-layer"
            style={{
              inset: 0,
              position: "absolute",
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: "center",
              transition: "transform 120ms ease",
            }}
          >
            <Box
              data-testid="editor-image-viewport"
              ref={imageViewportRef}
              style={{
                height: imageViewportRect.height > 0 ? imageViewportRect.height : "100%",
                left: imageViewportRect.width > 0 ? imageViewportRect.left : 0,
                position: "absolute",
                top: imageViewportRect.height > 0 ? imageViewportRect.top : 0,
                visibility: imageViewportReady ? "visible" : "hidden",
                width: imageViewportRect.width > 0 ? imageViewportRect.width : "100%",
              }}
            >
              <Box
                alt=""
                component="img"
                // The face detector reads this image's pixels; the API is on another origin in the app window.
                crossOrigin={isLocalImageUrl(imageUrl) ? undefined : "anonymous"}
                data-testid="editor-base-image"
                onLoad={handleBaseImageLoad}
                ref={baseImageRef}
                src={imageUrl}
                style={{
                  filter: compareOriginal ? undefined : `saturate(${1 + recipePreview.liquifyIntensity * 0.04})`,
                  height: "100%",
                  inset: 0,
                  objectFit: "contain",
                  opacity: compareOriginal || pixiStageFailed || !pixiVisualReady ? 1 : 0,
                  pointerEvents: "none",
                  position: "absolute",
                  transform: compareOriginal ? undefined : fallbackPreviewTransform,
                  transition: "filter 120ms ease, opacity 80ms ease, transform 120ms ease",
                  width: "100%",
                }}
              />
              <Box
                data-testid="pixi-host"
                ref={setPixiHostElement}
                style={{
                  height: "100%",
                  inset: 0,
                  opacity: compareOriginal || pixiStageFailed ? 0 : 1,
                  pointerEvents: "none",
                  position: "absolute",
                  transition: "opacity 80ms ease",
                  width: "100%",
                }}
              />
              <AnnotationLayer
                annotations={activeTool === "annotation" ? recipe.annotations : []}
                brushPreview={displayLiquifyBrushPreview}
                exactBrushRadius={Boolean(recipe.imageCoordinates)}
                debugFaceBox={normalizedDebugFaceBox}
                debugHrnetBox={normalizedDebugHrnetBox}
                debugLandmarks={landmarkDebugInfo?.points}
                emptyFocusTarget={stageRef}
                eyeRegionScale={recipe.eyes.eyeRegionScale}
                height={stageHeight}
                landmarks={currentLandmarks}
                liquifySymmetryAxis={liquifySymmetryAxis}
                liquifyStrokes={displayLiquifyStrokes}
                onAnnotationDelete={handleAnnotationDelete}
                onAnnotationHandlePointerDown={handleAnnotationHandlePointerDown}
                onAnnotationMove={handleAnnotationMove}
                onAnnotationPointerDown={handleAnnotationPointerDown}
                onAnnotationSelect={handleAnnotationSelect}
                onLandmarkMove={handleLandmarkMove}
                onLandmarkPointerDown={handleLandmarkPointerDown}
                onLandmarkSelect={handleLandmarkSelect}
                selectedAnnotationId={selectedAnnotationId}
                selectedLandmarkKey={selectedLandmarkKey}
                secondaryLandmarks={secondaryLandmarks}
                showLandmarkDebug={landmarkDebugMode}
                showLandmarks={effectiveShowLandmarks || landmarkDebugMode}
                showLiquifySymmetryAxis={
                  activeTool === "liquify" && liquifyToolMode === "warp" && liquifySymmetryEnabled
                }
                showSecondaryLandmarks={landmarkDebugMode && !landmarkDebugInfo}
                showLiquifyStrokes={activeTool === "liquify"}
                visible={activeTool === "annotation" || landmarkTools.has(activeTool) || activeTool === "liquify"}
                width={stageWidth}
              />
              {activeTool === "local-generate" ? (
                <LocalMaskLayer
                  brushPreview={localMaskBrushPreview}
                  height={stageHeight}
                  strokes={localMaskStrokes}
                  width={stageWidth}
                />
              ) : null}
            </Box>
          </Box>
          <Tooltip label="按住对比原图">
            <ActionIcon
              aria-label="按住对比原图"
              color={compareOriginal ? "cyan" : "gray"}
              data-testid="editor-compare-floating"
              onBlur={() => setCompareOriginal(false)}
              onKeyDown={(event: ReactKeyboardEvent<HTMLButtonElement>) => {
                if (event.key !== " " && event.key !== "Enter") return;
                event.preventDefault();
                setCompareOriginal(true);
              }}
              onKeyUp={(event: ReactKeyboardEvent<HTMLButtonElement>) => {
                if (event.key !== " " && event.key !== "Enter") return;
                event.preventDefault();
                setCompareOriginal(false);
              }}
              onPointerCancel={() => setCompareOriginal(false)}
              onPointerDown={(event: PointerEvent<HTMLButtonElement>) => {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.setPointerCapture?.(event.pointerId);
                setCompareOriginal(true);
              }}
              onPointerUp={(event: PointerEvent<HTMLButtonElement>) => {
                event.preventDefault();
                event.stopPropagation();
                event.currentTarget.releasePointerCapture?.(event.pointerId);
                setCompareOriginal(false);
              }}
              size="lg"
              style={{
                background: compareOriginal ? "var(--kb-dirty-yellow)" : "var(--kb-paper)",
                border: "1px solid var(--kb-line)",
                borderRadius: 0,
                bottom: 12,
                boxShadow: "var(--kb-hard-shadow-sm)",
                color: "var(--kb-ink)",
                position: "absolute",
                right: 12,
                zIndex: 12,
              }}
              variant={compareOriginal ? "filled" : "light"}
            >
              <CompareOriginalIcon size={20} />
            </ActionIcon>
          </Tooltip>
          {renderLandmarkDebugPanel()}
          {saveMenuPosition ? (
            <Paper
              data-testid="editor-save-menu"
              onPointerDown={(event: PointerEvent<HTMLDivElement>) => {
                event.stopPropagation();
              }}
              role="menu"
              shadow="sm"
              style={{
                background: "var(--kb-panel)",
                border: "1px solid var(--kb-line)",
                borderRadius: 0,
                boxShadow: "var(--kb-hard-shadow-sm)",
                left: saveMenuPosition.x,
                minWidth: 176,
                padding: 8,
                position: "absolute",
                top: saveMenuPosition.y,
                zIndex: 20,
              }}
              withBorder
            >
              <Stack gap={0.75}>
                <Button
                  data-testid="editor-save-menu-save"
                  fullWidth
                  leftSection={<IconPhoto size={16} />}
                  onClick={() => {
                    setSaveMenuPosition(null);
                    void handleSave();
                  }}
                  role="menuitem"
                  size="sm"
                  variant="filled"
                >
                  保存图像
                </Button>
                <Button
                  color="gray"
                  data-testid="editor-save-menu-cancel"
                  fullWidth
                  onClick={() => setSaveMenuPosition(null)}
                  role="menuitem"
                  size="sm"
                  variant="light"
                >
                  取消
                </Button>
              </Stack>
            </Paper>
          ) : null}
        </>
      ) : (
        <Stack align="center" gap="sm" p="xl" ta="center">
          <IconPhoto color="#64748b" size={48} />
          <Title c="white" order={3} size="h4">
            暂无候选图像
          </Title>
          <Text c="dimmed" maw={360} size="sm">
            选择生成候选后，真实图像会显示在这里。
          </Text>
        </Stack>
      )}
    </Box>
  );

  if (isIdeLayout) {
    return (
      <>
        {toolbarTarget
          ? createPortal(<div className="editor-viewport-toolbar">{viewportToolbar}</div>, toolbarTarget)
          : null}
        {panelTarget
          ? createPortal(
              <Stack gap={1.5} data-testid="editor-controls-panel">
                <Box>
                  <Text c="dimmed" size="sm">
                    {activeToolDetail.description}
                  </Text>
                </Box>
                {renderToolControls()}
                {activeTool === "annotation" ? renderExtraReferenceControls() : null}
              </Stack>,
              panelTarget,
            )
          : null}
        <div className="ide-editor-stage">{stageElement}</div>
      </>
    );
  }

  return (
    <Paper className="grunge-card" component="section" p={{ base: 2, md: 3 }} shadow="sm" withBorder>
      <Stack gap={2}>
        <EditorToolbar
          isComparingOriginal={compareOriginal}
          isRecognizingFace={isDetectingLandmarks}
          isRegenerating={isRegenerating}
          regenerateLabel={regenerateLabel}
          secondaryRegenerateLabel={secondaryRegenerateLabel}
          showRegenerateActions={showRegenerateActions}
          onCompareEnd={() => setCompareOriginal(false)}
          onCompareStart={() => setCompareOriginal(true)}
          onClearImage={onClearImage}
          onFit={() => {
            setZoom(1);
            setPan({ x: 0, y: 0 });
          }}
          onRegenerate={onRegenerate ? () => void handleRegenerate() : undefined}
          onRecognizeFace={canShowLandmarkToggle ? () => void recognizeFaceLandmarks() : undefined}
          onResetAll={resetAllAdjustments}
          onSecondaryRegenerate={onSecondaryRegenerate ? () => void handleSecondaryRegenerate() : undefined}
          onSave={() => void handleSave()}
          onZoomChange={handleZoomChange}
          showViewportActions={false}
          zoomPercent={zoomPercent}
        />

        <Box
          data-parameters-position={isMobileEditor ? "bottom" : "right"}
          data-testid="editor-shell"
          style={{
            alignItems: "stretch",
            display: isMobileEditor ? "flex" : "grid",
            flexDirection: isMobileEditor ? "column" : undefined,
            gap: isMobileEditor ? 12 : 16,
            gridTemplateColumns: isMobileEditor ? undefined : "144px minmax(420px, 1fr) minmax(300px, 340px)",
            minHeight: isMobileEditor ? undefined : "min(760px, calc(100vh - 220px))",
            overflowX: isMobileEditor ? "visible" : "auto",
          }}
        >
          {!isMobileEditor && (
            <Box
              p={1}
              style={{
                ...editorPanelStyle,
                gridColumn: 1,
              }}
            >
              <EditorToolRail activeTool={activeTool} tools={enabledTools} onToolChange={handleToolChange} />
            </Box>
          )}

          <Stack
            gap={1}
            style={{
              flex: isMobileEditor ? "0 0 auto" : undefined,
              gridColumn: isMobileEditor ? undefined : 2,
              height: isMobileEditor ? "auto" : "100%",
              minWidth: 0,
            }}
          >
            <Box
              data-testid="editor-viewport-toolbar-card"
              p={isMobileEditor ? 0.75 : 1}
              style={{
                ...editorPanelStyle,
                alignSelf: "stretch",
                boxShadow: "var(--kb-hard-shadow-sm)",
                minWidth: 0,
              }}
            >
              {viewportToolbar}
            </Box>
            {stageElement}
          </Stack>

          <Box
            data-testid="editor-controls-panel"
            p={isMobileEditor ? 1.5 : 2}
            style={{
              ...editorPanelStyle,
              flex: isMobileEditor ? "0 0 auto" : undefined,
              gridColumn: isMobileEditor ? undefined : 3,
              maxHeight: isMobileEditor ? "min(38dvh, 360px)" : undefined,
              minWidth: isMobileEditor ? 0 : 280,
              overflowY: isMobileEditor ? "auto" : undefined,
            }}
          >
            {isMobileEditor ? (
              <Stack gap="sm">
                <EditorToolRail
                  activeTool={activeTool}
                  orientation="horizontal"
                  tools={enabledTools}
                  onToolChange={handleToolChange}
                />
                <Divider color="var(--kb-line)" />
                {renderToolControls()}
                {activeTool === "annotation" ? renderExtraReferenceControls() : null}
              </Stack>
            ) : (
              <Stack gap={1.5}>
                <Group align="center" gap={1} justify="space-between" wrap="nowrap">
                  <Box>
                    <Title c="white" data-testid="active-editor-tool" order={3} size="h4">
                      {activeToolDetail.title}
                    </Title>
                    <Text c="dimmed" mt={0.5} size="sm">
                      {activeToolDetail.description}
                    </Text>
                  </Box>
                </Group>
                <Divider color="var(--kb-line)" />
                {renderToolControls()}
                {activeTool === "annotation" ? renderExtraReferenceControls() : null}
              </Stack>
            )}
          </Box>
        </Box>
      </Stack>
    </Paper>
  );
});

function CompareOriginalIcon({ size = 20 }: { size?: number }) {
  return (
    <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
      <path d="M4 4h7v2H6v5H4V4m9 0h7v7h-2V6h-5V4M4 13h2v5h5v2H4v-7m14 0h2v7h-7v-2h5v-5M8 8h8v8H8V8m2 2v4h4v-4h-4Z" />
    </svg>
  );
}

function LocalGenerateStep({ index, title, children }: { index: number; title: string; children: ReactNode }) {
  return (
    <section className="ide-step">
      <header className="ide-step-header">
        <span className="ide-step-index">{index}</span>
        <Box component="span">{title}</Box>
      </header>
      <div className="ide-step-body">{children}</div>
    </section>
  );
}
