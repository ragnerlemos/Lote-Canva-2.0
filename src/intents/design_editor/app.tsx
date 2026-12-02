/* eslint-disable formatjs/no-literal-string-in-jsx */
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  Alert,
  Button,
  EyeIcon,
  FileInput,
  MultilineInput,
  ArrowMultiDirectionalIcon,
  PencilIcon,
  PlusIcon,
  Rows,
  Select,
  Text,
  TextInput,
  TrashIcon,
  UndoIcon,
} from "@canva/app-ui-kit";
import {
  getCurrentPageMetadata,
  getDesignMetadata,
  openDesign,
  selection,
} from "@canva/design";
import type { DesignEditing, RichtextRange } from "@canva/design";
import readXlsxFile from "read-excel-file/browser";
import { useCallback, useEffect, useState, type ClipboardEvent } from "react";
import { useIntl } from "react-intl";
import * as styles from "styles/components.css";

type ProcessingScope = "current" | "all";
type PhraseStatus = "pending" | "done" | "error";
type MarkerField = {
  id: string;
  marker: string;
  label?: string;
  phrasesValue: string;
};
type PhraseProgress = {
  index: number;
  page: number;
  message: string;
};
type ProcessingTarget = MarkerField & {
  phrases: string[];
  offset: number;
};
type TextPreviewElement = {
  text: string;
  top: number;
  left: number;
  width: number;
  height: number;
  rotation: number;
  locked: boolean;
};
type PagePreview = {
  id: string;
  pageNumber: number;
  width: number;
  height: number;
  elements: TextPreviewElement[];
  dataRows: number[];
  replacements: number;
  skippedMatches: number;
  locked?: boolean;
  readError?: string;
};
type PreviewResult = {
  pages: PagePreview[];
  matchedCount: number;
  unmatchedPhrases: { marker: string; count: number }[];
  skippedMatches: number;
};
type UndoEdit = {
  index: number;
  original: string;
  replacement: string;
};
type UndoElement = {
  elementIndex: number;
  before: string;
  after: string;
  edits: UndoEdit[][];
};
type UndoPage = {
  pageIndex: number;
  elements: UndoElement[];
};
type UndoEntry = {
  pages: UndoPage[];
};

export const createPreviewPages = (
  pages: PagePreview[],
  targets: ProcessingTarget[],
  scope: ProcessingScope,
  currentPageId?: string,
): PreviewResult => {
  const phraseIndexes = new Map(targets.map((target) => [target.id, 0]));
  let matchedCount = 0;
  const preparedPages = pages.map((page) => {
    if (scope === "current" && page.id !== currentPageId) {
      return page;
    }
    const dataRows: number[] = [];
    let replacements = 0;
    let pageSkippedMatches = 0;
    return {
      ...page,
      elements: page.elements.map((element) => {
        if (isSkippedText(element.text, element.locked)) {
          if (targets.some((target) => element.text.includes(target.marker))) {
            pageSkippedMatches += 1;
          }
          return element;
        }
        let text = element.text;
        for (const target of targets) {
          let phraseIndex = phraseIndexes.get(target.id) ?? 0;
          while (phraseIndex < target.phrases.length && target.marker) {
            const index = text.indexOf(target.marker);
            if (index < 0) {
              break;
            }
            const replacement = target.phrases[phraseIndex];
            if (replacement === undefined) {
              break;
            }
            text =
              text.slice(0, index) +
              replacement +
              text.slice(index + target.marker.length);
            dataRows.push(phraseIndex + 1);
            replacements += 1;
            matchedCount += 1;
            phraseIndex += 1;
          }
          phraseIndexes.set(target.id, phraseIndex);
        }
        return { ...element, text };
      }),
      dataRows: Array.from(new Set(dataRows)).sort(
        (left, right) => left - right,
      ),
      replacements,
      skippedMatches: pageSkippedMatches,
    };
  });
  const unmatchedPhrases = targets.flatMap((target) => {
    const remaining =
      target.phrases.length - (phraseIndexes.get(target.id) ?? 0);
    return remaining > 0 ? [{ marker: target.marker, count: remaining }] : [];
  });
  const skippedMatches = preparedPages.reduce(
    (total, page) => total + page.skippedMatches,
    0,
  );
  return {
    pages: preparedPages,
    matchedCount,
    unmatchedPhrases,
    skippedMatches,
  };
};

export const parsePhrases = (value: string): string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

