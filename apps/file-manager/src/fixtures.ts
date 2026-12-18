export interface FileItem {
  id: number;
  name: string;
  folder: string;
  kind: "PDF" | "Text" | "Image";
  size: number;
}
export const initialFolders = [
  "Documents",
  "Archive",
  "Media",
  "Documents/Research",
];
export function freshFiles(): FileItem[] {
  return [
    { id: 1, name: "Report.pdf", folder: "Documents", kind: "PDF", size: 24 },
    { id: 2, name: "Notes.txt", folder: "Documents", kind: "Text", size: 2 },
    ...[
      "Report.pdf",
      "Index.txt",
      "Summary.pdf",
      "Notes.txt",
      "Transcript.txt",
      "Credits.txt",
    ].map((name, i) => ({
      id: i + 3,
      name,
      folder: "Media",
      kind: (name.endsWith(".pdf") ? "PDF" : "Text") as FileItem["kind"],
      size: i + 2,
    })),
  ];
}
