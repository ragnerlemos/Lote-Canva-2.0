import { screen } from "@testing-library/react";
import {
  getCurrentPageMetadata,
  getDesignMetadata,
  selection,
} from "@canva/design";
import {
  App,
  createPreviewPages,
  isSkippedText,
  mapImportedRowsToMarkers,
  parseDelimitedRows,
  parsePhrases,
  replaceMarkerOccurrences,
  restoreEditGroups,
} from "src/intents/design_editor/app";
import { renderInTestProvider } from "src/utils/test_render";

describe("Lote Canva Tests", () => {
  beforeEach(() => {
    jest.mocked(selection.registerOnChange).mockReturnValue(() => {});
    jest.mocked(getDesignMetadata).mockResolvedValue({
      pageMetadata: [],
      durationInSeconds: 0,
    });
    jest.mocked(getCurrentPageMetadata).mockResolvedValue({
      type: "absolute",
    });
  });

  it("shows marker selection, phrase lists, and processing scope", async () => {
    renderInTestProvider(<App />);
    await screen.findByText((content) => content.startsWith("Páginas: 0"));
    expect(screen.getByText("Marcadores e campos")).not.toBeNull();
    expect(screen.getByText("Onde aplicar")).not.toBeNull();
    expect(
      screen.getByText(
        "Selecione um texto no design e adicione-o como marcador. Arraste os campos para mudar a ordem.",
      ),
    ).not.toBeNull();
    expect(
      screen.getByText(
        "Nenhum marcador adicionado. Selecione um texto no design.",
      ),
    ).not.toBeNull();
    expect(
      screen.queryByText("Como identificar o texto a substituir"),
    ).toBeNull();
    expect(
      screen
        .getByRole("button", {
          name: "ADICIONAR MARCADOR",
        })
        .getAttribute("aria-disabled"),
    ).toBe("true");
    expect(screen.getByText("Frases (rascunho global)")).not.toBeNull();
    expect(screen.queryAllByRole("textbox")).toHaveLength(1);
    expect(
      screen.getByRole("button", { name: "PROCESSAR TODAS AS PÁGINAS" }),
    ).toBeDefined();
    expect(
      screen.getByRole("button", { name: "PRÉ-VISUALIZAÇÃO" }),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "GOOGLE SHEETS" })).toBeDefined();
  });

  it("parses non-empty phrases in original order", () => {
    expect(parsePhrases(" Primeira \r\n\r\nSegunda\nTerceira  ")).toEqual([
      "Primeira",
      "Segunda",
      "Terceira",
    ]);
  });

  it("parses quoted CSV and tab-separated rows", () => {
    expect(
      parseDelimitedRows('Frase,Descrição\n"Uma, duas","linha ""A"""\n', ","),
    ).toEqual([
      ["Frase", "Descrição"],
      ["Uma, duas", 'linha "A"'],
    ]);
    expect(parseDelimitedRows("Ana\t1\nBia\t2", "\t")).toEqual([
      ["Ana", "1"],
      ["Bia", "2"],
    ]);
  });

  it("maps imported columns by header when possible and by order otherwise", () => {
    const fields = [
      { id: "title", marker: "Título", phrasesValue: "" },
      { id: "body", marker: "Texto", phrasesValue: "" },
    ];
    expect(
      mapImportedRowsToMarkers(
        [
          ["Texto", "Título"],
          ["Corpo A", "Título A"],
          ["Corpo B", "Título B"],
        ],
        fields,
      ),
    ).toEqual({
      title: "Título A\nTítulo B",
      body: "Corpo A\nCorpo B",
    });
    expect(
      mapImportedRowsToMarkers(
        [
          ["Primeiro", "A"],
          ["Segundo", "B"],
        ],
        fields,
      ),
    ).toEqual({
      title: "Primeiro\nSegundo",
      body: "A\nB",
    });
  });

  it("replaces marker occurrences in order without changing their sequence", () => {
    let text = "((frase)) e ((frase))";
    const range = {
      readPlaintext: () => text,
      replaceText: jest.fn(
        (bounds: { index: number; length: number }, replacement: string) => {
          text =
            text.slice(0, bounds.index) +
            replacement +
            text.slice(bounds.index + bounds.length);
          return {
            bounds: { index: bounds.index, length: replacement.length },
          };
        },
      ),
    };

    expect(
      replaceMarkerOccurrences(range, "((frase))", ["Primeira", "Segunda"]),
    ).toBe(2);
    expect(text).toBe("Primeira e Segunda");
  });

  it("restores replaced text in reverse edit order", () => {
    let text = "((a)) + ((b))";
    const range = {
      readPlaintext: () => text,
      replaceText: jest.fn(
        (bounds: { index: number; length: number }, replacement: string) => {
          text =
            text.slice(0, bounds.index) +
            replacement +
            text.slice(bounds.index + bounds.length);
          return {
            bounds: { index: bounds.index, length: replacement.length },
          };
        },
      ),
    };
    const groups: Parameters<typeof restoreEditGroups>[1] = [];
    replaceMarkerOccurrences(range, "((a))", ["A"], (edit) =>
      groups.push([edit]),
    );
    replaceMarkerOccurrences(range, "((b))", ["B"], (edit) =>
      groups.push([edit]),
    );
    expect(text).toBe("A + B");

    restoreEditGroups(range, groups);
    expect(text).toBe("((a)) + ((b))");
  });

  it("ignores locked text and text containing exception markers", () => {
    expect(isSkippedText("Texto editável", true)).toBe(true);
    expect(isSkippedText("Não alterar #tag", false)).toBe(true);
    expect(isSkippedText("Não alterar @menção", false)).toBe(true);
    expect(isSkippedText("((frase))", false)).toBe(false);
  });

  it("previews replacements in sequence while respecting page scope and skips", () => {
    const pages = [
      {
        id: "page-1",
        pageNumber: 1,
        width: 100,
        height: 100,
        dataRows: [],
        replacements: 0,
        skippedMatches: 0,
        elements: [
          {
            text: "((nome))",
            top: 0,
            left: 0,
            width: 50,
            height: 10,
            rotation: 0,
            locked: false,
          },
        ],
      },
      {
        id: "page-2",
        pageNumber: 2,
        width: 100,
        height: 100,
        dataRows: [],
        replacements: 0,
        skippedMatches: 0,
        elements: [
          {
            text: "((nome)) #fixo",
            top: 0,
            left: 0,
            width: 50,
            height: 10,
            rotation: 0,
            locked: false,
          },
          {
            text: "((nome))",
            top: 10,
            left: 0,
            width: 50,
            height: 10,
            rotation: 0,
            locked: false,
          },
        ],
      },
    ];
    const targets = [
      {
        id: "name",
        marker: "((nome))",
        phrasesValue: "Ana\nBia",
        phrases: ["Ana", "Bia"],
        offset: 0,
      },
    ];

    const allPages = createPreviewPages(pages, targets, "all");
    expect(
      allPages.pages.map((page) =>
        page.elements.map((element) => element.text),
      ),
    ).toEqual([["Ana"], ["((nome)) #fixo", "Bia"]]);
    expect(allPages.pages.map((page) => page.dataRows)).toEqual([[1], [2]]);
    expect(allPages.matchedCount).toBe(2);
    expect(allPages.unmatchedPhrases).toEqual([]);

    const currentPage = createPreviewPages(pages, targets, "current", "page-2");
    expect(
      currentPage.pages.map((page) =>
        page.elements.map((element) => element.text),
      ),
    ).toEqual([["((nome))"], ["((nome)) #fixo", "Ana"]]);
    expect(currentPage.pages.map((page) => page.dataRows)).toEqual([[], [1]]);
    expect(currentPage.unmatchedPhrases).toEqual([
      { marker: "((nome))", count: 1 },
    ]);
  });
});
