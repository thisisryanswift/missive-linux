import { EventEmitter } from "node:events";
import type { BrowserWindow, ContextMenuParams, MenuItemConstructorOptions } from "electron";
import { describe, expect, it, vi } from "vitest";
import {
  buildContextMenuTemplate,
  configureContextMenu,
  type ContextMenuActions,
} from "../src/context-menu.js";

function menuParams(overrides: Partial<ContextMenuParams> = {}): ContextMenuParams {
  return {
    x: 120,
    y: 240,
    linkURL: "",
    srcURL: "",
    mediaType: "none",
    hasImageContents: false,
    isEditable: false,
    selectionText: "",
    misspelledWord: "",
    dictionarySuggestions: [],
    editFlags: {
      canUndo: false,
      canRedo: false,
      canCut: false,
      canCopy: false,
      canPaste: false,
      canDelete: false,
      canSelectAll: false,
      canEditRichly: false,
    },
    ...overrides,
  } as ContextMenuParams;
}

function makeActions(): ContextMenuActions {
  return {
    addWordToDictionary: vi.fn(),
    copyImageAt: vi.fn(),
    openExternal: vi.fn(),
    replaceMisspelling: vi.fn(),
    routeInternal: vi.fn(),
    writeClipboard: vi.fn(),
  };
}

function clickItem(template: MenuItemConstructorOptions[], label: string): void {
  const item = template.find((candidate) => candidate.label === label);
  expect(item).toBeDefined();
  item?.click?.({} as never, undefined, {} as never);
}

describe("buildContextMenuTemplate", () => {
  it("returns an empty menu for blank non-editable areas", () => {
    expect(buildContextMenuTemplate(menuParams(), makeActions())).toEqual([]);
    expect(buildContextMenuTemplate(menuParams({ selectionText: "   \n " }), makeActions())).toEqual([]);
  });

  it("offers external open and copy for ordinary and attachment links", () => {
    for (const url of [
      "https://example.com/path?a=1",
      "https://attachments-4.missiveapp.com/doc.pdf",
    ]) {
      const actions = makeActions();
      const template = buildContextMenuTemplate(menuParams({ linkURL: url }), actions);

      expect(template.map((item) => item.label)).toEqual([
        "Open Link in Browser",
        "Copy Link Address",
      ]);

      clickItem(template, "Open Link in Browser");
      clickItem(template, "Copy Link Address");
      expect(actions.openExternal).toHaveBeenCalledWith(url);
      expect(actions.writeClipboard).toHaveBeenCalledWith(url);
      expect(actions.routeInternal).not.toHaveBeenCalled();
    }
  });

  it("routes Missive internal links internally and normalizes missive:// deep links", () => {
    const actions = makeActions();
    const template = buildContextMenuTemplate(
      menuParams({ linkURL: "missive://mail.missiveapp.com/#inbox" }),
      actions,
    );

    expect(template.map((item) => item.label)).toEqual([
      "Open in Missive",
      "Copy Link Address",
    ]);

    clickItem(template, "Open in Missive");
    clickItem(template, "Copy Link Address");
    expect(actions.routeInternal).toHaveBeenCalledWith("https://mail.missiveapp.com/#inbox");
    expect(actions.writeClipboard).toHaveBeenCalledWith("https://mail.missiveapp.com/#inbox");
    expect(actions.openExternal).not.toHaveBeenCalled();
  });

  it("offers Copy Email Address only for clean mailto links and omits unsafe URLs", () => {
    const mailtoActions = makeActions();
    const mailtoTemplate = buildContextMenuTemplate(
      menuParams({ linkURL: "mailto:ryan%2Btest@example.com?subject=Hello" }),
      mailtoActions,
    );
    expect(mailtoTemplate.map((item) => item.label)).toEqual(["Copy Email Address"]);
    clickItem(mailtoTemplate, "Copy Email Address");
    expect(mailtoActions.writeClipboard).toHaveBeenCalledWith("ryan+test@example.com");
    expect(mailtoActions.openExternal).not.toHaveBeenCalled();

    for (const unsafe of [
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://user:secret@example.com/", // pragma: allowlist secret
      "https://example.com:8443/",
      "mailto:?subject=Empty",
      "mailto:bad%0Aaddr@example.com",
      "not a url",
    ]) {
      expect(buildContextMenuTemplate(menuParams({ linkURL: unsafe }), makeActions())).toEqual([]);
    }
  });

  it("offers Copy Image and safe Copy Image Address for images", () => {
    const actions = makeActions();
    const template = buildContextMenuTemplate(
      menuParams({
        x: 42,
        y: 84,
        mediaType: "image",
        hasImageContents: true,
        srcURL: "https://cdn.example.com/photo.png",
      }),
      actions,
    );

    expect(template.map((item) => item.label)).toEqual(["Copy Image", "Copy Image Address"]);
    clickItem(template, "Copy Image");
    clickItem(template, "Copy Image Address");
    expect(actions.copyImageAt).toHaveBeenCalledWith(42, 84);
    expect(actions.writeClipboard).toHaveBeenCalledWith("https://cdn.example.com/photo.png");

    const dataImage = buildContextMenuTemplate(
      menuParams({
        mediaType: "image",
        hasImageContents: true,
        srcURL: "data:image/png;base64,AAAA",
      }),
      makeActions(),
    );
    expect(dataImage.map((item) => item.label)).toEqual(["Copy Image"]);
  });

  it("builds spellcheck and editing actions for editable fields and respects editFlags", () => {
    const actions = makeActions();
    const template = buildContextMenuTemplate(
      menuParams({
        isEditable: true,
        misspelledWord: "teh",
        dictionarySuggestions: ["the", "tea"],
        editFlags: {
          canUndo: false,
          canRedo: false,
          canCut: true,
          canCopy: true,
          canPaste: true,
          canDelete: false,
          canSelectAll: true,
          canEditRichly: true,
        },
      }),
      actions,
    );

    expect(template.map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "the",
      "tea",
      "Add to Dictionary",
      "separator",
      "cut",
      "copy",
      "paste",
      "Paste as Plain Text",
      "selectAll",
    ]);

    clickItem(template, "the");
    clickItem(template, "Add to Dictionary");
    expect(actions.replaceMisspelling).toHaveBeenCalledWith("the");
    expect(actions.addWordToDictionary).toHaveBeenCalledWith("teh");

    const plainInput = buildContextMenuTemplate(
      menuParams({
        isEditable: true,
        editFlags: {
          canUndo: false,
          canRedo: false,
          canCut: false,
          canCopy: false,
          canPaste: true,
          canDelete: false,
          canSelectAll: false,
          canEditRichly: false,
        },
      }),
      makeActions(),
    );
    expect(plainInput).toEqual([
      { role: "cut", enabled: false },
      { role: "copy", enabled: false },
      { role: "paste", enabled: true },
      { role: "selectAll", enabled: false },
    ]);
  });

  it("joins link and read-only text selection sections with a single separator", () => {
    const template = buildContextMenuTemplate(
      menuParams({
        linkURL: "https://example.com/",
        selectionText: "selected text",
        editFlags: {
          canUndo: false,
          canRedo: false,
          canCut: false,
          canCopy: true,
          canPaste: false,
          canDelete: false,
          canSelectAll: false,
          canEditRichly: false,
        },
      }),
      makeActions(),
    );

    expect(template.map((item) => item.label ?? item.role ?? item.type)).toEqual([
      "Open Link in Browser",
      "Copy Link Address",
      "separator",
      "copy",
    ]);
  });
});

