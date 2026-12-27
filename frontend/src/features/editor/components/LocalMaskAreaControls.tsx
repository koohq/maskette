import { type Dispatch, type KeyboardEvent, type SetStateAction, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateLiteralString } from "../../../i18n/literalTranslations";
import { Button, Group, Slider, Text } from "../../../ui/mui";
import type { ManualLandmarks } from "../deformation/landmarks";
import { type LocalMaskStroke, maskAreaOf, maskAreaPoints } from "../localGeneration";
import {
  type ImageSize,
  isPartLocated,
  isSameArea,
  type MaskArea,
  type MaskAreaFields,
  type MaskAreaPart,
  type MaskAreaProblem,
  maxAreaMargin,
  measurePartArea,
  parseMaskArea,
  stepPixels,
} from "../localMaskAreas";

const partButtons: ReadonlyArray<{ label: string; part: MaskAreaPart }> = [
  { label: "双眼", part: "eyes" },
  { label: "眉毛", part: "brows" },
  { label: "嘴巴", part: "mouth" },
];

const areaFields: ReadonlyArray<{ key: keyof MaskArea; label: string }> = [
  { key: "left", label: "左" },
  { key: "top", label: "上" },
  { key: "width", label: "宽" },
  { key: "height", label: "高" },
];

const blankFields: MaskAreaFields = { left: "", top: "", width: "", height: "" };
const messageId = "local-mask-area-message";

function toFields(area: MaskArea): MaskAreaFields {
  return {
    left: String(area.left),
    top: String(area.top),
    width: String(area.width),
    height: String(area.height),
  };
}

function problemText(problem: MaskAreaProblem, image: ImageSize) {
  if (problem === "incomplete") return "请在左、上、宽、高中都填写整数。";
  if (problem === "empty") return "宽和高至少为 1。";
  return `矩形超出了图片（宽 ${image.width}、高 ${image.height}）。请调整到图片以内。`;
}

/** Rectangles whose numbers do not make an area are kept only while they are being typed. */
function withoutUnfinished(strokes: readonly LocalMaskStroke[]) {
  return strokes.filter((stroke) => stroke.points.length > 0);
}

export type LocalMaskAreaControlsProps = {
  /** Whether the editor offers the tools that move the landmarks; a four-view sheet has none. */
  canPlaceLandmarks: boolean;
  image: ImageSize;
  isDetectingLandmarks: boolean;
  landmarks: ManualLandmarks | undefined;
  margin: number;
  onMarginChange: (margin: number) => void;
  onStrokesChange: Dispatch<SetStateAction<LocalMaskStroke[]>>;
  strokes: readonly LocalMaskStroke[];
};

/**
 * Paints rectangles without the brush: buttons for the parts of the face, and number fields for any place. The fields
 * always belong to one rectangle, the one painted last, and changing them moves it where it lies among the strokes, so
 * what was erased from it stays erased.
 */
