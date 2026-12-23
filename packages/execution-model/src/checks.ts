// Concern-declared behavioral checks persisted in Materialisation and verified by an Observer.
export type DeclaredCheck = Readonly<{
  /** Unique check instance identifier within the Materialisation. */
  id: string;
  /** Suite-local check binding identifier from mesh.yaml used to select the observer. */
  binding: string;
  /** Opaque check kind owned by the concern package that declares and verifies it. */
  kind: string;
  /** Index of the relationship step whose settled state this check runs after. */
  atStep: number;
  /** Optional index of an earlier relationship step whose target this check refers to. */
  targetStep?: number;
  label?: string;
}>;

export type CheckResult = Readonly<{
  checkId: string;
  kind: string;
  status: "passed" | "failed";
  message?: string;
}>;
