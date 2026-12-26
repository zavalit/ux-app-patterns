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

/** The key that leaves what was opened, by its role. */
export const leaveKeys: Readonly<Record<string, string>> = {
  menu: "Escape",
  dialog: "Escape",
  alertdialog: "Escape",
};

/** A menu takes the user in when it opens, and closes when the user walks out of it. Other widgets do neither. */
export const holdsUser = (role: string): boolean => role === "menu";
