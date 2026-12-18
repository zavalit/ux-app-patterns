export const tracks = [
  {
    id: "earthrise",
    title: "Earthrise",
    collection: "Earth",
    mission: "Apollo 8",
    alt: "Earth rising over a grey lunar horizon",
  },
  {
    id: "blue-marble",
    title: "The Blue Marble",
    collection: "Earth",
    mission: "Apollo 17",
    alt: "The whole sunlit Earth against black space",
  },
  {
    id: "lunar-surface",
    title: "Lunar surface",
    collection: "Moon",
    mission: "Apollo 11",
    alt: "An Apollo astronaut on the surface of the Moon",
  },
];
export const freshPlaylist = () => tracks.map((t) => t.id);
