// What the library answers at its three addresses. Pure: whoever serves it keeps the loan of each reader.

export type Loan = Readonly<{ due: string; extended: boolean }>;

export type LibraryRequest = Readonly<{
  method: string;
  url: string;
  /** The page that asks, if it asks for something at another address. */
  origin: string | undefined;
}>;

export type LibraryAnswer = Readonly<{
  status: number;
  headers: Readonly<Record<string, string>>;
  body:
    | Readonly<{ kind: "none" }>
    | Readonly<{ kind: "file"; name: string }>
    | Readonly<{ kind: "loan"; loan: Loan }>;
  /** The loan afterwards. */
  loan: Loan;
}>;

/** Midnight in London, which is still the day before in UTC. */
export const newLoan: Loan = {
  due: "2027-06-30T23:00:00Z",
  extended: false,
};
const extended: Loan = { due: "2027-07-28T23:00:00Z", extended: true };

const page = "https://www.library.example";

/**
 * Playwright adds these when a test answers a request with `route.fulfill`, and leaves out the question that a browser
 * asks before a PUT. Whoever serves the same files has to do both.
 */
const forPage = (origin: string | undefined) =>
  origin === page
    ? {
        "access-control-allow-origin": page,
        "access-control-allow-credentials": "true",
      }
    : undefined;

export function answerOf(
  { method, url, origin }: LibraryRequest,
  loan: Loan,
): LibraryAnswer {
  const headers = { ...forPage(origin) };
  const file = (name: string, type: string): LibraryAnswer => ({
    status: 200,
    headers: { ...headers, "content-type": type },
    body: { kind: "file", name },
    loan,
  });
  const current = (now: Loan): LibraryAnswer => ({
    status: 200,
    headers: { ...headers, "content-type": "application/json" },
    body: { kind: "loan", loan: now },
    loan: now,
  });
  switch (`${method} ${url}`) {
    case `GET ${page}/`:
      return file("index.html", "text/html");
    case "GET https://static.library.example/loan.js":
      return file("loan.js", "text/javascript");
    case "GET https://api.library.example/loan":
      return current(loan);
    case "PUT https://api.library.example/loan":
      return current(extended);
    case "OPTIONS https://api.library.example/loan":
      return {
        status: 204,
        headers: {
          ...headers,
          "access-control-allow-methods": "PUT",
          "access-control-allow-headers": "content-type",
        },
        body: { kind: "none" },
        loan,
      };
    default:
      return { status: 404, headers, body: { kind: "none" }, loan };
  }
}
