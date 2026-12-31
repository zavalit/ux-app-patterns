const address = "https://api.library.example/loan";
const due = document.querySelector("#due");
const extend = document.querySelector("#extend");

async function show(request) {
  const response = await fetch(address, { credentials: "include", ...request });
  if (!response.ok) throw new Error(`The loan answers ${response.status}`);
  const loan = await response.json();
  // In the language and the time zone of the reader. The loan ends at midnight there.
  const day = new Intl.DateTimeFormat(navigator.language, {
    dateStyle: "long",
  }).format(new Date(loan.due));
  due.textContent = `Due on ${day}`;
  extend.hidden = loan.extended;
}

extend.addEventListener("click", () =>
  show({
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ extended: true }),
  }),
);
await show();
