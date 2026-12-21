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
  "Documents/Research/Drafts",
];
export function freshFiles(): FileItem[] {
  return [
    { id: 1, name: "Report.pdf", folder: "Documents", kind: "PDF", size: 24 },
    { id: 2, name: "Notes.txt", folder: "Documents", kind: "Text", size: 2 },
    {
      id: 20,
      name: "Analysis.pdf",
      folder: "Documents/Research",
      kind: "PDF",
      size: 12,
    },
    {
      id: 21,
      name: "Interviews.txt",
      folder: "Documents/Research",
      kind: "Text",
      size: 3,
    },
    // Named like the file in Documents, and another file.
    {
      id: 22,
      name: "Report.pdf",
      folder: "Documents/Research",
      kind: "PDF",
      size: 7,
    },
    ...[
      "Storyboard.pdf",
      "Index.txt",
      "Summary.pdf",
      "Shot list.txt",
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
