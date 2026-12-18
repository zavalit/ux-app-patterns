export type RequestItem = {
  id: number;
  title: string;
  status: "Draft" | "Pending" | "Approved" | "Rejected";
  reason: string;
};
export function freshRequests(): RequestItem[] {
  return [
    { id: 1, title: "Archive shelves", status: "Pending", reason: "" },
    { id: 2, title: "Reading lamp", status: "Draft", reason: "" },
  ];
}
