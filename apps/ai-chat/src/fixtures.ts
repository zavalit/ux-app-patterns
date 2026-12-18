export type Turn = {
  id: number;
  prompt: string;
  answer: string;
  phase: "pending" | "streaming" | "complete" | "stopped" | "failed";
  rich: boolean;
  focus: "All" | "Earth" | "Moon";
  model: string;
  mode: string;
};
export type Conversation = {
  id: number;
  name: string;
  draft: string;
  turns: Turn[];
  unread: boolean;
};
export function freshChats(): Conversation[] {
  return [
    { id: 1, name: "Apollo archive", draft: "", unread: false, turns: [] },
    { id: 2, name: "Research notes", draft: "", unread: false, turns: [] },
  ];
}
export const records = [
  {
    name: "Earthrise",
    subject: "Earth",
    id: "earthrise",
    info: "Apollo 8 photographed Earth rising beyond the lunar horizon in 1968.",
  },
  {
    name: "The Blue Marble",
    subject: "Earth",
    id: "blue-marble",
    info: "The Apollo 17 crew photographed the sunlit Earth in December 1972.",
  },
  {
    name: "Lunar surface",
    subject: "Moon",
    id: "lunar-surface",
    info: "Apollo 11 recorded the first crewed landing on the Moon in July 1969.",
  },
];
export function response(prompt: string, model: string, mode: string) {
  const base =
    prompt === "Compare missions"
      ? "Apollo 8 orbited the Moon. Apollo 11 landed on it."
      : prompt === "Explain Earthrise"
        ? "Earthrise frames the Earth above the lunar horizon."
        : "The Apollo archive includes views of Earth and the lunar surface.";
  return [
    base,
    model === "Archivist"
      ? " The catalogue groups photographs by mission."
      : " Compare the viewpoints in each photograph.",
    mode === "Detailed"
      ? " The crew, date and subject distinguish each record."
      : " Open a source to inspect its record.",
  ];
}
