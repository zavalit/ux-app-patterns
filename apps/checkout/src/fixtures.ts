export const products = [
  {
    id: "earthrise",
    title: "Earthrise",
    subject: "Lunar",
    price: 18,
    credit: "Apollo 8, 1968",description:"Earth above the grey lunar horizon.",
  },
  {
    id: "blue-marble",
    title: "The Blue Marble",
    subject: "Earth",
    price: 24,
    credit: "Apollo 17, 1972",description:"Clouds swirl over a fully sunlit Earth.",
  },
  {
    id: "lunar-surface",
    title: "On the lunar surface",
    subject: "Lunar",
    price: 30,
    credit: "Apollo 11, 1969",description:"An astronaut stands beside the flag on the lunar surface.",
  },
] as const;
export type Address = {
  name: string;
  street: string;
  country: string;
  region: string;
  business: boolean;
  company: string;
};
export const regions: Record<string, string[]> = {
  Germany: ["Berlin", "Bavaria"],
  Canada: ["Ontario", "Quebec"],
};
export const freshAddress = (): Address => ({
  name: "",
  street: "",
  country: "Germany",
  region: "",
  business: false,
  company: "",
});
export function total(cart: Record<string, number>) {
  return products.reduce((sum, p) => sum + (cart[p.id] ?? 0) * p.price, 0);
}