export function LocalMaskAreaControls({
  canPlaceLandmarks,
  image,
  isDetectingLandmarks,
  landmarks,
  margin,
  onMarginChange,
  onStrokesChange,
  strokes,
}: LocalMaskAreaControlsProps) {
  const { i18n } = useTranslation();
  const translate = (text: string) => translateLiteralString(text, i18n.language);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);
  const [activeId, setActiveId] = useState(
    () => strokes.filter((stroke) => stroke.shape === "rect").at(-1)?.id ?? null,
  );
  const [typed, setTyped] = useState<{ fields: MaskAreaFields; id: string } | null>(null);

  // Clearing the mask removes the rectangle, and with it what was typed.
  const active = strokes.find((stroke) => stroke.id === activeId);
  const activeArea = maskAreaOf(active, image);
  const typedFields = active && typed?.id === active.id ? typed.fields : null;
  const fields = typedFields ?? (activeArea ? toFields(activeArea) : blankFields);
  const parsed = parseMaskArea(fields, image);
  const problem = typedFields ? parsed.problem : null;
  const wrongFields: ReadonlyArray<keyof MaskArea> = problem ? parsed.wrongFields : [];
  const located = partButtons.map(({ part }) => isPartLocated(landmarks, part));

  function newStrokeId() {
    return `local-mask-area-${Date.now()}-${strokes.length}`;
  }

  function paintPart(part: MaskAreaPart) {
    const area = measurePartArea(landmarks, part, margin, image);
    if (!area) return;
    const id = newStrokeId();
    // On top of everything, so that the button also paints what was erased; a part is never painted twice.
    onStrokesChange((current) => [
      ...withoutUnfinished(current).filter((stroke) => stroke.part !== part),
      { id, mode: "brush", part, points: maskAreaPoints(area, image), radius: 0, shape: "rect" },
    ]);
    setActiveId(id);
    setTyped(null);
  }

  function changeMargin(nextMargin: number) {
    onMarginChange(nextMargin);
    if (!active?.part) return;
    // Numbers that were changed by hand stay.
    if (!isSameArea(activeArea, measurePartArea(landmarks, active.part, margin, image))) return;
    const area = measurePartArea(landmarks, active.part, nextMargin, image);
    if (area) replacePoints(active.id, area);
  }

  function replacePoints(id: string, area: MaskArea | null) {
    const points = area ? maskAreaPoints(area, image) : [];
    onStrokesChange((current) => current.map((stroke) => (stroke.id === id ? { ...stroke, points } : stroke)));
  }

  function changeField(key: keyof MaskArea, text: string) {
    const nextFields = { ...fields, [key]: text };
    if (Object.values(nextFields).every((value) => value === "")) {
      if (active) onStrokesChange((current) => current.filter((stroke) => stroke.id !== active.id));
      setActiveId(null);
      setTyped(null);
      return;
    }

    const { area } = parseMaskArea(nextFields, image);
    const id = active?.id ?? newStrokeId();
    if (active) {
      replacePoints(id, area);
    } else {
      const points = area ? maskAreaPoints(area, image) : [];
      onStrokesChange((current) => [...current, { id, mode: "brush", points, radius: 0, shape: "rect" }]);
      setActiveId(id);
    }
    setTyped({ fields: nextFields, id });
  }

  /** The arrow keys step the number, as they would in a number field. */
  function stepField(key: keyof MaskArea, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    // While an IME is composing, the arrow keys choose among its candidates.
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    const text = stepPixels(fields[key], event.key === "ArrowUp" ? 1 : -1);
    if (text !== null) changeField(key, text);
  }

  function startAnother() {
    onStrokesChange(withoutUnfinished);
    setActiveId(null);
    setTyped(null);
    firstFieldRef.current?.focus();
  }

  return (
    <>
      <Group gap={0.75} wrap="wrap">
        {partButtons.map(({ label, part }, index) => (
          <Button
            data-testid={`local-mask-part-${part}`}
            disabled={!located[index]}
            key={part}
            onClick={() => paintPart(part)}
            size="xs"
            variant="light"
          >
            {label}
          </Button>
        ))}
      </Group>
      {located.includes(false) ? (
        <Text c="dimmed" data-testid="local-mask-part-reason" size="xs">
          {canPlaceLandmarks
            ? // A finished search leaves landmarks, if only the starting points to drag into place.
              isDetectingLandmarks || !landmarks
              ? "正在识别关键点，完成后即可使用这些按钮。"
              : "没有识别到关键点的部分不能用按钮涂抹。请输入数值或用笔刷涂抹，或者在左侧的“眼睛”“嘴巴”中把关键点拖到正确的位置。"
            : "这张图片不识别关键点，因此不能使用这些按钮。请输入数值或用笔刷涂抹。"}
        </Text>
      ) : null}
      <Group align="center" gap={1} wrap="nowrap">
        <Text c="dimmed" miw={56} size="sm">
          外侧余量
        </Text>
        <Slider
          aria-label="外侧余量"
          data-testid="local-mask-margin"
          disabled={!located.includes(true)}
          max={maxAreaMargin}
          min={0}
          onChange={changeMargin}
          step={1}
          style={{ flex: 1 }}
          value={margin}
        />
        <Text c="dimmed" miw={28} size="sm" ta="right">
          {margin}
        </Text>
      </Group>
      <fieldset className="ide-mask-area">
        <legend>{translate("输入数值涂抹矩形（像素）")}</legend>
        <div className="ide-mask-area-fields">
          {areaFields.map(({ key, label }) => (
            <label htmlFor={`local-mask-area-${key}`} key={key}>
              <span>{translate(label)}</span>
              {/* Not type="number": that drops letters without a word, changes when the panel is scrolled over it, and
                  is a spin button to UI Automation, which some tools cannot type into. */}
              <input
                aria-describedby={problem ? messageId : undefined}
                aria-invalid={wrongFields.includes(key)}
                autoComplete="off"
                className="ide-input"
                data-testid={`local-mask-area-${key}`}
                // Also how UI Automation names the field, in any language.
                id={`local-mask-area-${key}`}
                inputMode="numeric"
                onChange={(event) => changeField(key, event.currentTarget.value)}
                onKeyDown={(event) => stepField(key, event)}
                ref={key === "left" ? firstFieldRef : undefined}
                type="text"
                value={fields[key]}
              />
            </label>
          ))}
        </div>
      </fieldset>
      {problem ? (
        <Text c="red" data-testid="local-mask-area-message" id={messageId} role="status" size="xs">
          {problemText(problem, image)}
        </Text>
      ) : null}
      <Group>
        <Button
          data-testid="local-mask-area-another"
          disabled={!activeArea}
          onClick={startAnother}
          size="xs"
          variant="subtle"
        >
          再涂一个矩形
        </Button>
      </Group>
    </>
  );
}
