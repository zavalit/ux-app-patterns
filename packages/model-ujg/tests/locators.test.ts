// How the values of accessible features are read from the model.
import assert from "node:assert/strict";
import test from "node:test";
import { locatorOf, type Model, type Node } from "../src/model.ts";

const featuresWith = (
  value: Partial<Omit<Node<"AccessibleFeature">, "id" | "type">>,
) => {
  const nodes: readonly Node[] = [
    {
      id: "box",
      type: "AccessibleLocator",
      role: "searchbox",
      accessibleFeatures: ["feature"],
    },
    {
      id: "feature",
      type: "AccessibleFeature",
      accessibleFeatureName: "value",
      ...value,
    },
    { id: "term", type: "MessageMeta", defaultLocale: "en" },
    ...["en", "de"].map((locale): Node => ({
      id: `term-${locale}`,
      type: "Message",
      messageMeta: "term",
      locale,
      messageValue: locale === "en" ? "Report" : "Bericht",
    })),
  ];
  const model: Model = { nodes: new Map(nodes.map((node) => [node.id, node])) };
  const locator = locatorOf(model, "box");
  return locator.kind === "accessible" && locator.features;
};

test("a feature has a literal value, or a message in its default locale", () => {
  assert.deepEqual(featuresWith({ accessibleFeatureValue: "true" }), {
    value: "true",
  });
  assert.deepEqual(
    featuresWith({ accessibleFeatureValueMessageMeta: "term" }),
    { value: "Report" },
  );
});

test("a feature with both values, with none, or with a missing message is refused", () => {
  const either = /feature needs either a literal value or a message/;
  assert.throws(() => featuresWith({}), either);
  assert.throws(
    () =>
      featuresWith({
        accessibleFeatureValue: "Report",
        accessibleFeatureValueMessageMeta: "term",
      }),
    either,
  );
  assert.throws(() =>
    featuresWith({ accessibleFeatureValueMessageMeta: "missing" }),
  );
});