export const parseDelimitedRows = (
  value: string,
  delimiter: "," | "\t",
): string[][] => {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const content = value.replace(/^\uFEFF/, "");

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    if (character === '"') {
      if (quoted && content[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === delimiter && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((character === "\n" || character === "\r") && !quoted) {
      if (character === "\r" && content[index + 1] === "\n") {
        index += 1;
      }
      row.push(cell);
      if (row.some((value) => value.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = "";
    } else {
      cell += character;
    }
  }

  row.push(cell);
  if (row.some((value) => value.trim().length > 0)) {
    rows.push(row);
  }
  return rows;
};

export const mapImportedRowsToMarkers = (
  rows: string[][],
  fields: MarkerField[],
): Record<string, string> => {
  const normalizedRows = rows.filter((row) =>
    row.some((value) => value.trim().length > 0),
  );
  const firstRow = normalizedRows[0];
  if (!firstRow || fields.length === 0) {
    return {};
  }

  const headerIndexes = fields.map((field) =>
    firstRow.findIndex(
      (header) =>
        header.trim().toLocaleLowerCase() ===
        (field.label || field.marker).trim().toLocaleLowerCase(),
    ),
  );
  const hasHeaders = headerIndexes.every((columnIndex) => columnIndex >= 0);
  const dataRows = hasHeaders ? normalizedRows.slice(1) : normalizedRows;

  return Object.fromEntries(
    fields.map((field, index) => {
      const columnIndex = hasHeaders ? headerIndexes[index] : index;
      const values = dataRows
        .map((row) => row[columnIndex ?? -1]?.trim() ?? "")
        .filter((value) => value.length > 0);
      return [field.id, values.join("\n")];
    }),
  );
};

export const isSkippedText = (text: string, locked: boolean) =>
  locked || /[#@]/.test(text);

export const replaceMarkerOccurrences = (
  range: Pick<RichtextRange, "readPlaintext" | "replaceText">,
  marker: string,
  replacements: string[],
  onReplace?: (edit: UndoEdit) => void,
) => {
  if (!marker || replacements.length === 0) {
    return 0;
  }

  const plaintext = range.readPlaintext();
  const indices: number[] = [];
  let searchFrom = 0;
  while (searchFrom < plaintext.length) {
    const index = plaintext.indexOf(marker, searchFrom);
    if (index < 0) {
      break;
    }
    indices.push(index);
    searchFrom = index + marker.length;
  }

  const count = Math.min(indices.length, replacements.length);
  for (let index = count - 1; index >= 0; index -= 1) {
    const matchIndex = indices[index];
    const replacement = replacements[index];
    if (matchIndex === undefined || replacement === undefined) {
      continue;
    }
    onReplace?.({ index: matchIndex, original: marker, replacement });
    range.replaceText(
      { index: matchIndex, length: marker.length },
      replacement,
    );
  }
  return count;
};

export const restoreEditGroups = (
  range: Pick<RichtextRange, "replaceText">,
  editGroups: UndoEdit[][],
) => {
  for (
    let groupIndex = editGroups.length - 1;
    groupIndex >= 0;
    groupIndex -= 1
  ) {
    const group = editGroups[groupIndex];
    if (!group) {
      continue;
    }
    for (let editIndex = group.length - 1; editIndex >= 0; editIndex -= 1) {
      const edit = group[editIndex];
      if (!edit) {
        continue;
      }
      range.replaceText(
        { index: edit.index, length: edit.replacement.length },
        edit.original,
      );
    }
  }
};

export const App = () => {
  const intl = useIntl();
  const [scope, setScope] = useState<ProcessingScope>("all");
  const [selectedText, setSelectedText] = useState("");
  const [markerFields, setMarkerFields] = useState<MarkerField[]>([]);
  const [globalPhrases, setGlobalPhrases] = useState("");
  const [globalTargetId, setGlobalTargetId] = useState("");
  const [editingMarkerId, setEditingMarkerId] = useState<string>();
  const [draggingMarkerId, setDraggingMarkerId] = useState<string>();
  const [isTableOpen, setIsTableOpen] = useState(false);
  const [showSheetHelp, setShowSheetHelp] = useState(false);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewPages, setPreviewPages] = useState<PagePreview[]>([]);
  const [previewPageIndex, setPreviewPageIndex] = useState(0);
  const [previewSummary, setPreviewSummary] = useState<PreviewResult>();
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [undoEntry, setUndoEntry] = useState<UndoEntry>();
  const [undoing, setUndoing] = useState(false);
  const [phraseStatuses, setPhraseStatuses] = useState<PhraseStatus[]>([]);
  const [phraseProgress, setPhraseProgress] = useState<PhraseProgress[]>([]);
  const [pageCount, setPageCount] = useState<number>();
  const [currentPageNumber, setCurrentPageNumber] = useState<number>();
  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [dataMessage, setDataMessage] = useState("");

  const targets: ProcessingTarget[] = markerFields.map((field, index) => ({
    ...field,
    phrases: parsePhrases(field.phrasesValue),
    offset: markerFields
      .slice(0, index)
      .reduce(
        (total, previous) => total + parsePhrases(previous.phrasesValue).length,
        0,
      ),
  }));
  const totalPhrases = targets.reduce(
    (total, target) => total + target.phrases.length,
    0,
  );
  const replacedCount = phraseStatuses.filter(
    (status) => status === "done",
  ).length;
  const errorCount = phraseStatuses.filter(
    (status) => status === "error",
  ).length;

  useEffect(() => {
    let active = true;
    const unregister = selection.registerOnChange({
      scope: "richtext",
      onChange: async (event) => {
        if (event.count === 0) {
          setSelectedText("");
          return;
        }

        try {
          const draft = await event.read();
          const text =
            draft.contents
              .map((range) => range.readPlaintext())
              .find((value) => value.trim().length > 0) ?? "";
          if (active) {
            setSelectedText(text.trim());
          }
        } catch (cause) {
          if (active) {
            setError(
              `Não foi possível ler o texto selecionado.${cause instanceof Error ? ` ${cause.message}` : ""}`,
            );
          }
        }
      },
    });

    return () => {
      active = false;
      unregister();
    };
  }, []);

  const refreshPageSummary = useCallback(async () => {
    try {
      const [design, currentPage] = await Promise.all([
        getDesignMetadata(),
        getCurrentPageMetadata(),
      ]);
      const pages = Array.from(design.pageMetadata).filter(
        (page) => page.type === "absolute",
      );
      setPageCount(pages.length);
      const index = pages.findIndex(
        (page) =>
          page.type === "absolute" &&
          currentPage.type === "absolute" &&
          page.id === currentPage.id,
      );
      setCurrentPageNumber(index >= 0 ? index + 1 : undefined);
    } catch (cause) {
      setError(
        `${intl.formatMessage({
          defaultMessage: "Não foi possível carregar as páginas do design.",
          description: "Falha ao carregar o resumo das páginas",
        })}${cause instanceof Error ? ` ${cause.message}` : ""}`,
      );
    }
  }, [intl]);

  useEffect(() => {
    void refreshPageSummary();
  }, [refreshPageSummary]);

  const resetProcessingState = () => {
    setPhraseStatuses([]);
    setPhraseProgress([]);
    setProgress("");
    setFeedback("");
    setError("");
  };

  const onAddMarker = () => {
    const marker = selectedText.trim();
    if (!marker) {
      setError("Selecione um texto no design antes de adicionar o marcador.");
      return;
    }
    if (markerFields.some((field) => field.marker === marker)) {
      setError("Esse marcador já foi adicionado.");
      return;
    }

    setMarkerFields((fields) => [
      ...fields,
      { id: crypto.randomUUID(), marker, label: marker, phrasesValue: "" },
    ]);
    setSelectedText("");
    resetProcessingState();
  };

  const onChangePhrases = (id: string, phrasesValue: string) => {
    setMarkerFields((fields) =>
      fields.map((field) =>
        field.id === id ? { ...field, phrasesValue } : field,
      ),
    );
    resetProcessingState();
  };

  const onRemoveMarker = (id: string) => {
    setMarkerFields((fields) => fields.filter((field) => field.id !== id));
    if (globalTargetId === id) {
      setGlobalTargetId("");
    }
    if (editingMarkerId === id) {
      setEditingMarkerId(undefined);
    }
    resetProcessingState();
  };

  const onReorderMarker = (targetId: string) => {
    if (!draggingMarkerId || draggingMarkerId === targetId) {
      return;
    }
    setMarkerFields((fields) => {
      const sourceIndex = fields.findIndex(
        (field) => field.id === draggingMarkerId,
      );
      const targetIndex = fields.findIndex((field) => field.id === targetId);
      if (sourceIndex < 0 || targetIndex < 0) {
        return fields;
      }
      const reordered = [...fields];
      const [moved] = reordered.splice(sourceIndex, 1);
      if (moved) {
        reordered.splice(targetIndex, 0, moved);
      }
      return reordered;
    });
    setDraggingMarkerId(undefined);
    resetProcessingState();
  };

  const updatePhraseLine = (id: string, rowIndex: number, value: string) => {
    setMarkerFields((fields) =>
      fields.map((field) => {
        if (field.id !== id) {
          return field;
        }
        const lines = field.phrasesValue.split(/\r?\n/);
        while (lines.length <= rowIndex) {
          lines.push("");
        }
        lines[rowIndex] = value;
        return { ...field, phrasesValue: lines.join("\n") };
      }),
    );
    resetProcessingState();
  };

  const onPasteTable = (
    event: ClipboardEvent<HTMLElement>,
    startRow: number,
    startColumn: number,
  ) => {
    const pasted = event.clipboardData.getData("text/plain");
    if (!pasted.includes("\t") && !pasted.includes("\n")) {
      return;
    }
    event.preventDefault();
    const rows = pasted
      .replace(/\r/g, "")
      .replace(/\n$/, "")
      .split("\n")
      .map((row) => row.split("\t"));
    setMarkerFields((fields) =>
      fields.map((field, columnIndex) => {
        const pastedColumn = columnIndex - startColumn;
        if (pastedColumn < 0 || pastedColumn >= (rows[0]?.length ?? 0)) {
          return field;
        }
        const lines = field.phrasesValue.split(/\r?\n/);
        rows.forEach((row, rowIndex) => {
          const pastedValue = row[pastedColumn];
          if (pastedValue === undefined) {
            return;
          }
          const targetRow = startRow + rowIndex;
          while (lines.length <= targetRow) {
            lines.push("");
          }
          lines[targetRow] = pastedValue.trim();
        });
        return { ...field, phrasesValue: lines.join("\n") };
      }),
    );
    resetProcessingState();
  };

  const tableRowCount = Math.max(
    1,
    ...markerFields.map((field) => field.phrasesValue.split(/\r?\n/).length),
  );
  const getPhraseLine = (field: MarkerField, rowIndex: number) =>
    field.phrasesValue.split(/\r?\n/).at(rowIndex)?.trim() ?? "";

  const onAssignGlobalPhrases = () => {
    if (!globalTargetId || parsePhrases(globalPhrases).length === 0) {
      return;
    }
    onChangePhrases(globalTargetId, globalPhrases);
    setDataMessage("Frases atribuídas ao marcador selecionado.");
  };

  const onImportRows = (rows: string[][]) => {
    const mapped = mapImportedRowsToMarkers(rows, markerFields);
    const importedCount = Object.values(mapped).filter(Boolean).length;
    if (importedCount === 0) {
      setError(
        "O arquivo não contém dados nas colunas correspondentes aos marcadores.",
      );
      return;
    }
    setMarkerFields((fields) =>
      fields.map((field) => ({
        ...field,
        phrasesValue: mapped[field.id] ?? "",
      })),
    );
    setDataMessage(
      `${rows.length} linha(s) importada(s) para ${importedCount} campo(s).`,
    );
    setError("");
    resetProcessingState();
  };

  const onImportFiles = async (files: File[]) => {
    const file = files[0];
    if (!file) {
      return;
    }
    setError("");
    setDataMessage(`Lendo ${file.name}...`);
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      let rows: string[][];
      if (extension === "xlsx") {
        const workbookRows = await readXlsxFile(file);
        const firstSheet = workbookRows[0];
        if (!firstSheet) {
          throw new Error("A planilha não contém abas para importar.");
        }
        rows = firstSheet.data.map((row) =>
          row.map((cell) =>
            cell instanceof Date
              ? cell.toLocaleDateString()
              : String(cell ?? ""),
          ),
        );
      } else if (extension === "csv" || extension === "tsv") {
        const contents = await file.text();
        const delimiter =
          extension === "tsv" || contents.split(/\r?\n/, 1)[0]?.includes("\t")
            ? "\t"
            : ",";
        rows = parseDelimitedRows(contents, delimiter);
      } else {
        throw new Error("Formato não suportado. Use XLSX, CSV ou TSV.");
      }
      onImportRows(rows);
    } catch (cause) {
      setError(
        `Não foi possível importar ${file.name}.${cause instanceof Error ? ` ${cause.message}` : ""}`,
      );
      setDataMessage("");
    }
  };

  const onOpenPreview = async () => {
    setError("");
    if (markerFields.length === 0) {
      setError("Adicione um marcador antes de abrir a prévia.");
      return;
    }
    if (targets.every((target) => target.phrases.length === 0)) {
      setError("Adicione frases ou dados à tabela para visualizar as páginas.");
      return;
    }
    setLoadingPreview(true);
    try {
      const [currentPage, design] = await Promise.all([
        getCurrentPageMetadata(),
        getDesignMetadata(),
      ]);
      const pageMetadata = Array.from(design.pageMetadata).filter(
        (page) => page.type === "absolute",
      );
      const pages: PagePreview[] = [];
      await openDesign({ type: "all_pages" }, async (session) => {
        const pageRefs = session.pageRefs
          .toArray()
          .filter((page) => page.type === "absolute");
        for (let pageIndex = 0; pageIndex < pageRefs.length; pageIndex += 1) {
          const pageRef = pageRefs[pageIndex];
          if (!pageRef || pageRef.type !== "absolute") {
            continue;
          }
          const metadata = pageMetadata[pageIndex];
          const fallbackPage: PagePreview = {
            id:
              metadata?.type === "absolute" && metadata.id
                ? metadata.id
                : `preview-page-${pageIndex + 1}`,
            pageNumber: pageIndex + 1,
            width:
              metadata?.type === "absolute"
                ? (metadata.dimensions?.width ?? 1080)
                : 1080,
            height:
              metadata?.type === "absolute"
                ? (metadata.dimensions?.height ?? 1080)
                : 1080,
            elements: [],
            dataRows: [],
            replacements: 0,
            skippedMatches: 0,
          };
          if (pageRef.locked) {
            pages.push({ ...fallbackPage, locked: true });
            continue;
          }

          let pageRead = false;
          try {
            const response = await session.helpers.openPage(
              pageRef,
              async ({ page }) => {
                if (page.type !== "absolute") {
                  return;
                }
                pageRead = true;
                const dimensions = page.dimensions;
                pages.push({
                  ...fallbackPage,
                  id: page.id,
                  width: dimensions?.width ?? fallbackPage.width,
                  height: dimensions?.height ?? fallbackPage.height,
                  elements: page.elements
                    .toArray()
                    .filter((element) => element.type === "text")
                    .map((element) => ({
                      text: element.text.readPlaintext(),
                      top: element.top,
                      left: element.left,
                      width: element.width,
                      height: element.height,
                      rotation: element.rotation,
                      locked: element.locked,
                    })),
                });
              },
            );
            if (response.status === "skipped" || !pageRead) {
              pages.push({
                ...fallbackPage,
                readError:
                  "O Canva não permitiu ler esta página para a prévia.",
              });
            }
          } catch (cause) {
            pages.push({
              ...fallbackPage,
              readError:
                cause instanceof Error
                  ? cause.message
                  : "Falha desconhecida ao ler esta página.",
            });
          }
        }
      });
      if (pages.length === 0) {
        throw new Error("Não foi possível carregar páginas para visualizar.");
      }
      const result = createPreviewPages(
        pages,
        targets,
        scope,
        currentPage.type === "absolute" ? currentPage.id : undefined,
      );
      setPreviewSummary(result);
      setPreviewPages(result.pages);
      const currentIndex = result.pages.findIndex(
        (page) => currentPage.type === "absolute" && page.id === currentPage.id,
      );
      setPreviewPageIndex(currentIndex >= 0 ? currentIndex : 0);
      setIsPreviewOpen(true);
    } catch (cause) {
      setError(
        `Não foi possível gerar a prévia.${cause instanceof Error ? ` ${cause.message}` : ""}`,
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  const onUndo = async () => {
    if (!undoEntry || undoing) {
      return;
    }
    setError("");
    setFeedback("");
    setUndoing(true);
    let restored = 0;
    let changedButNotRestored = 0;
    try {
      await openDesign({ type: "all_pages" }, async (session) => {
        const pageRefs = session.pageRefs
          .toArray()
          .filter((page) => page.type === "absolute");
        for (const undoPage of undoEntry.pages) {
          const pageRef = pageRefs[undoPage.pageIndex];
          if (!pageRef || pageRef.type !== "absolute") {
            changedButNotRestored += undoPage.elements.length;
            continue;
          }
          let pageRestored = 0;
          await session.helpers.openPage(pageRef, async ({ page }) => {
            if (page.type !== "absolute") {
              return;
            }
            const elements = page.elements.toArray();
            for (const saved of undoPage.elements) {
              const element = elements[saved.elementIndex];
              if (
                !element ||
                element.type !== "text" ||
                element.text.readPlaintext() !== saved.after
              ) {
                changedButNotRestored += 1;
                continue;
              }
              restoreEditGroups(element.text, saved.edits);
              pageRestored += 1;
            }
          });
          if (pageRestored > 0) {
            await session.sync();
            restored += pageRestored;
          }
        }
      });
      setUndoEntry(undefined);
      setPhraseStatuses([]);
      setPhraseProgress([]);
      setProgress("");
      await refreshPageSummary();
      setFeedback(
        changedButNotRestored > 0
          ? `${restored} texto(s) desfeito(s). ${changedButNotRestored} não foram alterados porque o conteúdo mudou após o processamento.`
          : `${restored} texto(s) restaurado(s) ao conteúdo original.`,
      );
    } catch (cause) {
      setError(
        `Não foi possível desfazer completamente.${cause instanceof Error ? ` ${cause.message}` : ""}`,
      );
    } finally {
      setUndoing(false);
    }
  };

  const onProcess = async () => {
    if (processing) {
      return;
    }
    setError("");
    setFeedback("");
    setProgress("");
    setPhraseProgress([]);

    if (markerFields.length === 0) {
      setError(
        "Selecione um texto no design e adicione pelo menos um marcador.",
      );
      return;
    }

    const targetsToProcess = targets.filter(
      (target) => target.phrases.length > 0,
    );
    if (targetsToProcess.length === 0) {
      setError("Cole as frases, uma por linha, em pelo menos um marcador.");
      return;
    }

    setProcessing(true);
    const phraseCount = targetsToProcess.reduce(
      (total, target) => total + target.phrases.length,
      0,
    );
    const statuses: PhraseStatus[] = Array.from(
      { length: phraseCount },
      () => "pending",
    );
    setPhraseStatuses(statuses);

    try {
      setProgress("Preparando páginas.");
      const [design, currentPage] = await Promise.all([
        getDesignMetadata(),
        getCurrentPageMetadata(),
      ]);
      const pages = Array.from(design.pageMetadata).filter(
        (page) => page.type === "absolute",
      );
      setPageCount(pages.length);
      const currentIndex = pages.findIndex(
        (page) => currentPage.type === "absolute" && page.id === currentPage.id,
      );
      if (scope === "current" && currentIndex < 0) {
        throw new Error("Não foi possível identificar a página atual.");
      }

      const phraseOffsets = new Map<string, number>();
      let nextOffset = 0;
      for (const target of targetsToProcess) {
        phraseOffsets.set(target.id, nextOffset);
        nextOffset += target.phrases.length;
      }
      const nextPhraseIndexes = new Map(
        targetsToProcess.map((target) => [target.id, 0]),
      );
      const completedProgress: PhraseProgress[] = [];
      const undoPages: UndoPage[] = [];
      let skippedTextCount = 0;

      const applyToPage = (page: DesignEditing.Page) => {
        const applied: number[] = [];
        const undoElements: UndoElement[] = [];
        if (page.type !== "absolute" || page.locked) {
          return { applied, undoElements };
        }

        const elements = page.elements.toArray();
        for (
          let elementIndex = 0;
          elementIndex < elements.length;
          elementIndex += 1
        ) {
          const element = elements[elementIndex];
          if (!element || element.type !== "text") {
            continue;
          }
          const originalText = element.text.readPlaintext();
          if (isSkippedText(originalText, element.locked)) {
            if (
              targetsToProcess.some((target) =>
                originalText.includes(target.marker),
              )
            ) {
              skippedTextCount += 1;
            }
            continue;
          }

          const editGroups: UndoEdit[][] = [];
          for (const target of targetsToProcess) {
            const phraseIndex = nextPhraseIndexes.get(target.id) ?? 0;
            if (phraseIndex >= target.phrases.length) {
              continue;
            }
            const replacements = target.phrases.slice(phraseIndex);
            const edits: UndoEdit[] = [];
            const replaced = replaceMarkerOccurrences(
              element.text,
              target.marker,
              replacements,
              (edit) => edits.push(edit),
            );
            if (edits.length > 0) {
              editGroups.push(edits);
            }
            for (let occurrence = 0; occurrence < replaced; occurrence += 1) {
              applied.push(
                (phraseOffsets.get(target.id) ?? 0) + phraseIndex + occurrence,
              );
            }
            nextPhraseIndexes.set(target.id, phraseIndex + replaced);
          }
          if (editGroups.length > 0) {
            undoElements.push({
              elementIndex,
              before: originalText,
              after: element.text.readPlaintext(),
              edits: editGroups,
            });
          }
        }
        return { applied, undoElements };
      };

      const recordApplied = (
        applied: number[],
        pageNumber: number,
        failure?: string,
      ) => {
        for (const index of applied) {
          statuses[index] = failure ? "error" : "done";
          completedProgress.push({
            index,
            page: pageNumber,
            message: failure
              ? `Falha ao sincronizar: ${failure}`
              : "Substituída",
          });
        }
      };

      setProgress("Substituindo textos.");
      if (scope === "current") {
        await openDesign({ type: "current_page" }, async (session) => {
          const { applied, undoElements } = applyToPage(session.page);
          if (applied.length > 0) {
            try {
              await session.sync();
              recordApplied(applied, currentIndex + 1);
              undoPages.push({
                pageIndex: currentIndex,
                elements: undoElements,
              });
            } catch (cause) {
              recordApplied(
                applied,
                currentIndex + 1,
                cause instanceof Error ? cause.message : "falha desconhecida",
              );
            }
          }
        });
      } else {
        await openDesign({ type: "all_pages" }, async (session) => {
          const pageRefs = session.pageRefs
            .toArray()
            .filter((page) => page.type === "absolute");
          for (
            let pageIndex = 0;
            pageIndex < pageRefs.length &&
            targetsToProcess.some(
              (target) =>
                (nextPhraseIndexes.get(target.id) ?? 0) < target.phrases.length,
            );
            pageIndex += 1
          ) {
            const pageRef = pageRefs[pageIndex];
            if (!pageRef || pageRef.type !== "absolute" || pageRef.locked) {
              continue;
            }
            let pageChanges = {
              applied: [] as number[],
              undoElements: [] as UndoElement[],
            };
            try {
              const response = await session.helpers.openPage(
                pageRef,
                async ({ page }) => {
                  pageChanges = applyToPage(page);
                },
              );
              if (response.status === "skipped") {
                continue;
              }
              if (pageChanges.applied.length > 0) {
                await session.sync();
                recordApplied(pageChanges.applied, pageIndex + 1);
                undoPages.push({
                  pageIndex,
                  elements: pageChanges.undoElements,
                });
              }
            } catch (cause) {
              recordApplied(
                pageChanges.applied,
                pageIndex + 1,
                cause instanceof Error ? cause.message : "falha desconhecida",
              );
            }
          }
        });
      }

      const unmatched: PhraseProgress[] = [];
      for (const target of targetsToProcess) {
        const offset = phraseOffsets.get(target.id) ?? 0;
        const nextIndex = nextPhraseIndexes.get(target.id) ?? 0;
        for (
          let phraseIndex = nextIndex;
          phraseIndex < target.phrases.length;
          phraseIndex += 1
        ) {
          const index = offset + phraseIndex;
          statuses[index] = "error";
          unmatched.push({
            index,
            page: 0,
            message: "Marcador não encontrado em texto editável.",
          });
        }
      }

      const allProgress = [...completedProgress, ...unmatched].sort(
        (left, right) => left.index - right.index,
      );
      setPhraseProgress(allProgress);
      setPhraseStatuses(statuses);
      if (undoPages.length > 0) {
        setUndoEntry({ pages: undoPages });
      }
      await refreshPageSummary();

      const completedCount = statuses.filter(
        (status) => status === "done",
      ).length;
      const failureCount = statuses.filter(
        (status) => status === "error",
      ).length;
      setFeedback(
        `${completedCount} de ${phraseCount} frase(s) substituída(s). ${skippedTextCount} elemento(s) bloqueado(s) ou com #/@ ignorado(s).`,
      );
      if (failureCount > 0) {
        setError(
          `${failureCount} frase(s) não foram aplicadas: confira se o marcador existe em textos editáveis nas páginas selecionadas.`,
        );
      }
      setProgress("Processamento concluído.");
    } catch (cause) {
      setError(
        `${intl.formatMessage({
          defaultMessage: "Falha no processamento.",
          description: "Erro durante a substituição em lote",
        })}${cause instanceof Error ? ` ${cause.message}` : ""}`,
      );
      setPhraseStatuses(statuses);
    } finally {
      setProcessing(false);
    }
  };

  const activePreviewPage = previewPages[previewPageIndex];

  return (
    <div className={styles.scrollContainer}>
      <Rows spacing="2u">
        <Text>
          {intl.formatMessage({
            defaultMessage: "Substituição de frases",
            description: "Título da configuração da substituição em lote",
          })}
        </Text>

        <Rows spacing="1u">
          <Text>Onde aplicar</Text>
          <Select<ProcessingScope>
            value={scope}
            onChange={setScope}
            options={[
              {
                value: "current",
                label: intl.formatMessage({
                  defaultMessage: "Página atual",
                  description: "Escopo de substituição na página atual",
                }),
              },
              {
                value: "all",
                label: intl.formatMessage({
                  defaultMessage: "Todas as páginas",
                  description: "Escopo de substituição em todas as páginas",
                }),
              },
            ]}
            stretch
          />

          <Text>Frases (rascunho global)</Text>
          <Text>
            Você pode colar as frases agora, antes de selecionar o marcador.
            Elas só serão usadas depois de atribuí-las a um campo.
          </Text>
          <MultilineInput
            id="global-phrases"
            autoGrow
            minRows={3}
            maxRows={8}
            value={globalPhrases}
            onChange={(value) => {
              setGlobalPhrases(value);
              setDataMessage("");
            }}
            placeholder="Cole uma frase por linha..."
          />
          {markerFields.length > 0 && (
            <div className={styles.assignPhrases}>
              <Select<string>
                value={globalTargetId}
                onChange={setGlobalTargetId}
                options={[
                  {
                    value: "",
                    label: intl.formatMessage({
                      defaultMessage: "Selecione o marcador de destino",
                      description: "Opção vazia no destino das frases",
                    }),
                  },
                  ...markerFields.map((field, index) => ({
                    value: field.id,
                    label:
                      field.label ||
                      intl.formatMessage(
                        {
                          defaultMessage: "Marcador {number}",
                          description: "Opção de marcador para atribuir frases",
                        },
                        { number: index + 1 },
                      ),
                  })),
                ]}
                stretch
              />
              <Button
                variant="secondary"
                onClick={onAssignGlobalPhrases}
                disabled={
                  !globalTargetId || parsePhrases(globalPhrases).length === 0
                }
                stretch
              >
                ATRIBUIR AO MARCADOR
              </Button>
            </div>
          )}
          {dataMessage && <Text>{dataMessage}</Text>}

          <Text>Marcadores e campos</Text>
          <Text>
            Selecione um texto no design e adicione-o como marcador. Arraste os
            campos para mudar a ordem.
          </Text>
          {selectedText && <Text>Texto selecionado: {selectedText}</Text>}
          <Button
            variant="secondary"
            icon={() => <PlusIcon />}
            onClick={onAddMarker}
            disabled={!selectedText || processing}
            stretch
          >
            ADICIONAR MARCADOR
          </Button>

          {markerFields.length === 0 && (
            <Text>
              Nenhum marcador adicionado. Selecione um texto no design.
            </Text>
          )}

          {markerFields.map((field, fieldIndex) => {
            const fieldPhrases = parsePhrases(field.phrasesValue);
            return (
              <div
                className={styles.markerField}
                key={field.id}
                draggable={!processing}
                onDragStart={() => setDraggingMarkerId(field.id)}
                onDragOver={(event) => event.preventDefault()}
                onDrop={() => onReorderMarker(field.id)}
                onDragEnd={() => setDraggingMarkerId(undefined)}
              >
                <div className={styles.markerHeader}>
                  {editingMarkerId === field.id ? (
                    <TextInput
                      value={field.label ?? field.marker}
                      onChange={(label) =>
                        setMarkerFields((fields) =>
                          fields.map((item) =>
                            item.id === field.id ? { ...item, label } : item,
                          ),
                        )
                      }
                      placeholder="Nome do campo"
                    />
                  ) : (
                    <Text>
                      {fieldIndex + 1}. {field.label || field.marker}
                    </Text>
                  )}
                  <div className={styles.markerActions}>
                    <Button
                      variant="tertiary"
                      ariaLabel={`Arrastar marcador ${fieldIndex + 1}`}
                      tooltipLabel="Arraste para reordenar"
                      icon={() => <ArrowMultiDirectionalIcon />}
                      disabled={processing}
                    />
                    <Button
                      variant="tertiary"
                      ariaLabel={`Editar nome do marcador ${fieldIndex + 1}`}
                      tooltipLabel="Editar nome"
                      icon={() => <PencilIcon />}
                      onClick={() =>
                        setEditingMarkerId((id) =>
                          id === field.id ? undefined : field.id,
                        )
                      }
                      disabled={processing}
                    />
                    <Button
                      variant="tertiary"
                      ariaLabel={`Excluir marcador ${fieldIndex + 1}`}
                      tooltipLabel="Excluir marcador"
                      icon={() => <TrashIcon />}
                      onClick={() => onRemoveMarker(field.id)}
                      disabled={processing}
                    />
                  </div>
                </div>
                <Text>Texto vinculado: {field.marker}</Text>
                <Text>Frases deste marcador, uma por linha</Text>
                <MultilineInput
                  id={`phrases-${field.id}`}
                  autoGrow
                  minRows={3}
                  maxRows={10}
                  value={field.phrasesValue}
                  onChange={(value) => onChangePhrases(field.id, value)}
                  placeholder="Cole uma frase por linha..."
                />
                <Text>Frases identificadas: {fieldPhrases.length}</Text>
              </div>
            );
          })}
        </Rows>

        <Rows spacing="1u">
          <Text>Fonte de dados</Text>
          <div className={styles.sourceButtons}>
            <Button
              variant="secondary"
              onClick={() => {
                setIsTableOpen(true);
                setShowSheetHelp(false);
                setDataMessage("");
              }}
              disabled={markerFields.length === 0}
              stretch
            >
              IMPORTAR PLANILHA (XLSX, CSV, TSV)
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setIsTableOpen(true);
                setShowSheetHelp(false);
                setDataMessage("");
              }}
              disabled={markerFields.length === 0}
              stretch
            >
              INSERIR DADOS MANUALMENTE
            </Button>
            <Button
              variant="secondary"
              onClick={() => {
                setIsTableOpen(true);
                setShowSheetHelp(true);
                setDataMessage("");
              }}
              disabled={markerFields.length === 0}
              stretch
            >
              GOOGLE SHEETS
            </Button>
          </div>
        </Rows>

        {currentPageNumber !== undefined && (
          <Text>
            Página atual: {currentPageNumber} de {pageCount ?? "-"}
          </Text>
        )}
        {progress && <Text>{progress}</Text>}
        {phraseProgress.map((item) => (
          <Text key={item.index}>
            #{item.index + 1}
            {item.page > 0 ? ` — Página ${item.page}` : ""} — {item.message}
          </Text>
        ))}
        {processing && <Text>PROCESSANDO...</Text>}
        {error && (
          <Alert tone="critical" title="Erro">
            {error}
          </Alert>
        )}
        {feedback && (
          <Alert tone={errorCount > 0 ? "warn" : "positive"} title="Resultado">
            {feedback}
          </Alert>
        )}

        <div className={styles.actionButtons}>
          <Button
            variant="primary"
            onClick={() => void onProcess()}
            disabled={
              processing || totalPhrases === 0 || markerFields.length === 0
            }
            stretch
          >
            {scope === "current"
              ? "PROCESSAR PÁGINA ATUAL"
              : "PROCESSAR TODAS AS PÁGINAS"}
          </Button>
          <Button
            variant="secondary"
            ariaLabel="Desfazer último processamento"
            tooltipLabel="Desfazer último processamento"
            icon={() => <UndoIcon />}
            onClick={() => void onUndo()}
            disabled={!undoEntry || undoing || processing}
          />
        </div>
        <Button
          variant="secondary"
          icon={() => <EyeIcon />}
          onClick={() => void onOpenPreview()}
          loading={loadingPreview}
          disabled={processing}
          stretch
        >
          PRÉ-VISUALIZAÇÃO
        </Button>

        <Text>
          Páginas: {pageCount ?? "-"} · Frases: {totalPhrases} · Substituídas:{" "}
          {replacedCount} · Não encontradas: {errorCount}
        </Text>
      </Rows>

      {isTableOpen && markerFields.length > 0 && (
        <div
          className={styles.dataModalOverlay}
          role="dialog"
          aria-modal="true"
          aria-label={
            showSheetHelp ? "Importar Google Sheets" : "Adicionar dados"
          }
        >
          <div className={styles.dataModal}>
            <header className={styles.dataModalHeader}>
              <Button variant="tertiary" onClick={() => setIsTableOpen(false)}>
                CANCELAR
              </Button>
              <Text>
                {showSheetHelp
                  ? "Google Sheets — colar dados"
                  : "Adicionar dados"}
              </Text>
              <Button variant="secondary" onClick={() => setIsTableOpen(false)}>
                PRONTO
              </Button>
            </header>
            <main className={styles.dataModalBody}>
              <div className={styles.dataSourceHelp}>
                <Text>
                  {showSheetHelp
                    ? "Copie as células no Google Sheets e cole na primeira célula da tabela. A conexão direta com a conta Google não está disponível neste app."
                    : "Edite os valores manualmente ou importe uma planilha do seu dispositivo."}
                </Text>
              </div>
              {dataMessage && <Text>{dataMessage}</Text>}
              <div className={styles.tableScroll}>
                <table className={styles.dataTable}>
                  <thead>
                    <tr>
                      <th scope="col">#</th>
                      {markerFields.map((field, index) => (
                        <th key={field.id} scope="col">
                          {field.label ||
                            intl.formatMessage(
                              {
                                defaultMessage: "Campo {number}",
                                description: "Título da coluna de dados",
                              },
                              { number: index + 1 },
                            )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: tableRowCount }, (_, rowIndex) => (
                      <tr key={rowIndex}>
                        <th scope="row">{rowIndex + 1}</th>
                        {markerFields.map((field, columnIndex) => (
                          <td key={field.id}>
                            <div
                              onPaste={(event) =>
                                onPasteTable(event, rowIndex, columnIndex)
                              }
                            >
                              <TextInput
                                value={getPhraseLine(field, rowIndex)}
                                onChange={(value) =>
                                  updatePhraseLine(field.id, rowIndex, value)
                                }
                              />
                            </div>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className={styles.dataTableActions}>
                <Button
                  variant="secondary"
                  icon={() => <PlusIcon />}
                  onClick={() =>
                    setMarkerFields((fields) =>
                      fields.map((field) => ({
                        ...field,
                        phrasesValue: `${field.phrasesValue}\n`,
                      })),
                    )
                  }
                >
                  ADICIONAR LINHA
                </Button>
                <Button
                  variant="secondary"
                  icon={() => <PlusIcon />}
                  onClick={onAddMarker}
                  disabled={!selectedText || processing}
                >
                  ADICIONAR COLUNA DE TEXTO
                </Button>
                <Button variant="secondary" disabled>
                  ADICIONAR IMAGEM DA GALERIA
                </Button>
              </div>
              <Text>
                Inserção de imagens da galeria não é suportada pela API pública
                do Canva disponível para este app.
              </Text>
              {error && (
                <Alert tone="critical" title="Erro ao importar">
                  {error}
                </Alert>
              )}
            </main>
            <footer className={styles.dataModalFooter}>
              <Button
                variant="tertiary"
                onClick={() => {
                  setMarkerFields((fields) =>
                    fields.map((field) => ({ ...field, phrasesValue: "" })),
                  );
                  setDataMessage("Tabela limpa.");
                  resetProcessingState();
                }}
              >
                LIMPAR TABELA
              </Button>
              <FileInput
                accept={[".xlsx", ".csv", ".tsv"]}
                onDropAcceptedFiles={(files) => void onImportFiles(files)}
                onDropRejectedFiles={() =>
                  setError("Selecione um arquivo XLSX, CSV ou TSV.")
                }
                stretchButton
              />
              <Text>Tipos aceitos: XLSX, CSV e TSV</Text>
            </footer>
          </div>
        </div>
      )}

      {isPreviewOpen && activePreviewPage && previewSummary && (
        <div
          className={styles.previewOverlay}
          role="dialog"
          aria-modal="true"
          aria-label="Pré-visualização do resultado"
        >
          <div className={styles.previewTopBar}>
            <Button variant="secondary" onClick={() => setIsPreviewOpen(false)}>
              FECHAR
            </Button>
            <div className={styles.previewHeading}>
              <Text>Prévia do resultado</Text>
              <Text>
                {previewSummary.matchedCount} substituição(ões) ·{" "}
                {previewSummary.unmatchedPhrases.reduce(
                  (total, item) => total + item.count,
                  0,
                )}{" "}
                linha(s) sem página/ocorrência
              </Text>
            </div>
            <span />
          </div>
          <div className={styles.previewCanvasArea}>
            <div className={styles.previewContent}>
              <Text>
                Página {activePreviewPage.pageNumber} de {previewPages.length}
                {activePreviewPage.dataRows.length > 0
                  ? ` · Dados da linha ${activePreviewPage.dataRows.map((row) => `#${row}`).join(", ")}`
                  : " · Nenhuma linha de dados aplicada nesta página"}
              </Text>
              {activePreviewPage.locked && (
                <Alert tone="warn" title="Página bloqueada">
                  O Canva não permite ler o conteúdo desta página para a prévia.
                </Alert>
              )}
              {activePreviewPage.readError && (
                <Alert tone="critical" title="Página indisponível">
                  {activePreviewPage.readError}
                </Alert>
              )}
              {previewSummary.unmatchedPhrases.length > 0 && (
                <Alert tone="warn" title="Linhas sem correspondência">
                  {previewSummary.unmatchedPhrases
                    .map(
                      (item) =>
                        `${item.count} linha(s) do marcador "${item.marker}" não têm página/ocorrência correspondente.`,
                    )
                    .join(" ")}
                </Alert>
              )}
              {previewSummary.skippedMatches > 0 && (
                <Alert tone="warn" title="Textos ignorados">
                  {previewSummary.skippedMatches} texto(s) com #/@ ou bloqueados
                  foram mantidos sem alteração.
                </Alert>
              )}
              {activePreviewPage.replacements === 0 &&
                !activePreviewPage.locked &&
                !activePreviewPage.readError && (
                  <Text>
                    Nenhum marcador com dados foi substituído nesta página.
                    Confira o marcador, as frases e o escopo.
                  </Text>
                )}
              <div
                className={styles.previewCanvas}
                style={{
                  aspectRatio: `${activePreviewPage.width} / ${activePreviewPage.height}`,
                }}
              >
                {activePreviewPage.elements.map((element, index) => (
                  <div
                    key={`${index}-${element.left}-${element.top}`}
                    className={styles.previewTextElement}
                    style={{
                      left: `${(element.left / activePreviewPage.width) * 100}%`,
                      top: `${(element.top / activePreviewPage.height) * 100}%`,
                      width: `${(element.width / activePreviewPage.width) * 100}%`,
                      height: `${(element.height / activePreviewPage.height) * 100}%`,
                      transform: `rotate(${element.rotation}deg)`,
                    }}
                  >
                    {element.text}
                  </div>
                ))}
              </div>
            </div>
          </div>
          <div className={styles.previewFooter}>
            <Button
              variant="secondary"
              ariaLabel="Página anterior"
              tooltipLabel="Página anterior"
              icon={() => <ArrowLeftIcon />}
              onClick={() =>
                setPreviewPageIndex((index) => Math.max(0, index - 1))
              }
              disabled={previewPageIndex === 0}
            />
            <Text>
              Página {activePreviewPage.pageNumber} de {previewPages.length} ·{" "}
              {activePreviewPage.replacements} substituição(ões)
            </Text>
            <Button
              variant="secondary"
              ariaLabel="Próxima página"
              tooltipLabel="Próxima página"
              icon={() => <ArrowRightIcon />}
              onClick={() =>
                setPreviewPageIndex((index) =>
                  Math.min(previewPages.length - 1, index + 1),
                )
              }
              disabled={previewPageIndex >= previewPages.length - 1}
            />
          </div>
        </div>
      )}
    </div>
  );
};
