// What keys and menus do on the Web (WAI-ARIA APG). Only materialisers know this; the executor just presses keys.

export type MoveKind =
  "nextStop" | "previousStop" | "nextItem" | "previousItem";

export const moveKeys: Readonly<
  Record<MoveKind, Readonly<{ key: string; back: string }>>
> = {
  nextStop: { key: "Tab", back: "Shift+Tab" },
  previousStop: { key: "Shift+Tab", back: "Tab" },
  nextItem: { key: "ArrowDown", back: "ArrowUp" },
  previousItem: { key: "ArrowUp", back: "ArrowDown" },
};

export const activationKeyOf = (role: string): string =>
  role === "checkbox" || role === "radio" ? "Space" : "Enter";

/**
 * What opens the list of a native select, and what commits the option that the arrows have reached there. Space opens it
 * too, but not right after a letter: then it counts as part of the typed name, and the arrows choose in the closed select.
 */
export const listKeys = { open: "Alt+ArrowDown", commit: "Enter" } as const;

/** The key for the first character of a name, if a keyboard surely has one. */
export const letterKeyOf = (name: string): string | undefined =>
  /^[a-z0-9]/i.exec(name)?.[0];

/** The key that leaves what was opened, by its role. */
export const leaveKeys: Readonly<Record<string, string>> = {
  menu: "Escape",
  dialog: "Escape",
  alertdialog: "Escape",
};

/** A menu takes the user in when it opens, and closes when the user walks out of it. Other widgets do neither. */
export const holdsUser = (role: string): boolean => role === "menu";