describe("configureContextMenu", () => {
  it("pops up a menu for actionable targets and stays silent for empty targets or destroyed windows", () => {
    const webContents = Object.assign(new EventEmitter(), {
      copyImageAt: vi.fn(),
      replaceMisspelling: vi.fn(),
      session: { addWordToSpellCheckerDictionary: vi.fn() },
    });
    let destroyed = false;
    const window = {
      isDestroyed: () => destroyed,
      webContents,
    } as unknown as BrowserWindow;

    const popup = vi.fn();
    let lastTemplate: MenuItemConstructorOptions[] = [];
    const buildMenu = vi.fn((template: MenuItemConstructorOptions[]) => {
      lastTemplate = template;
      return { popup };
    });
    const openExternal = vi.fn();
    const routeInternal = vi.fn();
    const writeClipboard = vi.fn();

    configureContextMenu(window, { buildMenu, openExternal, routeInternal, writeClipboard });

    webContents.emit("context-menu", {}, menuParams());
    expect(buildMenu).not.toHaveBeenCalled();

    webContents.emit("context-menu", {}, menuParams({
      x: 10,
      y: 20,
      mediaType: "image",
      hasImageContents: true,
      isEditable: true,
      misspelledWord: "mispelled",
      dictionarySuggestions: ["misspelled"],
    }));
    expect(buildMenu).toHaveBeenCalledOnce();
    expect(popup).toHaveBeenCalledWith({ window });

    clickItem(lastTemplate, "misspelled");
    clickItem(lastTemplate, "Add to Dictionary");
    clickItem(lastTemplate, "Copy Image");
    expect(webContents.replaceMisspelling).toHaveBeenCalledWith("misspelled");
    expect(webContents.session.addWordToSpellCheckerDictionary).toHaveBeenCalledWith("mispelled");
    expect(webContents.copyImageAt).toHaveBeenCalledWith(10, 20);

    destroyed = true;
    webContents.emit("context-menu", {}, menuParams({ linkURL: "https://example.com/" }));
    expect(buildMenu).toHaveBeenCalledOnce();
  });
});
