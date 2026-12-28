import { IconCheck, IconPlus, IconTrash, IconUpload } from "@tabler/icons-react";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  approveActionFor,
  type Conversation,
  type DesignImage,
  REFERENCE_TAGS,
  type ReferenceTag,
} from "../agent/agentApi";

type ExplorerPanelProps = {
  conversation: Conversation | null;
  activeVersionId: string | null;
  disabled: boolean;
  /** Approve the open version, whichever one it is: the chat offers only the newest. */
  onApprove: (imageId: string) => void;
  onOpenVersion: (imageId: string) => void;
  onOpenImage: (url: string) => void;
  onAddReferences: (files: File[]) => void;
  /** A picture edited in another app, to become a new version of the open one. */
  onImportVersion: (file: File) => void;
  onTagReference: (referenceId: string, kind: ReferenceTag) => void;
  /** Asks before it deletes. */
  onDeleteReference: (referenceId: string) => void;
};

function isReferenceTag(value: string): value is ReferenceTag {
  return (REFERENCE_TAGS as readonly string[]).includes(value);
}

export function ExplorerPanel({
  conversation,
  activeVersionId,
  disabled,
  onApprove,
  onOpenVersion,
  onOpenImage,
  onAddReferences,
  onImportVersion,
  onTagReference,
  onDeleteReference,
}: ExplorerPanelProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const versionInputRef = useRef<HTMLInputElement | null>(null);
  const addReferenceRef = useRef<HTMLButtonElement | null>(null);
  const references = conversation?.state.references ?? [];
  const referenceCount = references.length;
  const lastReferenceCount = useRef(referenceCount);
  const missingViews = conversation?.state.missing_views ?? [];
  const images = conversation?.state.images ?? [];
  const state = conversation?.state;
  const approvedIds = new Set([state?.approved_design_id, state?.approved_front_id].filter(Boolean) as string[]);
  const currentIds = new Set([state?.current_design_id, state?.current_front_id].filter(Boolean) as string[]);
  const openVersion = images.find((image) => image.id === activeVersionId);
  const importLabel = openVersion
    ? t("workspace.importVersion.open", { base: openVersion.id })
    : t("workspace.importVersion.needsVersion");

  useEffect(() => {
    // The delete button had the focus and went with its image: stay in the list instead of at the top of the page.
    if (referenceCount < lastReferenceCount.current && document.activeElement === document.body) {
      addReferenceRef.current?.focus();
    }
    lastReferenceCount.current = referenceCount;
  }, [referenceCount]);

  if (!conversation) {
    // Not read yet: empty sections would show "none" and then be pushed down as the ones above them fill.
    return (
      <>
        <div className="ide-sidebar-header">{t("workspace.explorer")}</div>
        <div className="ide-sidebar-scroll" />
      </>
    );
  }

  return (
    <>
      <div className="ide-sidebar-header">{t("workspace.explorer")}</div>
      <div className="ide-sidebar-scroll">
        <div className="ide-section-title">
          <span>{t("workspace.references")}</span>
          <span className="ide-spacer" />
          <button
            aria-label={t("workspace.addReference")}
            className="ide-icon-button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            ref={addReferenceRef}
            title={t("workspace.addReference")}
            type="button"
          >
            <IconPlus size={14} />
          </button>
          <input
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            multiple
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              if (files.length) onAddReferences(files);
            }}
            ref={fileInputRef}
            type="file"
          />
        </div>
        {references.length === 0 ? (
          <p className="ide-empty">{t("workspace.noReferences")}</p>
        ) : (
          <div className="ide-ref-grid">
            {references.map((reference) => {
              // The front keeps its tag until another image is made the front.
              const isFront = reference.kind === "front";
              const deleteLabel = t("workspace.deleteReference.open", { name: reference.file_name });
              return (
                <div className="ide-ref-cell" key={reference.id}>
                  <div className="ide-ref-picture">
                    <button
                      className="ide-ref-thumb"
                      data-front={isFront}
                      onClick={() => onOpenImage(reference.url)}
                      title={reference.file_name}
                      type="button"
                    >
                      <img alt={reference.file_name} src={reference.url} />
                    </button>
                    <button
                      aria-label={deleteLabel}
                      className="ide-ref-delete"
                      disabled={disabled}
                      onClick={() => onDeleteReference(reference.id)}
                      title={deleteLabel}
                      type="button"
                    >
                      <IconTrash size={13} />
                    </button>
                  </div>
                  <select
                    aria-label={t("workspace.referenceTagFor", { name: reference.file_name })}
                    className="ide-ref-tag"
                    data-front={isFront}
                    disabled={disabled}
                    onChange={(event) => {
                      const kind = event.target.value;
                      if (isReferenceTag(kind)) onTagReference(reference.id, kind);
                    }}
                    title={isFront ? t("workspace.referenceFrontHint") : undefined}
                    value={reference.kind}
                  >
                    {REFERENCE_TAGS.map((tag) => (
                      <option disabled={isFront && tag !== "front"} key={tag} value={tag}>
                        {t(`workspace.referenceTags.${tag}`)}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        )}
        {missingViews.length > 0 ? (
          <p className="ide-ref-note" role="note">
            {t(`workspace.missingViews.${missingViews.join("_")}`)}
          </p>
        ) : null}

        <div className="ide-section-title" style={{ marginTop: 18 }}>
          <span>{t("workspace.versions")}</span>
          <span className="ide-spacer" />
          <button
            aria-label={importLabel}
            className="ide-icon-button"
            disabled={disabled || !openVersion}
            onClick={() => versionInputRef.current?.click()}
            title={importLabel}
            type="button"
          >
            <IconUpload size={14} />
          </button>
          <input
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            data-testid="import-version-file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) onImportVersion(file);
            }}
            ref={versionInputRef}
            type="file"
          />
        </div>
        {images.length === 0 ? (
          <p className="ide-empty">{t("workspace.noVersions")}</p>
        ) : (
          <VersionTree
            activeVersionId={activeVersionId}
            approvedIds={approvedIds}
            currentIds={currentIds}
            disabled={disabled}
            images={images}
            onApprove={onApprove}
            onOpenVersion={onOpenVersion}
          />
        )}
      </div>
    </>
  );
}

/** A row's picture and the gap after it (`.ide-tree-item` in ide.css). */
const THUMBNAIL_WIDTH = 42;

function VersionTree({
  images,
  activeVersionId,
  approvedIds,
  currentIds,
  disabled,
  onApprove,
  onOpenVersion,
}: {
  images: DesignImage[];
  activeVersionId: string | null;
  approvedIds: Set<string>;
  currentIds: Set<string>;
  disabled: boolean;
  onApprove: (imageId: string) => void;
  onOpenVersion: (imageId: string) => void;
}) {
  const { t } = useTranslation();
  const ids = new Set(images.map((image) => image.id));
  const children = new Map<string | null, DesignImage[]>();
  for (const image of images) {
    // Versions hang under the one they were made from (head shell under its design, turnaround under its
    // front); roots are versions without a known parent.
    const parent = image.parent_id && ids.has(image.parent_id) ? image.parent_id : null;
    children.set(parent, [...(children.get(parent) ?? []), image]);
  }

  function renderNode(image: DesignImage, depth: number) {
    const kids = children.get(image.id) ?? [];
    const active = image.id === activeVersionId;
    const approveAction = active && !approvedIds.has(image.id) ? approveActionFor(image.role) : null;
    const paddingLeft = 6 + depth * 14;
    return (
      <li key={image.id}>
        <button
          className="ide-tree-item"
          data-active={active}
          onClick={() => onOpenVersion(image.id)}
          style={{ paddingLeft }}
          title={image.instructions || image.id}
          type="button"
        >
          <img alt="" src={image.url} />
          <span className="ide-tree-item-text">
            <span className="ide-tree-item-title">
              <span className="ide-tree-item-id">{image.id}</span>
              <span className="ide-badge">{t(`workspace.sources.${image.source}`)}</span>
              {approvedIds.has(image.id) ? (
                <span className="ide-badge" data-tone="success">
                  {t("workspace.approved")}
                </span>
              ) : currentIds.has(image.id) ? (
                <span className="ide-badge" data-tone="accent">
                  {t("workspace.current")}
                </span>
              ) : null}
            </span>
            <span className="ide-tree-item-sub">
              {t(`workspace.roles.${image.role}`)} · {image.width}×{image.height}
              {image.instructions ? ` · ${image.instructions}` : ""}
            </span>
          </span>
        </button>
        {approveAction ? (
          <div className="ide-tree-action">
            <span aria-hidden style={{ flexBasis: paddingLeft + THUMBNAIL_WIDTH }} />
            <button className="agent-button" disabled={disabled} onClick={() => onApprove(image.id)} type="button">
              <IconCheck size={14} />
              {t(approveAction === "approve_design" ? "agent.approveDesign" : "agent.approve")}
            </button>
          </div>
        ) : null}
        {kids.length ? <ul>{kids.map((kid) => renderNode(kid, depth + 1))}</ul> : null}
      </li>
    );
  }

  return <ul className="flex flex-col gap-0.5">{(children.get(null) ?? []).map((image) => renderNode(image, 0))}</ul>;
}
