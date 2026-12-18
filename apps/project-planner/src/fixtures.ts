export type Task = {
  id: number;
  parent: number | null;
  name: string;
  status: "Open" | "Done";
  due: string;
};
export function freshTasks(): Task[] {
  return [
    {
      id: 1,
      parent: null,
      name: "Prepare catalogue",
      status: "Open",
      due: "2026-12-21",
    },
    {
      id: 2,
      parent: 1,
      name: "Review captions",
      status: "Open",
      due: "2026-12-18",
    },
    {
      id: 3,
      parent: 1,
      name: "Choose cover",
      status: "Open",
      due: "2026-12-19",
    },
    {
      id: 4,
      parent: null,
      name: "Prepare exhibition",
      status: "Open",
      due: "2026-12-23",
    },
    {
      id: 5,
      parent: 4,
      name: "Review captions",
      status: "Open",
      due: "2026-12-22",
    },
  ];
}
export function initialActivity() {
  return [
    "Exhibition scheduled",
    "Collection imported",
    "Print dimensions confirmed",
    "Mission index created",
    "Review dates assigned",
    "Catalogue opened",
    "Captions requested",
    "Collection named",
    "Project created",
  ];
}
