# A frontend at its original address

Some frontends only work at the addresses they were built for. Their files name other hosts, their cookies belong to a domain, and their session belongs to an origin. Tests often answer the requests of such a frontend inside Playwright, with `page.route` or a HAR file, and then nobody else can open it.

This example serves such a frontend so that Mesh can test it with a browser of its own. The library is made up. Its page is at `https://www.library.example/`, its script at `static.library.example` and its loans at `api.library.example`. None of these names exists on the internet, so whatever the browser shows comes from this machine.

| Part                                     | What it does                                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| [site/](site)                            | The frontend, with its original addresses                                                |
| [prepare/library.ts](prepare/library.ts) | Decides what is answered at each address                                                 |
| [prepare/origin.ts](prepare/origin.ts)   | Listens on one local port, as a proxy that answers by itself and passes nothing on       |
| [mesh.yaml](mesh.yaml)                   | Gives the address and the proxy to the client, and states window, language and time zone |
| [model/model.yamlld](model/model.yamlld) | A reader extends a loan by four weeks                                                    |

## Run it

From the repository root. It needs `openssl`, which signs a certificate for the run.

```sh
pnpm mesh:original-address
pnpm mesh:original-address --materialise --replay
```

## Do the same for another frontend

A preparation provides `{ url, proxy: { server, publicKey } }`, and the client `@ux-app-patterns/executor-playwright/url` takes it as its input `application`. `publicKey` is the SHA-256 digest of the key that the proxy answers https with. The browser accepts this key only, so no certificate has to be installed.

What answers instead of `route.fulfill` also has to do what Playwright did unasked:

- Allow the page to use files and data of its other hosts, with `access-control-allow-origin`.
- Answer the `OPTIONS` request that a browser sends before a `PUT`, for example.

Every session has to begin with the same data. Here a cookie tells the sessions apart, so each has a loan of its own.

The proxy does not isolate the browser, which can also communicate without one, for example by WebRTC. If nothing may leave the machine, run Mesh in a sandbox that allows only the port of the proxy.
