import type {
  BrowserWindow,
  ContextMenuParams,
  MenuItemConstructorOptions,
} from "electron";
import { classifyUrl } from "./url-policy.js";

export type ContextMenuActions = {
  addWordToDictionary: (word: string) => void;
  copyImageAt: (x: number, y: number) => void;
  openExternal: (url: string) => void;
  replaceMisspelling: (suggestion: string) => void;
  routeInternal: (url: string) => void;
  writeClipboard: (text: string) => void;
};

type PopupMenu = {
  popup: (options?: { window?: BrowserWindow }) => void;
};

export type ContextMenuDependencies = {
  buildMenu: (template: MenuItemConstructorOptions[]) => PopupMenu;
  openExternal: (url: string) => void;
  routeInternal: (url: string) => void;
  writeClipboard: (text: string) => void;
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

function extractMailtoAddress(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "mailto:") return null;
    const decoded = decodeURIComponent(url.pathname).trim();
    if (!decoded || CONTROL_CHARS.test(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

function joinSections(sections: MenuItemConstructorOptions[][]): MenuItemConstructorOptions[] {
  const nonEmpty = sections.filter((section) => section.length > 0);
  const template: MenuItemConstructorOptions[] = [];
  for (const [index, section] of nonEmpty.entries()) {
    if (index > 0) template.push({ type: "separator" });
    template.push(...section);
  }
  return template;
}

export function buildContextMenuTemplate(
  params: ContextMenuParams,
  actions: ContextMenuActions,
): MenuItemConstructorOptions[] {
  const spellcheck: MenuItemConstructorOptions[] = [];
  if (params.isEditable && params.misspelledWord) {
    for (const suggestion of params.dictionarySuggestions) {
      spellcheck.push({
        label: suggestion,
        click: () => actions.replaceMisspelling(suggestion),
      });
    }
    spellcheck.push({
      label: "Add to Dictionary",
      click: () => actions.addWordToDictionary(params.misspelledWord),
    });
  }

  const link: MenuItemConstructorOptions[] = [];
  if (params.linkURL) {
    const decision = classifyUrl(params.linkURL);
    if (decision.action === "ordinary-external" || decision.action === "attachment-external") {
      link.push(
        { label: "Open Link in Browser", click: () => actions.openExternal(decision.url) },
        { label: "Copy Link Address", click: () => actions.writeClipboard(decision.url) },
      );
    } else if (decision.action === "missive-internal") {
      link.push(
        { label: "Open in Missive", click: () => actions.routeInternal(decision.url) },
        { label: "Copy Link Address", click: () => actions.writeClipboard(decision.url) },
      );
    } else {
      const email = extractMailtoAddress(params.linkURL);
      if (email) {
        link.push({ label: "Copy Email Address", click: () => actions.writeClipboard(email) });
      }
    }
  }

  const image: MenuItemConstructorOptions[] = [];
  if (params.mediaType === "image" && params.hasImageContents) {
    image.push({
      label: "Copy Image",
      click: () => actions.copyImageAt(params.x, params.y),
    });
    if (params.srcURL) {
      const srcDecision = classifyUrl(params.srcURL);
      if (srcDecision.action !== "deny") {
        image.push({
          label: "Copy Image Address",
          click: () => actions.writeClipboard(srcDecision.url),
        });
      }
    }
  }

  const edit: MenuItemConstructorOptions[] = [];
  if (params.isEditable) {
    edit.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
    );
    if (params.editFlags.canEditRichly) {
      edit.push({
        role: "pasteAndMatchStyle",
        label: "Paste as Plain Text",
        enabled: params.editFlags.canPaste,
      });
    }
    edit.push({ role: "selectAll", enabled: params.editFlags.canSelectAll });
  } else if (params.selectionText.trim().length > 0) {
    edit.push({ role: "copy", enabled: params.editFlags.canCopy });
  }

  return joinSections([spellcheck, link, image, edit]);
}

export function configureContextMenu(
  window: BrowserWindow,
  dependencies: ContextMenuDependencies,
): void {
  const { webContents } = window;
  webContents.on("context-menu", (_event, params) => {
    if (window.isDestroyed()) return;
    const template = buildContextMenuTemplate(params, {
      addWordToDictionary: (word) => {
        webContents.session.addWordToSpellCheckerDictionary(word);
      },
      copyImageAt: (x, y) => {
        webContents.copyImageAt(x, y);
      },
      openExternal: dependencies.openExternal,
      replaceMisspelling: (suggestion) => {
        webContents.replaceMisspelling(suggestion);
      },
      routeInternal: dependencies.routeInternal,
      writeClipboard: dependencies.writeClipboard,
    });
    if (template.length === 0) return;
    dependencies.buildMenu(template).popup({ window });
  });
}
