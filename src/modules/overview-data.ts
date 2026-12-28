import {
  buildAnnotationIDQuery,
  createAnnotationRecord,
  getOverviewLibraryIDs,
  isReadableAttachment,
  sortFigureAnnotationRecords,
  type AnnotationRecord,
  type RuntimeAnnotationItem,
} from "./figure-annotations";

export type TextType = "highlight" | "underline" | "note" | "text";
export type TextField = "annotationText" | "annotationComment";
export interface EditableAnnotation extends AnnotationRecord {
  type: TextType | "image";
  text: string;
  editable: boolean;
}
export interface TextRecord extends EditableAnnotation {
  type: TextType;
}

export interface NoteRecord {
  id: number;
  key: string;
  dateAdded: string;
  dateModified: string;
  libraryID: number;
  collectionIDs: number[];
  title: string;
  parentTitle: string;
  html: string;
  editable: boolean;
}

export function canEditAnnotation(item: Zotero.Item) {
  const parent = item.parentItem;
  return Boolean(
    item.isAnnotation() &&
    !item.deleted &&
    !item.annotationIsExternal &&
    parent &&
    !parent.deleted &&
    !parent.topLevelItem?.deleted &&
    item.isEditable() &&
    parent.isEditable(),
  );
}

export function canEditCard(item: Zotero.Item) {
  if (item.isAnnotation()) return canEditAnnotation(item);
  return (
    item.isNote() &&
    !item.deleted &&
    !item.topLevelItem?.deleted &&
    item.isEditable()
  );
}

export type CardIdentity = Pick<AnnotationRecord, "id" | "key" | "libraryID">;

export async function changeCardItem(
  record: CardIdentity,
  change: { action: "add" | "remove"; tag: string } | { action: "trash" },
) {
  await Zotero.DB.executeTransaction(async () => {
    const item = await Zotero.Items.getAsync(record.id);
    if (
      !item ||
      item.key !== record.key ||
      item.libraryID !== record.libraryID ||
      !canEditCard(item)
    ) {
      throw new Error("Item is no longer editable");
    }
    if (change.action === "trash") {
      await Zotero.Items.trash(item.id);
      return;
    }
    const tag = change.tag.trim().normalize();
    if (!tag) return;
    if (change.action === "add") {
      // Preserve the type of an existing automatic tag.
      if (item.hasTag(tag)) return;
      item.addTag(tag, 0);
    } else if (!item.removeTag(tag)) {
      return;
    }
    await item.save({ skipSelect: true });
  });
  // Zotero Reader handles permanent deletion automatically, but a trash
  // notification alone does not remove a single annotation from an open PDF.
  if (change.action === "trash") {
    const item = Zotero.Items.get(record.id);
    if (item?.isAnnotation()) {
      for (const reader of Zotero.Reader._readers) {
        if (reader.itemID === item.parentItemID)
          reader.unsetAnnotations([record.key]);
      }
    }
  }
}

export function hasExcerpt(type: EditableAnnotation["type"]) {
  return type === "highlight" || type === "underline";
}

export function readTextRecord(item: Zotero.Item): TextRecord | null {
  if (!item.isAnnotation() || item.deleted || item.annotationIsExternal)
    return null;
  const type = item.annotationType;
  if (type === "image" || type === "ink") return null;
  const parent = item.parentItem;
  if (
    !parent ||
    parent.deleted ||
    parent.topLevelItem?.deleted ||
    !isReadableAttachment(parent)
  ) {
    return null;
  }
  return {
    ...createAnnotationRecord(item as unknown as RuntimeAnnotationItem),
    type,
    text: hasExcerpt(type) ? item.annotationText || "" : "",
    editable: canEditAnnotation(item),
  };
}

export async function collectTextAnnotations() {
  const libraries = await getOverviewLibraryIDs();
  if (!libraries.length) return [];
  const types = Zotero.Annotations;
  const query = buildAnnotationIDQuery(libraries, [
    types.ANNOTATION_TYPE_HIGHLIGHT,
    types.ANNOTATION_TYPE_UNDERLINE,
    types.ANNOTATION_TYPE_NOTE,
    types.ANNOTATION_TYPE_TEXT,
  ]);
  const ids = (await Zotero.DB.columnQueryAsync(
    query.sql,
    query.params,
  )) as number[];
  const items = await Zotero.Items.getAsync(ids);
  await Zotero.Items.loadDataTypes(items, [
    "annotation",
    "annotationDeferred",
    "tags",
  ]);
  const records: TextRecord[] = [];
  for (const item of items) {
    const record = readTextRecord(item);
    if (record) records.push(record);
  }
  return sortFigureAnnotationRecords(records);
}

export function readNoteRecord(note: Zotero.Item): NoteRecord | null {
  if (!note.isNote() || note.deleted) return null;
  const top = note.topLevelItem;
  if (!top || top.deleted) return null;
  return {
    id: note.id,
    key: note.key,
    dateAdded: note.dateAdded || "",
    dateModified: note.dateModified || "",
    libraryID: note.libraryID,
    collectionIDs: top.getCollections(),
    title: note.getNoteTitle(),
    parentTitle: note.parentItem ? top.getDisplayTitle() : "",
    html: note.getNote(),
    editable: canEditCard(note),
  };
}

export async function collectNotes() {
  const libraries = await getOverviewLibraryIDs();
  if (!libraries.length) return [];
  const ids = (await Zotero.DB.columnQueryAsync(
    "SELECT N.itemID FROM itemNotes N JOIN items I USING (itemID) " +
      "LEFT JOIN deletedItems D USING (itemID) WHERE D.itemID IS NULL " +
      `AND I.libraryID IN (${libraries.map(() => "?").join(",")}) ` +
      "ORDER BY I.dateModified DESC, I.itemID DESC",
    libraries,
  )) as number[];
  const items = await Zotero.Items.getAsync(ids);
  await Zotero.Items.loadDataTypes(items, ["note", "tags"]);
  const records: NoteRecord[] = [];
  for (const item of items) {
    const record = readNoteRecord(item);
    if (record) records.push(record);
  }
  return records;
}

export async function saveAnnotationField(
  record: EditableAnnotation,
  field: TextField,
  original: string,
  value: string,
) {
  const normalized = value.trim().normalize();
  return Zotero.DB.executeTransaction(async () => {
    const item = await Zotero.Items.getAsync(record.id);
    if (
      !item ||
      !canEditAnnotation(item) ||
      item.key !== record.key ||
      item.parentItemID !== record.attachmentID ||
      item.annotationType !== record.type ||
      (field === "annotationText" && !hasExcerpt(record.type))
    ) {
      throw new Error("Annotation is no longer editable");
    }
    const current = item[field] || "";
    if (current === normalized) return { saved: true, current };
    if (current !== original) return { saved: false, current };
    item[field] = normalized;
    await item.save({ skipSelect: true });
    return { saved: true, current: item[field] || "" };
  });
}

export async function saveNote(
  record: NoteRecord,
  original: string,
  html: string,
) {
  return Zotero.DB.executeTransaction(async () => {
    const item = await Zotero.Items.getAsync(record.id);
    if (
      !item ||
      !item.isNote() ||
      !canEditCard(item) ||
      item.key !== record.key ||
      item.libraryID !== record.libraryID
    ) {
      throw new Error("Note is no longer editable");
    }
    const current = item.getNote();
    if (current === html) return { saved: true, current };
    if (current !== original) return { saved: false, current };
    item.setNote(html);
    await item.save({ skipSelect: true });
    return { saved: true, current: item.getNote() };
  });
}
